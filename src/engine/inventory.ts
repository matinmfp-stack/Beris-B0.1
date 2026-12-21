import { diffDaysIso } from './jalali.ts';
import { applyBasisPoints, formatToman, roundHalfUp } from './money.ts';
import { toPersianDigits } from './persian.ts';
import type {
  AbcInventoryItem,
  BatchAllocationRecord,
  InventoryMovement,
  InventoryValuationMethod,
  InvoiceRecord,
  Product,
  ProductBatch,
  StockValuationLayer,
  Warehouse,
} from './types.ts';

export interface FefoAllocationResult {
  allocations: Array<{
    batchId: string;
    lotNumber: string;
    expiryDateIso: string;
    qty: number;
    costPriceRial: number;
  }>;
  totalAllocatedQty: number;
}

/**
 * Deterministic FEFO (First Expired, First Out) batch allocation.
 * Excludes recalled or quarantined batches and optionally filters by warehouseId.
 * Never picks already-expired batches unless allowExpired is explicitly true.
 */
export function allocateFefoBatches(
  batches: ProductBatch[],
  productId: string,
  requiredQty: number,
  options: {
    warehouseId?: string;
    asOfIso: string;
    preferredBatchId?: string;
    allowExpired?: boolean;
  }
): FefoAllocationResult {
  if (!Number.isSafeInteger(requiredQty) || requiredQty <= 0) {
    throw new Error('تعداد تخصیص باید عدد صحیح مثبت باشد.');
  }

  const eligible = batches
    .filter((b) => {
      if (b.productId !== productId) return false;
      if (options.warehouseId && b.warehouseId !== options.warehouseId) return false;
      if (b.recallStatus !== 'active') return false;
      if (b.qtyOnHand <= 0) return false;
      if (!options.allowExpired && b.expiryDateIso < options.asOfIso) return false;
      return true;
    })
    .sort((a, b) => {
      if (options.preferredBatchId) {
        if (a.id === options.preferredBatchId) return -1;
        if (b.id === options.preferredBatchId) return 1;
      }
      if (a.expiryDateIso !== b.expiryDateIso) {
        return a.expiryDateIso.localeCompare(b.expiryDateIso);
      }
      return a.createdAt.localeCompare(b.createdAt);
    });

  const totalAvailable = eligible.reduce((sum, b) => sum + b.qtyOnHand, 0);
  if (totalAvailable < requiredQty) {
    throw new Error(
      `موجودی قابل فروش در بچ‌های فعال کافی نیست (درخواستی: ${toPersianDigits(requiredQty)}، قابل تخصیص FEFO: ${toPersianDigits(totalAvailable)}).`
    );
  }

  let remaining = requiredQty;
  const allocations: FefoAllocationResult['allocations'] = [];

  for (const batch of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.qtyOnHand);
    allocations.push({
      batchId: batch.id,
      lotNumber: batch.lotNumber,
      expiryDateIso: batch.expiryDateIso,
      qty: take,
      costPriceRial: batch.costPriceRial,
    });
    remaining -= take;
  }

  return {
    allocations,
    totalAllocatedQty: requiredQty,
  };
}

export interface ExpiringBatchAlert {
  batch: ProductBatch;
  productName: string;
  warehouseName: string;
  daysUntilExpiry: number;
  status: 'expired' | 'critical_30d' | 'warning_90d';
}

export function findExpiringBatches(
  batches: ProductBatch[],
  products: Product[],
  warehouses: Warehouse[],
  asOfIso: string,
  withinDays = 90
): ExpiringBatchAlert[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const whMap = new Map(warehouses.map((w) => [w.id, w]));

  const results: ExpiringBatchAlert[] = [];
  for (const b of batches) {
    if (b.qtyOnHand <= 0 || b.recallStatus === 'recalled') continue;
    const days = diffDaysIso(asOfIso, b.expiryDateIso);
    if (days <= withinDays) {
      results.push({
        batch: b,
        productName: productMap.get(b.productId)?.name ?? b.productId,
        warehouseName: whMap.get(b.warehouseId)?.name ?? b.warehouseId,
        daysUntilExpiry: days,
        status: days < 0 ? 'expired' : days <= 30 ? 'critical_30d' : 'warning_90d',
      });
    }
  }
  return results.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
}

