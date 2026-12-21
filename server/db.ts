import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computeInvoiceTotals,
  generateJournalForCheckReceipt,
  generateJournalForExpense,
  generateJournalForInvoice,
} from '../src/engine/accounting.ts';
import { jalaliDateLabel, addDaysIso, todayIsoDate } from '../src/engine/jalali.ts';
import { tomanToRial } from '../src/engine/money.ts';
import type {
  AuditLogEntry,
  Business,
  CheckRecord,
  ExpenseRecord,
  InteractionMessage,
  InvoiceRecord,
  JournalEntry,
  OcrReviewItem,
  Party,
  Product,
  StockValuationLayer,
  UserAccount,
  UserRole,
} from '../src/engine/types.ts';
import type {
  LifecycleStage,
  PayrollLine,
  PayrollRun,
  PodHandoffItem,
  RoleId,
  SourceTrace as DocumentSourceTrace,
  UserPolicy,
  WorkPod,
} from '../src/engine/osContracts.ts';
import {
  createDefaultUserPolicy,
  ROLE_WORKSPACE_CONFIGS,
  userRoleToRoleId,
} from '../src/engine/policies.ts';
import { hashPassword, setSessionDatabase } from './auth.ts';
import { getRequestContext } from './services/requestContext.ts';

import { runMigrations } from './migrations.ts';
import {
  ensureDefaultWarehousesAndMemoriesForBahar,
  ensureMedicalDemoBusiness,
  shouldSeedDemoFixtures,
} from './seedMedical.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'business.db');
export const db = new DatabaseSync(DB_PATH);

export function ensureOpeningValuationLayers(targetDb: DatabaseSync): void {
  const existingProducts = targetDb
    .prepare('SELECT id, business_id, stock_qty, cost_price_rial FROM products WHERE stock_qty > 0')
    .all() as Array<{ id: string; business_id: string; stock_qty: number; cost_price_rial: number }>;

  const hasLayerStmt = targetDb.prepare(
    'SELECT 1 FROM stock_valuation_layers WHERE business_id = ? AND product_id = ? LIMIT 1'
  );
  const insertLayerStmt = targetDb.prepare(
    `INSERT OR IGNORE INTO stock_valuation_layers (
      id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
      unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
    ) VALUES (?, ?, ?, NULL, NULL, 'opening', 'seed_opening', ?, ?, ?, ?, ?)`
  );
  const nowIso = new Date().toISOString();
  const todayDate = todayIsoDate();

  for (const p of existingProducts) {
    if (!hasLayerStmt.get(p.business_id, p.id)) {
      insertLayerStmt.run(
        `svl_open_${p.id}`,
        p.business_id,
        p.id,
        Math.max(0, p.cost_price_rial),
        p.stock_qty,
        p.stock_qty,
        todayDate,
        nowIso
      );
    }
  }
}

export function ensureDefaultPoliciesAndPods(targetDb: DatabaseSync, onlyBusinessId?: string): void {
  const bizRows = (
    onlyBusinessId
      ? targetDb.prepare('SELECT id FROM businesses WHERE id = ?').all(onlyBusinessId)
      : targetDb.prepare('SELECT id FROM businesses').all()
  ) as Array<{ id: string }>;

  const nowIso = new Date().toISOString();
  const todayJalali = jalaliDateLabel(todayIsoDate());

  const insertPolicy = targetDb.prepare(
    `INSERT OR IGNORE INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json,
      approval_limit_rial, allowed_warehouse_ids_json, allowed_customer_group_ids_json,
      commission_rate_pct, monthly_target_rial, can_override_after_hours,
      requires_second_approver_above_rial, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const biz of bizRows) {
    const whIds = (
      targetDb.prepare('SELECT id FROM warehouses WHERE business_id = ?').all(biz.id) as Array<{ id: string }>
    ).map((w) => w.id);
    const users = targetDb
      .prepare('SELECT id, name, role FROM users WHERE business_id = ?')
      .all(biz.id) as Array<{ id: string; name: string; role: UserRole }>;

    for (const u of users) {
      const def = createDefaultUserPolicy(u, whIds);
      insertPolicy.run(
        def.userId,
        biz.id,
        def.fullName,
        def.role,
        def.active ? 1 : 0,
        JSON.stringify(def.shift),
        def.approvalLimitRial,
        JSON.stringify(def.allowedWarehouseIds),
        JSON.stringify(def.allowedCustomerGroupIds),
        def.commissionRatePct ?? null,
        def.monthlyTargetRial ?? null,
        def.canOverrideAfterHours ? 1 : 0,
        def.requiresSecondApproverAboveRial ?? null,
        nowIso
      );
    }

    const podCount = (
      targetDb.prepare('SELECT COUNT(*) as c FROM work_pods WHERE business_id = ?').get(biz.id) as { c: number }
    ).c;

    if (podCount === 0) {
      const podSupplyId = `pod_supply_${biz.id}`;
      const podSalesId = `pod_sales_${biz.id}`;
      const buyerUser = users.find((u) => u.role === 'buyer') ?? users[0];
      const whUser = users.find((u) => u.role === 'warehouse') ?? users[0];
      const salesUser = users.find((u) => u.role === 'salesperson') ?? users[0];
      const accUser = users.find((u) => u.role === 'accountant') ?? users[0];

      const supplyMembers = Array.from(new Set([buyerUser?.id, whUser?.id, users[0]?.id].filter(Boolean) as string[]));
      const salesMembers = Array.from(new Set([salesUser?.id, accUser?.id, users[0]?.id].filter(Boolean) as string[]));

      targetDb
        .prepare(
          `INSERT OR IGNORE INTO work_pods (
            id, business_id, name_fa, member_user_ids_json, allowed_kinds_json,
            auto_draft_for_target_role, pinned_notes_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          podSupplyId,
          biz.id,
          'تامین ↔ انبار',
          JSON.stringify(supplyMembers),
          JSON.stringify(['purchase_invoice', 'warehouse_receipt', 'price_alert', 'task']),
          JSON.stringify(['ارسال فاکتورهای خرید به انبار با کنترل بچ و تاریخ انقضا']),
          nowIso,
          nowIso
        );

      targetDb
        .prepare(
          `INSERT OR IGNORE INTO work_pods (
            id, business_id, name_fa, member_user_ids_json, allowed_kinds_json,
            auto_draft_for_target_role, pinned_notes_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          podSalesId,
          biz.id,
          'فروش ↔ حسابداری',
          JSON.stringify(salesMembers),
          JSON.stringify(['check_notice', 'task']),
          JSON.stringify(['کنترل اعتبار مشتری و ثبت چک‌های دریافتی در لحظه فروش']),
          nowIso,
          nowIso
        );

      const defaultHandoffs: Array<{
        id: string;
        podId: string;
        kind: PodHandoffItem['kind'];
        titleFa: string;
        stage: LifecycleStage;
        createdByUserId: string;
        assignedToUserId?: string;
        amountRial: number;
      }> = [
        {
          id: `hoff_${biz.id}_1`,
          podId: podSupplyId,
          kind: 'purchase_invoice',
          titleFa: 'پیش‌سفارش شارژ اقلام مصرفی و بررسی موجودی انبار',
          stage: 'handed_off',
          createdByUserId: buyerUser?.id ?? 'usr_owner',
          assignedToUserId: whUser?.id,
          amountRial: tomanToRial(18_500_000),
        },
        {
          id: `hoff_${biz.id}_2`,
          podId: podSalesId,
          kind: 'check_notice',
          titleFa: 'تطبیق چک‌های سررسید نزدیک و پیگیری وصول مشتریان',
          stage: 'needs_review',
          createdByUserId: salesUser?.id ?? 'usr_owner',
          assignedToUserId: accUser?.id,
          amountRial: tomanToRial(25_000_000),
        },
      ];

      const insertHandoff = targetDb.prepare(
        `INSERT OR IGNORE INTO pod_handoff_items (
          id, pod_id, business_id, kind, title_fa, stage, created_by_user_id, assigned_to_user_id,
          amount_rial, trace_json, low_confidence_fields_json, created_at_jalali, updated_at_jalali, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
      );

      for (const h of defaultHandoffs) {
        const trace: DocumentSourceTrace = {
          sourceType: 'pod_handoff',
          sourceId: h.id,
          confidence: 1,
          extractedAtJalali: todayJalali,
        };
        insertHandoff.run(
          h.id,
          h.podId,
          biz.id,
          h.kind,
          h.titleFa,
          h.stage,
          h.createdByUserId,
          h.assignedToUserId ?? null,
          h.amountRial,
          JSON.stringify(trace),
          todayJalali,
          todayJalali,
          nowIso,
          nowIso
        );
      }
    }
  }
}

