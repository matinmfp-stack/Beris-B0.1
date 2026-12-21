import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSearch,
  FileSpreadsheet,
  FileText,
  History,
  LoaderCircle,
  Sparkles,
  Upload,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import { useI18n } from '../i18n/index.tsx';
import { prepareUploadDocumentDataUrl } from '../lib/imageUpload.ts';
import type {
  HistoricalDocumentAnalysis,
  HistoricalDocumentKind,
  HistoricalDocumentRecord,
} from '../types/historicalDocument.ts';
import { GlassCard, GlassSheet } from './os/GlassPrimitives.tsx';

interface StagedImportResult {
  batchId: string;
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  previewRows: Array<{ rowIndex: number; name: string; status: string; warnings: string[]; errors: string[] }>;
  committed?: boolean;
}

interface CommitImportResult {
  importedCount: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  reviewRequiredCount: number;
}

interface HistoricalDocumentItem {
  intakeId: string;
  sourceName: string;
  createdAtIso: string;
  analysis: HistoricalDocumentAnalysis;
  previewDataUrl?: string;
  fileDataUrl?: string;
  staged?: StagedImportResult;
}

interface Props {
  open: boolean;
  token: string | null;
  isOffline: boolean;
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
  onError: (message: string) => void;
  onQueueInvoiceReview: (fileDataUrl: string, sourceName: string) => Promise<void>;
}

const KIND_LABELS: Record<HistoricalDocumentKind, string> = {
  party_list: 'فهرست مشتریان و تأمین‌کنندگان',
  product_catalog: 'کاتالوگ کالا و موجودی',
  bank_statement: 'گردش حساب بانکی',
  customer_ledger: 'دفتر حساب مشتری',
  supplier_ledger: 'دفتر حساب تأمین‌کننده',
  sales_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  check: 'سند چک',
  mixed: 'سند ترکیبی',
  unknown: 'نوع سند نامشخص',
};

const FIELD_LABELS: Record<string, string> = {
  name: 'نام',
  description: 'شرح',
  phone: 'تلفن',
  nationalOrEconomicId: 'شناسه ملی/اقتصادی',
  partyType: 'نوع طرف‌حساب',
  sku: 'کد کالا',
  unit: 'واحد',
  quantity: 'تعداد',
  unitPriceRaw: 'قیمت فروش خام',
  costPriceRaw: 'بهای خرید خام',
  amountRaw: 'مبلغ خام',
  currency: 'واحد پول',
  direction: 'جهت',
  dateIso: 'تاریخ',
  referenceNumber: 'شماره مرجع',
  runningBalanceRaw: 'مانده چاپ‌شده',
};

const currencyLabel = (currency: HistoricalDocumentRecord['currency']) =>
  currency === 'rial' ? 'ریال' : currency === 'toman' ? 'تومان' : 'واحد نامشخص';

