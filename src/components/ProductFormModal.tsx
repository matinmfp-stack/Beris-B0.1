import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, Image as ImageIcon, Plus, Trash2, Upload, X } from 'lucide-react';
import { rialToToman, tomanToRial } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type { Product, ProductTechnicalSpec, ProductVariant } from '../engine/types.ts';
import { prepareUploadImageDataUrl } from '../lib/imageUpload.ts';

interface ProductFormModalProps {
  open: boolean;
  product?: Product | null;
  allProducts: Product[];
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, existingProduct?: Product | null) => Promise<void>;
}

const MEDICAL_CATEGORIES = [
  'سرنگ',
  'دستکش',
  'آنژیوکت',
  'گاز',
  'چسب',
  'ست سرم',
  'نیدل',
  'حفاظت فردی',
  'تجهیزات مصرفی',
  'عمومی',
];

const SPEC_TEMPLATES: Record<string, ProductTechnicalSpec[]> = {
  سرنگ: [
    { key: 'حجم', value: '۵ سی‌سی' },
    { key: 'نوع سرسوزن', value: 'لوئرلاک (Luer-Lock)' },
    { key: 'استریل', value: 'استریل با گاز EO (تک‌بار مصرف)' },
    { key: 'استاندارد', value: 'ISO 7886 / مجوز IMED' },
  ],
  دستکش: [
    { key: 'جنس', value: 'نیتریل بدون پودر' },
    { key: 'سایز', value: 'متوسط (M)' },
    { key: 'ضخامت سرانگشت', value: '۰.۱۲ میلی‌متر' },
    { key: 'تعداد در بسته', value: '۱۰۰ عدد (۵۰ جفت)' },
  ],
  آنژیوکت: [
    { key: 'گیج', value: '۲۲G (آبی)' },
    { key: 'دبی جریان', value: '۳۶ میلی‌لیتر بر دقیقه' },
    { key: 'جنس کانولا', value: 'FEP رادیواپک' },
    { key: 'استریل', value: 'بسته‌بندی بلیستر استریل' },
  ],
  گاز: [
    { key: 'ابعاد', value: '۱۰ × ۱۰ سانتی‌متر' },
    { key: 'تعداد لایه', value: '۸ لایه' },
    { key: 'تراکم بافت', value: '۱۷ نخ (پنبه‌ای خالص)' },
    { key: 'وضعیت', value: 'استریل' },
  ],
  چسب: [
    { key: 'نوع', value: 'ضدحساسیت میکروپور / پارچه‌ای' },
    { key: 'عرض', value: '۲.۵ سانتی‌متر' },
    { key: 'طول رول', value: '۹.۱ متر' },
  ],
  'ست سرم': [
    { key: 'نوع محفظه', value: 'اتاقک شفاف با فیلتر ۱۵ میکرون' },
    { key: 'ضریب چکه‌سازی', value: '۲۰ قطره در میلی‌لیتر' },
    { key: 'طول شلنگ', value: '۱۵۰ سانتی‌متر' },
  ],
  نیدل: [
    { key: 'گیج', value: '۱۸G یا ۲۳G' },
    { key: 'طول سوزن', value: '۱.۵ اینچ' },
    { key: 'پوشش', value: 'سیلیکونی تیزشده سه‌پخ' },
  ],
  'حفاظت فردی': [
    { key: 'نوع لایه', value: 'ملت‌بلون ۳ لایه' },
    { key: 'سطح حفاظت', value: 'گرید پزشکی' },
  ],
};

