import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../migrations.ts';
import {
  createPurchaseOrderTx,
  postGoodsReceiptTx,
  runThreeWayMatchTx,
  resolveQualityInspectionTx,
} from '../procurementService.ts';
import { HttpServiceError } from '../invoiceLifecycleService.ts';

const actor = {
  userId: 'usr_owner',
  businessId: 'biz_test',
  name: 'مدیر تست',
  role: 'owner' as const,
};

function makeDatabase() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const now = '2026-12-22T08:00:00.000Z';
  const settings = JSON.stringify({
    lockedUntilIso: null,
    enableMoadianPrep: false,
    defaultTaxRateBps: 1000,
    language: 'fa',
    currencyDisplay: 'toman',
    enabledModules: ['medical_supplies'],
    uiMode: 'pro',
    inventoryValuationMethod: 'fifo',
  });

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run('biz_test', 'کسب‌وکار آزمایشی', 'medical_supplies', 'مدیر تست', settings, now);

  for (const [id, name] of [
    ['pty_supplier', 'تأمین‌کننده اصلی'],
    ['pty_other_supplier', 'تأمین‌کننده دیگر'],
  ]) {
    db.prepare(
      `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, created_at)
       VALUES (?, ?, ?, 'supplier', '', '', 0, ?)`
    ).run(id, 'biz_test', name, now);
  }

  for (const [id, name, code] of [
    ['wh_main', 'انبار مرکزی', 'WH-01'],
    ['wh_other', 'انبار دوم', 'WH-02'],
  ]) {
    db.prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES (?, ?, ?, ?, '', ?, ?)`
    ).run(id, 'biz_test', name, code, id === 'wh_main' ? 1 : 0, now);
  }

  for (const [id, sku, name, cost] of [
    ['prd_glove', 'MED-GLV-01', 'دستکش', 100_000],
    ['prd_mask', 'MED-MSK-01', 'ماسک', 50_000],
  ]) {
    db.prepare(
      `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold, track_batches)
       VALUES (?, ?, ?, ?, 'بسته', ?, ?, 10, 2, 1)`
    ).run(id, 'biz_test', sku, name, Number(cost) * 2, Number(cost));
  }

  return db;
}

function createOrder(db: DatabaseSync, qty = 10) {
  return createPurchaseOrderTx(db, actor, {
    supplierId: 'pty_supplier',
    warehouseId: 'wh_main',
    lines: [{ productId: 'prd_glove', qty, unitPriceRial: 100_000 }],
  });
}

type ReceiptParams = Parameters<typeof postGoodsReceiptTx>[2];

function receipt(overrides: Partial<ReceiptParams> = {}): ReceiptParams {
  return {
    poId: 'unused',
    supplierId: 'pty_supplier',
    warehouseId: 'wh_main',
    lines: [{
      productId: 'prd_glove',
      orderedQty: 10,
      acceptedQty: 4,
      quarantinedQty: 0,
      damagedQty: 0,
      unitCostRial: 100_000,
    }],
    ...overrides,
  };
}


function insertSupplierInvoice(
  db: DatabaseSync,
  id: string,
  partyId: string,
  lines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }>
) {
  const now = '2026-12-22T08:00:00.000Z';
  const subtotalRial = lines.reduce((sum, line) => sum + line.qty * line.unitPriceRial, 0);
  const invoiceData = {
    lines,
    subtotalRial,
    grandTotalRial: subtotalRial,
  };
  db.prepare(
    `INSERT INTO invoices (
      id, business_id, number, type, status, party_id, party_name,
      issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at
    ) VALUES (?, ?, ?, 'purchase', 'draft', ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    id, 'biz_test', id.toUpperCase(), partyId,
    partyId === 'pty_supplier' ? 'تأمین‌کننده اصلی' : 'تأمین‌کننده دیگر',
    '2026-12-22', '2026-12-22', JSON.stringify(invoiceData), actor.userId, now
  );
}

