import { diffDaysIso } from './jalali.ts';
import type {
  InventoryMovement,
  InvoiceRecord,
  Product,
  ProductBatch,
  ProductSupplierLink,
} from './types.ts';

export interface ProductCatalogMetrics {
  productId: string;
  grossMarginRial: number;
  grossMarginPct: number;
  wholesaleMarginPct: number | null;
  institutionalMarginPct: number | null;
  totalSoldQty: number;
  totalSoldRevenueRial: number;
  totalPurchasedQty: number;
  totalPurchasedCostRial: number;
  lastSaleDateIso: string | null;
  lastPurchaseDateIso: string | null;
  lastPurchaseUnitCostRial: number | null;
  totalUnitsInCarton: number | null;
  activeBatchQty: number;
  quarantinedOrRecalledQty: number;
}

export function computeProductCatalogMetrics(
  product: Product,
  invoices: InvoiceRecord[],
  batches: ProductBatch[],
  _movements: InventoryMovement[] = []
): ProductCatalogMetrics {
  const grossMarginRial = product.unitPriceRial - product.costPriceRial;
  const grossMarginPct =
    product.unitPriceRial > 0 ? Math.round((grossMarginRial / product.unitPriceRial) * 1000) / 10 : 0;

  const wholesaleMarginPct =
    product.wholesalePriceRial && product.wholesalePriceRial > 0
      ? Math.round(((product.wholesalePriceRial - product.costPriceRial) / product.wholesalePriceRial) * 1000) / 10
      : null;
  const institutionalMarginPct =
    product.institutionalPriceRial && product.institutionalPriceRial > 0
      ? Math.round(((product.institutionalPriceRial - product.costPriceRial) / product.institutionalPriceRial) * 1000) / 10
      : null;

  let totalSoldQty = 0;
  let totalSoldRevenueRial = 0;
  let totalPurchasedQty = 0;
  let totalPurchasedCostRial = 0;
  let lastSaleDateIso: string | null = null;
  let lastPurchaseDateIso: string | null = null;
  let lastPurchaseUnitCostRial: number | null = null;

  const sortedInvoices = [...invoices]
    .filter((i) => i.status === 'confirmed')
    .sort((a, b) => a.issueDateIso.localeCompare(b.issueDateIso));

  for (const inv of sortedInvoices) {
    for (const line of inv.lines) {
      if (line.productId !== product.id) continue;
      if (inv.type === 'sale') {
        totalSoldQty += line.qty;
        totalSoldRevenueRial += line.netRial;
        lastSaleDateIso = inv.issueDateIso;
      } else if (inv.type === 'sale_return') {
        totalSoldQty -= line.qty;
        totalSoldRevenueRial -= line.netRial;
      } else if (inv.type === 'purchase') {
        totalPurchasedQty += line.qty;
        totalPurchasedCostRial += line.netRial;
        lastPurchaseDateIso = inv.issueDateIso;
        lastPurchaseUnitCostRial = line.unitPriceRial;
      } else if (inv.type === 'purchase_return') {
        totalPurchasedQty -= line.qty;
        totalPurchasedCostRial -= line.netRial;
      }
    }
  }

  const productBatches = batches.filter((b) => b.productId === product.id);
  const activeBatchQty = productBatches
    .filter((b) => b.recallStatus === 'active')
    .reduce((s, b) => s + b.qtyOnHand, 0);
  const quarantinedOrRecalledQty = productBatches
    .filter((b) => b.recallStatus !== 'active')
    .reduce((s, b) => s + b.qtyOnHand, 0);

  const totalUnitsInCarton =
    product.unitsPerBox && product.boxesPerCarton
      ? product.unitsPerBox * product.boxesPerCarton
      : product.unitsPerBox ?? null;

  return {
    productId: product.id,
    grossMarginRial,
    grossMarginPct,
    wholesaleMarginPct,
    institutionalMarginPct,
    totalSoldQty: Math.max(0, totalSoldQty),
    totalSoldRevenueRial: Math.max(0, totalSoldRevenueRial),
    totalPurchasedQty: Math.max(0, totalPurchasedQty),
    totalPurchasedCostRial: Math.max(0, totalPurchasedCostRial),
    lastSaleDateIso,
    lastPurchaseDateIso,
    lastPurchaseUnitCostRial,
    totalUnitsInCarton,
    activeBatchQty,
    quarantinedOrRecalledQty,
  };
}

export interface CustomerDossierMetrics {
  partyId: string;
  orderCount: number;
  totalNetSalesRial: number;
  averageOrderValueRial: number;
  averageIntervalDays: number | null;
  lastPurchaseDateIso: string | null;
  openOrdersCount: number;
  returnsCount: number;
  topProducts: Array<{
    productId?: string;
    description: string;
    totalQty: number;
    unit: string;
    totalSpentRial: number;
  }>;
}

