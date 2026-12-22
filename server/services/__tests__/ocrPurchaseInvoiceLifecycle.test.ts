import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { OcrReviewItem } from '../../../src/engine/types.ts';
import { runMigrations } from '../../migrations.ts';
import {
  confirmDraftInvoiceTx,
  resolveReviewItemTx,
  reverseConfirmedInvoiceTx,
} from '../invoiceLifecycleService.ts';
import { createPurchaseOrderTx, postGoodsReceiptTx, runThreeWayMatchTx } from '../procurementService.ts';

const actor = { userId: 'usr_owner', businessId: 'biz_ocr_purchase', name: 'مدیر تست', role: 'owner' as const };

function makeDatabase() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const now = '2026-12-22T08:00:00.000Z';
  const settings = JSON.stringify({
    lockedUntilIso: null, enableMoadianPrep: false, defaultTaxRateBps: 0,
    language: 'fa', currencyDisplay: 'toman', enabledModules: ['medical_supplies'],
    uiMode: 'pro', inventoryValuationMethod: 'fifo',
  });
  db.prepare(`INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)`).run(actor.businessId, 'کسب‌وکار تست', 'medical_supplies', actor.name, settings, now);
  db.prepare(`INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, created_at)
    VALUES (?, ?, ?, 'supplier', '', '', 0, ?)`).run('pty_supplier', actor.businessId, 'تأمین تجهیزات پارس', now);
  db.prepare(`INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, created_at)
    VALUES (?, ?, ?, 'customer', '', '', 0, ?)`).run('pty_customer', actor.businessId, 'مشتری اشتباه', now);
  db.prepare(`INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
    VALUES (?, ?, ?, ?, '', 1, ?)`).run('wh_main', actor.businessId, 'انبار مرکزی', 'WH-01', now);
  db.prepare(`INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold, track_batches)
    VALUES (?, ?, ?, ?, 'بسته', 150000, 100000, 10, 2, 1)`).run('prd_glove', actor.businessId, 'GLV-01', 'دستکش نیتریل');
  return db;
}

function addReview(db: DatabaseSync, overrides: Partial<OcrReviewItem> = {}) {
  const now = '2026-12-22T08:00:00.000Z';
  const item: OcrReviewItem = {
    id: 'rev_purchase_1', businessId: actor.businessId, kind: 'invoice_photo',
    title: 'supplier-invoice.pdf', invoiceType: 'purchase',
    partyName: 'تأمین تجهیزات پارس', partyId: 'pty_supplier',
    issueDateIso: '2026-12-22', dueDateIso: '2026-12-22',
    lines: [{
      description: 'دستکش نیتریل', qty: 4, unit: 'بسته', unitPriceRial: 100_000,
      confidence: 0.99, productId: 'prd_glove',
    }],
    fields: [], status: 'pending', createdAt: now, providerName: 'test-provider',
    ...overrides,
  };
  db.prepare(`INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
    VALUES (?, ?, ?, ?, NULL, ?, 'pending', ?, ?)`)
    .run(item.id, item.businessId, item.kind, item.title, JSON.stringify(item), now, item.providerName);
  return item;
}

function receiveGoods(db: DatabaseSync) {
  const po = createPurchaseOrderTx(db, actor, {
    supplierId: 'pty_supplier', warehouseId: 'wh_main',
    lines: [{ productId: 'prd_glove', qty: 4, unitPriceRial: 100_000 }],
  });
  const grn = postGoodsReceiptTx(db, actor, {
    poId: po.id, supplierId: 'pty_supplier', warehouseId: 'wh_main',
    lines: [{
      productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0,
      damagedQty: 0, unitCostRial: 100_000,
    }],
  });
  return { po, grn };
}