describe('purchase order goods receipt integrity', () => {
  let db: DatabaseSync | null = null;

  afterEach(() => {
    db?.close();
    db = null;
  });

  it('does not increase inventory when a purchase order is created', () => {
    db = makeDatabase();
    createOrder(db, 10);

    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    expect(product.stock_qty).toBe(10);
  });

  it('rejects a receipt whose supplier or warehouse differs from its purchase order', () => {
    db = makeDatabase();
    const po = createOrder(db, 10);

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      supplierId: 'pty_other_supplier',
    }))).toThrow(HttpServiceError);

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      warehouseId: 'wh_other',
    }))).toThrow(HttpServiceError);

    const count = db.prepare('SELECT COUNT(*) AS count FROM goods_receipt_notes').get() as { count: number };
    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    expect(count.count).toBe(0);
    expect(product.stock_qty).toBe(10);
  });

  it('rejects products that are not part of the referenced purchase order', () => {
    db = makeDatabase();
    const po = createOrder(db, 10);

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_mask',
        acceptedQty: 1,
        unitCostRial: 50_000,
      }],
    }))).toThrow(HttpServiceError);

    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_mask') as { stock_qty: number };
    expect(product.stock_qty).toBe(10);
  });

  it('rejects cumulative receipt quantities above the ordered quantity', () => {
    db = makeDatabase();
    const po = createOrder(db, 5);

    postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 4,
        quarantinedQty: 0,
        damagedQty: 0,
        unitCostRial: 100_000,
      }],
    }));

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 2,
        quarantinedQty: 0,
        damagedQty: 0,
        unitCostRial: 100_000,
      }],
    }))).toThrow(HttpServiceError);

    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const count = db.prepare('SELECT COUNT(*) AS count FROM goods_receipt_notes').get() as { count: number };
    expect(product.stock_qty).toBe(14);
    expect(count.count).toBe(1);
  });

  it('uses ordered quantities from the purchase order and tracks accepted, quarantined and damaged units', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);

    const result = postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_glove',
        orderedQty: 999,
        acceptedQty: 2,
        quarantinedQty: 1,
        damagedQty: 1,
        unitCostRial: 100_000,
      }],
    }));

    expect(result.status).toBe('qc_pending');
    const stored = db.prepare('SELECT lines_json FROM goods_receipt_notes WHERE id = ?').get(result.id) as { lines_json: string };
    expect(JSON.parse(stored.lines_json)).toMatchObject([{
      orderedQty: 4,
      acceptedQty: 2,
      quarantinedQty: 1,
      damagedQty: 1,
    }]);

    const quantities = db.prepare(
      'SELECT stock_qty, quarantined_qty, damaged_qty FROM products WHERE id = ?'
    ).get('prd_glove') as { stock_qty: number; quarantined_qty: number; damaged_qty: number };
    expect(quantities).toEqual({ stock_qty: 12, quarantined_qty: 1, damaged_qty: 1 });

    const order = db.prepare('SELECT status FROM purchase_orders WHERE id = ?').get(po.id) as { status: string };
    expect(order.status).toBe('received');
  });

  it('rejects fractional, negative and duplicate receipt lines without partial stock updates', () => {
    db = makeDatabase();
    const po = createOrder(db, 10);

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 1.5,
        unitCostRial: 100_000,
      }],
    }))).toThrow(HttpServiceError);

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: po.id,
      lines: [
        { productId: 'prd_glove', acceptedQty: 1, unitCostRial: 100_000 },
        { productId: 'prd_glove', acceptedQty: 1, unitCostRial: 100_000 },
      ],
    }))).toThrow(HttpServiceError);

    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const count = db.prepare('SELECT COUNT(*) AS count FROM goods_receipt_notes').get() as { count: number };
    expect(product.stock_qty).toBe(10);
    expect(count.count).toBe(0);
  });

  it('rolls back all earlier inventory updates when a later receipt line is invalid', () => {
    db = makeDatabase();

    expect(() => postGoodsReceiptTx(db!, actor, receipt({
      poId: null,
      lines: [
        {
          productId: 'prd_glove',
          acceptedQty: 3,
          quarantinedQty: 0,
          damagedQty: 0,
          unitCostRial: 100_000,
        },
        {
          productId: 'prd_mask',
          acceptedQty: -1,
          quarantinedQty: 0,
          damagedQty: 0,
          unitCostRial: 50_000,
        },
      ],
    }))).toThrow(HttpServiceError);

    const glove = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_glove') as { stock_qty: number };
    const mask = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get('prd_mask') as { stock_qty: number };
    const count = db.prepare('SELECT COUNT(*) AS count FROM goods_receipt_notes').get() as { count: number };
    expect(glove.stock_qty).toBe(10);
    expect(mask.stock_qty).toBe(10);
    expect(count.count).toBe(0);
  });

  it('requires the GRN to belong to the selected PO and match its supplier and warehouse', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const otherPo = createPurchaseOrderTx(db, actor, {
      supplierId: 'pty_supplier', warehouseId: 'wh_other',
      lines: [{ productId: 'prd_glove', qty: 4, unitPriceRial: 100_000 }],
    });
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: otherPo.id,
      warehouseId: 'wh_other',
      lines: [{ productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_match_1', 'pty_supplier', [{
      productId: 'prd_glove', productName: 'دستکش', qty: 4, unitPriceRial: 100_000,
    }]);
    expect(() => runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_match_1',
    })).toThrow(HttpServiceError);
  });

  it('rejects a supplier invoice that belongs to a different party', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_wrong_party', 'pty_other_supplier', [{
      productId: 'prd_glove', productName: 'دستکش', qty: 4, unitPriceRial: 100_000,
    }]);
    expect(() => runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_wrong_party',
    })).toThrow(HttpServiceError);
  });

  it('marks products outside the PO as discrepancies instead of matching them silently', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_extra_item', 'pty_supplier', [{
      productId: 'prd_mask', productName: 'ماسک', qty: 4, unitPriceRial: 100_000,
    }]);
    const result = runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_extra_item',
    });
    expect(result.status).toBe('discrepancy');
    expect(result.discrepancies.some((item) => item.kind === 'item_not_ordered')).toBe(true);
  });

  it('reports quantity and price deviations, including supplier over-billing', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_mismatch', 'pty_supplier', [{
      productId: 'prd_glove', productName: 'دستکش', qty: 5, unitPriceRial: 120_000,
    }]);
    const result = runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_mismatch', toleranceBps: 100,
    });
    expect(result.status).toBe('discrepancy');
    expect(result.discrepancies.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['qty_mismatch', 'price_mismatch'])
    );
    expect(result.discrepancies.filter((item) => item.kind === 'price_mismatch' || item.kind === 'receipt_invoice_price_mismatch')).toHaveLength(1);

    const stored = db.prepare('SELECT data_json FROM invoices WHERE id = ?').get('inv_mismatch') as { data_json: string };
    const corrected = JSON.parse(stored.data_json) as { lines: Array<{ qty: number; unitPriceRial: number }> };
    corrected.lines[0].qty = 4;
    corrected.lines[0].unitPriceRial = 100_000;
    db.prepare('UPDATE invoices SET data_json = ? WHERE id = ?').run(JSON.stringify(corrected), 'inv_mismatch');

    const rerun = runThreeWayMatchTx(db!, actor, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: 'inv_mismatch',
      toleranceBps: 100,
    });
    expect(rerun.status).toBe('matched');
    const recordCount = db.prepare('SELECT COUNT(*) AS count FROM three_way_match_records WHERE invoice_id = ?').get('inv_mismatch') as { count: number };
    expect(recordCount.count).toBe(1);
  });

  it('marks a GRN as posted after its final quality inspection is resolved', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 3, quarantinedQty: 1, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    expect(grn.status).toBe('qc_pending');
    const inspection = db.prepare(
      "SELECT id FROM quality_inspections WHERE source_type = 'grn' AND source_id = ? AND status = 'pending'"
    ).get(grn.id) as { id: string };
    resolveQualityInspectionTx(db!, actor, {
      inspectionId: inspection.id,
      acceptedQty: 1,
      damagedQty: 0,
    });
    const storedGrn = db.prepare('SELECT status FROM goods_receipt_notes WHERE id = ?').get(grn.id) as { status: string };
    expect(storedGrn.status).toBe('posted');
  });

  it('reports a receipt-only unit-cost variance when PO and invoice prices agree', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 4,
        quarantinedQty: 0,
        damagedQty: 0,
        unitCostRial: 110_000,
      }],
    }));
    insertSupplierInvoice(db, 'inv_receipt_price', 'pty_supplier', [{
      productId: 'prd_glove',
      productName: 'دستکش',
      qty: 4,
      unitPriceRial: 100_000,
    }]);
    const result = runThreeWayMatchTx(db!, actor, {
      poId: po.id,
      grnId: grn.id,
      invoiceId: 'inv_receipt_price',
      toleranceBps: 100,
    });
    expect(result.status).toBe('discrepancy');
    expect(result.discrepancies.map((item) => item.kind)).toContain('receipt_invoice_price_mismatch');
    expect(result.discrepancies.map((item) => item.kind)).not.toContain('price_mismatch');
  });

  it('blocks matching while the selected GRN still has pending quality inspections', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 3, quarantinedQty: 1, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_pending_qc', 'pty_supplier', [{
      productId: 'prd_glove', productName: 'دستکش', qty: 4, unitPriceRial: 100_000,
    }]);
    expect(() => runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_pending_qc',
    })).toThrow(HttpServiceError);
  });

  it('creates a matched record for aligned documents and prevents re-matching the invoice', () => {
    db = makeDatabase();
    const po = createOrder(db, 4);
    const grn = postGoodsReceiptTx(db, actor, receipt({
      poId: po.id,
      lines: [{ productId: 'prd_glove', acceptedQty: 4, quarantinedQty: 0, damagedQty: 0, unitCostRial: 100_000 }],
    }));
    insertSupplierInvoice(db, 'inv_match_clean', 'pty_supplier', [{
      productId: 'prd_glove', productName: 'دستکش', qty: 4, unitPriceRial: 100_000,
    }]);
    const result = runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_match_clean',
    });
    expect(result.status).toBe('matched');
    const secondRun = runThreeWayMatchTx(db!, actor, {
      poId: po.id, grnId: grn.id, invoiceId: 'inv_match_clean',
    });
    expect(secondRun.status).toBe('matched');
    expect(secondRun.id).toBe(result.id);
    const recordCount = db.prepare('SELECT COUNT(*) AS count FROM three_way_match_records WHERE invoice_id = ?').get('inv_match_clean') as { count: number };
    expect(recordCount.count).toBe(1);
  });

});