export function ProductFormModal({
  open,
  product,
  allProducts,
  onClose,
  onSave,
}: ProductFormModalProps) {
  const isEdit = Boolean(product);
  const [formTab, setFormTab] = useState<'basic' | 'units' | 'pricing' | 'specs'>('basic');

  // Basic info
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('عمومی');
  const [subCategory, setSubCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [sizeSpec, setSizeSpec] = useState('');
  const [colorSpec, setColorSpec] = useState('');

  // Units & Packaging
  const [unit, setUnit] = useState('بسته');
  const [purchaseUnit, setPurchaseUnit] = useState('کارتن');
  const [saleUnit, setSaleUnit] = useState('بسته');
  const [unitsPerBox, setUnitsPerBox] = useState('');
  const [boxesPerCarton, setBoxesPerCarton] = useState('');
  const [packagingType, setPackagingType] = useState('');

  // Pricing & Inventory
  const [unitPriceToman, setUnitPriceToman] = useState(0);
  const [wholesalePriceToman, setWholesalePriceToman] = useState('');
  const [institutionalPriceToman, setInstitutionalPriceToman] = useState('');
  const [vipPriceToman, setVipPriceToman] = useState('');
  const [costPriceToman, setCostPriceToman] = useState(0);
  const [stockQty, setStockQty] = useState(0);
  const [minStockThreshold, setMinStockThreshold] = useState(5);
  const [safetyStock, setSafetyStock] = useState('');
  const [reorderPoint, setReorderPoint] = useState('10');
  const [leadTimeDays, setLeadTimeDays] = useState('3');
  const [storageCondition, setStorageCondition] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [trackBatches, setTrackBatches] = useState(true);

  // Specs, Variants, Image & Relations
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [technicalSpecs, setTechnicalSpecs] = useState<ProductTechnicalSpec[]>([]);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [similarProductIds, setSimilarProductIds] = useState<string[]>([]);
  const [substituteProductIds, setSubstituteProductIds] = useState<string[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFormTab('basic');
    if (product) {
      setName(product.name);
      setSku(product.sku);
      setBarcode(product.barcode ?? '');
      setCategory(product.category ?? 'عمومی');
      setSubCategory(product.subCategory ?? '');
      setBrand(product.brand ?? '');
      setModel(product.model ?? '');
      setSizeSpec(product.sizeSpec ?? '');
      setColorSpec(product.colorSpec ?? '');

      setUnit(product.unit || 'عدد');
      setPurchaseUnit(product.purchaseUnit ?? product.unit ?? 'کارتن');
      setSaleUnit(product.saleUnit ?? product.unit ?? 'بسته');
      setUnitsPerBox(product.unitsPerBox ? String(product.unitsPerBox) : '');
      setBoxesPerCarton(product.boxesPerCarton ? String(product.boxesPerCarton) : '');
      setPackagingType(product.packagingType ?? '');

      setUnitPriceToman(rialToToman(product.unitPriceRial));
      setWholesalePriceToman(product.wholesalePriceRial ? String(rialToToman(product.wholesalePriceRial)) : '');
      setInstitutionalPriceToman(
        product.institutionalPriceRial ? String(rialToToman(product.institutionalPriceRial)) : ''
      );
      setVipPriceToman(product.vipPriceRial ? String(rialToToman(product.vipPriceRial)) : '');
      setCostPriceToman(rialToToman(product.costPriceRial));
      setStockQty(product.stockQty);
      setMinStockThreshold(product.minStockThreshold);
      setSafetyStock(product.safetyStock !== undefined ? String(product.safetyStock) : '');
      setReorderPoint(product.reorderPoint !== undefined ? String(product.reorderPoint) : String(product.minStockThreshold));
      setLeadTimeDays(product.leadTimeDays !== undefined ? String(product.leadTimeDays) : '3');
      setStorageCondition(product.storageCondition ?? '');
      setStorageLocation(product.storageLocation ?? '');
      setTrackBatches(Boolean(product.trackBatches));

      setImageDataUrl(product.imageDataUrl ?? '');
      setTechnicalSpecs(product.technicalSpecs ?? []);
      setVariants(product.variants ?? []);
      setSimilarProductIds(product.similarProductIds ?? []);
      setSubstituteProductIds(product.substituteProductIds ?? []);
    } else {
      setName('');
      setSku('');
      setBarcode('');
      setCategory('دستکش');
      setSubCategory('');
      setBrand('');
      setModel('');
      setSizeSpec('');
      setColorSpec('');
      setUnit('بسته');
      setPurchaseUnit('کارتن');
      setSaleUnit('بسته');
      setUnitsPerBox('100');
      setBoxesPerCarton('10');
      setPackagingType('بسته مقوایی وکیوم');
      setUnitPriceToman(250_000);
      setWholesalePriceToman('');
      setInstitutionalPriceToman('');
      setVipPriceToman('');
      setCostPriceToman(180_000);
      setStockQty(20);
      setMinStockThreshold(10);
      setSafetyStock('5');
      setReorderPoint('15');
      setLeadTimeDays('3');
      setStorageCondition('خشک و خنک (۱۵ تا ۲۵ درجه)');
      setStorageLocation('');
      setTrackBatches(true);
      setImageDataUrl('');
      setTechnicalSpecs(SPEC_TEMPLATES['دستکش'] ?? []);
      setVariants([]);
      setSimilarProductIds([]);
      setSubstituteProductIds([]);
    }
  }, [open, product]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const parseOptionalInt = (val: string): number | null => {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const parsed = parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await prepareUploadImageDataUrl(file, { maxDimension: 1200, quality: 0.85 });
      setImageDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خواندن فایل تصویر ناموفق بود.');
    } finally {
      e.target.value = '';
    }
  };

  const handleApplyCategoryTemplate = (cat: string) => {
    setCategory(cat);
    if (technicalSpecs.length === 0 && SPEC_TEMPLATES[cat]) {
      setTechnicalSpecs(SPEC_TEMPLATES[cat]);
    }
  };

  const toggleProductRelation = (id: string, list: string[], setter: (next: string[]) => void) => {
    if (list.includes(id)) {
      setter(list.filter((x) => x !== id));
    } else {
      setter([...list, id]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('نام کالا حداقل باید ۲ کاراکتر باشد.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const wToman = parseOptionalInt(wholesalePriceToman);
      const iToman = parseOptionalInt(institutionalPriceToman);
      const vToman = parseOptionalInt(vipPriceToman);

      const payload: Record<string, unknown> = {
        name: name.trim(),
        sku: sku.trim() || undefined,
        barcode: barcode.trim() || undefined,
        category: category.trim() || 'عمومی',
        subCategory: subCategory.trim() || undefined,
        brand: brand.trim() || undefined,
        model: model.trim() || undefined,
        sizeSpec: sizeSpec.trim() || undefined,
        colorSpec: colorSpec.trim() || undefined,
        unit: unit.trim() || 'عدد',
        purchaseUnit: purchaseUnit.trim() || undefined,
        saleUnit: saleUnit.trim() || undefined,
        unitsPerBox: parseOptionalInt(unitsPerBox),
        boxesPerCarton: parseOptionalInt(boxesPerCarton),
        packagingType: packagingType.trim() || undefined,
        unitPriceRial: tomanToRial(Math.max(0, Math.trunc(unitPriceToman))),
        wholesalePriceRial: wToman !== null ? tomanToRial(wToman) : null,
        institutionalPriceRial: iToman !== null ? tomanToRial(iToman) : null,
        vipPriceRial: vToman !== null ? tomanToRial(vToman) : null,
        costPriceRial: tomanToRial(Math.max(0, Math.trunc(costPriceToman))),
        minStockThreshold: Math.max(0, Math.trunc(minStockThreshold)),
        safetyStock: parseOptionalInt(safetyStock),
        reorderPoint: parseOptionalInt(reorderPoint) ?? Math.max(0, Math.trunc(minStockThreshold)),
        leadTimeDays: parseOptionalInt(leadTimeDays) ?? 3,
        storageCondition: storageCondition.trim() || undefined,
        storageLocation: storageLocation.trim() || undefined,
        trackBatches,
        imageDataUrl: imageDataUrl || null,
        technicalSpecs: technicalSpecs.filter((s) => s.key.trim() && s.value.trim()),
        variants: variants.filter((v) => v.label.trim()),
        similarProductIds,
        substituteProductIds,
      };
      if (!isEdit) {
        payload.stockQty = Math.max(0, Math.trunc(stockQty));
      } else if (product?.version !== undefined) {
        payload.expectedVersion = product.version;
      }

      await onSave(payload, product);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره اطلاعات کالا');
    } finally {
      setBusy(false);
    }
  };

  const otherProducts = allProducts.filter((p) => p.id !== product?.id);
  const upbNum = parseOptionalInt(unitsPerBox) ?? 0;
  const bpcNum = parseOptionalInt(boxesPerCarton) ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/45 backdrop-blur-xs" />
      <motion.form
        onSubmit={handleSubmit}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        className="relative z-10 w-full max-w-2xl frosted-surface border border-[var(--border-hairline)] sm:rounded-3xl rounded-t-3xl p-5 max-h-[90vh] overflow-y-auto shadow-2xl space-y-4"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="text-lg font-bold">
              {isEdit ? `ویرایش کاتالوگ: ${product?.name}` : 'تعریف کالای پزشکی جدید'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              اطلاعات پایه، بسته‌بندی، سطوح قیمت و مشخصات فنی در کاتالوگ ذخیره می‌شود
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 text-[var(--status-danger)] text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Modal Sub-tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-[var(--bg-surface-muted)]">
          {[
            { id: 'basic' as const, label: '۱. اطلاعات پایه و برند' },
            { id: 'units' as const, label: '۲. واحدها و بسته‌بندی' },
            { id: 'pricing' as const, label: '۳. قیمت و نقطه سفارش' },
            { id: 'specs' as const, label: '۴. مشخصات فنی و تصویر' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFormTab(t.id)}
              className={`flex-1 px-2.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                formTab === t.id
                  ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: Basic Info */}
        {formTab === 'basic' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">نام کامل کالا *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثلاً آنژیوکت آبی گیج ۲۲ استریل (بسته ۵۰ عددی)"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">کد کالا (SKU)</label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="مثلاً MED-ANG-22"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">بارکد (GTIN / EAN)</label>
                <input
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="6260123456789"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">دسته‌بندی اصلی</label>
                <select
                  value={MEDICAL_CATEGORIES.includes(category) ? category : 'عمومی'}
                  onChange={(e) => handleApplyCategoryTemplate(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  {MEDICAL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">زیرگروه</label>
                <input
                  type="text"
                  value={subCategory}
                  onChange={(e) => setSubCategory(e.target.value)}
                  placeholder="مثلاً کاتتر وریدی / پانسمان"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">برند / سازنده</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="مثلاً سوپا / آوا / حریر / بیکران"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">مدل</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="مثلاً لوئرلاک / بدون پودر"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">سایز / گیج / ابعاد</label>
                <input
                  type="text"
                  value={sizeSpec}
                  onChange={(e) => setSizeSpec(e.target.value)}
                  placeholder="مثلاً سایز M یا ۲۲G"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">رنگ</label>
                <input
                  type="text"
                  value={colorSpec}
                  onChange={(e) => setColorSpec(e.target.value)}
                  placeholder="مثلاً آبی / شفاف"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Units & Packaging */}
        {formTab === 'units' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">واحد پایه موجودی *</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="بسته / جعبه / رول"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">واحد خرید (تأمین)</label>
                <input
                  type="text"
                  value={purchaseUnit}
                  onChange={(e) => setPurchaseUnit(e.target.value)}
                  placeholder="کارتن / بسته مادر"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">واحد فروش</label>
                <input
                  type="text"
                  value={saleUnit}
                  onChange={(e) => setSaleUnit(e.target.value)}
                  placeholder="بسته / عدد"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">تعداد عدد در هر بسته/جعبه</label>
                <input
                  type="number"
                  min={1}
                  value={unitsPerBox}
                  onChange={(e) => setUnitsPerBox(e.target.value)}
                  placeholder="مثلاً ۱۰۰"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">تعداد بسته در هر کارتن</label>
                <input
                  type="number"
                  min={1}
                  value={boxesPerCarton}
                  onChange={(e) => setBoxesPerCarton(e.target.value)}
                  placeholder="مثلاً ۱۰"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نوع بسته‌بندی</label>
                <input
                  type="text"
                  value={packagingType}
                  onChange={(e) => setPackagingType(e.target.value)}
                  placeholder="بلیستر استریل / وکیوم"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>

            {(upbNum > 0 || bpcNum > 0) && (
              <div className="p-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums">
                ضریب تبدیل: {bpcNum > 0 ? `هر ${purchaseUnit || 'کارتن'} = ${toPersianDigits(bpcNum)} ${unit}` : ''}{' '}
                {upbNum > 0 ? `· هر ${unit} = ${toPersianDigits(upbNum)} عدد` : ''}
                {upbNum > 0 && bpcNum > 0 ? ` · جمع هر ${purchaseUnit || 'کارتن'} = ${toPersianDigits(upbNum * bpcNum)} عدد` : ''}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">محل نگهداری / قفسه انبار</label>
                <input
                  type="text"
                  value={storageLocation}
                  onChange={(e) => setStorageLocation(e.target.value)}
                  placeholder="مثلاً راهرو ۲ - قفسه B3"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شرایط نگهداری</label>
                <input
                  type="text"
                  value={storageCondition}
                  onChange={(e) => setStorageCondition(e.target.value)}
                  placeholder="خشک و خنک (۱۵ تا ۲۵ درجه)"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={trackBatches}
                onChange={(e) => setTrackBatches(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary)]"
              />
              <span>ردیابی شماره لات و تاریخ انقضا (FEFO) برای این کالا فعال باشد</span>
            </label>
          </div>
        )}

        {/* TAB 3: Pricing & Stock Thresholds */}
        {formTab === 'pricing' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">بهای خرید / تمام‌شده (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={costPriceToman}
                  onChange={(e) => setCostPriceToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">قیمت فروش استاندارد (تومان) *</label>
                <input
                  type="number"
                  min={0}
                  value={unitPriceToman}
                  onChange={(e) => setUnitPriceToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">قیمت عمده / همکار (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={wholesalePriceToman}
                  onChange={(e) => setWholesalePriceToman(e.target.value)}
                  placeholder="اختیاری"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">قیمت بیمارستانی / سازمانی (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={institutionalPriceToman}
                  onChange={(e) => setInstitutionalPriceToman(e.target.value)}
                  placeholder="اختیاری"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">قیمت VIP (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={vipPriceToman}
                  onChange={(e) => setVipPriceToman(e.target.value)}
                  placeholder="اختیاری"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              {!isEdit && (
                <div>
                  <label className="text-xs text-[var(--text-secondary)]">موجودی اولیه انبار</label>
                  <input
                    type="number"
                    min={0}
                    value={stockQty}
                    onChange={(e) => setStockQty(Math.max(0, parseInt(e.target.value || '0', 10)))}
                    className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--border-hairline)]">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">حداقل هشدار</label>
                <input
                  type="number"
                  min={0}
                  value={minStockThreshold}
                  onChange={(e) => setMinStockThreshold(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">ذخیره احتیاطی</label>
                <input
                  type="number"
                  min={0}
                  value={safetyStock}
                  onChange={(e) => setSafetyStock(e.target.value)}
                  placeholder="مثلاً ۵"
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نقطه سفارش مجدد</label>
                <input
                  type="number"
                  min={0}
                  value={reorderPoint}
                  onChange={(e) => setReorderPoint(e.target.value)}
                  placeholder="مثلاً ۱۵"
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">زمان تأمین (روز)</label>
                <input
                  type="number"
                  min={0}
                  value={leadTimeDays}
                  onChange={(e) => setLeadTimeDays(e.target.value)}
                  placeholder="۳"
                  className="w-full mt-1 px-2.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Technical Specs, Variants, Image & Relations */}
        {formTab === 'specs' && (
          <div className="space-y-4 text-xs">
            {/* Image uploader */}
            <div className="p-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {imageDataUrl ? (
                  <img
                    src={imageDataUrl}
                    alt={name || 'تصویر کالا'}
                    className="w-14 h-14 rounded-xl object-cover border border-[var(--border-hairline)]"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)]">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                )}
                <div>
                  <div className="font-semibold">تصویر کالا</div>
                  <div className="text-[var(--text-secondary)] mt-0.5">فرمت JPG، PNG یا WebP (حداکثر ۲ مگابایت)</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-medium inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>انتخاب تصویر</span>
                  <input type="file" accept="image/*,.heic,.heif" onChange={handleImageSelect} className="hidden" />
                </label>
                {imageDataUrl && (
                  <button
                    type="button"
                    onClick={() => setImageDataUrl('')}
                    className="px-2.5 py-2 rounded-xl text-[var(--status-danger)] hover:bg-red-500/10 cursor-pointer"
                  >
                    حذف
                  </button>
                )}
              </div>
            </div>

            {/* Technical Specs editor */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-secondary)]">مشخصات فنی انعطاف‌پذیر</span>
                <div className="flex items-center gap-2">
                  {SPEC_TEMPLATES[category] && (
                    <button
                      type="button"
                      onClick={() => setTechnicalSpecs(SPEC_TEMPLATES[category])}
                      className="text-[var(--brand-gold)] hover:underline cursor-pointer"
                    >
                      الگوی پیش‌فرض {category}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTechnicalSpecs([...technicalSpecs, { key: '', value: '' }])}
                    className="text-[var(--brand-primary)] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>افزودن ویژگی</span>
                  </button>
                </div>
              </div>
              {technicalSpecs.map((sp, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sp.key}
                    onChange={(e) => {
                      const next = [...technicalSpecs];
                      next[idx] = { ...sp, key: e.target.value };
                      setTechnicalSpecs(next);
                    }}
                    placeholder="عنوان (مثلاً جنس یا گیج)"
                    className="w-1/3 px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  />
                  <input
                    type="text"
                    value={sp.value}
                    onChange={(e) => {
                      const next = [...technicalSpecs];
                      next[idx] = { ...sp, value: e.target.value };
                      setTechnicalSpecs(next);
                    }}
                    placeholder="مقدار (مثلاً ۲۲G آبی)"
                    className="flex-1 px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  />
                  <button
                    type="button"
                    onClick={() => setTechnicalSpecs(technicalSpecs.filter((_, i) => i !== idx))}
                    className="p-1.5 text-[var(--status-danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Variants editor */}
            <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-secondary)]">تنوع سایز / رنگ (Variants)</span>
                <button
                  type="button"
                  onClick={() =>
                    setVariants([
                      ...variants,
                      { id: `var_${Date.now()}_${variants.length}`, label: '', size: '', color: '' },
                    ])
                  }
                  className="text-[var(--brand-primary)] font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن تنوع</span>
                </button>
              </div>
              {variants.map((v, idx) => (
                <div key={v.id} className="grid grid-cols-1 sm:grid-cols-4 gap-1.5 items-center">
                  <input
                    type="text"
                    value={v.label}
                    onChange={(e) => {
                      const next = [...variants];
                      next[idx] = { ...v, label: e.target.value };
                      setVariants(next);
                    }}
                    placeholder="عنوان (مثلاً سایز L)"
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  />
                  <input
                    type="text"
                    value={v.size ?? ''}
                    onChange={(e) => {
                      const next = [...variants];
                      next[idx] = { ...v, size: e.target.value };
                      setVariants(next);
                    }}
                    placeholder="سایز"
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  />
                  <input
                    type="number"
                    min={0}
                    value={v.priceRial ? rialToToman(v.priceRial) : ''}
                    onChange={(e) => {
                      const next = [...variants];
                      const tom = parseInt(e.target.value || '0', 10);
                      next[idx] = { ...v, priceRial: tom > 0 ? tomanToRial(tom) : undefined };
                      setVariants(next);
                    }}
                    placeholder="قیمت تفاوتی (تومان)"
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setVariants(variants.filter((_, i) => i !== idx))}
                    className="justify-self-start p-1.5 text-[var(--status-danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Similar & Substitute products */}
            {otherProducts.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-hairline)]">
                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--text-secondary)]">کالاهای مشابه</div>
                  <div className="max-h-28 overflow-y-auto space-y-1 p-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    {otherProducts.map((op) => (
                      <label key={op.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={similarProductIds.includes(op.id)}
                          onChange={() => toggleProductRelation(op.id, similarProductIds, setSimilarProductIds)}
                        />
                        <span className="truncate">{op.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--text-secondary)]">کالاهای جایگزین (در زمان کسری)</div>
                  <div className="max-h-28 overflow-y-auto space-y-1 p-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    {otherProducts.map((op) => (
                      <label key={op.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={substituteProductIds.includes(op.id)}
                          onChange={() => toggleProductRelation(op.id, substituteProductIds, setSubstituteProductIds)}
                        />
                        <span className="truncate">{op.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Submit Footer */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={busy || name.trim().length < 2}
            className="min-h-[42px] px-6 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs sm:text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'در حال ذخیره...' : isEdit ? 'ذخیره تغییرات کالا' : 'افزودن به کاتالوگ و انبار'}
          </button>
        </div>
      </motion.form>
    </div>
  );
}
