import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  LoaderCircle,
  LockKeyhole,
  Sparkles,
  Upload,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import { useI18n } from '../i18n/index.tsx';
import { GlassCard, GlassSheet } from './os/GlassPrimitives.tsx';

interface WorkbookColumnEvidence {
  column: string;
  header: string;
  valueKinds: Record<string, number>;
  formulaCount: number;
  formulaWithoutCachedValueCount: number;
  examples: string[];
}
interface WorkbookRegionEvidence {
  id: string;
  startColumn: string;
  endColumn: string;
  headerRowNumber: number | null;
  estimatedDataRows: number;
  headers: Array<{ column: string; label: string }>;
  columns: WorkbookColumnEvidence[];
  sampleRows: Array<{ rowNumber: number; values: Array<{ column: string; header: string; value: string; isFormula: boolean; cachedValueOnly: boolean }> }>;
  formulaCount: number;
  formulaWithoutCachedValueCount: number;
  warnings: string[];
}
interface WorkbookSheetEvidence {
  name: string;
  visibility: 'visible' | 'hidden' | 'very_hidden';
  estimatedDataRows: number;
  maxColumnCount: number;
  headerRowNumber: number | null;
  headers: Array<{ column: string; label: string }>;
  columns: WorkbookColumnEvidence[];
  regions: WorkbookRegionEvidence[];
  formulaCount: number;
  formulaWithoutCachedValueCount: number;
  unsupportedFormulaCount: number;
  formulaSheetDependencies: string[];
  warnings: string[];
}
interface WorkbookRegionRowsPreview {
  source: {
    fileName: string;
    fileSizeBytes: number;
    sha256: string;
    sheetName: string;
    regionId: string;
    headerRowNumber: number;
    columns: Array<{ column: string; header: string }>;
  };
  totalDataRows: number;
  returnedRows: number;
  maxRows: number;
  truncated: boolean;
  rows: Array<{
    sourceRowNumber: number;
    sourceLocator: string;
    cells: Array<{
      column: string;
      header: string;
      value: string;
      isFormula: boolean;
      cachedValueOnly: boolean;
      isError: boolean;
    }>;
    warnings: string[];
  }>;
  warnings: string[];
}
interface WorkbookStageResult {
  batchId: string;
  kind: 'parties' | 'products';
  status: 'staged';
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  previewRowsTruncated?: boolean;
  previewRows: Array<{
    rowIndex: number;
    name: string;
    status: string;
    warnings: string[];
    errors: string[];
    sourceLocator: string;
    confidence: Record<string, unknown> | null;
  }>;
}
interface WorkbookCommitResult {
  batchId: string;
  status: 'committed';
  importedCount: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  reviewRequiredCount: number;
}
interface WorkbookInterpretation {
  summaryFa: string;
  workbookPurpose: string;
  businessDomains: string[];
  workflows: Array<{ name: string; description: string; sourceSheets: string[]; confidence: number }>;
  sheets: Array<{
    sheetName: string;
    businessRole: string;
    rowMeaning: string;
    description: string;
    confidence: number;
    columns: Array<{ column: string; canonicalField: string; explanation: string; confidence: number }>;
    relationships: string[];
    regions: Array<{
      regionId: string;
      businessRole: string;
      rowMeaning: string;
      description: string;
      confidence: number;
      columns: Array<{ column: string; canonicalField: string; explanation: string; confidence: number }>;
      relationships: string[];
    }>;
  }>;
  dataRisks: Array<{ severity: 'high' | 'medium' | 'low'; sheetName: string; issue: string; evidence: string; recommendedCheck: string }>;
  recommendedNextSteps: string[];
  warnings: string[];
}
interface WorkbookAnalysisResult {
  analysisId: string;
  sourceName: string;
  createdAtIso: string;
  evidence: {
    fileSizeBytes: number;
    sha256: string;
    workbookDateSystem: '1900' | '1904' | 'unknown';
    sheetCount: number;
    estimatedDataRows: number;
    formulaCount: number;
    unsupportedFormulaCount: number;
    sheets: WorkbookSheetEvidence[];
    warnings: string[];
  };
  interpretation: WorkbookInterpretation;
  providerName: string;
  modelId: string;
}
interface Props {
  open: boolean;
  token: string | null;
  isOffline: boolean;
  onClose: () => void;
  onImportComplete?: () => void | Promise<void>;
}

const MAX_FILE_BYTES = 9 * 1024 * 1024;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      if (!result.startsWith('data:') || !result.includes(';base64,')) {
        reject(new Error('خواندن فایل Excel ناموفق بود.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('مرورگر نتوانست فایل Excel را بخواند.'));
    reader.readAsDataURL(file);
  });
}

function formatCount(value: number): string {
  return toPersianDigits(value.toLocaleString('en-US'));
}

