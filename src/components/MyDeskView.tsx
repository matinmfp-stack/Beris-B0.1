import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  Inbox,
  LayoutList,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Warehouse,
} from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import { formatToman } from '../engine/money.ts';
import type { LifecycleStage, RoleId } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type { SourceTrace } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import {
  buildPersonalWorkspaceBundle,
  filterWorkspaceTasks,
  getQuickActionsForRole,
  type TaskFilterId,
} from '../services/homeAggregation.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { type HomeInspectorPayload, KpiDetailPanel } from './home/KpiDetailPanel.tsx';
import { GlassCard } from './os/GlassPrimitives.tsx';
import { IdentityAvatar } from './os/IdentityAvatar.tsx';
import { SourceTraceButton } from './SourceTraceButton.tsx';
import type { WorkTaskStatus } from '../types/workCenter.ts';
import type { QuickActionKind } from './TodayPulseView.tsx';

interface MyDeskViewProps {
  workspace: WorkspaceSnapshot;
  currentUserId: string;
  currentUserName: string;
  activeRoleId: RoleId;
  onTransitionHandoff: (itemId: string, nextStage: LifecycleStage) => Promise<void>;
  onTransitionTask?: (taskId: string, nextStatus: WorkTaskStatus, reason?: string) => Promise<void>;
  onOpenApprovals: () => void;
  onOpenPods: () => void;
  onOpenOcrReview: () => void;
  onOpenQuickScan: () => void;
  onOpenNewSale: () => void;
  onInspectTrace: (trace: SourceTrace) => void;
  onOpenHome?: () => void;
  onOpenDailyClosing?: () => void;
  onQuickAction?: (kind: QuickActionKind) => void;
  onNavigatePillar?: (pillar: 'workflow' | 'finance_people' | 'command', subTarget: string) => void;
  uiMode?: 'simple' | 'pro';
  onToggleUiMode?: (next: 'simple' | 'pro') => void;
}

const TASK_FILTERS: Array<{ id: TaskFilterId; labelFa: string; labelEn: string }> = [
  { id: 'today', labelFa: 'امروز', labelEn: 'Today' },
  { id: 'week', labelFa: 'این هفته', labelEn: 'This week' },
  { id: 'urgent', labelFa: 'فوری', labelEn: 'Urgent' },
  { id: 'overdue', labelFa: 'عقب‌افتاده', labelEn: 'Overdue' },
  { id: 'waiting', labelFa: 'در انتظار', labelEn: 'Waiting' },
  { id: 'completed', labelFa: 'تکمیل‌شده', labelEn: 'Completed' },
];

