import type { DatabaseSync } from 'node:sqlite';
import {
  assertPeriodNotLocked,
  computeInvoiceTotals,
  createReversalJournal,
  generateJournalForInvoice,
  validateMoadianReadiness,
} from '../../src/engine/accounting.ts';
import {
  allocateFefoBatches,
  allocatePurchaseCostsToLines,
  computeInventoryCostAllocation,
} from '../../src/engine/inventory.ts';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman, roundHalfUp } from '../../src/engine/money.ts';
import type {
  BatchAllocationRecord,
  Business,
  CostAllocationRecord,
  DocKind,
  InventoryValuationMethod,
  InvoiceLineInput,
  InvoiceRecord,
  InvoiceType,
  OcrReviewItem,
  ProductBatch,
  StockValuationLayer,
  UserRole,
} from '../../src/engine/types.ts';
import { buildOcrDocumentDraft, evaluateUserPolicyAction } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { runInTransaction } from './transaction.ts';

export interface LifecycleActor {
  userId: string;
  businessId: string;
  name: string;
  role: UserRole;
}

export class HttpServiceError extends Error {
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(statusCode: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'HttpServiceError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

interface ProductRow {
  id: string;
  business_id: string;
  name: string;
  unit: string;
  cost_price_rial: number;
  stock_qty: number;
  track_batches?: number;
}

function getBusinessRecord(db: DatabaseSync, businessId: string): Business {
  const row = db
    .prepare('SELECT id, name, trade_segment, owner_name, settings_json, created_at FROM businesses WHERE id = ?')
    .get(businessId) as
    | {
        id: string;
        name: string;
        trade_segment: string;
        owner_name: string;
        settings_json: string;
        created_at: string;
      }
    | undefined;
  if (!row) {
    throw new HttpServiceError(404, 'کسب‌وکار یافت نشد.');
  }
  return {
    id: row.id,
    name: row.name,
    tradeSegment: row.trade_segment,
    ownerName: row.owner_name,
    settings: JSON.parse(row.settings_json),
    createdAt: row.created_at,
  };
}

function getDefaultWarehouseId(db: DatabaseSync, businessId: string): string {
  const row = db
    .prepare('SELECT id FROM warehouses WHERE business_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1')
    .get(businessId) as { id: string } | undefined;
  return row?.id ?? 'wh_default';
}

function loadProductsMap(db: DatabaseSync, businessId: string): Map<string, ProductRow> {
  const rows = db
    .prepare('SELECT id, business_id, name, unit, cost_price_rial, stock_qty, track_batches FROM products WHERE business_id = ?')
    .all(businessId) as unknown as ProductRow[];
  return new Map(rows.map((r) => [r.id, r]));
}

function loadActiveBatches(db: DatabaseSync, businessId: string): ProductBatch[] {
  const rows = db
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
  }>;
  return rows.map((r) => ({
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
}

function loadValuationLayers(db: DatabaseSync, businessId: string): StockValuationLayer[] {
  const rows = db
    .prepare(
      'SELECT * FROM stock_valuation_layers WHERE business_id = ? AND remaining_qty > 0 ORDER BY acquired_date_iso ASC, created_at ASC, id ASC'
    )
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
  }>;
  return rows.map((r) => ({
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
}

function insertExactIntegerLayers(
  db: DatabaseSync,
  layersList: StockValuationLayer[],
  params: {
    idPrefix: string;
    businessId: string;
    productId: string;
    warehouseId?: string;
    sourceType: StockValuationLayer['sourceType'];
    sourceId: string;
    qty: number;
    totalValueRial: number;
    acquiredDateIso: string;
    nowIso: string;
  }
): string[] {
  if (params.qty <= 0) return [];
  const totalVal = Math.max(0, Math.trunc(params.totalValueRial));
  const floorUnit = Math.floor(totalVal / params.qty);
  const remainderUnits = totalVal % params.qty;
  const mainQty = params.qty - remainderUnits;
  const createdIds: string[] = [];

  const insertStmt = db.prepare(
    `INSERT INTO stock_valuation_layers (
      id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
      unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
  );

  if (mainQty > 0) {
    const id = `${params.idPrefix}_a`;
    insertStmt.run(
      id,
      params.businessId,
      params.productId,
      params.warehouseId ?? null,
      params.sourceType,
      params.sourceId,
      floorUnit,
      mainQty,
      mainQty,
      params.acquiredDateIso,
      params.nowIso
    );
    layersList.push({
      id,
      businessId: params.businessId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      unitCostRial: floorUnit,
      initialQty: mainQty,
      remainingQty: mainQty,
      acquiredDateIso: params.acquiredDateIso,
      createdAt: params.nowIso,
    });
    createdIds.push(id);
  }

  if (remainderUnits > 0) {
    const id = `${params.idPrefix}_b`;
    const ceilUnit = floorUnit + 1;
    insertStmt.run(
      id,
      params.businessId,
      params.productId,
      params.warehouseId ?? null,
      params.sourceType,
      params.sourceId,
      ceilUnit,
      remainderUnits,
      remainderUnits,
      params.acquiredDateIso,
      params.nowIso
    );
    layersList.push({
      id,
      businessId: params.businessId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      unitCostRial: ceilUnit,
      initialQty: remainderUnits,
      remainingQty: remainderUnits,
      acquiredDateIso: params.acquiredDateIso,
      createdAt: params.nowIso,
    });
    createdIds.push(id);
  }

  return createdIds;
}

function getProductLayerTotals(
  layersList: StockValuationLayer[],
  productId: string
): { totalQty: number; totalValueRial: number; avgUnitCostRial: number } {
  const active = layersList.filter((l) => l.productId === productId && l.remainingQty > 0);
  const totalQty = active.reduce((s, l) => s + l.remainingQty, 0);
  const totalValueRial = active.reduce((s, l) => s + l.remainingQty * Math.max(0, l.unitCostRial), 0);
  return {
    totalQty,
    totalValueRial,
    avgUnitCostRial: totalQty > 0 ? roundHalfUp(totalValueRial, totalQty) : 0,
  };
}

function applyConfirmedInventoryEffects(
  db: DatabaseSync,
  actor: LifecycleActor,
  biz: Business,
  inv: InvoiceRecord,
  nowIso: string
): InvoiceRecord {
  const valuationMethod: InventoryValuationMethod = biz.settings.inventoryValuationMethod ?? 'weighted_avg';
  const defaultWh = getDefaultWarehouseId(db, actor.businessId);
  const targetWhId = inv.warehouseId ?? defaultWh;

  const productsMap = loadProductsMap(db, actor.businessId);
  const batches = loadActiveBatches(db, actor.businessId);
  const layers = loadValuationLayers(db, actor.businessId);

  const batchAllocations: BatchAllocationRecord[] = [];
  const costAllocations: CostAllocationRecord[] = [];
  let cogsTotalRial = 0;

  const insertMovement = db.prepare(
    `INSERT INTO inventory_movements (
      id, business_id, product_id, warehouse_id, batch_id, movement_type,
      qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'invoice', ?, ?, ?, ?)`
  );

  if (inv.type === 'sale') {
    inv.lines.forEach((line, lineIndex) => {
      if (!line.productId) return;
      const prod = productsMap.get(line.productId);
      if (!prod) return;

      const lineBatchAllocs: BatchAllocationRecord[] = [];
      if (prod.track_batches === 1) {
        const resAlloc = allocateFefoBatches(batches, prod.id, line.qty, {
          warehouseId: targetWhId,
          asOfIso: inv.issueDateIso,
          preferredBatchId: line.preferredBatchId,
        });
        for (const a of resAlloc.allocations) {
          const rec: BatchAllocationRecord = {
            lineIndex,
            productId: prod.id,
            batchId: a.batchId,
            lotNumber: a.lotNumber,
            expiryDateIso: a.expiryDateIso,
            qty: a.qty,
          };
          batchAllocations.push(rec);
          lineBatchAllocs.push(rec);

          db.prepare('UPDATE product_batches SET qty_on_hand = MAX(0, qty_on_hand - ?) WHERE id = ? AND business_id = ?').run(
            a.qty,
            a.batchId,
            actor.businessId
          );
          const memBatch = batches.find((b) => b.id === a.batchId);
          if (memBatch) memBatch.qtyOnHand = Math.max(0, memBatch.qtyOnHand - a.qty);
        }
      }

      const costRes = computeInventoryCostAllocation(layers, prod.id, line.qty, {
        method: valuationMethod,
        warehouseId: targetWhId,
        fallbackUnitCostRial: prod.cost_price_rial,
      });
      cogsTotalRial += costRes.cogsTotalRial;

      if (valuationMethod === 'fifo') {
        for (const c of costRes.consumptions) {
          db.prepare(
            'UPDATE stock_valuation_layers SET remaining_qty = MAX(0, remaining_qty - ?) WHERE id = ? AND business_id = ?'
          ).run(c.qty, c.layerId, actor.businessId);
          const memLayer = layers.find((l) => l.id === c.layerId);
          if (memLayer) memLayer.remainingQty = Math.max(0, memLayer.remainingQty - c.qty);
          costAllocations.push({
            lineIndex,
            productId: prod.id,
            layerId: c.layerId,
            qty: c.qty,
            unitCostRial: c.unitCostRial,
            totalCostRial: c.totalCostRial,
          });
        }
        const coveredQty = costRes.consumptions.reduce((s, c) => s + c.qty, 0);
        const uncoveredQty = line.qty - coveredQty;
        if (uncoveredQty > 0) {
          const uncoveredVal = costRes.cogsTotalRial - costRes.consumptions.reduce((s, c) => s + c.totalCostRial, 0);
          costAllocations.push({
            lineIndex,
            productId: prod.id,
            qty: uncoveredQty,
            unitCostRial: uncoveredQty > 0 ? roundHalfUp(uncoveredVal, uncoveredQty) : prod.cost_price_rial,
            totalCostRial: uncoveredVal,
          });
        }
      } else {
        // weighted_avg: rebalance remaining active pool layers to conserve exact integer Rial value
        const consumedIds = new Set(costRes.consumptions.map((c) => c.layerId));
        const prodActive = layers.filter((l) => l.productId === prod.id && l.remainingQty > 0);
        const whActive = targetWhId ? prodActive.filter((l) => l.warehouseId === targetWhId) : [];
        const pool =
          targetWhId && whActive.reduce((s, l) => s + l.remainingQty, 0) >= line.qty ? whActive : prodActive;

        for (const l of pool) {
          if (consumedIds.has(l.id) || l.remainingQty > 0) {
            db.prepare('UPDATE stock_valuation_layers SET remaining_qty = 0 WHERE id = ? AND business_id = ?').run(
              l.id,
              actor.businessId
            );
            l.remainingQty = 0;
          }
        }
        if (costRes.remainingTotalQty > 0) {
          insertExactIntegerLayers(db, layers, {
            idPrefix: `svl_wavg_${inv.id}_${lineIndex}_${Math.random().toString(36).slice(2, 5)}`,
            businessId: actor.businessId,
            productId: prod.id,
            warehouseId: pool.every((p) => p.warehouseId === targetWhId) ? targetWhId : undefined,
            sourceType: 'adjustment',
            sourceId: inv.id,
            qty: costRes.remainingTotalQty,
            totalValueRial: costRes.remainingTotalValueRial,
            acquiredDateIso: inv.issueDateIso,
            nowIso,
          });
        }
        costAllocations.push({
          lineIndex,
          productId: prod.id,
          qty: line.qty,
          unitCostRial: costRes.averageUnitCostRial,
          totalCostRial: costRes.cogsTotalRial,
        });
      }

      const totalsAfter = getProductLayerTotals(layers, prod.id);
      const nextCostPrice =
        totalsAfter.totalQty > 0 ? totalsAfter.avgUnitCostRial : costRes.remainingAverageUnitCostRial || prod.cost_price_rial;
      const nextStockQty = Math.max(0, prod.stock_qty - line.qty);
      prod.stock_qty = nextStockQty;
      prod.cost_price_rial = nextCostPrice;

      db.prepare('UPDATE products SET stock_qty = ?, cost_price_rial = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
        nextStockQty,
        nextCostPrice,
        nowIso,
        prod.id,
        actor.businessId
      );

      if (lineBatchAllocs.length > 0) {
        for (const ba of lineBatchAllocs) {
          insertMovement.run(
            `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            actor.businessId,
            prod.id,
            targetWhId,
            ba.batchId,
            'sale_deduction',
            -ba.qty,
            costRes.averageUnitCostRial,
            inv.id,
            `سند ${inv.number} (لات ${ba.lotNumber})`,
            actor.userId,
            nowIso
          );
        }
      } else {
        insertMovement.run(
          `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          actor.businessId,
          prod.id,
          targetWhId,
          null,
          'sale_deduction',
          -line.qty,
          costRes.averageUnitCostRial,
          inv.id,
          `سند ${inv.number}`,
          actor.userId,
          nowIso
        );
      }
    });
  } else if (inv.type === 'purchase') {
    const lineCostAllocations = allocatePurchaseCostsToLines(
      inv.lines.map((l) => ({ productId: l.productId, qty: l.qty, netRial: l.netRial })),
      inv.taxableBaseRial
    );

    inv.lines.forEach((line, lineIndex) => {
      if (!line.productId) return;
      const prod = productsMap.get(line.productId);
      if (!prod) return;

      const totalLineCost = lineCostAllocations[lineIndex]?.allocatedTotalRial ?? line.netRial;
      const unitCost = roundHalfUp(totalLineCost, line.qty);
      const createdIds = insertExactIntegerLayers(db, layers, {
        idPrefix: `svl_pur_${inv.id}_${lineIndex}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: actor.businessId,
        productId: prod.id,
        warehouseId: targetWhId,
        sourceType: 'purchase',
        sourceId: inv.id,
        qty: line.qty,
        totalValueRial: totalLineCost,
        acquiredDateIso: inv.issueDateIso,
        nowIso,
      });

      costAllocations.push({
        lineIndex,
        productId: prod.id,
        layerId: createdIds[0],
        qty: line.qty,
        unitCostRial: unitCost,
        totalCostRial: totalLineCost,
      });

      const totalsAfter = getProductLayerTotals(layers, prod.id);
      const nextStockQty = prod.stock_qty + line.qty;
      const nextCostPrice = totalsAfter.totalQty > 0 ? totalsAfter.avgUnitCostRial : unitCost;
      prod.stock_qty = nextStockQty;
      prod.cost_price_rial = nextCostPrice;

      db.prepare('UPDATE products SET stock_qty = ?, cost_price_rial = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
        nextStockQty,
        nextCostPrice,
        nowIso,
        prod.id,
        actor.businessId
      );

      insertMovement.run(
        `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actor.businessId,
        prod.id,
        targetWhId,
        null,
        'purchase_receipt',
        line.qty,
        unitCost,
        inv.id,
        `ثبت خرید ${inv.number}`,
        actor.userId,
        nowIso
      );
    });
  } else if (inv.type === 'sale_return') {
    inv.lines.forEach((line, lineIndex) => {
      if (!line.productId) return;
      const prod = productsMap.get(line.productId);
      if (!prod) return;

      const currentTotals = getProductLayerTotals(layers, prod.id);
      const unitCost = currentTotals.totalQty > 0 ? currentTotals.avgUnitCostRial : prod.cost_price_rial || line.unitPriceRial;
      const totalRestored = line.qty * Math.max(0, unitCost);
      cogsTotalRial += totalRestored;

      const createdIds = insertExactIntegerLayers(db, layers, {
        idPrefix: `svl_ret_${inv.id}_${lineIndex}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: actor.businessId,
        productId: prod.id,
        warehouseId: targetWhId,
        sourceType: 'sale_return',
        sourceId: inv.id,
        qty: line.qty,
        totalValueRial: totalRestored,
        acquiredDateIso: inv.issueDateIso,
        nowIso,
      });

      costAllocations.push({
        lineIndex,
        productId: prod.id,
        layerId: createdIds[0],
        qty: line.qty,
        unitCostRial: unitCost,
        totalCostRial: totalRestored,
      });

      const totalsAfter = getProductLayerTotals(layers, prod.id);
      const nextStockQty = prod.stock_qty + line.qty;
      const nextCostPrice = totalsAfter.totalQty > 0 ? totalsAfter.avgUnitCostRial : unitCost;
      prod.stock_qty = nextStockQty;
      prod.cost_price_rial = nextCostPrice;

      db.prepare('UPDATE products SET stock_qty = ?, cost_price_rial = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
        nextStockQty,
        nextCostPrice,
        nowIso,
        prod.id,
        actor.businessId
      );

      insertMovement.run(
        `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actor.businessId,
        prod.id,
        targetWhId,
        null,
        'return',
        line.qty,
        unitCost,
        inv.id,
        `برگشت از فروش ${inv.number}`,
        actor.userId,
        nowIso
      );
    });
  } else {
    // purchase_return
    inv.lines.forEach((line, lineIndex) => {
      if (!line.productId) return;
      const prod = productsMap.get(line.productId);
      if (!prod) return;
      const costRes = computeInventoryCostAllocation(layers, prod.id, line.qty, {
        method: valuationMethod,
        warehouseId: targetWhId,
        fallbackUnitCostRial: prod.cost_price_rial,
      });
      for (const c of costRes.consumptions) {
        db.prepare(
          'UPDATE stock_valuation_layers SET remaining_qty = MAX(0, remaining_qty - ?) WHERE id = ? AND business_id = ?'
        ).run(c.qty, c.layerId, actor.businessId);
        const memLayer = layers.find((l) => l.id === c.layerId);
        if (memLayer) memLayer.remainingQty = Math.max(0, memLayer.remainingQty - c.qty);
        costAllocations.push({
          lineIndex,
          productId: prod.id,
          layerId: c.layerId,
          qty: c.qty,
          unitCostRial: c.unitCostRial,
          totalCostRial: c.totalCostRial,
        });
      }
      const nextStockQty = Math.max(0, prod.stock_qty - line.qty);
      prod.stock_qty = nextStockQty;
      db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
        nextStockQty,
        nowIso,
        prod.id,
        actor.businessId
      );
      insertMovement.run(
        `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actor.businessId,
        prod.id,
        targetWhId,
        null,
        'return',
        -line.qty,
        costRes.averageUnitCostRial,
        inv.id,
        `برگشت از خرید ${inv.number}`,
        actor.userId,
        nowIso
      );
    });
  }

