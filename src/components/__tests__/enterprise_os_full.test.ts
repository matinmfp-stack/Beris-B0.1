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
import {
  confirmDraftInvoiceTx,
  createSalesOrderInvoiceDraftTx,
  reverseConfirmedInvoiceTx,
  type LifecycleActor,
} from '../../../server/services/invoiceLifecycleService.ts';
import { resolveQualityInspectionTx } from '../../../server/services/procurementService.ts';
import {
  createSalesOrderTx,
  dispatchDeliveryOrderTx,
  reserveSalesOrderInventoryTx,
  updateDeliveryStatusTx,
} from '../../../server/services/salesLogisticsService.ts';
import { createMixedSettlementTx } from '../../../server/services/settlementService.ts';
import {
  addDocumentVersionTx,
  createDocumentTx,
  createQuarantineReturnTx,
  createSupportTicketTx,
  getDocumentsOverview,
  resolveSupportTicketTx,
} from '../../../server/services/supportDocsService.ts';
import {
  createBankAccountTx,
  importBankStatementsTx,
  reverseStatementMatchTx,
  runMultiSignalReconciliationTx,
} from '../../../server/services/treasuryService.ts';
import { addDaysIso, todayIsoDate } from '../../engine/jalali.ts';

function setupMemDb() {
  const mem = new DatabaseSync(':memory:');
  runMigrations(mem);
  const now = new Date().toISOString();

  mem
    .prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES ('biz_full', 'شرکت پیشرو', 'general', 'مالک پیشرو', '{}', 0, ?)`
    )
    .run(now);

  const insUser = mem.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, 'biz_full', ?, ?, 'hash', ?, ?)`
  );
  insUser.run('u_owner', 'مالک پیشرو', 'owner@full.local', 'owner', now);
  insUser.run('u_sales', 'فروشنده پیشرو', 'sales@full.local', 'salesperson', now);
  insUser.run('u_acc', 'حسابدار پیشرو', 'acc@full.local', 'accountant', now);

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
    ) VALUES (?, 'biz_full', ?, ?, 1, ?, ?, '[]', '[]', 1, NULL, ?, ?)`
  );
  insPol.run('u_owner', 'مالک پیشرو', 'admin', shift, 100_000_000_000, 1, now);
  insPol.run('u_sales', 'فروشنده پیشرو', 'sales', shift, 20_000_000, 0, now);
  insPol.run('u_acc', 'حسابدار پیشرو', 'accountant', shift, 50_000_000_000, 0, now);

  mem
    .prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES ('wh_main', 'biz_full', 'انبار مرکزی', 'WH1', 'تهران', 1, ?)`
    )
    .run(now);

  // Sales may perform customer returns only into warehouses explicitly granted by policy.
  mem.prepare(
    "UPDATE user_policies SET allowed_warehouse_ids_json = ? WHERE user_id = 'u_sales' AND business_id = 'biz_full'"
  ).run(JSON.stringify(['wh_main']));

  mem
    .prepare(
      `INSERT INTO parties (id, business_id, name, type, phone, assigned_salesperson_id, created_at)
       VALUES ('cust_1', 'biz_full', 'مشتری سپهر', 'customer', '09120001111', 'u_sales', ?)`
    )
    .run(now);

  mem
    .prepare(
      `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold)
       VALUES ('prd_1', 'biz_full', 'SKU-10', 'سنسور صنعتی X', 'عدد', 500000, 300000, 10, 2)`
    )
    .run();

  const owner: LifecycleActor = { userId: 'u_owner', businessId: 'biz_full', name: 'مالک پیشرو', role: 'owner' };
  const sales: LifecycleActor = { userId: 'u_sales', businessId: 'biz_full', name: 'فروشنده پیشرو', role: 'salesperson' };
  const accountant: LifecycleActor = { userId: 'u_acc', businessId: 'biz_full', name: 'حسابدار پیشرو', role: 'accountant' };

  return { mem, owner, sales, accountant };
}