export interface RecallTraceReport {
  batchId: string;
  lotNumber: string;
  productName: string;
  remainingQuarantinedQty: number;
  affectedInvoices: Array<{
    invoiceId: string;
    invoiceNumber: string;
    partyId: string;
    partyName: string;
    issueDateIso: string;
    qtyDelivered: number;
  }>;
  totalDeliveredQty: number;
}

export function traceBatchRecallImpact(
  batch: ProductBatch,
  products: Product[],
  invoices: InvoiceRecord[]
): RecallTraceReport {
  const product = products.find((p) => p.id === batch.productId);
  const affectedInvoices: RecallTraceReport['affectedInvoices'] = [];
  let totalDeliveredQty = 0;

  for (const inv of invoices) {
    if (inv.status !== 'confirmed' || inv.type !== 'sale') continue;
    const matchedAllocs: BatchAllocationRecord[] = (inv.batchAllocations ?? []).filter(
      (a) => a.batchId === batch.id || a.lotNumber === batch.lotNumber
    );
    if (matchedAllocs.length > 0) {
      const qtyDelivered = matchedAllocs.reduce((s, a) => s + a.qty, 0);
      totalDeliveredQty += qtyDelivered;
      affectedInvoices.push({
        invoiceId: inv.id,
        invoiceNumber: inv.number,
        partyId: inv.partyId,
        partyName: inv.partyName,
        issueDateIso: inv.issueDateIso,
        qtyDelivered,
      });
    }
  }

  return {
    batchId: batch.id,
    lotNumber: batch.lotNumber,
    productName: product?.name ?? batch.productId,
    remainingQuarantinedQty: batch.qtyOnHand,
    affectedInvoices,
    totalDeliveredQty,
  };
}

export function computeWarehouseStockMap(
  products: Product[],
  warehouses: Warehouse[],
  movements: InventoryMovement[]
): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = {};
  const defaultWhId = warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? 'wh_default';

  for (const p of products) {
    map[p.id] = {};
    for (const w of warehouses) {
      map[p.id][w.id] = 0;
    }
  }

  if (movements.length === 0) {
    for (const p of products) {
      map[p.id][defaultWhId] = p.stockQty;
    }
    return map;
  }

  for (const m of movements) {
    if (!map[m.productId]) map[m.productId] = {};
    map[m.productId][m.warehouseId] = (map[m.productId][m.warehouseId] ?? 0) + m.qtyDelta;
  }

  return map;
}

export interface ProductAnalyticsRow {
  productId: string;
  productName: string;
  stockQty: number;
  stockCostValueRial: number;
  unitsSold: number;
  salesRevenueRial: number;
  estimatedProfitRial: number;
  reorderSuggestedQty: number;
  isDeadStock: boolean;
}

export function computeInventoryAnalytics(
  products: Product[],
  invoices: InvoiceRecord[]
): {
  totalCostValuationRial: number;
  totalRetailValuationRial: number;
  rows: ProductAnalyticsRow[];
} {
  const soldQtyByProduct = new Map<string, number>();
  const revenueByProduct = new Map<string, number>();

  for (const inv of invoices) {
    if (inv.status !== 'confirmed' || inv.docKind === 'quote' || inv.docKind === 'proforma') continue;
    if (inv.type !== 'sale') continue;
    for (const line of inv.lines) {
      if (!line.productId) continue;
      soldQtyByProduct.set(line.productId, (soldQtyByProduct.get(line.productId) ?? 0) + line.qty);
      revenueByProduct.set(line.productId, (revenueByProduct.get(line.productId) ?? 0) + line.netRial);
    }
  }

  let totalCostValuationRial = 0;
  let totalRetailValuationRial = 0;

  const rows: ProductAnalyticsRow[] = products.map((p) => {
    const qty = Math.max(0, p.stockQty);
    const stockCostValueRial = qty * Math.max(0, p.costPriceRial);
    totalCostValuationRial += stockCostValueRial;
    totalRetailValuationRial += qty * Math.max(0, p.unitPriceRial);

    const unitsSold = soldQtyByProduct.get(p.id) ?? 0;
    const salesRevenueRial = revenueByProduct.get(p.id) ?? 0;
    const estimatedProfitRial = salesRevenueRial - unitsSold * Math.max(0, p.costPriceRial);
    const threshold = p.reorderPoint ?? p.minStockThreshold;
    const targetLevel = Math.max(threshold * 2, unitsSold);
    const reorderSuggestedQty = qty <= threshold ? Math.max(1, targetLevel - qty) : 0;

    return {
      productId: p.id,
      productName: p.name,
      stockQty: qty,
      stockCostValueRial,
      unitsSold,
      salesRevenueRial,
      estimatedProfitRial,
      reorderSuggestedQty,
      isDeadStock: qty > 0 && unitsSold === 0,
    };
  });

  return {
    totalCostValuationRial,
    totalRetailValuationRial,
    rows,
  };
}

