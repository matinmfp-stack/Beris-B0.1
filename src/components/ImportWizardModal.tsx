import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Sparkles, Upload, X } from 'lucide-react';
import { normalizePersianText, toAsciiDigits, toPersianDigits } from '../engine/persian.ts';
import type { Party, Product } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';

export type ImportEntityKind = 'parties' | 'products';

export interface ImportStagePreviewRow {
  rowIndex: number;
  name: string;
  status: 'ready' | 'duplicate' | 'invalid' | 'imported' | 'imported_review_required';
  warnings: string[];
  errors: string[];
}

export interface ImportStageResult {
  batchId: string;
  kind: ImportEntityKind;
  status: 'staged' | 'committed';
  sourceName?: string;
  sourceFormat?: string;
  importedRows?: number;
  reviewRequiredRows?: number;
  createdAtIso?: string;
  committedAtIso?: string | null;
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  previewRows: ImportStagePreviewRow[];
}

export interface ImportBatchHistoryItem {
  batchId: string;
  sourceName: string;
  sourceFormat: string;
  kind: ImportEntityKind;
  status: string;
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  importedRows: number;
  reviewRequiredRows: number;
  createdAtIso: string;
  committedAtIso: string | null;
}

export interface ImportCommitResult {
  batchId: string;
  status: 'committed';
  importedCount: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  reviewRequiredCount: number;
  reviewRows?: Array<{ rowIndex: number; name: string; openingStockQty: number; reason: string[] }>;
  replayed: boolean;
}

interface ImportWizardModalProps {
  open: boolean;
  defaultKind?: ImportEntityKind;
  existingParties: Party[];
  existingProducts: Product[];
  onClose: () => void;
  onOpenHistoricalDocument?: () => void;
  onOpenWorkbookIntelligence?: () => void;
  onImportRows: (
    kind: ImportEntityKind,
    rows: Array<Record<string, unknown>>,
    sourceName: string
  ) => Promise<ImportStageResult>;
  onCommitImport: (batchId: string) => Promise<ImportCommitResult>;
  onListBatches: () => Promise<ImportBatchHistoryItem[]>;
  onGetBatch: (batchId: string) => Promise<ImportStageResult>;
}

function detectDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const candidates = ['\t', '،', ';', ','];
  let best = ',';
  let bestCount = 0;
  for (const delim of candidates) {
    const count = firstLine.split(delim).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function parseCsvLine(line: string, delim: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function guessPartyColumnMap(headers: string[]): { nameCol: number; phoneCol: number; typeCol: number } {
  let nameCol = 0;
  let phoneCol = headers.length > 1 ? 1 : -1;
  let typeCol = headers.length > 2 ? 2 : -1;

  headers.forEach((h, idx) => {
    const n = normalizePersianText(h);
    if (n.includes('نام') || n.includes('مشتری') || n.includes('طرف') || n.includes('name')) nameCol = idx;
    if (n.includes('تلفن') || n.includes('موبایل') || n.includes('شماره') || n.includes('phone')) phoneCol = idx;
    if (n.includes('نوع') || n.includes('گروه') || n.includes('type')) typeCol = idx;
  });
  return { nameCol, phoneCol, typeCol };
}

function guessProductColumnMap(headers: string[]): {
  nameCol: number;
  priceCol: number;
  qtyCol: number;
  unitCol: number;
  skuCol: number;
  costCol: number;
} {
  let nameCol = 0;
  let priceCol = headers.length > 1 ? 1 : -1;
  let qtyCol = headers.length > 2 ? 2 : -1;
  let unitCol = headers.length > 3 ? 3 : -1;
  let skuCol = -1;
  let costCol = -1;

  headers.forEach((h, idx) => {
    const n = normalizePersianText(h);
    const isCostColumn =
      n.includes('بهای') ||
      n.includes('قیمت خرید') ||
      n.includes('هزینه خرید') ||
      n.includes('cost') ||
      n.includes('purchase price') ||
      n.includes('buy price');
    if (n.includes('نام') || n.includes('کالا') || n.includes('شرح') || n.includes('name')) nameCol = idx;
    if (isCostColumn) {
      costCol = idx;
    } else if (n.includes('قیمت') || n.includes('فی') || n.includes('فروش') || n.includes('price')) {
      priceCol = idx;
    }
    if (n.includes('موجودی') || n.includes('تعداد') || n.includes('qty') || n.includes('stock')) qtyCol = idx;
    if (n.includes('واحد') || n.includes('unit')) unitCol = idx;
    if (n.includes('کد') || n.includes('sku')) skuCol = idx;
  });
  return { nameCol, priceCol, qtyCol, unitCol, skuCol, costCol };
}

function parseNumericToken(raw: string): number {
  const ascii = toAsciiDigits(raw || '').replace(/[^\d.-]/g, '');
  const num = Number(ascii);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

export function ImportWizardModal({
  open,
  defaultKind = 'parties',
  existingParties,
  existingProducts,
  onClose,
  onOpenHistoricalDocument,
  onOpenWorkbookIntelligence,
  onImportRows,
  onCommitImport,
  onListBatches,
  onGetBatch,
}: ImportWizardModalProps) {
  const { t } = useI18n();
  const [kind, setKind] = useState<ImportEntityKind>(defaultKind);
  const [rawText, setRawText] = useState('');
  const [hasHeader, setHasHeader] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState('manual-entry.csv');
  const [stagedBatch, setStagedBatch] = useState<ImportStageResult | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState<ImportBatchHistoryItem[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Manual column index overrides (-1 = none)
  const [partyColsOverride, setPartyColsOverride] = useState<{
    nameCol?: number;
    phoneCol?: number;
    typeCol?: number;
  }>({});
  const [productColsOverride, setProductColsOverride] = useState<{
    nameCol?: number;
    priceCol?: number;
    qtyCol?: number;
    unitCol?: number;
    skuCol?: number;
    costCol?: number;
  }>({});

  const parsedGrid = useMemo(() => {
    const lines = rawText
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return { headers: [] as string[], dataRows: [] as string[][] };
    const delim = detectDelimiter(rawText);
    const allRows = lines.map((l) => parseCsvLine(l, delim));
    const maxCols = Math.max(...allRows.map((r) => r.length));
    const firstRow = allRows[0] ?? [];
    const headers = hasHeader
      ? firstRow.map((c, idx) => c || `ستون ${toPersianDigits(idx + 1)}`)
      : Array.from({ length: maxCols }, (_, idx) => `ستون ${toPersianDigits(idx + 1)}`);
    const dataRows = hasHeader ? allRows.slice(1) : allRows;
    return { headers, dataRows };
  }, [rawText, hasHeader]);

  const partyMapping = useMemo(() => {
    const guessed = guessPartyColumnMap(parsedGrid.headers);
    return {
      nameCol: partyColsOverride.nameCol ?? guessed.nameCol,
      phoneCol: partyColsOverride.phoneCol ?? guessed.phoneCol,
      typeCol: partyColsOverride.typeCol ?? guessed.typeCol,
    };
  }, [parsedGrid.headers, partyColsOverride]);

  const productMapping = useMemo(() => {
    const guessed = guessProductColumnMap(parsedGrid.headers);
    return {
      nameCol: productColsOverride.nameCol ?? guessed.nameCol,
      priceCol: productColsOverride.priceCol ?? guessed.priceCol,
      qtyCol: productColsOverride.qtyCol ?? guessed.qtyCol,
      unitCol: productColsOverride.unitCol ?? guessed.unitCol,
      skuCol: productColsOverride.skuCol ?? guessed.skuCol,
      costCol: productColsOverride.costCol ?? guessed.costCol,
    };
  }, [parsedGrid.headers, productColsOverride]);

  const previewRows = useMemo(() => {
    const existingPartyNames = new Set(existingParties.map((p) => normalizePersianText(p.name)));
    const existingPartyPhones = new Set(
      existingParties.map((p) => toAsciiDigits(p.phone).replace(/\D/g, '')).filter((d) => d.length >= 7)
    );
    const existingProductNames = new Set(existingProducts.map((p) => normalizePersianText(p.name)));
    const existingProductSkus = new Set(
      existingProducts.map((p) => p.sku.trim().toLowerCase()).filter(Boolean)
    );

    if (kind === 'parties') {
      return parsedGrid.dataRows
        .map((cols, idx) => {
          const name = (cols[partyMapping.nameCol] ?? '').trim();
          const phone = partyMapping.phoneCol >= 0 ? toAsciiDigits(cols[partyMapping.phoneCol] ?? '').trim() : '';
          const typeRaw = partyMapping.typeCol >= 0 ? normalizePersianText(cols[partyMapping.typeCol] ?? '') : '';
          const partyType =
            typeRaw.includes('تامین') || typeRaw.includes('فروشنده') || typeRaw.includes('supplier')
              ? 'supplier'
              : 'customer';
          const cleanDigits = phone.replace(/\D/g, '');
          const isDuplicate =
            (name.length > 0 && existingPartyNames.has(normalizePersianText(name))) ||
            (cleanDigits.length >= 7 && existingPartyPhones.has(cleanDigits));
          return {
            rowIndex: idx + 1,
            name,
            phone,
            type: partyType,
            isDuplicate,
            isValid: name.length >= 2,
          };
        })
        ;
    }

    return parsedGrid.dataRows
      .map((cols, idx) => {
        const name = (cols[productMapping.nameCol] ?? '').trim();
        const unitPriceToman =
          productMapping.priceCol >= 0 ? parseNumericToken(cols[productMapping.priceCol] ?? '') : 0;
        const stockQty =
          productMapping.qtyCol >= 0 ? parseNumericToken(cols[productMapping.qtyCol] ?? '') : 0;
        const unit =
          (productMapping.unitCol >= 0 ? (cols[productMapping.unitCol] ?? '').trim() : '') || 'عدد';
        const sku = productMapping.skuCol >= 0 ? (cols[productMapping.skuCol] ?? '').trim() : '';
        const costPriceToman =
          productMapping.costCol >= 0 ? parseNumericToken(cols[productMapping.costCol] ?? '') : null;
        const isDuplicate =
          (name.length > 0 && existingProductNames.has(normalizePersianText(name))) ||
          (sku.length > 0 && existingProductSkus.has(sku.toLowerCase()));
        return {
          rowIndex: idx + 1,
          name,
          sku,
          unitPriceToman,
          unitPriceRial: unitPriceToman * 10,
          costPriceToman,
          costPriceRial: costPriceToman === null ? null : costPriceToman * 10,
          stockQty,
          unit,
          isDuplicate,
          isValid: name.length >= 2,
        };
      })
  }, [kind, parsedGrid.dataRows, partyMapping, productMapping, existingParties, existingProducts]);

  // Preserve every parsed source row for server-side validation and provenance.
  // Client preview is advisory; it never decides which source rows disappear.
  const rowsToSubmit = previewRows;
  const duplicateCount = previewRows.filter((r) => r.isDuplicate).length;

  if (!open) return null;

  const handleFilePick = async (file: File) => {
    setErrorMsg(null);
    setStagedBatch(null);
    setSourceName(file.name || 'uploaded-file.csv');
    try {
      const text = await file.text();
      setRawText(text);
    } catch {
      setErrorMsg(t('خواندن فایل ناموفق بود. لطفاً خروجی CSV (UTF-8) انتخاب کنید.', 'Could not read file.'));
    }
  };

  const handleConfirmImport = async () => {
    if (rowsToSubmit.length === 0 || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const payload = rowsToSubmit.map((r) => {
        if ('phone' in r) {
          return { name: r.name, phone: r.phone, type: r.type };
        }
        return {
          name: r.name,
          sku: r.sku || undefined,
          unitPriceRial: r.unitPriceRial,
          costPriceRial: r.costPriceRial,
          stockQty: r.stockQty,
          unit: r.unit,
        };
      });
      const staged = await onImportRows(kind, payload, sourceName);
      setStagedBatch(staged);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در ورود داده‌ها', 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!stagedBatch || busy || stagedBatch.readyRows === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onCommitImport(stagedBatch.batchId);
      setRawText('');
      setStagedBatch(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ثبت قطعی بسته ورود ناموفق بود.', 'Import commit failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleLoadHistory = async () => {
    setHistoryBusy(true);
    setErrorMsg(null);
    try {
      const batches = await onListBatches();
      setHistoryRows(batches);
      setHistoryOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'بازیابی تاریخچه ورود ناموفق بود.');
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleOpenHistoryBatch = async (batchId: string) => {
    setHistoryBusy(true);
    setErrorMsg(null);
    try {
      const batch = await onGetBatch(batchId);
      setSourceName(batch.sourceName ?? batch.batchId);
      setStagedBatch(batch);
      setHistoryOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'بازیابی جزئیات بسته ورود ناموفق بود.');
    } finally {
      setHistoryBusy(false);
    }
  };

  if (historyOpen) {
    return (
      <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
        <div className="soft-card w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">تاریخچه ورود داده</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">بسته‌های ذخیره‌شده در همین سازمان</p>
            </div>
            <button type="button" onClick={() => setHistoryOpen(false)} aria-label="بازگشت" className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <div className="p-5 overflow-y-auto space-y-2 text-xs">
            {historyRows.length === 0 && (
              <div className="p-5 rounded-xl bg-[var(--bg-canvas)] text-center text-[var(--text-secondary)]">هنوز بسته ورودی برای این حساب ثبت نشده است.</div>
            )}
            {historyRows.map((batch) => (
              <button
                key={batch.batchId}
                type="button"
                disabled={historyBusy}
                onClick={() => handleOpenHistoryBatch(batch.batchId)}
                className="w-full p-3 rounded-xl border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40 bg-[var(--bg-canvas)] text-start flex items-center justify-between gap-3 disabled:opacity-50"
              >
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold truncate">{batch.sourceName || batch.batchId}</div>
                  <div className="text-[var(--text-secondary)]">{batch.kind === 'parties' ? 'طرف‌حساب‌ها' : 'کالاها'} · {toPersianDigits(batch.totalRows)} ردیف · {new Date(batch.createdAtIso).toLocaleString('fa-IR')}</div>
                </div>
                <div className="shrink-0 text-end">
                  <div className={batch.status === 'committed' ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'}>
                    {batch.status === 'committed' ? 'ثبت‌شده' : 'در انتظار ثبت'}
                  </div>
                  <div className="text-[var(--text-secondary)]">{toPersianDigits(batch.importedRows)} ثبت قطعی</div>
                </div>
              </button>
            ))}
            {errorMsg && <div className="text-[var(--status-danger)]">{errorMsg}</div>}
          </div>
          <div className="px-5 py-3 border-t border-[var(--border-hairline)] flex justify-between items-center">
            <button type="button" onClick={() => setHistoryOpen(false)} className="min-h-[38px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs">بازگشت</button>
            <button type="button" disabled={historyBusy} onClick={handleLoadHistory} className="min-h-[38px] px-4 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs disabled:opacity-50">
              {historyBusy ? 'در حال بارگذاری...' : 'به‌روزرسانی'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (stagedBatch) {
    const statusLabel = (status: ImportStagePreviewRow['status']) => {
      if (status === 'ready') return 'آماده';
      if (status === 'duplicate') return 'تکراری';
      if (status === 'invalid') return 'نامعتبر';
      if (status === 'imported_review_required') return 'ثبت‌شده، نیازمند بررسی';
      return 'ثبت‌شده';
    };
    return (
      <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
        <div className="soft-card w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">بازبینی نهایی سمت سرور</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                {stagedBatch.batchId} · {sourceName}
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="بستن" className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-5 overflow-y-auto space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'کل ردیف‌ها', value: stagedBatch.totalRows },
                { label: 'آماده ثبت', value: stagedBatch.readyRows },
                { label: 'تکراری', value: stagedBatch.duplicateRows },
                { label: 'نامعتبر', value: stagedBatch.invalidRows },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--text-secondary)]">{item.label}</div>
                  <div className="text-xl font-bold tabular-nums mt-1">{toPersianDigits(item.value)}</div>
                </div>
              ))}
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              فقط ردیف‌های آماده ثبت می‌شوند. تکراری‌ها و موارد نامعتبر وارد اطلاعات اصلی نمی‌شوند. موجودی اولیه کالاها مستقیماً ثبت نمی‌شود و برای افتتاحیه انبار به بررسی جداگانه نیاز دارد.
            </p>
            <div className="rounded-2xl border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
              {stagedBatch.previewRows.slice(0, 60).map((row) => (
                <div key={row.rowIndex} className="p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold min-w-0 truncate">{toPersianDigits(row.rowIndex)} · {row.name || 'بدون نام'}</span>
                    <span className={row.status === 'ready' ? 'text-[var(--status-success)]' : row.status === 'duplicate' ? 'text-[var(--brand-gold)]' : 'text-[var(--status-danger)]'}>
                      {statusLabel(row.status)}
                    </span>
                  </div>
                  {row.warnings.length > 0 && <div className="text-[var(--status-warning)]">{row.warnings.join(' · ')}</div>}
                  {row.errors.length > 0 && <div className="text-[var(--status-danger)]">{row.errors.join(' · ')}</div>}
                </div>
              ))}
              {stagedBatch.previewRows.length > 60 && (
                <div className="p-3 text-[var(--text-secondary)]">۶۰ ردیف اول نمایش داده شده‌اند. همه ردیف‌ها و منشأ آن‌ها در بسته ورود ذخیره شده است.</div>
              )}
            </div>
            {errorMsg && <div className="text-[var(--status-danger)] font-medium">{errorMsg}</div>}
          </div>
          <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
            <button type="button" disabled={busy} onClick={() => { setStagedBatch(null); setErrorMsg(null); }} className="min-h-[40px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer disabled:opacity-40">
              بازگشت و اصلاح فایل
            </button>
            {stagedBatch.status === 'committed' ? (
              <div className="text-[var(--status-success)] text-xs font-semibold">این بسته قبلاً ثبت قطعی شده است.</div>
            ) : (
              <button type="button" disabled={busy || stagedBatch.readyRows === 0} onClick={handleCommitImport} className="min-h-[40px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer">
                {busy ? 'در حال ثبت قطعی...' : `ثبت قطعی ${toPersianDigits(stagedBatch.readyRows)} ردیف آماده`}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="soft-card w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-[var(--brand-gold)]" />
            <div>
              <h2 className="text-base font-bold">{t('ویزارد هوشمند ورود اکسل / CSV', 'Smart CSV Import Wizard')}</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {t('تشخیص خودکار ستون‌ها، تبدیل اعداد فارسی و اعتبارسنجی سمت سرور', 'Auto column mapping, Persian digit normalization & server validation')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
          {onOpenHistoricalDocument && (
            <button
              type="button"
              onClick={onOpenHistoricalDocument}
              className="min-h-[34px] px-3 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              خواندن PDF و سند قدیمی با AI
            </button>
          )}
          {onOpenWorkbookIntelligence && (
            <button
              type="button"
              onClick={onOpenWorkbookIntelligence}
              className="min-h-[34px] px-3 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              تحلیل ساختار Excel با AI
            </button>
          )}
          <button type="button" onClick={handleLoadHistory} disabled={historyBusy} className="min-h-[34px] px-3 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] cursor-pointer disabled:opacity-50">
            تاریخچه ورود
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('بستن', 'Close')}
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Step 1: Kind & Upload */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
              <button
                type="button"
                onClick={() => {
                  setKind('parties');
                  setPartyColsOverride({});
                }}
                className={`px-3.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                  kind === 'parties' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                }`}
              >
                {t('فهرست مشتریان و تأمین‌کنندگان', 'Parties (Customers & Suppliers)')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setKind('products');
                  setProductColsOverride({});
                }}
                className={`px-3.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                  kind === 'products' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                }`}
              >
                {t('فهرست کالاهای انبار', 'Inventory Products')}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--brand-primary)] font-medium cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                <span>{t('انتخاب فایل CSV / TXT', 'Choose CSV / TXT File')}</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.tsv,.txt,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFilePick(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          <textarea
            rows={4}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={
              kind === 'parties'
                ? 'نام، تلفن، نوع\nآقای حسینی، ۰۹۱۲۳۳۳۴۴۵۵، مشتری\nپخش البرز، ۰۲۱۸۸۷۷۶۶۵۵، تامین'
                : 'نام کالا، قیمت فروش (تومان)، موجودی، واحد\nچای لاهیجان، ۴۵۰۰۰۰، ۲۵، بسته\nبرنج هاشمی، ۹۸۰۰۰۰، ۱۰، کیسه'
            }
            className="w-full p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => setHasHeader(e.target.checked)}
              />
              <span>{t('ردیف اول سرستون است', 'First row is header')}</span>
            </label>
            <span className="text-[var(--text-secondary)]">
              {toPersianDigits(duplicateCount)} مورد مشابه در پیش‌نمایش محلی؛ بررسی نهایی تکراری‌ها در سرور انجام می‌شود.
            </span>
          </div>

          {/* Step 2: Column Mapping */}
          {parsedGrid.headers.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2.5">
              <div className="font-semibold">{t('تطبیق ستون‌ها', 'Column Mapping')}</div>
              {kind === 'parties' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">ستون نام</span>
                    <select
                      value={partyMapping.nameCol}
                      onChange={(e) =>
                        setPartyColsOverride((prev) => ({ ...prev, nameCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">ستون تلفن</span>
                    <select
                      value={partyMapping.phoneCol}
                      onChange={(e) =>
                        setPartyColsOverride((prev) => ({ ...prev, phoneCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>ندارد</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">ستون نوع (مشتری/تامین)</span>
                    <select
                      value={partyMapping.typeCol}
                      onChange={(e) =>
                        setPartyColsOverride((prev) => ({ ...prev, typeCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>پیش‌فرض (مشتری)</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">ستون نام کالا</span>
                    <select
                      value={productMapping.nameCol}
                      onChange={(e) =>
                        setProductColsOverride((prev) => ({ ...prev, nameCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">قیمت فروش (تومان)</span>
                    <select
                      value={productMapping.priceCol}
                      onChange={(e) =>
                        setProductColsOverride((prev) => ({ ...prev, priceCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>صفر</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">موجودی اولیه</span>
                    <select
                      value={productMapping.qtyCol}
                      onChange={(e) =>
                        setProductColsOverride((prev) => ({ ...prev, qtyCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>صفر</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">بهای خرید/تمام‌شده (تومان)</span>
                    <select
                      value={productMapping.costCol}
                      onChange={(e) =>
                        setProductColsOverride((prev) => ({ ...prev, costCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>در فایل نیست</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">واحد</span>
                    <select
                      value={productMapping.unitCol}
                      onChange={(e) =>
                        setProductColsOverride((prev) => ({ ...prev, unitCol: Number(e.target.value) }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <option value={-1}>پیش‌فرض (عدد)</option>
                      {parsedGrid.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Step 3: Validation Preview Table */}
          {previewRows.length > 0 && (
            <div className="border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
              <div className="px-3.5 py-2 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)] flex items-center justify-between font-semibold">
                <span>
                  پیش‌نمایش ({toPersianDigits(previewRows.length)} ردیف) · آماده ثبت: {toPersianDigits(rowsToSubmit.length)}
                </span>
                {duplicateCount > 0 && (
                  <span className="text-[var(--brand-gold)] flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{toPersianDigits(duplicateCount)} مورد مشابه رکوردهای موجود</span>
                  </span>
                )}
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                {previewRows.slice(0, 30).map((row) => (
                  <div key={row.rowIndex} className="px-3.5 py-2 flex items-center justify-between gap-2 tabular-nums">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold">{row.name || '—'}</span>
                      {'phone' in row ? (
                        <span className="text-[var(--text-secondary)]">
                          {' '}· {toPersianDigits(row.phone || 'بدون تلفن')} · {row.type === 'supplier' ? 'تأمین‌کننده' : 'مشتری'}
                        </span>
                      ) : (
                        <span className="text-[var(--text-secondary)]">
                          {' '}· فروش {toPersianDigits(row.unitPriceToman)} تومان · بهای {row.costPriceToman === null ? 'نامشخص' : `${toPersianDigits(row.costPriceToman)} تومان`} · {toPersianDigits(row.stockQty)} {row.unit}
                        </span>
                      )}
                    </div>
                    <div className="shrink-0">
                      {!row.isValid ? (
                        <span className="text-[var(--status-danger)]">نامعتبر</span>
                      ) : row.isDuplicate ? (
                        <span className="text-[var(--brand-gold)]">
                          تکراری؛ بررسی نهایی در سرور
                        </span>
                      ) : (
                        <span className="text-[var(--status-success)] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>آماده</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {errorMsg && <div className="text-[var(--status-danger)] font-medium">{errorMsg}</div>}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {toPersianDigits(rowsToSubmit.length)} ردیف منبع برای اعتبارسنجی سرور آماده است
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
            >
              {t('انصراف', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={busy || rowsToSubmit.length === 0}
              onClick={handleConfirmImport}
              className="min-h-[38px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              {busy ? 'در حال آماده‌سازی...' : 'اعتبارسنجی نهایی و پیش‌نمایش سرور'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