export function WorkbookIntelligenceModal({ open, token, isOffline, onClose, onImportComplete }: Props) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<WorkbookAnalysisResult | null>(null);
  const [previewingRegion, setPreviewingRegion] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [rowPreview, setRowPreview] = useState<WorkbookRegionRowsPreview | null>(null);
  const [importKind, setImportKind] = useState<'parties' | 'products'>('products');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [partyType, setPartyType] = useState<'customer' | 'supplier' | 'both'>('supplier');
  const [amountUnit, setAmountUnit] = useState<'rial' | 'toman'>('toman');
  const [stageBusy, setStageBusy] = useState(false);
  const [stageError, setStageError] = useState('');
  const [stageResult, setStageResult] = useState<WorkbookStageResult | null>(null);
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [commitResult, setCommitResult] = useState<WorkbookCommitResult | null>(null);

  const chooseFile = (selected: File | undefined) => {
    if (!selected) return;
    setError('');
    setResult(null);
    setRowPreview(null);
    setPreviewError('');
    setStageResult(null);
    setStageError('');
    setCommitResult(null);
    setCommitError('');
    setColumnMapping({});
    setConsent(false);
    if (!/\.xlsx$/i.test(selected.name)) {
      setFile(null);
      setError(t('فعلاً فقط فایل Excel با پسوند XLSX پشتیبانی می‌شود؛ فایل XLS قدیمی را ابتدا به XLSX تبدیل کنید.', 'Only XLSX workbooks are supported. Convert legacy XLS files to XLSX first.'));
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      setFile(null);
      setError(t('حجم فایل باید حداکثر ۹ مگابایت باشد.', 'The workbook must be 9 MB or smaller.'));
      return;
    }
    setFile(selected);
  };

  const analyze = async () => {
    if (!file || !token || isOffline || !consent || busy) return;
    setBusy(true);
    setError('');
    try {
      const workbookDataUrl = await readAsDataUrl(file);
      if (!workbookDataUrl.startsWith('data:' + XLSX_MIME + ';base64,') &&
          !workbookDataUrl.startsWith('data:application/octet-stream;base64,')) {
        throw new Error('نوع فایل Excel معتبر نیست. فایل را دوباره از برنامه Excel خروجی بگیرید.');
      }
      const response = await fetch('/api/ai/workbooks/analyze', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          workbookDataUrl: workbookDataUrl.replace(/^data:application\/octet-stream;base64,/, 'data:' + XLSX_MIME + ';base64,'),
          sourceName: file.name,
          confirmExternalAnalysis: true,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'تحلیل فایل Excel ناموفق بود.');
      setResult(payload as WorkbookAnalysisResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطای نامشخص در تحلیل Workbook.');
    } finally {
      setBusy(false);
    }
  };

  const previewRegionRows = async (sheetName: string, regionId: string) => {
    if (!file || !token || !result || isOffline || previewingRegion) return;
    const key = sheetName + ':' + regionId;
    setPreviewingRegion(key);
    setPreviewError('');
    setRowPreview(null);
    setStageResult(null);
    setStageError('');
    setCommitResult(null);
    setCommitError('');
    setColumnMapping({});
    try {
      const workbookDataUrl = await readAsDataUrl(file);
      const normalizedDataUrl = workbookDataUrl.replace(
        /^data:application\/octet-stream;base64,/,
        'data:' + XLSX_MIME + ';base64,'
      );
      const response = await fetch('/api/ai/workbooks/rows-preview', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          workbookDataUrl: normalizedDataUrl,
          sourceName: file.name,
          sheetName,
          regionId,
          expectedSha256: result.evidence.sha256,
          maxRows: 25,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'پیش‌نمایش ردیف‌های واقعی ناموفق بود.');
      setRowPreview(payload as WorkbookRegionRowsPreview);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'خطای نامشخص در پیش‌نمایش ردیف‌ها.');
    } finally {
      setPreviewingRegion(null);
    }
  };

  const setMappingField = (field: string, value: string) => {
    setColumnMapping((current) => ({ ...current, [field]: value }));
    setStageResult(null);
    setStageError('');
    setCommitResult(null);
    setCommitError('');
  };

  const stageMappedRows = async () => {
    if (!file || !token || !result || !rowPreview || isOffline || stageBusy || rowPreview.totalDataRows > 5_000) return;
    setStageBusy(true);
    setStageError('');
    setCommitError('');
    setStageResult(null);
    setCommitResult(null);
    try {
      const workbookDataUrl = (await readAsDataUrl(file)).replace(
        /^data:application\/octet-stream;base64,/,
        'data:' + XLSX_MIME + ';base64,'
      );
      const mappingFingerprint = Object.entries(columnMapping)
        .filter(([, value]) => Boolean(value))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([field, column]) => field + '=' + column)
        .join(',');
      const idempotencyKey = [
        'beris-xlsx-stage-v1',
        file.name,
        file.lastModified,
        rowPreview.source.sha256,
        rowPreview.source.sheetName,
        rowPreview.source.regionId,
        importKind,
        mappingFingerprint,
        importKind === 'parties' ? partyType : amountUnit,
      ].join(':');
      const response = await fetch('/api/ai/workbooks/rows-stage', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          workbookDataUrl,
          sourceName: file.name,
          sheetName: rowPreview.source.sheetName,
          regionId: rowPreview.source.regionId,
          expectedSha256: result.evidence.sha256,
          kind: importKind,
          mapping: columnMapping,
          partyType: importKind === 'parties' ? partyType : undefined,
          amountUnit: importKind === 'products' ? amountUnit : undefined,
          idempotencyKey,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'آماده‌سازی بسته ورود ناموفق بود.');
      setStageResult(payload as WorkbookStageResult);
    } catch (err) {
      setStageError(err instanceof Error ? err.message : 'خطای نامشخص در آماده‌سازی بسته ورود.');
    } finally {
      setStageBusy(false);
    }
  };

  const commitStagedRows = async () => {
    if (!token || !stageResult || stageResult.readyRows < 1 || commitBusy || stageResult.status !== 'staged') return;
    setCommitBusy(true);
    setCommitError('');
    try {
      const idempotencyKey = 'beris-xlsx-commit:' + stageResult.batchId;
      const response = await fetch('/api/onboarding/import/' + encodeURIComponent(stageResult.batchId) + '/commit', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ idempotencyKey }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'ثبت قطعی بسته ورود ناموفق بود.');
      setCommitResult(payload as WorkbookCommitResult);
      await onImportComplete?.();
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : 'خطای نامشخص در ثبت قطعی بسته.');
    } finally {
      setCommitBusy(false);
    }
  };

  const reset = () => {
    setFile(null);
    setConsent(false);
    setResult(null);
    setRowPreview(null);
    setPreviewError('');
    setStageResult(null);
    setStageError('');
    setCommitResult(null);
    setCommitError('');
    setColumnMapping({});
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const interpretation = result?.interpretation;
  const evidence = result?.evidence;

  return (
    <GlassSheet
      open={open}
      title={t('هوش مصنوعی و فهم فایل Excel', 'AI Workbook Intelligence')}
      subtitle={t('به‌جای یک import ساده، ساختار و منطق فایل را کشف می‌کنیم.', 'Discover the workbook structure and logic before migrating any data.')}
      onClose={() => {
        if (!busy && !stageBusy && !commitBusy) onClose();
      }}
      maxWidthClass="max-w-[1100px]"
    >
      <div className="space-y-4 max-h-[72vh] overflow-y-auto pr-1">
        {!result ? (
          <>
            <GlassCard className="p-4 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-5 h-5 text-[var(--brand-primary)]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold">{t('فایل سیستم فعلی‌ات را انتخاب کن', 'Choose your current workbook')}</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-6">
                    {t('بریس شیت‌ها، عنوان ستون‌ها، نمونه‌های محدود، نوع داده‌ها، فرمول‌ها و ارتباط احتمالی بین بخش‌ها را بررسی می‌کند. هیچ اطلاعاتی وارد انبار یا حسابداری نمی‌شود.', 'Beris inspects sheets, headers, limited samples, data types, formulas, and likely relationships. Nothing is imported into inventory or accounting.')}
                  </p>
                </div>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                aria-label={t('انتخاب فایل Excel', 'Choose Excel workbook')}
                onChange={(event) => chooseFile(event.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={busy || isOffline}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-muted)] px-4 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {file ? file.name : t('انتخاب فایل XLSX', 'Choose XLSX file')}
              </button>
              {file && (
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span>{formatCount(Math.ceil(file.size / 1024))} KB</span>
                  <button type="button" onClick={reset} className="text-[var(--brand-primary)] font-semibold">
                    {t('حذف فایل', 'Remove file')}
                  </button>
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <LockKeyhole className="w-4 h-4 text-[var(--brand-primary)]" />
                <h3 className="text-sm font-bold">{t('حریم خصوصی و ارسال به Gemini', 'Privacy and Gemini processing')}</h3>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-6">
                {t('فایل اصلی در بریس ذخیره نمی‌شود. فقط ساختار شیت‌ها، عنوان ستون‌ها، فرمول‌ها و چند نمونه‌ی محدود برای تفسیر به Gemini ارسال می‌شود. نام‌های مشتری و تأمین‌کننده در ستون‌های شناسایی‌شده و شماره تماس، ایمیل، شبا و شناسه‌ها تا حد امکان پیش از ارسال ماسک می‌شوند. با این حال، قبل از تأیید مطمئن شو فایل حاوی رمز، کلید دسترسی یا داده‌ای نیست که اجازه ارسال آن را نداری.', 'The original workbook is not stored in Beris. Only sheet structure, headers, formulas, and limited samples are sent to Gemini. Detected customer/supplier names and phone, email, IBAN, and ID values are masked locally where recognized. Before proceeding, make sure the workbook contains no passwords, access keys, or data you are not authorized to send.')}
              </p>
              <label className="flex items-start gap-2.5 text-xs leading-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  disabled={busy || isOffline}
                  className="mt-1 accent-[var(--brand-primary)]"
                />
                <span>{t('تأیید می‌کنم نمونه‌های محدود و ماسک‌شده برای تحلیل ساختار فایل به Gemini ارسال شوند.', 'I approve sending limited, locally masked workbook samples to Gemini for structural analysis.')}</span>
              </label>
            </GlassCard>
            {isOffline && (
              <p className="text-xs text-[var(--status-warning)]">{t('برای تحلیل هوشمند فایل Excel باید آنلاین باشید.', 'Workbook AI analysis requires an online connection.')}</p>
            )}
            {!token && <p className="text-xs text-[var(--status-warning)]">{t('ابتدا وارد حساب کاربری شوید.', 'Sign in first.')}</p>}
            {error && <p role="alert" className="text-xs text-[var(--status-danger)] bg-[var(--status-danger)]/10 rounded-xl p-3">{error}</p>}
            <button
              type="button"
              onClick={() => void analyze()}
              disabled={!file || !token || isOffline || !consent || busy}
              className="min-h-[46px] w-full rounded-xl bg-[var(--brand-primary)] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {busy ? t('در حال کشف ساختار و تحلیل هوشمند…', 'Analyzing workbook structure…') : t('تحلیل هوشمند فایل', 'Analyze workbook')}
            </button>
          </>
        ) : (
          <>
            <GlassCard className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] text-[var(--text-secondary)]">{t('تحلیل انجام شد', 'Analysis complete')}</p>
                  <h3 className="font-bold text-base mt-1 truncate">{result.sourceName}</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-6">{interpretation?.summaryFa}</p>
                </div>
                <CheckCircle2 className="w-6 h-6 text-[var(--status-success)] shrink-0" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  [t('شیت‌ها', 'Sheets'), evidence?.sheetCount ?? 0],
                  [t('ردیف‌ها', 'Rows'), evidence?.estimatedDataRows ?? 0],
                  [t('فرمول‌ها', 'Formulas'), evidence?.formulaCount ?? 0],
                  [t('فرمول‌های ناسازگار', 'Unsupported'), evidence?.unsupportedFormulaCount ?? 0],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl bg-[var(--bg-canvas)] p-3">
                    <p className="text-[10px] text-[var(--text-secondary)]">{label}</p>
                    <p className="text-lg font-bold tabular-nums mt-1">{formatCount(Number(value))}</p>
                  </div>
                ))}
              </div>
              {interpretation?.businessDomains?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {interpretation.businessDomains.map((domain) => (
                    <span key={domain} className="px-2.5 py-1 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[10px] font-semibold">{domain}</span>
                  ))}
                </div>
              ) : null}
              <p className="text-[10px] text-[var(--text-secondary)]">{result.providerName} · {t('هیچ ردیفی وارد بریس نشده است.', 'No rows were imported.')}</p>
            </GlassCard>

            {interpretation?.workflows?.length ? (
              <GlassCard className="p-4 space-y-3">
                <h3 className="text-sm font-bold">{t('فرایندهای شناسایی‌شده', 'Detected workflows')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {interpretation.workflows.map((workflow, index) => (
                    <div key={workflow.name + index} className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold">{workflow.name}</p>
                        <span className="text-[10px] text-[var(--text-secondary)]">{formatCount(Math.round(workflow.confidence * 100))}٪</span>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-5">{workflow.description}</p>
                      <p className="text-[10px] text-[var(--text-tertiary)]">{workflow.sourceSheets.join(' · ')}</p>
                    </div>
                  ))}
                </div>
              </GlassCard>
            ) : null}

            <div className="space-y-2">
              <h3 className="text-sm font-bold px-1">{t('نقشه شیت‌ها و معنی داده‌ها', 'Sheet map and data meaning')}</h3>
              {(evidence?.sheets ?? []).map((sheet) => {
                const meaning = interpretation?.sheets.find((item) => item.sheetName === sheet.name);
                return (
                  <GlassCard key={sheet.name} className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold">{sheet.name}</p>
                        <p className="text-xs text-[var(--brand-primary)] mt-0.5">{meaning?.businessRole ?? t('نقش نامشخص', 'Unknown role')}</p>
                      </div>
                      <div className="text-left shrink-0">
                        <p className="text-xs font-bold tabular-nums">{formatCount(sheet.estimatedDataRows)}</p>
                        <p className="text-[9px] text-[var(--text-secondary)]">{t('ردیف داده', 'data rows')}</p>
                      </div>
                    </div>
                    {meaning?.rowMeaning && <p className="text-xs leading-5 text-[var(--text-secondary)]">{meaning.rowMeaning}</p>}
                    {meaning?.description && <p className="text-xs leading-5">{meaning.description}</p>}
                    {sheet.regions?.length ? (
                      <div className="space-y-2">
                        {sheet.regions.map((region) => {
                          const regionMeaning = meaning?.regions?.find((item) => item.regionId === region.id);
                          return (
                            <div key={region.id} className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-bold">
                                  {t('ناحیه', 'Region')} {region.startColumn}:{region.endColumn}
                                  {regionMeaning?.businessRole ? ' · ' + regionMeaning.businessRole : ''}
                                </p>
                                <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                                  {formatCount(region.estimatedDataRows)} {t('ردیف', 'rows')}
                                </span>
                              </div>
                              {regionMeaning?.rowMeaning && <p className="text-[11px] leading-5 text-[var(--text-secondary)]">{regionMeaning.rowMeaning}</p>}
                              {regionMeaning?.description && <p className="text-[11px] leading-5">{regionMeaning.description}</p>}
                              {regionMeaning?.columns?.length ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {regionMeaning.columns.slice(0, 12).map((column) => (
                                    <div key={column.column} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2">
                                      <p className="text-[10px] font-bold">{column.column} · {column.canonicalField}</p>
                                      <p className="text-[10px] text-[var(--text-secondary)] mt-0.5">{column.explanation}</p>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[10px] text-[var(--text-secondary)]">{t('برای این ناحیه نگاشت مطمئنی پیدا نشد.', 'No reliable mapping was found for this region.')}</p>
                              )}
                              {region.sampleRows.slice(0, 1).map((row) => (
                                <p key={row.rowNumber} className="text-[9px] leading-5 text-[var(--text-tertiary)]">
                                  {t('نمونه ماسک‌شده', 'Masked sample')} · {row.values.slice(0, 5).map((cell) => cell.column + ': ' + cell.value).join(' · ')}
                                </p>
                              ))}
                              {region.warnings.map((warning, index) => (
                                <p key={index} className="text-[10px] text-[var(--status-warning)]">{warning}</p>
                              ))}
                              <button
                                type="button"
                                onClick={() => void previewRegionRows(sheet.name, region.id)}
                                disabled={!file || !token || isOffline || previewingRegion !== null}
                                className="min-h-[36px] px-3 rounded-lg border border-[var(--border-hairline)] text-[11px] font-semibold disabled:opacity-45"
                              >
                                {previewingRegion === sheet.name + ':' + region.id
                                  ? <><LoaderCircle className="w-3.5 h-3.5 inline-block ml-1 animate-spin" />{t('در حال خواندن ردیف‌ها…', 'Reading rows…')}</>
                                  : t('نمایش ردیف‌های واقعی', 'Preview actual rows')}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : meaning?.columns?.length ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {meaning.columns.slice(0, 12).map((column) => (
                          <div key={column.column} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2">
                            <p className="text-[10px] font-bold">{column.column} · {column.canonicalField}</p>
                            <p className="text-[10px] text-[var(--text-secondary)] mt-0.5">{column.explanation}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] text-[var(--text-secondary)]">{t('نگاشت معنایی قابل اتکایی برای این شیت تشخیص داده نشد.', 'No reliable semantic mapping was detected for this sheet.')}</p>
                    )}
                    {sheet.formulaCount > 0 && (
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        {t('فرمول', 'Formulas')}: {formatCount(sheet.formulaCount)}
                        {sheet.unsupportedFormulaCount > 0 ? ' · ' + t('نیازمند بازسازی', 'requires rebuilding') + ': ' + formatCount(sheet.unsupportedFormulaCount) : ''}
                      </p>
                    )}
                    {meaning?.relationships?.length ? <p className="text-[10px] text-[var(--text-secondary)]">{t('ارتباط‌ها', 'Relationships')}: {meaning.relationships.join(' · ')}</p> : null}
                  </GlassCard>
                );
              })}
            </div>

            {previewError ? (
              <p role="alert" className="text-xs text-[var(--status-danger)] bg-[var(--status-danger)]/10 rounded-xl p-3">{previewError}</p>
            ) : null}

            {rowPreview ? (
              <GlassCard className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">{t('پیش‌نمایش ردیف‌های واقعی', 'Actual row preview')}</h3>
                    <p className="text-[10px] text-[var(--text-secondary)] mt-1">
                      {rowPreview.source.fileName} · {rowPreview.source.sheetName} · {rowPreview.source.regionId}
                    </p>
                    <p className="text-[10px] text-[var(--text-secondary)] mt-1">
                      {formatCount(rowPreview.returnedRows)} / {formatCount(rowPreview.totalDataRows)} {t('ردیف نمایش داده می‌شود', 'rows shown')}
                    </p>
                  </div>
                  <button type="button" onClick={() => setRowPreview(null)} className="text-[11px] text-[var(--brand-primary)] font-semibold">
                    {t('بستن', 'Close')}
                  </button>
                </div>
                <div className="max-h-[360px] overflow-auto rounded-xl border border-[var(--border-hairline)]">
                  {rowPreview.rows.map((row) => (
                    <div key={row.sourceLocator} className="p-3 border-b border-[var(--border-hairline)] last:border-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-bold">#{formatCount(row.sourceRowNumber)}</p>
                        <p className="text-[9px] text-[var(--text-tertiary)] truncate">{row.sourceLocator}</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {row.cells.map((cell) => (
                          <div key={cell.column} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 min-w-0">
                            <p className="text-[10px] font-bold">{cell.column} · {cell.header}</p>
                            <p className="text-[11px] mt-1 break-words">
                              {cell.value || (cell.isFormula ? t('فرمول بدون مقدار ذخیره‌شده', 'Formula has no cached value') : '—')}
                            </p>
                            {cell.isFormula ? <p className="text-[9px] text-[var(--status-warning)] mt-1">{t('فرمول اجرا نشده است؛ فقط مقدار ذخیره‌شده نمایش داده می‌شود.', 'Formula was not recalculated; only its stored value is shown.')}</p> : null}
                            {cell.isError ? <p className="text-[9px] text-[var(--status-danger)] mt-1">{t('خطای سلول', 'Cell error')}</p> : null}
                          </div>
                        ))}
                      </div>
                      {row.warnings.map((warning) => <p key={warning} className="text-[10px] text-[var(--status-warning)]">{warning}</p>)}
                    </div>
                  ))}
                </div>
                {rowPreview.truncated ? (
                  <p className="text-[10px] text-[var(--status-warning)]">{t('برای سبک‌ماندن پیش‌نمایش، فقط بخشی از ردیف‌ها نمایش داده شد.', 'Only a bounded subset of rows is shown to keep the preview responsive.')}</p>
                ) : null}
                {rowPreview.warnings.map((warning) => <p key={warning} className="text-[10px] text-[var(--status-warning)]">{warning}</p>)}
                <p className="text-[10px] text-[var(--text-secondary)] break-all">
                  SHA-256: {rowPreview.source.sha256}
                </p>
                <p className="text-[10px] text-[var(--text-secondary)]">
                  {t('این پیش‌نمایش فقط‌خواندنی است؛ هیچ داده‌ای وارد بریس نشده است.', 'Read-only preview; no data has been imported into Beris.')}
                </p>
              </GlassCard>
            ) : null}

            {rowPreview ? (
              <GlassCard className="p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold">{t('نگاشت دستی ستون‌ها و آماده‌سازی ورود', 'Map columns and stage import')}</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-5">
                    {t('هر فیلد را به ستون درست وصل کن. پیشنهاد هوش مصنوعی به‌تنهایی مبنای ورود نیست؛ نگاشت را خودت تأیید می‌کنی.', 'Map each destination field to the correct source column. AI suggestions alone are not used as import instructions; you confirm the mapping.')}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-semibold">{t('نوع داده مقصد', 'Destination data type')}</span>
                    <select
                      aria-label={t('نوع داده مقصد', 'Destination data type')}
                      value={importKind}
                      disabled={stageBusy || Boolean(stageResult)}
                      onChange={(event) => {
                        setImportKind(event.target.value as 'parties' | 'products');
                        setColumnMapping({});
                        setStageResult(null);
                        setCommitResult(null);
                      }}
                      className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                    >
                      <option value="products">{t('کالاها', 'Products')}</option>
                      <option value="parties">{t('طرف‌حساب‌ها', 'Parties')}</option>
                    </select>
                  </label>
                  {importKind === 'parties' ? (
                    <label className="space-y-1.5">
                      <span className="block text-[11px] font-semibold">{t('نوع طرف‌حساب', 'Party type')}</span>
                      <select
                        aria-label={t('نوع طرف‌حساب', 'Party type')}
                        value={partyType}
                        disabled={stageBusy || Boolean(stageResult)}
                        onChange={(event) => setPartyType(event.target.value as 'customer' | 'supplier' | 'both')}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                      >
                        <option value="customer">{t('مشتری', 'Customer')}</option>
                        <option value="supplier">{t('تأمین‌کننده', 'Supplier')}</option>
                        <option value="both">{t('هر دو', 'Both')}</option>
                      </select>
                    </label>
                  ) : (
                    <label className="space-y-1.5">
                      <span className="block text-[11px] font-semibold">{t('واحد مبلغ', 'Amount unit')}</span>
                      <select
                        aria-label={t('واحد مبلغ', 'Amount unit')}
                        value={amountUnit}
                        disabled={stageBusy || Boolean(stageResult)}
                        onChange={(event) => setAmountUnit(event.target.value as 'rial' | 'toman')}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                      >
                        <option value="rial">{t('ریال', 'Rial')}</option>
                        <option value="toman">{t('تومان', 'Toman')}</option>
                      </select>
                    </label>
                  )}
                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-semibold">{t('ستون نام *', 'Name column *')}</span>
                    <select
                      aria-label={t('ستون نام', 'Name column')}
                      value={columnMapping.nameColumn ?? ''}
                      disabled={stageBusy || Boolean(stageResult)}
                      onChange={(event) => setMappingField('nameColumn', event.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                    >
                      <option value="">{t('انتخاب ستون', 'Select a column')}</option>
                      {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                    </select>
                  </label>
                  {importKind === 'parties' ? (
                    <>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون تلفن (اختیاری)', 'Phone column (optional)')}</span>
                        <select
                          aria-label={t('ستون تلفن', 'Phone column')}
                          value={columnMapping.phoneColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('phoneColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون شناسه ملی/اقتصادی (اختیاری)', 'National/economic ID (optional)')}</span>
                        <select
                          aria-label={t('ستون شناسه ملی/اقتصادی', 'National/economic ID column')}
                          value={columnMapping.nationalIdColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('nationalIdColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                    </>
                  ) : (
                    <>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون کد کالا (اختیاری)', 'SKU column (optional)')}</span>
                        <select
                          aria-label={t('ستون کد کالا', 'SKU column')}
                          value={columnMapping.skuColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('skuColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون واحد کالا (اختیاری)', 'Unit column (optional)')}</span>
                        <select
                          aria-label={t('ستون واحد کالا', 'Unit column')}
                          value={columnMapping.unitColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('unitColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون قیمت فروش *', 'Sale price column *')}</span>
                        <select
                          aria-label={t('ستون قیمت فروش', 'Sale price column')}
                          value={columnMapping.unitPriceColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('unitPriceColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('انتخاب ستون', 'Select a column')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون بهای خرید (اختیاری)', 'Cost price (optional)')}</span>
                        <select
                          aria-label={t('ستون بهای خرید', 'Cost price column')}
                          value={columnMapping.costPriceColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('costPriceColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-[11px] font-semibold">{t('ستون موجودی فعلی (اختیاری، بررسی جداگانه)', 'Stock quantity (optional, review only)')}</span>
                        <select
                          aria-label={t('ستون موجودی فعلی', 'Stock quantity column')}
                          value={columnMapping.stockQtyColumn ?? ''}
                          disabled={stageBusy || Boolean(stageResult)}
                          onChange={(event) => setMappingField('stockQtyColumn', event.target.value)}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                        >
                          <option value="">{t('بدون ستون', 'Not provided')}</option>
                          {rowPreview.source.columns.map((column) => <option key={column.column} value={column.column}>{column.column} · {column.header}</option>)}
                        </select>
                      </label>
                    </>
                  )}
                </div>
                {importKind === 'products' ? (
                  <p className="text-[10px] text-[var(--text-secondary)] leading-5">
                    {t('موجودی فعلی از این مسیر ثبت نمی‌شود؛ هر مقدار موجودی فقط برای بررسی بعدی نگه داشته می‌شود. ثبت موجودی افتتاحیه گردش انبار جداگانه می‌خواهد.', 'Stock is not posted through this path. Any supplied quantity is only for later review; opening stock requires a separate warehouse-opening workflow.')}
                  </p>
                ) : null}
                {rowPreview.totalDataRows > 5_000 ? (
                  <p role="alert" className="text-xs text-[var(--status-danger)]">{t('این جدول بیش از ۵۰۰۰ ردیف دارد؛ ابتدا آن را به بخش‌های کوچک‌تر تقسیم کن.', 'This table exceeds 5,000 rows. Split it into smaller regions before staging.')}</p>
                ) : null}
                {stageError ? <p role="alert" className="text-xs text-[var(--status-danger)]">{stageError}</p> : null}
                <button
                  type="button"
                  onClick={() => void stageMappedRows()}
                  disabled={
                    !file || !token || isOffline || stageBusy || Boolean(stageResult) ||
                    !columnMapping.nameColumn ||
                    (importKind === 'products' && !columnMapping.unitPriceColumn) ||
                    rowPreview.totalDataRows < 1 || rowPreview.totalDataRows > 5_000
                  }
                  className="min-h-[42px] w-full rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  {stageBusy ? <><LoaderCircle className="w-4 h-4 animate-spin" />{t('در حال آماده‌سازی…', 'Preparing…')}</> : t('آماده‌سازی بسته ورود', 'Prepare import batch')}
                </button>
                <p className="text-[10px] text-[var(--text-secondary)]">
                  {t('این دکمه فقط بسته‌ی قابل بررسی می‌سازد. ثبت قطعی در مرحله‌ای جداگانه و با تأیید صریح انجام می‌شود.', 'This creates a reviewable batch only. Final commit is a separate step requiring explicit confirmation.')}
                </p>
                {stageResult ? (
                  <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold">{t('بسته آماده بررسی', 'Staged batch ready for review')}</h4>
                      {!commitResult ? (
                        <button
                          type="button"
                          onClick={() => {
                            setStageResult(null);
                            setStageError('');
                            setCommitError('');
                          }}
                          disabled={commitBusy}
                          className="text-[10px] text-[var(--brand-primary)] font-semibold disabled:opacity-45"
                        >
                          {t('ویرایش نگاشت', 'Edit mapping')}
                        </button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg bg-[var(--bg-canvas)] p-2"><p className="text-[10px] text-[var(--text-secondary)]">{t('آماده', 'Ready')}</p><p className="text-base font-bold tabular-nums">{formatCount(stageResult.readyRows)}</p></div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] p-2"><p className="text-[10px] text-[var(--text-secondary)]">{t('تکراری', 'Duplicate')}</p><p className="text-base font-bold tabular-nums">{formatCount(stageResult.duplicateRows)}</p></div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] p-2"><p className="text-[10px] text-[var(--text-secondary)]">{t('نامعتبر', 'Invalid')}</p><p className="text-base font-bold tabular-nums">{formatCount(stageResult.invalidRows)}</p></div>
                    </div>
                    <p className="text-[10px] text-[var(--text-secondary)] break-all">Batch ID: {stageResult.batchId} · {formatCount(stageResult.totalRows)} {t('ردیف', 'rows')}</p>
                    {stageResult.previewRows.map((row) => (
                      <div key={row.sourceLocator} className="rounded-lg bg-[var(--bg-canvas)] p-2 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold">{row.name || '—'}</p>
                          <span className="text-[9px] text-[var(--text-secondary)]">{row.status}</span>
                        </div>
                        <p className="text-[9px] text-[var(--text-tertiary)] break-all">{row.sourceLocator}</p>
                        {row.warnings.map((warning) => <p key={warning} className="text-[9px] text-[var(--status-warning)]">{warning}</p>)}
                        {row.errors.map((rowError) => <p key={rowError} className="text-[9px] text-[var(--status-danger)]">{rowError}</p>)}
                      </div>
                    ))}
                    {stageResult.previewRowsTruncated ? <p className="text-[10px] text-[var(--status-warning)]">{t('فقط ۵۰ ردیف نخست در این پنجره نمایش داده شده‌اند؛ کل بسته در سرور ذخیره شده است.', 'Only the first 50 rows are shown here; the full batch is stored server-side.')}</p> : null}
                    {commitError ? <p role="alert" className="text-xs text-[var(--status-danger)]">{commitError}</p> : null}
                    {commitResult ? (
                      <div role="status" className="rounded-lg bg-[var(--status-success)]/10 p-3 text-xs space-y-1">
                        <p className="font-bold">{t('ثبت قطعی انجام شد', 'Import committed')}</p>
                        <p>{formatCount(commitResult.importedCount)} {t('ردیف ثبت شد', 'rows imported')}</p>
                        <p className="text-[10px] text-[var(--text-secondary)]">
                          {formatCount(commitResult.duplicatesSkipped)} {t('تکراری رد شد', 'duplicates skipped')} · {formatCount(commitResult.invalidSkipped)} {t('نامعتبر رد شد', 'invalid rows skipped')}
                        </p>
                        {commitResult.reviewRequiredCount > 0 ? (
                          <p className="text-[10px] text-[var(--status-warning)]">
                            {formatCount(commitResult.reviewRequiredCount)} {t('کالا برای بررسی تکمیلی موجودی/بهای تمام‌شده علامت‌گذاری شد؛ موجودی افتتاحیه ثبت نشده است.', 'products flagged for follow-up on stock/cost; opening stock was not posted.')}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void commitStagedRows()}
                        disabled={!token || isOffline || commitBusy || stageResult.readyRows < 1}
                        className="min-h-[42px] w-full rounded-xl border border-[var(--status-warning)] text-[var(--status-warning)] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-45"
                      >
                        {commitBusy ? <><LoaderCircle className="w-4 h-4 animate-spin" />{t('در حال ثبت قطعی…', 'Committing…')}</> : t('تأیید و ثبت قطعی ردیف‌های آماده', 'Confirm and commit ready rows')}
                      </button>
                    )}
                  </div>
                ) : null}
              </GlassCard>
            ) : null}

            {interpretation?.dataRisks?.length ? (
              <GlassCard className="p-4 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--status-warning)]" />
                  {t('ریسک‌ها و موارد نیازمند بررسی', 'Risks and items to verify')}
                </h3>
                {interpretation.dataRisks.map((risk, index) => (
                  <div key={risk.sheetName + risk.issue + index} className="border-b border-[var(--border-hairline)] last:border-0 pb-2 last:pb-0 space-y-1">
                    <p className="text-xs font-bold">{risk.sheetName ? risk.sheetName + ' · ' : ''}{risk.issue}</p>
                    <p className="text-[11px] text-[var(--text-secondary)]">{risk.evidence}</p>
                    <p className="text-[11px] text-[var(--brand-primary)]">{risk.recommendedCheck}</p>
                  </div>
                ))}
              </GlassCard>
            ) : null}

            {interpretation?.recommendedNextSteps?.length ? (
              <GlassCard className="p-4 space-y-2">
                <h3 className="text-sm font-bold">{t('قدم‌های پیشنهادی برای تبدیل به بریس', 'Suggested migration steps')}</h3>
                <ol className="list-decimal pr-5 space-y-1.5">
                  {interpretation.recommendedNextSteps.map((step, index) => <li key={index} className="text-xs leading-5">{step}</li>)}
                </ol>
              </GlassCard>
            ) : null}

            {interpretation?.warnings?.length ? (
              <GlassCard className="p-4 space-y-2">
                <h3 className="text-xs font-bold text-[var(--status-warning)]">{t('هشدارهای تحلیل', 'Analysis warnings')}</h3>
                {interpretation.warnings.slice(0, 20).map((warning, index) => (
                  <p key={index} className="text-[10px] text-[var(--text-secondary)] leading-5">• {warning}</p>
                ))}
              </GlassCard>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={reset} disabled={busy || stageBusy || commitBusy} className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold disabled:opacity-45">
                {t('تحلیل فایل دیگر', 'Analyze another workbook')}
              </button>
              <button type="button" onClick={onClose} disabled={busy || stageBusy || commitBusy} className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-45">
                {t('بستن گزارش', 'Close report')}
              </button>
            </div>
          </>
        )}
      </div>
    </GlassSheet>
  );
}
