import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Building2,
  Edit3,
  LayoutGrid,
  List,
  MapPin,
  Minus,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import { computeProductCatalogMetrics } from '../engine/catalog.ts';
import { computeWarehouseStockMap } from '../engine/inventory.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, rialToToman, tomanToRial } from '../engine/money.ts';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import type { Product } from '../engine/types.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

interface ProductCatalogViewProps {
  workspace: WorkspaceSnapshot;
  searchQuery: string;
  initialSelectedProductId?: string | null;
  onClearInitialProduct?: () => void;
  onOrderRestock: () => void;
  onAddProduct: () => void;
  onEditProduct: (product: Product) => void;
  onAdjustStock: (productId: string, mode: 'in' | 'out', qty: number, reason: string) => Promise<void>;
  onGenerateLowStockDraft: () => Promise<void>;
  onSaveSupplierLink: (productId: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteSupplierLink: (productId: string, linkId: string) => Promise<void>;
  onOpenSupplierDossier?: (supplierId: string) => void;
}

export function ProductCatalogView({
  workspace,
  searchQuery,
  initialSelectedProductId,
  onClearInitialProduct,
  onOrderRestock,
  onAddProduct,
  onEditProduct,
  onAdjustStock,
  onGenerateLowStockDraft,
  onSaveSupplierLink,
  onDeleteSupplierLink,
  onOpenSupplierDossier,
}: ProductCatalogViewProps) {
  const [selectedProductId, setSelectedProductId] = useState<string | null>(initialSelectedProductId ?? null);
  const [localFilter, setLocalFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('همه');
  const [lowOnly, setLowOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [draftBusy, setDraftBusy] = useState(false);

  // Supplier link form state (inside Product Detail)
  const suppliers = workspace.parties.filter((p) => p.type === 'supplier' || p.type === 'both');
  const [linkSupplierId, setLinkSupplierId] = useState(suppliers[0]?.id ?? '');
  const [linkPriceToman, setLinkPriceToman] = useState('');
  const [linkMoq, setLinkMoq] = useState('1');
  const [linkLeadDays, setLinkLeadDays] = useState('3');
  const [linkTermsDays, setLinkTermsDays] = useState('30');
  const [linkIsPrimary, setLinkIsPrimary] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);

  useEffect(() => {
    if (initialSelectedProductId) {
      setSelectedProductId(initialSelectedProductId);
    }
  }, [initialSelectedProductId]);

  useEffect(() => {
    if (!linkSupplierId && suppliers[0]?.id) {
      setLinkSupplierId(suppliers[0].id);
    }
  }, [linkSupplierId, suppliers]);

  const categories = [
    'همه',
    ...Array.from(
      new Set(workspace.products.map((p) => p.category?.trim() || 'عمومی').filter(Boolean))
    ),
  ];

  const effectiveQuery = localFilter.trim() || searchQuery.trim();
  const lowProducts = workspace.products.filter(
    (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
  );

  const filteredProducts = workspace.products.filter((p) => {
    if (lowOnly && p.stockQty > (p.reorderPoint ?? p.minStockThreshold)) return false;
    if (selectedCategory !== 'همه' && (p.category?.trim() || 'عمومی') !== selectedCategory) return false;
    if (effectiveQuery) {
      const hay = [p.name, p.sku, p.barcode ?? '', p.brand ?? '', p.model ?? '', p.category ?? ''].join(' ');
      if (!persianMatch(hay, effectiveQuery)) return false;
    }
    return true;
  });

  const selectedProduct = selectedProductId
    ? workspace.products.find((p) => p.id === selectedProductId) ?? null
    : null;

  // PRODUCT DETAIL PAGE
  if (selectedProduct) {
    const metrics = computeProductCatalogMetrics(
      selectedProduct,
      workspace.invoices,
      workspace.batches,
      workspace.inventoryMovements
    );
    const stockMap = computeWarehouseStockMap(
      [selectedProduct],
      workspace.warehouses,
      workspace.inventoryMovements
    );
    const productSuppliers = (workspace.productSuppliers ?? []).filter(
      (ps) => ps.productId === selectedProduct.id
    );
    const productBatches = workspace.batches.filter((b) => b.productId === selectedProduct.id);
    const productMovements = workspace.inventoryMovements
      .filter((m) => m.productId === selectedProduct.id)
      .slice(0, 10);
    const relatedInvoices = workspace.invoices
      .filter((inv) => inv.status === 'confirmed' && inv.lines.some((l) => l.productId === selectedProduct.id))
      .slice(0, 8);

    const similarProducts = (selectedProduct.similarProductIds ?? [])
      .map((id) => workspace.products.find((p) => p.id === id))
      .filter((x): x is Product => Boolean(x));
    const substituteProducts = (selectedProduct.substituteProductIds ?? [])
      .map((id) => workspace.products.find((p) => p.id === id))
      .filter((x): x is Product => Boolean(x));

    const isBelowReorder =
      selectedProduct.stockQty <= (selectedProduct.reorderPoint ?? selectedProduct.minStockThreshold);

    return (
      <div className="space-y-5 pb-8">
        {/* Back + Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setSelectedProductId(null);
              onClearInitialProduct?.();
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>بازگشت به کاتالوگ کالاها</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onAdjustStock(selectedProduct.id, 'in', 1, 'ورود دستی ۱ واحد از صفحه کالا')}
              className="inline-flex items-center gap-1 min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ورود ۱ {selectedProduct.unit}</span>
            </button>
            <button
              type="button"
              disabled={selectedProduct.stockQty <= 0}
              onClick={() => onAdjustStock(selectedProduct.id, 'out', 1, 'خروج دستی ۱ واحد از صفحه کالا')}
              className="inline-flex items-center gap-1 min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Minus className="w-3.5 h-3.5" />
              <span>خروج ۱ {selectedProduct.unit}</span>
            </button>
            <button
              type="button"
              onClick={() => onEditProduct(selectedProduct)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>ویرایش کامل کالا</span>
            </button>
          </div>
        </div>

        {/* Hero Identity Card */}
        <div className="soft-card p-5 flex flex-col md:flex-row gap-5 items-start">
          {selectedProduct.imageDataUrl ? (
            <img
              src={selectedProduct.imageDataUrl}
              alt={selectedProduct.name}
              className="w-24 h-24 rounded-2xl object-cover border border-[var(--border-hairline)] shrink-0"
            />
          ) : (
            <div className="w-24 h-24 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Package className="w-9 h-9" />
            </div>
          )}

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold">{selectedProduct.name}</h2>
                <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                  <span>کد کالا: {selectedProduct.sku}</span>
                  {selectedProduct.barcode && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Barcode className="w-3.5 h-3.5" />
                        {toPersianDigits(selectedProduct.barcode)}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>
                    {selectedProduct.category || 'عمومی'}
                    {selectedProduct.subCategory ? ` / ${selectedProduct.subCategory}` : ''}
                  </span>
                  {selectedProduct.brand && (
                    <>
                      <span>·</span>
                      <span>برند: {selectedProduct.brand}</span>
                    </>
                  )}
                  {selectedProduct.model && (
                    <>
                      <span>·</span>
                      <span>مدل: {selectedProduct.model}</span>
                    </>
                  )}
                  {selectedProduct.sizeSpec && (
                    <>
                      <span>·</span>
                      <span>سایز/گیج: {selectedProduct.sizeSpec}</span>
                    </>
                  )}
                </div>
              </div>

              {isBelowReorder && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-warning)]">
                  <AlertTriangle className="w-4 h-4" />
                  <span>زیر نقطه سفارش</span>
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[var(--border-hairline)] tabular-nums text-xs">
              <div>
                <div className="text-[var(--text-secondary)]">قیمت فروش استاندارد</div>
                <div className="font-bold text-sm mt-0.5">{formatToman(selectedProduct.unitPriceRial)}</div>
                <div className="text-[var(--status-success)] mt-0.5">
                  سود ناخالص: {toPersianDigits(metrics.grossMarginPct)}٪
                </div>
              </div>
              <div>
                <div className="text-[var(--text-secondary)]">موجودی کل انبار</div>
                <div className={`font-bold text-sm mt-0.5 ${isBelowReorder ? 'text-[var(--status-warning)]' : ''}`}>
                  {toPersianDigits(selectedProduct.stockQty)} {selectedProduct.unit}
                </div>
                <div className="text-[var(--text-secondary)] mt-0.5">
                  نقطه سفارش: {toPersianDigits(selectedProduct.reorderPoint ?? selectedProduct.minStockThreshold)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-secondary)]">مجموع فروش قطعی</div>
                <div className="font-bold text-sm mt-0.5">
                  {toPersianDigits(metrics.totalSoldQty)} {selectedProduct.unit}
                </div>
                <div className="text-[var(--text-secondary)] mt-0.5">
                  ارزش: {formatToman(metrics.totalSoldRevenueRial)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-secondary)]">آخرین بهای خرید</div>
                <div className="font-bold text-sm mt-0.5">
                  {formatToman(metrics.lastPurchaseUnitCostRial ?? selectedProduct.costPriceRial)}
                </div>
                <div className="text-[var(--text-secondary)] mt-0.5">
                  {metrics.lastPurchaseDateIso ? jalaliDateLabel(metrics.lastPurchaseDateIso) : 'ثبت اولیه'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Units, Packaging & Multi-tier Pricing */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="soft-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold">واحدهای اندازه‌گیری، بسته‌بندی و نگهداری</h3>
            <div className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)]">
                <div className="text-[var(--text-secondary)]">واحد پایه / فروش</div>
                <div className="font-semibold mt-1">
                  {selectedProduct.unit} · فروش با {selectedProduct.saleUnit || selectedProduct.unit}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)]">
                <div className="text-[var(--text-secondary)]">واحد خرید و ضریب بسته‌بندی</div>
                <div className="font-semibold mt-1">
                  {selectedProduct.purchaseUnit || 'کارتن'}
                  {selectedProduct.boxesPerCarton
                    ? ` (${toPersianDigits(selectedProduct.boxesPerCarton)} ${selectedProduct.unit})`
                    : ''}
                  {selectedProduct.unitsPerBox
                    ? ` · هر ${selectedProduct.unit} ${toPersianDigits(selectedProduct.unitsPerBox)} عدد`
                    : ''}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)]">
                <div className="text-[var(--text-secondary)]">حداقل / احتیاطی / زمان تأمین</div>
                <div className="font-semibold mt-1">
                  حداقل {toPersianDigits(selectedProduct.minStockThreshold)} · احتیاطی{' '}
                  {toPersianDigits(selectedProduct.safetyStock ?? 0)} · تأمین{' '}
                  {toPersianDigits(selectedProduct.leadTimeDays ?? 3)} روز
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)]">
                <div className="text-[var(--text-secondary)] inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>محل قفسه و شرایط نگهداری</span>
                </div>
                <div className="font-semibold mt-1">
                  {selectedProduct.storageLocation || 'انبار اصلی'} ·{' '}
                  {selectedProduct.storageCondition || 'دمای اتاق'}
                </div>
              </div>
            </div>
            {metrics.totalUnitsInCarton && (
              <div className="text-[var(--text-secondary)] tabular-nums">
                معادل کل یک واحد خرید: <strong>{toPersianDigits(metrics.totalUnitsInCarton)}</strong> عدد تک
                {selectedProduct.packagingType ? ` (${selectedProduct.packagingType})` : ''}
              </div>
            )}
          </div>

          <div className="soft-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold">سطوح قیمت‌گذاری و تحلیل سود ناخالص</h3>
            <table className="w-full tabular-nums">
              <thead>
                <tr className="text-[var(--text-secondary)] border-b border-[var(--border-hairline)] text-start">
                  <th className="py-2 font-medium">سطح تعرفه</th>
                  <th className="py-2 font-medium">مبلغ</th>
                  <th className="py-2 font-medium">حاشیه سود</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                <tr>
                  <td className="py-2 font-medium">بهای خرید / تمام‌شده</td>
                  <td className="py-2 font-semibold">{formatToman(selectedProduct.costPriceRial)}</td>
                  <td className="py-2 text-[var(--text-secondary)]">مبنا</td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">فروش استاندارد</td>
                  <td className="py-2 font-bold text-[var(--brand-primary)]">
                    {formatToman(selectedProduct.unitPriceRial)}
                  </td>
                  <td className="py-2 text-[var(--status-success)] font-semibold">
                    {formatToman(metrics.grossMarginRial)} ({toPersianDigits(metrics.grossMarginPct)}٪)
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">عمده / همکار</td>
                  <td className="py-2 font-semibold">
                    {selectedProduct.wholesalePriceRial ? formatToman(selectedProduct.wholesalePriceRial) : 'تعریف نشده'}
                  </td>
                  <td className="py-2">
                    {metrics.wholesaleMarginPct !== null ? `${toPersianDigits(metrics.wholesaleMarginPct)}٪` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">سازمانی / بیمارستانی</td>
                  <td className="py-2 font-semibold">
                    {selectedProduct.institutionalPriceRial
                      ? formatToman(selectedProduct.institutionalPriceRial)
                      : 'تعریف نشده'}
                  </td>
                  <td className="py-2">
                    {metrics.institutionalMarginPct !== null
                      ? `${toPersianDigits(metrics.institutionalMarginPct)}٪`
                      : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">مشتریان ویژه (VIP)</td>
                  <td className="py-2 font-semibold">
                    {selectedProduct.vipPriceRial ? formatToman(selectedProduct.vipPriceRial) : 'تعریف نشده'}
                  </td>
                  <td className="py-2">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Technical Specs & Warehouse Matrix + Batches */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="soft-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold">مشخصات فنی و تنوع‌ها</h3>
            {(selectedProduct.technicalSpecs ?? []).length === 0 ? (
              <p className="text-[var(--text-secondary)]">
                مشخصات فنی ثبت نشده است؛ از دکمه «ویرایش کامل کالا» می‌توانید مشخصات پزشکی را اضافه کنید.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {selectedProduct.technicalSpecs!.map((sp, i) => (
                  <div key={i} className="py-2 flex items-center justify-between gap-3">
                    <span className="text-[var(--text-secondary)]">{sp.key}</span>
                    <span className="font-semibold">{sp.value}</span>
                  </div>
                ))}
              </div>
            )}

            {(selectedProduct.variants ?? []).length > 0 && (
              <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                <div className="font-semibold text-[var(--text-secondary)]">تنوع‌های ثبت‌شده:</div>
                <div className="flex flex-wrap gap-2">
                  {selectedProduct.variants!.map((v) => (
                    <span
                      key={v.id}
                      className="px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                    >
                      {v.label}
                      {v.priceRial ? ` (${formatToman(v.priceRial)})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="soft-card p-5 space-y-3 text-xs tabular-nums">
            <h3 className="text-sm font-bold">موجودی به تفکیک انبار و بچ‌های FEFO</h3>
            <div className="grid grid-cols-2 gap-2">
              {workspace.warehouses.map((w) => (
                <div key={w.id} className="p-2.5 rounded-xl bg-[var(--bg-canvas)] flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{w.name}</span>
                  <span className="font-bold">
                    {toPersianDigits(stockMap[selectedProduct.id]?.[w.id] ?? 0)} {selectedProduct.unit}
                  </span>
                </div>
              ))}
            </div>
            {productBatches.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                <div className="font-semibold text-[var(--text-secondary)]">
                  بچ‌های فعال: {toPersianDigits(metrics.activeBatchQty)} · قرنطینه/فراخوان:{' '}
                  {toPersianDigits(metrics.quarantinedOrRecalledQty)}
                </div>
                {productBatches.map((b) => (
                  <div key={b.id} className="flex items-center justify-between py-1">
                    <span className="font-mono font-semibold">{b.lotNumber}</span>
                    <span className="text-[var(--text-secondary)]">انقضا: {jalaliDateLabel(b.expiryDateIso)}</span>
                    <span className={b.recallStatus === 'active' ? 'font-bold' : 'text-[var(--status-danger)] font-bold'}>
                      {toPersianDigits(b.qtyOnHand)} {selectedProduct.unit}
                      {b.recallStatus !== 'active' ? ' (قرنطینه)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Linked Suppliers Management */}
        <div className="soft-card p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Truck className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>تأمین‌کنندگان و استعلام قیمت خرید ({toPersianDigits(productSuppliers.length)})</span>
            </h3>
          </div>

          {productSuppliers.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full tabular-nums">
                <thead>
                  <tr className="text-[var(--text-secondary)] border-b border-[var(--border-hairline)] text-start">
                    <th className="py-2 font-medium">تأمین‌کننده</th>
                    <th className="py-2 font-medium">آخرین قیمت استعلام</th>
                    <th className="py-2 font-medium">حداقل سفارش</th>
                    <th className="py-2 font-medium">زمان تأمین</th>
                    <th className="py-2 font-medium">تسویه</th>
                    <th className="py-2 font-medium">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {productSuppliers.map((ps) => (
                    <tr key={ps.id}>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenSupplierDossier?.(ps.supplierId)}
                          className="font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                        >
                          {ps.supplierName}
                        </button>
                        {ps.isPrimary && (
                          <span className="mr-2 text-[var(--status-success)] font-medium">· اصلی</span>
                        )}
                      </td>
                      <td className="py-2.5 font-bold">{formatToman(ps.lastQuotedPriceRial)}</td>
                      <td className="py-2.5">{toPersianDigits(ps.minOrderQty)} {selectedProduct.unit}</td>
                      <td className="py-2.5">{toPersianDigits(ps.leadTimeDays)} روز</td>
                      <td className="py-2.5">{toPersianDigits(ps.paymentTermsDays)} روزه</td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => onDeleteSupplierLink(selectedProduct.id, ps.id)}
                          aria-label={`حذف تأمین‌کننده ${ps.supplierName}`}
                          className="p-1 text-[var(--status-danger)] hover:bg-red-500/10 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {suppliers.length > 0 && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!linkSupplierId) return;
                setLinkBusy(true);
                try {
                  const tom = parseInt(linkPriceToman || '0', 10) || rialToToman(selectedProduct.costPriceRial);
                  await onSaveSupplierLink(selectedProduct.id, {
                    supplierId: linkSupplierId,
                    lastQuotedPriceRial: tomanToRial(Math.max(0, tom)),
                    minOrderQty: Math.max(1, parseInt(linkMoq || '1', 10) || 1),
                    leadTimeDays: Math.max(0, parseInt(linkLeadDays || '3', 10) || 0),
                    paymentTermsDays: Math.max(0, parseInt(linkTermsDays || '30', 10) || 0),
                    isPrimary: linkIsPrimary,
                    lastQuotedDateIso: todayIsoDate(),
                  });
                  setLinkPriceToman('');
                } finally {
                  setLinkBusy(false);
                }
              }}
              className="p-3 rounded-2xl bg-[var(--bg-canvas)] grid grid-cols-1 sm:grid-cols-6 gap-2 items-end"
            >
              <div className="sm:col-span-2">
                <label className="text-[11px] text-[var(--text-secondary)]">افزودن / به‌روزرسانی تأمین‌کننده</label>
                <select
                  value={linkSupplierId}
                  onChange={(e) => setLinkSupplierId(e.target.value)}
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-secondary)]">قیمت استعلام (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={linkPriceToman}
                  onChange={(e) => setLinkPriceToman(e.target.value)}
                  placeholder={String(rialToToman(selectedProduct.costPriceRial))}
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-secondary)]">MOQ / زمان (روز)</label>
                <div className="flex gap-1 mt-1">
                  <input
                    type="number"
                    min={1}
                    value={linkMoq}
                    onChange={(e) => setLinkMoq(e.target.value)}
                    title="حداقل سفارش"
                    className="w-1/2 px-2 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] tabular-nums"
                  />
                  <input
                    type="number"
                    min={0}
                    value={linkLeadDays}
                    onChange={(e) => setLinkLeadDays(e.target.value)}
                    title="زمان تأمین"
                    className="w-1/2 px-2 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-secondary)]">تسویه (روز) / اصلی</label>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="number"
                    min={0}
                    value={linkTermsDays}
                    onChange={(e) => setLinkTermsDays(e.target.value)}
                    className="w-16 px-2 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] tabular-nums"
                  />
                  <label className="flex items-center gap-1 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={linkIsPrimary}
                      onChange={(e) => setLinkIsPrimary(e.target.checked)}
                    />
                    <span>اصلی</span>
                  </label>
                </div>
              </div>
              <button
                type="submit"
                disabled={linkBusy}
                className="min-h-[38px] px-3 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
              >
                {linkBusy ? '...' : 'ثبت تأمین‌کننده'}
              </button>
            </form>
          )}
        </div>

        {/* Similar / Substitute + Recent Invoices & Movements */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="soft-card p-5 space-y-3">
            <h3 className="text-sm font-bold">کالاهای مشابه و جایگزین</h3>
            {similarProducts.length === 0 && substituteProducts.length === 0 ? (
              <p className="text-[var(--text-secondary)]">
                کالای مشابه یا جایگزینی متصل نشده است؛ در بخش ویرایش می‌توانید تعریف کنید.
              </p>
            ) : (
              <div className="space-y-2.5">
                {similarProducts.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSelectedProductId(sp.id)}
                    className="w-full text-start p-2.5 rounded-xl bg-[var(--bg-canvas)] hover:border-[var(--brand-primary)] border border-transparent flex items-center justify-between cursor-pointer"
                  >
                    <span>
                      <strong>مشابه:</strong> {sp.name}
                    </span>
                    <span className="tabular-nums text-[var(--text-secondary)]">
                      {toPersianDigits(sp.stockQty)} {sp.unit} · {formatToman(sp.unitPriceRial)}
                    </span>
                  </button>
                ))}
                {substituteProducts.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSelectedProductId(sp.id)}
                    className="w-full text-start p-2.5 rounded-xl bg-[var(--bg-canvas)] hover:border-[var(--brand-primary)] border border-transparent flex items-center justify-between cursor-pointer"
                  >
                    <span>
                      <strong className="text-[var(--brand-gold)]">جایگزین:</strong> {sp.name}
                    </span>
                    <span className="tabular-nums text-[var(--text-secondary)]">
                      {toPersianDigits(sp.stockQty)} {sp.unit} · {formatToman(sp.unitPriceRial)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="soft-card p-5 space-y-3 tabular-nums">
            <h3 className="text-sm font-bold">سوابق فاکتور و گردش اخیر این کالا</h3>
            {relatedInvoices.length === 0 && productMovements.length === 0 ? (
              <p className="text-[var(--text-secondary)]">هنوز تراکنشی برای این کالا ثبت نشده است.</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] max-h-56 overflow-y-auto">
                {relatedInvoices.map((inv) => {
                  const line = inv.lines.find((l) => l.productId === selectedProduct.id);
                  return (
                    <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">
                          {inv.type === 'purchase' ? 'خرید' : inv.type === 'sale' ? 'فروش' : 'مرجوعی'} {inv.number}
                        </span>{' '}
                        · <span className="text-[var(--text-secondary)]">{inv.partyName}</span>
                        <div className="text-[11px] text-[var(--text-secondary)]">{jalaliDateLabel(inv.issueDateIso)}</div>
                      </div>
                      {line && (
                        <div className="text-left">
                          <div className="font-bold">
                            {toPersianDigits(line.qty)} {line.unit}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)]">{formatToman(line.unitPriceRial)}</div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {productMovements.map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">{m.notes || m.movementType}</span>
                    <span className={`font-bold ${m.qtyDelta >= 0 ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'}`}>
                      {m.qtyDelta >= 0 ? `+${toPersianDigits(m.qtyDelta)}` : toPersianDigits(m.qtyDelta)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // CATALOG LIST MODE
  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">کاتالوگ حرفه‌ای کالاها و انبار</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            مشخصات فنی، ضرایب بسته‌بندی، قیمت‌گذاری چندسطحی، تأمین‌کنندگان و موجودی لحظه‌ای هر کالا
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddProduct}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>تعریف کالای جدید</span>
          </button>

          <button
            type="button"
            onClick={onOrderRestock}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-sm font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>فاکتور خرید / شارژ انبار</span>
          </button>
        </div>
      </div>

      {/* Low Stock AI Alert Banner */}
      {lowProducts.length > 0 && (
        <div className="soft-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">
                پیشنهاد هوشمند انبار: {toPersianDigits(lowProducts.length)} کالا به نقطه سفارش یا حداقل موجودی رسیده است
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                {lowProducts.map((p) => p.name).join('، ')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLowOnly((v) => !v)}
              className="min-h-[38px] px-3 rounded-full border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
            >
              {lowOnly ? 'نمایش همه' : 'فقط کم‌موجودها'}
            </button>
            <button
              type="button"
              disabled={draftBusy}
              onClick={async () => {
                setDraftBusy(true);
                try {
                  await onGenerateLowStockDraft();
                } finally {
                  setDraftBusy(false);
                }
              }}
              className="min-h-[38px] px-4 rounded-full bg-[var(--brand-gold)] text-white text-xs font-semibold cursor-pointer"
            >
              {draftBusy ? 'در حال ساخت پیش‌نویس...' : 'ساخت پیش‌نویس سفارش خرید'}
            </button>
          </div>
        </div>
      )}

      {/* Search + Category Filters + Grid/Table Switch */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder="جست‌وجوی نام کالا، کد SKU، بارکد، برند یا مدل..."
            className="w-full pr-9 pl-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-surface-muted)]">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="نمای کارتی"
              className={`p-1.5 rounded-lg cursor-pointer ${
                viewMode === 'grid' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="نمای جدولی"
              className={`p-1.5 rounded-lg cursor-pointer ${
                viewMode === 'table' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Product Grid */}
      {filteredProducts.length === 0 ? (
        <div className="soft-card p-8 text-center text-sm text-[var(--text-secondary)]">
          کالایی با فیلتر انتخاب‌شده یافت نشد.
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProducts.map((pr) => {
            const isLow = pr.stockQty <= (pr.reorderPoint ?? pr.minStockThreshold);
            const metrics = computeProductCatalogMetrics(pr, workspace.invoices, workspace.batches);
            const primarySup = (workspace.productSuppliers ?? []).find(
              (ps) => ps.productId === pr.id && ps.isPrimary
            );
            return (
              <div key={pr.id} className="soft-card p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start gap-3">
                  {pr.imageDataUrl ? (
                    <img
                      src={pr.imageDataUrl}
                      alt={pr.name}
                      className="w-12 h-12 rounded-xl object-cover border border-[var(--border-hairline)] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-center shrink-0">
                      <Package
                        className={`w-5 h-5 ${isLow ? 'text-[var(--status-warning)]' : 'text-[var(--brand-primary)]'}`}
                      />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setSelectedProductId(pr.id)}
                      className="font-semibold text-sm sm:text-base text-start hover:text-[var(--brand-primary)] transition-colors cursor-pointer line-clamp-2"
                    >
                      {pr.name}
                    </button>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums truncate">
                      کد {pr.sku}
                      {pr.brand ? ` · ${pr.brand}` : ''}
                      {pr.sizeSpec ? ` · ${pr.sizeSpec}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-end justify-between pt-2 border-t border-[var(--border-hairline)] tabular-nums">
                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      فی فروش · سود {toPersianDigits(metrics.grossMarginPct)}٪
                    </div>
                    <div className="font-bold text-sm">{formatToman(pr.unitPriceRial)}</div>
                  </div>
                  <div className="text-left">
                    <div className="text-xs text-[var(--text-secondary)]">موجودی فعلی</div>
                    <div className={`font-bold text-sm flex items-center gap-1 ${isLow ? 'text-[var(--status-warning)]' : ''}`}>
                      {isLow && <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>
                        {toPersianDigits(pr.stockQty)} {pr.unit}
                      </span>
                    </div>
                  </div>
                </div>

                {primarySup && (
                  <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1 truncate">
                    <Building2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">تأمین‌کننده اصلی: {primarySup.supplierName}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setSelectedProductId(pr.id)}
                    className="flex-1 min-h-[34px] rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold cursor-pointer"
                  >
                    جزئیات کالا
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditProduct(pr)}
                    className="px-3 min-h-[34px] rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
                  >
                    ویرایش
                  </button>
                  <button
                    type="button"
                    onClick={() => onAdjustStock(pr.id, 'in', 1, 'ورود دستی ۱ واحد')}
                    aria-label={`افزایش موجودی ${pr.name}`}
                    className="px-2.5 min-h-[34px] rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-soft)] text-xs font-medium cursor-pointer"
                  >
                    +۱
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="soft-card p-4 overflow-x-auto">
          <table className="w-full text-xs sm:text-sm tabular-nums">
            <thead>
              <tr className="text-[var(--text-secondary)] border-b border-[var(--border-hairline)] text-start">
                <th className="py-2 font-medium">نام کالا</th>
                <th className="py-2 font-medium">کد / برند</th>
                <th className="py-2 font-medium">دسته‌بندی</th>
                <th className="py-2 font-medium">قیمت فروش</th>
                <th className="py-2 font-medium">موجودی</th>
                <th className="py-2 font-medium">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredProducts.map((pr) => {
                const isLow = pr.stockQty <= (pr.reorderPoint ?? pr.minStockThreshold);
                return (
                  <tr key={pr.id}>
                    <td className="py-2.5 font-semibold">
                      <button
                        type="button"
                        onClick={() => setSelectedProductId(pr.id)}
                        className="text-start hover:text-[var(--brand-primary)] cursor-pointer"
                      >
                        {pr.name}
                      </button>
                    </td>
                    <td className="py-2.5 text-[var(--text-secondary)]">
                      {pr.sku} {pr.brand ? `· ${pr.brand}` : ''}
                    </td>
                    <td className="py-2.5">{pr.category || 'عمومی'}</td>
                    <td className="py-2.5 font-bold">{formatToman(pr.unitPriceRial)}</td>
                    <td className={`py-2.5 font-bold ${isLow ? 'text-[var(--status-warning)]' : ''}`}>
                      {toPersianDigits(pr.stockQty)} {pr.unit}
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedProductId(pr.id)}
                          className="text-xs text-[var(--brand-primary)] font-semibold hover:underline cursor-pointer"
                        >
                          جزئیات
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditProduct(pr)}
                          className="text-xs text-[var(--text-secondary)] hover:underline cursor-pointer"
                        >
                          ویرایش
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