export function loadUserPolicyRow(
  targetDb: DatabaseSync,
  businessId: string,
  userId: string
): UserPolicy | null {
  const r = targetDb
    .prepare('SELECT * FROM user_policies WHERE business_id = ? AND user_id = ?')
    .get(businessId, userId) as
    | {
        user_id: string;
        business_id: string;
        full_name: string;
        role: RoleId;
        active: number;
        shift_json: string;
        approval_limit_rial: number;
        allowed_warehouse_ids_json: string;
        allowed_customer_group_ids_json: string;
        commission_rate_pct: number | null;
        monthly_target_rial: number | null;
        can_override_after_hours: number;
        requires_second_approver_above_rial: number | null;
        can_access_payroll?: number | null;
      }
    | undefined;
  if (!r) return null;
  return {
    userId: r.user_id,
    fullName: r.full_name,
    role: r.role,
    active: r.active === 1,
    shift: JSON.parse(r.shift_json),
    approvalLimitRial: r.approval_limit_rial,
    allowedWarehouseIds: JSON.parse(r.allowed_warehouse_ids_json),
    allowedCustomerGroupIds: JSON.parse(r.allowed_customer_group_ids_json),
    commissionRatePct: r.commission_rate_pct ?? undefined,
    monthlyTargetRial: r.monthly_target_rial ?? undefined,
    canOverrideAfterHours: r.can_override_after_hours === 1,
    requiresSecondApproverAboveRial: r.requires_second_approver_above_rial ?? undefined,
    canAccessPayroll:
      r.role === 'admin' || r.role === 'hr' ? true : Number(r.can_access_payroll ?? 0) === 1,
  };
}

export function initDatabase(): void {
  setSessionDatabase(db);
  runMigrations(db);

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM businesses').get() as { cnt: number };
  if (countRow.cnt === 0 && shouldSeedDemoFixtures()) {
    seedInitialData();
  }
  ensureDefaultWarehousesAndMemoriesForBahar(db);
  ensureMedicalDemoBusiness(db);
  ensureOpeningValuationLayers(db);
  ensureDefaultPoliciesAndPods(db);
}