  return {
    ...inv,
    warehouseId: targetWhId,
    batchAllocations: batchAllocations.length > 0 ? batchAllocations : inv.batchAllocations,
    costAllocations: costAllocations.length > 0 ? costAllocations : undefined,
    cogsTotalRial: cogsTotalRial > 0 ? cogsTotalRial : undefined,
    valuationMethod,
  };
}

function insertJournalEntryRow(db: DatabaseSync, journal: ReturnType<typeof generateJournalForInvoice>): void {
  db.prepare(
    `INSERT INTO journal_entries (
      id, business_id, date_iso, reference_type, reference_id, description,
      lines_json, created_by, created_at, is_reversal, reverses_entry_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    journal.id,
    journal.businessId,
    journal.dateIso,
    journal.referenceType,
    journal.referenceId,
    journal.description,
    JSON.stringify(journal.lines),
    journal.createdBy,
    journal.createdAt,
    journal.isReversal ? 1 : 0,
    journal.reversesEntryId ?? null
  );
}

export interface CreateInvoiceTxParams {
  actor: LifecycleActor;
  type?: InvoiceType;
  partyId: string;
  issueDateIso?: string;
  dueDateIso?: string;
  lines: InvoiceLineInput[];
  invoiceDiscountRial?: number;
  taxRateBps?: number;
  paidCashRial?: number;
  paidBankRial?: number;
  paidCheckRial?: number;
  notes?: string;
  confirmNow?: boolean;
  docKind?: DocKind;
  warehouseId?: string;
}

export function createInvoiceTx(db: DatabaseSync, params: CreateInvoiceTxParams): { invoice: InvoiceRecord } {
  return runInTransaction(db, () => {
    const { actor } = params;
    const biz = getBusinessRecord(db, actor.businessId);
    const cleanDocKind: DocKind =
      params.docKind === 'quote' || params.docKind === 'proforma' || params.docKind === 'order'
        ? params.docKind
        : 'invoice';
    const type: InvoiceType = params.type ?? 'sale';
    const finalConfirmNow = cleanDocKind === 'invoice' ? Boolean(params.confirmNow) : false;
    const issueDateIso = String(params.issueDateIso || todayIsoDate());
    const dueDateIso = String(params.dueDateIso || issueDateIso);

    const party = db
      .prepare('SELECT id, name, national_or_economic_id, customer_group FROM parties WHERE id = ? AND business_id = ?')
      .get(String(params.partyId), actor.businessId) as
      | { id: string; name: string; national_or_economic_id: string; customer_group?: string | null }
      | undefined;

    if (!party) {
      throw new HttpServiceError(400, 'طرف‌حساب انتخاب‌شده در این کسب‌وکار یافت نشد.');
    }

    assertPeriodNotLocked(issueDateIso, biz.settings.lockedUntilIso);
    const id = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const effectiveTaxBps =
      typeof params.taxRateBps === 'number' ? params.taxRateBps : biz.settings.defaultTaxRateBps;

    const computed = computeInvoiceTotals(
      {
        type,
        docKind: cleanDocKind,
        partyId: party.id,
        issueDateIso,
        dueDateIso,
        lines: params.lines,
        invoiceDiscountRial: Number(params.invoiceDiscountRial) || 0,
        taxRateBps: effectiveTaxBps,
        paidCashRial: Number(params.paidCashRial) || 0,
        paidBankRial: Number(params.paidBankRial) || 0,
        paidCheckRial: Number(params.paidCheckRial) || 0,
        warehouseId: params.warehouseId ? String(params.warehouseId) : undefined,
        notes: String(params.notes ?? ''),
      },
      id
    );

    const defaultWh = getDefaultWarehouseId(db, actor.businessId);
    const targetWhId = params.warehouseId ? String(params.warehouseId) : defaultWh;

    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    if (actorPolicy) {
      const policyCheck = evaluateUserPolicyAction({
        policy: actorPolicy,
        amountRial: finalConfirmNow ? computed.grandTotalRial : undefined,
        warehouseId: targetWhId,
        customerGroupId: type === 'sale' && party.customer_group ? party.customer_group : undefined,
        action: finalConfirmNow ? 'approve_posting' : 'create_draft',
      });
      if (!policyCheck.allowed) {
        throw new HttpServiceError(
          403,
          policyCheck.reasonFa || 'دسترسی شما برای این عملیات مجاز نیست.',
          policyCheck.requiresEscalation ? { requiresEscalation: true } : undefined
        );
      }
    }
    const countRes = db
      .prepare('SELECT COUNT(*) as c FROM invoices WHERE business_id = ?')
      .get(actor.businessId) as { c: number };
    const prefix =
      cleanDocKind === 'quote'
        ? 'Q'
        : cleanDocKind === 'proforma'
          ? 'PF'
          : cleanDocKind === 'order'
            ? 'ORD'
            : type === 'purchase'
              ? 'P'
              : type === 'sale_return'
                ? 'SR'
                : 'F';
    const number =
      finalConfirmNow || cleanDocKind !== 'invoice'
        ? `${prefix}-${1001 + countRes.c}`
        : `DRAFT-${101 + countRes.c}`;
    const nowIso = new Date().toISOString();

    let record: InvoiceRecord = {
      id,
      businessId: actor.businessId,
      number,
      type,
      docKind: cleanDocKind,
      warehouseId: targetWhId,
      status: finalConfirmNow ? 'confirmed' : 'draft',
      partyId: party.id,
      partyName: party.name,
      issueDateIso,
      dueDateIso,
      notes: String(params.notes ?? ''),
      createdBy: actor.userId,
      createdAt: nowIso,
      confirmedAt: finalConfirmNow ? nowIso : undefined,
      version: 1,
      updatedAt: nowIso,
      moadianStatus: biz.settings.enableMoadianPrep
        ? validateMoadianReadiness(
            { type, taxRateBps: effectiveTaxBps, grandTotalRial: computed.grandTotalRial },
            { name: party.name, nationalOrEconomicId: party.national_or_economic_id }
          )
        : undefined,
      ...computed,
    };

    if (finalConfirmNow) {
      record = applyConfirmedInventoryEffects(db, actor, biz, record, nowIso);
      const journal = generateJournalForInvoice(record, nowIso, { trackInventoryInLedger: true });
      insertJournalEntryRow(db, journal);
    }

    db.prepare(
      `INSERT INTO invoices (
        id, business_id, number, type, status, party_id, party_name,
        issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at, doc_kind, version, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      record.id,
      record.businessId,
      record.number,
      record.type,
      record.status,
      record.partyId,
      record.partyName,
      record.issueDateIso,
      record.dueDateIso,
      JSON.stringify(record),
      record.createdBy,
      record.createdAt,
      record.confirmedAt ?? null,
      cleanDocKind,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: finalConfirmNow ? 'ثبت قطعی فاکتور' : `ایجاد پیش‌نویس ${cleanDocKind}`,
      targetType: 'invoice',
      targetId: record.id,
      summary: `${record.number} برای ${record.partyName} به مبلغ ${formatToman(record.grandTotalRial)}`,
      afterJson: JSON.stringify({
        id: record.id,
        number: record.number,
        status: record.status,
        grandTotalRial: record.grandTotalRial,
        cogsTotalRial: record.cogsTotalRial ?? 0,
      }),
    });

    return { invoice: record };
  });
}