export function MyDeskView({
  workspace,
  currentUserId,
  currentUserName,
  activeRoleId,
  onTransitionHandoff,
  onTransitionTask,
  onOpenApprovals,
  onOpenPods,
  onOpenOcrReview,
  onOpenQuickScan,
  onOpenNewSale,
  onInspectTrace,
  onOpenHome,
  onOpenDailyClosing,
  onQuickAction,
  onNavigatePillar,
  uiMode: uiModeProp,
  onToggleUiMode,
}: MyDeskViewProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));

  const {
    uiPrefs,
    setWorkspaceDensity,
    togglePersonalShortcut,
    setUiModeOverride,
  } = useWorkspaceContext();
  const effectiveUiMode = uiPrefs.uiModeOverride ?? uiModeProp ?? workspace.business.settings.uiMode ?? 'pro';
  const isSimple = effectiveUiMode === 'simple';
  const isCompact = uiPrefs.workspaceDensity === 'compact';

  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<TaskFilterId>('today');
  const [inspector, setInspector] = useState<HomeInspectorPayload>(null);
  const [showPrefs, setShowPrefs] = useState(false);

  const bundle = useMemo(
    () =>
      buildPersonalWorkspaceBundle({
        workspace,
        currentUserId,
        currentUserName,
        activeRoleId,
      }),
    [workspace, currentUserId, currentUserName, activeRoleId]
  );

  const filteredTasks = useMemo(
    () => filterWorkspaceTasks(bundle.tasks, taskFilter, bundle.asOfIso),
    [bundle.tasks, taskFilter, bundle.asOfIso]
  );

  const availableShortcuts = useMemo(() => getQuickActionsForRole(activeRoleId), [activeRoleId]);
  const activeShortcuts = useMemo(
    () => availableShortcuts.filter((s) => uiPrefs.personalShortcuts.includes(s.id)),
    [availableShortcuts, uiPrefs.personalShortcuts]
  );

  const handleAdvance = async (itemId: string, nextStage: LifecycleStage) => {
    setBusyId(itemId);
    setErrorMsg(null);
    try {
      await onTransitionHandoff(itemId, nextStage);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('خطا در به‌روزرسانی وضعیت وظیفه', 'Failed to update task')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvanceWorkTask = async (taskId: string, nextStatus: WorkTaskStatus) => {
    if (!onTransitionTask) {
      handleNavigate('workflow', 'inbox');
      return;
    }
    setBusyId(taskId);
    setErrorMsg(null);
    try {
      await onTransitionTask(taskId, nextStatus);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('خطا در به‌روزرسانی وضعیت وظیفه', 'Failed to update task')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleNavigate = (pillar: 'workflow' | 'finance_people' | 'command', subTarget: string) => {
    if (onNavigatePillar) {
      onNavigatePillar(pillar, subTarget);
      return;
    }
    if (subTarget === 'approvals') onOpenApprovals();
    else if (subTarget === 'pods') onOpenPods();
    else if (subTarget === 'ocr') onOpenOcrReview();
  };

  const handleModeSwitch = (next: 'simple' | 'pro') => {
    setUiModeOverride(next);
    onToggleUiMode?.(next);
  };

  const handleShortcutClick = (id: QuickActionKind) => {
    if (onQuickAction) {
      onQuickAction(id);
      return;
    }
    if (id === 'scan') onOpenQuickScan();
    else if (id === 'sale') onOpenNewSale();
    else if (id === 'task') onOpenPods();
    else handleNavigate('workflow', id === 'purchase' ? 'purchases' : id === 'product' ? 'inventory' : 'parties');
  };

  const missionStatusLabel = (status: string) => {
    switch (status) {
      case 'ready':
        return t('آماده', 'Ready');
      case 'running':
        return t('در حال اجرا', 'Running');
      case 'needs_approval':
        return t('نیازمند تأیید', 'Needs Approval');
      case 'paused':
        return t('متوقف', 'Paused');
      case 'completed':
        return t('تکمیل‌شده', 'Completed');
      default:
        return t('دارای خطا', 'Error');
    }
  };

  const pendingOcrCount = workspace.reviewQueue.filter((r) => r.status === 'pending').length;
  const myDrafts = workspace.invoices.filter(
    (inv) =>
      inv.status === 'draft' && (inv.createdBy === currentUserId || activeRoleId === 'admin')
  );

  return (
    <div className="space-y-5">
      {/* Personal Policy, Shift & Preferences Header */}
      <GlassCard as="section" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <IdentityAvatar
              name={currentUserName}
              userId={currentUserId}
              roleId={activeRoleId}
              colorBy="person"
              size="lg"
              solid
            />
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-[var(--text-primary)]">
                {t(`میز کار من — ${currentUserName}`, `My Desk — ${currentUserName}`)}
              </h1>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                <span className="font-semibold text-[var(--brand-primary)]">{bundle.roleTitleFa}</span>
                {' · '}
                {t(
                  'نمای شخصی‌شده از روز کاری، مسئولیت‌ها، تحویل‌ها و اختیارات مجاز شما.',
                  'Personalized view of your day, responsibilities, handoffs, and authorized limits.'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenDailyClosing && (
              <button
                type="button"
                onClick={onOpenDailyClosing}
                className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-surface-muted)] text-xs font-medium text-[var(--text-primary)] cursor-pointer hover:bg-[var(--brand-primary-soft)] transition-colors whitespace-nowrap"
              >
                {t('جمع‌بندی پایان روز', 'Daily Closing')}
              </button>
            )}
            {onOpenHome && (
              <button
                type="button"
                onClick={onOpenHome}
                className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-surface-muted)] text-xs font-medium text-[var(--text-primary)] cursor-pointer hover:bg-[var(--brand-primary-soft)] transition-colors whitespace-nowrap"
              >
                {t('بازگشت به خانه', 'Back to Home')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowPrefs((v) => !v)}
              aria-expanded={showPrefs}
              className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-surface-muted)] whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{t('ترجیحات', 'Preferences')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenQuickScan}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-surface-muted)] whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{t('اسکن سند', 'Scan Document')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenNewSale}
              className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{t('ثبت جدید', 'New Entry')}</span>
            </button>
          </div>
        </div>

        {/* Workspace Preferences Drawer (persisted per tenant + user) */}
        {showPrefs && (
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">{t('سطح تجربه:', 'Experience mode:')}</span>
                <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-surface-muted)]">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('simple')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-medium ${
                      isSimple ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t('ساده', 'Simple')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('pro')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-medium ${
                      !isSimple ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t('حرفه‌ای', 'Professional')}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">{t('چیدمان کارها:', 'Task density:')}</span>
                <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-surface-muted)]">
                  <button
                    type="button"
                    onClick={() => setWorkspaceDensity('compact')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-medium ${
                      isCompact ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t('فشرده', 'Compact')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceDensity('detailed')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-medium ${
                      !isCompact ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t('با جزئیات', 'Detailed')}
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[var(--text-secondary)]">{t('میانبرهای شخصی (نمایش در نوار میز کار):', 'Personal shortcuts:')}</div>
              <div className="flex flex-wrap gap-2">
                {availableShortcuts.map((sc) => {
                  const selected = uiPrefs.personalShortcuts.includes(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => togglePersonalShortcut(sc.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/40 text-[var(--brand-primary)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {isEn ? sc.labelEn : sc.labelFa}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Shift / Limit / Authorized Warehouses */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[var(--border-hairline)] text-xs tabular-nums">
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-1">
            <div className="text-[var(--text-secondary)] flex items-center gap-1.5">
              <Clock className={`w-3.5 h-3.5 ${bundle.inShift ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'}`} />
              <span>{t('پنجره شیفت (تهران)', 'Shift Window (Tehran)')}</span>
            </div>
            <div className="font-bold text-[var(--text-primary)]">
              {isEn ? bundle.shiftLabelEn : bundle.shiftLabelFa}
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-1">
            <div className="text-[var(--text-secondary)] flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{t('سقف تأیید فردی', 'Personal Approval Limit')}</span>
            </div>
            <div className="font-bold text-[var(--text-primary)]">
              {bundle.approvalLimitRial === null
                ? t('کامل (مدیر)', 'Full (Admin)')
                : formatToman(bundle.approvalLimitRial)}
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-1">
            <div className="text-[var(--text-secondary)] flex items-center gap-1.5">
              <Warehouse className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{t('انبارهای مجاز', 'Authorized Warehouses')}</span>
            </div>
            <div className="font-bold text-[var(--text-primary)] truncate">
              {bundle.responsibilities.find((r) => r.id === 'resp_warehouse')?.scopeFa ?? t('همه انبارها', 'All warehouses')}
            </div>
          </div>
        </div>

        {/* Personal Shortcuts Strip */}
        {activeShortcuts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <span className="text-[11px] text-[var(--text-secondary)]">{t('میانبرهای من:', 'Shortcuts:')}</span>
            {activeShortcuts.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => handleShortcutClick(sc.id)}
                className="min-h-[32px] px-3 rounded-lg bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer transition-colors whitespace-nowrap"
              >
                {isEn ? sc.labelEn : sc.labelFa}
              </button>
            ))}
          </div>
        )}

        {/* My Performance (Sales target & commission if configured) */}
        {bundle.performance.hasSalesTarget && bundle.performance.monthlyTargetRial && (
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-2 text-xs tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
                <TrendingUp className="w-4 h-4 text-[var(--status-success)]" />
                <span>{t('هدف فروش ماهانه و پورسانت فردی', 'Monthly Sales Target & Commission')}</span>
              </span>
              <span className="text-[var(--text-secondary)]">
                {fmtNum(bundle.performance.targetPct ?? 0)}% · {formatToman(bundle.performance.confirmedSalesRial ?? 0)} / {formatToman(bundle.performance.monthlyTargetRial)}
              </span>
            </div>
            <progress
              aria-label={t('درصد تحقق هدف فروش ماهانه', 'Monthly sales target progress')}
              value={bundle.performance.targetPct ?? 0}
              max={100}
              className="w-full h-2 rounded-full overflow-hidden accent-[var(--brand-primary)]"
            />
            {bundle.performance.commissionRatePct !== null && (
              <div className="text-[11px] text-[var(--text-secondary)]">
                {t(
                  `برآورد پورسانت (${fmtNum(bundle.performance.commissionRatePct)}٪): ${formatToman(bundle.performance.estimatedCommissionRial ?? 0)}`,
                  `Estimated commission (${fmtNum(bundle.performance.commissionRatePct)}%): ${formatToman(bundle.performance.estimatedCommissionRial ?? 0)}`
                )}
              </div>
            )}
          </div>
        )}
      </GlassCard>

      {errorMsg && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-2xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] px-4 py-3 text-xs font-medium flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Primary Split: My Day & Tasks + Approvals Summary & Incoming Handoffs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* My Day & Filtered Tasks */}
        <GlassCard as="section" className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LayoutList className="w-4 h-4 text-[var(--brand-primary)]" />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {t('روز کاری و وظایف من', 'My Day & Tasks')}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWorkspaceDensity(isCompact ? 'detailed' : 'compact')}
                className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                {isCompact ? t('نمایش با جزئیات', 'Detailed') : t('نمایش فشرده', 'Compact')}
              </button>
              <button
                type="button"
                onClick={onOpenPods}
                className="text-xs font-medium text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>{t('همه غرفه‌ها', 'All Pods')}</span>
                <ArrowIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 6 Task Filters */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)] overflow-x-auto max-w-full">
            {TASK_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTaskFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  taskFilter === f.id
                    ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isEn ? f.labelEn : f.labelFa}
              </button>
            ))}
          </div>

          {filteredTasks.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-secondary)] space-y-1.5">
              <CheckCircle2 className="w-7 h-7 mx-auto text-[var(--status-success)]" />
              <div className="font-semibold text-[var(--text-primary)]">
                {t('وظیفه‌ای در این فیلتر ثبت نشده است', 'No tasks match this filter')}
              </div>
              <p>{t('تحویل‌های جدید یا اسناد نیازمند پیگیری بلافاصله اینجا قرار می‌گیرند.', 'New handoffs and pending items appear here automatically.')}</p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {filteredTasks.map((task) => (
                <div key={task.id} className={`${isCompact ? 'py-2.5' : 'py-3.5'} space-y-2`}>
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setInspector({ kind: 'task', task })}
                      className="min-w-0 text-start cursor-pointer group"
                    >
                      <div className="text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] transition-colors">
                        {task.titleFa}
                      </div>
                      {!isCompact && (
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          {task.metaFa}
                        </div>
                      )}
                    </button>
                    {typeof task.amountRial === 'number' && (
                      <span className="text-xs font-bold tabular-nums shrink-0">
                        {formatToman(task.amountRial)}
                      </span>
                    )}
                  </div>

                  {!isCompact && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SourceTraceButton trace={task.trace} onInspect={onInspectTrace} />
                        {task.handoffItem?.stage === 'handed_off' && task.trace.actorName && (
                          <span className="text-[11px] text-[var(--text-secondary)]">
                            {t('تحویل از:', 'From:')} {task.trace.actorName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {task.handoffItem?.stage === 'handed_off' && (
                          <button
                            type="button"
                            disabled={busyId === task.handoffItem.id}
                            onClick={() => handleAdvance(task.handoffItem!.id, 'disputed')}
                            className="min-h-[34px] px-3 rounded-lg bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--status-danger)] text-[11px] font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {t('رد / اختلاف', 'Dispute')}
                          </button>
                        )}
                        {task.workTask && !task.isCompleted && onTransitionTask ? (
                          <button
                            type="button"
                            disabled={busyId === task.workTask.id}
                            onClick={() =>
                              handleAdvanceWorkTask(
                                task.workTask!.id,
                                task.workTask!.status === 'open' || task.workTask!.status === 'accepted'
                                  ? 'in_progress'
                                  : 'completed'
                              )
                            }
                            className="min-h-[34px] px-3.5 rounded-lg bg-[var(--brand-primary)] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {task.workTask.status === 'open' || task.workTask.status === 'accepted'
                              ? t('شروع انجام', 'Start')
                              : t('تکمیل وظیفه', 'Complete')}
                          </button>
                        ) : task.handoffItem && task.nextStage && task.nextStageLabelFa ? (
                          <button
                            type="button"
                            disabled={busyId === task.handoffItem.id}
                            onClick={() => handleAdvance(task.handoffItem!.id, task.nextStage!)}
                            className="min-h-[34px] px-3.5 rounded-lg bg-[var(--brand-primary)] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {isEn ? task.nextStageLabelEn : task.nextStageLabelFa}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleNavigate(task.target.pillar, task.target.subTarget)}
                            className="text-[11px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {t('مشاهده', 'Open')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        {/* My Approvals Summary + Incoming Handoffs */}
        <GlassCard as="section" className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Inbox className="w-4 h-4 text-[var(--brand-primary)]" />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {t('خلاصه تأییدها و تحویل‌ها', 'Approvals & Handoffs')}
              </h2>
            </div>
            <button
              type="button"
              onClick={onOpenApprovals}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{t('صف تأییدها', 'Approvals')}</span>
              <ArrowIcon className="w-3.5 h-3.5" />
            </button>
          </div>

          {pendingOcrCount > 0 && (
            <button
              type="button"
              onClick={onOpenOcrReview}
              className="w-full min-h-[48px] rounded-xl bg-[var(--brand-primary-soft)]/70 px-3.5 py-2.5 flex items-center justify-between gap-3 text-start cursor-pointer hover:bg-[var(--brand-primary-soft)] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Camera className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                    {t(`${fmtNum(pendingOcrCount)} سند OCR منتظر بررسی`, `${fmtNum(pendingOcrCount)} OCR items awaiting review`)}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {t('قفل‌شده تا بازبینی انسانی', 'Locked until human verification')}
                  </div>
                </div>
              </div>
              <ArrowIcon className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            </button>
          )}

          {/* Approvals with explicit permission gate */}
          {bundle.approvals.length === 0 && myDrafts.length === 0 ? (
            <div className="py-4 text-center text-xs text-[var(--text-secondary)]">
              {t('موردی در انتظار تأیید شما نیست.', 'No items awaiting your approval.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {bundle.approvals.slice(0, 4).map((app) => (
                <div key={app.id} className="py-2.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">
                        {app.subjectFa}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {app.requesterLabelFa} · {app.statusFa}
                      </div>
                    </div>
                    {typeof app.amountRial === 'number' && (
                      <span className="font-bold tabular-nums whitespace-nowrap">
                        {formatToman(app.amountRial)}
                      </span>
                    )}
                  </div>
                  {app.canApprove ? (
                    <button
                      type="button"
                      onClick={() => handleNavigate(app.target.pillar, app.target.subTarget)}
                      className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                    >
                      {t('بررسی و تأیید', 'Review & Approve')}
                    </button>
                  ) : (
                    <div className="text-[11px] text-[var(--status-warning)] flex items-center gap-1">
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>{app.blockedReasonFa}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Incoming Handoffs Summary (deduplicated against My Day rows) */}
          {bundle.incomingHandoffs.length > 0 && (
            <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <GitBranch className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
                <span>
                  {t(
                    `${fmtNum(bundle.incomingHandoffs.length)} تحویل ورودی در فهرست روز کاری شما قرار دارد.`,
                    `${fmtNum(bundle.incomingHandoffs.length)} incoming handoff(s) shown in My Day.`
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenPods}
                className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer whitespace-nowrap"
              >
                {t('مدیریت در غرفه‌ها', 'Open Pods')}
              </button>
            </div>
          )}
        </GlassCard>
      </div>

      {/* Secondary Row: Responsibilities, AI Missions & Daily Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* Official Responsibilities */}
        <GlassCard as="section" className="space-y-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('مسئولیت‌های رسمی من', 'My Responsibilities')}</span>
          </h2>
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {bundle.responsibilities.map((r) => (
              <div key={r.id} className="py-2.5 first:pt-1 last:pb-1 space-y-0.5">
                <div className="font-semibold text-[var(--text-primary)]">{isEn ? r.titleEn : r.titleFa}</div>
                <div className="text-[var(--text-secondary)]">{isEn ? r.scopeEn : r.scopeFa}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">{isEn ? r.basisEn : r.basisFa}</div>
              </div>
            ))}
          </div>
        </GlassCard>

        {/* My AI Missions (only real automations & OCR queue) */}
        <GlassCard as="section" className="space-y-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Bot className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('مأموریت‌های هوشمند من', 'My AI Missions')}</span>
          </h2>
          {bundle.aiMissions.length === 0 ? (
            <div className="py-4 text-xs text-[var(--text-secondary)]">
              {t('مأموریت هوش مصنوعی فعالی برای حساب شما تعریف نشده است.', 'No active AI missions configured for your account.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {bundle.aiMissions.map((m) => (
                <div key={m.id} className="py-2.5 first:pt-1 last:pb-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{m.titleFa}</span>
                    <span className="text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                      {missionStatusLabel(m.status)}
                    </span>
                  </div>
                  {!isSimple && (
                    <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {m.purposeFa} · {m.authorityLevelFa}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => handleNavigate(m.target.pillar, m.target.subTarget)}
                    className="text-[11px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                  >
                    {m.requiresHumanAction ? t('اقدام انسانی لازم', 'Action Required') : t('مشاهده جزئیات', 'Open Details')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        {/* My Schedule */}
        <GlassCard as="section" className="space-y-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('برنامه و سررسیدها', 'My Schedule')}</span>
          </h2>
          {bundle.schedule.length === 0 ? (
            <div className="py-4 text-xs text-[var(--text-secondary)]">
              {t('برنامه یا سررسید نزدیکی ثبت نشده است.', 'No upcoming schedule items.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {bundle.schedule.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => handleNavigate(ev.target.pillar, ev.target.subTarget)}
                  className="w-full py-2.5 first:pt-1 last:pb-1 text-start space-y-0.5 cursor-pointer hover:text-[var(--brand-primary)] transition-colors"
                >
                  <div className="font-medium text-[var(--text-primary)]">{ev.titleFa}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {ev.timeLabelFa} · {ev.categoryFa}
                  </div>
                </button>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Contextual Side Panel for inspecting tasks */}
      <KpiDetailPanel
        payload={inspector}
        onClose={() => setInspector(null)}
        onNavigate={handleNavigate}
        onInspectTrace={onInspectTrace}
      />
    </div>
  );
}
