import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  FileSpreadsheet,
  Fingerprint,
  Radar,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  computeAiAuthorityMetrics,
  computeAnomalyAndCollusionRadar,
  computeTaxDryRun,
  computeTimeMachineSnapshots,
  computeTrustHandshakeSummary,
} from '../engine/governance.ts';
import { jalaliDateLabel } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { useI18n } from '../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { GlassCard } from './os/GlassPrimitives.tsx';

interface GovernanceIntelligencePanelProps {
  mode: 'intelligence' | 'ai_workforce';
  workspace: WorkspaceSnapshot;
}

export function GovernanceIntelligencePanel({
  mode,
  workspace,
}: GovernanceIntelligencePanelProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));

  const snapshots = useMemo(
    () => computeTimeMachineSnapshots(workspace.journalEntries),
    [workspace.journalEntries]
  );
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const effectiveIndex =
    snapshots.length === 0
      ? 0
      : Math.min(snapshots.length - 1, replayIndex ?? snapshots.length - 1);
  const activeSnap = snapshots[effectiveIndex] ?? null;

  const radarAlerts = useMemo(
    () =>
      computeAnomalyAndCollusionRadar(
        workspace.invoices,
        workspace.products,
        workspace.auditLogs,
        workspace.userPolicies ?? []
      ),
    [workspace.invoices, workspace.products, workspace.auditLogs, workspace.userPolicies]
  );

  const taxDryRun = useMemo(
    () => computeTaxDryRun(workspace.invoices, workspace.expenses),
    [workspace.invoices, workspace.expenses]
  );

  const authorityMetrics = useMemo(
    () =>
      computeAiAuthorityMetrics(
        workspace.reviewQueue,
        workspace.invoices,
        workspace.workPods ?? [],
        workspace.auditLogs
      ),
    [workspace.reviewQueue, workspace.invoices, workspace.workPods, workspace.auditLogs]
  );

  const [selectedPartyId, setSelectedPartyId] = useState<string>(
    workspace.parties[0]?.id ?? ''
  );
  const [copiedCode, setCopiedCode] = useState(false);

  const activeParty =
    workspace.parties.find((p) => p.id === selectedPartyId) ?? workspace.parties[0] ?? null;
  const handshake = useMemo(
    () =>
      activeParty
        ? computeTrustHandshakeSummary(activeParty, workspace.invoices, workspace.checks)
        : null,
    [activeParty, workspace.invoices, workspace.checks]
  );

  const handleCopyHandshake = async () => {
    if (!handshake) return;
    try {
      await navigator.clipboard?.writeText(handshake.verificationCode);
    } catch {
      // Safe fallback when clipboard API is unavailable in sandboxed browsers
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  if (mode === 'ai_workforce') {
    return (
      <div className="space-y-4">
        {/* Dynamic AI Authority Contract Telemetry */}
        <GlassCard as="section" className="p-4 sm:p-5 space-y-4" aria-label={t('سنجش قرارداد اختیار هوش مصنوعی', 'AI authority contract metrics')}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  {t('قرارداد پویای اختیار هوش مصنوعی (آمار زنده)', 'Dynamic AI Authority Contract (Live Telemetry)')}
                </h2>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  {t(
                    'هیچ خروجی AI یا OCR بدون تأیید انسانی در دفتر کل ثبت نمی‌شود.',
                    'Zero AI or OCR outputs can post directly to the ledger without human approval.'
                  )}
                </p>
              </div>
            </div>

            <div className="text-end tabular-nums">
              <div className="text-[11px] text-[var(--text-secondary)]">{t('انطباق کنترل انسانی', 'Human Gate Compliance')}</div>
              <div className="text-lg font-bold text-[var(--status-success)]">
                {fmtNum(authorityMetrics.humanApprovalCompliancePct)}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('ثبت مستقیم AI', 'AI Direct Posts')}</div>
              <div className="text-base font-bold text-[var(--status-success)] mt-0.5">
                {fmtNum(authorityMetrics.aiDirectPostsCount)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('OCR قفل‌شده', 'Locked OCR')}</div>
              <div className="text-base font-bold text-[var(--status-warning)] mt-0.5">
                {fmtNum(authorityMetrics.lockedOcrCount)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('پیش‌نویس منتظر تأیید', 'Pending Drafts')}</div>
              <div className="text-base font-bold text-[var(--brand-primary)] mt-0.5">
                {fmtNum(authorityMetrics.draftInvoicesCount)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('تحویل‌های باز تیم', 'Open Handoffs')}</div>
              <div className="text-base font-bold text-[var(--text-primary)] mt-0.5">
                {fmtNum(authorityMetrics.openPodHandoffsCount)}
              </div>
            </div>
          </div>
        </GlassCard>

        {/* Trust-Ledger Handshake Generator */}
        <GlassCard as="section" className="p-4 sm:p-5 space-y-3" aria-label={t('دست‌دادن اعتماد دفتر کل', 'Trust-Ledger Handshake')}>
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Fingerprint className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {t('کد تطبیق Trust-Ledger (تأیید دوطرفه صورت‌حساب)', 'Trust-Ledger Handshake Verification')}
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                {t(
                  'اثرانگشت قطعی برای تطبیق مانده و تعداد اسناد قطعی با مشتری یا تأمین‌کننده بدون افشای کل دفتر.',
                  'Deterministic fingerprint to reconcile balances with a customer or vendor without exposing the full ledger.'
                )}
              </p>
            </div>
          </div>

          {workspace.parties.length === 0 || !handshake ? (
            <div className="text-xs text-[var(--text-secondary)] py-3">
              {t('طرف‌حسابی برای تولید کد تطبیق ثبت نشده است.', 'No parties registered yet to generate a handshake code.')}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t('انتخاب طرف‌حساب برای تطبیق', 'Select party for handshake')}
                  value={activeParty?.id ?? ''}
                  onChange={(e) => {
                    setSelectedPartyId(e.target.value);
                    setCopiedCode(false);
                  }}
                  className="flex-1 min-w-[200px] min-h-[42px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
                >
                  {workspace.parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleCopyHandshake}
                  className="min-h-[42px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedCode ? <CheckCircle2 className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedCode ? t('کپی شد', 'Copied') : t('کپی کد تطبیق', 'Copy Code')}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--text-secondary)]">{t('کد اثرانگشت', 'Fingerprint Code')}</div>
                  <div className="font-mono font-bold text-[var(--brand-primary)] mt-0.5 text-sm">
                    {handshake.verificationCode}
                  </div>
                </div>
                <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--text-secondary)]">{t('اسناد قطعی / چک‌های باز', 'Confirmed / Open Checks')}</div>
                  <div className="font-bold text-[var(--text-primary)] mt-0.5">
                    {fmtNum(handshake.confirmedInvoicesCount)} / {fmtNum(handshake.openChecksCount)}
                  </div>
                </div>
                <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--text-secondary)]">{t('گردش قطعی خالص', 'Net Confirmed Volume')}</div>
                  <div className="font-bold text-[var(--text-primary)] mt-0.5">
                    {formatToman(handshake.netBilledRial)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </GlassCard>
      </div>
    );
  }

  // mode === 'intelligence'
  return (
    <div className="space-y-4">
      {/* 1. Time-Machine Replay */}
      <GlassCard as="section" className="p-4 sm:p-5 space-y-3" aria-label={t('بازپخش زمانی دفتر کل', 'Time-Machine Replay')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
            <Clock className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            <span>{t('بازپخش زمانی کسب‌وکار (Time-Machine Replay)', 'Business Time-Machine Replay')}</span>
          </div>
          {activeSnap && (
            <span className="text-xs font-semibold text-[var(--brand-primary)] tabular-nums">
              {jalaliDateLabel(activeSnap.dateIso)}
            </span>
          )}
        </div>

        {!activeSnap ? (
          <div className="text-xs text-[var(--text-secondary)] py-2">
            {t('هنوز سند حسابداری ثبت‌شده‌ای برای بازپخش تاریخی وجود ندارد.', 'No posted journal entries available for historical replay yet.')}
          </div>
        ) : (
          <div className="space-y-3">
            {snapshots.length > 1 && (
              <input
                type="range"
                aria-label={t('انتخاب تاریخ بازپخش زمانی', 'Select historical replay date')}
                min={0}
                max={snapshots.length - 1}
                value={effectiveIndex}
                onChange={(e) => setReplayIndex(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)] cursor-pointer"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
              <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <div className="text-[var(--text-secondary)]">{t('نقدینگی تجمعی در آن تاریخ', 'Cumulative Liquidity')}</div>
                <div className="text-base font-bold text-[var(--text-primary)] mt-0.5">
                  {formatToman(activeSnap.cumulativeLiquidRial)}
                </div>
              </div>
              <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <div className="text-[var(--text-secondary)]">{t('فروش خالص تجمعی', 'Cumulative Net Sales')}</div>
                <div className="text-base font-bold text-[var(--status-success)] mt-0.5">
                  {formatToman(activeSnap.cumulativeNetSalesRial)}
                </div>
              </div>
              <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <div className="text-[var(--text-secondary)]">{t('تعداد اسناد دفتر کل تا این روز', 'Cumulative Journal Entries')}</div>
                <div className="text-base font-bold text-[var(--brand-primary)] mt-0.5">
                  {fmtNum(activeSnap.cumulativeEntriesCount)}
                </div>
              </div>
            </div>
          </div>
        )}
      </GlassCard>

      {/* 2. Collusion & Anomaly Radar + Tax Dry-Run */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard as="section" className="p-4 sm:p-5 space-y-3" aria-label={t('رادار انحراف و تبانی', 'Collusion and anomaly radar')}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
              <Radar className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
              <span>{t('رادار انحراف و تبانی', 'Collusion & Anomaly Radar')}</span>
            </div>
            <span className="text-xs text-[var(--text-secondary)] tabular-nums">
              {fmtNum(radarAlerts.length)} {t('هشدار', 'alerts')}
            </span>
          </div>

          {radarAlerts.length === 0 ? (
            <div className="text-xs text-[var(--status-success)] font-medium flex items-center gap-1.5 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{t('هیچ الگوی مشکوک، سند تکراری یا عبور از سقف تأیید دیده نشد.', 'No duplicate invoices, price anomalies, or policy breaches detected.')}</span>
            </div>
          ) : (
            <div className="space-y-2">
              {radarAlerts.slice(0, 5).map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded-2xl border p-3 text-xs space-y-1 ${
                    alert.severity === 'high'
                      ? 'border-[var(--status-danger)]/40 bg-[var(--status-danger)]/8'
                      : 'border-[var(--status-warning)]/40 bg-[var(--status-warning)]/8'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-bold flex items-center gap-1.5 ${alert.severity === 'high' ? 'text-[var(--status-danger)]' : 'text-[var(--status-warning)]'}`}>
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>{alert.titleFa}</span>
                    </span>
                    {typeof alert.amountRial === 'number' && (
                      <span className="font-bold tabular-nums">{formatToman(alert.amountRial)}</span>
                    )}
                  </div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">{alert.detailFa}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        {/* 3. Tax & VAT Dry-Run Estimator */}
        <GlassCard as="section" className="p-4 sm:p-5 space-y-3" aria-label={t('برآورد آزمایشی مالیات و ارزش افزوده', 'Tax and VAT dry-run')}>
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
            <FileSpreadsheet className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            <span>{t('برآورد آزمایشی ارزش افزوده (Tax Dry-Run)', 'VAT / Tax Dry-Run Estimator')}</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('ارزش افزوده فروش', 'Output VAT')}</div>
              <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                {formatToman(taxDryRun.outputVatRial)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('اعتبار خرید (تهاتر)', 'Input VAT Credit')}</div>
              <div className="text-sm font-bold text-[var(--status-success)] mt-0.5">
                {formatToman(taxDryRun.inputVatRial)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('خالص قابل پرداخت / بستانکاری', 'Net VAT Estimate')}</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  taxDryRun.netVatPayableRial > 0
                    ? 'text-[var(--status-warning)]'
                    : 'text-[var(--status-success)]'
                }`}
              >
                {formatToman(taxDryRun.netVatPayableRial)}
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
              <div className="text-[var(--text-secondary)]">{t('هزینه‌های قطعی ثبت‌شده', 'Confirmed Expenses')}</div>
              <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                {formatToman(taxDryRun.deductibleExpensesRial)}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
            {taxDryRun.disclaimerFa}
          </p>
        </GlassCard>
      </div>
    </div>
  );
}