export function confirmDraftInvoiceTx(
  db: DatabaseSync,
  params: { actor: LifecycleActor; invoiceId: string }
): { invoice: InvoiceRecord } {
  return runInTransaction(db, () => {
    const { actor, invoiceId } = params;
    const biz = getBusinessRecord(db, actor.businessId);
    const row = db
      .prepare('SELECT data_json, version FROM invoices WHERE id = ? AND business_id = ?')
      .get(invoiceId, actor.businessId) as { data_json: string; version?: number } | undefined;

    if (!row) {
      throw new HttpServiceError(404, 'فاکتور یافت نشد.');
    }
    const inv = JSON.parse(row.data_json) as InvoiceRecord;
    if (inv.status !== 'draft') {
      throw new HttpServiceError(400, 'فقط فاکتورهای پیش‌نویس قابل تأیید هستند.');
    }

    assertPeriodNotLocked(inv.issueDateIso, biz.settings.lockedUntilIso);

    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    if (actorPolicy) {
      const partyRow = db
        .prepare('SELECT customer_group FROM parties WHERE id = ? AND business_id = ?')
        .get(inv.partyId, actor.businessId) as { customer_group?: string | null } | undefined;
      const policyCheck = evaluateUserPolicyAction({
        policy: actorPolicy,
        amountRial: inv.grandTotalRial,
        warehouseId: inv.warehouseId,
        customerGroupId: inv.type === 'sale' && partyRow?.customer_group ? partyRow.customer_group : undefined,
        action: 'approve_posting',
      });
      if (!policyCheck.allowed) {
        throw new HttpServiceError(
          403,
          policyCheck.reasonFa || 'تأیید این سند طبق سیاست دسترسی مجاز نیست.',
          policyCheck.requiresEscalation ? { requiresEscalation: true } : undefined
        );
      }
    }

    const nowIso = new Date().toISOString();
    const prefix = inv.type === 'purchase' ? 'P-' : inv.type === 'sale_return' ? 'SR-' : 'F-';
    const confirmedNumber = inv.number.startsWith('DRAFT-') ? inv.number.replace('DRAFT-', prefix) : inv.number;

    const beforeSnap = { id: inv.id, number: inv.number, status: inv.status, version: row.version ?? inv.version ?? 1 };
    const nextVersion = (row.version ?? inv.version ?? 1) + 1;

    let updated: InvoiceRecord = {
      ...inv,
      status: 'confirmed',
      number: confirmedNumber,
      confirmedAt: nowIso,
      updatedAt: nowIso,
      version: nextVersion,
    };

    updated = applyConfirmedInventoryEffects(db, actor, biz, updated, nowIso);
    const journal = generateJournalForInvoice(updated, nowIso, { trackInventoryInLedger: true });
    insertJournalEntryRow(db, journal);

    db.prepare(
      `UPDATE invoices
       SET status = 'confirmed', number = ?, data_json = ?, confirmed_at = ?, version = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).run(updated.number, JSON.stringify(updated), nowIso, nextVersion, nowIso, updated.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تأیید و ثبت فاکتور',
      targetType: 'invoice',
      targetId: updated.id,
      summary: `تأیید پیش‌نویس و ثبت سند ${updated.number} (${formatToman(updated.grandTotalRial)})`,
      beforeJson: JSON.stringify(beforeSnap),
      afterJson: JSON.stringify({
        id: updated.id,
        number: updated.number,
        status: updated.status,
        cogsTotalRial: updated.cogsTotalRial ?? 0,
        version: nextVersion,
      }),
    });

    return { invoice: updated };
  });
}

export function convertDocumentToInvoiceTx(
  db: DatabaseSync,
  params: { actor: LifecycleActor; sourceInvoiceId: string }
): { invoice: InvoiceRecord; moduleEnabled: Business['settings']['enabledModules'] } {
  return runInTransaction(db, () => {
    const { actor, sourceInvoiceId } = params;
    const biz = getBusinessRecord(db, actor.businessId);
    const row = db
      .prepare('SELECT data_json FROM invoices WHERE id = ? AND business_id = ?')
      .get(sourceInvoiceId, actor.businessId) as { data_json: string } | undefined;
    if (!row) {
      throw new HttpServiceError(404, 'پیش‌فاکتور یا سفارش یافت نشد.');
    }

    const sourceDoc = JSON.parse(row.data_json) as InvoiceRecord;
    const nowIso = new Date().toISOString();
    const today = todayIsoDate();
    assertPeriodNotLocked(today, biz.settings.lockedUntilIso);

    const invId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const countRes = db
      .prepare('SELECT COUNT(*) as c FROM invoices WHERE business_id = ?')
      .get(actor.businessId) as { c: number };
    const prefix = sourceDoc.type === 'purchase' ? 'P' : sourceDoc.type === 'sale_return' ? 'SR' : 'F';
    const number = `${prefix}-${1001 + countRes.c}`;

    const computed = computeInvoiceTotals(
      {
        type: sourceDoc.type,
        docKind: 'invoice',
        partyId: sourceDoc.partyId,
        issueDateIso: today,
        dueDateIso: sourceDoc.dueDateIso >= today ? sourceDoc.dueDateIso : today,
        lines: sourceDoc.lines,
        invoiceDiscountRial: sourceDoc.invoiceDiscountRial,
        taxRateBps: sourceDoc.taxRateBps,
        paidCashRial: sourceDoc.paidCashRial,
        paidBankRial: sourceDoc.paidBankRial,
        paidCheckRial: sourceDoc.paidCheckRial,
        warehouseId: sourceDoc.warehouseId,
      },
      invId
    );

    let newInv: InvoiceRecord = {
      id: invId,
      businessId: actor.businessId,
      number,
      type: sourceDoc.type,
      docKind: 'invoice',
      convertedFromId: sourceDoc.id,
      warehouseId: sourceDoc.warehouseId ?? getDefaultWarehouseId(db, actor.businessId),
      status: 'confirmed',
      partyId: sourceDoc.partyId,
      partyName: sourceDoc.partyName,
      issueDateIso: today,
      dueDateIso: sourceDoc.dueDateIso >= today ? sourceDoc.dueDateIso : today,
      notes: `تبدیل‌شده از ${sourceDoc.number}`,
      createdBy: actor.userId,
      createdAt: nowIso,
      confirmedAt: nowIso,
      updatedAt: nowIso,
      version: 1,
      ...computed,
    };

    newInv = applyConfirmedInventoryEffects(db, actor, biz, newInv, nowIso);
    const journal = generateJournalForInvoice(newInv, nowIso, { trackInventoryInLedger: true });
    insertJournalEntryRow(db, journal);

    db.prepare(
      `INSERT INTO invoices (
        id, business_id, number, type, status, party_id, party_name,
        issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at, doc_kind, version, updated_at
      ) VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, 'invoice', 1, ?)`
    ).run(
      newInv.id,
      newInv.businessId,
      newInv.number,
      newInv.type,
      newInv.partyId,
      newInv.partyName,
      newInv.issueDateIso,
      newInv.dueDateIso,
      JSON.stringify(newInv),
      newInv.createdBy,
      newInv.createdAt,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تبدیل پیش‌فاکتور/سفارش به فاکتور قطعی',
      targetType: 'invoice',
      targetId: newInv.id,
      summary: `تبدیل ${sourceDoc.number} به فاکتور ${newInv.number} (${formatToman(newInv.grandTotalRial)})`,
      beforeJson: JSON.stringify({ sourceId: sourceDoc.id, sourceNumber: sourceDoc.number }),
      afterJson: JSON.stringify({ id: newInv.id, number: newInv.number, cogsTotalRial: newInv.cogsTotalRial ?? 0 }),
    });

    return { invoice: newInv, moduleEnabled: biz.settings.enabledModules ?? [] };
  });
}

export function reverseConfirmedInvoiceTx(
  db: DatabaseSync,
  params: { actor: LifecycleActor; invoiceId: string; reason?: string }
): { invoice: InvoiceRecord } {
  return runInTransaction(db, () => {
    const { actor, invoiceId, reason } = params;
    const biz = getBusinessRecord(db, actor.businessId);
    const row = db
      .prepare('SELECT data_json, version FROM invoices WHERE id = ? AND business_id = ?')
      .get(invoiceId, actor.businessId) as { data_json: string; version?: number } | undefined;

    if (!row) {
      throw new HttpServiceError(404, 'فاکتور یافت نشد.');
    }
    const inv = JSON.parse(row.data_json) as InvoiceRecord;
    if (inv.status !== 'confirmed') {
      throw new HttpServiceError(400, 'این فاکتور قابل برگردان نیست.');
    }

    assertPeriodNotLocked(inv.issueDateIso, biz.settings.lockedUntilIso);
    const origRow = db
      .prepare('SELECT * FROM journal_entries WHERE reference_id = ? AND business_id = ? AND is_reversal = 0 LIMIT 1')
      .get(inv.id, actor.businessId) as
      | {
          id: string;
          business_id: string;
          date_iso: string;
          reference_type: 'invoice';
          reference_id: string;
          description: string;
          lines_json: string;
          created_by: string;
          created_at: string;
        }
      | undefined;

    const nowIso = new Date().toISOString();
    let reversalId: string | undefined;
    if (origRow) {
      const rev = createReversalJournal(
        {
          id: origRow.id,
          businessId: origRow.business_id,
          dateIso: origRow.date_iso,
          referenceType: origRow.reference_type,
          referenceId: origRow.reference_id,
          description: origRow.description,
          lines: JSON.parse(origRow.lines_json),
          createdBy: origRow.created_by,
          createdAt: origRow.created_at,
        },
        String(reason || 'برگردان کاربر'),
        actor.userId,
        todayIsoDate(),
        nowIso
      );
      reversalId = rev.id;
      insertJournalEntryRow(db, rev);
    }

    const defaultWh = getDefaultWarehouseId(db, actor.businessId);
    const targetWhId = inv.warehouseId ?? defaultWh;

    // Restore FEFO batch quantities
    if (Array.isArray(inv.batchAllocations)) {
      for (const alloc of inv.batchAllocations) {
        db.prepare('UPDATE product_batches SET qty_on_hand = qty_on_hand + ? WHERE id = ? AND business_id = ?').run(
          alloc.qty,
          alloc.batchId,
          actor.businessId
        );
      }
    }

    // Reverse stock_valuation_layers, products.stock_qty + cost_price_rial, and log inventory_movements
    const layers = loadValuationLayers(db, actor.businessId);
    const productsMap = loadProductsMap(db, actor.businessId);
    const insertMovement = db.prepare(
      `INSERT INTO inventory_movements (
        id, business_id, product_id, warehouse_id, batch_id, movement_type,
        qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'invoice_reversal', ?, ?, ?, ?)`
    );

    if (inv.type === 'sale') {
      inv.lines.forEach((line, lineIndex) => {
        if (!line.productId) return;
        const prod = productsMap.get(line.productId);
        if (!prod) return;
        const lineCosts = (inv.costAllocations ?? []).filter((c) => c.lineIndex === lineIndex && c.productId === prod.id);
        const restoredValue = lineCosts.reduce((s, c) => s + c.totalCostRial, 0);

        if (inv.valuationMethod === 'fifo' && lineCosts.some((c) => c.layerId)) {
          for (const c of lineCosts) {
            if (c.layerId) {
              const existingLayer = db
                .prepare('SELECT id FROM stock_valuation_layers WHERE id = ? AND business_id = ?')
                .get(c.layerId, actor.businessId);
              if (existingLayer) {
                db.prepare(
                  'UPDATE stock_valuation_layers SET remaining_qty = remaining_qty + ? WHERE id = ? AND business_id = ?'
                ).run(c.qty, c.layerId, actor.businessId);
                const mem = layers.find((l) => l.id === c.layerId);
                if (mem) mem.remainingQty += c.qty;
                else {
                  layers.push({
                    id: c.layerId,
                    businessId: actor.businessId,
                    productId: prod.id,
                    warehouseId: targetWhId,
                    sourceType: 'adjustment',
                    sourceId: inv.id,
                    unitCostRial: c.unitCostRial,
                    initialQty: c.qty,
                    remainingQty: c.qty,
                    acquiredDateIso: inv.issueDateIso,
                    createdAt: nowIso,
                  });
                }
              } else {
                insertExactIntegerLayers(db, layers, {
                  idPrefix: `svl_rev_${inv.id}_${lineIndex}_${Math.random().toString(36).slice(2, 5)}`,
                  businessId: actor.businessId,
                  productId: prod.id,
                  warehouseId: targetWhId,
                  sourceType: 'adjustment',
                  sourceId: inv.id,
                  qty: c.qty,
                  totalValueRial: c.totalCostRial,
                  acquiredDateIso: inv.issueDateIso,
                  nowIso,
                });
              }
            }
          }
        } else if (restoredValue > 0 || line.qty > 0) {
          insertExactIntegerLayers(db, layers, {
            idPrefix: `svl_rev_${inv.id}_${lineIndex}_${Math.random().toString(36).slice(2, 5)}`,
            businessId: actor.businessId,
            productId: prod.id,
            warehouseId: targetWhId,
            sourceType: 'adjustment',
            sourceId: inv.id,
            qty: line.qty,
            totalValueRial: restoredValue > 0 ? restoredValue : line.qty * prod.cost_price_rial,
            acquiredDateIso: inv.issueDateIso,
            nowIso,
          });
        }

        const totalsAfter = getProductLayerTotals(layers, prod.id);
        const nextStock = prod.stock_qty + line.qty;
        const nextCost = totalsAfter.totalQty > 0 ? totalsAfter.avgUnitCostRial : prod.cost_price_rial;
        prod.stock_qty = nextStock;
        prod.cost_price_rial = nextCost;
        db.prepare('UPDATE products SET stock_qty = ?, cost_price_rial = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          nextStock,
          nextCost,
          nowIso,
          prod.id,
          actor.businessId
        );

        const lineBatches = (inv.batchAllocations ?? []).filter((b) => b.lineIndex === lineIndex && b.productId === prod.id);
        const unitCostForMov = line.qty > 0 ? roundHalfUp(restoredValue || line.qty * prod.cost_price_rial, line.qty) : prod.cost_price_rial;
        if (lineBatches.length > 0) {
          for (const b of lineBatches) {
            insertMovement.run(
              `mov_rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              actor.businessId,
              prod.id,
              targetWhId,
              b.batchId,
              'return',
              b.qty,
              unitCostForMov,
              inv.id,
              `برگردان ${inv.number} (لات ${b.lotNumber})`,
              actor.userId,
              nowIso
            );
          }
        } else {
          insertMovement.run(
            `mov_rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            actor.businessId,
            prod.id,
            targetWhId,
            null,
            'return',
            line.qty,
            unitCostForMov,
            inv.id,
            `برگردان ${inv.number}`,
            actor.userId,
            nowIso
          );
        }
      });
    } else if (inv.type === 'purchase' || inv.type === 'sale_return') {
      // Remove/decrement layers added by this purchase or sale_return
      const createdLayers = db
        .prepare('SELECT id, product_id, remaining_qty FROM stock_valuation_layers WHERE business_id = ? AND source_id = ?')
        .all(actor.businessId, inv.id) as Array<{ id: string; product_id: string; remaining_qty: number }>;
      for (const cl of createdLayers) {
        db.prepare('UPDATE stock_valuation_layers SET remaining_qty = 0 WHERE id = ? AND business_id = ?').run(
          cl.id,
          actor.businessId
        );
        const mem = layers.find((l) => l.id === cl.id);
        if (mem) mem.remainingQty = 0;
      }

      for (const line of inv.lines) {
        if (!line.productId) continue;
        const prod = productsMap.get(line.productId);
        if (!prod) continue;
        const nextStock = Math.max(0, prod.stock_qty - line.qty);
        const totalsAfter = getProductLayerTotals(layers, prod.id);
        const nextCost = totalsAfter.totalQty > 0 ? totalsAfter.avgUnitCostRial : prod.cost_price_rial;
        prod.stock_qty = nextStock;
        prod.cost_price_rial = nextCost;
        db.prepare('UPDATE products SET stock_qty = ?, cost_price_rial = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          nextStock,
          nextCost,
          nowIso,
          prod.id,
          actor.businessId
        );
        insertMovement.run(
          `mov_rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          actor.businessId,
          prod.id,
          targetWhId,
          null,
          'adjustment',
          -line.qty,
          nextCost,
          inv.id,
          `برگردان ${inv.number}`,
          actor.userId,
          nowIso
        );
      }
    } else {
      // purchase_return reversal adds stock back
      for (const line of inv.lines) {
        if (!line.productId) continue;
        const prod = productsMap.get(line.productId);
        if (!prod) continue;
        const nextStock = prod.stock_qty + line.qty;
        prod.stock_qty = nextStock;
        db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          nextStock,
          nowIso,
          prod.id,
          actor.businessId
        );
        insertMovement.run(
          `mov_rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          actor.businessId,
          prod.id,
          targetWhId,
          null,
          'adjustment',
          line.qty,
          prod.cost_price_rial,
          inv.id,
          `برگردان ${inv.number}`,
          actor.userId,
          nowIso
        );
      }
    }

    const beforeSnap = { id: inv.id, number: inv.number, status: inv.status, version: row.version ?? inv.version ?? 1 };
    const nextVersion = (row.version ?? inv.version ?? 1) + 1;
    const reversedInv: InvoiceRecord = {
      ...inv,
      status: 'reversed',
      reversedByEntryId: reversalId,
      version: nextVersion,
      updatedAt: nowIso,
    };

    db.prepare(
      `UPDATE invoices
       SET status = 'reversed', data_json = ?, reversed_by_entry_id = ?, version = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).run(JSON.stringify(reversedInv), reversalId ?? null, nextVersion, nowIso, inv.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'برگردان سند فاکتور',
      targetType: 'invoice',
      targetId: inv.id,
      summary: `برگردان ${inv.number} با ثبت سند معکوس در دفتر روزنامه`,
      beforeJson: JSON.stringify(beforeSnap),
      afterJson: JSON.stringify({
        id: reversedInv.id,
        number: reversedInv.number,
        status: reversedInv.status,
        reversedByEntryId: reversalId,
        version: nextVersion,
      }),
    });

    return { invoice: reversedInv };
  });
}