function seedInitialData(): void {
  const today = todayIsoDate();
  const nowIso = new Date().toISOString();
  const bizId = 'biz_bahar';

  const demoBiz: Business = {
    id: bizId,
    name: 'پخش و فروشگاه لبنیات بهار',
    tradeSegment: 'پخش مواد غذایی و لبنی',
    ownerName: 'علی‌رضا کریمی',
    settings: {
      enableMoadianPrep: false,
      defaultTaxRateBps: 0,
      lockedUntilIso: null,
      currencyDisplay: 'toman',
    },
    createdAt: nowIso,
  };

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(bizId, demoBiz.name, demoBiz.tradeSegment, demoBiz.ownerName, JSON.stringify(demoBiz.settings), nowIso);

  // Seed 4 role users (only unlocked for demo preview until owner sets custom password)
  const demoUsers: Array<{ id: string; name: string; login: string; role: UserRole; pass: string }> = [
    { id: 'usr_owner', name: 'علی‌رضا کریمی', login: '09121000001', role: 'owner', pass: 'Bahar@1405' },
    { id: 'usr_acc', name: 'مریم صادقی', login: '09121000002', role: 'accountant', pass: 'Acc@1405' },
    { id: 'usr_sales', name: 'سعید مرادی', login: '09121000003', role: 'salesperson', pass: 'Sales@1405' },
    { id: 'usr_wh', name: 'حسین تهرانی', login: '09121000004', role: 'warehouse', pass: 'Stock@1405' },
  ];

  const insertUser = db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const u of demoUsers) {
    insertUser.run(u.id, bizId, u.name, u.login, hashPassword(u.pass), u.role, nowIso);
  }

  // Also seed a second empty business so user can test Onboarding ("راه‌اندازی در ۱۰ دقیقه") immediately via switcher
  const emptyBizId = 'biz_new';
  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(
    emptyBizId,
    'کسب‌وکار جدید (شروع از صفر)',
    'عمومی',
    'علی‌رضا کریمی',
    JSON.stringify({ ...demoBiz.settings }),
    nowIso
  );
  insertUser.run('usr_empty_owner', emptyBizId, 'علی‌رضا کریمی', '09121000001', hashPassword('Bahar@1405'), 'owner', nowIso);

  const parties: Party[] = [
    {
      id: 'pty_rezaei',
      businessId: bizId,
      name: 'آقای رضایی (سوپرمارکت نگین)',
      type: 'customer',
      phone: '09123456789',
      nationalOrEconomicId: '0074521893',
      creditLimitRial: tomanToRial(80_000_000),
      notes: 'مشتری قدیمی منطقه ۴، پرداخت منظم ماهانه',
      createdAt: addDaysIso(today, -90),
    },
    {
      id: 'pty_mohammadi',
      businessId: bizId,
      name: 'خانم محمدی (هایپر امید)',
      type: 'customer',
      phone: '09129876543',
      nationalOrEconomicId: '0081122334',
      creditLimitRial: tomanToRial(60_000_000),
      notes: 'یک چک برگشتی ماه گذشته داشته؛ سقف نسیه با احتیاط',
      createdAt: addDaysIso(today, -75),
    },
    {
      id: 'pty_sepehr',
      businessId: bizId,
      name: 'فروشگاه زنجیره‌ای سپهر',
      type: 'customer',
      phone: '09125554433',
      nationalOrEconomicId: '10102233445',
      creditLimitRial: tomanToRial(150_000_000),
      notes: 'تسویه ۴۵ روزه با چک صیادی',
      createdAt: addDaysIso(today, -60),
    },
    {
      id: 'pty_pegah',
      businessId: bizId,
      name: 'شرکت پخش لبنیات پارس‌دشت',
      type: 'supplier',
      phone: '02188776655',
      nationalOrEconomicId: '10109988776',
      creditLimitRial: tomanToRial(200_000_000),
      notes: 'تأمین‌کننده اصلی شیر، پنیر و ماست',
      createdAt: addDaysIso(today, -120),
    },
    {
      id: 'pty_golestan',
      businessId: bizId,
      name: 'بازرگانی برنج و چای شمال',
      type: 'supplier',
      phone: '02155443322',
      nationalOrEconomicId: '',
      creditLimitRial: tomanToRial(120_000_000),
      notes: 'خرید عمده برنج و حبوبات',
      createdAt: addDaysIso(today, -100),
    },
  ];

  const insertParty = db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const p of parties) {
    insertParty.run(
      p.id,
      p.businessId,
      p.name,
      p.type,
      p.phone,
      p.nationalOrEconomicId ?? '',
      p.creditLimitRial,
      p.notes ?? '',
      p.createdAt
    );
  }

  const products: Product[] = [
    {
      id: 'prd_milk',
      businessId: bizId,
      sku: 'MLK-101',
      name: 'شیر پاستوریزه کم‌چرب',
      unit: 'کارتن',
      unitPriceRial: tomanToRial(420_000),
      costPriceRial: tomanToRial(360_000),
      stockQty: 48,
      minStockThreshold: 15,
    },
    {
      id: 'prd_cheese',
      businessId: bizId,
      sku: 'CHS-204',
      name: 'پنیر سفید ۴۰۰ گرمی',
      unit: 'کارتن',
      unitPriceRial: tomanToRial(980_000),
      costPriceRial: tomanToRial(830_000),
      stockQty: 4, // low stock!
      minStockThreshold: 10,
    },
    {
      id: 'prd_yogurt',
      businessId: bizId,
      sku: 'YGT-108',
      name: 'ماست همزده پرچرب',
      unit: 'سبد',
      unitPriceRial: tomanToRial(560_000),
      costPriceRial: tomanToRial(470_000),
      stockQty: 3, // low stock!
      minStockThreshold: 12,
    },
    {
      id: 'prd_butter',
      businessId: bizId,
      sku: 'BTR-302',
      name: 'کره پاستوریزه ۱۰۰ گرمی',
      unit: 'کارتن',
      unitPriceRial: tomanToRial(1_450_000),
      costPriceRial: tomanToRial(1_250_000),
      stockQty: 2, // low stock!
      minStockThreshold: 8,
    },
    {
      id: 'prd_rice',
      businessId: bizId,
      sku: 'RCE-501',
      name: 'برنج طارم هاشمی ۱۰ کیلویی',
      unit: 'کیسه',
      unitPriceRial: tomanToRial(1_380_000),
      costPriceRial: tomanToRial(1_190_000),
      stockQty: 25,
      minStockThreshold: 10,
    },
    {
      id: 'prd_oil',
      businessId: bizId,
      sku: 'OIL-410',
      name: 'روغن مایع سرخ‌کردنی ۳ لیتری',
      unit: 'گالن',
      unitPriceRial: tomanToRial(340_000),
      costPriceRial: tomanToRial(295_000),
      stockQty: 5, // low stock!
      minStockThreshold: 10,
    },
  ];

  const insertProd = db.prepare(
    `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const pr of products) {
    insertProd.run(
      pr.id,
      pr.businessId,
      pr.sku,
      pr.name,
      pr.unit,
      pr.unitPriceRial,
      pr.costPriceRial,
      pr.stockQty,
      pr.minStockThreshold
    );
  }

  // Opening balances via balanced journal (capital injection into Cash & Bank)
  const openingJournal: JournalEntry = {
    id: 'jrn_opening_1',
    businessId: bizId,
    dateIso: addDaysIso(today, -60),
    referenceType: 'opening',
    referenceId: 'opening_1',
    description: 'مانده افتتاحیه صندوق و حساب بانکی',
    lines: [
      { accountCode: '1010', accountName: 'صندوق (نقد)', debitRial: tomanToRial(18_500_000), creditRial: 0 },
      { accountCode: '1020', accountName: 'حساب بانکی', debitRial: tomanToRial(94_000_000), creditRial: 0 },
      { accountCode: '4100', accountName: 'درآمد فروش', debitRial: 0, creditRial: tomanToRial(112_500_000) },
    ],
    createdBy: 'usr_owner',
    createdAt: addDaysIso(today, -60),
  };

  const invoicesToSeed: Array<{
    id: string;
    number: string;
    type: 'sale' | 'purchase';
    status: 'confirmed' | 'draft';
    partyId: string;
    partyName: string;
    issueDateIso: string;
    dueDateIso: string;
    lines: Array<{ productId?: string; description: string; qty: number; unit: string; unitPriceRial: number }>;
    paidCashRial?: number;
    paidBankRial?: number;
    paidCheckRial?: number;
    notes?: string;
  }> = [
    {
      id: 'inv_1001',
      number: 'F-1001',
      type: 'sale',
      status: 'confirmed',
      partyId: 'pty_rezaei',
      partyName: 'آقای رضایی (سوپرمارکت نگین)',
      issueDateIso: addDaysIso(today, -12),
      dueDateIso: addDaysIso(today, 3),
      lines: [
        { productId: 'prd_milk', description: 'شیر پاستوریزه کم‌چرب', qty: 15, unit: 'کارتن', unitPriceRial: tomanToRial(420_000) },
        { productId: 'prd_cheese', description: 'پنیر سفید ۴۰۰ گرمی', qty: 10, unit: 'کارتن', unitPriceRial: tomanToRial(980_000) },
      ],
      paidBankRial: tomanToRial(6_100_000),
      notes: 'تسویه الباقی ۱۵ روزه',
    },
    {
      id: 'inv_1002',
      number: 'F-1002',
      type: 'sale',
      status: 'confirmed',
      partyId: 'pty_mohammadi',
      partyName: 'خانم محمدی (هایپر امید)',
      issueDateIso: addDaysIso(today, -38),
      dueDateIso: addDaysIso(today, -8), // overdue 8 days
      lines: [
        { productId: 'prd_rice', description: 'برنج طارم هاشمی ۱۰ کیلویی', qty: 12, unit: 'کیسه', unitPriceRial: tomanToRial(1_380_000) },
      ],
      paidCashRial: tomanToRial(4_560_000),
      notes: 'سررسید گذشته — پیگیری شود',
    },
    {
      id: 'inv_1003',
      number: 'F-1003',
      type: 'sale',
      status: 'confirmed',
      partyId: 'pty_sepehr',
      partyName: 'فروشگاه زنجیره‌ای سپهر',
      issueDateIso: addDaysIso(today, -5),
      dueDateIso: addDaysIso(today, 25),
      lines: [
        { productId: 'prd_milk', description: 'شیر پاستوریزه کم‌چرب', qty: 25, unit: 'کارتن', unitPriceRial: tomanToRial(420_000) },
        { productId: 'prd_butter', description: 'کره پاستوریزه ۱۰۰ گرمی', qty: 8, unit: 'کارتن', unitPriceRial: tomanToRial(1_450_000) },
      ],
      paidCheckRial: tomanToRial(22_100_000),
      notes: 'تسویه با چک صیادی',
    },
    {
      id: 'inv_1004',
      number: 'P-2001',
      type: 'purchase',
      status: 'confirmed',
      partyId: 'pty_pegah',
      partyName: 'شرکت پخش لبنیات پارس‌دشت',
      issueDateIso: addDaysIso(today, -10),
      dueDateIso: addDaysIso(today, 4), // payable in 4 days
      lines: [
        { productId: 'prd_milk', description: 'شیر پاستوریزه کم‌چرب', qty: 50, unit: 'کارتن', unitPriceRial: tomanToRial(360_000) },
      ],
      paidBankRial: tomanToRial(8_000_000),
      notes: 'مانده تسویه تا ۴ روز آینده',
    },
    {
      id: 'inv_draft_1',
      number: 'DRAFT-101',
      type: 'sale',
      status: 'draft',
      partyId: 'pty_rezaei',
      partyName: 'آقای رضایی (سوپرمارکت نگین)',
      issueDateIso: today,
      dueDateIso: addDaysIso(today, 30),
      lines: [
        { productId: 'prd_yogurt', description: 'ماست همزده پرچرب', qty: 6, unit: 'سبد', unitPriceRial: tomanToRial(560_000) },
      ],
      notes: 'پیش‌نویس ثبت‌شده توسط دستیار — منتظر تأیید شما',
    },
  ];

  const insertInvoice = db.prepare(
    `INSERT INTO invoices (id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertJournal = db.prepare(
    `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertJournal.run(
    openingJournal.id,
    openingJournal.businessId,
    openingJournal.dateIso,
    openingJournal.referenceType,
    openingJournal.referenceId,
    openingJournal.description,
    JSON.stringify(openingJournal.lines),
    openingJournal.createdBy,
    openingJournal.createdAt,
    0,
    null
  );

  for (const invSeed of invoicesToSeed) {
    const computed = computeInvoiceTotals(
      {
        type: invSeed.type,
        partyId: invSeed.partyId,
        issueDateIso: invSeed.issueDateIso,
        dueDateIso: invSeed.dueDateIso,
        lines: invSeed.lines,
        paidCashRial: invSeed.paidCashRial,
        paidBankRial: invSeed.paidBankRial,
        paidCheckRial: invSeed.paidCheckRial,
      },
      invSeed.id
    );
    const fullRecord: InvoiceRecord = {
      id: invSeed.id,
      businessId: bizId,
      number: invSeed.number,
      type: invSeed.type,
      status: invSeed.status,
      partyId: invSeed.partyId,
      partyName: invSeed.partyName,
      issueDateIso: invSeed.issueDateIso,
      dueDateIso: invSeed.dueDateIso,
      notes: invSeed.notes,
      createdBy: 'usr_owner',
      createdAt: invSeed.issueDateIso,
      confirmedAt: invSeed.status === 'confirmed' ? invSeed.issueDateIso : undefined,
      ...computed,
    };
    insertInvoice.run(
      fullRecord.id,
      fullRecord.businessId,
      fullRecord.number,
      fullRecord.type,
      fullRecord.status,
      fullRecord.partyId,
      fullRecord.partyName,
      fullRecord.issueDateIso,
      fullRecord.dueDateIso,
      JSON.stringify(fullRecord),
      fullRecord.createdBy,
      fullRecord.createdAt,
      fullRecord.confirmedAt ?? null
    );
    if (fullRecord.status === 'confirmed') {
      const j = generateJournalForInvoice(fullRecord, nowIso);
      insertJournal.run(
        j.id,
        j.businessId,
        j.dateIso,
        j.referenceType,
        j.referenceId,
        j.description,
        JSON.stringify(j.lines),
        j.createdBy,
        j.createdAt,
        0,
        null
      );
    }
  }

  // Checks (3 due tomorrow/soon, 1 bounced historical, 1 cleared)
  const checksSeed: CheckRecord[] = [
    {
      id: 'chk_1',
      businessId: bizId,
      direction: 'receivable',
      partyId: 'pty_sepehr',
      partyName: 'فروشگاه زنجیره‌ای سپهر',
      sayadId: '4059123487651102',
      serialNumber: '۷۸۴۲۱۱',
      bankName: 'بانک ملت',
      amountRial: tomanToRial(22_100_000),
      issueDateIso: addDaysIso(today, -5),
      dueDateIso: addDaysIso(today, 1), // tomorrow!
      status: 'in_flow',
      invoiceId: 'inv_1003',
      notes: 'ثبت‌شده در صیاد به نام فروشگاه',
      createdAt: addDaysIso(today, -5),
      updatedAt: addDaysIso(today, -5),
    },
    {
      id: 'chk_2',
      businessId: bizId,
      direction: 'receivable',
      partyId: 'pty_rezaei',
      partyName: 'آقای رضایی (سوپرمارکت نگین)',
      sayadId: '4059123487654488',
      serialNumber: '۶۵۰۹۱۲',
      bankName: 'بانک صادرات',
      amountRial: tomanToRial(8_500_000),
      issueDateIso: addDaysIso(today, -20),
      dueDateIso: addDaysIso(today, 1), // tomorrow!
      status: 'deposited',
      notes: 'خوابانده‌شده به حساب ملت شعبه بازار',
      createdAt: addDaysIso(today, -20),
      updatedAt: addDaysIso(today, -2),
    },
    {
      id: 'chk_3',
      businessId: bizId,
      direction: 'receivable',
      partyId: 'pty_mohammadi',
      partyName: 'خانم محمدی (هایپر امید)',
      sayadId: '4059987612349901',
      serialNumber: '۳۱۰۴۵۵',
      bankName: 'بانک ملی',
      amountRial: tomanToRial(6_400_000),
      issueDateIso: addDaysIso(today, -15),
      dueDateIso: addDaysIso(today, 1), // tomorrow!
      status: 'in_flow',
      notes: 'چک قسط اول فاکتور',
      createdAt: addDaysIso(today, -15),
      updatedAt: addDaysIso(today, -15),
    },
    {
      id: 'chk_4',
      businessId: bizId,
      direction: 'receivable',
      partyId: 'pty_mohammadi',
      partyName: 'خانم محمدی (هایپر امید)',
      sayadId: '4059000122334455',
      serialNumber: '۱۹۸۴۱۰',
      bankName: 'بانک تجارت',
      amountRial: tomanToRial(5_000_000),
      issueDateIso: addDaysIso(today, -45),
      dueDateIso: addDaysIso(today, -14),
      status: 'bounced',
      notes: 'کسری موجودی — قرار تسویه تا پایان هفته',
      createdAt: addDaysIso(today, -45),
      updatedAt: addDaysIso(today, -13),
    },
    {
      id: 'chk_5',
      businessId: bizId,
      direction: 'payable',
      partyId: 'pty_golestan',
      partyName: 'بازرگانی برنج و چای شمال',
      sayadId: '4059777788881234',
      serialNumber: '۹۰۰۳۱۲',
      bankName: 'بانک ملت',
      amountRial: tomanToRial(14_000_000),
      issueDateIso: addDaysIso(today, -18),
      dueDateIso: addDaysIso(today, 5),
      status: 'in_flow',
      notes: 'چک پرداختی بابت خرید برنج طارم',
      createdAt: addDaysIso(today, -18),
      updatedAt: addDaysIso(today, -18),
    },
  ];

  const insertCheck = db.prepare(
    `INSERT INTO checks (id, business_id, direction, party_id, party_name, sayad_id, serial_number, bank_name, amount_rial, issue_date_iso, due_date_iso, status, endorsed_to_party_id, endorsed_to_party_name, invoice_id, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const c of checksSeed) {
    insertCheck.run(
      c.id,
      c.businessId,
      c.direction,
      c.partyId,
      c.partyName,
      c.sayadId,
      c.serialNumber,
      c.bankName,
      c.amountRial,
      c.issueDateIso,
      c.dueDateIso,
      c.status,
      null,
      null,
      c.invoiceId ?? null,
      c.notes ?? '',
      c.createdAt,
      c.updatedAt
    );
    // Avoid duplicating chk_1 if already covered by inv_1003 check payment; record receipt journal for standalone checks
    if (!c.invoiceId && c.status !== 'bounced') {
      const jc = generateJournalForCheckReceipt(c, 'usr_owner', nowIso);
      insertJournal.run(
        jc.id,
        jc.businessId,
        jc.dateIso,
        jc.referenceType,
        jc.referenceId,
        jc.description,
        JSON.stringify(jc.lines),
        jc.createdBy,
        jc.createdAt,
        0,
        null
      );
    }
  }

  // Expense
  const exp: ExpenseRecord = {
    id: 'exp_1',
    businessId: bizId,
    title: 'کرایه وانت پخش بار',
    category: 'حمل‌ونقل',
    amountRial: tomanToRial(1_200_000),
    paymentSource: 'cash',
    dateIso: addDaysIso(today, -2),
    status: 'confirmed',
    notes: 'پخش سفارش‌های منطقه ۴',
    createdAt: addDaysIso(today, -2),
  };
  db.prepare(
    `INSERT INTO expenses (id, business_id, title, category, amount_rial, payment_source, date_iso, status, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(exp.id, exp.businessId, exp.title, exp.category, exp.amountRial, exp.paymentSource, exp.dateIso, exp.status, exp.notes ?? '', exp.createdAt);

  const jExp = generateJournalForExpense(exp, 'usr_owner', nowIso);
  insertJournal.run(
    jExp.id,
    jExp.businessId,
    jExp.dateIso,
    jExp.referenceType,
    jExp.referenceId,
    jExp.description,
    JSON.stringify(jExp.lines),
    jExp.createdBy,
    jExp.createdAt,
    0,
    null
  );

  // Review Queue items (photo OCR items awaiting approval with confidence markers!)
  const sampleSvgInvoice =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="520" height="680" viewBox="0 0 520 680">
      <rect width="520" height="680" fill="#FAF8F4" stroke="#D5D0C5" stroke-width="2"/>
      <text x="260" y="48" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#1D1F23">فاکتور فروش پخش پارس‌دشت</text>
      <text x="470" y="96" text-anchor="end" font-family="sans-serif" font-size="15" fill="#1D1F23">خریدار: پخش لبنیات بهار</text>
      <text x="60" y="96" text-anchor="start" font-family="sans-serif" font-size="15" fill="#1D1F23">تاریخ: ۱۴۰۵/۰۹/۲۲</text>
      <line x1="40" y1="125" x2="480" y2="125" stroke="#B8B2A6"/>
      <text x="460" y="165" text-anchor="end" font-family="sans-serif" font-size="15" fill="#1D1F23">۱. پنیر سفید ۴۰۰ گرمی — ۱۲ کارتن — فی ۸۳۰٬۰۰۰ ت</text>
      <text x="460" y="215" text-anchor="end" font-family="sans-serif" font-size="15" fill="#1D1F23">۲. کره پاستوریزه ۱۰۰ گرمی — ۱۰ کارتن — فی ۱٬۲۵۰٬۰۰۰ ت</text>
      <text x="460" y="265" text-anchor="end" font-family="sans-serif" font-size="15" fill="#6B6F76">۳. ماست همزده پرچرب — ۸ سبد — فی ۴۷۰٬۰۰۰ ت (خوانا نیست)</text>
      <line x1="40" y1="330" x2="480" y2="330" stroke="#B8B2A6"/>
      <text x="460" y="375" text-anchor="end" font-family="sans-serif" font-size="17" font-weight="bold" fill="#1D1F23">جمع کل روی برگه: ۲۶٬۲۲۰٬۰۰۰ تومان</text>
    </svg>`);

  const rev1Lines = [
    { description: 'پنیر سفید ۴۰۰ گرمی', qty: 12, unit: 'کارتن', unitPriceRial: tomanToRial(830_000), confidence: 0.96 },
    { description: 'کره پاستوریزه ۱۰۰ گرمی', qty: 10, unit: 'کارتن', unitPriceRial: tomanToRial(1_250_000), confidence: 0.94 },
    { description: 'ماست همزده پرچرب', qty: 8, unit: 'سبد', unitPriceRial: tomanToRial(470_000), confidence: 0.68 },
  ];
  const rev1Computed = computeInvoiceTotals({
    type: 'purchase',
    partyId: 'pty_pegah',
    issueDateIso: today,
    dueDateIso: addDaysIso(today, 15),
    lines: rev1Lines,
  });

  const revItem1: OcrReviewItem = {
    id: 'rev_1',
    businessId: bizId,
    kind: 'invoice_photo',
    title: 'عکس فاکتور خرید از پخش پارس‌دشت',
    imageDataUrl: sampleSvgInvoice,
    invoiceType: 'purchase',
    partyName: 'شرکت پخش لبنیات پارس‌دشت',
    partyId: 'pty_pegah',
    issueDateIso: today,
    dueDateIso: addDaysIso(today, 15),
    lines: rev1Lines,
    extractedTotalRial: tomanToRial(26_220_000),
    computedCheck: rev1Computed,
    fields: [
      {
        key: 'partyName',
        label: 'طرف‌حساب (فروشنده)',
        value: 'شرکت پخش لبنیات پارس‌دشت',
        confidence: 0.95,
        needsReview: false,
        box: { x: 45, y: 11, w: 46, h: 7 },
      },
      {
        key: 'issueDateIso',
        label: 'تاریخ فاکتور',
        value: today,
        confidence: 0.91,
        needsReview: false,
        box: { x: 8, y: 11, w: 28, h: 7 },
      },
      {
        key: 'line_0',
        label: 'ردیف ۱: پنیر سفید ۴۰۰ گرمی',
        value: '۱۲ کارتن × ۸۳۰٬۰۰۰ تومان',
        confidence: 0.96,
        needsReview: false,
        box: { x: 8, y: 21, w: 84, h: 7 },
      },
      {
        key: 'line_1',
        label: 'ردیف ۲: کره پاستوریزه ۱۰۰ گرمی',
        value: '۱۰ کارتن × ۱٬۲۵۰٬۰۰۰ تومان',
        confidence: 0.94,
        needsReview: false,
        box: { x: 8, y: 28, w: 84, h: 7 },
      },
      {
        key: 'line_2',
        label: 'ردیف ۳: ماست همزده پرچرب',
        value: '۸ سبد × ۴۷۰٬۰۰۰ تومان',
        confidence: 0.68,
        needsReview: true,
        box: { x: 8, y: 36, w: 84, h: 8 },
      },
    ],
    status: 'pending',
    createdAt: nowIso,
    providerName: 'استخراج هوشمند تصویر (آماده بررسی)',
  };

  const rev2Lines = [
    { description: 'روغن مایع سرخ‌کردنی ۳ لیتری', qty: 6, unit: 'گالن', unitPriceRial: tomanToRial(340_000), confidence: 0.72 },
  ];
  const revItem2: OcrReviewItem = {
    id: 'rev_2',
    businessId: bizId,
    kind: 'invoice_photo',
    title: 'عکس رسید فروش به آقای رضایی (دست‌نویس)',
    imageDataUrl: sampleSvgInvoice,
    invoiceType: 'sale',
    partyName: 'آقای رضایی (سوپرمارکت نگین)',
    partyId: 'pty_rezaei',
    issueDateIso: today,
    dueDateIso: addDaysIso(today, 30),
    lines: rev2Lines,
    extractedTotalRial: tomanToRial(2_040_000),
    computedCheck: computeInvoiceTotals({
      type: 'sale',
      partyId: 'pty_rezaei',
      issueDateIso: today,
      dueDateIso: addDaysIso(today, 30),
      lines: rev2Lines,
    }),
    fields: [
      {
        key: 'partyName',
        label: 'مشتری',
        value: 'آقای رضایی (سوپرمارکت نگین)',
        confidence: 0.78,
        needsReview: true,
        box: { x: 45, y: 11, w: 46, h: 7 },
      },
      {
        key: 'line_0',
        label: 'ردیف ۱: روغن مایع سرخ‌کردنی ۳ لیتری',
        value: '۶ گالن × ۳۴۰٬۰۰۰ تومان',
        confidence: 0.72,
        needsReview: true,
        box: { x: 8, y: 21, w: 84, h: 8 },
      },
    ],
    status: 'pending',
    createdAt: nowIso,
    providerName: 'استخراج هوشمند تصویر (آماده بررسی)',
  };

  const insertRev = db.prepare(
    `INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of [revItem1, revItem2]) {
    insertRev.run(r.id, r.businessId, r.kind, r.title, r.imageDataUrl ?? null, JSON.stringify(r), r.status, r.createdAt, r.providerName);
  }

  // Initial messages & audit log
  const msg: InteractionMessage = {
    id: 'msg_1',
    businessId: bizId,
    partyId: 'pty_mohammadi',
    channel: 'sms',
    tone: 'رسمی',
    body: 'سرکار خانم محمدی، سلام. یادآوری می‌شود مانده فاکتور F-1002 سررسید شده است. لطفاً جهت هماهنگی تسویه اطلاع دهید.',
    createdAt: addDaysIso(today, -3),
  };
  db.prepare(
    `INSERT INTO messages (id, business_id, party_id, channel, tone, body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(msg.id, msg.businessId, msg.partyId, msg.channel, msg.tone, msg.body, msg.createdAt);

  const audit: AuditLogEntry = {
    id: 'aud_1',
    businessId: bizId,
    userId: 'usr_owner',
    userName: 'علی‌رضا کریمی',
    userRole: 'owner',
    action: 'ایجاد کسب‌وکار و مانده اولیه',
    targetType: 'business',
    targetId: bizId,
    summary: 'راه‌اندازی اولیه حساب‌های «پخش و فروشگاه لبنیات بهار» با تراز افتتاحیه',
    timestampIso: nowIso,
  };
  db.prepare(
    `INSERT INTO audit_logs (id, business_id, user_id, user_name, user_role, action, target_type, target_id, summary, timestamp_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    audit.id,
    audit.businessId,
    audit.userId,
    audit.userName,
    audit.userRole,
    audit.action,
    audit.targetType,
    audit.targetId,
    audit.summary,
    audit.timestampIso
  );
}

export function getBusinessById(businessId: string): (Business & { demoUnlocked: boolean }) | null {
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | {
        id: string;
        name: string;
        trade_segment: string;
        owner_name: string;
        settings_json: string;
        demo_unlocked: number;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  const isProd = process.env.NODE_ENV === 'production';
  return {
    id: row.id,
    name: row.name,
    tradeSegment: row.trade_segment,
    ownerName: row.owner_name,
    settings: JSON.parse(row.settings_json),
    demoUnlocked: isProd ? false : row.demo_unlocked === 1,
    createdAt: row.created_at,
  };
}

export function listAllBusinesses(): Array<Business & { demoUnlocked: boolean }> {
  const isProd = process.env.NODE_ENV === 'production';
  const rows = db.prepare('SELECT * FROM businesses ORDER BY created_at ASC').all() as Array<{
    id: string;
    name: string;
    trade_segment: string;
    owner_name: string;
    settings_json: string;
    demo_unlocked: number;
    created_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tradeSegment: row.trade_segment,
    ownerName: row.owner_name,
    settings: JSON.parse(row.settings_json),
    demoUnlocked: isProd ? false : row.demo_unlocked === 1,
    createdAt: row.created_at,
  }));
}

export function listBusinessUsers(businessId: string): UserAccount[] {
  const rows = db
    .prepare('SELECT id, business_id, name, phone_or_email, role, created_at FROM users WHERE business_id = ?')
    .all(businessId) as Array<{
    id: string;
    business_id: string;
    name: string;
    phone_or_email: string;
    role: UserRole;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    businessId: r.business_id,
    name: r.name,
    phoneOrEmail: r.phone_or_email,
    role: r.role,
    createdAt: r.created_at,
  }));
}

export function insertAuditLogRow(
  targetDb: DatabaseSync,
  entry: Omit<AuditLogEntry, 'id' | 'timestampIso'>
): AuditLogEntry {
  const ctx = getRequestContext();
  const full: AuditLogEntry = {
    ...entry,
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
    actorType: entry.actorType ?? ctx?.actorType ?? 'human',
    requestId: entry.requestId ?? ctx?.requestId,
    ipAddress: entry.ipAddress ?? ctx?.ipAddress,
  };
  const serializeJson = (v: unknown): string | null =>
    v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v);
  targetDb
    .prepare(
      `INSERT INTO audit_logs (
        id, business_id, user_id, user_name, user_role, action, target_type, target_id,
        summary, timestamp_iso, actor_type, before_json, after_json, request_id, ip_address
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      full.id,
      full.businessId,
      full.userId,
      full.userName,
      full.userRole,
      full.action,
      full.targetType,
      full.targetId,
      full.summary,
      full.timestampIso,
      full.actorType ?? 'human',
      serializeJson(full.beforeJson),
      serializeJson(full.afterJson),
      full.requestId ?? null,
      full.ipAddress ?? null
    );
  return full;
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestampIso'>): AuditLogEntry {
  return insertAuditLogRow(db, entry);
}

export function getWorkspaceSnapshot(
  businessId: string,
  currentUser?: { id: string; role: UserRole }
) {
  const business = getBusinessById(businessId);
  if (!business) return null;

  const parties = (
    db.prepare('SELECT * FROM parties WHERE business_id = ? ORDER BY name ASC').all(businessId) as Array<{
      id: string;
      business_id: string;
      name: string;
      type: Party['type'];
      phone: string;
      secondary_phone?: string | null;
      contact_person?: string | null;
      email?: string | null;
      address?: string | null;
      city?: string | null;
      postal_code?: string | null;
      national_or_economic_id: string;
      credit_limit_rial: number;
      payment_terms_days?: number | null;
      organization_type?: Party['organizationType'];
      customer_group?: Party['customerGroup'] | null;
      pricing_tier?: Party['pricingTier'];
      contract_discount_bps?: number;
      assigned_salesperson_id?: string | null;
      assigned_salesperson_name?: string | null;
      supplied_categories_json?: string | null;
      supplied_brands_json?: string | null;
      last_contact_iso?: string | null;
      next_follow_up_iso?: string | null;
      follow_up_note?: string | null;
      notes: string;
      version?: number;
      updated_at?: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    name: r.name,
    type: r.type,
    phone: r.phone,
    secondaryPhone: r.secondary_phone ?? undefined,
    contactPerson: r.contact_person ?? undefined,
    email: r.email ?? undefined,
    address: r.address ?? undefined,
    city: r.city ?? undefined,
    postalCode: r.postal_code ?? undefined,
    nationalOrEconomicId: r.national_or_economic_id,
    creditLimitRial: r.credit_limit_rial,
    paymentTermsDays: r.payment_terms_days ?? 30,
    organizationType: r.organization_type ?? 'retail',
    customerGroup: r.customer_group ?? undefined,
    pricingTier: r.pricing_tier ?? 'standard',
    contractDiscountBps: r.contract_discount_bps ?? 0,
    assignedSalespersonId: r.assigned_salesperson_id ?? undefined,
    assignedSalespersonName: r.assigned_salesperson_name ?? undefined,
    suppliedCategories: r.supplied_categories_json ? JSON.parse(r.supplied_categories_json) : [],
    suppliedBrands: r.supplied_brands_json ? JSON.parse(r.supplied_brands_json) : [],
    lastContactIso: r.last_contact_iso ?? undefined,
    nextFollowUpIso: r.next_follow_up_iso ?? undefined,
    followUpNote: r.follow_up_note ?? undefined,
    notes: r.notes,
    version: r.version ?? 1,
    updatedAt: r.updated_at ?? r.created_at,
    createdAt: r.created_at,
  }));

  const products = (
    db.prepare('SELECT * FROM products WHERE business_id = ? ORDER BY name ASC').all(businessId) as Array<{
      id: string;
      business_id: string;
      sku: string;
      barcode?: string | null;
      name: string;
      unit: string;
      purchase_unit?: string | null;
      sale_unit?: string | null;
      units_per_box?: number | null;
      boxes_per_carton?: number | null;
      packaging_type?: string | null;
      unit_price_rial: number;
      wholesale_price_rial?: number | null;
      institutional_price_rial?: number | null;
      vip_price_rial?: number | null;
      cost_price_rial: number;
      stock_qty: number;
      min_stock_threshold: number;
      safety_stock?: number | null;
      reorder_point?: number | null;
      lead_time_days?: number | null;
      brand?: string | null;
      model?: string | null;
      size_spec?: string | null;
      color_spec?: string | null;
      category?: string | null;
      sub_category?: string | null;
      technical_specs_json?: string | null;
      storage_condition?: string | null;
      storage_location?: string | null;
      image_data_url?: string | null;
      variants_json?: string | null;
      similar_product_ids_json?: string | null;
      substitute_product_ids_json?: string | null;
      track_batches?: number;
      version?: number;
      updated_at?: string | null;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    sku: r.sku,
    barcode: r.barcode ?? undefined,
    name: r.name,
    unit: r.unit,
    purchaseUnit: r.purchase_unit ?? undefined,
    saleUnit: r.sale_unit ?? undefined,
    unitsPerBox: r.units_per_box ?? undefined,
    boxesPerCarton: r.boxes_per_carton ?? undefined,
    packagingType: r.packaging_type ?? undefined,
    unitPriceRial: r.unit_price_rial,
    wholesalePriceRial: r.wholesale_price_rial ?? undefined,
    institutionalPriceRial: r.institutional_price_rial ?? undefined,
    vipPriceRial: r.vip_price_rial ?? undefined,
    costPriceRial: r.cost_price_rial,
    stockQty: r.stock_qty,
    minStockThreshold: r.min_stock_threshold,
    safetyStock: r.safety_stock ?? undefined,
    reorderPoint: r.reorder_point ?? r.min_stock_threshold,
    leadTimeDays: r.lead_time_days ?? undefined,
    brand: r.brand ?? undefined,
    model: r.model ?? undefined,
    sizeSpec: r.size_spec ?? undefined,
    colorSpec: r.color_spec ?? undefined,
    category: r.category ?? undefined,
    subCategory: r.sub_category ?? undefined,
    technicalSpecs: r.technical_specs_json ? JSON.parse(r.technical_specs_json) : undefined,
    storageCondition: r.storage_condition ?? undefined,
    storageLocation: r.storage_location ?? undefined,
    imageDataUrl: r.image_data_url ?? undefined,
    variants: r.variants_json ? JSON.parse(r.variants_json) : undefined,
    similarProductIds: r.similar_product_ids_json ? JSON.parse(r.similar_product_ids_json) : undefined,
    substituteProductIds: r.substitute_product_ids_json ? JSON.parse(r.substitute_product_ids_json) : undefined,
    trackBatches: r.track_batches === 1,
    version: r.version ?? 1,
    updatedAt: r.updated_at ?? undefined,
  }));

  const productSuppliers = (
    db
      .prepare('SELECT * FROM product_suppliers WHERE business_id = ? ORDER BY is_primary DESC, updated_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      product_id: string;
      supplier_id: string;
      supplier_name: string;
      supplier_sku: string | null;
      last_quoted_price_rial: number;
      min_order_qty: number;
      lead_time_days: number;
      payment_terms_days: number;
      is_primary: number;
      last_quoted_date_iso: string;
      notes: string | null;
      updated_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    productId: r.product_id,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    supplierSku: r.supplier_sku ?? undefined,
    lastQuotedPriceRial: r.last_quoted_price_rial,
    minOrderQty: r.min_order_qty,
    leadTimeDays: r.lead_time_days,
    paymentTermsDays: r.payment_terms_days,
    isPrimary: r.is_primary === 1,
    lastQuotedDateIso: r.last_quoted_date_iso,
    notes: r.notes ?? undefined,
    updatedAt: r.updated_at,
  }));

  const partyActivities = (
    db
      .prepare('SELECT * FROM party_activities WHERE business_id = ? ORDER BY date_iso DESC, created_at DESC LIMIT 250')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      party_id: string;
      activity_type: import('../src/engine/types.ts').PartyActivityType;
      title: string;
      notes: string | null;
      date_iso: string;
      next_follow_up_iso: string | null;
      created_by: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    partyId: r.party_id,
    activityType: r.activity_type,
    title: r.title,
    notes: r.notes ?? undefined,
    dateIso: r.date_iso,
    nextFollowUpIso: r.next_follow_up_iso ?? undefined,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));

  const warehouses = (
    db.prepare('SELECT * FROM warehouses WHERE business_id = ? ORDER BY is_default DESC, name ASC').all(businessId) as Array<{
      id: string;
      business_id: string;
      name: string;
      code: string;
      location: string;
      is_default: number;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    name: r.name,
    code: r.code,
    location: r.location,
    isDefault: r.is_default === 1,
    createdAt: r.created_at,
  }));

  const batches = (
    db
      .prepare('SELECT * FROM product_batches WHERE business_id = ? ORDER BY expiry_date_iso ASC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      product_id: string;
      warehouse_id: string;
      lot_number: string;
      mfg_date_iso: string;
      expiry_date_iso: string;
      qty_on_hand: number;
      cost_price_rial: number;
      supplier_id: string | null;
      recall_status: 'active' | 'recalled' | 'quarantined';
      recall_notes: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    productId: r.product_id,
    warehouseId: r.warehouse_id,
    lotNumber: r.lot_number,
    mfgDateIso: r.mfg_date_iso,
    expiryDateIso: r.expiry_date_iso,
    qtyOnHand: r.qty_on_hand,
    costPriceRial: r.cost_price_rial,
    supplierId: r.supplier_id ?? undefined,
    recallStatus: r.recall_status,
    recallNotes: r.recall_notes ?? undefined,
    createdAt: r.created_at,
  }));

  const inventoryMovements = (
    db
      .prepare('SELECT * FROM inventory_movements WHERE business_id = ? ORDER BY created_at DESC LIMIT 250')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      product_id: string;
      warehouse_id: string;
      batch_id: string | null;
      movement_type: import('../src/engine/types.ts').InventoryMovementType;
      qty_delta: number;
      unit_cost_rial: number;
      reference_type: string | null;
      reference_id: string | null;
      notes: string | null;
      created_by: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    productId: r.product_id,
    warehouseId: r.warehouse_id,
    batchId: r.batch_id ?? undefined,
    movementType: r.movement_type,
    qtyDelta: r.qty_delta,
    unitCostRial: r.unit_cost_rial,
    referenceType: r.reference_type ?? undefined,
    referenceId: r.reference_id ?? undefined,
    notes: r.notes ?? undefined,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));

  const contracts = (
    db
      .prepare('SELECT * FROM institutional_contracts WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      party_id: string;
      party_name: string;
      title: string;
      discount_bps: number;
      payment_terms_days: number;
      start_date_iso: string;
      end_date_iso: string;
      status: 'active' | 'expired' | 'draft';
      notes: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    partyId: r.party_id,
    partyName: r.party_name,
    title: r.title,
    discountBps: r.discount_bps,
    paymentTermsDays: r.payment_terms_days,
    startDateIso: r.start_date_iso,
    endDateIso: r.end_date_iso,
    status: r.status,
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
  }));

  const invoices = (
    db
      .prepare('SELECT data_json, version, doc_kind FROM invoices WHERE business_id = ? ORDER BY issue_date_iso DESC, created_at DESC')
      .all(businessId) as Array<{ data_json: string; version?: number; doc_kind?: InvoiceRecord['docKind'] }>
  ).map((r) => {
    const parsed = JSON.parse(r.data_json) as InvoiceRecord;
    parsed.version = r.version ?? parsed.version ?? 1;
    parsed.docKind = parsed.docKind ?? r.doc_kind ?? 'invoice';
    return parsed;
  });

  const checks = (
    db
      .prepare('SELECT * FROM checks WHERE business_id = ? ORDER BY due_date_iso ASC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      direction: CheckRecord['direction'];
      party_id: string;
      party_name: string;
      sayad_id: string;
      serial_number: string;
      bank_name: string;
      amount_rial: number;
      issue_date_iso: string;
      due_date_iso: string;
      status: CheckRecord['status'];
      endorsed_to_party_id: string | null;
      endorsed_to_party_name: string | null;
      invoice_id: string | null;
      notes: string;
      version?: number;
      created_at: string;
      updated_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    direction: r.direction,
    partyId: r.party_id,
    partyName: r.party_name,
    sayadId: r.sayad_id,
    serialNumber: r.serial_number,
    bankName: r.bank_name,
    amountRial: r.amount_rial,
    issueDateIso: r.issue_date_iso,
    dueDateIso: r.due_date_iso,
    status: r.status,
    endorsedToPartyId: r.endorsed_to_party_id ?? undefined,
    endorsedToPartyName: r.endorsed_to_party_name ?? undefined,
    invoiceId: r.invoice_id ?? undefined,
    notes: r.notes,
    version: r.version ?? 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const expenses = (
    db
      .prepare('SELECT * FROM expenses WHERE business_id = ? ORDER BY date_iso DESC, created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      title: string;
      category: string;
      amount_rial: number;
      payment_source: 'cash' | 'bank';
      date_iso: string;
      status: ExpenseRecord['status'];
      notes: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    title: r.title,
    category: r.category,
    amountRial: r.amount_rial,
    paymentSource: r.payment_source,
    dateIso: r.date_iso,
    status: r.status,
    notes: r.notes,
    createdAt: r.created_at,
  }));

  const journalEntries = (
    db
      .prepare('SELECT * FROM journal_entries WHERE business_id = ? ORDER BY date_iso DESC, created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      date_iso: string;
      reference_type: JournalEntry['referenceType'];
      reference_id: string;
      description: string;
      lines_json: string;
      created_by: string;
      created_at: string;
      is_reversal: number;
      reverses_entry_id: string | null;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    dateIso: r.date_iso,
    referenceType: r.reference_type,
    referenceId: r.reference_id,
    description: r.description,
    lines: JSON.parse(r.lines_json),
    createdBy: r.created_by,
    createdAt: r.created_at,
    isReversal: r.is_reversal === 1,
    reversesEntryId: r.reverses_entry_id ?? undefined,
  }));

  const reviewQueue = (
    db
      .prepare('SELECT data_json, status, verified_fields_json FROM review_queue WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      data_json: string;
      status: OcrReviewItem['status'];
      verified_fields_json?: string | null;
    }>
  ).map((r) => {
    const parsed = JSON.parse(r.data_json) as OcrReviewItem;
    parsed.status = r.status;
    if (r.verified_fields_json) {
      try {
        const vf = JSON.parse(r.verified_fields_json);
        if (Array.isArray(vf)) parsed.verifiedFields = vf.map(String);
      } catch {
        // ignore malformed json
      }
    }
    return parsed;
  });

  const auditLogs = (
    db
      .prepare('SELECT * FROM audit_logs WHERE business_id = ? ORDER BY timestamp_iso DESC LIMIT 120')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      user_id: string;
      user_name: string;
      user_role: UserRole;
      action: string;
      target_type: string;
      target_id: string;
      summary: string;
      timestamp_iso: string;
      actor_type?: AuditLogEntry['actorType'];
      before_json?: string | null;
      after_json?: string | null;
      request_id?: string | null;
      ip_address?: string | null;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    userId: r.user_id,
    userName: r.user_name,
    userRole: r.user_role,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    summary: r.summary,
    timestampIso: r.timestamp_iso,
    actorType: r.actor_type ?? 'human',
    beforeJson: r.before_json ?? undefined,
    afterJson: r.after_json ?? undefined,
    requestId: r.request_id ?? undefined,
    ipAddress: r.ip_address ?? undefined,
  }));

  const messages = (
    db
      .prepare('SELECT * FROM messages WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      party_id: string;
      channel: InteractionMessage['channel'];
      tone: InteractionMessage['tone'];
      body: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    partyId: r.party_id,
    channel: r.channel,
    tone: r.tone,
    body: r.body,
    createdAt: r.created_at,
  }));

  const aiMemories = (
    db
      .prepare('SELECT * FROM ai_memories WHERE business_id = ? ORDER BY updated_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      scope: import('../src/engine/types.ts').AiMemoryItem['scope'];
      title: string;
      content: string;
      source: 'user' | 'assistant';
      created_by: string;
      updated_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    scope: r.scope,
    title: r.title,
    content: r.content,
    source: r.source,
    createdBy: r.created_by,
    updatedAt: r.updated_at,
  }));

  const automations = (
    db
      .prepare('SELECT * FROM automations WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      title: string;
      prompt_text: string;
      trigger_type: import('../src/engine/types.ts').AutomationRule['triggerType'];
      action_summary: string;
      enabled: number;
      last_run_at: string | null;
      last_result_summary: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    title: r.title,
    promptText: r.prompt_text,
    triggerType: r.trigger_type,
    actionSummary: r.action_summary,
    enabled: r.enabled === 1,
    lastRunAt: r.last_run_at ?? undefined,
    lastResultSummary: r.last_result_summary ?? undefined,
    createdAt: r.created_at,
  }));

  const paymentPromises = (
    db
      .prepare('SELECT * FROM payment_promises WHERE business_id = ? ORDER BY promised_date_iso ASC, created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      party_id: string;
      party_name: string;
      check_id: string | null;
      promised_date_iso: string;
      amount_rial: number;
      status: import('../src/engine/types.ts').PaymentPromise['status'];
      notes: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    partyId: r.party_id,
    partyName: r.party_name,
    checkId: r.check_id ?? undefined,
    promisedDateIso: r.promised_date_iso,
    amountRial: r.amount_rial,
    status: r.status,
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
  }));

  const employees = (
    db
      .prepare('SELECT * FROM employees WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      full_name: string;
      role_title: string;
      phone: string;
      base_salary_rial: number;
      advances_rial: number;
      hire_date_iso: string;
      status: 'active' | 'inactive';
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    fullName: r.full_name,
    roleTitle: r.role_title,
    phone: r.phone,
    baseSalaryRial: r.base_salary_rial,
    advancesRial: r.advances_rial,
    hireDateIso: r.hire_date_iso,
    status: r.status,
    createdAt: r.created_at,
  }));

  const fixedAssets = (
    db
      .prepare('SELECT * FROM fixed_assets WHERE business_id = ? ORDER BY purchase_date_iso DESC, created_at DESC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      asset_code: string;
      name: string;
      category: string;
      purchase_date_iso: string;
      purchase_cost_rial: number;
      useful_life_months: number;
      salvage_value_rial: number;
      status: 'active' | 'disposed';
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    assetCode: r.asset_code,
    name: r.name,
    category: r.category,
    purchaseDateIso: r.purchase_date_iso,
    purchaseCostRial: r.purchase_cost_rial,
    usefulLifeMonths: r.useful_life_months,
    salvageValueRial: r.salvage_value_rial,
    status: r.status,
    createdAt: r.created_at,
  }));

  const loans = (
    db
      .prepare('SELECT * FROM loans_obligations WHERE business_id = ? ORDER BY next_due_date_iso ASC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      lender_name: string;
      principal_rial: number;
      monthly_installment_rial: number;
      remaining_installments: number;
      next_due_date_iso: string;
      notes: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    lenderName: r.lender_name,
    principalRial: r.principal_rial,
    monthlyInstallmentRial: r.monthly_installment_rial,
    remainingInstallments: r.remaining_installments,
    nextDueDateIso: r.next_due_date_iso,
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
  }));

  const stockValuationLayers: StockValuationLayer[] = (
    db
      .prepare('SELECT * FROM stock_valuation_layers WHERE business_id = ? ORDER BY acquired_date_iso ASC, created_at ASC')
      .all(businessId) as Array<{
      id: string;
      business_id: string;
      product_id: string;
      warehouse_id: string | null;
      batch_id: string | null;
      source_type: StockValuationLayer['sourceType'];
      source_id: string | null;
      unit_cost_rial: number;
      initial_qty: number;
      remaining_qty: number;
      acquired_date_iso: string;
      created_at: string;
    }>
  ).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    productId: r.product_id,
    warehouseId: r.warehouse_id ?? undefined,
    batchId: r.batch_id ?? undefined,
    sourceType: r.source_type,
    sourceId: r.source_id ?? undefined,
    unitCostRial: r.unit_cost_rial,
    initialQty: r.initial_qty,
    remainingQty: r.remaining_qty,
    acquiredDateIso: r.acquired_date_iso,
    createdAt: r.created_at,
  }));

  const userPolicies: UserPolicy[] = (
    db
      .prepare('SELECT * FROM user_policies WHERE business_id = ? ORDER BY full_name ASC')
      .all(businessId) as Array<{
      user_id: string;
      full_name: string;
      role: RoleId;
      active: number;
      shift_json: string;
      approval_limit_rial: number;
      allowed_warehouse_ids_json: string;
      allowed_customer_group_ids_json: string;
      commission_rate_pct: number | null;
      monthly_target_rial: number | null;
      can_override_after_hours: number;
      requires_second_approver_above_rial: number | null;
      can_access_payroll?: number | null;
    }>
  ).map((r) => ({
    userId: r.user_id,
    fullName: r.full_name,
    role: r.role,
    active: r.active === 1,
    shift: JSON.parse(r.shift_json),
    approvalLimitRial: r.approval_limit_rial,
    allowedWarehouseIds: JSON.parse(r.allowed_warehouse_ids_json),
    allowedCustomerGroupIds: JSON.parse(r.allowed_customer_group_ids_json),
    commissionRatePct: r.commission_rate_pct ?? undefined,
    monthlyTargetRial: r.monthly_target_rial ?? undefined,
    canOverrideAfterHours: r.can_override_after_hours === 1,
    requiresSecondApproverAboveRial: r.requires_second_approver_above_rial ?? undefined,
    canAccessPayroll:
      r.role === 'admin' || r.role === 'hr' ? true : Number(r.can_access_payroll ?? 0) === 1,
  }));

  const handoffRows = db
    .prepare('SELECT * FROM pod_handoff_items WHERE business_id = ? ORDER BY updated_at DESC')
    .all(businessId) as Array<{
    id: string;
    pod_id: string;
    kind: PodHandoffItem['kind'];
    title_fa: string;
    stage: LifecycleStage;
    created_by_user_id: string;
    assigned_to_user_id: string | null;
    amount_rial: number | null;
    trace_json: string;
    low_confidence_fields_json: string;
    created_at_jalali: string;
    updated_at_jalali: string;
  }>;

  const workPods: WorkPod[] = (
    db
      .prepare('SELECT * FROM work_pods WHERE business_id = ? ORDER BY created_at ASC')
      .all(businessId) as Array<{
      id: string;
      name_fa: string;
      member_user_ids_json: string;
      allowed_kinds_json: string;
      auto_draft_for_target_role: number;
      pinned_notes_json: string;
    }>
  ).map((pod) => ({
    id: pod.id,
    nameFa: pod.name_fa,
    memberUserIds: JSON.parse(pod.member_user_ids_json) as string[],
    allowedKinds: JSON.parse(pod.allowed_kinds_json) as PodHandoffItem['kind'][],
    autoDraftForTargetRole: pod.auto_draft_for_target_role === 1,
    pinnedNotes: JSON.parse(pod.pinned_notes_json) as string[],
    items: handoffRows
      .filter((h) => h.pod_id === pod.id)
      .map((h) => ({
        id: h.id,
        podId: h.pod_id,
        kind: h.kind,
        titleFa: h.title_fa,
        stage: h.stage,
        createdByUserId: h.created_by_user_id,
        assignedToUserId: h.assigned_to_user_id ?? undefined,
        amountRial: h.amount_rial ?? undefined,
        trace: JSON.parse(h.trace_json) as DocumentSourceTrace,
        lowConfidenceFields: JSON.parse(h.low_confidence_fields_json) as string[],
        createdAtJalali: h.created_at_jalali,
        updatedAtJalali: h.updated_at_jalali,
      })),
  }));

  const payrollRuns: PayrollRun[] = (
    db
      .prepare('SELECT * FROM payroll_runs WHERE business_id = ? ORDER BY created_at DESC')
      .all(businessId) as Array<{
      id: string;
      period_jalali: string;
      status: PayrollRun['status'];
      policy_disclaimer_fa: string;
      lines_json: string;
      journal_entry_id: string | null;
    }>
  ).map((r) => ({
    id: r.id,
    periodJalali: r.period_jalali,
    status: r.status,
    policyDisclaimerFa: r.policy_disclaimer_fa,
    lines: JSON.parse(r.lines_json) as PayrollLine[],
    journalEntryId: r.journal_entry_id ?? undefined,
  }));

  const activeUserPolicy = currentUser
    ? userPolicies.find((p) => p.userId === currentUser.id) ?? null
    : null;
  const effectiveRoleId: RoleId = activeUserPolicy
    ? activeUserPolicy.role
    : currentUser
      ? userRoleToRoleId(currentUser.role)
      : 'admin';
  const roleWorkspaceConfig = ROLE_WORKSPACE_CONFIGS[effectiveRoleId];

  return {
    business,
    businesses: listAllBusinesses(),
    users: listBusinessUsers(businessId),
    parties,
    partyActivities,
    products,
    productSuppliers,
    warehouses,
    batches,
    stockValuationLayers,
    inventoryMovements,
    contracts,
    invoices,
    checks,
    expenses,
    journalEntries,
    reviewQueue,
    auditLogs,
    messages,
    aiMemories,
    automations,
    paymentPromises,
    employees,
    fixedAssets,
    loans,
    userPolicies,
    activeUserPolicy,
    roleWorkspaceConfig,
    workPods,
    payrollRuns,
  };
}

/**
 * Trusted internal-only snapshot containing full business records.
 * NEVER return this directly from HTTP endpoints — use getUserScopedWorkspaceSnapshot instead.
 */
export const getInternalBusinessSnapshot = getWorkspaceSnapshot;