function confidenceLabel(value: number): string {
  return `${toPersianDigits(Math.round(Math.max(0, Math.min(1, value)) * 100))}٪`;
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+@-]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadRecordsCsv(item: HistoricalDocumentItem): void {
  const headers = [
    'rowIndex','pageNumber','recordType','name','description','phone','nationalOrEconomicId',
    'partyType','sku','unit','quantity','unitPriceRaw','costPriceRaw','amountRaw','currency',
    'unitPriceRial','costPriceRial','amountRial','direction','dateIso','referenceNumber',
    'runningBalanceRaw','confidence',
  ];
  const lines = [
    headers.map(csvCell).join(','),
    ...item.analysis.records.map((record) => headers.map((key) => csvCell(record[key as keyof HistoricalDocumentRecord])).join(',')),
  ];
  const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${item.sourceName.replace(/\.[^.]+$/, '')}-beris-extract.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function recordDisplayName(record: HistoricalDocumentRecord): string {
  return record.name || record.description || record.referenceNumber || `ردیف ${record.rowIndex}`;
}

export function HistoricalDocumentIntakeModal({
  open,
  token,
  isOffline,
  onClose,
  onSuccess,
  onError,
  onQueueInvoiceReview,
}: Props) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<HistoricalDocumentItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<Array<{
    id: string;
    label: string;
    bankName: string;
    ibanOrNumber: string;
    active: boolean;
  }>>([]);
  const [bankAccountId, setBankAccountId] = useState('');
  const [bankAccountsLoading, setBankAccountsLoading] = useState(false);
  const [bankAccountsError, setBankAccountsError] = useState<string | null>(null);
  const [editedRecordsByIntakeId, setEditedRecordsByIntakeId] = useState<
    Record<string, HistoricalDocumentRecord[]>
  >({});

  const selected = items.find((item) => item.intakeId === selectedId) ?? items[0] ?? null;
  const activeRecords = useMemo(
    () => selected ? editedRecordsByIntakeId[selected.intakeId] ?? selected.analysis.records : [],
    [selected, editedRecordsByIntakeId]
  );

  const recordKey = (record: HistoricalDocumentRecord) =>
    `${record.rowIndex}:${record.pageNumber ?? 0}:${record.recordType}:${record.referenceNumber}`;

  const updateRecordField = (
    record: HistoricalDocumentRecord,
    field: keyof HistoricalDocumentRecord,
    rawValue: string
  ) => {
    if (!selected || selected.staged || stageBusy || commitBusy) return;
    const numericFields = new Set([
      'quantity','unitPriceRaw','costPriceRaw','amountRaw','runningBalanceRaw',
    ]);
    let value: unknown = rawValue;
    if (numericFields.has(String(field))) {
      value = rawValue.trim() === '' ? null : Number(rawValue);
      if (value !== null && (!Number.isSafeInteger(value) || !Number.isFinite(value))) {
        setError(t('مقدار عددی باید یک عدد صحیح معتبر باشد.', 'Enter a valid whole number.'));
        return;
      }
    }

    setEditedRecordsByIntakeId((previous) => {
      const source = previous[selected.intakeId] ?? selected.analysis.records;
      return {
        ...previous,
        [selected.intakeId]: source.map((item) => {
          if (recordKey(item) !== recordKey(record)) return item;
          const next = {
            ...item,
            [field]: value,
            manuallyEditedFields: Array.from(new Set([...(item.manuallyEditedFields ?? []), String(field)])),
            warnings: item.warnings.includes('یک یا چند فیلد به‌صورت دستی توسط کاربر اصلاح شده است.')
              ? item.warnings
              : [...item.warnings, 'یک یا چند فیلد به‌صورت دستی توسط کاربر اصلاح شده است.'],
          } as HistoricalDocumentRecord;
          if (field === 'currency' || field === 'unitPriceRaw' || field === 'costPriceRaw' || field === 'amountRaw') {
            const currency = next.currency;
            const toRial = (amount: number | null) => {
              if (amount === null || currency === 'unknown') return null;
              if (currency === 'rial') return amount;
              return Number.isSafeInteger(amount * 10) ? amount * 10 : null;
            };
            next.unitPriceRial = toRial(next.unitPriceRaw);
            next.costPriceRial = toRial(next.costPriceRaw);
            next.amountRial = toRial(next.amountRaw);
          }
          return next;
        }),
      };
    });
    setError(null);
  };

  useEffect(() => {
    if (!open || !token || isOffline) return;
    let active = true;
    setHistoryLoading(true);
    void fetch('/api/ai/historical-documents', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'دریافت تاریخچه تحلیل اسناد ناموفق بود.');
        return payload as { documents?: Array<{ intakeId: string; sourceName: string; createdAtIso: string; analysis: HistoricalDocumentAnalysis }> };
      })
      .then((payload) => {
        if (!active) return;
        const previous: HistoricalDocumentItem[] = (payload.documents ?? []).map((document) => ({
          intakeId: document.intakeId,
          sourceName: document.sourceName,
          createdAtIso: document.createdAtIso,
          analysis: document.analysis,
        }));
        setItems((current) => {
          const currentIds = new Set(current.map((item) => item.intakeId));
          return [...current, ...previous.filter((item) => !currentIds.has(item.intakeId))];
        });
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'تاریخچه اسناد دریافت نشد.');
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, token, isOffline]);

  const selectedDocumentKind = selected?.analysis.documentKind ?? 'unknown';
  // Legacy history records have no flag; 150 rows still conservatively means the cap may have truncated them.
  const selectedMayBeTruncated = Boolean(
    selected && (selected.analysis.mayBeTruncated || selected.analysis.records.length >= 150)
  );

  useEffect(() => {
    if (!open || !token || isOffline || selectedDocumentKind !== 'bank_statement') {
      setBankAccounts([]);
      setBankAccountId('');
      setBankAccountsError(null);
      return;
    }

    let active = true;
    setBankAccountsLoading(true);
    setBankAccountsError(null);
    void fetch('/api/enterprise/treasury', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'دریافت حساب‌های بانکی مجاز نبود.');
        return payload as {
          accounts?: Array<{ id: string; label: string; bankName: string; ibanOrNumber: string; active: boolean }>;
        };
      })
      .then((payload) => {
        if (!active) return;
        const available = (payload.accounts ?? []).filter((account) => account.active && account.id);
        setBankAccounts(available);
        setBankAccountId((current) =>
          current && available.some((account) => account.id === current)
            ? current
            : available[0]?.id ?? ''
        );
        if (available.length === 0) setBankAccountsError('برای ورود گردش بانکی، ابتدا یک حساب بانکی فعال در خزانه تعریف کنید.');
      })
      .catch((err) => {
        if (active) {
          setBankAccounts([]);
          setBankAccountId('');
          setBankAccountsError(err instanceof Error ? err.message : 'دریافت حساب‌های بانکی ناموفق بود.');
        }
      })
      .finally(() => {
        if (active) setBankAccountsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, token, isOffline, selectedId, selectedDocumentKind]);

  const eligibleRecords = useMemo(
    () =>
      activeRecords.filter((record) =>
        record.recordType === 'party' ||
        record.recordType === 'product' ||
        record.recordType === 'bank_transaction'
      ),
    [activeRecords]
  );

  const canStageParties =
    !selectedMayBeTruncated &&
    selected?.analysis.documentKind === 'party_list' &&
    eligibleRecords.length === activeRecords.length &&
    eligibleRecords.length > 0 &&
    eligibleRecords.every((record) =>
      record.recordType === 'party' &&
      record.name.trim().length >= 2 &&
      record.partyType !== 'unknown'
    );

  const canStageProducts =
    !selectedMayBeTruncated &&
    selected?.analysis.documentKind === 'product_catalog' &&
    eligibleRecords.length === activeRecords.length &&
    eligibleRecords.length > 0 &&
    eligibleRecords.every((record) =>
      record.recordType === 'product' &&
      record.name.trim().length >= 2 &&
      record.unitPriceRial !== null &&
      Number.isSafeInteger(record.unitPriceRial)
    );

  const canStageBankStatements =
    !selectedMayBeTruncated &&
    selectedDocumentKind === 'bank_statement' &&
    Boolean(bankAccountId) &&
    eligibleRecords.length === activeRecords.length &&
    eligibleRecords.length > 0 &&
    eligibleRecords.every((record) =>
      record.recordType === 'bank_transaction' &&
      /^\d{4}-\d{2}-\d{2}$/.test(record.dateIso) &&
      record.amountRial !== null &&
      Number.isSafeInteger(record.amountRial) &&
      Math.abs(record.amountRial) > 0 &&
      ['in', 'out', 'debit', 'credit'].includes(record.direction)
    );

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (files.length > 3) {
      setError(t('در هر نوبت حداکثر ۳ سند انتخاب کنید تا بررسی هرکدام دقیق و قابل پیگیری بماند.', 'Choose up to 3 documents at a time so each analysis stays reviewable.'));
      event.target.value = '';
      return;
    }
    if (!token || isOffline) {
      setError(t('برای تشخیص سند با هوش مصنوعی باید آنلاین و وارد حساب مالک یا حسابدار باشید.', 'AI document analysis requires an online owner or accountant session.'));
      event.target.value = '';
      return;
    }

    setError(null);
    setLoading(true);
    setProgress({ current: 0, total: files.length, name: '' });
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      setProgress({ current: index + 1, total: files.length, name: file.name });
      try {
        if (file.size > 6 * 1024 * 1024) {
          throw new Error('حجم هر فایل باید حداکثر ۶ مگابایت باشد.');
        }
        const fileDataUrl = await prepareUploadDocumentDataUrl(file, { maxDimension: 1800, quality: 0.88 });
        const response = await fetch('/api/ai/historical-documents/analyze', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fileDataUrl, sourceName: file.name }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'تحلیل سند انجام نشد.');
        const result = payload as {
          intakeId: string;
          sourceName: string;
          createdAtIso: string;
          analysis: HistoricalDocumentAnalysis;
        };
        const item: HistoricalDocumentItem = {
          ...result,
          // Keep the original only in this component's live memory for side-by-side verification.
          // The server persists the extraction JSON and source hash, never the uploaded bytes.
          previewDataUrl: fileDataUrl,
          fileDataUrl:
            result.analysis.documentKind === 'sales_invoice' || result.analysis.documentKind === 'purchase_invoice'
              ? fileDataUrl
              : undefined,
        };
        setItems((current) => [item, ...current.filter((old) => old.intakeId !== item.intakeId)]);
        setSelectedId(item.intakeId);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'خطای نامشخص در خواندن سند.';
        setError((current) => current ? `${current}\n${file.name}: ${message}` : `${file.name}: ${message}`);
      }
    }
    setLoading(false);
    setProgress(null);
    event.target.value = '';
  };

  const handleStage = async () => {
    if (!selected || !token || isOffline || stageBusy) return;
    let kind: 'parties' | 'products' | 'bank_statements';
    let rows: Array<Record<string, unknown>>;
    let endpoint = '/api/onboarding/import/prepare';
    if (canStageParties) {
      kind = 'parties';
      rows = eligibleRecords.map((record) => ({
        name: record.name,
        phone: record.phone,
        nationalOrEconomicId: record.nationalOrEconomicId,
        type: record.partyType === 'supplier' || record.partyType === 'both' ? record.partyType : 'customer',
      }));
    } else if (canStageProducts) {
      kind = 'products';
      rows = eligibleRecords.map((record) => ({
        name: record.name,
        sku: record.sku,
        unit: record.unit || 'عدد',
        unitPriceRial: record.unitPriceRial,
        costPriceRial: record.costPriceRial,
        stockQty: record.quantity ?? 0,
      }));
    } else if (canStageBankStatements) {
      kind = 'bank_statements';
      endpoint = '/api/enterprise/treasury/statements/prepare';
      rows = eligibleRecords.map((record) => ({
        bankAccountId,
        txDateIso: record.dateIso,
        direction: record.direction === 'debit' ? 'out' : record.direction === 'credit' ? 'in' : record.direction,
        amountRial: Math.abs(record.amountRial ?? 0),
        referenceNumber: record.referenceNumber,
        counterpartyName: record.name,
        description: record.description,
      }));
    } else {
      return;
    }

    setStageBusy(true);
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `hdi-stage-${selected.intakeId}`,
        },
        body: JSON.stringify({
          kind,
          rows,
          sourceName: selected.sourceName,
          sourceFormat: 'ai-historical-document',
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'آماده‌سازی ورود اطلاعات انجام نشد.');
      const stage = payload as StagedImportResult;
      if (!stage.batchId) throw new Error('بسته بررسی سمت سرور ایجاد نشد.');
      setItems((current) => current.map((item) => item.intakeId === selected.intakeId ? { ...item, staged: stage } : item));
      await onSuccess(t(`${toPersianDigits(stage.readyRows)} ردیف برای بازبینی آماده شد؛ هنوز اطلاعات اصلی تغییر نکرده است.`, `${stage.readyRows} rows staged for review. No business data has changed yet.`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'آماده‌سازی ورود اطلاعات ناموفق بود.');
    } finally {
      setStageBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!selected?.staged || !token || isOffline || commitBusy || selected.staged.readyRows <= 0) return;
    setCommitBusy(true);
    setError(null);
    try {
      const commitUrl = selected.analysis.documentKind === 'bank_statement'
        ? `/api/enterprise/treasury/statements/batches/${encodeURIComponent(selected.staged.batchId)}/commit`
        : `/api/onboarding/import/${encodeURIComponent(selected.staged.batchId)}/commit`;
      const response = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `hdi-commit-${selected.staged.batchId}`,
        },
        body: JSON.stringify({}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'ثبت قطعی اطلاعات ناموفق بود.');
      const result = payload as CommitImportResult;
      await onSuccess(
        t(
          `${toPersianDigits(result.importedCount)} ردیف ثبت شد؛ ${toPersianDigits(result.duplicatesSkipped)} تکراری و ${toPersianDigits(result.invalidSkipped)} نامعتبر رد شد.`,
          `${result.importedCount} rows imported; ${result.duplicatesSkipped} duplicates and ${result.invalidSkipped} invalid rows skipped.`
        )
      );
      setItems((current) => current.map((item) =>
        item.intakeId === selected.intakeId
          ? { ...item, staged: { ...item.staged!, readyRows: 0, committed: true } }
          : item
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت قطعی اطلاعات انجام نشد.');
    } finally {
      setCommitBusy(false);
    }
  };

  const handleQueueInvoice = async () => {
    if (!selected?.fileDataUrl || invoiceBusy) return;
    setInvoiceBusy(true);
    try {
      await onQueueInvoiceReview(selected.fileDataUrl, selected.sourceName);
      await onSuccess(t('فاکتور به صف بررسی OCR منتقل شد؛ هیچ ثبت مالی بدون تأیید انجام نمی‌شود.', 'Invoice sent to OCR review. No financial posting happens without approval.'));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ارسال به صف بررسی فاکتور ناموفق بود.');
    } finally {
      setInvoiceBusy(false);
    }
  };

  if (!open) return null;

  return (
    <GlassSheet
      open={open}
      title={t('هوش مصنوعی مدارک قدیمی', 'Historical document intelligence')}
      subtitle={t('فایل PDF، عکس یا اسکن را بدهید تا نوع سند و ردیف‌های آن با میزان اطمینان استخراج شود.', 'Upload a PDF, photo, or scan to identify the document and extract rows with field confidence.')}
      onClose={() => {
        if (!loading && !stageBusy && !commitBusy && !invoiceBusy) onClose();
      }}
      maxWidthClass="max-w-[920px]"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="text-[11px] text-[var(--text-secondary)]">
            {selected ? `${toPersianDigits(selected.analysis.records.length)} ردیف · ${confidenceLabel(selected.analysis.overallConfidence)} اطمینان کلی` : t('هنوز سندی تحلیل نشده است.', 'No document analyzed yet.')}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={loading || stageBusy || commitBusy || invoiceBusy}
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] disabled:opacity-50"
            >
              {t('بستن', 'Close')}
            </button>
            {selected?.staged && selected.staged.readyRows > 0 && (
              <button
                type="button"
                disabled={commitBusy}
                onClick={() => void handleCommit()}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-50"
              >
                {commitBusy ? t('در حال ثبت…', 'Saving…') : t('تأیید و ثبت ردیف‌های آماده', 'Approve and import ready rows')}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-dashed border-[var(--brand-primary)]/40 bg-[var(--brand-primary-soft)]/30 p-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] flex items-center justify-center shrink-0">
              <FileSearch className="w-5 h-5 text-[var(--brand-primary)]" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold">{t('تشخیص نوع سند و استخراج اطلاعات', 'Identify and extract')}</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                {t('برای فاکتور، دفتر مشتری، لیست کالا، گردش بانکی یا خروجی نرم‌افزارهای قدیمی استفاده کنید. حداکثر ۳ فایل در هر نوبت.', 'Use this for invoices, customer ledgers, product lists, bank statements, or legacy software exports. Up to 3 files per batch.')}
              </p>
            </div>
          </div>
          <label className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer shrink-0 hover:brightness-105 transition">
            {loading ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {loading && progress
              ? `${toPersianDigits(progress.current)} از ${toPersianDigits(progress.total)}`
              : t('انتخاب PDF یا عکس', 'Choose PDF or image')}
            <input
              ref={inputRef}
              type="file"
              aria-label={t('انتخاب فایل سند قدیمی', 'Choose historical document file')}
              accept="application/pdf,image/*,.heic,.heif"
              multiple
              onChange={handleFiles}
              disabled={loading || isOffline}
              className="hidden"
            />
          </label>
        </div>

        {progress && (
          <div className="rounded-xl bg-[var(--bg-canvas)] p-3 flex items-center gap-2 text-xs" role="status" aria-live="polite">
            <LoaderCircle className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
            <span className="truncate">{t('در حال تحلیل', 'Analyzing')} {progress.name} · {toPersianDigits(progress.current)} / {toPersianDigits(progress.total)}</span>
          </div>
        )}

        {isOffline && (
          <div className="rounded-xl border border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 p-3 text-xs text-[var(--text-secondary)]">
            {t('تشخیص هوشمند PDF و اسناد قدیمی به اتصال آنلاین و کلید Gemini روی سرور نیاز دارد. فایل اصلی در بریس ذخیره نمی‌شود.', 'AI analysis requires an online connection and a Gemini server key. The original file is not stored in Beris.')}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/10 p-3 text-xs text-[var(--status-danger)] whitespace-pre-wrap" role="alert">
            {error}
          </div>
        )}

        {items.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {items.map((item) => (
              <button
                key={item.intakeId}
                type="button"
                onClick={() => setSelectedId(item.intakeId)}
                className={`shrink-0 max-w-[240px] rounded-xl border px-3 py-2 text-start transition ${selected?.intakeId === item.intakeId ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/40' : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'}`}
              >
                <span className="block truncate text-xs font-semibold">{item.sourceName}</span>
                <span className="block truncate text-[10px] text-[var(--text-secondary)] mt-1">{KIND_LABELS[item.analysis.documentKind]} · {confidenceLabel(item.analysis.overallConfidence)}</span>
              </button>
            ))}
          </div>
        )}

        {selected ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
                <p className="text-[10px] text-[var(--text-secondary)]">{t('نوع تشخیص', 'Detected type')}</p>
                <p className="text-xs font-bold mt-1">{KIND_LABELS[selected.analysis.documentKind]}</p>
              </div>
              <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
                <p className="text-[10px] text-[var(--text-secondary)]">{t('اطمینان کلی', 'Overall confidence')}</p>
                <p className="text-xs font-bold mt-1 tabular-nums">{confidenceLabel(selected.analysis.overallConfidence)}</p>
              </div>
              <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
                <p className="text-[10px] text-[var(--text-secondary)]">{t('ردیف استخراج‌شده', 'Extracted rows')}</p>
                <p className="text-xs font-bold mt-1 tabular-nums">{toPersianDigits(selected.analysis.records.length)}</p>
              </div>
              <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
                <p className="text-[10px] text-[var(--text-secondary)]">{t('صفحات تخمینی', 'Estimated pages')}</p>
                <p className="text-xs font-bold mt-1 tabular-nums">{selected.analysis.estimatedPageCount ? toPersianDigits(selected.analysis.estimatedPageCount) : '—'}</p>
              </div>
            </div>

            <GlassCard as="section" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold">{t('اصل مدرک', 'Original document')}</h3>
                <span className="text-[10px] text-[var(--text-secondary)]">
                  {selected.previewDataUrl
                    ? t('فقط در حافظه همین جلسه', 'Session-only preview')
                    : t('فایل اصلی در تاریخچه نگهداری نمی‌شود', 'Original file is not stored in history')}
                </span>
              </div>
              {selected.previewDataUrl?.startsWith('data:application/pdf;base64,') ? (
                <iframe
                  title={t('پیش‌نمایش سند PDF', 'PDF source preview')}
                  src={selected.previewDataUrl}
                  className="w-full h-[320px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                />
              ) : selected.previewDataUrl?.startsWith('data:image/') ? (
                <div className="max-h-[320px] overflow-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2">
                  <img
                    src={selected.previewDataUrl}
                    alt={selected.sourceName}
                    className="max-w-full h-auto mx-auto object-contain"
                  />
                </div>
              ) : (
                <p className="rounded-xl bg-[var(--bg-canvas)] p-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {t('برای جلوگیری از نگهداری فایل خام، در تاریخچه فقط نتیجه استخراج و اثر انگشت فایل ذخیره می‌شود. برای مقایسه تصویری، فایل را دوباره بارگذاری کنید.', 'For privacy, history stores only the extracted result and file fingerprint. Re-upload the file to compare against the source image.')}
                </p>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">

                <h3 className="text-sm font-bold">{selected.analysis.title || selected.sourceName}</h3>
                <span className="text-[10px] text-[var(--text-secondary)]">{selected.analysis.currency === 'mixed' ? 'واحد پول ترکیبی' : selected.analysis.currency === 'toman' ? 'تومان' : selected.analysis.currency === 'rial' ? 'ریال' : 'واحد پول نامشخص'}</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{selected.analysis.summary}</p>
              {selected.analysis.partyName && (
                <p className="text-xs"><span className="text-[var(--text-secondary)]">{t('طرف‌حساب سند:', 'Document party:')}</span> {selected.analysis.partyName}</p>
              )}
              {selected.analysis.documentNumber && (
                <p className="text-xs"><span className="text-[var(--text-secondary)]">{t('شماره سند:', 'Document number:')}</span> {selected.analysis.documentNumber}</p>
              )}
              {selected.analysis.warnings.length > 0 && (
                <div className="rounded-xl bg-[var(--status-warning)]/10 p-3 space-y-1">
                  {selected.analysis.warnings.map((warning, index) => (
                    <p key={index} className="text-[11px] text-[var(--status-warning)] flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {warning}
                    </p>
                  ))}
                </div>
              )}
              {selectedMayBeTruncated && (
                <div role="alert" className="rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--status-warning)]" />
                  <p className="text-xs leading-relaxed text-[var(--status-warning)]">
                    {t(
                      'استخراج به سقف ۱۵۰ ردیف رسیده یا ادامه‌داشتن سند گزارش شده است؛ کامل‌بودن اطلاعات تأیید نشده. برای جلوگیری از ورود ناقص، ورود گروهی مشتری، کالا و گردش بانکی غیرفعال است. فایل را به بخش‌های کوچک‌تر تقسیم و هر بخش را جداگانه تحلیل کنید.',
                      'Extraction reached the 150-row limit or reported more records. Completeness is unverified, so bulk imports of parties, products, and bank transactions are disabled. Split the document into smaller files and analyze each part separately.'
                    )}
                  </p>
                </div>
              )}
            </GlassCard>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">{t('ردیف‌های شناسایی‌شده', 'Recognized records')}</h3>
                <p className="text-[10px] text-[var(--text-secondary)] mt-0.5">{t('فیلدها را قبل از ورود اصلاح کنید؛ اطمینان اولیه AI جدا باقی می‌ماند و اصلاح دستی مشخص می‌شود.', 'Correct fields before importing. Original AI confidence is preserved and manual edits are labeled.')}</p>
              </div>
              <button
                type="button"
                onClick={() => downloadRecordsCsv({
                  ...selected,
                  analysis: { ...selected.analysis, records: activeRecords },
                })}
                className="min-h-[34px] px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> {t('خروجی CSV', 'Export CSV')}
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto rounded-2xl border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
              {activeRecords.slice(0, 80).map((record) => {
                const candidateFields: Array<[string, unknown]> =
                  record.recordType === 'party'
                    ? [
                        ['name', record.name],
                        ['partyType', record.partyType],
                        ['phone', record.phone],
                        ['nationalOrEconomicId', record.nationalOrEconomicId],
                      ]
                    : record.recordType === 'product'
                      ? [
                          ['name', record.name],
                          ['description', record.description],
                          ['sku', record.sku],
                          ['unit', record.unit],
                          ['quantity', record.quantity],
                          ['unitPriceRaw', record.unitPriceRaw],
                          ['costPriceRaw', record.costPriceRaw],
                          ['currency', record.currency],
                        ]
                      : [
                          ['name', record.name],
                          ['description', record.description],
                          ['amountRaw', record.amountRaw],
                          ['direction', record.direction],
                          ['dateIso', record.dateIso],
                          ['referenceNumber', record.referenceNumber],
                          ['runningBalanceRaw', record.runningBalanceRaw],
                          ['currency', record.currency],
                        ];
                const isEditable = !selected.staged && !commitBusy && !stageBusy;
                return (
                  <div key={recordKey(record)} className="p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-xs font-semibold">{toPersianDigits(record.rowIndex)} · {recordDisplayName(record)}</span>
                        <span className="block text-[10px] text-[var(--text-secondary)] mt-0.5">
                          {record.recordType} {record.pageNumber ? `· صفحه ${toPersianDigits(record.pageNumber)}` : ''}
                        </span>
                        {(record.manuallyEditedFields?.length ?? 0) > 0 && (
                          <span className="inline-block mt-1 text-[9px] text-[var(--brand-primary)]">{t('اصلاح دستی', 'Manually edited')}</span>
                        )}
                      </div>
                      <span className={`text-[10px] font-semibold rounded-full px-2 py-1 ${record.confidence >= 0.85 ? 'bg-[var(--status-success)]/10 text-[var(--status-success)]' : 'bg-[var(--status-warning)]/10 text-[var(--status-warning)]'}`}>
                        {confidenceLabel(record.confidence)}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {candidateFields.map(([key, value]) => {
                        const label = FIELD_LABELS[key] ?? key;
                        const ariaLabel = `${label} ردیف ${record.rowIndex}`;
                        const fieldValue = value === null || value === undefined ? '' : String(value);
                        const confidence = record.fieldConfidence[key];
                        const numeric = ['quantity','unitPriceRaw','costPriceRaw','amountRaw','runningBalanceRaw'].includes(key);
                        const options =
                          key === 'currency'
                            ? [{ value: 'rial', label: 'ریال' }, { value: 'toman', label: 'تومان' }, { value: 'unknown', label: 'نامشخص' }]
                            : key === 'partyType'
                              ? [{ value: 'customer', label: 'مشتری' }, { value: 'supplier', label: 'تأمین‌کننده' }, { value: 'both', label: 'هر دو' }, { value: 'unknown', label: 'نامشخص' }]
                              : key === 'direction'
                                ? [{ value: 'in', label: 'ورودی' }, { value: 'out', label: 'خروجی' }, { value: 'debit', label: 'بدهکار' }, { value: 'credit', label: 'بستانکار' }, { value: 'unknown', label: 'نامشخص' }]
                                : null;
                        return (
                          <label key={key} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 min-w-0 space-y-1">
                            <span className="block text-[10px] text-[var(--text-secondary)]">{label}</span>
                            {options ? (
                              <select
                                aria-label={ariaLabel}
                                value={fieldValue}
                                disabled={!isEditable}
                                onChange={(event) => updateRecordField(record, key as keyof HistoricalDocumentRecord, event.target.value)}
                                className="w-full min-h-[34px] bg-transparent text-xs disabled:opacity-60"
                              >
                                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                              </select>
                            ) : (
                              <input
                                aria-label={ariaLabel}
                                type={numeric ? 'number' : key === 'dateIso' ? 'date' : 'text'}
                                step={numeric ? 1 : undefined}
                                inputMode={numeric ? 'numeric' : undefined}
                                value={fieldValue}
                                disabled={!isEditable}
                                onChange={(event) => updateRecordField(record, key as keyof HistoricalDocumentRecord, event.target.value)}
                                className="w-full min-w-0 min-h-[34px] bg-transparent text-xs font-medium disabled:opacity-60"
                              />
                            )}
                            {confidence !== undefined && (
                              <span className="block text-[9px] text-[var(--text-tertiary)]">
                                {t('اطمینان AI', 'AI confidence')}: {confidenceLabel(confidence)}
                                {(record.manuallyEditedFields ?? []).includes(key) ? ` · ${t('اصلاح‌شده', 'edited')}` : ''}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                    {record.warnings.length > 0 && (
                      <p className="text-[10px] text-[var(--status-warning)]">{record.warnings.join(' · ')}</p>
                    )}
                  </div>
                );
              })}
              {activeRecords.length > 80 && (
                <div className="p-3 text-[11px] text-[var(--text-secondary)]">
                  {t('۸۰ ردیف نخست نمایش داده شده؛ خروجی CSV همه ردیف‌ها را دارد.', 'Showing first 80 rows. CSV contains all rows.')}
                </div>
              )}
              {activeRecords.length === 0 && (
                <p className="p-5 text-xs text-[var(--text-secondary)] text-center">{t('ردیف قابل‌استخراجی تشخیص داده نشد.', 'No extractable rows were detected.')}</p>
              )}
            </div>

            {selectedDocumentKind === 'bank_statement' && !selected.staged && (
              <div className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2">
                <label className="block text-xs font-semibold" htmlFor="historical-bank-account">
                  {t('حساب مقصد صورت‌حساب بانکی', 'Destination bank account')}
                </label>
                {bankAccountsLoading ? (
                  <span className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <LoaderCircle className="w-4 h-4 animate-spin" /> {t('در حال دریافت حساب‌های بانکی…', 'Loading bank accounts…')}
                  </span>
                ) : bankAccounts.length > 0 ? (
                  <select
                    id="historical-bank-account"
                    aria-label={t('حساب مقصد صورت‌حساب بانکی', 'Destination bank account')}
                    value={bankAccountId}
                    onChange={(event) => setBankAccountId(event.target.value)}
                    disabled={stageBusy || commitBusy}
                    className="w-full min-h-[38px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                  >
                    {bankAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {[account.bankName, account.label, account.ibanOrNumber].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p role="alert" className="text-xs text-[var(--status-warning)]">
                    {bankAccountsError ?? t('حساب بانکی فعال در دسترس نیست.', 'No active bank account is available.')}
                  </p>
                )}
                <p className="text-[10px] text-[var(--text-secondary)]">
                  {t('تراکنش‌ها ابتدا به پیش‌نمایش سرور می‌روند؛ هنوز تطبیق یا ثبت مالی انجام نمی‌شود.', 'Rows are staged for review only. No reconciliation or financial posting happens yet.')}
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {(canStageParties || canStageProducts || canStageBankStatements) && !selected.staged && (
                <button
                  type="button"
                  disabled={stageBusy}
                  onClick={() => void handleStage()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {stageBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
                  {canStageParties
                    ? t('آماده‌سازی ورود طرف‌حساب‌ها', 'Prepare party import')
                    : canStageProducts
                      ? t('آماده‌سازی ورود کالاها', 'Prepare product import')
                      : t('آماده‌سازی ورود گردش بانکی', 'Prepare bank statement import')}
                </button>
              )}
              {selected.fileDataUrl &&
                (selected.analysis.documentKind === 'sales_invoice' || selected.analysis.documentKind === 'purchase_invoice') && (
                  <button
                    type="button"
                    disabled={invoiceBusy}
                    onClick={() => void handleQueueInvoice()}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[var(--status-success)]/10 text-[var(--status-success)] text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5"
                  >
                    <FileText className="w-4 h-4" />
                    {invoiceBusy ? t('در حال ارسال…', 'Sending…') : t('ارسال به صف بررسی فاکتور', 'Send to invoice review')}
                  </button>
                )}
              {selected.staged && (
                <div className="w-full rounded-xl border border-[var(--border-hairline)] p-3 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-[var(--status-success)]" />
                    {t('پیش‌نمایش سمت سرور آماده است', 'Server-side preview is ready')}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    {[
                      ['کل', selected.staged.totalRows],
                      ['آماده', selected.staged.readyRows],
                      ['تکراری', selected.staged.duplicateRows],
                      ['نامعتبر', selected.staged.invalidRows],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-lg bg-[var(--bg-canvas)] p-2">
                        <span className="block text-[9px] text-[var(--text-secondary)]">{label}</span>
                        <span className="block text-xs font-bold tabular-nums">{toPersianDigits(Number(value))}</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {selected.staged.committed
                      ? t('این بسته قبلاً ثبت قطعی شده است.', 'This batch has already been committed.')
                      : t('تا زمان فشردن دکمه ثبت قطعی، اطلاعات اصلی تغییر نمی‌کند. ردیف‌های تکراری و نامعتبر وارد نخواهند شد.', 'Business data remains unchanged until you approve the import. Duplicates and invalid rows are skipped.')}
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-8 text-center space-y-2 text-[var(--text-secondary)]">
            <History className="w-8 h-8 mx-auto opacity-60" />
            <p className="text-sm font-semibold">{t('هنوز سندی تحلیل نشده است', 'No documents analyzed yet')}</p>
            <p className="text-xs">{t('از دکمه انتخاب فایل شروع کنید. نتیجه تحلیل در تاریخچه همین حساب نیز نگهداری می‌شود.', 'Choose a file to begin. Results are also kept in this account’s document history.')}</p>
            {historyLoading && <LoaderCircle className="w-4 h-4 animate-spin mx-auto" />}
          </div>
        )}
      </div>
    </GlassSheet>
  );
}