export interface DigitalTwinSimulationInput {
  baseRevenueRial: number;
  baseCostOfGoodsRial: number;
  baseExpensesRial: number;
  baseLiquidRial: number;
  baseReceivables30dRial: number;
  basePayables30dRial: number;
  priceChangePct: number; // e.g. +10 or -10
  volumeChangePct: number; // e.g. -20 or +15
  collectionDelayDays: number; // 0 to 60
  extraInventoryPurchaseRial: number;
}

export interface DigitalTwinSimulationResult {
  projectedRevenueRial: number;
  projectedGrossProfitRial: number;
  projectedOperatingProfitRial: number;
  projectedCash30dRial: number;
  assumptions: string[];
  summaryTextFa: string;
  summaryTextEn: string;
}

export function computeWhatIfDigitalTwin(input: DigitalTwinSimulationInput): DigitalTwinSimulationResult {
  const priceBps = Math.max(-5000, Math.min(10000, Math.round(input.priceChangePct * 100)));
  const volBps = Math.max(-8000, Math.min(20000, Math.round(input.volumeChangePct * 100)));

  // Volume adjusts both revenue and variable cost of goods; price adjusts revenue only
  const volFactorBps = 10000 + volBps;
  const priceFactorBps = 10000 + priceBps;

  const volAdjustedRev = roundHalfUp(input.baseRevenueRial * volFactorBps, 10000);
  const projectedRevenueRial = roundHalfUp(volAdjustedRev * priceFactorBps, 10000);
  const projectedCogs = roundHalfUp(input.baseCostOfGoodsRial * volFactorBps, 10000);
  const projectedGrossProfitRial = projectedRevenueRial - projectedCogs;
  const projectedOperatingProfitRial = projectedGrossProfitRial - input.baseExpensesRial;

  // Collection delay shifts part of 30d receivables out of the 30-day window
  const delayRatioBps = Math.min(9000, Math.max(0, Math.round((input.collectionDelayDays / 30) * 10000)));
  const delayedReceivablesRial = applyBasisPoints(input.baseReceivables30dRial, delayRatioBps);
  const collected30dRial = input.baseReceivables30dRial - delayedReceivablesRial;

  const projectedCash30dRial =
    input.baseLiquidRial +
    collected30dRial -
    input.basePayables30dRial -
    Math.max(0, Math.round(input.extraInventoryPurchaseRial));

  const assumptions = [
    `تغییر قیمت فروش: ${input.priceChangePct >= 0 ? '+' : ''}${input.priceChangePct}%`,
    `تغییر حجم فروش: ${input.volumeChangePct >= 0 ? '+' : ''}${input.volumeChangePct}%`,
    `تاخیر میانگین وصول مطالبات: ${input.collectionDelayDays} روز (${Math.round(delayRatioBps / 100)}% تاخیر از پنجره ۳۰ روزه)`,
    `خرید موجودی مازاد: ${formatToman(Math.max(0, Math.round(input.extraInventoryPurchaseRial)))}`,
  ];

  return {
    projectedRevenueRial,
    projectedGrossProfitRial,
    projectedOperatingProfitRial,
    projectedCash30dRial,
    assumptions,
    summaryTextFa: `با این فرض‌ها، سود عملیاتی شبیه‌سازی‌شده به ${formatToman(projectedOperatingProfitRial)} و نقدینگی ۳۰ روزه به ${formatToman(projectedCash30dRial)} می‌رسد.`,
    summaryTextEn: `Under these assumptions, simulated operating profit is ${Math.round(projectedOperatingProfitRial / 10).toLocaleString()} Toman and 30-day liquidity is ${Math.round(projectedCash30dRial / 10).toLocaleString()} Toman.`,
  };
}

/**
 * Deterministic Pareto ABC Inventory Classification (A: top 80%, B: next 15%, C: bottom 5%).
 */