describe('OCR supplier purchase invoice lifecycle', () => {
  let db: DatabaseSync | null = null;
  afterEach(() => { db?.close(); db = null; });

  it('creates an OCR purchase draft without posting stock or journal entries', () => {
    db = makeDatabase();
    addReview(db);
    const result = resolveReviewItemTx(db, { actor, reviewId: 'rev_purchase_1', decision: 'approve' });
    expect(result.status).toBe('draft');
    expect(result.invoice).toMatchObject({
      type: 'purchase', status: 'draft', inventoryReceiptManaged: true,
      partyId: 'pty_supplier', number: 'DRAFT-1001',
    });
    const stock = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const movements = db.prepare('SELECT COUNT(*) AS count FROM inventory_movements').get() as { count: number };
    const journals = db.prepare('SELECT COUNT(*) AS count FROM journal_entries').get() as { count: number };
    const invoice = db.prepare('SELECT status FROM invoices WHERE id = ?').get(result.invoice!.id) as { status: string };
    expect(stock.stock_qty).toBe(10);
    expect(movements.count).toBe(0);
    expect(journals.count).toBe(0);
    expect(invoice.status).toBe('draft');
  });

  it('confirms and reverses the supplier bill without duplicating GRN stock or valuation layers', () => {
    db = makeDatabase();
    const { po, grn } = receiveGoods(db);
    addReview(db);
    const draft = resolveReviewItemTx(db, { actor, reviewId: 'rev_purchase_1', decision: 'approve' }).invoice!;
    const beforeStock = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const beforeLayers = db.prepare(
      'SELECT COUNT(*) AS count, SUM(remaining_qty) AS qty FROM stock_valuation_layers WHERE business_id = ? AND product_id = ?'
    ).get(actor.businessId, 'prd_glove') as { count: number; qty: number };
    expect(beforeStock.stock_qty).toBe(14);
    expect(beforeLayers.qty).toBe(4);

    const match = runThreeWayMatchTx(db, actor, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: draft.id,
    });
    expect(match.status).toBe('matched');
    const confirmed = confirmDraftInvoiceTx(db, { actor, invoiceId: draft.id }).invoice;
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.inventoryReceiptManaged).toBe(true);
    const afterConfirmStock = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const afterConfirmLayers = db.prepare(
      'SELECT COUNT(*) AS count, SUM(remaining_qty) AS qty FROM stock_valuation_layers WHERE business_id = ? AND product_id = ?'
    ).get(actor.businessId, 'prd_glove') as { count: number; qty: number };
    expect(afterConfirmStock.stock_qty).toBe(14);
    expect(afterConfirmLayers).toEqual(beforeLayers);

    reverseConfirmedInvoiceTx(db, { actor, invoiceId: confirmed.id, reason: 'test rollback' });
    const afterReverseStock = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const afterReverseLayers = db.prepare(
      'SELECT COUNT(*) AS count, SUM(remaining_qty) AS qty FROM stock_valuation_layers WHERE business_id = ? AND product_id = ?'
    ).get(actor.businessId, 'prd_glove') as { count: number; qty: number };
    expect(afterReverseStock.stock_qty).toBe(14);
    expect(afterReverseLayers).toEqual(beforeLayers);
    expect(grn.status).toBe('posted');
  });

  it('blocks financial confirmation of an OCR supplier bill until a three-way match exists', () => {
    db = makeDatabase();
    receiveGoods(db);
    addReview(db);
    const draft = resolveReviewItemTx(db, {
      actor,
      reviewId: 'rev_purchase_1',
      decision: 'approve',
    }).invoice!;
    expect(() => confirmDraftInvoiceTx(db!, { actor, invoiceId: draft.id }))
      .toThrow('پیش از تأیید مالی فاکتور خرید، کنترل سه‌طرفه PO/GRN/فاکتور را اجرا کنید.');
    const journal = db.prepare('SELECT COUNT(*) AS count FROM journal_entries').get() as { count: number };
    expect(journal.count).toBe(0);
  });

  it('requires re-matching when a purchase invoice changes after the last successful match', () => {
    db = makeDatabase();
    const { po, grn } = receiveGoods(db);
    addReview(db);
    const draft = resolveReviewItemTx(db, {
      actor,
      reviewId: 'rev_purchase_1',
      decision: 'approve',
    }).invoice!;
    const match = runThreeWayMatchTx(db!, actor, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: draft.id,
    });
    expect(match.status).toBe('matched');

    const stored = db!.prepare('SELECT data_json FROM invoices WHERE id = ?').get(draft.id) as { data_json: string };
    const changed = JSON.parse(stored.data_json) as { lines: Array<{ qty: number }> };
    changed.lines[0].qty = 3;
    db!.prepare('UPDATE invoices SET data_json = ? WHERE id = ?').run(JSON.stringify(changed), draft.id);

    expect(() => confirmDraftInvoiceTx(db!, { actor, invoiceId: draft.id }))
      .toThrow('اسناد پس از آخرین تطبیق تغییر کرده‌اند؛ برای تأیید مالی، کنترل سه‌طرفه را دوباره اجرا کنید.');
    const journal = db!.prepare('SELECT COUNT(*) AS count FROM journal_entries').get() as { count: number };
    expect(journal.count).toBe(0);
  });

  it('keeps a supplier invoice with three-way discrepancies from financial confirmation', () => {
    db = makeDatabase();
    const { po, grn } = receiveGoods(db);
    addReview(db, {
      lines: [{
        description: 'دستکش نیتریل',
        qty: 5,
        unit: 'بسته',
        unitPriceRial: 120_000,
        confidence: 0.99,
        productId: 'prd_glove',
      }],
    });
    const draft = resolveReviewItemTx(db, {
      actor,
      reviewId: 'rev_purchase_1',
      decision: 'approve',
    }).invoice!;
    const match = runThreeWayMatchTx(db!, actor, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: draft.id,
    });
    expect(match.status).toBe('discrepancy');
    expect(() => confirmDraftInvoiceTx(db!, { actor, invoiceId: draft.id }))
      .toThrow('فاکتور خرید دارای مغایرت است و تا رفع مغایرت یا ثبت استثنای مجاز قابل تأیید نیست.');
    const stored = db.prepare('SELECT status FROM invoices WHERE id = ?').get(draft.id) as { status: string };
    const journal = db.prepare('SELECT COUNT(*) AS count FROM journal_entries').get() as { count: number };
    expect(stored.status).toBe('draft');
    expect(journal.count).toBe(0);
  });

  it('rejects a customer selected for a supplier invoice', () => {
    db = makeDatabase();
    addReview(db);
    expect(() => resolveReviewItemTx(db!, {
      actor, reviewId: 'rev_purchase_1', decision: 'approve', editedPartyId: 'pty_customer',
    })).toThrow('برای فاکتور خرید باید یک تأمین‌کننده انتخاب کنید.');
    const invoices = db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number };
    expect(invoices.count).toBe(0);
  });

  it('rejects purchase invoice rows that have not been linked to a catalog product', () => {
    db = makeDatabase();
    addReview(db, { lines: [{
      description: 'کالای نامشخص', qty: 1, unit: 'عدد', unitPriceRial: 50_000, confidence: 0.99,
    }] });
    expect(() => resolveReviewItemTx(db!, {
      actor, reviewId: 'rev_purchase_1', decision: 'approve',
    })).toThrow('برای هر ردیف فاکتور خرید، کالا را از فهرست بریس انتخاب کنید');
    const invoices = db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number };
    expect(invoices.count).toBe(0);
  });
});