export function resolveReviewItemTx(
  db: DatabaseSync,
  params: {
    actor: LifecycleActor;
    reviewId: string;
    decision?: string;
    editedLines?: InvoiceLineInput[];
    editedPartyId?: string;
    editedIssueDateIso?: string;
    verifiedFieldKeys?: string[];
  }
): { ok: true; status?: 'rejected'; invoice?: InvoiceRecord } {
  return runInTransaction(db, () => {
    const { actor, reviewId, decision, editedLines, editedPartyId, editedIssueDateIso, verifiedFieldKeys } = params;
    const biz = getBusinessRecord(db, actor.businessId);
    const row = db
      .prepare('SELECT data_json, status, verified_fields_json FROM review_queue WHERE id = ? AND business_id = ?')
      .get(reviewId, actor.businessId) as
      | { data_json: string; status: string; verified_fields_json?: string | null }
      | undefined;

    if (!row) {
      throw new HttpServiceError(404, 'آیتم صف بررسی یافت نشد.');
    }

    const item = JSON.parse(row.data_json) as OcrReviewItem;
    if (decision === 'reject') {
      db.prepare("UPDATE review_queue SET status = 'rejected' WHERE id = ? AND business_id = ?").run(
        item.id,
        actor.businessId
      );
      insertAuditLogRow(db, {
        businessId: actor.businessId,
        userId: actor.userId,
        userName: actor.name,
        userRole: actor.role,
        action: 'رد مورد صف بررسی',
        targetType: 'review_queue',
        targetId: item.id,
        summary: `رد «${item.title}»`,
        beforeJson: JSON.stringify({ status: row.status }),
        afterJson: JSON.stringify({ status: 'rejected' }),
      });
      return { ok: true, status: 'rejected' };
    }

    let persistedVerified: string[] = Array.isArray(item.verifiedFields) ? [...item.verifiedFields] : [];
    if (row.verified_fields_json) {
      try {
        const parsedVf = JSON.parse(row.verified_fields_json);
        if (Array.isArray(parsedVf)) {
          persistedVerified = [...persistedVerified, ...parsedVf.map(String)];
        }
      } catch {
        // ignore
      }
    }
    if (Array.isArray(verifiedFieldKeys)) {
      persistedVerified.push(...verifiedFieldKeys.map(String));
    }
    if (editedPartyId) persistedVerified.push('partyName');
    if (editedIssueDateIso) persistedVerified.push('issueDateIso');
    if (Array.isArray(editedLines) && editedLines.length > 0) {
      persistedVerified.push('lines', 'totalAmountRial');
    }

    const ocrDraft = buildOcrDocumentDraft(item, persistedVerified);
    if (ocrDraft.requiresManualLock) {
      throw new HttpServiceError(
        400,
        'فیلدهای با اطمینان زیر ۸۵٪ باید پیش از تأیید نهایی بررسی یا ویرایش شوند.'
      );
    }

    const finalPartyId = String(editedPartyId || item.partyId || '');
    const party = db
      .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
      .get(finalPartyId, actor.businessId) as { id: string; name: string } | undefined;
    if (!party) {
      throw new HttpServiceError(400, 'لطفاً طرف‌حساب معتبر را قبل از تأیید انتخاب کنید.');
    }

    const finalIssueDate = String(editedIssueDateIso || item.issueDateIso || todayIsoDate());
    const finalLines = Array.isArray(editedLines) && editedLines.length > 0 ? editedLines : item.lines;
    assertPeriodNotLocked(finalIssueDate, biz.settings.lockedUntilIso);

    const invId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const computed = computeInvoiceTotals(
      {
        type: item.invoiceType,
        partyId: party.id,
        issueDateIso: finalIssueDate,
        dueDateIso: item.dueDateIso || finalIssueDate,
        lines: finalLines,
      },
      invId
    );
    const nowIso = new Date().toISOString();
    const countRes = db
      .prepare('SELECT COUNT(*) as c FROM invoices WHERE business_id = ?')
      .get(actor.businessId) as { c: number };
    const prefix = item.invoiceType === 'purchase' ? 'P' : 'F';

    let inv: InvoiceRecord = {
      id: invId,
      businessId: actor.businessId,
      number: `${prefix}-${1001 + countRes.c}`,
      type: item.invoiceType,
      docKind: 'invoice',
      warehouseId: getDefaultWarehouseId(db, actor.businessId),
      status: 'confirmed',
      partyId: party.id,
      partyName: party.name,
      issueDateIso: finalIssueDate,
      dueDateIso: item.dueDateIso || finalIssueDate,
      notes: `ثبت‌شده از صف بررسی تصویر (${item.title})`,
      createdBy: actor.userId,
      createdAt: nowIso,
      confirmedAt: nowIso,
      updatedAt: nowIso,
      version: 1,
      ...computed,
    };

    inv = applyConfirmedInventoryEffects(db, actor, biz, inv, nowIso);
    const journal = generateJournalForInvoice(inv, nowIso, { trackInventoryInLedger: true });
    insertJournalEntryRow(db, journal);

    db.prepare(
      `INSERT INTO invoices (
        id, business_id, number, type, status, party_id, party_name,
        issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at, doc_kind, version, updated_at
      ) VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, 'invoice', 1, ?)`
    ).run(
      inv.id,
      inv.businessId,
      inv.number,
      inv.type,
      inv.partyId,
      inv.partyName,
      inv.issueDateIso,
      inv.dueDateIso,
      JSON.stringify(inv),
      inv.createdBy,
      inv.createdAt,
      nowIso,
      nowIso
    );

    db.prepare("UPDATE review_queue SET status = 'approved' WHERE id = ? AND business_id = ?").run(
      item.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تأیید و ثبت فاکتور از عکس',
      targetType: 'invoice',
      targetId: inv.id,
      summary: `تأیید «${item.title}» و صدور سند ${inv.number} به مبلغ ${formatToman(inv.grandTotalRial)}`,
      beforeJson: JSON.stringify({ reviewId: item.id, status: row.status }),
      afterJson: JSON.stringify({ invoiceId: inv.id, number: inv.number, cogsTotalRial: inv.cogsTotalRial ?? 0 }),
    });

    return { ok: true, invoice: inv };
  });
}
