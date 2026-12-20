import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarArrowUp,
  CheckCircle2,
  ClipboardCheck,
  Download,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, fetchApiJson, mutateApiJson } from '../../lib/apiClient.ts';
import { GlassSheet } from '../os/GlassPrimitives.tsx';

export interface DailyClosingBriefData {
  dateIso: string;
  dateJalali: string;
  tomorrowIso: string;
  roleId: string;
  dataScope: 'full' | 'sales' | 'warehouse' | 'buyer' | 'hr';
  metrics: {
    tasksCompletedToday: number;
    tasksOpenCount: number;
    tasksOverdueCount: number;
    pendingApprovalsCount: number;
    pendingOcrCount: number;
    missionsCompletedToday: number;
    missionsFailedToday: number;
    missionsWaitingApproval: number;
    openRisksCount: number;
    salesTodayRial: number | null;
    purchasesTodayRial: number | null;
    totalLiquidRial: number | null;
    confirmedInvoicesToday: number | null;
  };
  completedTasksToday: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    dueDateIso?: string;
    assigneeName?: string;
    isOverdue: boolean;
    canAct: boolean;
  }>;
  openTasks: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    dueDateIso?: string;
    assigneeName?: string;
    isOverdue: boolean;
    canAct: boolean;
  }>;
  overdueTasks: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    dueDateIso?: string;
    assigneeName?: string;
    isOverdue: boolean;
    canAct: boolean;
  }>;
  pendingApprovalsPreview: Array<{
    id: string;
    title: string;
    priority: string;
    canApprove: boolean;
  }>;
  openRisks: Array<{
    id: string;
    category: string;
    severity: 'critical' | 'high' | 'medium';
    titleFa: string;
    titleEn: string;
    detailFa: string;
    detailEn: string;
    targetPillar: 'workflow' | 'finance_people' | 'command';
    targetSubTarget: string;
  }>;
  tomorrowPriorities: Array<{
    id: string;
    titleFa: string;
    titleEn: string;
    reasonFa: string;
    reasonEn: string;
    kind: 'task' | 'risk' | 'approval';
  }>;
  savedLog: {
    noteText: string;
    keptRiskIds: string[];
    deferredTaskIds: string[];
    completedTaskIds: string[];
    updatedAtIso: string;
  } | null;
}

interface DailyClosingSheetProps {
  open: boolean;
  onClose: () => void;
  authToken: string | null;
  onNavigate?: (pillar: 'workflow' | 'finance_people' | 'command', subTarget?: string) => void;
  onRefreshWorkspace?: () => Promise<void>;
  onToast?: (msg: string) => void;
  /** Optional injected loader for tests. */
  loadBriefOverride?: () => Promise<DailyClosingBriefData>;
}