export function computeAbcInventoryAnalysis(
  products: Product[],
  invoices: InvoiceRecord[]
): AbcInventoryItem[] {
  const { rows } = computeInventoryAnalytics(products, invoices);
  const useRevenue = rows.some((r) => r.salesRevenueRial > 0);
  const sorted = [...rows].sort((a, b) =>
    useRevenue ? b.salesRevenueRial - a.salesRevenueRial : b.stockCostValueRial - a.stockCostValueRial
  );

  const totalMetric = sorted.reduce(
    (sum, r) => sum + (useRevenue ? r.salesRevenueRial : r.stockCostValueRial),
    0
  );
  if (totalMetric <= 0) {
    return sorted.map((r) => ({
      productId: r.productId,
      productName: r.productName,
      revenueRial: r.salesRevenueRial,
      stockValueRial: r.stockCostValueRial,
      revenueSharePct: 0,
      cumulativeSharePct: 0,
      abcClass: 'C',
    }));
  }

  let running = 0;
  return sorted.map((r) => {
    const val = useRevenue ? r.salesRevenueRial : r.stockCostValueRial;
    const prevCumPct = Math.min(100, Math.round((running / totalMetric) * 100));
    const sharePct = Math.round((val / totalMetric) * 100);
    running += val;
    const cumPct = Math.min(100, Math.round((running / totalMetric) * 100));
    const abcClass: 'A' | 'B' | 'C' =
      val <= 0 ? 'C' : prevCumPct < 80 ? 'A' : prevCumPct < 95 ? 'B' : 'C';
    return {
      productId: r.productId,
      productName: r.productName,
      revenueRial: r.salesRevenueRial,
      stockValueRial: r.stockCostValueRial,
      revenueSharePct: sharePct,
      cumulativeSharePct: cumPct,
      abcClass,
    };
  });
}

export interface CostLayerConsumption {
  layerId: string;
  qty: number;
  unitCostRial: number;
  totalCostRial: number;
}

export interface InventoryCostAllocationResult {
  method: InventoryValuationMethod;
  qtyRequested: number;
  cogsTotalRial: number;
  averageUnitCostRial: number;
  remainingTotalQty: number;
  remainingTotalValueRial: number;
  remainingAverageUnitCostRial: number;
  consumptions: CostLayerConsumption[];
}

/**
 * Deterministic integer COGS & valuation layer allocation supporting 'weighted_avg' and 'fifo'.
 * Guarantees exact value conservation (0-Rial rounding drift) upon full inventory depletion.
 */
