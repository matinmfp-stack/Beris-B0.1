import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPersistedSessionToken,
  revokeSessionByJti,
  setSessionDatabase,
} from '../../../server/auth.ts';
import { db as appDb, initDatabase } from '../../../server/db.ts';
import { runMigrations } from '../../../server/migrations.ts';
import { registerEnterpriseOpsRoutes } from '../../../server/routes/enterpriseOps.ts';
import type { LifecycleActor } from '../../../server/services/invoiceLifecycleService.ts';
import {
  assignPositionToUserTx,
  createDepartmentTx,
  createPermissionDelegationTx,
  createPositionTx,
  resolveEffectiveUserAuthorities,
  revokePositionAssignmentTx,
} from '../../../server/services/organizationService.ts';
import {
  createPurchaseOrderTx,
  createPurchaseRequisitionTx,
  decidePurchaseRequisitionTx,
  postGoodsReceiptTx,
  resolveQualityInspectionTx,
  runThreeWayMatchTx,
} from '../../../server/services/procurementService.ts';
import {
  computeInvoiceOutstandingRial,
  createMixedSettlementTx,
  reverseSettlementPaymentTx,
} from '../../../server/services/settlementService.ts';
import { addDaysIso, todayIsoDate } from '../../engine/jalali.ts';

function setupMemDb() {
  const mem = new DatabaseSync(':memory:');
  runMigrations(mem);
  const now = new Date().toISOString();

  mem
    .prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES
       ('biz_a', 'شرکت آلفا', 'medical', 'مالک آلفا', '{}', 0, ?),
       ('biz_b', 'شرکت بتا', 'general', 'مالک بتا', '{}', 0, ?)`
    )
    .run(now, now);

  const insUser = mem.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'hash', ?, ?)`
  );
  insUser.run('u_owner', 'biz_a', 'مالک آلفا', 'owner@a.local', 'owner', now);
  insUser.run('u_acc', 'biz_a', 'حسابدار آلفا', 'acc@a.local', 'accountant', now);
  insUser.run('u_buyer', 'biz_a', 'خریدار آلفا', 'buyer@a.local', 'buyer', now);
  insUser.run('u_wh', 'biz_a', 'انباردار آلفا', 'wh@a.local', 'warehouse', now);
  insUser.run('u_other', 'biz_b', 'مالک بتا', 'owner@b.local', 'owner', now);

  const shift = JSON.stringify({
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    timezone: 'Asia/Tehran',
  });
  const insPol = mem.prepare(
    `INSERT INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
      allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
      requires_second_approver_above_rial, can_access_payroll, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, '[]', '[]', 1, NULL, ?, ?)`
  );
  insPol.run('u_owner', 'biz_a', 'مالک آلفا', 'admin', shift, 100_000_000_000, 1, now);
  insPol.run('u_acc', 'biz_a', 'حسابدار آلفا', 'accountant', shift, 50_000_000_000, 0, now);
  insPol.run('u_buyer', 'biz_a', 'خریدار آلفا', 'buyer', shift, 5_000_000, 0, now);
  insPol.run('u_wh', 'biz_a', 'انباردار آلفا', 'warehouse', shift, 5_000_000, 0, now);
  insPol.run('u_other', 'biz_b', 'مالک بتا', 'admin', shift, 100_000_000_000, 1, now);

  mem
    .prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES ('wh_main', 'biz_a', 'انبار مرکزی', 'WH1', 'تهران', 1, ?)`
    )
    .run(now);

  mem
    .prepare(
      `INSERT INTO parties (id, business_id, name, type, phone, created_at)
       VALUES
       ('sup_1', 'biz_a', 'تأمین‌کننده پارس', 'supplier', '0211111', ?),
       ('cust_1', 'biz_a', 'مشتری سپهر', 'customer', '0912222', ?)`
    )
    .run(now, now);

  mem
    .prepare(
      `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold)
       VALUES ('prd_1', 'biz_a', 'SKU-1', 'کیت تشخیصی A', 'عدد', 150000, 100000, 10, 5)`
    )
    .run();

  const owner: LifecycleActor = { userId: 'u_owner', businessId: 'biz_a', name: 'مالک آلفا', role: 'owner' };
  const accountant: LifecycleActor = { userId: 'u_acc', businessId: 'biz_a', name: 'حسابدار آلفا', role: 'accountant' };
  const buyer: LifecycleActor = { userId: 'u_buyer', businessId: 'biz_a', name: 'خریدار آلفا', role: 'buyer' };
  const warehouse: LifecycleActor = { userId: 'u_wh', businessId: 'biz_a', name: 'انباردار آلفا', role: 'warehouse' };
  const otherOwner: LifecycleActor = { userId: 'u_other', businessId: 'biz_b', name: 'مالک بتا', role: 'owner' };

  return { mem, owner, accountant, buyer, warehouse, otherOwner };
}

describe('Enterprise OS Transformation — Integrity & End-to-End Scenarios', () => {
  it('Scenario 1: Purchase-to-Payment enforces PO zero-stock impact, GRN quarantine, QC release, and 3-way match uniqueness', () => {
    const { mem, owner, accountant, buyer, warehouse } = setupMemDb();

    // 1. Accountant requests purchase (PR)
    const pr = createPurchaseRequisitionTx(mem, accountant, {
      lines: [{ productId: 'prd_1', qty: 10, unitPriceRial: 100_000 }],
      notes: 'تأمین فوری',
    });
    expect(pr.status).toBe('pending_approval');

    // Segregation of duties: accountant CANNOT self-approve own PR
    expect(() =>
      decidePurchaseRequisitionTx(mem, accountant, { prId: pr.id, decision: 'approve' })
    ).toThrowError(/تفکیک وظایف/);

    // Owner approves PR
    const approved = decidePurchaseRequisitionTx(mem, owner, { prId: pr.id, decision: 'approve' });
    expect(approved.status).toBe('approved');

    // 2. Buyer converts PR into Purchase Order (PO)
    const po = createPurchaseOrderTx(mem, buyer, {
      requisitionId: pr.id,
      supplierId: 'sup_1',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', qty: 10, unitPriceRial: 100_000 }],
    });
    expect(po.status).toBe('ordered');

    // CRITICAL INTEGRITY: Stock MUST remain 10 after PO!
    const stockAfterPo = mem.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_1') as { stock_qty: number };
    expect(stockAfterPo.stock_qty).toBe(10);

    // 3. Warehouse posts GRN: 7 accepted, 2 quarantined, 1 damaged
    const grn = postGoodsReceiptTx(mem, warehouse, {
      poId: po.id,
      supplierId: 'sup_1',
      warehouseId: 'wh_main',
      lines: [
        {
          productId: 'prd_1',
          orderedQty: 10,
          acceptedQty: 7,
          quarantinedQty: 2,
          damagedQty: 1,
          unitCostRial: 100_000,
        },
      ],
    });
    expect(grn.status).toBe('qc_pending');

    const prodAfterGrn = mem
      .prepare('SELECT stock_qty, quarantined_qty, damaged_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; quarantined_qty: number; damaged_qty: number };
    expect(prodAfterGrn.stock_qty).toBe(17);
    expect(prodAfterGrn.quarantined_qty).toBe(2);
    expect(prodAfterGrn.damaged_qty).toBe(1);

    // 4. Quality Control releases 1 accepted + 1 damaged from quarantine
    const qcRow = mem.prepare('SELECT id FROM quality_inspections WHERE source_id = ?').get(grn.id) as { id: string };
    const qcRes = resolveQualityInspectionTx(mem, warehouse, {
      inspectionId: qcRow.id,
      acceptedQty: 1,
      damagedQty: 1,
      notes: 'یک عدد سالم، یک عدد آسیب‌دیده',
    });
    expect(qcRes.status).toBe('partial');

    const prodAfterQc = mem
      .prepare('SELECT stock_qty, quarantined_qty, damaged_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; quarantined_qty: number; damaged_qty: number };
    expect(prodAfterQc.stock_qty).toBe(18);
    expect(prodAfterQc.quarantined_qty).toBe(0);
    expect(prodAfterQc.damaged_qty).toBe(2);

    // 5. Three-Way Match against Supplier Invoice
    const today = todayIsoDate();
    mem
      .prepare(
        `INSERT INTO invoices (
          id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso,
          data_json, created_by, created_at
        ) VALUES ('inv_sup_1', 'biz_a', 'P-101', 'purchase', 'confirmed', 'sup_1', 'تأمین‌کننده پارس', ?, ?, ?, 'u_owner', ?)`
      )
      .run(
        today,
        today,
        JSON.stringify({
          // Three-way matching compares the supplier invoice with all physical units received,
          // including quarantined/damaged units after quality inspection has been resolved.
          lines: [{ productId: 'prd_1', productName: 'کیت تشخیصی A', qty: 10, unitPriceRial: 100_000 }],
          subtotalRial: 1_000_000,
          grandTotalRial: 1_000_000,
          paidCashRial: 0,
          paidBankRial: 0,
          paidCheckRial: 0,
        }),
        new Date().toISOString()
      );

    const matchOk = runThreeWayMatchTx(mem, accountant, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: 'inv_sup_1',
    });
    expect(matchOk.status).toBe('matched');

    // Re-running a clean match is idempotent and reuses the same audit record.
    const repeatedMatch = runThreeWayMatchTx(mem, accountant, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: 'inv_sup_1',
    });
    expect(repeatedMatch.status).toBe('matched');
    expect(repeatedMatch.id).toBe(matchOk.id);
    const matchingRows = mem
      .prepare('SELECT COUNT(*) AS count FROM three_way_match_records WHERE invoice_id = ?')
      .get('inv_sup_1') as { count: number };
    expect(matchingRows.count).toBe(1);

    // Discrepancy invoice detected accurately
    mem
      .prepare(
        `INSERT INTO invoices (
          id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso,
          data_json, created_by, created_at
        ) VALUES ('inv_sup_2', 'biz_a', 'P-102', 'purchase', 'confirmed', 'sup_1', 'تأمین‌کننده پارس', ?, ?, ?, 'u_owner', ?)`
      )
      .run(
        today,
        today,
        JSON.stringify({
          lines: [{ productId: 'prd_1', productName: 'کیت تشخیصی A', qty: 9, unitPriceRial: 120_000 }],
          subtotalRial: 1_080_000,
          grandTotalRial: 1_080_000,
          paidCashRial: 0,
          paidBankRial: 0,
          paidCheckRial: 0,
        }),
        new Date().toISOString()
      );

    const matchBad = runThreeWayMatchTx(mem, accountant, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: 'inv_sup_2',
      toleranceBps: 100,
    });
    expect(matchBad.status).toBe('discrepancy');
    expect(matchBad.discrepancies.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['qty_mismatch', 'price_mismatch'])
    );
    expect(matchBad.discrepancies.map((item) => item.kind)).not.toContain('receipt_invoice_price_mismatch');
    expect(matchBad.discrepancies).toHaveLength(2);
  });

  it('Scenario 2: Mixed payment methods, multi-invoice partial allocation, unallocated credit, and balanced reversal', () => {
    const { mem, owner, accountant } = setupMemDb();
    const today = todayIsoDate();
    const now = new Date().toISOString();

    const insInv = mem.prepare(
      `INSERT INTO invoices (
        id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso,
        data_json, created_by, created_at
      ) VALUES (?, 'biz_a', ?, 'sale', 'confirmed', 'cust_1', 'مشتری سپهر', ?, ?, ?, 'u_owner', ?)`
    );
    insInv.run(
      'inv_c1',
      'F-201',
      today,
      today,
      JSON.stringify({ lines: [], subtotalRial: 1_000_000, grandTotalRial: 1_000_000, paidCashRial: 0, paidBankRial: 0, paidCheckRial: 0 }),
      now
    );
    insInv.run(
      'inv_c2',
      'F-202',
      today,
      today,
      JSON.stringify({ lines: [], subtotalRial: 500_000, grandTotalRial: 500_000, paidCashRial: 0, paidBankRial: 0, paidCheckRial: 0 }),
      now
    );

    // Mixed receipt: 400k cash + 600k bank + 300k cheque = 1,300,000
    // Allocate 700k to F-201 and 400k to F-202 -> 200k unallocated credit!
    const pay = createMixedSettlementTx(mem, owner, {
      direction: 'receive',
      partyId: 'cust_1',
      instruments: [
        { kind: 'cash', amountRial: 400_000 },
        { kind: 'bank_transfer', amountRial: 600_000, referenceNumber: 'TRX-99' },
        { kind: 'cheque', amountRial: 300_000, sayadId: '1234567890123456' },
      ],
      allocations: [
        { invoiceId: 'inv_c1', amountRial: 700_000 },
        { invoiceId: 'inv_c2', amountRial: 400_000 },
      ],
    });
    expect(pay.method).toBe('mixed');
    expect(pay.totalAmountRial).toBe(1_300_000);
    expect(pay.allocatedAmountRial).toBe(1_100_000);
    expect(pay.unallocatedAmountRial).toBe(200_000);

    expect(computeInvoiceOutstandingRial(mem, 'biz_a', 'inv_c1').outstandingRial).toBe(300_000);
    expect(computeInvoiceOutstandingRial(mem, 'biz_a', 'inv_c2').outstandingRial).toBe(100_000);

    // Over-allocation above remaining balance is strictly rejected
    expect(() =>
      createMixedSettlementTx(mem, owner, {
        direction: 'receive',
        partyId: 'cust_1',
        instruments: [{ kind: 'cash', amountRial: 500_000 }],
        allocations: [{ invoiceId: 'inv_c1', amountRial: 400_000 }],
      })
    ).toThrowError(/بیشتر از مانده/);

    // Reversal creates balanced reversing journal & restores full outstanding balances
    const rev = reverseSettlementPaymentTx(mem, accountant, {
      paymentId: pay.id,
      reason: 'اصلاح مبلغ دریافتی',
    });
    expect(rev.status).toBe('reversed');
    expect(rev.reversalJournalId).toBeTruthy();

    expect(computeInvoiceOutstandingRial(mem, 'biz_a', 'inv_c1').outstandingRial).toBe(1_000_000);
    expect(computeInvoiceOutstandingRial(mem, 'biz_a', 'inv_c2').outstandingRial).toBe(500_000);
  });

  it('Scenario 3: Multi-position assignments, non-owner escalation guard, delegation & session revocation', () => {
    const { mem, owner, accountant, otherOwner } = setupMemDb();

    const dept = createDepartmentTx(mem, owner, { name: 'عملیات و انبار', code: 'OPS' });
    const posBuyer = createPositionTx(mem, owner, {
      title: 'کارشناس خرید',
      code: 'BUY1',
      departmentId: dept.id,
      permissionRole: 'buyer',
      approvalLimitRial: 20_000_000,
    });
    const posWh = createPositionTx(mem, owner, {
      title: 'سرپرست انبار',
      code: 'WH1',
      departmentId: dept.id,
      permissionRole: 'warehouse',
      approvalLimitRial: 10_000_000,
    });

    // Non-owner cannot create owner/admin position
    expect(() =>
      createPositionTx(mem, accountant, {
        title: 'مدیر کل',
        code: 'OWNX',
        permissionRole: 'owner',
      })
    ).toThrowError(/فقط مالک/);

    // Single user holds BOTH buyer and warehouse positions without altering users.role
    const a1 = assignPositionToUserTx(mem, owner, { userId: 'u_buyer', positionId: posBuyer.id, isPrimary: true });
    assignPositionToUserTx(mem, owner, { userId: 'u_buyer', positionId: posWh.id });

    // Cross-tenant assignment rejected
    expect(() =>
      assignPositionToUserTx(mem, otherOwner, { userId: 'u_buyer', positionId: posBuyer.id })
    ).toThrowError(/یافت نشد/);

    // Temporary delegation adds scope until future date
    createPermissionDelegationTx(mem, owner, {
      toUserId: 'u_buyer',
      scopeRole: 'quality',
      maxAmountRial: 5_000_000,
      reason: 'مرخصی مسئول کنترل کیفیت',
      endsAtIso: addDaysIso(todayIsoDate(), 7),
    });

    const authCtx = resolveEffectiveUserAuthorities(mem, 'biz_a', 'u_buyer');
    expect(authCtx.activeRoles).toContain('buyer');
    expect(authCtx.activeRoles).toContain('warehouse');
    expect(authCtx.activeRoles).toContain('quality');
    expect(authCtx.maxApprovalLimitRial).toBe(20_000_000);

    // Confirm base account role was NOT escalated to owner
    const baseUser = mem.prepare("SELECT role FROM users WHERE id = 'u_buyer'").get() as { role: string };
    expect(baseUser.role).toBe('buyer');

    // Create an active session and verify revoking position revokes the session!
    const issued = createPersistedSessionToken(mem, {
      userId: 'u_buyer',
      businessId: 'biz_a',
      name: 'خریدار آلفا',
      role: 'buyer',
    });
    const rev = revokePositionAssignmentTx(mem, owner, a1.id);
    expect(rev.revokedSessions).toBe(1);

    const sesRow = mem.prepare('SELECT revoked_at FROM user_sessions WHERE token_jti = ?').get(issued.jti) as {
      revoked_at: string | null;
    };
    expect(sesRow.revoked_at).not.toBeNull();
  });
});

describe('Enterprise OS HTTP Endpoints — Auth & Isolation', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let ownerJti = '';
  const bizId = `biz_ent_http_${Date.now()}`;
  const userId = `u_ent_http_${Date.now()}`;

  beforeAll(async () => {
    initDatabase();
    setSessionDatabase(appDb);
    const now = new Date().toISOString();
    appDb
      .prepare(
        `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
         VALUES (?, 'شرکت تست HTTP', 'general', 'مالک تست', '{}', 0, ?)`
      )
      .run(bizId, now);
    appDb
      .prepare(
        `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
         VALUES (?, ?, 'مالک تست', ?, 'hash', 'owner', ?)`
      )
      .run(userId, bizId, `${userId}@test.local`, now);

    const issued = createPersistedSessionToken(appDb, {
      userId,
      businessId: bizId,
      name: 'مالک تست',
      role: 'owner',
    });
    ownerToken = issued.token;
    ownerJti = issued.jti;

    const app = express();
    app.use(express.json());
    registerEnterpriseOpsRoutes(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (ownerJti) revokeSessionByJti(appDb, ownerJti);
    appDb.prepare('DELETE FROM user_sessions WHERE business_id = ?').run(bizId);
    appDb.prepare('DELETE FROM users WHERE id = ?').run(userId);
    appDb.prepare('DELETE FROM businesses WHERE id = ?').run(bizId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('blocks unauthenticated access with 401 and returns 200 for authenticated owner', async () => {
    for (const p of ['/api/enterprise/org', '/api/enterprise/procurement', '/api/enterprise/settlements']) {
      const rUnauth = await fetch(`${baseUrl}${p}`);
      expect(rUnauth.status).toBe(401);

      const rAuth = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(rAuth.status).toBe(200);
    }
  });
});
