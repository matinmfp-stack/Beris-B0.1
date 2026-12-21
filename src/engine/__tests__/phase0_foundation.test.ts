import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../server/migrations.ts';
import { shouldSeedDemoFixtures } from '../../../server/seedMedical.ts';
import {
  assertProductionAuthConfig,
  isPasswordLoginAllowedForBusiness,
  createPersistedSessionToken,
  isSessionActiveInDb,
  listActiveUserSessions,
  revokeAllUserSessions,
  revokeSessionByJti,
  signSessionToken,
} from '../../../server/auth.ts';
import { executeIdempotentMutation, runInTransaction } from '../../../server/services/transaction.ts';
import {
  confirmDraftInvoiceTx,
  createInvoiceTx,
  reverseConfirmedInvoiceTx,
  type LifecycleActor,
} from '../../../server/services/invoiceLifecycleService.ts';
import {
  computeBalanceSheet,
  computeInvoiceTotals,
  computeProfitAndLoss,
  generateJournalForInvoice,
} from '../accounting.ts';
import { allocatePurchaseCostsToLines, computeInventoryCostAllocation } from '../inventory.ts';
import type { BusinessSettings, InvoiceRecord, JournalEntry, StockValuationLayer } from '../types.ts';
import {
  dismissSyncConflict,
  enqueueOfflineMutation,
  getOfflineQueue,
  getSyncConflicts,
  recordSyncConflict,
} from '../../lib/offline.ts';

function seedPhase0TestDb() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);

  const now = '2026-12-18T10:00:00.000Z';
  const settings: BusinessSettings = {
    lockedUntilIso: null,
    enableMoadianPrep: false,
    defaultTaxRateBps: 1000,
    language: 'fa',
    currencyDisplay: 'toman',
    enabledModules: ['medical_supplies'],
    uiMode: 'pro',
    inventoryValuationMethod: 'fifo',
  };

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run('biz_test', 'تجهیزات پزشکی بهار', 'medical_supplies', 'مدیر تست', JSON.stringify(settings), now);

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run('biz_other', 'پخش دوم', 'medical_supplies', 'مدیر دوم', JSON.stringify(settings), now);

  db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('usr_owner', 'biz_test', 'مدیر تست', '09120000001', 'hash', 'owner', now);

  db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('pty_sup', 'biz_test', 'تامین تجهیزات پارس', 'supplier', '02188001100', '10101010101', 0, now);

  db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('pty_cust', 'biz_test', 'کلینیک شفا', 'customer', '09123334455', '2020202020', 500_000_000, now);

  db.prepare(
    `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run('wh_main', 'biz_test', 'انبار مرکزی', 'WH-01', 'تهران', now);

  db.prepare(
    `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold, track_batches)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run('prd_glove', 'biz_test', 'MED-GLV-01', 'دستکش جراحی استریل', 'بسته', 250_000, 100_000, 10, 5);

  db.prepare(
    `INSERT INTO product_batches (id, business_id, product_id, warehouse_id, lot_number, mfg_date_iso, expiry_date_iso, qty_on_hand, cost_price_rial, supplier_id, recall_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  ).run('bat_early', 'biz_test', 'prd_glove', 'wh_main', 'LOT-EARLY', '2026-01-01', '2026-12-30', 6, 100_000, 'pty_sup', now);

  db.prepare(
    `INSERT INTO product_batches (id, business_id, product_id, warehouse_id, lot_number, mfg_date_iso, expiry_date_iso, qty_on_hand, cost_price_rial, supplier_id, recall_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  ).run('bat_late', 'biz_test', 'prd_glove', 'wh_main', 'LOT-LATE', '2026-06-01', '2027-06-30', 4, 150_000, 'pty_sup', now);

  db.prepare(
    `INSERT INTO stock_valuation_layers (id, business_id, product_id, warehouse_id, source_type, source_id, batch_id, initial_qty, remaining_qty, unit_cost_rial, acquired_date_iso, created_at)
     VALUES (?, ?, ?, ?, 'opening', 'open_1', 'bat_early', 6, 6, 100_000, '2026-01-01', '2026-01-01T00:00:00.000Z')`
  ).run('lyr_1', 'biz_test', 'prd_glove', 'wh_main');

  db.prepare(
    `INSERT INTO stock_valuation_layers (id, business_id, product_id, warehouse_id, source_type, source_id, batch_id, initial_qty, remaining_qty, unit_cost_rial, acquired_date_iso, created_at)
     VALUES (?, ?, ?, ?, 'purchase', 'pur_1', 'bat_late', 4, 4, 150_000, '2026-06-01', '2026-06-01T00:00:00.000Z')`
  ).run('lyr_2', 'biz_test', 'prd_glove', 'wh_main');

  // Seed opening inventory valuation in general ledger (1200 debit vs 1010/2100 balancing entry)
  const openingValue = 6 * 100_000 + 4 * 150_000; // 1,200,000 Rial
  db.prepare(
    `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal)
     VALUES (?, ?, ?, 'opening', 'open_inv', 'موجودی اول دوره', ?, 'usr_owner', ?, 0)`
  ).run(
    'jrn_open',
    'biz_test',
    '2026-01-01',
    JSON.stringify([
      { accountCode: '1200', accountName: 'موجودی کالا', debitRial: openingValue, creditRial: 0 },
      { accountCode: '2100', accountName: 'حساب‌های پرداختنی', debitRial: 0, creditRial: openingValue },
    ]),
    now
  );

  const actor: LifecycleActor = {
    userId: 'usr_owner',
    businessId: 'biz_test',
    name: 'مدیر تست',
    role: 'owner',
  };

  return { db, actor };
}