export function computeCustomerDossierMetrics(
  partyId: string,
  invoices: InvoiceRecord[]
): CustomerDossierMetrics {
  const partyInvoices = invoices.filter((i) => i.partyId === partyId);
  const confirmedSales = partyInvoices
    .filter((i) => i.status === 'confirmed' && i.type === 'sale')
    .sort((a, b) => a.issueDateIso.localeCompare(b.issueDateIso));

  const returns = partyInvoices.filter((i) => i.status === 'confirmed' && i.type === 'sale_return');
  const openOrders = partyInvoices.filter(
    (i) => i.status === 'draft' && (i.type === 'sale' || i.docKind === 'order' || i.docKind === 'proforma')
  );

  const totalSalesRial = confirmedSales.reduce((s, i) => s + i.grandTotalRial, 0);
  const totalReturnsRial = returns.reduce((s, i) => s + i.grandTotalRial, 0);
  const totalNetSalesRial = Math.max(0, totalSalesRial - totalReturnsRial);
  const orderCount = confirmedSales.length;
  const averageOrderValueRial = orderCount > 0 ? Math.round(totalSalesRial / orderCount) : 0;

  let averageIntervalDays: number | null = null;
  if (confirmedSales.length >= 2) {
    let totalGap = 0;
    for (let idx = 1; idx < confirmedSales.length; idx++) {
      totalGap += Math.max(1, diffDaysIso(confirmedSales[idx - 1].issueDateIso, confirmedSales[idx].issueDateIso));
    }
    averageIntervalDays = Math.round(totalGap / (confirmedSales.length - 1));
  }

  const productAgg = new Map<
    string,
    { productId?: string; description: string; totalQty: number; unit: string; totalSpentRial: number }
  >();
  for (const inv of confirmedSales) {
    for (const line of inv.lines) {
      const key = line.productId || line.description;
      const cur = productAgg.get(key) ?? {
        productId: line.productId,
        description: line.description,
        totalQty: 0,
        unit: line.unit,
        totalSpentRial: 0,
      };
      cur.totalQty += line.qty;
      cur.totalSpentRial += line.netRial;
      productAgg.set(key, cur);
    }
  }

  const topProducts = Array.from(productAgg.values())
    .sort((a, b) => b.totalSpentRial - a.totalSpentRial)
    .slice(0, 6);

  return {
    partyId,
    orderCount,
    totalNetSalesRial,
    averageOrderValueRial,
    averageIntervalDays,
    lastPurchaseDateIso: confirmedSales.length > 0 ? confirmedSales[confirmedSales.length - 1].issueDateIso : null,
    openOrdersCount: openOrders.length,
    returnsCount: returns.length,
    topProducts,
  };
}

export interface SupplierDossierMetrics {
  partyId: string;
  purchaseCount: number;
  totalNetPurchasesRial: number;
  returnsCount: number;
  lastPurchaseDateIso: string | null;
  linkedProductsCount: number;
  averageLeadTimeDays: number | null;
  fulfillmentScorePct: number;
  recentPurchasedItems: Array<{
    productId?: string;
    description: string;
    lastQty: number;
    unit: string;
    lastUnitCostRial: number;
    dateIso: string;
  }>;
}

export function computeSupplierDossierMetrics(
  partyId: string,
  invoices: InvoiceRecord[],
  productSuppliers: ProductSupplierLink[]
): SupplierDossierMetrics {
  const partyInvoices = invoices.filter((i) => i.partyId === partyId);
  const confirmedPurchases = partyInvoices
    .filter((i) => i.status === 'confirmed' && i.type === 'purchase')
    .sort((a, b) => a.issueDateIso.localeCompare(b.issueDateIso));
  const returns = partyInvoices.filter((i) => i.status === 'confirmed' && i.type === 'purchase_return');

  const totalPurchasesRial = confirmedPurchases.reduce((s, i) => s + i.grandTotalRial, 0);
  const totalReturnsRial = returns.reduce((s, i) => s + i.grandTotalRial, 0);
  const links = productSuppliers.filter((ps) => ps.supplierId === partyId);

  const averageLeadTimeDays =
    links.length > 0
      ? Math.round((links.reduce((s, l) => s + l.leadTimeDays, 0) / links.length) * 10) / 10
      : null;

  const totalEvents = confirmedPurchases.length + returns.length;
  const fulfillmentScorePct =
    totalEvents > 0 ? Math.max(0, Math.round((confirmedPurchases.length / totalEvents) * 100)) : 100;

  const recentPurchasedItems: SupplierDossierMetrics['recentPurchasedItems'] = [];
  for (const inv of [...confirmedPurchases].reverse()) {
    for (const line of inv.lines) {
      recentPurchasedItems.push({
        productId: line.productId,
        description: line.description,
        lastQty: line.qty,
        unit: line.unit,
        lastUnitCostRial: line.unitPriceRial,
        dateIso: inv.issueDateIso,
      });
    }
  }

  return {
    partyId,
    purchaseCount: confirmedPurchases.length,
    totalNetPurchasesRial: Math.max(0, totalPurchasesRial - totalReturnsRial),
    returnsCount: returns.length,
    lastPurchaseDateIso:
      confirmedPurchases.length > 0 ? confirmedPurchases[confirmedPurchases.length - 1].issueDateIso : null,
    linkedProductsCount: links.length,
    averageLeadTimeDays,
    fulfillmentScorePct,
    recentPurchasedItems: recentPurchasedItems.slice(0, 12),
  };
}