export function computeInventoryCostAllocation(
  layers: StockValuationLayer[],
  productId: string,
  qty: number,
  options: {
    method: InventoryValuationMethod;
    warehouseId?: string;
    defaultWarehouseId?: string;
    fallbackUnitCostRial: number;
  }
): InventoryCostAllocationResult {
  if (!Number.isSafeInteger(qty) || qty <= 0) {
    throw new Error('تعداد تخصیص بهای تمام‌شده باید عدد صحیح مثبت باشد.');
  }
  const fallbackUnit = Math.max(0, Math.trunc(options.fallbackUnitCostRial || 0));

  const productLayers = layers.filter((l) => l.productId === productId && l.remainingQty > 0);
  const warehouseLayers = options.warehouseId
    ? productLayers.filter(
        (layer) =>
          layer.warehouseId === options.warehouseId ||
          (!layer.warehouseId && options.defaultWarehouseId === options.warehouseId)
      )
    : [];
  // Never borrow valuation layers from another warehouse. Legacy NULL layers
  // are assigned only to the configured default warehouse.
  const pool = options.warehouseId ? warehouseLayers : productLayers;

  const sortedPool = [...pool].sort((a, b) => {
    if (a.acquiredDateIso !== b.acquiredDateIso) {
      return a.acquiredDateIso.localeCompare(b.acquiredDateIso);
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt.localeCompare(b.createdAt);
    }
    return a.id.localeCompare(b.id);
  });

  const activeQty = sortedPool.reduce((s, l) => s + l.remainingQty, 0);
  const activeValue = sortedPool.reduce((s, l) => s + l.remainingQty * Math.max(0, l.unitCostRial), 0);

  if (options.method === 'fifo') {
    let remaining = qty;
    let cogsTotalRial = 0;
    const consumptions: CostLayerConsumption[] = [];

    for (const layer of sortedPool) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, layer.remainingQty);
      const unitCost = Math.max(0, layer.unitCostRial);
      const totalCostRial = take * unitCost;
      consumptions.push({
        layerId: layer.id,
        qty: take,
        unitCostRial: unitCost,
        totalCostRial,
      });
      cogsTotalRial += totalCostRial;
      remaining -= take;
    }

    if (remaining > 0) {
      cogsTotalRial += remaining * fallbackUnit;
    }

    const remainingTotalQty = Math.max(0, activeQty - qty);
    const remainingTotalValueRial = Math.max(0, activeValue - Math.min(activeValue, cogsTotalRial));
    const averageUnitCostRial = roundHalfUp(cogsTotalRial, qty);
    const remainingAverageUnitCostRial =
      remainingTotalQty > 0 ? roundHalfUp(remainingTotalValueRial, remainingTotalQty) : averageUnitCostRial;

    return {
      method: 'fifo',
      qtyRequested: qty,
      cogsTotalRial,
      averageUnitCostRial,
      remainingTotalQty,
      remainingTotalValueRial,
      remainingAverageUnitCostRial,
      consumptions,
    };
  }

  // weighted_avg
  if (activeQty <= 0) {
    const cogsTotalRial = qty * fallbackUnit;
    return {
      method: 'weighted_avg',
      qtyRequested: qty,
      cogsTotalRial,
      averageUnitCostRial: fallbackUnit,
      remainingTotalQty: 0,
      remainingTotalValueRial: 0,
      remainingAverageUnitCostRial: fallbackUnit,
      consumptions: [],
    };
  }

  const coveredQty = Math.min(qty, activeQty);
  const uncoveredQty = qty - coveredQty;
  const coveredCogs =
    coveredQty === activeQty ? activeValue : roundHalfUp(activeValue * coveredQty, activeQty);
  const cogsTotalRial = coveredCogs + uncoveredQty * fallbackUnit;
  const avgUnit = roundHalfUp(cogsTotalRial, qty);

  let remaining = coveredQty;
  const consumptions: CostLayerConsumption[] = [];
  for (const layer of sortedPool) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, layer.remainingQty);
    consumptions.push({
      layerId: layer.id,
      qty: take,
      unitCostRial: avgUnit,
      totalCostRial: take * avgUnit,
    });
    remaining -= take;
  }

  const remainingTotalQty = Math.max(0, activeQty - qty);
  const remainingTotalValueRial = Math.max(0, activeValue - coveredCogs);
  const remainingAverageUnitCostRial =
    remainingTotalQty > 0 ? roundHalfUp(remainingTotalValueRial, remainingTotalQty) : avgUnit;

  return {
    method: 'weighted_avg',
    qtyRequested: qty,
    cogsTotalRial,
    averageUnitCostRial: avgUnit,
    remainingTotalQty,
    remainingTotalValueRial,
    remainingAverageUnitCostRial,
    consumptions,
  };
}

/**
 * Distributes invoice-level net taxable base across purchase lines in exact integer Rials
 * so that SUM(layer.qty * layer.unitCostRial) === invoice.taxableBaseRial for inventory purchases.
 */
export function allocatePurchaseCostsToLines(
  lines: Array<{ productId?: string; qty: number; netRial: number }>,
  taxableBaseRial: number
): Array<{ lineIndex: number; allocatedTotalRial: number }> {
  const totalNet = lines.reduce((s, l) => s + Math.max(0, l.netRial), 0);
  if (lines.length === 0) return [];
  if (totalNet <= 0 || totalNet === taxableBaseRial) {
    return lines.map((l, idx) => ({ lineIndex: idx, allocatedTotalRial: Math.max(0, l.netRial) }));
  }

  const baseShares = lines.map((l, idx) => {
    const exactNumerator = Math.max(0, l.netRial) * taxableBaseRial;
    const floored = Math.floor(exactNumerator / totalNet);
    const remainder = exactNumerator % totalNet;
    return { lineIndex: idx, floored, remainder };
  });

  const sumFloored = baseShares.reduce((s, x) => s + x.floored, 0);
  let diff = taxableBaseRial - sumFloored;

  const sortedByRem = [...baseShares].sort((a, b) => b.remainder - a.remainder);
  const allocations = baseShares.map((x) => x.floored);
  for (let i = 0; i < sortedByRem.length && diff > 0; i++) {
    allocations[sortedByRem[i].lineIndex] += 1;
    diff--;
  }

  return allocations.map((allocatedTotalRial, lineIndex) => ({ lineIndex, allocatedTotalRial }));
}