describe('Phase 0 Foundation: Inventory Valuation, Ledger, Atomicity, Idempotency & Security', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSecret = process.env.SESSION_SECRET;
  const originalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    if (originalSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = originalSecret;
    }
    if (originalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = originalStorage;
    }
  });

  it('never seeds demo fixtures or authenticates demo tenants in production', () => {
    expect(shouldSeedDemoFixtures('development')).toBe(true);
    expect(shouldSeedDemoFixtures('test')).toBe(true);
    expect(shouldSeedDemoFixtures('production')).toBe(false);

    expect(
      isPasswordLoginAllowedForBusiness({ isProduction: false, demoUnlocked: 1 })
    ).toBe(true);
    expect(
      isPasswordLoginAllowedForBusiness({ isProduction: true, demoUnlocked: 1 })
    ).toBe(false);
    expect(
      isPasswordLoginAllowedForBusiness({ isProduction: true, demoUnlocked: 0 })
    ).toBe(true);
  });

  it('computes Weighted Average & FIFO inventory valuation with 0-Rial drift and balanced BS/P&L', () => {
    const layers: StockValuationLayer[] = [
      {
        id: 'l1',
        businessId: 'b1',
        productId: 'p1',
        warehouseId: 'w1',
        sourceType: 'opening',
        sourceId: 'op',
        initialQty: 3,
        remainingQty: 3,
        unitCostRial: 100_000,
        acquiredDateIso: '2026-01-01',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'l2',
        businessId: 'b1',
        productId: 'p1',
        warehouseId: 'w1',
        sourceType: 'purchase',
        sourceId: 'pu1',
        initialQty: 7,
        remainingQty: 7,
        unitCostRial: 200_000,
        acquiredDateIso: '2026-02-01',
        createdAt: '2026-02-01T00:00:00.000Z',
      },
    ];
    // Total stock value = 3*100,000 + 7*200,000 = 1,700,000 Rials
    const fifo = computeInventoryCostAllocation(layers, 'p1', 5, {
      method: 'fifo',
      warehouseId: 'w1',
      fallbackUnitCostRial: 150_000,
    });
    // FIFO takes 3 @ 100,000 + 2 @ 200,000 = 700,000
    expect(fifo.cogsTotalRial).toBe(700_000);
    expect(fifo.remainingTotalQty).toBe(5);
    expect(fifo.remainingTotalValueRial).toBe(1_000_000);

    const wavg = computeInventoryCostAllocation(layers, 'p1', 5, {
      method: 'weighted_avg',
      warehouseId: 'w1',
      fallbackUnitCostRial: 150_000,
    });
    // Weighted avg: 5/10 * 1,700,000 = 850,000
    expect(wavg.cogsTotalRial).toBe(850_000);
    expect(wavg.remainingTotalValueRial).toBe(850_000);

    // Purchase line integer allocation guarantees exact equality with taxableBaseRial
    const allocated = allocatePurchaseCostsToLines(
      [
        { productId: 'p1', qty: 3, netRial: 100_001 },
        { productId: 'p2', qty: 2, netRial: 200_002 },
      ],
      295_000
    );
    expect(allocated.reduce((s, a) => s + a.allocatedTotalRial, 0)).toBe(295_000);

    // Full accounting cycle: Purchase w/ VAT -> Sale w/ COGS -> Sale Return -> Balanced P&L & BS
    const purchaseComputed = computeInvoiceTotals({
      type: 'purchase',
      partyId: 'sup1',
      issueDateIso: '2026-03-01',
      dueDateIso: '2026-03-01',
      lines: [{ productId: 'p1', description: 'کالا', qty: 10, unit: 'عدد', unitPriceRial: 100_000 }],
      taxRateBps: 1000,
      paidCashRial: 1_100_000,
    });
    const purchaseInv: InvoiceRecord = {
      id: 'inv_p1',
      businessId: 'b1',
      number: 'P-1',
      type: 'purchase',
      status: 'confirmed',
      partyId: 'sup1',
      partyName: 'تامین',
      issueDateIso: '2026-03-01',
      dueDateIso: '2026-03-01',
      lines: purchaseComputed.lines,
      grossTotalRial: purchaseComputed.grossTotalRial,
      lineDiscountTotalRial: purchaseComputed.lineDiscountTotalRial,
      invoiceDiscountRial: purchaseComputed.invoiceDiscountRial,
      taxableBaseRial: purchaseComputed.taxableBaseRial,
      taxRateBps: purchaseComputed.taxRateBps,
      taxTotalRial: purchaseComputed.taxTotalRial,
      grandTotalRial: purchaseComputed.grandTotalRial,
      paidCashRial: purchaseComputed.paidCashRial,
      paidBankRial: purchaseComputed.paidBankRial,
      paidCheckRial: purchaseComputed.paidCheckRial,
      paidTotalRial: purchaseComputed.paidTotalRial,
      remainingCreditRial: purchaseComputed.remainingCreditRial,
      paymentType: purchaseComputed.paymentType,
      trace: purchaseComputed.trace,
      createdBy: 'u1',
      createdAt: '2026-03-01T10:00:00.000Z',
    };
    const jPurchase = generateJournalForInvoice(purchaseInv, '2026-03-01T10:00:00.000Z', {
      trackInventoryInLedger: true,
    });
    expect(jPurchase.lines.some((l) => l.accountCode === '1200' && l.debitRial === 1_000_000)).toBe(true);
    expect(jPurchase.lines.some((l) => l.accountCode === '1310' && l.debitRial === 100_000)).toBe(true);

    const saleComputed = computeInvoiceTotals({
      type: 'sale',
      partyId: 'cust1',
      issueDateIso: '2026-03-02',
      dueDateIso: '2026-03-02',
      lines: [{ productId: 'p1', description: 'کالا', qty: 4, unit: 'عدد', unitPriceRial: 180_000 }],
      taxRateBps: 1000,
      paidCashRial: 792_000,
    });
    const saleInv: InvoiceRecord = {
      ...purchaseInv,
      id: 'inv_s1',
      number: 'F-1',
      type: 'sale',
      lines: saleComputed.lines,
      grossTotalRial: saleComputed.grossTotalRial,
      taxableBaseRial: saleComputed.taxableBaseRial,
      taxTotalRial: saleComputed.taxTotalRial,
      grandTotalRial: saleComputed.grandTotalRial,
      paidCashRial: saleComputed.paidCashRial,
      paidTotalRial: saleComputed.paidTotalRial,
      remainingCreditRial: saleComputed.remainingCreditRial,
      cogsTotalRial: 400_000,
    };
    const jSale = generateJournalForInvoice(saleInv, '2026-03-02T10:00:00.000Z', {
      trackInventoryInLedger: true,
    });
    expect(jSale.lines.some((l) => l.accountCode === '5200' && l.debitRial === 400_000)).toBe(true);
    expect(jSale.lines.some((l) => l.accountCode === '1200' && l.creditRial === 400_000)).toBe(true);

    const retComputed = computeInvoiceTotals({
      type: 'sale_return',
      partyId: 'cust1',
      issueDateIso: '2026-03-03',
      dueDateIso: '2026-03-03',
      lines: [{ productId: 'p1', description: 'کالا', qty: 1, unit: 'عدد', unitPriceRial: 180_000 }],
      taxRateBps: 1000,
      paidCashRial: 198_000,
    });
    const retInv: InvoiceRecord = {
      ...purchaseInv,
      id: 'inv_r1',
      number: 'SR-1',
      type: 'sale_return',
      lines: retComputed.lines,
      grossTotalRial: retComputed.grossTotalRial,
      taxableBaseRial: retComputed.taxableBaseRial,
      taxTotalRial: retComputed.taxTotalRial,
      grandTotalRial: retComputed.grandTotalRial,
      paidCashRial: retComputed.paidCashRial,
      paidTotalRial: retComputed.paidTotalRial,
      remainingCreditRial: retComputed.remainingCreditRial,
      cogsTotalRial: 100_000,
    };
    const jRet = generateJournalForInvoice(retInv, '2026-03-03T10:00:00.000Z', {
      trackInventoryInLedger: true,
    });

    const openingJournal: JournalEntry = {
      id: 'j_cap',
      businessId: 'b1',
      dateIso: '2026-03-01',
      referenceType: 'opening',
      referenceId: 'cap',
      description: 'موجودی نقدی اولیه',
      lines: [
        { accountCode: '1010', accountName: 'صندوق (نقد)', debitRial: 2_000_000, creditRial: 0 },
        { accountCode: '2100', accountName: 'حساب‌های پرداختنی', debitRial: 0, creditRial: 2_000_000 },
      ],
      createdBy: 'u1',
      createdAt: '2026-03-01T08:00:00.000Z',
    };

    const journals = [openingJournal, jPurchase, jSale, jRet];
    const pnl = computeProfitAndLoss(journals);
    // Net sales: 720,000 - 180,000 = 540,000; Net COGS: 400,000 - 100,000 = 300,000 -> Operating Profit = 240,000
    expect(pnl.netSalesRial).toBe(540_000);
    expect(pnl.cogsRial).toBe(300_000);
    expect(pnl.grossProfitRial).toBe(240_000);
    expect(pnl.operatingProfitRial).toBe(240_000);

    const bs = computeBalanceSheet(journals, [], '2026-03-31');
    expect(bs.assets.inventoryCostRial).toBe(700_000); // 1,000,000 - 400,000 + 100,000
    expect(bs.assets.inputVatCreditRial).toBe(100_000);
    expect(bs.balanced).toBe(true);
    expect(bs.assets.totalAssetsRial).toBe(bs.liabilities.totalLiabilitiesRial + bs.equity.totalEquityRial);
  });

  it('rolls back all invoice, inventory, batch, valuation, and journal writes atomically on failure', () => {
    const { db, actor } = seedPhase0TestDb();

    expect(() =>
      runInTransaction(db, () => {
        createInvoiceTx(db, {
          actor,
          type: 'sale',
          partyId: 'pty_cust',
          issueDateIso: '2026-12-18',
          confirmNow: true,
          warehouseId: 'wh_main',
          lines: [{ productId: 'prd_glove', description: 'دستکش', qty: 5, unit: 'بسته', unitPriceRial: 250_000 }],
        });
        throw new Error('simulated failure mid-transaction');
      })
    ).toThrow('simulated failure mid-transaction');

    const invoiceCount = (db.prepare('SELECT COUNT(*) AS c FROM invoices').get() as { c: number }).c;
    const movementCount = (db.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get() as { c: number }).c;
    const journalCount = (db.prepare('SELECT COUNT(*) AS c FROM journal_entries').get() as { c: number }).c;
    const stockQty = (db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number }).stock_qty;
    const layer1Rem = (db.prepare('SELECT remaining_qty FROM stock_valuation_layers WHERE id = ?').get('lyr_1') as { remaining_qty: number }).remaining_qty;

    expect(invoiceCount).toBe(0);
    expect(movementCount).toBe(0);
    expect(journalCount).toBe(1); // Only initial opening journal
    expect(stockQty).toBe(10);
    expect(layer1Rem).toBe(6);
    db.close();
  });

  it('deduplicates repeated mutations via Idempotency-Key and isolates keys per business', () => {
    const { db, actor } = seedPhase0TestDb();

    const first = executeIdempotentMutation<{ invoice: InvoiceRecord }>(db, {
      businessId: actor.businessId,
      idempotencyKey: 'idem-sale-001',
      method: 'POST',
      path: '/api/invoices',
      execute: () => ({
        statusCode: 201,
        body: createInvoiceTx(db, {
          actor,
          type: 'sale',
          partyId: 'pty_cust',
          issueDateIso: '2026-12-18',
          confirmNow: false,
          lines: [{ productId: 'prd_glove', description: 'دستکش', qty: 2, unit: 'بسته', unitPriceRial: 250_000 }],
        }),
      }),
    });

    const replay = executeIdempotentMutation<{ invoice: InvoiceRecord }>(db, {
      businessId: actor.businessId,
      idempotencyKey: 'idem-sale-001',
      method: 'POST',
      path: '/api/invoices',
      execute: () => {
        throw new Error('should never re-execute for identical key in same business');
      },
    });

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.statusCode).toBe(201);
    expect(replay.body.invoice.id).toBe(first.body.invoice.id);
    expect((db.prepare('SELECT COUNT(*) AS c FROM invoices').get() as { c: number }).c).toBe(1);

    // Same idempotencyKey in a second business executes independently
    const otherBiz = executeIdempotentMutation<{ ok: string }>(db, {
      businessId: 'biz_other',
      idempotencyKey: 'idem-sale-001',
      method: 'POST',
      path: '/api/invoices',
      execute: () => ({ statusCode: 201, body: { ok: 'other' } }),
    });
    expect(otherBiz.replayed).toBe(false);
    expect(otherBiz.body).toEqual({ ok: 'other' });
    db.close();
  });

  it('executes draft -> confirm -> reverse invoice lifecycle with FEFO batches, FIFO COGS & exact restoration', () => {
    const { db, actor } = seedPhase0TestDb();

    const { invoice: draft } = createInvoiceTx(db, {
      actor,
      type: 'sale',
      partyId: 'pty_cust',
      issueDateIso: '2026-12-18',
      confirmNow: false,
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_glove', description: 'دستکش جراحی', qty: 8, unit: 'بسته', unitPriceRial: 250_000 }],
    });
    expect(draft.status).toBe('draft');

    // Confirming 8 units with FIFO + FEFO consumes 6 from lyr_1/bat_early (@100,000) + 2 from lyr_2/bat_late (@150,000) = 900,000
    const { invoice: confirmed } = confirmDraftInvoiceTx(db, { actor, invoiceId: draft.id });
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.cogsTotalRial).toBe(900_000);
    expect(confirmed.batchAllocations?.map((b) => [b.batchId, b.qty])).toEqual([
      ['bat_early', 6],
      ['bat_late', 2],
    ]);

    expect((db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number }).stock_qty).toBe(2);
    expect((db.prepare('SELECT remaining_qty FROM stock_valuation_layers WHERE id = ?').get('lyr_1') as { remaining_qty: number }).remaining_qty).toBe(0);
    expect((db.prepare('SELECT remaining_qty FROM stock_valuation_layers WHERE id = ?').get('lyr_2') as { remaining_qty: number }).remaining_qty).toBe(2);

    // Reverse restores batches, valuation layers, stock_qty, and appends a balanced reversal journal
    const { invoice: reversed } = reverseConfirmedInvoiceTx(db, {
      actor,
      invoiceId: confirmed.id,
      reason: 'لغو تست',
    });
    expect(reversed.status).toBe('reversed');
    expect((db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number }).stock_qty).toBe(10);
    expect((db.prepare('SELECT qty_on_hand FROM product_batches WHERE id = ?').get('bat_early') as { qty_on_hand: number }).qty_on_hand).toBe(6);
    expect((db.prepare('SELECT qty_on_hand FROM product_batches WHERE id = ?').get('bat_late') as { qty_on_hand: number }).qty_on_hand).toBe(4);
    expect((db.prepare('SELECT remaining_qty FROM stock_valuation_layers WHERE id = ?').get('lyr_1') as { remaining_qty: number }).remaining_qty).toBe(6);
    expect((db.prepare('SELECT remaining_qty FROM stock_valuation_layers WHERE id = ?').get('lyr_2') as { remaining_qty: number }).remaining_qty).toBe(4);

    const reversalJournals = db
      .prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE reference_id = ? AND is_reversal = 1')
      .get(confirmed.id) as { c: number };
    expect(reversalJournals.c).toBe(1);
    db.close();
  });

  it('enforces production SESSION_SECRET guard, revocable DB sessions, and immutable audit_logs triggers', () => {
    const { db, actor } = seedPhase0TestDb();

    // Production auth secret guard
    process.env.NODE_ENV = 'production';
    delete process.env.SESSION_SECRET;
    expect(() => assertProductionAuthConfig()).toThrow();
    const fallbackToken = signSessionToken({
      userId: actor.userId,
      businessId: actor.businessId,
      role: 'owner',
      name: actor.name,
    });
    expect(fallbackToken.split('.')).toHaveLength(2);

    process.env.SESSION_SECRET = 'short';
    expect(() => assertProductionAuthConfig()).toThrow();

    process.env.SESSION_SECRET = 'a_very_strong_test_secret_key_123456';
    expect(() => assertProductionAuthConfig()).not.toThrow();

    // Session persistence & revocation
    const s1 = createPersistedSessionToken(
      db,
      { userId: actor.userId, businessId: actor.businessId, role: 'owner', name: actor.name },
      { deviceLabel: 'Chrome Desktop', ipAddress: '127.0.0.1' }
    );
    const s2 = createPersistedSessionToken(
      db,
      { userId: actor.userId, businessId: actor.businessId, role: 'owner', name: actor.name },
      { deviceLabel: 'Safari Mobile', ipAddress: '127.0.0.2' }
    );
    expect(isSessionActiveInDb(db, s1.jti)).toBe(true);
    expect(listActiveUserSessions(db, actor.userId, actor.businessId)).toHaveLength(2);

    expect(revokeSessionByJti(db, s1.jti)).toBe(true);
    expect(isSessionActiveInDb(db, s1.jti)).toBe(false);
    expect(isSessionActiveInDb(db, s2.jti)).toBe(true);

    expect(revokeAllUserSessions(db, actor.userId, actor.businessId)).toBe(1);
    expect(isSessionActiveInDb(db, s2.jti)).toBe(false);

    // Immutable audit_logs triggers
    db.prepare(
      `INSERT INTO audit_logs (id, business_id, timestamp_iso, user_id, user_name, user_role, action, target_type, target_id, summary)
       VALUES ('aud_1', 'biz_test', '2026-12-18T10:00:00.000Z', 'usr_owner', 'مدیر', 'owner', 'تست', 'invoice', 'inv_1', 'ثبت اولیه')`
    ).run();

    expect(() =>
      db.prepare("UPDATE audit_logs SET summary = 'دستکاری' WHERE id = 'aud_1'").run()
    ).toThrow(/append-only/i);
    expect(() => db.prepare("DELETE FROM audit_logs WHERE id = 'aud_1'").run()).toThrow(/append-only/i);
    db.close();
  });

  it('isolates offline mutation queues and sync conflicts by businessId and userId', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: Storage }).localStorage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const scopeA = { businessId: 'biz_1', userId: 'usr_a' };
    const scopeB = { businessId: 'biz_2', userId: 'usr_a' };
    const scopeC = { businessId: 'biz_1', userId: 'usr_b' };

    const qA = enqueueOfflineMutation(
      { url: '/api/invoices', method: 'POST', body: { test: 1 }, description: 'فاکتور الف' },
      scopeA
    );
    expect(qA).toHaveLength(1);
    expect(qA[0].idempotencyKey).toBeTruthy();

    expect(getOfflineQueue(scopeA)).toHaveLength(1);
    expect(getOfflineQueue(scopeB)).toHaveLength(0);
    expect(getOfflineQueue(scopeC)).toHaveLength(0);

    recordSyncConflict(
      {
        mutation: qA[0],
        errorMessage: 'تضاد نسخه',
        serverVersion: 3,
        detectedAt: new Date().toISOString(),
      },
      scopeA
    );
    expect(getSyncConflicts(scopeA)).toHaveLength(1);
    expect(getSyncConflicts(scopeB)).toHaveLength(0);
    dismissSyncConflict(qA[0].id, scopeA);
    expect(getSyncConflicts(scopeA)).toHaveLength(0);
  });
});
