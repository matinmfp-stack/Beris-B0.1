import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../../../server/migrations.ts';
import { enrichMedicalMasterData, ensureMedicalDemoBusiness } from '../../../server/seedMedical.ts';
import { validateOptionalImageDataUrl } from '../../../server/routes/masterData.ts';
import { computeInvoiceTotals } from '../accounting.ts';
import {
  computeCustomerDossierMetrics,
  computeProductCatalogMetrics,
  computeSupplierDossierMetrics,
} from '../catalog.ts';
import { tomanToRial } from '../money.ts';
import type { InvoiceRecord, Product, ProductBatch, ProductSupplierLink } from '../types.ts';

describe('Stage A deterministic catalog & dossier metrics', () => {
  it('computes product margins, multi-tier margins, carton conversion, and batch breakdown', () => {
    const product: Product = {
      id: 'prd_1',
      businessId: 'biz_1',
      sku: 'MED-100',
      name: 'دستکش نیتریل سایز M',
      unit: 'بسته',
      purchaseUnit: 'کارتن',
      saleUnit: 'بسته',
      unitsPerBox: 100,
      boxesPerCarton: 10,
      unitPriceRial: tomanToRial(400_000),
      wholesalePriceRial: tomanToRial(350_000),
      institutionalPriceRial: tomanToRial(320_000),
      costPriceRial: tomanToRial(240_000),
      stockQty: 50,
      minStockThreshold: 10,
      trackBatches: true,
    };

    const saleInv: InvoiceRecord = {
      id: 'inv_s1',
      businessId: 'biz_1',
      number: 'S-1',
      type: 'sale',
      status: 'confirmed',
      partyId: 'pty_c1',
      partyName: 'کلینیک مهر',
      issueDateIso: '2026-12-10',
      dueDateIso: '2026-12-25',
      createdBy: 'u1',
      createdAt: '',
      ...computeInvoiceTotals({
        type: 'sale',
        partyId: 'pty_c1',
        issueDateIso: '2026-12-10',
        dueDateIso: '2026-12-25',
        lines: [
          {
            productId: 'prd_1',
            description: product.name,
            qty: 12,
            unit: 'بسته',
            unitPriceRial: tomanToRial(400_000),
          },
        ],
      }),
    };

    const purchaseInv: InvoiceRecord = {
      id: 'inv_p1',
      businessId: 'biz_1',
      number: 'P-1',
      type: 'purchase',
      status: 'confirmed',
      partyId: 'pty_s1',
      partyName: 'پخش سینا',
      issueDateIso: '2026-12-08',
      dueDateIso: '2026-12-30',
      createdBy: 'u1',
      createdAt: '',
      ...computeInvoiceTotals({
        type: 'purchase',
        partyId: 'pty_s1',
        issueDateIso: '2026-12-08',
        dueDateIso: '2026-12-30',
        lines: [
          {
            productId: 'prd_1',
            description: product.name,
            qty: 20,
            unit: 'بسته',
            unitPriceRial: tomanToRial(245_000),
          },
        ],
      }),
    };

    const batches: ProductBatch[] = [
      {
        id: 'b1',
        businessId: 'biz_1',
        productId: 'prd_1',
        warehouseId: 'wh_1',
        lotNumber: 'L-1',
        mfgDateIso: '2026-01-01',
        expiryDateIso: '2028-01-01',
        qtyOnHand: 42,
        costPriceRial: tomanToRial(240_000),
        recallStatus: 'active',
        createdAt: '',
      },
      {
        id: 'b2',
        businessId: 'biz_1',
        productId: 'prd_1',
        warehouseId: 'wh_1',
        lotNumber: 'L-2',
        mfgDateIso: '2025-01-01',
        expiryDateIso: '2027-01-01',
        qtyOnHand: 8,
        costPriceRial: tomanToRial(240_000),
        recallStatus: 'quarantined',
        createdAt: '',
      },
    ];

    const metrics = computeProductCatalogMetrics(product, [saleInv, purchaseInv], batches);
    expect(metrics.grossMarginRial).toBe(tomanToRial(160_000));
    expect(metrics.grossMarginPct).toBe(40);
    expect(metrics.wholesaleMarginPct).toBe(31.4);
    expect(metrics.institutionalMarginPct).toBe(25);
    expect(metrics.totalUnitsInCarton).toBe(1000);
    expect(metrics.totalSoldQty).toBe(12);
    expect(metrics.totalPurchasedQty).toBe(20);
    expect(metrics.lastPurchaseUnitCostRial).toBe(tomanToRial(245_000));
    expect(metrics.activeBatchQty).toBe(42);
    expect(metrics.quarantinedOrRecalledQty).toBe(8);
  });

  it('computes customer AOV, purchase interval, and supplier fulfillment score cleanly', () => {
    const inv1: InvoiceRecord = {
      id: 'i1',
      businessId: 'b1',
      number: 'F-1',
      type: 'sale',
      status: 'confirmed',
      partyId: 'c1',
      partyName: 'داروخانه رازی',
      issueDateIso: '2026-12-01',
      dueDateIso: '2026-12-15',
      createdBy: 'u1',
      createdAt: '',
      ...computeInvoiceTotals({
        type: 'sale',
        partyId: 'c1',
        issueDateIso: '2026-12-01',
        dueDateIso: '2026-12-15',
        lines: [{ productId: 'p1', description: 'سرنگ ۵ سی‌سی', qty: 5, unit: 'بسته', unitPriceRial: tomanToRial(200_000) }],
      }),
    };
    const inv2: InvoiceRecord = {
      id: 'i2',
      businessId: 'b1',
      number: 'F-2',
      type: 'sale',
      status: 'confirmed',
      partyId: 'c1',
      partyName: 'داروخانه رازی',
      issueDateIso: '2026-12-11',
      dueDateIso: '2026-12-25',
      createdBy: 'u1',
      createdAt: '',
      ...computeInvoiceTotals({
        type: 'sale',
        partyId: 'c1',
        issueDateIso: '2026-12-11',
        dueDateIso: '2026-12-25',
        lines: [{ productId: 'p1', description: 'سرنگ ۵ سی‌سی', qty: 10, unit: 'بسته', unitPriceRial: tomanToRial(200_000) }],
      }),
    };

    const cust = computeCustomerDossierMetrics('c1', [inv1, inv2]);
    expect(cust.orderCount).toBe(2);
    expect(cust.totalNetSalesRial).toBe(tomanToRial(3_000_000));
    expect(cust.averageOrderValueRial).toBe(tomanToRial(1_500_000));
    expect(cust.averageIntervalDays).toBe(10);
    expect(cust.topProducts[0].totalQty).toBe(15);

    const links: ProductSupplierLink[] = [
      {
        id: 'ps1',
        businessId: 'b1',
        productId: 'p1',
        supplierId: 's1',
        supplierName: 'تامین طب',
        lastQuotedPriceRial: tomanToRial(150_000),
        minOrderQty: 10,
        leadTimeDays: 4,
        paymentTermsDays: 30,
        isPrimary: true,
        lastQuotedDateIso: '2026-12-10',
        updatedAt: '',
      },
    ];
    const sup = computeSupplierDossierMetrics('s1', [], links);
    expect(sup.linkedProductsCount).toBe(1);
    expect(sup.averageLeadTimeDays).toBe(4);
    expect(sup.fulfillmentScorePct).toBe(100);
  });

  it('validates product image data URLs and runs idempotent medical seed enrichment', () => {
    expect(validateOptionalImageDataUrl(undefined)).toBeUndefined();
    expect(validateOptionalImageDataUrl(null)).toBeNull();
    expect(() => validateOptionalImageDataUrl('https://evil.example/a.png')).toThrow();
    expect(validateOptionalImageDataUrl('data:image/png;base64,iVBORw0KGgo=')).toContain('data:image/png;base64,');

    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    ensureMedicalDemoBusiness(db);
    // Calling enrichment again must remain cleanly idempotent
    enrichMedicalMasterData(db);

    const medProducts = db.prepare("SELECT id, category, technical_specs_json FROM products WHERE business_id = 'biz_medical'").all() as Array<{
      id: string;
      category: string | null;
      technical_specs_json: string | null;
    }>;
    expect(medProducts.length).toBeGreaterThanOrEqual(8);
    expect(medProducts.every((p) => Boolean(p.category) && Boolean(p.technical_specs_json))).toBe(true);

    const linksCount = (
      db.prepare("SELECT COUNT(*) as c FROM product_suppliers WHERE business_id = 'biz_medical'").get() as { c: number }
    ).c;
    expect(linksCount).toBeGreaterThanOrEqual(6);

    const activitiesCount = (
      db.prepare("SELECT COUNT(*) as c FROM party_activities WHERE business_id = 'biz_medical'").get() as { c: number }
    ).c;
    expect(activitiesCount).toBeGreaterThanOrEqual(2);
    db.close();
  });
});