export interface FourBucketStockRow {
  productId: string;
  productName: string;
  unit: string;
  onHandQty: number;
  reservedQty: number;
  quarantinedQty: number;
  inTransitQty: number;
  availableToSellQty: number;
  reorderPoint: number;
  needsRestock: boolean;
}

export interface FourBucketStockSummary {
  totalOnHandQty: number;
  totalReservedQty: number;
  totalQuarantinedQty: number;
  totalInTransitQty: number;
  totalAvailableToSellQty: number;
  constrainedCount: number;
  rows: FourBucketStockRow[];
}

/**
 * Deterministic 4-bucket inventory visibility derived strictly from live records:
 * - onHandQty: physical recorded stock (product.stockQty)
 * - reservedQty: quantities committed in open draft/quote/proforma/order sales documents
 * - quarantinedQty: quantities in recalled or quarantined batches
 * - inTransitQty: quantities in open draft purchase orders/invoices awaiting receipt
 * - availableToSellQty: max(0, onHandQty - reservedQty - quarantinedQty)
 */
export function computeFourBucketStock(
  products: Product[],
  invoices: InvoiceRecord[],
  batches: ProductBatch[]
): FourBucketStockSummary {
  const reservedByProduct = new Map<string, number>();
  const inTransitByProduct = new Map<string, number>();
  const quarantinedByProduct = new Map<string, number>();

  for (const inv of invoices) {
    if (inv.status === 'reversed') continue;
    const isOpenSaleCommit =
      inv.type === 'sale' &&
      (inv.status === 'draft' ||
        inv.docKind === 'quote' ||
        inv.docKind === 'proforma' ||
        inv.docKind === 'order');
    const isOpenPurchaseTransit =
      inv.type === 'purchase' && (inv.status === 'draft' || inv.docKind === 'order');

    if (!isOpenSaleCommit && !isOpenPurchaseTransit) continue;
    // Skip confirmed pure invoices for reserved/transit buckets
    if (inv.status === 'confirmed' && (!inv.docKind || inv.docKind === 'invoice')) continue;

    for (const line of inv.lines) {
      if (!line.productId || line.qty <= 0) continue;
      if (isOpenSaleCommit) {
        reservedByProduct.set(line.productId, (reservedByProduct.get(line.productId) ?? 0) + line.qty);
      } else if (isOpenPurchaseTransit) {
        inTransitByProduct.set(line.productId, (inTransitByProduct.get(line.productId) ?? 0) + line.qty);
      }
    }
  }

  for (const batch of batches) {
    if (batch.qtyOnHand <= 0) continue;
    if (batch.recallStatus === 'quarantined' || batch.recallStatus === 'recalled') {
      quarantinedByProduct.set(
        batch.productId,
        (quarantinedByProduct.get(batch.productId) ?? 0) + batch.qtyOnHand
      );
    }
  }

  let totalOnHandQty = 0;
  let totalReservedQty = 0;
  let totalQuarantinedQty = 0;
  let totalInTransitQty = 0;
  let totalAvailableToSellQty = 0;
  let constrainedCount = 0;

  const rows: FourBucketStockRow[] = products.map((p) => {
    const onHandQty = Math.max(0, p.stockQty);
    const reservedQty = reservedByProduct.get(p.id) ?? 0;
    const quarantinedQty = quarantinedByProduct.get(p.id) ?? 0;
    const inTransitQty = inTransitByProduct.get(p.id) ?? 0;
    const availableToSellQty = Math.max(0, onHandQty - reservedQty - quarantinedQty);
    const reorderPoint = p.reorderPoint ?? p.minStockThreshold;
    const needsRestock = availableToSellQty <= reorderPoint;

    totalOnHandQty += onHandQty;
    totalReservedQty += reservedQty;
    totalQuarantinedQty += quarantinedQty;
    totalInTransitQty += inTransitQty;
    totalAvailableToSellQty += availableToSellQty;
    if (needsRestock) constrainedCount++;

    return {
      productId: p.id,
      productName: p.name,
      unit: p.unit,
      onHandQty,
      reservedQty,
      quarantinedQty,
      inTransitQty,
      availableToSellQty,
      reorderPoint,
      needsRestock,
    };
  });

  return {
    totalOnHandQty,
    totalReservedQty,
    totalQuarantinedQty,
    totalInTransitQty,
    totalAvailableToSellQty,
    constrainedCount,
    rows,
  };
}