export function DailyClosingSheet({
  open,
  onClose,
  authToken,
  onNavigate,
  onRefreshWorkspace,
  onToast,
  loadBriefOverride,
}: DailyClosingSheetProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [brief, setBrief] = useState<DailyClosingBriefData | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const loadBrief = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const data = loadBriefOverride
        ? await loadBriefOverride()
        : await fetchApiJson<DailyClosingBriefData>({
            url: '/api/experience/daily-closing',
            token: authToken,
          });
      setBrief(data);
      setNoteText(data.savedLog?.noteText ?? '');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t('خطا در دریافت جمع‌بندی پایان روز کاری.', 'Failed to load Daily Closing brief.')
      );
    } finally {
      setLoading(false);
    }
  }, [authToken, loadBriefOverride, t]);

  useEffect(() => {
    if (open) {
      void loadBrief();
    }
  }, [open, loadBrief]);

  const runAction = async (
    actionKey: string,
    payload: {
      action: 'complete_task' | 'defer_task_tomorrow' | 'save_closing';
      taskId?: string;
      noteText?: string;
      keptRiskIds?: string[];
    },
    successLabel: string
  ) => {
    setBusyId(actionKey);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await mutateApiJson<{ ok: true; brief: DailyClosingBriefData }>({
        url: '/api/experience/daily-closing/action',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          ...payload,
          dateIso: brief?.dateIso,
        },
      });
      setBrief(res.brief);
      setFeedbackMsg(successLabel);
      onToast?.(successLabel);
      if (onRefreshWorkspace) {
        await onRefreshWorkspace();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t('انجام عملیات ناموفق بود.', 'Action failed.')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleExportText = () => {
    if (!brief) return;
    const lines = [
      `Beris Daily Closing Brief — ${brief.dateJalali} (${brief.dateIso})`,
      `Completed today: ${brief.metrics.tasksCompletedToday}`,
      `Open tasks: ${brief.metrics.tasksOpenCount} (Overdue: ${brief.metrics.tasksOverdueCount})`,
      `Pending approvals: ${brief.metrics.pendingApprovalsCount}`,
      `Pending OCR reviews: ${brief.metrics.pendingOcrCount}`,
      `AI missions: completed=${brief.metrics.missionsCompletedToday}, waiting=${brief.metrics.missionsWaitingApproval}, failed=${brief.metrics.missionsFailedToday}`,
      `Open risks: ${brief.metrics.openRisksCount}`,
      ...(brief.metrics.salesTodayRial !== null ? [`Sales today: ${formatToman(brief.metrics.salesTodayRial)}`] : []),
      ...(brief.metrics.totalLiquidRial !== null ? [`Liquidity: ${formatToman(brief.metrics.totalLiquidRial)}`] : []),
      '',
      'Open Risks:',
      ...brief.openRisks.map((r) => `- ${isEn ? r.titleEn : r.titleFa}: ${isEn ? r.detailEn : r.detailFa}`),
      '',
      'Tomorrow Priorities:',
      ...brief.tomorrowPriorities.map((p) => `- ${isEn ? p.titleEn : p.titleFa} (${isEn ? p.reasonEn : p.reasonFa})`),
      ...(noteText.trim() ? ['', `Note: ${noteText.trim()}`] : []),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `beris-daily-closing-${brief.dateIso}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <GlassSheet
      open={open}
      onClose={onClose}
      title={t('جمع‌بندی پایان روز کاری', 'Daily Closing Brief')}
      subtitle={
        brief
          ? isEn
            ? `Real operational summary for ${brief.dateIso}`
            : `خلاصه واقعی عملیات روز ${brief.dateJalali}`
          : t('در حال آماده‌سازی گزارش واقعی امروز…', 'Preparing today’s live operational summary…')
      }
      maxWidthClass="max-w-[600px]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!brief}
            onClick={handleExportText}
            className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-surface-muted)] hover:bg-[var(--bg-surface-solid)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('دانلود گزارش', 'Export summary')}</span>
          </button>
          <button
            type="button"
            disabled={!brief || busyId === 'save_closing'}
            onClick={() =>
              void runAction(
                'save_closing',
                {
                  action: 'save_closing',
                  noteText,
                  keptRiskIds: brief?.openRisks.map((r) => r.id) ?? [],
                },
                t('جمع‌بندی پایان روز با موفقیت ثبت شد ✓', 'Daily closing saved ✓')
              )
            }
            className="min-h-[40px] px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>
              {busyId === 'save_closing'
                ? t('در حال ثبت…', 'Saving…')
                : t('ثبت جمع‌بندی امروز', 'Save Closing Brief')}
            </span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {loading && !brief && (
          <div className="space-y-3 animate-pulse">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-16 rounded-2xl bg-[var(--bg-surface-muted)]" />
              ))}
            </div>
            <div className="h-24 rounded-2xl bg-[var(--bg-surface-muted)]" />
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] px-3.5 py-2.5 text-xs flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => void loadBrief()}
              className="px-2.5 py-1 rounded-lg border border-[var(--status-danger)]/40 font-semibold cursor-pointer inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              {t('تلاش مجدد', 'Retry')}
            </button>
          </div>
        )}

        {feedbackMsg && (
          <div className="rounded-xl bg-[var(--status-success)]/10 border border-[var(--status-success)]/30 text-[var(--status-success)] px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 w-full">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        {brief && (
          <>
            {/* Key Daily Operational Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/65 p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {t('تکمیل امروز', 'Completed')}
                </div>
                <div className="text-xl font-bold text-[var(--status-success)] mt-0.5">
                  {fmtNum(brief.metrics.tasksCompletedToday)}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/65 p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {t('عقب‌افتاده / باز', 'Overdue / Open')}
                </div>
                <div className="text-xl font-bold text-[var(--status-danger)] mt-0.5">
                  {fmtNum(brief.metrics.tasksOverdueCount)}
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {' / '}
                    {fmtNum(brief.metrics.tasksOpenCount)}
                  </span>
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/65 p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {t('تأیید و OCR', 'Approvals & OCR')}
                </div>
                <div className="text-xl font-bold text-[var(--brand-gold)] mt-0.5">
                  {fmtNum(brief.metrics.pendingApprovalsCount)}
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {' · '}
                    {fmtNum(brief.metrics.pendingOcrCount)}
                  </span>
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/65 p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {t('ریسک‌های باز', 'Open Risks')}
                </div>
                <div className="text-xl font-bold text-[var(--text-primary)] mt-0.5">
                  {fmtNum(brief.metrics.openRisksCount)}
                </div>
              </div>
            </div>

            {/* Role-Scoped Financial Summary */}
            {(brief.metrics.salesTodayRial !== null || brief.metrics.totalLiquidRial !== null) && (
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                {brief.metrics.salesTodayRial !== null && (
                  <div>
                    <span className="text-[var(--text-secondary)]">{t('فروش ثبت‌شده امروز: ', 'Sales today: ')}</span>
                    <span className="font-bold text-[var(--text-primary)]">
                      {formatToman(brief.metrics.salesTodayRial)}
                    </span>
                  </div>
                )}
                {brief.metrics.totalLiquidRial !== null && (
                  <div>
                    <span className="text-[var(--text-secondary)]">{t('نقدینگی زنده: ', 'Live liquidity: ')}</span>
                    <span className="font-bold text-[var(--brand-primary)]">
                      {formatToman(brief.metrics.totalLiquidRial)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Open & Overdue Tasks with Direct Actions */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[var(--text-primary)]">
                {t('کارهای باز و عقب‌افتاده (اقدام سریع)', 'Open & Overdue Tasks')}
              </h3>
              {brief.openTasks.length === 0 ? (
                <div className="rounded-xl bg-[var(--bg-canvas)]/60 border border-[var(--border-hairline)] p-3 text-xs text-[var(--text-secondary)]">
                  {t('هیچ وظیفه بازی در مرکز کار باقی نمانده است.', 'No open tasks remain in Work Center.')}
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 overflow-hidden">
                  {brief.openTasks.slice(0, 6).map((task) => (
                    <div key={task.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[var(--text-primary)] truncate">
                          {task.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {task.isOverdue
                            ? t('عقب‌افتاده', 'Overdue')
                            : t('در جریان', 'Open')}
                          {task.assigneeName ? ` · ${task.assigneeName}` : ''}
                        </div>
                      </div>
                      {task.canAct && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            onClick={() =>
                              void runAction(
                                task.id,
                                { action: 'complete_task', taskId: task.id },
                                t('وظیفه تکمیل شد ✓', 'Task marked complete ✓')
                              )
                            }
                            className="min-h-[30px] px-2.5 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('تکمیل', 'Done')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            onClick={() =>
                              void runAction(
                                task.id,
                                { action: 'defer_task_tomorrow', taskId: task.id },
                                t('به فردا منتقل شد ✓', 'Deferred to tomorrow ✓')
                              )
                            }
                            className="min-h-[30px] px-2.5 rounded-lg bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <CalendarArrowUp className="w-3 h-3" />
                            <span>{t('فردا', 'Tomorrow')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* AI Missions Snapshot */}
            <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                {t('مأموریت‌های هوشمند امروز:', 'Today’s AI Missions:')}
              </span>
              <span className="text-[var(--text-secondary)]">
                {t('تکمیل', 'Done')}: <strong className="text-[var(--status-success)]">{fmtNum(brief.metrics.missionsCompletedToday)}</strong>
                {' · '}
                {t('منتظر تأیید', 'Awaiting')}: <strong className="text-[var(--brand-gold)]">{fmtNum(brief.metrics.missionsWaitingApproval)}</strong>
                {' · '}
                {t('ناموفق', 'Failed')}: <strong className="text-[var(--status-danger)]">{fmtNum(brief.metrics.missionsFailedToday)}</strong>
              </span>
            </section>

            {/* Open Risks */}
            {brief.openRisks.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-[var(--status-danger)] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{t('ریسک‌های باز برای پیگیری', 'Open Risks to Track')}</span>
                </h3>
                <div className="space-y-1.5">
                  {brief.openRisks.map((risk) => (
                    <button
                      key={risk.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate?.(risk.targetPillar, risk.targetSubTarget);
                      }}
                      className="w-full text-start rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 hover:border-[var(--brand-primary)]/50 px-3 py-2 text-xs cursor-pointer transition-colors"
                    >
                      <div className="font-semibold text-[var(--text-primary)]">
                        {isEn ? risk.titleEn : risk.titleFa}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                        {isEn ? risk.detailEn : risk.detailFa}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Tomorrow Priorities */}
            {brief.tomorrowPriorities.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-xs font-bold text-[var(--text-primary)]">
                  {t('اولویت‌های پیشنهادی فردا', 'Tomorrow’s Priorities')}
                </h3>
                <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
                  {brief.tomorrowPriorities.map((item) => (
                    <li key={item.id} className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-primary)] mt-1.5 shrink-0" />
                      <span>
                        <strong className="text-[var(--text-primary)]">{isEn ? item.titleEn : item.titleFa}</strong>
                        {' — '}
                        {isEn ? item.reasonEn : item.reasonFa}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Closing Note */}
            <section className="space-y-1.5">
              <label htmlFor="daily-closing-note" className="text-xs font-semibold text-[var(--text-primary)] block">
                {t('یادداشت پایان روز برای خودتان یا جلسه فردا', 'Closing note for tomorrow’s handoff')}
              </label>
              <textarea
                id="daily-closing-note"
                rows={2}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder={t(
                  'مثال: پیگیری چک مشتری بهار و بازبینی فاکتور خرید شماره ۱۰۴ فردا صبح…',
                  'e.g., Follow up on Bahar check and review purchase invoice #104 tomorrow morning…'
                )}
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
              {brief.savedLog && (
                <div className="text-[11px] text-[var(--status-success)]">
                  {t('آخرین ثبت ذخیره شده در سرور است.', 'Latest closing note is saved on the server.')}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </GlassSheet>
  );
}
