import { useState } from 'react';
import { Landmark, RotateCcw, Sparkles } from 'lucide-react';
import { todayIsoDate } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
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

interface Props {
  data: TreasuryOverview | null;
  authToken: string | null;
  onSuccess: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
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
