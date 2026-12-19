import { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, Copy, FileSpreadsheet, Link2, Lock, Plus, Share2, ShieldCheck, Sparkles, Trash2, Unlock } from 'lucide-react';
import { ACCOUNT_NAMES, computeTrialBalance } from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, tomanToRial } from '../engine/money.ts';
import { toAsciiDigits, toPersianDigits } from '../engine/persian.ts';
import type { AccountCode } from '../engine/types.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

interface AccountantViewProps {
  workspace: WorkspaceSnapshot;
  token?: string | null;
  onUpdatePeriodLock: (lockedUntilIso: string | null) => Promise<void>;
  onCreateManualJournal?: (payload: {
    dateIso: string;
    description: string;
    lines: Array<{ accountCode: AccountCode; debitRial: number; creditRial: number }>;
  }) => Promise<void>;
}

interface ShareLinkRecord {
  id: string;
  token: string;
  label: string;
  expiresAt: string;
  revoked: boolean;
  createdAt: string;
}

interface DraftManualLine {
  accountCode: AccountCode;
  side: 'debit' | 'credit';
  amountToman: string;
}

export function AccountantView({
  workspace,
  token,
  onUpdatePeriodLock,
  onCreateManualJournal,
}: AccountantViewProps) {
  const [tab, setTab] = useState<'journal' | 'trial' | 'ledger' | 'reconcile' | 'audit' | 'share'>('journal');
  const [selectedAccount, setSelectedAccount] = useState<AccountCode>('1010');
  const [lockInput, setLockInput] = useState<string>(workspace.business.settings.lockedUntilIso ?? todayIsoDate());

  // Read-only Accountant Share Links
  const [shares, setShares] = useState<ShareLinkRecord[]>([]);
  const [shareLabel, setShareLabel] = useState('لینک گزارش حسابدار رسمی');
  const [shareDays, setShareDays] = useState(30);
  const [shareBusy, setShareBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch('/api/accountant/shares', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.shares)) setShares(d.shares);
      })
      .catch(() => {});
  }, [token]);

  const handleCreateShare = async () => {
    if (!token || shareBusy) return;
    setShareBusy(true);
    try {
      const res = await fetch('/api/accountant/shares', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ label: shareLabel, expiresInDays: shareDays }),
      });
      const d = await res.json();
      if (res.ok && d.share) {
        setShares((prev) => [d.share, ...prev]);
      }
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeShare = async (id: string) => {
    if (!token) return;
    const res = await fetch(`/api/accountant/shares/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setShares((prev) => prev.map((s) => (s.id === id ? { ...s, revoked: true } : s)));
    }
  };

  const buildShareUrl = (shareToken: string) => {
    if (typeof window === 'undefined') return `?share=${shareToken}`;
    return `${window.location.origin}/?share=${shareToken}`;
  };

  // Manual Journal Composer
  const [showManualForm, setShowManualForm] = useState(false);
  const [manDateIso, setManDateIso] = useState(todayIsoDate());
  const [manDesc, setManDesc] = useState('');
  const [manLines, setManLines] = useState<DraftManualLine[]>([
    { accountCode: '1020', side: 'debit', amountToman: '' },
    { accountCode: '4100', side: 'credit', amountToman: '' },
  ]);
  const [manBusy, setManBusy] = useState(false);
  const [manErr, setManErr] = useState<string | null>(null);

  // Bank Statement Reconciliation
  const [bankCsv, setBankCsv] = useState('');
  const [bankUnit, setBankUnit] = useState<'toman' | 'rial'>('toman');

  const trialRows = computeTrialBalance(workspace.journalEntries);
  const sumDebit = trialRows.reduce((s, r) => s + r.debitTotalRial, 0);
  const sumCredit = trialRows.reduce((s, r) => s + r.creditTotalRial, 0);

  const openDrafts = workspace.invoices.filter((i) => i.status === 'draft').length;
  const bouncedChecks = workspace.checks.filter((c) => c.status === 'bounced').length;
  const moadianIssues = workspace.invoices.filter(
    (i) => workspace.business.settings.enableMoadianPrep && i.moadianStatus && !i.moadianStatus.ready
  ).length;

  const manualTotals = useMemo(() => {
    let debitRial = 0;
    let creditRial = 0;
    for (const l of manLines) {
      const tom = parseInt(toAsciiDigits(l.amountToman).replace(/[^\d]/g, ''), 10) || 0;
      const rial = tomanToRial(tom);
      if (l.side === 'debit') debitRial += rial;
      else creditRial += rial;
    }
    return { debitRial, creditRial, balanced: debitRial > 0 && debitRial === creditRial };
  }, [manLines]);

  const bankReconciliation = useMemo(() => {
    const ledgerBankRows = workspace.journalEntries.flatMap((entry) =>
      entry.lines
        .filter((l) => l.accountCode === '1020')
        .map((l, idx) => ({
          id: `${entry.id}_${idx}`,
          dateIso: entry.dateIso,
          description: entry.description,
          signedRial: l.debitRial - l.creditRial,
        }))
    );

    const parsedBank = bankCsv
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const cols = line.split(/[,،;\t]/).map((c) => c.trim());
        const rawNumStr = toAsciiDigits(cols[2] ?? cols[1] ?? '0').replace(/[^\d-]/g, '');
        const rawNum = parseInt(rawNumStr, 10) || 0;
        const amountRial = bankUnit === 'toman' ? rawNum * 10 : rawNum;
        return {
          idx,
          dateText: cols[0] || todayIsoDate(),
          desc: cols[1] || 'تراکنش بانکی',
          signedRial: amountRial,
        };
      })
      .filter((r) => r.signedRial !== 0);

    const usedLedgerIds = new Set<string>();
    const bankMatched: Array<{
      bank: (typeof parsedBank)[number];
      ledger?: (typeof ledgerBankRows)[number];
    }> = [];

    for (const b of parsedBank) {
      const match = ledgerBankRows.find(
        (l) => !usedLedgerIds.has(l.id) && l.signedRial === b.signedRial
      );
      if (match) usedLedgerIds.add(match.id);
      bankMatched.push({ bank: b, ledger: match });
    }

    const unmatchedLedger = ledgerBankRows.filter((l) => !usedLedgerIds.has(l.id));
    return { bankMatched, unmatchedLedger, ledgerBankRows };
  }, [bankCsv, bankUnit, workspace.journalEntries]);

  const handleSubmitManualJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateManualJournal) return;
    setManErr(null);
    if (!manDesc.trim()) {
      setManErr('شرح سند الزامی است.');
      return;
    }
    if (!manualTotals.balanced) {
      setManErr('جمع بدهکار و بستانکار باید دقیقاً برابر و غیرصفر باشد.');
      return;
    }
    setManBusy(true);
    try {
      const lines = manLines.map((l) => {
        const tom = parseInt(toAsciiDigits(l.amountToman).replace(/[^\d]/g, ''), 10) || 0;
        const rial = tomanToRial(tom);
        return {
          accountCode: l.accountCode,
          debitRial: l.side === 'debit' ? rial : 0,
          creditRial: l.side === 'credit' ? rial : 0,
        };
      });
      await onCreateManualJournal({ dateIso: manDateIso, description: manDesc.trim(), lines });
      setManDesc('');
      setManLines([
        { accountCode: '1020', side: 'debit', amountToman: '' },
        { accountCode: '4100', side: 'credit', amountToman: '' },
      ]);
      setShowManualForm(false);
    } catch (err) {
      setManErr(err instanceof Error ? err.message : 'خطا در ثبت سند');
    } finally {
      setManBusy(false);
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">نمای حسابدار (دفتر کل و روزنامه)</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            ثبت‌های دوطرفه خودکار و دستی، تراز آزمایشی، مغایرت بانکی، قفل دوره و گزارش رخدادها
          </p>
        </div>

        {/* Period Lock quick control */}
        <div className="soft-card px-4 py-2.5 flex flex-wrap items-center gap-2">
          {workspace.business.settings.lockedUntilIso ? (
            <>
              <Lock className="w-4 h-4 text-[var(--status-warning)]" />
              <span className="text-xs font-medium">
                دوره تا {jalaliDateLabel(workspace.business.settings.lockedUntilIso)} قفل است
              </span>
              <button
                type="button"
                onClick={() => onUpdatePeriodLock(null)}
                className="text-xs text-[var(--brand-primary)] hover:underline mr-2 cursor-pointer"
              >
                باز کردن قفل
              </button>
            </>
          ) : (
            <>
              <Unlock className="w-4 h-4 text-[var(--status-success)]" />
              <input
                type="date"
                value={lockInput}
                onChange={(e) => setLockInput(e.target.value)}
                className="text-xs bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-lg px-2 py-1"
              />
              <button
                type="button"
                onClick={() => onUpdatePeriodLock(lockInput)}
                className="px-3 py-1 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer"
              >
                قفل دوره تا این تاریخ
              </button>
            </>
          )}
        </div>
      </div>

      {/* AI Ledger Audit Strip */}
      <div className="soft-card p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm tabular-nums">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0" />
          <span>
            کنترل هوشمند اسناد: تراز دفتر روزنامه <strong>{sumDebit === sumCredit ? 'متوازن ✓' : 'نامتوازن'}</strong> ·{' '}
            {toPersianDigits(openDrafts)} پیش‌نویس باز · {toPersianDigits(bouncedChecks)} چک برگشتی
            {workspace.business.settings.enableMoadianPrep && ` · ${toPersianDigits(moadianIssues)} فاکتور نیازمند کد اقتصادی مودیان`}
          </span>
        </div>
        {onCreateManualJournal && (
          <button
            type="button"
            onClick={() => {
              setTab('journal');
              setShowManualForm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ثبت سند دستی تراز</span>
          </button>
        )}
      </div>

      {/* Manual Journal Composer */}
      {showManualForm && onCreateManualJournal && (
        <form onSubmit={handleSubmitManualJournal} className="soft-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">ثبت سند حسابداری دستی (تراز دوطرفه اجباری)</h2>
            <span
              className={`text-xs font-semibold tabular-nums ${
                manualTotals.balanced ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'
              }`}
            >
              بدهکار: {formatToman(manualTotals.debitRial)} · بستانکار: {formatToman(manualTotals.creditRial)}
            </span>
          </div>

          {manErr && <div className="text-xs text-[var(--status-danger)]">{manErr}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <input
              type="date"
              value={manDateIso}
              onChange={(e) => setManDateIso(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
            />
            <input
              type="text"
              value={manDesc}
              onChange={(e) => setManDesc(e.target.value)}
              placeholder="شرح سند حسابداری (مثلاً تعدیل افتتاحیه یا انتقال بین صندوق و بانک)"
              className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
            />
          </div>

          <div className="space-y-2">
            {manLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs items-center">
                <select
                  value={line.accountCode}
                  onChange={(e) =>
                    setManLines((prev) =>
                      prev.map((p, i) => (i === idx ? { ...p, accountCode: e.target.value as AccountCode } : p))
                    )
                  }
                  className="sm:col-span-5 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  {(Object.keys(ACCOUNT_NAMES) as AccountCode[]).map((code) => (
                    <option key={code} value={code}>
                      {toPersianDigits(code)} — {ACCOUNT_NAMES[code]}
                    </option>
                  ))}
                </select>
                <select
                  value={line.side}
                  onChange={(e) =>
                    setManLines((prev) =>
                      prev.map((p, i) =>
                        i === idx ? { ...p, side: e.target.value === 'credit' ? 'credit' : 'debit' } : p
                      )
                    )
                  }
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  <option value="debit">بدهکار</option>
                  <option value="credit">بستانکار</option>
                </select>
                <input
                  type="text"
                  value={line.amountToman}
                  onChange={(e) =>
                    setManLines((prev) =>
                      prev.map((p, i) => (i === idx ? { ...p, amountToman: e.target.value } : p))
                    )
                  }
                  placeholder="مبلغ (تومان)"
                  className="sm:col-span-4 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <button
                  type="button"
                  aria-label="حذف ردیف"
                  disabled={manLines.length <= 2}
                  onClick={() => setManLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 w-9 h-9 rounded-xl hover:bg-red-500/10 text-[var(--status-danger)] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setManLines((prev) => [...prev, { accountCode: '1010', side: 'debit', amountToman: '' }])
              }
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
            >
              + افزودن ردیف
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowManualForm(false)}
                className="px-4 py-2 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={manBusy || !manualTotals.balanced}
                className="px-5 py-2 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {manBusy ? 'در حال ثبت...' : 'ثبت قطعی سند تراز'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
        {[
          { id: 'journal' as const, label: `دفتر روزنامه (${toPersianDigits(workspace.journalEntries.length)})` },
          { id: 'trial' as const, label: 'تراز آزمایشی حساب‌ها' },
          { id: 'ledger' as const, label: 'گردش دفتر کل' },
          { id: 'reconcile' as const, label: 'مغایرت‌گیری بانک (CSV)' },
          { id: 'audit' as const, label: `گزارش رخدادها (${toPersianDigits(workspace.auditLogs.length)})` },
          ...(token ? [{ id: 'share' as const, label: 'اشتراک فقط‌خواندنی با حسابدار' }] : []),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
              tab === t.id
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'journal' && (
        <div className="space-y-3">
          {workspace.journalEntries.map((entry) => (
            <div key={entry.id} className="soft-card p-4 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[var(--border-hairline)]">
                <div className="font-semibold text-sm flex items-center gap-2">
                  <span>{entry.description}</span>
                  {entry.isReversal && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-red-500/12 text-[var(--status-danger)]">
                      سند برگردان
                    </span>
                  )}
                </div>
                <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                  {jalaliDateLabel(entry.dateIso)}
                </span>
              </div>
              <table className="w-full text-xs sm:text-sm tabular-nums">
                <thead>
                  <tr className="text-[var(--text-secondary)] text-right border-b border-[var(--border-hairline)]">
                    <th className="py-1.5 font-medium">کد حساب</th>
                    <th className="py-1.5 font-medium">نام حساب</th>
                    <th className="py-1.5 font-medium text-left">بدهکار</th>
                    <th className="py-1.5 font-medium text-left">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {entry.lines.map((line, idx) => (
                    <tr key={idx}>
                      <td className="py-2 text-[var(--text-secondary)]">{toPersianDigits(line.accountCode)}</td>
                      <td className="py-2 font-medium">{line.accountName}</td>
                      <td className="py-2 text-left font-medium">
                        {line.debitRial > 0 ? formatToman(line.debitRial) : '—'}
                      </td>
                      <td className="py-2 text-left font-medium">
                        {line.creditRial > 0 ? formatToman(line.creditRial) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {tab === 'trial' && (
        <div className="soft-card p-4 overflow-x-auto">
          <table className="w-full text-xs sm:text-sm tabular-nums">
            <thead>
              <tr className="text-[var(--text-secondary)] text-right border-b border-[var(--border-hairline)]">
                <th className="py-2 font-medium">کد</th>
                <th className="py-2 font-medium">حساب</th>
                <th className="py-2 font-medium text-left">گردش بدهکار</th>
                <th className="py-2 font-medium text-left">گردش بستانکار</th>
                <th className="py-2 font-medium text-left">مانده خالص</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {trialRows.map((row) => (
                <tr key={row.accountCode}>
                  <td className="py-2.5 text-[var(--text-secondary)]">{toPersianDigits(row.accountCode)}</td>
                  <td className="py-2.5 font-medium">{row.accountName}</td>
                  <td className="py-2.5 text-left">{formatToman(row.debitTotalRial)}</td>
                  <td className="py-2.5 text-left">{formatToman(row.creditTotalRial)}</td>
                  <td className="py-2.5 text-left font-semibold">
                    {formatToman(Math.abs(row.netBalanceRial))}{' '}
                    <span className="text-xs font-normal text-[var(--text-secondary)]">
                      {row.netBalanceRial >= 0 ? 'بد' : 'بس'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--border-hairline)] font-bold">
                <td colSpan={2} className="py-3">
                  جمع کل تراز آزمایشی (تراز کامل ✓)
                </td>
                <td className="py-3 text-left text-[var(--brand-primary)]">{formatToman(sumDebit)}</td>
                <td className="py-3 text-left text-[var(--brand-primary)]">{formatToman(sumCredit)}</td>
                <td className="py-3 text-left text-[var(--status-success)]">
                  {sumDebit === sumCredit ? '۰ (تراز)' : 'نامتوازن'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {tab === 'ledger' && (() => {
        const ledgerLines = workspace.journalEntries.flatMap((entry) =>
          entry.lines
            .filter((l) => l.accountCode === selectedAccount)
            .map((l) => ({
              entryId: entry.id,
              dateIso: entry.dateIso,
              description: entry.description,
              debitRial: l.debitRial,
              creditRial: l.creditRial,
            }))
        );
        return (
          <div className="soft-card p-4 space-y-4 overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">گردش تفصیلی حساب در دفتر کل</div>
              <select
                value={selectedAccount}
                onChange={(e) => setSelectedAccount(e.target.value as AccountCode)}
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              >
                {trialRows.map((row) => (
                  <option key={row.accountCode} value={row.accountCode}>
                    {toPersianDigits(row.accountCode)} — {row.accountName}
                  </option>
                ))}
              </select>
            </div>
            {ledgerLines.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-4">گردشی برای این حساب ثبت نشده است.</p>
            ) : (
              <table className="w-full text-xs sm:text-sm tabular-nums">
                <thead>
                  <tr className="text-[var(--text-secondary)] text-right border-b border-[var(--border-hairline)]">
                    <th className="py-2 font-medium">تاریخ</th>
                    <th className="py-2 font-medium">شرح سند</th>
                    <th className="py-2 font-medium text-left">بدهکار</th>
                    <th className="py-2 font-medium text-left">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {ledgerLines.map((row, i) => (
                    <tr key={`${row.entryId}_${i}`}>
                      <td className="py-2.5 text-[var(--text-secondary)]">{jalaliDateLabel(row.dateIso)}</td>
                      <td className="py-2.5 font-medium">{row.description}</td>
                      <td className="py-2.5 text-left">{row.debitRial > 0 ? formatToman(row.debitRial) : '—'}</td>
                      <td className="py-2.5 text-left">{row.creditRial > 0 ? formatToman(row.creditRial) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })()}

      {tab === 'reconcile' && (
        <div className="soft-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>مغایرت‌گیری صورت‌حساب بانکی (حساب ۱۰۲۰)</span>
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                ردیف‌های صورت‌حساب بانک را با فرمت «تاریخ، شرح، مبلغ (+واریز / -برداشت)» وارد کنید تا با دفتر کل بانک تطبیق داده شوند.
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-[var(--bg-surface-muted)] p-1 text-xs">
              <button
                type="button"
                onClick={() => setBankUnit('toman')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${
                  bankUnit === 'toman' ? 'bg-[var(--bg-surface)] font-semibold' : ''
                }`}
              >
                تومان
              </button>
              <button
                type="button"
                onClick={() => setBankUnit('rial')}
                className={`px-3 py-1 rounded-lg cursor-pointer ${
                  bankUnit === 'rial' ? 'bg-[var(--bg-surface)] font-semibold' : ''
                }`}
              >
                ریال
              </button>
            </div>
          </div>

          <textarea
            rows={4}
            value={bankCsv}
            onChange={(e) => setBankCsv(e.target.value)}
            placeholder={'نمونه:\n1405-09-12, واریز آقای رضایی, 6100000\n1405-09-14, پرداخت به پارس‌دشت, -8000000'}
            className="w-full p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono"
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-2">
              <div className="font-bold">نتیجه تطبیق ردیف‌های بانک ({toPersianDigits(bankReconciliation.bankMatched.length)})</div>
              {bankReconciliation.bankMatched.length === 0 ? (
                <div className="text-[var(--text-secondary)]">صورت‌حساب بانکی وارد نشده است.</div>
              ) : (
                bankReconciliation.bankMatched.map((item) => (
                  <div
                    key={item.bank.idx}
                    className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">{item.bank.desc}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">{item.bank.dateText}</div>
                    </div>
                    <div className="text-left tabular-nums">
                      <div className="font-bold">{formatToman(item.bank.signedRial)}</div>
                      {item.ledger ? (
                        <div className="text-[11px] text-[var(--status-success)] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>تطبیق با: {item.ledger.description}</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-[var(--status-warning)]">مغایرت (در دفتر یافت نشد)</div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-2">
              <div className="font-bold">
                گردش‌های دفتر بانک بدون ردیف متناظر در فایل ({toPersianDigits(bankReconciliation.unmatchedLedger.length)})
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1.5">
                {bankReconciliation.unmatchedLedger.map((l) => (
                  <div
                    key={l.id}
                    className="p-2 rounded-xl bg-[var(--bg-surface)] flex items-center justify-between gap-2 tabular-nums"
                  >
                    <span className="truncate">{l.description}</span>
                    <span className="font-semibold shrink-0">{formatToman(l.signedRial)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="soft-card divide-y divide-[var(--border-hairline)]">
          {workspace.auditLogs.map((log) => (
            <div key={log.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-primary)] mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-medium">{log.action}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5">{log.summary}</div>
                </div>
              </div>
              <div className="text-xs text-[var(--text-secondary)] tabular-nums shrink-0">
                {log.userName} ({log.userRole}) · {jalaliDateLabel(log.timestampIso)}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'share' && token && (
        <div className="soft-card p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold">اشتراک فقط‌خواندنی با حسابدار بیرون از مجموعه</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                حسابدار فقط دفتر روزنامه، تراز آزمایشی، خلاصه سود و زیان و ترازنامه را می‌بیند؛ بدون امکان تغییر سند و بدون نمایش شماره تماس یا رمز عبور کاربران.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs items-center">
            <input
              type="text"
              value={shareLabel}
              onChange={(e) => setShareLabel(e.target.value)}
              placeholder="عنوان لینک (مثلاً حسابدار فصل پاییز)"
              className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
            />
            <select
              value={shareDays}
              onChange={(e) => setShareDays(Number(e.target.value))}
              className="px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
            >
              <option value={7}>اعتبار ۷ روز</option>
              <option value={30}>اعتبار ۳۰ روز</option>
              <option value={90}>اعتبار ۹۰ روز</option>
            </select>
            <button
              type="button"
              disabled={shareBusy}
              onClick={handleCreateShare}
              className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>{shareBusy ? 'در حال ساخت…' : 'ساخت لینک گزارش'}</span>
            </button>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
            {shares.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] py-3 text-center">
                هنوز لینک اشتراکی ایجاد نشده است.
              </div>
            ) : (
              shares.map((s) => {
                const url = buildShareUrl(s.token);
                const expired = s.expiresAt < todayIsoDate();
                const active = !s.revoked && !expired;
                return (
                  <div
                    key={s.id}
                    className="p-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold flex items-center gap-2">
                        <span>{s.label}</span>
                        <span
                          className={`text-[11px] font-medium ${
                            active ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'
                          }`}
                        >
                          {s.revoked ? 'لغو شده' : expired ? 'منقضی شده' : 'فعال ✓'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] tabular-nums truncate">
                        انقضا: {jalaliDateLabel(s.expiresAt)} · {url}
                      </div>
                    </div>
                    {active && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(url);
                            setCopiedId(s.id);
                            setTimeout(() => setCopiedId((curr) => (curr === s.id ? null : curr)), 2000);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === s.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === s.id ? 'کپی شد ✓' : 'کپی لینک'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRevokeShare(s.id)}
                          className="px-3 py-1.5 rounded-xl bg-red-500/10 text-[var(--status-danger)] font-medium cursor-pointer"
                        >
                          لغو دسترسی
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
