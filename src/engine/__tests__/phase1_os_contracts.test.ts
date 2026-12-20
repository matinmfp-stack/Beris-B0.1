import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { assertJournalBalanced, simulateInvoiceImpact } from '../accounting.ts';
import { tomanToRial } from '../money.ts';
import {
  buildOcrDocumentDraft,
  buildPodHandoffFromOcr,
  checkApprovalFatigue,
  computePayrollRun,
  evaluateActionPolicy,
  evaluateUserPolicyAction,
  isWithinShiftWindow,
  parseNaturalPolicyCommand,
  ROLE_WORKSPACE_CONFIGS,
  ROLE_WORKSPACES,
  type ShiftWindow,
  type UserPolicy,
} from '../policies.ts';
import type { EmployeeRecord, OcrReviewItem } from '../types.ts';
import { runMigrations } from '../../../server/migrations.ts';
import { createInvoiceTx, HttpServiceError, resolveReviewItemTx } from '../../../server/services/invoiceLifecycleService.ts';
import {
  createPayrollRunTx,
  createPodHandoffTx,
  createWorkPodTx,
  handoffOcrReviewToPodTx,
  transitionHandoffStageTx,
  transitionPayrollRunTx,
  upsertUserPolicyTx,
  verifyOcrReviewFieldsTx,
} from '../../../server/services/osOperationsService.ts';

function setupSeededTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const nowIso = '2026-12-18T10:00:00.000Z';

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES ('biz_test', 'تست بریس', 'تجهیزات پزشکی', 'مدیر تست', ?, 1, ?)`
  ).run(
    JSON.stringify({
      enableMoadianPrep: false,
      defaultTaxRateBps: 0,
      lockedUntilIso: null,
      currencyDisplay: 'toman',
      inventoryValuationMethod: 'weighted_avg',
    }),
    nowIso
  );

  db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES ('usr_owner', 'biz_test', 'مدیر تست', '09120000001', 'hash', 'owner', ?),
            ('usr_sales', 'biz_test', 'فروشنده تست', '09120000002', 'hash', 'salesperson', ?),
            ('usr_acc', 'biz_test', 'حسابدار تست', '09120000003', 'hash', 'accountant', ?)`
  ).run(nowIso, nowIso, nowIso);

  db.prepare(
    `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
     VALUES ('wh_main', 'biz_test', 'انبار مرکزی', 'WH-1', 'تهران', 1, ?),
            ('wh_vip', 'biz_test', 'انبار سردخانه', 'WH-2', 'تهران', 0, ?)`
  ).run(nowIso, nowIso);

  db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, customer_group, notes, created_at)
     VALUES ('pty_hosp', 'biz_test', 'بیمارستان سینا', 'customer', '0211111', '', 0, 'hospital', '', '2026-12-01')`
  ).run();

  db.prepare(
    `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold)
     VALUES ('prd_1', 'biz_test', 'SKU-1', 'سرنگ ۵ سی‌سی', 'بسته', 1000000, 700000, 100, 10)`
  ).run();

  db.prepare(
    `INSERT INTO employees (id, business_id, full_name, role_title, phone, base_salary_rial, advances_rial, hire_date_iso, status, created_at)
     VALUES ('emp_1', 'biz_test', 'سارا احمدی', 'فروشنده', '0912111', 200000000, 10000000, '2026-01-01', 'active', ?),
            ('emp_2', 'biz_test', 'رضا کریمی', 'انباردار', '0912222', 180000000, 0, '2026-01-01', 'active', ?)`
  ).run(nowIso, nowIso);

  return db;
}

describe('Phase 1 OS Contracts: Policies, ShiftWindow, OCR Lock, WorkPods & PayrollRun', () => {
  it('enforces Asia/Tehran ShiftWindow and UserPolicy approval limits', () => {
    const shift: ShiftWindow = {
      daysOfWeek: [0, 1, 2, 3, 4, 5],
      startTime: '08:30',
      endTime: '17:00',
      timezone: 'Asia/Tehran',
    };
    // Friday in Tehran: 2026-12-18 is Friday; 10:00 UTC = 13:30 Tehran
    const fridayAfternoon = new Date('2026-12-18T10:00:00.000Z');
    expect(isWithinShiftWindow(shift, fridayAfternoon)).toBe(false);

    // Saturday 2026-12-19 07:00 UTC = 10:30 Tehran (Sat index 0, inside 08:30-17:00)
    const satMorningTehran = new Date('2026-12-19T07:00:00.000Z');
    expect(isWithinShiftWindow(shift, satMorningTehran)).toBe(true);

    const policy: UserPolicy = {
      userId: 'usr_sales',
      fullName: 'فروشنده تست',
      role: 'sales',
      active: true,
      shift,
      approvalLimitRial: tomanToRial(5_000_000),
      allowedWarehouseIds: ['wh_main'],
      allowedCustomerGroupIds: ['clinic', 'pharmacy'],
      commissionRatePct: 3,
      monthlyTargetRial: tomanToRial(100_000_000),
      canOverrideAfterHours: false,
      requiresSecondApproverAboveRial: tomanToRial(2_000_000),
    };

    expect(
      evaluateUserPolicyAction({
        policy,
        amountRial: tomanToRial(3_000_000),
        warehouseId: 'wh_main',
        customerGroupId: 'clinic',
        nowDate: satMorningTehran,
      })
    ).toEqual({ allowed: true, requiresSecondApprover: true });

    // Blocked by warehouse restriction
    const badWh = evaluateUserPolicyAction({
      policy,
      amountRial: tomanToRial(1_000_000),
      warehouseId: 'wh_vip',
      customerGroupId: 'clinic',
      nowDate: satMorningTehran,
    });
    expect(badWh.allowed).toBe(false);

    // Blocked by customer group restriction
    const badGroup = evaluateUserPolicyAction({
      policy,
      amountRial: tomanToRial(1_000_000),
      warehouseId: 'wh_main',
      customerGroupId: 'hospital',
      nowDate: satMorningTehran,
    });
    expect(badGroup.allowed).toBe(false);

    // Blocked by approvalLimitRial
    const overLimit = evaluateUserPolicyAction({
      policy,
      amountRial: tomanToRial(6_000_000),
      warehouseId: 'wh_main',
      customerGroupId: 'clinic',
      nowDate: satMorningTehran,
    });
    expect(overLimit.allowed).toBe(false);
    expect(overLimit.requiresSecondApprover).toBe(true);

    expect(ROLE_WORKSPACE_CONFIGS.admin.digestMode).toBe('executive_exceptions');
  });

  it('enforces UserPolicy limits in createInvoiceTx when confirming invoices', () => {
    const db = setupSeededTestDb();
    const ownerActor = { userId: 'usr_owner', businessId: 'biz_test', name: 'مدیر تست', role: 'owner' as const };
    const salesActor = { userId: 'usr_sales', businessId: 'biz_test', name: 'فروشنده تست', role: 'salesperson' as const };

    upsertUserPolicyTx(db, ownerActor, 'usr_sales', {
      role: 'sales',
      active: true,
      canOverrideAfterHours: true,
      approvalLimitRial: 1_500_000,
      allowedWarehouseIds: ['wh_main'],
      allowedCustomerGroupIds: ['hospital'],
    });

    // Attempting to confirm 2,000,000 Rial invoice exceeds 1,500,000 Rial limit -> throws 403
    expect(() =>
      createInvoiceTx(db, {
        actor: salesActor,
        type: 'sale',
        partyId: 'pty_hosp',
        warehouseId: 'wh_main',
        lines: [{ productId: 'prd_1', description: 'سرنگ ۵ سی‌سی', qty: 2, unit: 'بسته', unitPriceRial: 1_000_000 }],
        confirmNow: true,
      })
    ).toThrow(HttpServiceError);

    // Raising limit allows confirmation cleanly
    upsertUserPolicyTx(db, ownerActor, 'usr_sales', { approvalLimitRial: 5_000_000 });
    const created = createInvoiceTx(db, {
      actor: salesActor,
      type: 'sale',
      partyId: 'pty_hosp',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', description: 'سرنگ ۵ سی‌سی', qty: 2, unit: 'بسته', unitPriceRial: 1_000_000 }],
      confirmNow: true,
    });
    expect(created.invoice.status).toBe('confirmed');
    db.close();
  });

  it('locks OCR items with < 0.85 confidence until manually verified or edited', () => {
    const db = setupSeededTestDb();
    const ownerActor = { userId: 'usr_owner', businessId: 'biz_test', name: 'مدیر تست', role: 'owner' as const };

    const reviewItem: OcrReviewItem = {
      id: 'rev_low_1',
      businessId: 'biz_test',
      kind: 'invoice_photo',
      title: 'فاکتور اسکن شده',
      invoiceType: 'sale',
      partyName: 'بیمارستان سینا',
      partyId: 'pty_hosp',
      issueDateIso: '2026-12-18',
      dueDateIso: '2026-12-18',
      lines: [{ description: 'سرنگ ۵ سی‌سی', qty: 2, unit: 'بسته', unitPriceRial: 1_000_000, confidence: 0.72 }],
      fields: [
        { key: 'partyName', label: 'طرف حساب', value: 'بیمارستان سینا', confidence: 0.92, needsReview: false },
        { key: 'issueDateIso', label: 'تاریخ', value: '2026-12-18', confidence: 0.65, needsReview: true },
      ],
      status: 'pending',
      createdAt: '2026-12-18T08:00:00.000Z',
      providerName: 'test-ocr',
    };

    const lockedDraft = buildOcrDocumentDraft(reviewItem);
    expect(lockedDraft.requiresManualLock).toBe(true);
    expect(lockedDraft.issueDateJalali.verified).toBe(false);
    expect(lockedDraft.totalAmountRial.verified).toBe(false);

    db.prepare(
      `INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
       VALUES (?, 'biz_test', 'invoice_photo', ?, NULL, ?, 'pending', ?, 'test-ocr')`
    ).run(reviewItem.id, reviewItem.title, JSON.stringify(reviewItem), reviewItem.createdAt);

    // Without verifying <0.85 fields, resolveReviewItemTx blocks approval
    expect(() =>
      resolveReviewItemTx(db, {
        actor: ownerActor,
        reviewId: reviewItem.id,
        decision: 'approve',
      })
    ).toThrow(HttpServiceError);

    // Verify fields explicitly and confirm
    verifyOcrReviewFieldsTx(db, ownerActor, {
      reviewId: reviewItem.id,
      fieldKeys: ['issueDateIso', 'totalAmountRial'],
    });
    const resolved = resolveReviewItemTx(db, {
      actor: ownerActor,
      reviewId: reviewItem.id,
      decision: 'approve',
    });
    expect(resolved.invoice?.status).toBe('confirmed');
    db.close();
  });

  it('supports WorkPod handoffs and PayrollRun lifecycle posting balanced journal entry', () => {
    const db = setupSeededTestDb();
    const accActor = { userId: 'usr_acc', businessId: 'biz_test', name: 'حسابدار تست', role: 'accountant' as const };

    const { pod } = createWorkPodTx(db, accActor, {
      nameFa: 'غرفه آزمایشی خرید و انبار',
      memberUserIds: ['usr_acc', 'usr_owner'],
      allowedKinds: ['warehouse_receipt', 'purchase_invoice'],
      autoDraftForTargetRole: true,
    });
    const { item } = createPodHandoffTx(db, accActor, {
      podId: pod.id,
      kind: 'warehouse_receipt',
      titleFa: 'رسید سرنگ و بررسی بچ',
      assignedToUserId: 'usr_owner',
      amountRial: 15_000_000,
    });
    expect(item.stage).toBe('handed_off');

    // Direct jump handed_off -> posted must be rejected by hardened lifecycle checks
    expect(() =>
      transitionHandoffStageTx(db, accActor, {
        itemId: item.id,
        nextStage: 'posted',
      })
    ).toThrow(/مجاز نیست/);

    const { item: approvedHandoff } = transitionHandoffStageTx(db, accActor, {
      itemId: item.id,
      nextStage: 'approved',
    });
    expect(approvedHandoff.stage).toBe('approved');

    const { item: postedHandoff } = transitionHandoffStageTx(db, accActor, {
      itemId: item.id,
      nextStage: 'posted',
    });
    expect(postedHandoff.stage).toBe('posted');

    // Deterministic computePayrollRun check
    const employees: EmployeeRecord[] = [
      {
        id: 'e1',
        businessId: 'biz_test',
        fullName: 'الف',
        roleTitle: 'فروشنده',
        phone: '',
        baseSalaryRial: 100_000_000,
        advancesRial: 5_000_000,
        hireDateIso: '2026-01-01',
        status: 'active',
        createdAt: '',
      },
    ];
    const calc = computePayrollRun({ id: 'pr_x', periodJalali: '۱۴۰۵/۱۰', employees });
    expect(calc.lines[0].taxAndInsuranceEstimateRial).toBe(7_000_000);
    expect(calc.lines[0].netPayableRial).toBe(88_000_000);

    // Accountant without explicit canAccessPayroll is blocked from creating payroll runs
    expect(() =>
      createPayrollRunTx(db, accActor, { periodJalali: '۱۴۰۵/۱۰' })
    ).toThrow(/مجاز نیست/);

    // Explicitly grant payroll access via owner policy update
    upsertUserPolicyTx(
      db,
      { userId: 'usr_owner', businessId: 'biz_test', name: 'مدیر تست', role: 'owner' },
      accActor.userId,
      { role: 'accountant', canAccessPayroll: true }
    );

    // Server PayrollRun lifecycle with V2.0 maker-checker & full double-entry journal
    const ownerActor = { userId: 'usr_owner', businessId: 'biz_test', name: 'مدیر تست', role: 'owner' as const };
    const { payrollRun } = createPayrollRunTx(db, accActor, { periodJalali: '۱۴۰۵/۱۰' });
    expect(payrollRun.status).toBe('draft');
    transitionPayrollRunTx(db, accActor, { runId: payrollRun.id, nextStatus: 'accountant_review' });
    // Maker-checker: preparer accountant cannot self-approve their own payroll run
    expect(() =>
      transitionPayrollRunTx(db, accActor, { runId: payrollRun.id, nextStatus: 'approved' })
    ).toThrow(/تفکیک وظایف/);
    transitionPayrollRunTx(db, ownerActor, { runId: payrollRun.id, nextStatus: 'approved' });
    transitionPayrollRunTx(db, accActor, { runId: payrollRun.id, nextStatus: 'batch_paid' });
    const posted = transitionPayrollRunTx(db, accActor, { runId: payrollRun.id, nextStatus: 'posted' });

    expect(posted.payrollRun.status).toBe('posted');
    expect(posted.journalEntry).toBeDefined();
    assertJournalBalanced(posted.journalEntry!.lines);
    const totalGross = payrollRun.lines.reduce(
      (s, l) => s + l.baseSalaryRial + l.overtimePayRial + l.commissionRial,
      0
    );
    const totalNet = payrollRun.lines.reduce((s, l) => s + l.netPayableRial, 0);
    const totalTaxIns = payrollRun.lines.reduce((s, l) => s + l.taxAndInsuranceEstimateRial, 0);
    const totalAdvLoan = payrollRun.lines.reduce(
      (s, l) => s + l.advanceDeductionRial + l.loanDeductionRial,
      0
    );
    const grossLine = posted.journalEntry!.lines.find((l) => l.accountCode === '6100');
    const netLine = posted.journalEntry!.lines.find((l) => l.accountCode === '1020');
    expect(grossLine?.debitRial).toBe(totalGross);
    expect(netLine?.creditRial).toBe(totalNet);
    if (totalTaxIns > 0) {
      expect(posted.journalEntry!.lines.some((l) => l.accountCode === '2100' && l.creditRial === totalTaxIns)).toBe(true);
    }
    if (totalAdvLoan > 0) {
      expect(posted.journalEntry!.lines.some((l) => l.accountCode === '1100' && l.creditRial === totalAdvLoan)).toBe(true);
    }
    db.close();
  });

  it('evaluates ROLE_WORKSPACES, evaluateActionPolicy, buildPodHandoffFromOcr, and handoffOcrReviewToPodTx', () => {
    expect(ROLE_WORKSPACES.admin.digestMode).toBe('executive_exceptions');
    expect(ROLE_WORKSPACES.buyer.homeRoute).toBe('/pods/buyer-warehouse');
    expect(ROLE_WORKSPACES.warehouse.navItems.length).toBeGreaterThanOrEqual(3);
    expect(ROLE_WORKSPACES.sales.hiddenModules).toContain('payroll');
    expect(ROLE_WORKSPACES.hr.homeRoute).toBe('/hr/attendance');
    expect(ROLE_WORKSPACES.medical_plugin.homeRoute).toBe('/plugins/medical');

    const buyerPolicy: UserPolicy = {
      userId: 'usr_buyer',
      fullName: 'مسئول خرید',
      role: 'buyer',
      active: true,
      shift: { daysOfWeek: [0, 1, 2, 3, 4, 5], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' },
      approvalLimitRial: 5_000_000,
      allowedWarehouseIds: ['wh_main'],
      allowedCustomerGroupIds: ['hospital'],
      canOverrideAfterHours: false,
    };

    // Out of shift blocked
    expect(
      evaluateActionPolicy({
        policy: buyerPolicy,
        isWithinShift: false,
        action: 'create_draft',
      }).allowed
    ).toBe(false);

    // Draft above approval limit is allowed within shift
    expect(
      evaluateActionPolicy({
        policy: buyerPolicy,
        amountRial: 20_000_000,
        warehouseId: 'wh_main',
        isWithinShift: true,
        action: 'create_draft',
      }).allowed
    ).toBe(true);

    // approve_posting above approval limit escalates
    const escalated = evaluateActionPolicy({
      policy: buyerPolicy,
      amountRial: 20_000_000,
      warehouseId: 'wh_main',
      isWithinShift: true,
      action: 'approve_posting',
    });
    expect(escalated.allowed).toBe(false);
    expect(escalated.requiresEscalation).toBe(true);

    // OCR -> WorkPod handoff blocks unverified <0.85 fields
    const db = setupSeededTestDb();
    const ownerActor = { userId: 'usr_owner', businessId: 'biz_test', name: 'مدیر تست', role: 'owner' as const };
    const { pod } = createWorkPodTx(db, ownerActor, {
      nameFa: 'گروه خرید و انبار',
      memberUserIds: ['usr_owner', 'usr_acc'],
      allowedKinds: ['purchase_invoice', 'warehouse_receipt'],
      autoDraftForTargetRole: true,
    });

    const lowItem: OcrReviewItem = {
      id: 'rev_handoff_1',
      businessId: 'biz_test',
      kind: 'invoice_photo',
      title: 'فاکتور خرید تأمین طب',
      invoiceType: 'purchase',
      partyName: 'تأمین طب سپهر',
      partyId: 'pty_hosp',
      issueDateIso: '2026-12-18',
      dueDateIso: '2026-12-18',
      lines: [{ description: 'دستکش معاینه', qty: 10, unit: 'بسته', unitPriceRial: 500_000, confidence: 0.72 }],
      fields: [
        { key: 'partyName', label: 'فروشنده', value: 'تأمین طب سپهر', confidence: 0.94, needsReview: false },
        { key: 'issueDateIso', label: 'تاریخ', value: '2026-12-18', confidence: 0.91, needsReview: false },
      ],
      status: 'pending',
      createdAt: '2026-12-18T09:00:00.000Z',
      providerName: 'test-ocr',
    };

    const unverifiedDraft = buildOcrDocumentDraft(lowItem);
    expect(
      buildPodHandoffFromOcr({
        pod,
        draft: unverifiedDraft,
        buyerUserId: 'usr_owner',
        targetWarehouseUserId: 'usr_acc',
        nowJalali: '۱۴۰۵/۰۹/۲۷',
      }).ok
    ).toBe(false);

    db.prepare(
      `INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
       VALUES (?, 'biz_test', 'invoice_photo', ?, NULL, ?, 'pending', ?, 'test-ocr')`
    ).run(lowItem.id, lowItem.title, JSON.stringify(lowItem), lowItem.createdAt);

    expect(() =>
      handoffOcrReviewToPodTx(db, ownerActor, {
        reviewId: lowItem.id,
        podId: pod.id,
        targetWarehouseUserId: 'usr_acc',
      })
    ).toThrow(HttpServiceError);

    verifyOcrReviewFieldsTx(db, ownerActor, {
      reviewId: lowItem.id,
      fieldKeys: ['totalAmountRial'],
    });
    const handedOff = handoffOcrReviewToPodTx(db, ownerActor, {
      reviewId: lowItem.id,
      podId: pod.id,
      targetWarehouseUserId: 'usr_acc',
    });
    expect(handedOff.item.kind).toBe('purchase_invoice');
    expect(handedOff.item.stage).toBe('handed_off');
    expect(handedOff.item.assignedToUserId).toBe('usr_acc');
    expect(handedOff.item.amountRial).toBe(5_000_000);
    db.close();
  });

  it('simulates invoice cash-flow and margin impact with profit-preserving suggestion', () => {
    const products = [
      {
        id: 'p1',
        businessId: 'biz_test',
        sku: 'S1',
        name: 'سرنگ',
        unit: 'بسته',
        unitPriceRial: 1_000_000,
        costPriceRial: 850_000,
        stockQty: 100,
        minStockThreshold: 10,
      },
    ];
    const cashSim = simulateInvoiceImpact({
      type: 'sale',
      lines: [{ productId: 'p1', description: 'سرنگ', qty: 10, unit: 'بسته', unitPriceRial: 1_000_000 }],
      products,
      discountRial: 1_000_000,
      paymentMode: 'cash',
      dueDays: 0,
      currentLiquidRial: 50_000_000,
    });
    expect(cashSim.grandTotalRial).toBe(9_000_000);
    expect(cashSim.liquidDeltaNowRial).toBe(9_000_000);
    expect(cashSim.deferredReceivableRial).toBe(0);
    expect(cashSim.marginWarning).toBe(true);
    expect(cashSim.alternativeSuggestionFa).toBeDefined();

    const checkSim = simulateInvoiceImpact({
      type: 'sale',
      lines: [{ productId: 'p1', description: 'سرنگ', qty: 10, unit: 'بسته', unitPriceRial: 1_000_000 }],
      products,
      paymentMode: 'check',
      dueDays: 60,
      currentLiquidRial: 50_000_000,
    });
    expect(checkSim.liquidDeltaNowRial).toBe(0);
    expect(checkSim.deferredReceivableRial).toBe(10_000_000);
    expect(checkSim.alternativeSuggestionFa).toContain('چک صیادی');
  });

  it('parses natural Persian governance commands and enforces Approval Fatigue guardrail', () => {
    const policies: UserPolicy[] = [
      {
        userId: 'usr_sara',
        fullName: 'سارا احمدی',
        role: 'sales',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4, 5], startTime: '08:30', endTime: '17:00', timezone: 'Asia/Tehran' },
        approvalLimitRial: 20_000_000,
        allowedWarehouseIds: ['wh_main'],
        allowedCustomerGroupIds: ['clinic'],
        commissionRatePct: 2,
        canOverrideAfterHours: true,
      },
    ];
    const warehouses = [{ id: 'wh_main', name: 'انبار مرکزی' }, { id: 'wh_cold', name: 'سردخانه' }];

    const limitCmd = parseNaturalPolicyCommand('سقف تایید سارا را ۵ میلیون تومان کن', policies, warehouses);
    expect(limitCmd?.userId).toBe('usr_sara');
    expect(limitCmd?.patch.approvalLimitRial).toBe(50_000_000);

    const shiftCmd = parseNaturalPolicyCommand('شیفت فروشنده را ۸ تا ۱۶ کن', policies, warehouses);
    expect(shiftCmd?.patch.shift?.startTime).toBe('08:00');
    expect(shiftCmd?.patch.shift?.endTime).toBe('16:00');

    const commCmd = parseNaturalPolicyCommand('پورسانت فروشنده را ۳.۵ درصد کن', policies, warehouses);
    expect(commCmd?.patch.commissionRatePct).toBe(3.5);

    const whCmd = parseNaturalPolicyCommand('دسترسی سارا را محدود به انبار سردخانه کن', policies, warehouses);
    expect(whCmd?.patch.allowedWarehouseIds).toEqual(['wh_cold']);

    const afterHoursCmd = parseNaturalPolicyCommand('ثبت خارج از شیفت سارا را ممنوع کن', policies, warehouses);
    expect(afterHoursCmd?.patch.canOverrideAfterHours).toBe(false);

    const now = 1_700_000_000_000;
    expect(checkApprovalFatigue({ recentTimestampsMs: [now - 10_000, now - 5_000], nowMs: now }).triggered).toBe(false);
    expect(
      checkApprovalFatigue({ recentTimestampsMs: [now - 90_000, now - 40_000, now - 5_000], nowMs: now }).triggered
    ).toBe(true);
    expect(
      checkApprovalFatigue({ recentTimestampsMs: [now - 500_000, now - 40_000, now - 5_000], nowMs: now }).triggered
    ).toBe(false);
  });
});
