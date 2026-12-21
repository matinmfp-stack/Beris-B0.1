import { useState, type ChangeEvent } from 'react';
import { FileSpreadsheet, Landmark, RotateCcw, Sparkles, Upload, X } from 'lucide-react';
import { todayIsoDate } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import { normalizePersianText, toAsciiDigits, toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { mutateApiJson } from '../../lib/apiClient.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

export interface TreasuryOverview {
  accounts: Array<{
    id: string;
    label: string;
    accountType: string;
    bankName: string;
    ibanOrNumber: string;
    openingBalanceRial: number;
    active: boolean;
  }>;
  statements: Array<{
    id: string;
    bankAccountId: string;
    txDateIso: string;
    direction: string;
    amountRial: number;
    referenceNumber: string;
    counterpartyName: string;
    description: string;
    status: string;
    matchedPaymentId: string | null;
    matchScore: number;
    matchExplanation: string[];
  }>;
  unmatchedCount: number;
  matchedCount: number;
}

interface StatementImportPreviewRow {
  rowIndex: number;
  name: string;
  status: 'ready' | 'duplicate' | 'invalid' | 'imported';
  warnings: string[];
  errors: string[];
}

interface StatementImportBatch {
  batchId: string;
  kind: 'bank_statements';
  status: 'staged' | 'committed';
  sourceName?: string;
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  importedRows?: number;
  previewRows: StatementImportPreviewRow[];
}

interface StatementImportHistoryItem {
  batchId: string;
  sourceName: string;
  kind: string;
  status: string;
  totalRows: number;
  readyRows: number;
  duplicateRows: number;
  invalidRows: number;
  importedRows: number;
  createdAtIso: string;
}

interface Props {
  data: TreasuryOverview | null;
  authToken: string | null;
  onSuccess: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}

function parseCsvMatrix(rawText: string): string[][] {
  const firstLine = rawText.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const delimiters = [',', ';', '\\t', '،'];
  const delimiter = delimiters
    .map((value) => ({ value, count: firstLine.split(value).length - 1 }))
    .sort((a, b) => b.count - a.count)[0]?.value ?? ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < rawText.length; i++) {
    const char = rawText[i];
    if (char === '"') {
      if (quoted && rawText[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && char === delimiter) {
      row.push(cell.trim());
      cell = '';
      continue;
    }
    if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && rawText[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += char;
  }
  row.push(cell.trim());
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

function parseStatementCsv(rawText: string, bankAccountId: string): Array<Record<string, unknown>> {
  const matrix = parseCsvMatrix(rawText.replace(/^\uFEFF/, ''));
  if (matrix.length < 2) throw new Error('فایل باید حداقل یک ردیف داده و یک ردیف عنوان ستون داشته باشد.');
  const headers = matrix[0].map((value) => normalizePersianText(value).toLowerCase());
  const findColumn = (matches: (header: string) => boolean) => headers.findIndex(matches);
  const dateCol = findColumn((h) => h.includes('تاریخ') || h === 'date' || h.includes('transaction date'));
  const amountCol = findColumn((h) => h.includes('مبلغ') || h.includes('amount') || h.includes('ارزش'));
  const directionCol = findColumn((h) => h.includes('جهت') || h.includes('نوع تراکنش') || h.includes('direction') || h.includes('debit') || h.includes('credit'));
  const referenceCol = findColumn((h) => h.includes('پیگیری') || h.includes('مرجع') || h.includes('شناسه') || h.includes('reference') || h.includes('trace'));
  const counterpartyCol = findColumn((h) => h.includes('طرف') || h.includes('مقابل') || h.includes('counterparty') || h.includes('beneficiary'));
  const descriptionCol = findColumn((h) => h.includes('شرح') || h.includes('توضیح') || h.includes('description') || h.includes('memo'));
  if (dateCol < 0 || amountCol < 0) throw new Error('ستون تاریخ و مبلغ در فایل شناسایی نشد. عنوان ستون‌ها را به «تاریخ» و «مبلغ» نزدیک کنید.');

  return matrix.slice(1).map((cells) => {
    const amountRaw = toAsciiDigits(cells[amountCol] ?? '').replace(/[٬,\s]/g, '');
    const amountNumber = Number(amountRaw);
    let direction = directionCol >= 0 ? (cells[directionCol] ?? '') : '';
    let amountValue: unknown = amountRaw;

    if (directionCol < 0 && /^[-+]?\d+$/.test(amountRaw)) {
      direction = amountRaw.startsWith('-') ? 'out' : 'in';
      amountValue = amountRaw.replace(/^[-+]/, '');
    } else if (directionCol >= 0) {
      const normalizedDirection = normalizePersianText(direction).toLowerCase();
      if (normalizedDirection.includes('برداشت') || normalizedDirection.includes('خروج') || normalizedDirection.includes('debit') || normalizedDirection === 'out') {
        direction = 'out';
      } else if (normalizedDirection.includes('واریز') || normalizedDirection.includes('ورود') || normalizedDirection.includes('credit') || normalizedDirection === 'in') {
        direction = 'in';
      }
    }

    const headerAmount = headers[amountCol] ?? '';
    if (headerAmount.includes('تومان') && /^\d+$/.test(String(amountValue))) {
      amountValue = String(Number(amountValue) * 10);
    }
    return {
      bankAccountId,
      txDateIso: cells[dateCol] ?? '',
      direction,
      amountRial: amountValue,
      referenceNumber: referenceCol >= 0 ? cells[referenceCol] ?? '' : '',
      counterpartyName: counterpartyCol >= 0 ? cells[counterpartyCol] ?? '' : '',
      description: descriptionCol >= 0 ? cells[descriptionCol] ?? '' : '',
    };
  });
}

export function TreasuryReconcileTab({ data, authToken, onSuccess, onError }: Props) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [accLabel, setAccLabel] = useState('');
  const [accType, setAccType] = useState<'bank' | 'cash' | 'petty_cash'>('bank');
  const [bankName, setBankName] = useState('');
  const [openingRial, setOpeningRial] = useState('');

  const [stmtAccId, setStmtAccId] = useState('');
  const [stmtDate, setStmtDate] = useState(todayIsoDate());
  const [stmtDir, setStmtDir] = useState<'in' | 'out'>('in');
  const [stmtAmount, setStmtAmount] = useState('');
  const [stmtRef, setStmtRef] = useState('');
  const [stmtParty, setStmtParty] = useState('');
  const [statementFileBusy, setStatementFileBusy] = useState(false);
  const [statementSourceName, setStatementSourceName] = useState('');
  const [statementStage, setStatementStage] = useState<StatementImportBatch | null>(null);
  const [statementHistoryOpen, setStatementHistoryOpen] = useState(false);
  const [statementHistory, setStatementHistory] = useState<StatementImportHistoryItem[]>([]);
  const [statementHistoryBusy, setStatementHistoryBusy] = useState(false);

  const handleCreateAccount = async () => {
    try {
      await mutateApiJson({
        url: '/api/enterprise/treasury/accounts',
        method: 'POST',
        token: authToken,
        body: {
          label: accLabel,
          accountType: accType,
          bankName,
          openingBalanceRial: Number(openingRial) || 0,
        },
      });
      setAccLabel('');
      setBankName('');
      setOpeningRial('');
      await onSuccess(t('حساب خزانه‌داری ثبت شد ✓', 'Treasury account created ✓'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ثبت حساب.', 'Account creation failed.'));
    }
  };

  const handleImportRow = async () => {
    const accountId = stmtAccId || data?.accounts[0]?.id;
    if (!accountId) {
      onError(t('ابتدا یک حساب بانکی یا صندوق ایجاد کنید.', 'Create a bank/cash account first.'));
      return;
    }
    try {
      await mutateApiJson({
        url: '/api/enterprise/treasury/statements/import',
        method: 'POST',
        token: authToken,
        body: {
          bankAccountId: accountId,
          rows: [
            {
              txDateIso: stmtDate,
              direction: stmtDir,
              amountRial: Math.trunc(Number(stmtAmount) || 0),
              referenceNumber: stmtRef,
              counterpartyName: stmtParty,
            },
          ],
        },
      });
      setStmtAmount('');
      setStmtRef('');
      setStmtParty('');
      await onSuccess(t('ردیف صورت‌حساب بانکی وارد شد ✓', 'Statement line imported ✓'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ورود صورت‌حساب.', 'Import failed.'));
    }
  };

  const handlePrepareStatementFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const accountId = stmtAccId || data?.accounts[0]?.id;
    if (!accountId) {
      onError(t('ابتدا یک حساب بانکی فعال انتخاب یا ایجاد کنید.', 'Select or create an active bank account first.'));
      return;
    }
    setStatementFileBusy(true);
    setStatementStage(null);
    setStatementSourceName(file.name);
    try {
      const text = await file.text();
      const rows = parseStatementCsv(text, accountId);
      const staged = await mutateApiJson<StatementImportBatch>({
        url: '/api/enterprise/treasury/statements/prepare',
        method: 'POST',
        token: authToken,
        body: {
          sourceName: file.name,
          sourceFormat: file.name.split('.').pop()?.toLowerCase() || 'csv',
          rows,
        },
      });
      setStatementStage(staged);
      await onSuccess(t('پیش‌نمایش بانکی از سرور آماده شد.', 'Server-side statement preview is ready.'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('آماده‌سازی فایل بانکی ناموفق بود.', 'Could not prepare bank statement file.'));
    } finally {
      setStatementFileBusy(false);
    }
  };

  const handleCommitStatementBatch = async () => {
    if (!statementStage || statementStage.status !== 'staged' || statementStage.readyRows < 1) return;
    setStatementFileBusy(true);
    try {
      const result = await mutateApiJson<{ importedCount: number; duplicatesSkipped: number; invalidSkipped: number }>({
        url: `/api/enterprise/treasury/statements/batches/${encodeURIComponent(statementStage.batchId)}/commit`,
        method: 'POST',
        token: authToken,
        body: {},
      });
      setStatementStage({ ...statementStage, status: 'committed', importedRows: result.importedCount });
      await onSuccess(t(
        `${fmtNum(result.importedCount)} تراکنش ثبت شد؛ ${fmtNum(result.duplicatesSkipped)} تکراری و ${fmtNum(result.invalidSkipped)} نامعتبر رد شد.`,
        `${result.importedCount} transactions imported; ${result.duplicatesSkipped} duplicates and ${result.invalidSkipped} invalid rows skipped.`
      ));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('ثبت قطعی صورت‌حساب ناموفق بود.', 'Statement commit failed.'));
    } finally {
      setStatementFileBusy(false);
    }
  };

  const handleLoadStatementHistory = async () => {
    setStatementHistoryBusy(true);
    try {
      const result = await mutateApiJson<{ batches: StatementImportHistoryItem[] }>({
        url: '/api/onboarding/import/batches?limit=50',
        method: 'GET',
        token: authToken,
      });
      setStatementHistory(result.batches.filter((batch) => batch.kind === 'bank_statements'));
      setStatementHistoryOpen(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : t('دریافت تاریخچه صورت‌حساب ناموفق بود.', 'Could not load statement history.'));
    } finally {
      setStatementHistoryBusy(false);
    }
  };

  const handleResumeStatementBatch = async (batchId: string) => {
    setStatementHistoryBusy(true);
    try {
      const batch = await mutateApiJson<StatementImportBatch>({
        url: `/api/onboarding/import/batches/${encodeURIComponent(batchId)}`,
        method: 'GET',
        token: authToken,
      });
      setStatementStage(batch);
      setStatementSourceName(batch.sourceName ?? batchId);
      setStatementHistoryOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : t('بازیابی بسته صورت‌حساب ناموفق بود.', 'Could not resume bank statement batch.'));
    } finally {
      setStatementHistoryBusy(false);
    }
  };

  const handleReconcile = async () => {
    try {
      const res = await mutateApiJson<{ matchedCount: number }>({
        url: '/api/enterprise/treasury/reconcile',
        method: 'POST',
        token: authToken,
        body: {},
      });
      await onSuccess(
        t(
          `تطبیق چندسیگناله انجام شد (${fmtNum(res.matchedCount)} تراکنش تطبیق یافت) ✓`,
          `Multi-signal reconciliation finished (${res.matchedCount} matched) ✓`
        )
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در تطبیق بانکی.', 'Reconciliation failed.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('تعریف حساب بانکی / صندوق / تنخواه', 'Add Bank / Cash / Petty Cash Account')}</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={accLabel}
              onChange={(e) => setAccLabel(e.target.value)}
              placeholder={t('عنوان حساب (مثلاً جاری ملت)', 'Account label')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            />
            <select
              value={accType}
              onChange={(e) => setAccType(e.target.value as 'bank' | 'cash' | 'petty_cash')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              <option value="bank">{t('بانکی', 'Bank')}</option>
              <option value="cash">{t('صندوق نقد', 'Cash')}</option>
              <option value="petty_cash">{t('تنخواه', 'Petty cash')}</option>
            </select>
            <input
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder={t('نام بانک (اختیاری)', 'Bank name (optional)')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            />
            <input
              type="number"
              min={0}
              value={openingRial}
              onChange={(e) => setOpeningRial(e.target.value)}
              placeholder={t('مانده اول‌دوره (ریال)', 'Opening balance (Rial)')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCreateAccount()}
            className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
          >
            {t('ثبت حساب', 'Save Account')}
          </button>
        </GlassCard>

        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold">{t('ورود ردیف صورت‌حساب بانکی', 'Import Statement Line')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={stmtAccId}
              onChange={(e) => setStmtAccId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {(data?.accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={stmtDate}
              onChange={(e) => setStmtDate(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
            <select
              value={stmtDir}
              onChange={(e) => setStmtDir(e.target.value as 'in' | 'out')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              <option value="in">{t('واریز (+)', 'Inflow (+)')}</option>
              <option value="out">{t('برداشت (-)', 'Outflow (-)')}</option>
            </select>
            <input
              type="number"
              min={1}
              value={stmtAmount}
              onChange={(e) => setStmtAmount(e.target.value)}
              placeholder={t('مبلغ (ریال)', 'Amount (Rial)')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
            <input
              value={stmtRef}
              onChange={(e) => setStmtRef(e.target.value)}
              placeholder={t('شماره پیگیری', 'Reference #')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            />
            <input
              value={stmtParty}
              onChange={(e) => setStmtParty(e.target.value)}
              placeholder={t('طرف‌حساب / شرح', 'Counterparty')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleImportRow()}
              className="min-h-[38px] px-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] text-xs font-semibold cursor-pointer"
            >
              {t('افزودن ردیف', 'Import Line')}
            </button>
            <button
              type="button"
              onClick={() => void handleReconcile()}
              className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('اجرای تطبیق چندسیگناله', 'Run Multi-Signal Match')}</span>
            </button>
          </div>
        </GlassCard>
      </div>

              <GlassCard as="section" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold inline-flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-[var(--brand-primary)]" />
              ورود گروهی صورت‌حساب بانکی (CSV)
            </h3>
            <button type="button" onClick={() => void handleLoadStatementHistory()} disabled={statementHistoryBusy} className="min-h-[34px] px-3 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] cursor-pointer disabled:opacity-50">
              {statementHistoryBusy ? 'در حال بارگذاری...' : 'تاریخچه ورود بانکی'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{statementFileBusy ? 'در حال اعتبارسنجی...' : 'انتخاب فایل CSV'}</span>
              <input type="file" accept=".csv,text/csv,.txt,text/plain" className="hidden" disabled={statementFileBusy} onChange={(event) => void handlePrepareStatementFile(event)} />
            </label>
            <span className="text-[11px] text-[var(--text-secondary)]">ستون‌های تاریخ، مبلغ و در صورت وجود جهت، شماره پیگیری، طرف‌حساب و شرح پشتیبانی می‌شوند. تاریخ شمسی یا میلادی.</span>
          </div>
          {statementStage && (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-xs truncate">{statementSourceName}</div>
                  <div className="text-[10px] text-[var(--text-secondary)]">{statementStage.batchId}</div>
                </div>
                <span className={statementStage.status === 'committed' ? 'text-[var(--status-success)] text-xs font-semibold' : 'text-[var(--status-warning)] text-xs font-semibold'}>
                  {statementStage.status === 'committed' ? 'ثبت‌شده' : 'در انتظار تأیید'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  ['کل ردیف‌ها', statementStage.totalRows],
                  ['آماده', statementStage.readyRows],
                  ['تکراری', statementStage.duplicateRows],
                  ['نامعتبر', statementStage.invalidRows],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] p-2.5">
                    <div className="text-[10px] text-[var(--text-secondary)]">{label}</div>
                    <div className="text-lg font-bold tabular-nums">{fmtNum(Number(value))}</div>
                  </div>
                ))}
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                {statementStage.previewRows.slice(0, 60).map((row) => (
                  <div key={row.rowIndex} className="py-2 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{fmtNum(row.rowIndex)} · {row.name || 'بدون شرح'}</span>
                      <span className={row.status === 'ready' ? 'text-[var(--status-success)]' : row.status === 'duplicate' ? 'text-[var(--brand-gold)]' : 'text-[var(--status-danger)]'}>
                        {row.status === 'ready' ? 'آماده' : row.status === 'duplicate' ? 'تکراری' : row.status === 'invalid' ? 'نامعتبر' : 'ثبت‌شده'}
                      </span>
                    </div>
                    {row.warnings.length > 0 && <div className="text-[var(--status-warning)]">{row.warnings.join(' · ')}</div>}
                    {row.errors.length > 0 && <div className="text-[var(--status-danger)]">{row.errors.join(' · ')}</div>}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setStatementStage(null)} className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs">بستن پیش‌نمایش</button>
                {statementStage.status === 'staged' && (
                  <button type="button" onClick={() => void handleCommitStatementBatch()} disabled={statementFileBusy || statementStage.readyRows === 0} className="min-h-[36px] px-4 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-40">
                    {statementFileBusy ? 'در حال ثبت...' : `ثبت قطعی ${fmtNum(statementStage.readyRows)} تراکنش`}
                  </button>
                )}
              </div>
            </div>
          )}
          {statementHistoryOpen && (
            <div className="rounded-2xl border border-[var(--border-hairline)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-xs">تاریخچه بسته‌های بانکی</div>
                <button type="button" onClick={() => setStatementHistoryOpen(false)} aria-label="بستن تاریخچه" className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center"><X className="w-4 h-4" /></button>
              </div>
              {statementHistory.length === 0 ? <div className="text-xs text-[var(--text-secondary)]">بسته‌ای در تاریخچه وجود ندارد.</div> : statementHistory.map((batch) => (
                <button key={batch.batchId} type="button" disabled={statementHistoryBusy} onClick={() => void handleResumeStatementBatch(batch.batchId)} className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-2.5 flex items-center justify-between gap-2 text-start">
                  <span className="min-w-0 truncate text-xs">{batch.sourceName} · {fmtNum(batch.totalRows)} ردیف</span>
                  <span className={batch.status === 'committed' ? 'text-[var(--status-success)] text-[11px]' : 'text-[var(--status-warning)] text-[11px]'}>{batch.status === 'committed' ? 'ثبت‌شده' : 'ناتمام'}</span>
                </button>
              ))}
            </div>
          )}
        </GlassCard>
      <GlassCard as="section" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">
            {t('صورت‌حساب‌ها و وضعیت تطبیق', 'Statements & Reconciliation Status')}
          </h3>
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {t('تطبیق‌شده:', 'Matched:')} {fmtNum(data?.matchedCount ?? 0)} · {t('باز:', 'Unmatched:')} {fmtNum(data?.unmatchedCount ?? 0)}
          </span>
        </div>
        {(data?.statements.length ?? 0) === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            {t('هنوز ردیف صورت‌حساب بانکی وارد نشده است.', 'No bank statement rows imported yet.')}
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {data?.statements.map((st) => (
              <div key={st.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="tabular-nums">
                    <span className={st.direction === 'in' ? 'text-[var(--status-success)] font-bold' : 'text-[var(--status-danger)] font-bold'}>
                      {st.direction === 'in' ? '+' : '-'}{formatToman(st.amountRial)}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {' · '}{st.txDateIso}
                      {st.counterpartyName ? ` · ${st.counterpartyName}` : ''}
                      {st.referenceNumber ? ` · #${st.referenceNumber}` : ''}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {st.status === 'matched'
                      ? `${t('تطبیق‌شده با امتیاز', 'Matched score')} ${fmtNum(st.matchScore)} — ${st.matchExplanation.join('، ')}`
                      : t('در انتظار تطبیق', 'Unmatched')}
                  </div>
                </div>
                {st.status === 'matched' && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await mutateApiJson({
                          url: `/api/enterprise/treasury/statements/${st.id}/reverse`,
                          method: 'POST',
                          token: authToken,
                          body: {},
                        });
                        await onSuccess(t('تطبیق بانکی لغو شد ✓', 'Match reversed ✓'));
                      } catch (err) {
                        onError(err instanceof Error ? err.message : t('خطا در لغو تطبیق.', 'Reverse failed.'));
                      }
                    }}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t('لغو تطبیق', 'Reverse')}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  );
}