describe('Enterprise OS Full Operations — End-to-End Scenarios', () => {
  it('Sales-to-Delivery: draft SO never deducts stock, reserve locks qty, partial/full dispatch releases & updates PoD', () => {
    const { mem, sales } = setupMemDb();
    const nowIso = new Date().toISOString();
    mem.prepare(
      `INSERT INTO stock_valuation_layers (
        id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
        unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
      ) VALUES ('layer_seed_so', 'biz_full', 'prd_1', 'wh_main', NULL, 'purchase', 'seed_so', 300000, 10, 10, ?, ?)`
    ).run(todayIsoDate(), nowIso);

    const so = createSalesOrderTx(mem, sales, {
      partyId: 'cust_1',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', qty: 6, unitPriceRial: 500_000 }],
    });
    expect(so.status).toBe('draft');

    // Draft SO must leave stock_qty and reserved_qty untouched
    let prod = mem
      .prepare('SELECT stock_qty, reserved_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(prod.stock_qty).toBe(10);
    expect(prod.reserved_qty).toBe(0);

    // Reserve locks qty without deducting physical stock
    const reserved = reserveSalesOrderInventoryTx(mem, sales, so.id);
    expect(reserved.status).toBe('reserved');

    prod = mem
      .prepare('SELECT stock_qty, reserved_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(prod.stock_qty).toBe(10);
    expect(prod.reserved_qty).toBe(6);

    // Over-reserving beyond remaining free stock (4) must be blocked
    const soTooBig = createSalesOrderTx(mem, sales, {
      partyId: 'cust_1',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', qty: 5 }],
    });
    expect(() => reserveSalesOrderInventoryTx(mem, sales, soTooBig.id)).toThrowError(/موجودی آزاد/);

    // Partial delivery dispatch of 4 units
    const d1 = dispatchDeliveryOrderTx(mem, sales, {
      salesOrderId: so.id,
      driverName: 'رضایی',
      lines: [{ productId: 'prd_1', qty: 4 }],
    });
    expect(d1.status).toBe('in_transit');
    expect(d1.salesOrderStatus).toBe('partially_delivered');

    prod = mem
      .prepare('SELECT stock_qty, reserved_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(prod.stock_qty).toBe(6);
    expect(prod.reserved_qty).toBe(2);

    const movCount = mem
      .prepare("SELECT COUNT(*) as c FROM inventory_movements WHERE movement_type = 'delivery_dispatch'")
      .get() as { c: number };
    expect(movCount.c).toBe(1);

    // Remaining delivery dispatch of 2 units completes the Sales Order
    const d2 = dispatchDeliveryOrderTx(mem, sales, {
      salesOrderId: so.id,
      driverName: 'رضایی',
      lines: [{ productId: 'prd_1', qty: 2 }],
    });
    expect(d2.salesOrderStatus).toBe('in_transit');

    prod = mem
      .prepare('SELECT stock_qty, reserved_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(prod.stock_qty).toBe(4);
    expect(prod.reserved_qty).toBe(0);

    // Proof of Delivery update
    const pod = updateDeliveryStatusTx(mem, sales, {
      deliveryId: d1.id,
      status: 'delivered',
      proofOfDeliveryNote: 'تحویل به انباردار مشتری',
    });
    expect(pod.status).toBe('delivered');
    expect(() =>
      updateDeliveryStatusTx(mem, sales, {
        deliveryId: d1.id,
        status: 'failed',
        failureReason: 'وضعیت تکراری',
      })
    ).toThrowError(/فقط حواله در حال ارسال/);
    const pod2 = updateDeliveryStatusTx(mem, sales, {
      deliveryId: d2.id,
      status: 'delivered',
      proofOfDeliveryNote: 'تحویل کامل',
    });
    expect(pod2.status).toBe('delivered');
    const deliveredOrder = mem
      .prepare('SELECT status FROM sales_orders WHERE id = ?')
      .get(so.id) as { status: string };
    expect(deliveredOrder.status).toBe('delivered');

    // The stock valuation layers were consumed at dispatch, not again at invoice confirmation.
    const layerTotals = mem
      .prepare('SELECT SUM(remaining_qty) AS qty, SUM(remaining_qty * unit_cost_rial) AS value FROM stock_valuation_layers WHERE business_id = ? AND product_id = ?')
      .get('biz_full', 'prd_1') as { qty: number; value: number };
    expect(layerTotals.qty).toBe(4);
    expect(layerTotals.value).toBe(1_200_000);

    const invoiceDraft = createSalesOrderInvoiceDraftTx(mem, sales, so.id);
    expect(invoiceDraft.invoice.status).toBe('draft');
    expect(invoiceDraft.invoice.salesOrderId).toBe(so.id);
    expect(() => createSalesOrderInvoiceDraftTx(mem, sales, so.id)).toThrowError(/قبلاً فاکتور/);

    const confirmed = confirmDraftInvoiceTx(mem, { actor: sales, invoiceId: invoiceDraft.invoice.id });
    expect(confirmed.invoice.status).toBe('confirmed');
    expect(confirmed.invoice.cogsTotalRial).toBe(1_800_000);
    expect(confirmed.invoice.costAllocations?.reduce((sum, item) => sum + item.qty, 0)).toBe(6);

    const postedJournal = mem.prepare(
      'SELECT lines_json FROM journal_entries WHERE reference_type = ? AND reference_id = ?'
    ).get('invoice', invoiceDraft.invoice.id) as { lines_json: string };
    const journalLines = JSON.parse(postedJournal.lines_json) as Array<{
      accountCode: string;
      debitRial: number;
      creditRial: number;
    }>;
    expect(journalLines.find((line) => line.accountCode === '5200')?.debitRial).toBe(1_800_000);
    expect(journalLines.find((line) => line.accountCode === '1200')?.creditRial).toBe(1_800_000);
    expect(
      journalLines.reduce((sum, line) => sum + line.debitRial, 0)
    ).toBe(journalLines.reduce((sum, line) => sum + line.creditRial, 0));

    prod = mem
      .prepare('SELECT stock_qty, reserved_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(prod.stock_qty).toBe(4);
    expect(prod.reserved_qty).toBe(0);
    expect(() =>
      reverseConfirmedInvoiceTx(mem, { actor: sales, invoiceId: invoiceDraft.invoice.id, reason: 'اصلاح' })
    ).toThrowError(/مرجوعی واقعی کالا/);
  });

  it('never reserves or dispatches stock physically held in a different warehouse', () => {
    const { mem, sales } = setupMemDb();
    const nowIso = new Date().toISOString();
    mem.prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES ('wh_other', 'biz_full', 'انبار دوم', 'WH2', '', 0, ?)`
    ).run(nowIso);
    mem.prepare(
      `INSERT INTO stock_valuation_layers (
        id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
        unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
      ) VALUES ('layer_only_main', 'biz_full', 'prd_1', 'wh_main', NULL, 'purchase', 'seed', 300000, 10, 10, ?, ?)`
    ).run(todayIsoDate(), nowIso);

    const otherWarehouseOrder = createSalesOrderTx(mem, sales, {
      partyId: 'cust_1',
      warehouseId: 'wh_other',
      lines: [{ productId: 'prd_1', qty: 2, unitPriceRial: 500_000 }],
    });
    expect(() => reserveSalesOrderInventoryTx(mem, sales, otherWarehouseOrder.id))
      .toThrowError(/موجودی آزاد کالای/);
    expect(() => dispatchDeliveryOrderTx(mem, sales, {
      salesOrderId: otherWarehouseOrder.id,
      lines: [{ productId: 'prd_1', qty: 2 }],
    })).toThrowError(/موجودی آزاد کالا در انبار سفارش/);

    const reservations = mem.prepare(
      'SELECT COUNT(*) AS count FROM inventory_reservations WHERE sales_order_id = ?'
    ).get(otherWarehouseOrder.id) as { count: number };
    const product = mem.prepare(
      'SELECT stock_qty, reserved_qty FROM products WHERE id = ?'
    ).get('prd_1') as { stock_qty: number; reserved_qty: number };
    expect(reservations.count).toBe(0);
    expect(product.stock_qty).toBe(10);
    expect(product.reserved_qty).toBe(0);
  });

  it('treats legacy NULL valuation layers as default-warehouse stock only', () => {
    const { mem, sales } = setupMemDb();
    const nowIso = new Date().toISOString();
    mem.prepare(
      `INSERT INTO stock_valuation_layers (
        id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
        unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
      ) VALUES ('layer_legacy_default', 'biz_full', 'prd_1', NULL, NULL, 'opening', 'legacy', 300000, 10, 10, ?, ?)`
    ).run(todayIsoDate(), nowIso);
    const order = createSalesOrderTx(mem, sales, {
      partyId: 'cust_1', warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', qty: 2, unitPriceRial: 500_000 }],
    });
    reserveSalesOrderInventoryTx(mem, sales, order.id);
    const dispatch = dispatchDeliveryOrderTx(mem, sales, {
      salesOrderId: order.id, lines: [{ productId: 'prd_1', qty: 2 }],
    });
    expect(dispatch.status).toBe('in_transit');
    const layerBalance = mem.prepare(
      `SELECT COALESCE(SUM(remaining_qty), 0) AS qty
       FROM stock_valuation_layers
       WHERE business_id = ? AND product_id = ? AND (warehouse_id IS NULL OR warehouse_id = ?)`
    ).get('biz_full', 'prd_1', 'wh_main') as { qty: number };
    expect(layerBalance.qty).toBe(8);
  });

  it('failed delivery can only return once, into customer-return quarantine rather than sellable stock', () => {
    const { mem, sales } = setupMemDb();
    const nowIso = new Date().toISOString();
    mem.prepare(
      `INSERT INTO stock_valuation_layers (
        id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
        unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
      ) VALUES ('layer_return_test', 'biz_full', 'prd_1', 'wh_main', NULL, 'purchase', 'return_seed', 300000, 10, 10, ?, ?)`
    ).run(todayIsoDate(), nowIso);
    const so = createSalesOrderTx(mem, sales, {
      partyId: 'cust_1',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_1', qty: 3, unitPriceRial: 500_000 }],
    });
    const delivery = dispatchDeliveryOrderTx(mem, sales, {
      salesOrderId: so.id,
      lines: [{ productId: 'prd_1', qty: 3 }],
    });

    expect(() =>
      updateDeliveryStatusTx(mem, sales, { deliveryId: delivery.id, status: 'failed' })
    ).toThrowError(/ذکر دلیل/);
    updateDeliveryStatusTx(mem, sales, {
      deliveryId: delivery.id,
      status: 'failed',
      failureReason: 'مشتری در محل حضور نداشت',
    });
    const returned = updateDeliveryStatusTx(mem, sales, {
      deliveryId: delivery.id,
      status: 'returned',
      failureReason: 'بسته سالم به انبار برگشت داده شد',
    });
    expect(returned.status).toBe('returned');
    expect(returned.customerReturnId).toBeTruthy();
    const product = mem
      .prepare('SELECT stock_qty, quarantined_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; quarantined_qty: number };
    expect(product.stock_qty).toBe(7);
    expect(product.quarantined_qty).toBe(3);
    const deliveryRow = mem
      .prepare('SELECT status, customer_return_id FROM delivery_orders WHERE id = ?')
      .get(delivery.id) as { status: string; customer_return_id: string };
    expect(deliveryRow.status).toBe('returned');
    expect(deliveryRow.customer_return_id).toBe(returned.customerReturnId);
    const reopenedOrder = mem
      .prepare('SELECT status, lines_json FROM sales_orders WHERE id = ?')
      .get(so.id) as { status: string; lines_json: string };
    expect(reopenedOrder.status).toBe('draft');
    expect(JSON.parse(reopenedOrder.lines_json)[0].deliveredQty).toBe(0);
    expect(() =>
      updateDeliveryStatusTx(mem, sales, {
        deliveryId: delivery.id,
        status: 'returned',
        failureReason: 'تلاش مجدد',
      })
    ).toThrowError(/حواله باید ناموفق/);
  });

  it('Customer Quarantine Return: routes returned items into quarantined_qty + QC instead of sellable stock_qty', () => {
    const { mem, owner, sales } = setupMemDb();

    const ret = createQuarantineReturnTx(mem, sales, {
      partyId: 'cust_1',
      warehouseId: 'wh_main',
      reason: 'بسته‌بندی مخدوش و تست فنی مورد نیاز',
      lines: [{ productId: 'prd_1', qty: 3 }],
    });
    expect(ret.status).toBe('quarantined');

    let prod = mem
      .prepare('SELECT stock_qty, quarantined_qty, damaged_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; quarantined_qty: number; damaged_qty: number };
    expect(prod.stock_qty).toBe(10);
    expect(prod.quarantined_qty).toBe(3);
    expect(prod.damaged_qty).toBe(0);

    const qc = mem
      .prepare("SELECT id, status FROM quality_inspections WHERE source_type = 'sale_return' AND source_id = ?")
      .get(ret.id) as { id: string; status: string };
    expect(qc.status).toBe('pending');

    // QC accepts 2 back to sellable stock and rejects 1 as damaged
    resolveQualityInspectionTx(mem, owner, {
      inspectionId: qc.id,
      acceptedQty: 2,
      damagedQty: 1,
      notes: '۲ عدد سالم و ۱ عدد معیوب',
    });

    prod = mem
      .prepare('SELECT stock_qty, quarantined_qty, damaged_qty FROM products WHERE id = ?')
      .get('prd_1') as { stock_qty: number; quarantined_qty: number; damaged_qty: number };
    expect(prod.stock_qty).toBe(12);
    expect(prod.quarantined_qty).toBe(0);
    expect(prod.damaged_qty).toBe(1);
  });

  it('Treasury & Multi-Signal Reconciliation: matches with score/signals, blocks non-treasury roles, and reverses cleanly', () => {
    const { mem, owner, sales, accountant } = setupMemDb();
    const today = todayIsoDate();

    expect(() =>
      createBankAccountTx(mem, sales, { label: 'حساب غیرمجاز' })
    ).toThrowError(/فقط مالک/);

    const bank = createBankAccountTx(mem, accountant, {
      label: 'جاری ملت مرکزی',
      accountType: 'bank',
      bankName: 'ملت',
      openingBalanceRial: 1_000_000,
    });

    const pay = createMixedSettlementTx(mem, owner, {
      direction: 'receive',
      partyId: 'cust_1',
      dateIso: today,
      referenceNumber: 'SH-7788',
      instruments: [{ kind: 'bank_transfer', amountRial: 750_000, referenceNumber: 'SH-7788' }],
      allocations: [],
    });

    const imported = importBankStatementsTx(mem, accountant, {
      bankAccountId: bank.id,
      rows: [
        {
          txDateIso: today,
          direction: 'in',
          amountRial: 750_000,
          referenceNumber: 'SH-7788',
          counterpartyName: 'مشتری سپهر',
        },
        {
          txDateIso: addDaysIso(today, -15),
          direction: 'in',
          amountRial: 750_000,
          referenceNumber: 'UNRELATED-99',
          counterpartyName: 'شخص نامشخص',
        },
        {
          txDateIso: today,
          direction: 'in',
          amountRial: 750_000,
          referenceNumber: 'SH-7788',
          counterpartyName: 'مشتری سپهر',
        },
      ],
    });
    expect(imported.importedCount).toBe(2);
    expect(imported.duplicatesSkipped).toBe(1);

    const countBeforeInvalid = (mem.prepare(
      'SELECT COUNT(*) AS count FROM bank_statements WHERE business_id = ?'
    ).get('biz_full') as { count: number }).count;
    expect(() => importBankStatementsTx(mem, accountant, {
      bankAccountId: bank.id,
      rows: [{ txDateIso: 'not-a-date', direction: 'in', amountRial: 750_000 }],
    })).toThrow(/تاریخ/);
    expect(() => importBankStatementsTx(mem, accountant, {
      bankAccountId: bank.id,
      rows: [{ txDateIso: today, direction: 'in', amountRial: 0 }],
    })).toThrow(/مبلغ/);
    const countAfterInvalid = (mem.prepare(
      'SELECT COUNT(*) AS count FROM bank_statements WHERE business_id = ?'
    ).get('biz_full') as { count: number }).count;
    expect(countAfterInvalid).toBe(countBeforeInvalid);

    const rec = runMultiSignalReconciliationTx(mem, accountant);
    expect(rec.matchedCount).toBe(1);
    expect(rec.matches[0].paymentId).toBe(pay.id);
    expect(rec.matches[0].score).toBeGreaterThanOrEqual(55);
    expect(rec.matches[0].signals.length).toBeGreaterThanOrEqual(2);

    // Reverse match returns row to unmatched cleanly
    const rev = reverseStatementMatchTx(mem, accountant, rec.matches[0].statementId);
    expect(rev.status).toBe('unmatched');
  });

  it('Support Tickets (SLA) & Versioned Document Center (restricted access & version history)', () => {
    const { mem, owner, sales } = setupMemDb();

    const tkt = createSupportTicketTx(mem, sales, {
      partyId: 'cust_1',
      priority: 'critical',
      category: 'complaint',
      subject: 'تأخیر در ارسال سفارش',
    });
    expect(tkt.status).toBe('open');
    expect(tkt.slaDueIso).toBe(addDaysIso(todayIsoDate(), 1));

    const resolved = resolveSupportTicketTx(mem, owner, {
      ticketId: tkt.id,
      status: 'resolved',
      resolutionNote: 'با پیک فوری ارسال شد',
    });
    expect(resolved.status).toBe('resolved');

    const doc = createDocumentTx(mem, owner, {
      title: 'قرارداد محرمانه تأمین سالانه',
      category: 'contract',
      accessScope: 'restricted',
      expiresAtIso: addDaysIso(todayIsoDate(), 10),
    });

    // Sales role must NOT see restricted document owned by owner
    const salesDocs = getDocumentsOverview(mem, sales);
    expect(salesDocs.documents.some((d) => d.id === doc.id)).toBe(false);

    // Sales role must NOT be able to push a new version onto restricted doc
    expect(() =>
      addDocumentVersionTx(mem, sales, { documentId: doc.id, note: 'تغییر غیرمجاز' })
    ).toThrowError(/دسترسی/);

    // Owner sees expiring-soon flag and can add version 2
    const ownerDocs = getDocumentsOverview(mem, owner);
    const found = ownerDocs.documents.find((d) => d.id === doc.id);
    expect(found).toBeTruthy();
    expect(found?.isExpiringSoon).toBe(true);

    const v2 = addDocumentVersionTx(mem, owner, { documentId: doc.id, note: 'اصلاح بند تحویل' });
    expect(v2.currentVersion).toBe(2);
  });
});

describe('Enterprise OS Full HTTP Endpoints — Auth & Isolation', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let ownerJti = '';
  const bizId = `biz_ent_full_${Date.now()}`;
  const userId = `u_ent_full_${Date.now()}`;

  beforeAll(async () => {
    initDatabase();
    setSessionDatabase(appDb);
    const now = new Date().toISOString();
    appDb
      .prepare(
        `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
         VALUES (?, 'شرکت تست کامل', 'general', 'مالک تست', '{}', 0, ?)`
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

  it('blocks unauthenticated access with 401 and returns 200 for authenticated owner on all new endpoints', async () => {
    for (const p of [
      '/api/enterprise/sales-logistics',
      '/api/enterprise/treasury',
      '/api/enterprise/support',
      '/api/enterprise/documents',
    ]) {
      const rUnauth = await fetch(`${baseUrl}${p}`);
      expect(rUnauth.status).toBe(401);

      const rAuth = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(rAuth.status).toBe(200);
    }
  });
});
