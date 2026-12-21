import type { DatabaseSync } from 'node:sqlite';
import {
  computeInvoiceTotals,
  generateJournalForCheckReceipt,
  generateJournalForExpense,
  generateJournalForInvoice,
} from '../src/engine/accounting.ts';
import { addDaysIso, todayIsoDate } from '../src/engine/jalali.ts';
import { tomanToRial } from '../src/engine/money.ts';
import type {
  AiMemoryItem,
  AutomationRule,
  Business,
  CheckRecord,
  ExpenseRecord,
  InstitutionalContract,
  InventoryMovement,
  InvoiceRecord,
  Party,
  Product,
  ProductBatch,
  UserRole,
  Warehouse,
} from '../src/engine/types.ts';
import { hashPassword } from './auth.ts';

/** Test and demo fixtures are never written into a production database. */
export function shouldSeedDemoFixtures(environment: string | undefined = process.env.NODE_ENV): boolean {
  return environment !== 'production';
}

export function ensureDefaultWarehousesAndMemoriesForBahar(db: DatabaseSync): void {
  if (!shouldSeedDemoFixtures()) return;
  const nowIso = new Date().toISOString();
  const today = todayIsoDate();

  const baharWhCount = db
    .prepare("SELECT COUNT(*) as c FROM warehouses WHERE business_id = 'biz_bahar'")
    .get() as { c: number };
  if (baharWhCount.c === 0) {
    db.prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('wh_bahar_main', 'biz_bahar', 'انبار مرکزی بهار', 'WH-01', 'تهران - خیابان بهار', 1, nowIso);
    db.prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('wh_bahar_cold', 'biz_bahar', 'سردخانه لبنیات', 'WH-02', 'انبار یخچالی شرق', 0, nowIso);
  }

  const newWhCount = db
    .prepare("SELECT COUNT(*) as c FROM warehouses WHERE business_id = 'biz_new'")
    .get() as { c: number };
  if (newWhCount.c === 0) {
    db.prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('wh_new_main', 'biz_new', 'انبار اصلی', 'WH-01', 'دفتر مرکزی', 1, nowIso);
  }

  const memCount = db
    .prepare("SELECT COUNT(*) as c FROM ai_memories WHERE business_id = 'biz_bahar'")
    .get() as { c: number };
  if (memCount.c === 0) {
    const memories: AiMemoryItem[] = [
      {
        id: 'mem_bahar_1',
        businessId: 'biz_bahar',
        scope: 'pricing',
        title: 'سقف اعتبار مشتریان نسیه',
        content: 'فروش نسیه بیش از ۱۵ میلیون تومان برای مشتریان بدون چک ثبت‌شده نیاز به تأیید مدیر دارد.',
        source: 'user',
        createdBy: 'usr_owner',
        updatedAt: nowIso,
      },
      {
        id: 'mem_bahar_2',
        businessId: 'biz_bahar',
        scope: 'business',
        title: 'اولویت پرداخت چک‌های تامین‌کننده',
        content: 'چک‌های شرکت پارس‌دشت همیشه باید ۳ روز قبل از سررسید موجودی بانک بررسی شوند.',
        source: 'assistant',
        createdBy: 'usr_owner',
        updatedAt: addDaysIso(today, -1),
      },
    ];
    const stmt = db.prepare(
      `INSERT INTO ai_memories (id, business_id, scope, title, content, source, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const m of memories) {
      stmt.run(m.id, m.businessId, m.scope, m.title, m.content, m.source, m.createdBy, m.updatedAt);
    }
  }

  const autoCount = db
    .prepare("SELECT COUNT(*) as c FROM automations WHERE business_id = 'biz_bahar'")
    .get() as { c: number };
  if (autoCount.c === 0) {
    const autos: AutomationRule[] = [
      {
        id: 'auto_bahar_1',
        businessId: 'biz_bahar',
        title: 'شناسایی صبحگاهی بدهی‌های معوق',
        promptText: 'هر روز صبح مشتریان دارای فاکتور سررسیدگذشته را پیدا کن و فهرست پیگیری بساز',
        triggerType: 'overdue_check',
        actionSummary: 'اسکن مانده فاکتورهای نسیه و رتبه‌بندی ریسک مشتریان',
        enabled: true,
        lastRunAt: nowIso,
        lastResultSummary: '۲ مشتری معوق شناسایی شدند.',
        createdAt: nowIso,
      },
      {
        id: 'auto_bahar_2',
        businessId: 'biz_bahar',
        title: 'پایش کالاهای نزدیک به حداقل موجودی',
        promptText: 'وقتی موجودی کالا به نقطه سفارش رسید هشدار خرید بده',
        triggerType: 'low_stock',
        actionSummary: 'مقایسه موجودی انبار با نقطه سفارش و پیشنهاد مقدار خرید',
        enabled: true,
        lastRunAt: nowIso,
        lastResultSummary: 'بررسی خودکار موجودی فعال است.',
        createdAt: nowIso,
      },
    ];
    const stmt = db.prepare(
      `INSERT INTO automations (id, business_id, title, prompt_text, trigger_type, action_summary, enabled, last_run_at, last_result_summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of autos) {
      stmt.run(
        a.id,
        a.businessId,
        a.title,
        a.promptText,
        a.triggerType,
        a.actionSummary,
        a.enabled ? 1 : 0,
        a.lastRunAt ?? null,
        a.lastResultSummary ?? null,
        a.createdAt
      );
    }
  }
}

export function ensureMedicalDemoBusiness(db: DatabaseSync): void {
  if (!shouldSeedDemoFixtures()) return;
  const existing = db.prepare("SELECT id FROM businesses WHERE id = 'biz_medical'").get();
  if (existing) {
    enrichMedicalMasterData(db);
    return;
  }

  const today = todayIsoDate();
  const nowIso = new Date().toISOString();
  const bizId = 'biz_medical';

  const medBiz: Business = {
    id: bizId,
    name: 'تجهیزات پزشکی سلامت‌پویا',
    tradeSegment: 'توزیع ملزومات و مصرفی پزشکی و بیمارستانی',
    ownerName: 'دکتر مهران فرهادی',
    settings: {
      enableMoadianPrep: true,
      defaultTaxRateBps: 0,
      lockedUntilIso: null,
      currencyDisplay: 'toman',
      language: 'fa',
      enabledModules: ['medical_supplies'],
    },
    createdAt: nowIso,
  };

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(bizId, medBiz.name, medBiz.tradeSegment, medBiz.ownerName, JSON.stringify(medBiz.settings), nowIso);

  const users: Array<{ id: string; name: string; login: string; role: UserRole; pass: string }> = [
    { id: 'usr_med_owner', name: 'دکتر مهران فرهادی', login: '09122000001', role: 'owner', pass: 'Med@1405' },
    { id: 'usr_med_acc', name: 'سارا کاظمی', login: '09122000002', role: 'accountant', pass: 'MedAcc@1405' },
    { id: 'usr_med_wh', name: 'امیرحسین رضوی', login: '09122000003', role: 'warehouse', pass: 'MedWh@1405' },
  ];
  const insertUser = db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const u of users) {
    insertUser.run(u.id, bizId, u.name, u.login, hashPassword(u.pass), u.role, nowIso);
  }

  const warehouses: Warehouse[] = [
    {
      id: 'wh_med_central',
      businessId: bizId,
      name: 'انبار مرکزی تجهیزات پزشکی',
      code: 'MED-01',
      location: 'تهران - شهرک صنعتی پارس',
      isDefault: true,
      createdAt: nowIso,
    },
    {
      id: 'wh_med_sterile',
      businessId: bizId,
      name: 'انبار استریل و سردخانه',
      code: 'MED-02',
      location: 'تهران - اتاق کنترل دما',
      isDefault: false,
      createdAt: nowIso,
    },
  ];
  const insertWh = db.prepare(
    `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const w of warehouses) {
    insertWh.run(w.id, w.businessId, w.name, w.code, w.location, w.isDefault ? 1 : 0, w.createdAt);
  }

  const parties: Party[] = [
    {
      id: 'pty_med_hospital',
      businessId: bizId,
      name: 'بیمارستان تخصصی مهرگان',
      type: 'customer',
      phone: '02188441200',
      nationalOrEconomicId: '14004512980',
      creditLimitRial: tomanToRial(250_000_000),
      organizationType: 'hospital',
      pricingTier: 'institutional',
      contractDiscountBps: 700,
      notes: 'قرارداد سالانه تامین ملزومات اتاق عمل - تسویه ۴۵ روزه',
      createdAt: nowIso,
    },
    {
      id: 'pty_med_clinic',
      businessId: bizId,
      name: 'کلینیک جراحی و درمانگاه نور',
      type: 'customer',
      phone: '02144228810',
      nationalOrEconomicId: '14008811230',
      creditLimitRial: tomanToRial(80_000_000),
      organizationType: 'clinic',
      pricingTier: 'wholesale',
      contractDiscountBps: 300,
      notes: 'سفارش هفتگی دستکش و سرنگ استریل',
      createdAt: nowIso,
    },
    {
      id: 'pty_med_supplier',
      businessId: bizId,
      name: 'شرکت تولیدی طب‌پارس کیمیا',
      type: 'supplier',
      phone: '02166994411',
      nationalOrEconomicId: '10103214560',
      creditLimitRial: tomanToRial(300_000_000),
      organizationType: 'distributor',
      pricingTier: 'standard',
      contractDiscountBps: 0,
      notes: 'تأمین‌کننده اصلی سرنگ و ست سرم',
      createdAt: nowIso,
    },
  ];
  const insertParty = db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, organization_type, pricing_tier, contract_discount_bps, notes, version, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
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
      p.organizationType ?? 'retail',
      p.pricingTier ?? 'standard',
      p.contractDiscountBps ?? 0,
      p.notes ?? '',
      nowIso,
      p.createdAt
    );
  }

  const products: Product[] = [
    {
      id: 'prd_med_glove',
      businessId: bizId,
      sku: 'MED-GLV-M',
      name: 'دستکش جراحی لاتکس استریل (بسته ۵۰ جفتی)',
      unit: 'بسته',
      unitPriceRial: tomanToRial(1_850_000),
      costPriceRial: tomanToRial(1_420_000),
      stockQty: 180,
      minStockThreshold: 40,
      reorderPoint: 60,
      brand: 'سوپا (SUPA)',
      category: 'دستکش و پوشش استریل',
      storageCondition: 'دمای محیط خشک (۱۵ تا ۲۵ درجه)',
      trackBatches: true,
      variants: [
        { id: 'v_70', label: 'سایز ۷.۰ - سفید', size: '7.0', color: 'سفید' },
        { id: 'v_75', label: 'سایز ۷.۵ - کرم', size: '7.5', color: 'کرم' },
      ],
    },
    {
      id: 'prd_med_syringe',
      businessId: bizId,
      sku: 'MED-SYR-5ML',
      name: 'سرنگ ۵ سی‌سی لوئرلاک استریل (کارتن ۲۰۰ عددی)',
      unit: 'کارتن',
      unitPriceRial: tomanToRial(980_000),
      costPriceRial: tomanToRial(740_000),
      stockQty: 145,
      minStockThreshold: 35,
      reorderPoint: 50,
      brand: 'آوا (AVA)',
      category: 'تزریق و سرنگ',
      storageCondition: 'محیط خشک و دور از نور مستقیم',
      trackBatches: true,
    },
    {
      id: 'prd_med_ivset',
      businessId: bizId,
      sku: 'MED-IV-100',
      name: 'ست سرم فیلتردار استریل (بسته ۱۰۰ عددی)',
      unit: 'بسته',
      unitPriceRial: tomanToRial(1_450_000),
      costPriceRial: tomanToRial(1_120_000),
      stockQty: 28,
      minStockThreshold: 35,
      reorderPoint: 45,
      brand: 'مدی‌تک',
      category: 'تزریق و سرم',
      storageCondition: 'دمای کنترل‌شده (۱۵ تا ۳۰ درجه)',
      trackBatches: true,
    },
    {
      id: 'prd_med_mask',
      businessId: bizId,
      sku: 'MED-MSK-N95',
      name: 'ماسک جراحی سه‌لایه و N95 بیمارستانی (بسته ۵۰ عددی)',
      unit: 'بسته',
      unitPriceRial: tomanToRial(620_000),
      costPriceRial: tomanToRial(450_000),
      stockQty: 95,
      minStockThreshold: 25,
      reorderPoint: 40,
      brand: 'حریرتاب',
      category: 'حفاظت فردی',
      storageCondition: 'دمای محیط',
      trackBatches: true,
    },
  ];
  const insertProduct = db.prepare(
    `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold, brand, category, storage_condition, reorder_point, variants_json, track_batches, version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const pr of products) {
    insertProduct.run(
      pr.id,
      pr.businessId,
      pr.sku,
      pr.name,
      pr.unit,
      pr.unitPriceRial,
      pr.costPriceRial,
      pr.stockQty,
      pr.minStockThreshold,
      pr.brand ?? null,
      pr.category ?? null,
      pr.storageCondition ?? null,
      pr.reorderPoint ?? pr.minStockThreshold,
      pr.variants ? JSON.stringify(pr.variants) : null,
      pr.trackBatches ? 1 : 0,
      nowIso
    );
  }

  const batches: ProductBatch[] = [
    {
      id: 'bat_glv_01',
      businessId: bizId,
      productId: 'prd_med_glove',
      warehouseId: 'wh_med_sterile',
      lotNumber: 'LOT-GLV-2601',
      mfgDateIso: addDaysIso(today, -320),
      expiryDateIso: addDaysIso(today, 22), // Near-expiry within 30 days -> FEFO prioritizes!
      qtyOnHand: 60,
      costPriceRial: tomanToRial(1_420_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -30),
    },
    {
      id: 'bat_glv_02',
      businessId: bizId,
      productId: 'prd_med_glove',
      warehouseId: 'wh_med_central',
      lotNumber: 'LOT-GLV-2609',
      mfgDateIso: addDaysIso(today, -60),
      expiryDateIso: addDaysIso(today, 420),
      qtyOnHand: 120,
      costPriceRial: tomanToRial(1_420_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -15),
    },
    {
      id: 'bat_syr_01',
      businessId: bizId,
      productId: 'prd_med_syringe',
      warehouseId: 'wh_med_central',
      lotNumber: 'LOT-SYR-994A',
      mfgDateIso: addDaysIso(today, -240),
      expiryDateIso: addDaysIso(today, 65),
      qtyOnHand: 45,
      costPriceRial: tomanToRial(740_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -25),
    },
    {
      id: 'bat_syr_02',
      businessId: bizId,
      productId: 'prd_med_syringe',
      warehouseId: 'wh_med_central',
      lotNumber: 'LOT-SYR-998B',
      mfgDateIso: addDaysIso(today, -45),
      expiryDateIso: addDaysIso(today, 510),
      qtyOnHand: 100,
      costPriceRial: tomanToRial(740_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -10),
    },
    {
      id: 'bat_iv_01',
      businessId: bizId,
      productId: 'prd_med_ivset',
      warehouseId: 'wh_med_sterile',
      lotNumber: 'LOT-IV-512',
      mfgDateIso: addDaysIso(today, -120),
      expiryDateIso: addDaysIso(today, 280),
      qtyOnHand: 28,
      costPriceRial: tomanToRial(1_120_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -20),
    },
    {
      id: 'bat_msk_01',
      businessId: bizId,
      productId: 'prd_med_mask',
      warehouseId: 'wh_med_central',
      lotNumber: 'LOT-MSK-304',
      mfgDateIso: addDaysIso(today, -90),
      expiryDateIso: addDaysIso(today, 340),
      qtyOnHand: 95,
      costPriceRial: tomanToRial(450_000),
      supplierId: 'pty_med_supplier',
      recallStatus: 'active',
      createdAt: addDaysIso(today, -18),
    },
  ];
  const insertBatch = db.prepare(
    `INSERT INTO product_batches (id, business_id, product_id, warehouse_id, lot_number, mfg_date_iso, expiry_date_iso, qty_on_hand, cost_price_rial, supplier_id, recall_status, recall_notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const b of batches) {
    insertBatch.run(
      b.id,
      b.businessId,
      b.productId,
      b.warehouseId,
      b.lotNumber,
      b.mfgDateIso,
      b.expiryDateIso,
      b.qtyOnHand,
      b.costPriceRial,
      b.supplierId ?? null,
      b.recallStatus,
      b.recallNotes ?? null,
      b.createdAt
    );
  }

  const movements: InventoryMovement[] = batches.map((b, idx) => ({
    id: `mov_med_init_${idx + 1}`,
    businessId: bizId,
    productId: b.productId,
    warehouseId: b.warehouseId,
    batchId: b.id,
    movementType: 'purchase_receipt',
    qtyDelta: b.qtyOnHand,
    unitCostRial: b.costPriceRial,
    referenceType: 'opening_batch',
    referenceId: b.id,
    notes: `موجودی اولیه بچ ${b.lotNumber}`,
    createdBy: 'usr_med_wh',
    createdAt: b.createdAt,
  }));
  const insertMov = db.prepare(
    `INSERT INTO inventory_movements (id, business_id, product_id, warehouse_id, batch_id, movement_type, qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const m of movements) {
    insertMov.run(
      m.id,
      m.businessId,
      m.productId,
      m.warehouseId,
      m.batchId ?? null,
      m.movementType,
      m.qtyDelta,
      m.unitCostRial,
      m.referenceType ?? null,
      m.referenceId ?? null,
      m.notes ?? null,
      m.createdBy,
      m.createdAt
    );
  }

  const contract: InstitutionalContract = {
    id: 'ctr_med_mehrgan',
    businessId: bizId,
    partyId: 'pty_med_hospital',
    partyName: 'بیمارستان تخصصی مهرگان',
    title: 'قرارداد تأمین مصرفی اتاق عمل ۱۴۰۵',
    discountBps: 700, // 7% institutional discount
    paymentTermsDays: 45,
    startDateIso: addDaysIso(today, -60),
    endDateIso: addDaysIso(today, 305),
    status: 'active',
    notes: 'ارسال اولویت‌دار با بچ‌های استریل معتبر و گواهی تطابق',
    createdAt: nowIso,
  };
  db.prepare(
    `INSERT INTO institutional_contracts (id, business_id, party_id, party_name, title, discount_bps, payment_terms_days, start_date_iso, end_date_iso, status, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    contract.id,
    contract.businessId,
    contract.partyId,
    contract.partyName,
    contract.title,
    contract.discountBps,
    contract.paymentTermsDays,
    contract.startDateIso,
    contract.endDateIso,
    contract.status,
    contract.notes ?? '',
    contract.createdAt
  );

  // Confirmed sale invoice with batch allocations (enables immediate recall trace demo!)
  const inv1Id = 'inv_med_1';
  const inv1Comp = computeInvoiceTotals(
    {
      type: 'sale',
      partyId: 'pty_med_hospital',
      issueDateIso: addDaysIso(today, -7),
      dueDateIso: addDaysIso(today, 38),
      paidBankRial: tomanToRial(25_000_000),
      lines: [
        {
          productId: 'prd_med_glove',
          description: 'دستکش جراحی لاتکس استریل (بسته ۵۰ جفتی)',
          qty: 20,
          unit: 'بسته',
          unitPriceRial: tomanToRial(1_850_000),
          discountRial: tomanToRial(2_590_000),
        },
        {
          productId: 'prd_med_syringe',
          description: 'سرنگ ۵ سی‌سی لوئرلاک استریل (کارتن ۲۰۰ عددی)',
          qty: 15,
          unit: 'کارتن',
          unitPriceRial: tomanToRial(980_000),
          discountRial: tomanToRial(1_029_000),
        },
      ],
    },
    inv1Id
  );

  const inv1: InvoiceRecord = {
    id: inv1Id,
    businessId: bizId,
    number: 'F-2001',
    type: 'sale',
    docKind: 'invoice',
    status: 'confirmed',
    partyId: 'pty_med_hospital',
    partyName: 'بیمارستان تخصصی مهرگان',
    issueDateIso: addDaysIso(today, -7),
    dueDateIso: addDaysIso(today, 38),
    warehouseId: 'wh_med_sterile',
    batchAllocations: [
      {
        lineIndex: 0,
        productId: 'prd_med_glove',
        batchId: 'bat_glv_01',
        lotNumber: 'LOT-GLV-2601',
        expiryDateIso: addDaysIso(today, 22),
        qty: 20,
      },
      {
        lineIndex: 1,
        productId: 'prd_med_syringe',
        batchId: 'bat_syr_01',
        lotNumber: 'LOT-SYR-994A',
        expiryDateIso: addDaysIso(today, 65),
        qty: 15,
      },
    ],
    notes: 'تخصیص خودکار FEFO بر اساس قرارداد بیمارستان مهرگان',
    createdBy: 'usr_med_owner',
    createdAt: addDaysIso(today, -7),
    confirmedAt: addDaysIso(today, -7),
    ...inv1Comp,
  };

  const pur1Id = 'inv_med_p1';
  const pur1Comp = computeInvoiceTotals(
    {
      type: 'purchase',
      partyId: 'pty_med_supplier',
      issueDateIso: addDaysIso(today, -15),
      dueDateIso: addDaysIso(today, 15),
      paidBankRial: tomanToRial(40_000_000),
      lines: [
        {
          productId: 'prd_med_glove',
          description: 'دستکش جراحی لاتکس استریل (بسته ۵۰ جفتی)',
          qty: 40,
          unit: 'بسته',
          unitPriceRial: tomanToRial(1_420_000),
        },
      ],
    },
    pur1Id
  );
  const pur1: InvoiceRecord = {
    id: pur1Id,
    businessId: bizId,
    number: 'P-2001',
    type: 'purchase',
    docKind: 'invoice',
    status: 'confirmed',
    partyId: 'pty_med_supplier',
    partyName: 'شرکت تولیدی طب‌پارس کیمیا',
    issueDateIso: addDaysIso(today, -15),
    dueDateIso: addDaysIso(today, 15),
    warehouseId: 'wh_med_central',
    notes: 'ورود بچ LOT-GLV-2609 به انبار',
    createdBy: 'usr_med_wh',
    createdAt: addDaysIso(today, -15),
    confirmedAt: addDaysIso(today, -15),
    ...pur1Comp,
  };

  const insertInv = db.prepare(
    `INSERT INTO invoices (id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at, doc_kind, version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const inv of [pur1, inv1]) {
    insertInv.run(
      inv.id,
      inv.businessId,
      inv.number,
      inv.type,
      inv.status,
      inv.partyId,
      inv.partyName,
      inv.issueDateIso,
      inv.dueDateIso,
      JSON.stringify(inv),
      inv.createdBy,
      inv.createdAt,
      inv.confirmedAt ?? null,
      inv.docKind ?? 'invoice',
      nowIso
    );
  }

  const insertJournal = db.prepare(
    `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
  );
  for (const inv of [pur1, inv1]) {
    const j = generateJournalForInvoice(inv, nowIso);
    insertJournal.run(
      j.id,
      j.businessId,
      j.dateIso,
      j.referenceType,
      j.referenceId,
      j.description,
      JSON.stringify(j.lines),
      j.createdBy,
      j.createdAt
    );
  }

  const chk: CheckRecord = {
    id: 'chk_med_1',
    businessId: bizId,
    direction: 'receivable',
    partyId: 'pty_med_clinic',
    partyName: 'کلینیک جراحی و درمانگاه نور',
    sayadId: '9876543210123456',
    serialNumber: '884410',
    bankName: 'بانک سامان',
    amountRial: tomanToRial(22_000_000),
    issueDateIso: addDaysIso(today, -10),
    dueDateIso: addDaysIso(today, 4),
    status: 'in_flow',
    notes: 'چک صیادی تسویه تجهیزات درمانگاه نور',
    version: 1,
    createdAt: addDaysIso(today, -10),
    updatedAt: addDaysIso(today, -10),
  };
  db.prepare(
    `INSERT INTO checks (id, business_id, direction, party_id, party_name, sayad_id, serial_number, bank_name, amount_rial, issue_date_iso, due_date_iso, status, endorsed_to_party_id, endorsed_to_party_name, invoice_id, notes, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 1, ?, ?)`
  ).run(
    chk.id,
    chk.businessId,
    chk.direction,
    chk.partyId,
    chk.partyName,
    chk.sayadId,
    chk.serialNumber,
    chk.bankName,
    chk.amountRial,
    chk.issueDateIso,
    chk.dueDateIso,
    chk.status,
    chk.notes ?? '',
    chk.createdAt,
    chk.updatedAt
  );
  const jChk = generateJournalForCheckReceipt(chk, 'usr_med_owner', nowIso);
  insertJournal.run(
    jChk.id,
    jChk.businessId,
    jChk.dateIso,
    jChk.referenceType,
    jChk.referenceId,
    jChk.description,
    JSON.stringify(jChk.lines),
    jChk.createdBy,
    jChk.createdAt
  );

  const exp: ExpenseRecord = {
    id: 'exp_med_1',
    businessId: bizId,
    title: 'حمل یخچال‌دار سفارش‌های بیمارستان مهرگان',
    category: 'لجستیک و زنجیره سرد',
    amountRial: tomanToRial(3_200_000),
    paymentSource: 'bank',
    dateIso: addDaysIso(today, -3),
    status: 'confirmed',
    notes: 'ارسال استاندارد دمای کنترل‌شده',
    createdAt: addDaysIso(today, -3),
  };
  db.prepare(
    `INSERT INTO expenses (id, business_id, title, category, amount_rial, payment_source, date_iso, status, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    exp.id,
    exp.businessId,
    exp.title,
    exp.category,
    exp.amountRial,
    exp.paymentSource,
    exp.dateIso,
    exp.status,
    exp.notes ?? '',
    exp.createdAt
  );
  const jExp = generateJournalForExpense(exp, 'usr_med_owner', nowIso);
  insertJournal.run(
    jExp.id,
    jExp.businessId,
    jExp.dateIso,
    jExp.referenceType,
    jExp.referenceId,
    jExp.description,
    JSON.stringify(jExp.lines),
    jExp.createdBy,
    jExp.createdAt
  );

  // AI Memories & Automations for medical module
  db.prepare(
    `INSERT INTO ai_memories (id, business_id, scope, title, content, source, created_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'mem_med_1',
    bizId,
    'policy',
    'الزام تخصیص FEFO برای ملزومات استریل',
    'در همه فروش‌های دستکش، سرنگ و ست سرم، همیشه بچ با نزدیک‌ترین تاریخ انقضا (بیش از ۶۰ روز برای بیمارستان مهرگان) انتخاب شود.',
    'user',
    'usr_med_owner',
    nowIso
  );
  db.prepare(
    `INSERT INTO automations (id, business_id, title, prompt_text, trigger_type, action_summary, enabled, last_run_at, last_result_summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    'auto_med_1',
    bizId,
    'هشدار انقضای بچ‌های پزشکی (۳۰ روزه)',
    'هر روز صبح بچ‌های زیر ۳۰ روز مانده به انقضا را برای خروج سریع یا قرنطینه لیست کن',
    'expiry_watch',
    'پایش تاریخ انقضای تمام لات‌ها و صدور هشدار FEFO',
    nowIso,
    '۱ بچ نزدیک انقضا (LOT-GLV-2601) شناسایی شد.',
    nowIso
  );

  enrichMedicalMasterData(db);
}

export function enrichMedicalMasterData(db: DatabaseSync): void {
  const today = todayIsoDate();
  const nowIso = new Date().toISOString();
  const bizId = 'biz_medical';

  // Ensure salesperson & buyer users exist for biz_medical
  const extraUsers: Array<{ id: string; name: string; login: string; role: UserRole; pass: string }> = [
    { id: 'usr_med_sales', name: 'سعید حسینی', login: '09122000004', role: 'salesperson', pass: 'MedSales@1405' },
    { id: 'usr_med_buyer', name: 'نرگس رادمهر', login: '09122000005', role: 'buyer', pass: 'MedBuy@1405' },
  ];
  for (const u of extraUsers) {
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(u.id);
    if (!exists) {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(u.id, bizId, u.name, u.login, hashPassword(u.pass), u.role, nowIso);
    }
  }

  // Ensure second medical supplier & enriched party fields
  const sup2 = db.prepare("SELECT id FROM parties WHERE id = 'pty_med_supplier2'").get();
  if (!sup2) {
    db.prepare(
      `INSERT INTO parties (
        id, business_id, name, type, phone, secondary_phone, contact_person, email, address, city, postal_code,
        national_or_economic_id, credit_limit_rial, payment_terms_days, organization_type, customer_group,
        pricing_tier, contract_discount_bps, supplied_categories_json, supplied_brands_json, notes, version, updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      'pty_med_supplier2',
      bizId,
      'بازرگانی تجهیزات طب‌گستر ایرانیان',
      'supplier',
      '02188903344',
      '09123344556',
      'مهندس رضا شریفی',
      'sales@tebgostar.ir',
      'تهران، خیابان ولیعصر، کوچه پزشک‌نیا، پلاک ۱۲',
      'تهران',
      '1415598711',
      '10107654321',
      tomanToRial(220_000_000),
      30,
      'distributor',
      'distributor',
      'standard',
      0,
      JSON.stringify(['تزریق و سرم', 'پانسمان و جراحی', 'چسب و نیدل']),
      JSON.stringify(['آوا', 'بی‌دی (BD)', 'سوپا', 'تری‌ام (3M)']),
      'تأمین‌کننده تخصصی آنژیوکت، سرسوزن و چسب جراحی با ارسال ۲۴ ساعته',
      nowIso,
      addDaysIso(today, -45)
    );
  }

  // Backfill rich party fields only where missing (NULL)
  db.prepare(
    `UPDATE parties SET
      contact_person = COALESCE(contact_person, ?),
      address = COALESCE(address, ?),
      city = COALESCE(city, ?),
      customer_group = COALESCE(customer_group, ?),
      assigned_salesperson_id = COALESCE(assigned_salesperson_id, ?),
      assigned_salesperson_name = COALESCE(assigned_salesperson_name, ?),
      payment_terms_days = COALESCE(payment_terms_days, ?),
      last_contact_iso = COALESCE(last_contact_iso, ?),
      next_follow_up_iso = COALESCE(next_follow_up_iso, ?),
      follow_up_note = COALESCE(follow_up_note, ?)
    WHERE id = 'pty_med_hospital' AND business_id = ?`
  ).run(
    'خانم دکتر مرادی (مسئول خرید بیمارستان)',
    'تهران، بزرگراه رسالت، جنب پارک علم، پلاک ۸۴',
    'تهران',
    'hospital',
    'usr_med_sales',
    'سعید حسینی',
    45,
    addDaysIso(today, -3),
    addDaysIso(today, 4),
    'پیگیری تمدید سفارش ماهانه دستکش سایز ۷.۵ و ست سرم',
    bizId
  );

  db.prepare(
    `UPDATE parties SET
      contact_person = COALESCE(contact_person, ?),
      address = COALESCE(address, ?),
      city = COALESCE(city, ?),
      customer_group = COALESCE(customer_group, ?),
      assigned_salesperson_id = COALESCE(assigned_salesperson_id, ?),
      assigned_salesperson_name = COALESCE(assigned_salesperson_name, ?),
      payment_terms_days = COALESCE(payment_terms_days, ?),
      last_contact_iso = COALESCE(last_contact_iso, ?),
      next_follow_up_iso = COALESCE(next_follow_up_iso, ?),
      follow_up_note = COALESCE(follow_up_note, ?)
    WHERE id = 'pty_med_clinic' AND business_id = ?`
  ).run(
    'آقای مهندس نادری (تدارکات کلینیک)',
    'تهران، بلوار فردوس شرق، نبش خیابان رامین، پلاک ۲۱',
    'تهران',
    'clinic',
    'usr_med_sales',
    'سعید حسینی',
    30,
    addDaysIso(today, -5),
    addDaysIso(today, 2),
    'اعلام قیمت ویژه بسته سرنگ ۵ و آنژیوکت صورتی',
    bizId
  );

  db.prepare(
    `UPDATE parties SET
      contact_person = COALESCE(contact_person, ?),
      address = COALESCE(address, ?),
      city = COALESCE(city, ?),
      payment_terms_days = COALESCE(payment_terms_days, ?),
      supplied_categories_json = COALESCE(supplied_categories_json, ?),
      supplied_brands_json = COALESCE(supplied_brands_json, ?)
    WHERE id = 'pty_med_supplier' AND business_id = ?`
  ).run(
    'آقای فرهادی (مدیر فروش کارخانه)',
    'البرز، شهرک صنعتی سیمین‌دشت، خیابان پنجم غربی',
    'کرج',
    30,
    JSON.stringify(['دستکش و پوشش استریل', 'تزریق و سرنگ', 'حفاظت فردی']),
    JSON.stringify(['سوپا (SUPA)', 'آوا (AVA)', 'حریرتاب']),
    bizId
  );

  // Add additional medical consumables if missing (آنژیوکت، گاز استریل، چسب، سرسوزن)
  const extraProducts: Array<{
    id: string;
    sku: string;
    barcode: string;
    name: string;
    unit: string;
    purchaseUnit: string;
    saleUnit: string;
    unitsPerBox: number;
    boxesPerCarton: number;
    packagingType: string;
    unitPriceRial: number;
    wholesalePriceRial: number;
    institutionalPriceRial: number;
    vipPriceRial: number;
    costPriceRial: number;
    stockQty: number;
    minStockThreshold: number;
    safetyStock: number;
    reorderPoint: number;
    leadTimeDays: number;
    brand: string;
    model: string;
    sizeSpec: string;
    colorSpec: string;
    category: string;
    subCategory: string;
    storageCondition: string;
    storageLocation: string;
    technicalSpecs: Array<{ key: string; value: string }>;
    similarProductIds: string[];
    substituteProductIds: string[];
  }> = [
    {
      id: 'prd_med_angiocath',
      sku: 'MED-ANG-22G',
      barcode: '6260011220221',
      name: 'آنژیوکت آبی گیج ۲۲ استریل (بسته ۵۰ عددی)',
      unit: 'بسته',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 50,
      boxesPerCarton: 10,
      packagingType: 'بسته ۵۰ عددی بلیستر استریل',
      unitPriceRial: tomanToRial(780_000),
      wholesalePriceRial: tomanToRial(730_000),
      institutionalPriceRial: tomanToRial(710_000),
      vipPriceRial: tomanToRial(695_000),
      costPriceRial: tomanToRial(580_000),
      stockQty: 65,
      minStockThreshold: 20,
      safetyStock: 15,
      reorderPoint: 30,
      leadTimeDays: 3,
      brand: 'به‌مد (B-Med)',
      model: 'IV Cannula Pro',
      sizeSpec: '22G (0.9×25mm)',
      colorSpec: 'آبی',
      category: 'تزریق و سرم',
      subCategory: 'آنژیوکت و کاتتر',
      storageCondition: 'خشک و خنک (زیر ۳۰ درجه)',
      storageLocation: 'قفسه B2 - ردیف ۳',
      technicalSpecs: [
        { key: 'گیج و سایز', value: '22G - آبی استاندارد' },
        { key: 'نوع استریل', value: 'اتیلن اکساید (EO)' },
        { key: 'دبی جریان', value: '۳۶ میلی‌لیتر بر دقیقه' },
        { key: 'پورت تزریق', value: 'دارای دریچه تزریق رنگی' },
      ],
      similarProductIds: ['prd_med_ivset', 'prd_med_needle'],
      substituteProductIds: ['prd_med_syringe'],
    },
    {
      id: 'prd_med_gauze',
      sku: 'MED-GAZ-1010',
      barcode: '6260011220337',
      name: 'گاز استریل ۱۰×۱۰ هشت‌لا (بسته ۱۰۰ عددی)',
      unit: 'بسته',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 100,
      boxesPerCarton: 12,
      packagingType: 'ساشه تکی استریل در جعبه ۱۰۰ عددی',
      unitPriceRial: tomanToRial(460_000),
      wholesalePriceRial: tomanToRial(430_000),
      institutionalPriceRial: tomanToRial(415_000),
      vipPriceRial: tomanToRial(405_000),
      costPriceRial: tomanToRial(330_000),
      stockQty: 110,
      minStockThreshold: 30,
      safetyStock: 20,
      reorderPoint: 45,
      leadTimeDays: 2,
      brand: 'پارس‌گاز',
      model: 'Sterile Swab 8-Ply',
      sizeSpec: '10×10 سانتی‌متر',
      colorSpec: 'سفید',
      category: 'پانسمان و جراحی',
      subCategory: 'گاز و باند استریل',
      storageCondition: 'محیط خشک و عاری از رطوبت',
      storageLocation: 'قفسه C1 - طبقه دوم',
      technicalSpecs: [
        { key: 'تعداد لایه', value: '۸ لایه با تار و پود ۱۷ نخ' },
        { key: 'جنس الیاف', value: 'پنبه ۱۰۰٪ هیدروفیل پزشکی' },
        { key: 'نوع استریل', value: 'اتوکلاو بخار / اشعه گاما' },
      ],
      similarProductIds: ['prd_med_tape'],
      substituteProductIds: [],
    },
    {
      id: 'prd_med_tape',
      sku: 'MED-TAP-25M',
      barcode: '6260011220443',
      name: 'چسب ضدحساسیت پزشکی ۲.۵ سانتی (جعبه ۱۲ رولی)',
      unit: 'جعبه',
      purchaseUnit: 'کارتن',
      saleUnit: 'جعبه',
      unitsPerBox: 12,
      boxesPerCarton: 20,
      packagingType: 'جعبه ۱۲ رولی ۹.۱ متری',
      unitPriceRial: tomanToRial(390_000),
      wholesalePriceRial: tomanToRial(365_000),
      institutionalPriceRial: tomanToRial(350_000),
      vipPriceRial: tomanToRial(340_000),
      costPriceRial: tomanToRial(280_000),
      stockQty: 42,
      minStockThreshold: 15,
      safetyStock: 10,
      reorderPoint: 25,
      leadTimeDays: 3,
      brand: 'تری‌ام (3M)',
      model: 'Micropore Surgical',
      sizeSpec: '2.5cm × 9.1m',
      colorSpec: 'سفید / همرنگ پوست',
      category: 'پانسمان و جراحی',
      subCategory: 'چسب و فیکس‌کننده',
      storageCondition: 'دمای محیط خشک (زیر ۲۵ درجه)',
      storageLocation: 'قفسه C2 - ردیف ۱',
      technicalSpecs: [
        { key: 'جنس پایه', value: 'نان‌وون تنفسی ضدحساسیت' },
        { key: 'چسبندگی', value: 'مناسب پوست‌های حساس و سالمندان' },
      ],
      similarProductIds: ['prd_med_gauze'],
      substituteProductIds: [],
    },
    {
      id: 'prd_med_needle',
      sku: 'MED-NDL-23G',
      barcode: '6260011220559',
      name: 'سرسوزن (نیدل) ۲۳ آبی یکبارمصرف (بسته ۱۰۰ عددی)',
      unit: 'بسته',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 100,
      boxesPerCarton: 40,
      packagingType: 'جعبه ۱۰۰ عددی استریل',
      unitPriceRial: tomanToRial(260_000),
      wholesalePriceRial: tomanToRial(240_000),
      institutionalPriceRial: tomanToRial(230_000),
      vipPriceRial: tomanToRial(220_000),
      costPriceRial: tomanToRial(185_000),
      stockQty: 210,
      minStockThreshold: 50,
      safetyStock: 30,
      reorderPoint: 80,
      leadTimeDays: 2,
      brand: 'آوا (AVA)',
      model: 'Hypodermic Tri-Bevel',
      sizeSpec: '23G × 1.25 inch',
      colorSpec: 'آبی',
      category: 'تزریق و سرنگ',
      subCategory: 'سرسوزن و نیدل',
      storageCondition: 'محیط خشک',
      storageLocation: 'قفسه A3 - ردیف ۲',
      technicalSpecs: [
        { key: 'گیج سوزن', value: '23G - مناسب تزریق عضلانی/وریدی' },
        { key: 'تراش نوک', value: 'سه‌گوش لیزری بدون درد' },
      ],
      similarProductIds: ['prd_med_syringe', 'prd_med_angiocath'],
      substituteProductIds: [],
    },
  ];

  for (const ep of extraProducts) {
    const exists = db.prepare('SELECT id FROM products WHERE id = ?').get(ep.id);
    if (!exists) {
      db.prepare(
        `INSERT INTO products (
          id, business_id, sku, barcode, name, unit, purchase_unit, sale_unit, units_per_box, boxes_per_carton, packaging_type,
          unit_price_rial, wholesale_price_rial, institutional_price_rial, vip_price_rial, cost_price_rial,
          stock_qty, min_stock_threshold, safety_stock, reorder_point, lead_time_days,
          brand, model, size_spec, color_spec, category, sub_category, technical_specs_json,
          storage_condition, storage_location, similar_product_ids_json, substitute_product_ids_json,
          track_batches, version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`
      ).run(
        ep.id,
        bizId,
        ep.sku,
        ep.barcode,
        ep.name,
        ep.unit,
        ep.purchaseUnit,
        ep.saleUnit,
        ep.unitsPerBox,
        ep.boxesPerCarton,
        ep.packagingType,
        ep.unitPriceRial,
        ep.wholesalePriceRial,
        ep.institutionalPriceRial,
        ep.vipPriceRial,
        ep.costPriceRial,
        ep.stockQty,
        ep.minStockThreshold,
        ep.safetyStock,
        ep.reorderPoint,
        ep.leadTimeDays,
        ep.brand,
        ep.model,
        ep.sizeSpec,
        ep.colorSpec,
        ep.category,
        ep.subCategory,
        JSON.stringify(ep.technicalSpecs),
        ep.storageCondition,
        ep.storageLocation,
        JSON.stringify(ep.similarProductIds),
        JSON.stringify(ep.substituteProductIds),
        nowIso
      );
    }
  }

  // Backfill rich catalog attributes on the original 4 medical products only where NULL
  const coreCatalogBackfills: Array<{
    id: string;
    barcode: string;
    purchaseUnit: string;
    saleUnit: string;
    unitsPerBox: number;
    boxesPerCarton: number;
    packagingType: string;
    wholesalePriceRial: number;
    institutionalPriceRial: number;
    vipPriceRial: number;
    safetyStock: number;
    leadTimeDays: number;
    model: string;
    sizeSpec: string;
    colorSpec: string;
    subCategory: string;
    storageLocation: string;
    technicalSpecs: Array<{ key: string; value: string }>;
    similarProductIds: string[];
    substituteProductIds: string[];
  }> = [
    {
      id: 'prd_med_glove',
      barcode: '6260011220016',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 50,
      boxesPerCarton: 8,
      packagingType: 'بسته ۵۰ جفتی (کارتن ۸ بسته‌ای)',
      wholesalePriceRial: tomanToRial(1_760_000),
      institutionalPriceRial: tomanToRial(1_720_000),
      vipPriceRial: tomanToRial(1_680_000),
      safetyStock: 25,
      leadTimeDays: 4,
      model: 'Surgical Powder-Free',
      sizeSpec: 'سایز ۷.۰ و ۷.۵',
      colorSpec: 'سفید / کرم',
      subCategory: 'دستکش جراحی استریل',
      storageLocation: 'انبار استریل - قفسه S1',
      technicalSpecs: [
        { key: 'جنس', value: 'لاتکس طبیعی بدون پودر' },
        { key: 'استاندارد', value: 'ISO 13485 · CE' },
        { key: 'ضخامت سرانگشت', value: '۰.۲۲ میلی‌متر' },
      ],
      similarProductIds: ['prd_med_mask'],
      substituteProductIds: [],
    },
    {
      id: 'prd_med_syringe',
      barcode: '6260011220023',
      purchaseUnit: 'کارتن',
      saleUnit: 'کارتن',
      unitsPerBox: 100,
      boxesPerCarton: 2,
      packagingType: 'کارتن ۲۰۰ عددی (۲ جعبه ۱۰۰تایی)',
      wholesalePriceRial: tomanToRial(930_000),
      institutionalPriceRial: tomanToRial(910_000),
      vipPriceRial: tomanToRial(890_000),
      safetyStock: 20,
      leadTimeDays: 3,
      model: 'Luer Lock 3-Part',
      sizeSpec: '۵ میلی‌لیتر (سوزن ۲۲G)',
      colorSpec: 'شفاف / آبی',
      subCategory: 'سرنگ یکبارمصرف',
      storageLocation: 'انبار مرکزی - ردیف A1',
      technicalSpecs: [
        { key: 'حجم', value: '۵ سی‌سی (لوئرلاک پیچی)' },
        { key: 'واشر', value: 'بدون لاتکس (سیلیکونی نرم)' },
        { key: 'سوزن همراه', value: '22G جداشونده' },
      ],
      similarProductIds: ['prd_med_needle', 'prd_med_ivset'],
      substituteProductIds: ['prd_med_angiocath'],
    },
    {
      id: 'prd_med_ivset',
      barcode: '6260011220030',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 100,
      boxesPerCarton: 4,
      packagingType: 'بسته ۱۰۰ عددی استریل',
      wholesalePriceRial: tomanToRial(1_380_000),
      institutionalPriceRial: tomanToRial(1_340_000),
      vipPriceRial: tomanToRial(1_310_000),
      safetyStock: 20,
      leadTimeDays: 5,
      model: 'Vented Air-Inlet + Filter',
      sizeSpec: 'لوله ۱۵۰ سانتی‌متری',
      colorSpec: 'شفاف',
      subCategory: 'ست سرم و تزریق وریدی',
      storageLocation: 'انبار استریل - قفسه S3',
      technicalSpecs: [
        { key: 'فیلتر هوا', value: 'فیلتر آنتی‌باکتریال ۱۵ میکرون' },
        { key: 'تنظیم‌کننده دبی', value: 'رولر کلمپ دقیق بیمارستانی' },
      ],
      similarProductIds: ['prd_med_angiocath'],
      substituteProductIds: [],
    },
    {
      id: 'prd_med_mask',
      barcode: '6260011220047',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 50,
      boxesPerCarton: 20,
      packagingType: 'بسته ۵۰ عددی سه‌لایه ملت‌بلون',
      wholesalePriceRial: tomanToRial(580_000),
      institutionalPriceRial: tomanToRial(560_000),
      vipPriceRial: tomanToRial(540_000),
      safetyStock: 15,
      leadTimeDays: 2,
      model: 'BFE 99% Hospital',
      sizeSpec: 'استاندارد ۱۷.۵×۹.۵ سانتی‌متر',
      colorSpec: 'آبی / سفید',
      subCategory: 'ماسک و البسه اتاق عمل',
      storageLocation: 'انبار مرکزی - قفسه D1',
      technicalSpecs: [
        { key: 'لایه میانی', value: 'ملت‌بلون ۲۵ گرمی واقعی' },
        { key: 'راندمان فیلتراسیون', value: 'BFE ≥ ۹۸٪' },
      ],
      similarProductIds: ['prd_med_glove'],
      substituteProductIds: [],
    },
  ];

  for (const b of coreCatalogBackfills) {
    db.prepare(
      `UPDATE products SET
        barcode = COALESCE(barcode, ?),
        purchase_unit = COALESCE(purchase_unit, ?),
        sale_unit = COALESCE(sale_unit, ?),
        units_per_box = COALESCE(units_per_box, ?),
        boxes_per_carton = COALESCE(boxes_per_carton, ?),
        packaging_type = COALESCE(packaging_type, ?),
        wholesale_price_rial = COALESCE(wholesale_price_rial, ?),
        institutional_price_rial = COALESCE(institutional_price_rial, ?),
        vip_price_rial = COALESCE(vip_price_rial, ?),
        safety_stock = COALESCE(safety_stock, ?),
        lead_time_days = COALESCE(lead_time_days, ?),
        model = COALESCE(model, ?),
        size_spec = COALESCE(size_spec, ?),
        color_spec = COALESCE(color_spec, ?),
        sub_category = COALESCE(sub_category, ?),
        storage_location = COALESCE(storage_location, ?),
        technical_specs_json = COALESCE(technical_specs_json, ?),
        similar_product_ids_json = COALESCE(similar_product_ids_json, ?),
        substitute_product_ids_json = COALESCE(substitute_product_ids_json, ?)
      WHERE id = ? AND business_id = ?`
    ).run(
      b.barcode,
      b.purchaseUnit,
      b.saleUnit,
      b.unitsPerBox,
      b.boxesPerCarton,
      b.packagingType,
      b.wholesalePriceRial,
      b.institutionalPriceRial,
      b.vipPriceRial,
      b.safetyStock,
      b.leadTimeDays,
      b.model,
      b.sizeSpec,
      b.colorSpec,
      b.subCategory,
      b.storageLocation,
      JSON.stringify(b.technicalSpecs),
      JSON.stringify(b.similarProductIds),
      JSON.stringify(b.substituteProductIds),
      b.id,
      bizId
    );
  }

  // Seed product-supplier links if empty for biz_medical
  const psCount = db
    .prepare("SELECT COUNT(*) as c FROM product_suppliers WHERE business_id = 'biz_medical'")
    .get() as { c: number };
  if (psCount.c === 0) {
    const links = [
      {
        id: 'ps_med_1',
        productId: 'prd_med_glove',
        supplierId: 'pty_med_supplier',
        supplierName: 'شرکت تولیدی طب‌پارس کیمیا',
        supplierSku: 'TPK-GLV-50',
        price: tomanToRial(1_420_000),
        moq: 10,
        lead: 3,
        terms: 30,
        primary: 1,
        notes: 'تأمین‌کننده مستقیم کارخانه با ضمانت اصالت بچ',
      },
      {
        id: 'ps_med_2',
        productId: 'prd_med_glove',
        supplierId: 'pty_med_supplier2',
        supplierName: 'بازرگانی تجهیزات طب‌گستر ایرانیان',
        supplierSku: 'TG-GLV-M',
        price: tomanToRial(1_465_000),
        moq: 5,
        lead: 1,
        terms: 15,
        primary: 0,
        notes: 'تحویل فوری یک‌روزه در تهران برای مواقع اضطراری',
      },
      {
        id: 'ps_med_3',
        productId: 'prd_med_syringe',
        supplierId: 'pty_med_supplier',
        supplierName: 'شرکت تولیدی طب‌پارس کیمیا',
        supplierSku: 'TPK-SYR-5',
        price: tomanToRial(740_000),
        moq: 15,
        lead: 3,
        terms: 30,
        primary: 1,
        notes: 'کارتن ۲۰۰ عددی با تحویل رایگان بالای ۱۰ کارتن',
      },
      {
        id: 'ps_med_4',
        productId: 'prd_med_ivset',
        supplierId: 'pty_med_supplier',
        supplierName: 'شرکت تولیدی طب‌پارس کیمیا',
        supplierSku: 'TPK-IV-100',
        price: tomanToRial(1_120_000),
        moq: 10,
        lead: 5,
        terms: 45,
        primary: 1,
        notes: 'فیلتردار استریل استاندارد بیمارستانی',
      },
      {
        id: 'ps_med_5',
        productId: 'prd_med_angiocath',
        supplierId: 'pty_med_supplier2',
        supplierName: 'بازرگانی تجهیزات طب‌گستر ایرانیان',
        supplierSku: 'TG-ANG-22',
        price: tomanToRial(580_000),
        moq: 5,
        lead: 2,
        terms: 30,
        primary: 1,
        notes: 'تاریخ انقضای بالای ۲۴ ماه',
      },
      {
        id: 'ps_med_6',
        productId: 'prd_med_gauze',
        supplierId: 'pty_med_supplier2',
        supplierName: 'بازرگانی تجهیزات طب‌گستر ایرانیان',
        supplierSku: 'TG-GAZ-10',
        price: tomanToRial(330_000),
        moq: 10,
        lead: 2,
        terms: 30,
        primary: 1,
        notes: 'بسته‌بندی استریل اتوکلاو با تاریخ تولید روز',
      },
    ];
    const stmt = db.prepare(
      `INSERT INTO product_suppliers (id, business_id, product_id, supplier_id, supplier_name, supplier_sku, last_quoted_price_rial, min_order_qty, lead_time_days, payment_terms_days, is_primary, last_quoted_date_iso, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const l of links) {
      stmt.run(
        l.id,
        bizId,
        l.productId,
        l.supplierId,
        l.supplierName,
        l.supplierSku,
        l.price,
        l.moq,
        l.lead,
        l.terms,
        l.primary,
        addDaysIso(today, -4),
        l.notes,
        nowIso
      );
    }
  }

  // Seed party activities (follow-ups, buyer notes, contact history) if empty
  const actCount = db
    .prepare("SELECT COUNT(*) as c FROM party_activities WHERE business_id = 'biz_medical'")
    .get() as { c: number };
  if (actCount.c === 0) {
    const acts = [
      {
        id: 'act_med_1',
        partyId: 'pty_med_hospital',
        type: 'call',
        title: 'تماس با سرپرست خرید اتاق عمل',
        notes: 'تأیید رضایت از بچ LOT-GLV-2601 و درخواست پیش‌فاکتور ماه آینده',
        dateIso: addDaysIso(today, -3),
        nextIso: addDaysIso(today, 4),
      },
      {
        id: 'act_med_2',
        partyId: 'pty_med_supplier',
        type: 'buyer_note',
        title: 'استعلام زمان تحویل ست سرم',
        notes: 'اعلام کردند تحویل سفارش بالای ۱۵ بسته با باربری یخچال‌دار رایگان انجام می‌شود.',
        dateIso: addDaysIso(today, -5),
        nextIso: null,
      },
    ];
    const stmt = db.prepare(
      `INSERT INTO party_activities (id, business_id, party_id, activity_type, title, notes, date_iso, next_follow_up_iso, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of acts) {
      stmt.run(a.id, bizId, a.partyId, a.type, a.title, a.notes, a.dateIso, a.nextIso, 'usr_med_owner', nowIso);
    }
  }
}
