import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Plus,
  Receipt,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Upload,
  UserPlus,
  Package,
  Wallet,
} from 'lucide-react';
import {
  computeLiquiditySummary,
  computePartyBalances,
  performThreeWayMatch,
} from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import type { PodHandoffItem, RoleId } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { isWithinShiftWindow, ROLE_WORKSPACES } from '../engine/policies.ts';
import type { InvoiceRecord, SourceTrace } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import {
  buildHomeDataBundle,
  buildPersonalWorkspaceBundle,
  getQuickActionsForRole,
} from '../services/homeAggregation.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { AiBriefingCard } from './home/AiBriefingCard.tsx';
import { type HomeInspectorPayload, KpiDetailPanel } from './home/KpiDetailPanel.tsx';
import {
  resolveWorkspaceArchetype,
  WorkspaceDashboardView,
} from './home/WorkspaceDashboardView.tsx';
import { OnboardingGuideCard } from './experience/OnboardingGuideCard.tsx';
import { GlassCard, GlassSheet, InlineDecisionTwin } from './os/GlassPrimitives.tsx';
import { SourceTraceButton } from './SourceTraceButton.tsx';
import { AdaptiveMissionControl } from './home/AdaptiveMissionControl.tsx';

export type QuickActionKind =
  | 'sale'
  | 'purchase'
  | 'expense'
  | 'settlement'
  | 'scan'
  | 'party'
  | 'product'
  | 'task';

interface TodayPulseViewProps {
  workspace: WorkspaceSnapshot;
  currentUserId?: string;
  userName: string;
  activeRoleId: RoleId;
  onOpenPillar: (pillar: 'workflow' | 'finance_people' | 'command', subTarget?: string) => void;
  onOpenQuickScan: () => void;
  onOpenNewSale: () => void;
  onOpenAdvisor: () => void;
  onConfirmDraft: (invoiceId: string) => void;
  onDiscardDraft: (invoiceId: string) => void;
  onReverseInvoice: (invoiceId: string) => void;
  onInspectTrace: (trace: SourceTrace) => void;
  onSelectInvoice: (invoice: InvoiceRecord) => void;
  onCreatePodHandoff?: (
    podId: string,
    payload: {
      kind: PodHandoffItem['kind'];
      titleFa: string;
      assignedToUserId?: string;
      amountRial?: number;
    }
  ) => Promise<void>;
  onOpenOnboardingImport?: (mode: 'photos' | 'excel' | 'scratch') => void;
  onQuickAction?: (kind: QuickActionKind) => void;
  onOpenPersonalWorkspace?: () => void;
  onOpenDailyClosing?: () => void;
  authToken?: string | null;
  uiMode?: 'simple' | 'pro';
  onToggleUiMode?: (next: 'simple' | 'pro') => void;
  showBriefing?: boolean;
}

function getPersianGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'صبح بخیر';
  if (hour < 17) return 'ظهر بخیر';
  return 'عصر بخیر';
}

const QUICK_ACTION_ICONS: Record<QuickActionKind, typeof FileText> = {
  sale: FileText,
  purchase: ShoppingBag,
  expense: Receipt,
  settlement: Wallet,
  scan: Camera,
  party: UserPlus,
  product: Package,
  task: CreditCard,
};

export function TodayPulseView({
  workspace,
  currentUserId,
  userName,
  activeRoleId,
  onOpenPillar,
  onOpenQuickScan,
  onOpenNewSale,
  onOpenAdvisor,
  onConfirmDraft,
  onDiscardDraft,
  onReverseInvoice,
  onInspectTrace,
  onSelectInvoice,
  onCreatePodHandoff,
  onOpenOnboardingImport,
  onQuickAction,
  onOpenPersonalWorkspace,
  onOpenDailyClosing,
  authToken = null,
  uiMode: uiModeProp,
  onToggleUiMode,
  showBriefing = true,
}: TodayPulseViewProps) {
  const { t, lang, formatMoney, formatDate } = useI18n();
  const isEn = lang === 'en';
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;
  const {
    activeWarehouseId,
    activeWorkspaceId,
    activeWorkspaceDef,
    activeOrganization,
    permissions,
    uiPrefs,
    setUiModeOverride,
  } = useWorkspaceContext();
  const effectiveUiMode = uiPrefs.uiModeOverride ?? uiModeProp ?? workspace.business.settings.uiMode ?? 'pro';
  const isSimple = effectiveUiMode === 'simple';

  // Mobile always uses the field workflow, independently of the desktop preference.
  const [isMobileViewport, setIsMobileViewport] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 767px)').matches
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 767px)');
    const syncViewport = () => setIsMobileViewport(media.matches);
    syncViewport();
    media.addEventListener?.('change', syncViewport);
    return () => media.removeEventListener?.('change', syncViewport);
  }, []);
  const isFieldMode = isSimple || isMobileViewport;
  const archetype = useMemo(
    () => resolveWorkspaceArchetype(activeRoleId, activeWorkspaceId),
    [activeRoleId, activeWorkspaceId]
  );

  const today = todayIsoDate();
  const [confirmingInvoice, setConfirmingInvoice] = useState<InvoiceRecord | null>(null);
  const [inspector, setInspector] = useState<HomeInspectorPayload>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssigneeId, setTaskAssigneeId] = useState(workspace.users[0]?.id ?? '');
  const [taskBusy, setTaskBusy] = useState(false);

  const isNewBusiness =
    workspace.invoices.length === 0 &&
    workspace.checks.length === 0 &&
    workspace.expenses.length === 0;

  const bundle = useMemo(
    () => buildHomeDataBundle(workspace, activeRoleId, activeWarehouseId, today),
    [workspace, activeRoleId, activeWarehouseId, today]
  );
  const personalBundle = useMemo(
    () =>
      currentUserId
        ? buildPersonalWorkspaceBundle({
            workspace,
            currentUserId,
            currentUserName: userName,
            activeRoleId,
            asOfIso: today,
          })
        : null,
    [workspace, currentUserId, userName, activeRoleId, today]
  );
  const personalTodayItems = useMemo(
    () =>
      (personalBundle?.myDay ?? [])
        .filter((item) => item.source === 'work_task' || item.source === 'pod_handoff' || item.source === 'draft_invoice')
        .slice(0, 4),
    [personalBundle]
  );

  const liquidity = useMemo(
    () => computeLiquiditySummary(workspace.journalEntries, workspace.invoices, workspace.checks, today),
    [workspace.journalEntries, workspace.invoices, workspace.checks, today]
  );
  const partyBalances = useMemo(
    () =>
      computePartyBalances(
        workspace.parties,
        workspace.invoices,
        workspace.checks,
        workspace.journalEntries,
        today
      ),
    [workspace.parties, workspace.invoices, workspace.checks, workspace.journalEntries, today]
  );
  const matchIssues = useMemo(
    () => performThreeWayMatch(workspace.invoices, workspace.products),
    [workspace.invoices, workspace.products]
  );

  const bouncedChecks = useMemo(
    () => workspace.checks.filter((c) => c.status === 'bounced'),
    [workspace.checks]
  );
  const overdueParties = useMemo(
    () => partyBalances.filter((p) => p.maxOverdueDays > 0),
    [partyBalances]
  );
  const draftInvoices = useMemo(
    () => workspace.invoices.filter((i) => i.status === 'draft'),
    [workspace.invoices]
  );
  const recentConfirmed = useMemo(
    () => workspace.invoices.filter((i) => i.status === 'confirmed').slice(0, 3),
    [workspace.invoices]
  );

  const activePolicy = useMemo(
    () =>
      currentUserId
        ? (workspace.activeUserPolicy?.userId === currentUserId ? workspace.activeUserPolicy : undefined) ??
          workspace.userPolicies?.find((p) => p.userId === currentUserId)
        : undefined,
    [currentUserId, workspace.activeUserPolicy, workspace.userPolicies]
  );
  const inShift = activePolicy ? isWithinShiftWindow(activePolicy.shift) : true;
  const roleTitle = ROLE_WORKSPACES[activeRoleId]?.titleFa ?? 'میز کار';

  const myTargetRial = activePolicy?.monthlyTargetRial ?? 0;
  const myCommissionPct = activePolicy?.commissionRatePct ?? 0;
  const totalConfirmedSalesRial = useMemo(
    () =>
      currentUserId
        ? workspace.invoices.reduce(
            (sum, invoice) =>
              invoice.status === 'confirmed' &&
              invoice.type === 'sale' &&
              invoice.createdBy === currentUserId
                ? sum + invoice.grandTotalRial
                : sum,
            0
          )
        : 0,
    [currentUserId, workspace.invoices]
  );
  const targetPct =
    myTargetRial > 0 ? Math.min(100, Math.round((totalConfirmedSalesRial / myTargetRial) * 100)) : 0;

  const majorDraft = useMemo(
    () =>
      draftInvoices.reduce<InvoiceRecord | null>(
        (highest, invoice) =>
          !highest || invoice.grandTotalRial > highest.grandTotalRial ? invoice : highest,
        null
      ),
    [draftInvoices]
  );
  const quickActions = useMemo(() => {
    const actions = getQuickActionsForRole(activeRoleId);
    // Authenticated workspaces must use server-derived permissions, not role defaults.
    if (!activeOrganization) return actions;
    return actions.filter((action) => !action.permission || permissions.has(action.permission));
  }, [activeRoleId, activeOrganization, permissions]);

  const handleTriggerQuickAction = (kind: QuickActionKind) => {
    if (onQuickAction) {
      onQuickAction(kind);
      return;
    }
    if (kind === 'scan') onOpenQuickScan();
    else if (kind === 'sale') onOpenNewSale();
    else if (kind === 'purchase') onOpenPillar('workflow', 'purchases');
    else if (kind === 'party') onOpenPillar('workflow', 'parties');
    else if (kind === 'product') onOpenPillar('workflow', 'inventory');
    else if (kind === 'settlement') onOpenPillar('finance_people', 'receivables');
    else if (kind === 'task') onOpenPillar('workflow', 'pods');
    else onOpenPillar('finance_people', 'accountant');
  };

  const handleModeSwitch = (next: 'simple' | 'pro') => {
    setUiModeOverride(next);
    onToggleUiMode?.(next);
  };

  const severityLabel = (sev: 'critical' | 'high' | 'medium' | 'low') => {
    if (sev === 'critical') return t('بحرانی', 'Critical');
    if (sev === 'high') return t('فوری', 'Urgent');
    if (sev === 'medium') return t('متوسط', 'Medium');
    return t('عادی', 'Low');
  };

  const severityTextClass = (sev: 'critical' | 'high' | 'medium' | 'low') => {
    if (sev === 'critical') return 'text-[var(--status-danger)]';
    if (sev === 'high') return 'text-[var(--status-warning)]';
    return 'text-[var(--text-secondary)]';
  };

  if (isFieldMode) {
    return (
      <div
        data-testid="beris-field-mode-home"
        data-experience-mode={isMobileViewport ? 'mobile-field' : 'simple-desktop'}
        className="field-mode-home space-y-4 pb-4"
      >
        <GlassCard as="section" className="girih-subtle-bg p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <span>{isEn ? formatDate(today) : jalaliDateLabel(today)}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeWorkspaceDef
                    ? isEn
                      ? activeWorkspaceDef.labelEn
                      : activeWorkspaceDef.labelFa
                    : roleTitle}
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {inShift ? t('در شیفت کاری', 'On shift') : t('خارج از شیفت', 'Off shift')}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                {isEn ? 'Welcome back' : getPersianGreeting()}، {userName}
              </h1>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                {isMobileViewport
                  ? t('عملیات اصلی نقش شما، بدون منوها و گزارش‌های اضافی.', 'Your essential role-based actions, without extra menus or reports.')
                  : t('نمای ساده برای انجام سریع کارهای روزمره.', 'A focused view for completing everyday work quickly.')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onOpenAdvisor}
                className="min-h-[40px] px-3.5 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[var(--text-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="h-4 w-4 text-[var(--brand-primary)]" />
                {t('دستیار', 'Assistant')}
              </button>
              {isSimple && !isMobileViewport && (
                <button
                  type="button"
                  onClick={() => handleModeSwitch('pro')}
                  className="min-h-[40px] px-3.5 rounded-full border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t('نمای حرفه‌ای', 'Professional')}
                </button>
              )}
            </div>
          </div>
        </GlassCard>

        <section aria-label={t('عملیات سریع', 'Quick actions')} className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-sm font-bold">{t('عملیات سریع', 'Quick actions')}</h2>
            <span className="text-[10px] text-[var(--text-secondary)]">
              {t('ویژه نقش شما', 'For your role')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {quickActions.slice(0, 4).map((act) => {
              const Icon = QUICK_ACTION_ICONS[act.id];
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => handleTriggerQuickAction(act.id)}
                  className="field-mode-action min-h-[76px] px-3 py-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/45 hover:bg-[var(--brand-primary-soft)]/35 text-start flex items-center gap-3 cursor-pointer transition-colors"
                >
                  <span className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="min-w-0 text-xs sm:text-sm font-semibold leading-snug">
                    {isEn ? act.labelEn : act.labelFa}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <WorkspaceDashboardView
          workspace={workspace}
          archetype={archetype}
          activeWarehouseId={activeWarehouseId}
          isSimple={true}
          isEn={isEn}
          onOpenPillar={onOpenPillar}
          onOpenQuickScan={onOpenQuickScan}
          onOpenNewSale={onOpenNewSale}
          onShowAdvanced={isMobileViewport ? undefined : () => handleModeSwitch('pro')}
        />

        <GlassCard as="section" className="space-y-2.5" aria-label={t('کارهای مستقیم شما', 'Your assigned work')}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">{t('کارهای من', 'My work')}</h2>
            <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
              {isEn ? personalTodayItems.length : toPersianDigits(personalTodayItems.length)}
            </span>
          </div>
          {personalTodayItems.length === 0 ? (
            <p className="py-1 text-xs text-[var(--text-secondary)]">
              {t('فعلاً کاری مستقیماً به شما واگذار نشده است.', 'No work is assigned to you right now.')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {personalTodayItems.slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.source === 'pod_handoff') onOpenPillar('workflow', 'pods');
                    else if (item.source === 'draft_invoice') onOpenPillar('workflow', 'approvals');
                    else onOpenPillar('workflow', 'inbox');
                  }}
                  className="w-full min-h-[54px] py-2.5 flex items-center justify-between gap-3 text-start cursor-pointer"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold truncate">{item.titleFa}</span>
                    <span className="block text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{item.metaFa}</span>
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-[var(--brand-primary)]">
                    {t('بازکردن', 'Open')}
                  </span>
                </button>
              ))}
            </div>
          )}
          {onOpenPersonalWorkspace && (
            <button
              type="button"
              onClick={onOpenPersonalWorkspace}
              className="min-h-[40px] text-xs font-semibold text-[var(--brand-primary)] cursor-pointer"
            >
              {t('مشاهده همه کارهای من', 'View all my work')}
            </button>
          )}
        </GlassCard>

        {bundle.alerts.length > 0 && (
          <GlassCard as="section" className="space-y-2.5 border-[var(--status-danger)]/20" aria-label={t('هشدارهای فوری', 'Urgent alerts')}>
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--status-danger)]">
              <AlertTriangle className="h-4 w-4" />
              {t('نیازمند توجه', 'Needs attention')}
            </div>
            <div className="space-y-1">
              {bundle.alerts.slice(0, 2).map((alert) => (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => onOpenPillar(alert.target.pillar, alert.target.subTarget)}
                  className="w-full min-h-[52px] rounded-xl px-2 py-2 flex items-start justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold">{isEn ? alert.titleEn : alert.titleFa}</span>
                    <span className="block mt-0.5 text-[11px] text-[var(--text-secondary)] line-clamp-2">
                      {isEn ? alert.reasonEn : alert.reasonFa}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] font-semibold text-[var(--brand-primary)]">
                    {t('بررسی', 'Review')}
                  </span>
                </button>
              ))}
            </div>
          </GlassCard>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Pulse Hero */}
      <GlassCard as="section" className="girih-subtle-bg p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5 min-w-0">
            <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2 tabular-nums">
              <span>{isEn ? formatDate(today) : jalaliDateLabel(today)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {activeWorkspaceDef
                  ? isEn
                    ? activeWorkspaceDef.labelEn
                    : activeWorkspaceDef.labelFa
                  : roleTitle}
              </span>
              <span aria-hidden="true">·</span>
              <span>{isEn ? bundle.warehouseLabelEn : bundle.warehouseLabelFa}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className={`w-3.5 h-3.5 ${inShift ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'}`} />
                <span>{inShift ? t('در شیفت کاری', 'On Shift') : t('خارج از شیفت', 'Off Shift')}</span>
              </span>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-balance">
              {isEn ? `Welcome back, ${userName}` : `${getPersianGreeting()}، ${userName}`}
            </h1>
            <p className="text-sm text-[var(--text-secondary)] max-w-xl leading-relaxed">
              {bundle.priorities.length > 0
                ? t(
                    `${toPersianDigits(bundle.priorities.length)} اقدام اولویت‌دار برای امروز آماده تصمیم‌گیری شماست.`,
                    `${bundle.priorities.length} priority action(s) are ready for your decision today.`
                  )
                : t(
                    'همه جریان‌های کاری امروز آرام و بدون هشدار فوری هستند.',
                    'All workflows are calm today with no urgent alerts.'
                  )}
            </p>
          </div>

          <div className="flex flex-col sm:items-end gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onOpenQuickScan}
                className="min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold flex items-center gap-2 transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>{t('اسکن فوری فاکتور', 'Quick Scan Invoice')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenAdvisor}
                className="min-h-[44px] px-4 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[var(--text-primary)] text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <span>{t('دستیار هوشمند', 'AI Assistant')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {onOpenDailyClosing && (
                <button
                  type="button"
                  onClick={onOpenDailyClosing}
                  className="text-[var(--text-primary)] hover:text-[var(--brand-primary)] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>{t('جمع‌بندی پایان روز', 'Daily Closing')}</span>
                </button>
              )}
              {onOpenPersonalWorkspace && (
                <button
                  type="button"
                  onClick={onOpenPersonalWorkspace}
                  className="text-[var(--brand-primary)] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>{t('رفتن به میز کار من', 'Open My Workspace')}</span>
                  <ArrowIcon className="w-3.5 h-3.5" />
                </button>
              )}

              <div
                role="group"
                aria-label={t('حالت نمایش', 'Display mode')}
                className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface-muted)]"
              >
                <button
                  type="button"
                  onClick={() => handleModeSwitch('simple')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    isSimple
                      ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t('ساده', 'Simple')}
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('pro')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    !isSimple
                      ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t('حرفه‌ای', 'Professional')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </GlassCard>

      <AdaptiveMissionControl
        priorities={bundle.priorities}
        alerts={bundle.alerts}
        insights={bundle.insights}
        activities={bundle.activities}
        isEn={isEn}
        onOpenTarget={onOpenPillar}
        onInspectTrace={onInspectTrace}
      />

      {/* Business Pulse: Role-Scoped KPIs (Click opens ContextualPanel with full Source Trace) */}
      <section aria-label={t('نبض کسب‌وکار', 'Business Pulse')} className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-xs font-semibold text-[var(--text-secondary)]">
            {t('نبض کسب‌وکار', 'Business Pulse')}
          </h2>
          <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
            {t('برای مشاهده فرمول و منبع روی هر شاخص کلیک کنید', 'Select any metric for formula & source trace')}
          </span>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            bundle.kpis.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          } gap-4`}
        >
          {bundle.kpis.map((kpi) => {
            const displayValue =
              kpi.value === null
                ? isEn
                  ? 'No data'
                  : 'بدون داده'
                : kpi.valueType === 'money_rial'
                  ? isEn
                    ? formatMoney(kpi.value)
                    : kpi.formattedFa
                  : isEn
                    ? kpi.formattedEn
                    : kpi.formattedFa;

            const valueTone =
              kpi.value === null
                ? 'text-[var(--text-secondary)] text-lg'
                : kpi.tone === 'danger'
                  ? 'text-[var(--status-danger)] text-2xl'
                  : kpi.tone === 'warning'
                    ? 'text-[var(--brand-gold)] text-2xl'
                    : kpi.tone === 'positive'
                      ? 'text-[var(--status-success)] text-2xl'
                      : 'text-[var(--text-primary)] text-2xl';

            return (
              <div
                key={kpi.id}
                role="button"
                tabIndex={0}
                onClick={() => setInspector({ kind: 'kpi', kpi })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setInspector({ kind: 'kpi', kpi });
                  }
                }}
                className="glass-card p-5 space-y-2 text-start cursor-pointer hover:border-[var(--brand-primary)]/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span className="truncate">{isEn ? kpi.labelEn : kpi.labelFa}</span>
                  <SourceTraceButton trace={kpi.trace} onInspect={onInspectTrace} />
                </div>
                <div className={`font-bold tabular-nums leading-tight ${valueTone}`}>
                  {displayValue}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5 tabular-nums">
                  <span>{isEn ? kpi.periodLabelEn : kpi.periodLabelFa}</span>
                  {kpi.comparison && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--brand-primary)] font-medium">
                        {isEn ? kpi.comparison.labelEn : kpi.comparison.labelFa}
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Role-Filtered Quick Actions Bar (connected to real modals/routes only) */}
      <section aria-label={t('اقدام‌های سریع', 'Quick Actions')} className="flex flex-wrap items-center gap-2">
        {quickActions.slice(0, isSimple ? 4 : 6).map((act) => {
          const Icon = QUICK_ACTION_ICONS[act.id];
          return (
            <button
              key={act.id}
              type="button"
              onClick={() => handleTriggerQuickAction(act.id)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/50 text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Icon className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
              <span>{isEn ? act.labelEn : act.labelFa}</span>
            </button>
          );
        })}
      </section>

      {/* Tasks explicitly assigned to or created by this person. Team-wide tasks stay in Work Center. */}
      <GlassCard as="section" className="space-y-3" aria-label={t('کارهای مستقیم شما', 'Your assigned work')}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{t('کارهای مستقیم شما', 'Your work today')}</h2>
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {toPersianDigits(personalTodayItems.length)}
          </span>
        </div>
        {personalTodayItems.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)] py-1">
            {t('فعلاً کاری مستقیماً به شما واگذار نشده است.', 'No work is directly assigned to you right now.')}
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {personalTodayItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.source === 'pod_handoff') onOpenPillar('workflow', 'pods');
                  else if (item.source === 'draft_invoice') onOpenPillar('workflow', 'approvals');
                  else onOpenPillar('workflow', 'inbox');
                }}
                className="w-full flex items-center justify-between gap-3 py-2.5 text-start hover:text-[var(--brand-primary)] transition-colors"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold truncate">{item.titleFa}</span>
                  <span className="block text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{item.metaFa}</span>
                </span>
                <span className="text-[11px] text-[var(--brand-primary)] shrink-0">{t('بازکردن', 'Open')}</span>
              </button>
            ))}
          </div>
        )}
        {onOpenPersonalWorkspace && (
          <button
            type="button"
            onClick={onOpenPersonalWorkspace}
            className="text-xs font-medium text-[var(--brand-primary)] hover:underline"
          >
            {t('مشاهده میز کار کامل من', 'Open full personal workspace')}
          </button>
        )}
      </GlassCard>

      {/* Distinct Workspace-Specific Operational Deck & Tailored Simple Mode */}
      <WorkspaceDashboardView
        workspace={workspace}
        archetype={archetype}
        activeWarehouseId={activeWarehouseId}
        isSimple={isSimple}
        isEn={isEn}
        onOpenPillar={onOpenPillar}
        onOpenQuickScan={onOpenQuickScan}
        onOpenNewSale={onOpenNewSale}
        onShowAdvanced={() => handleModeSwitch('pro')}
      />

      {/* Dedicated Critical Alerts (strictly separated from normal tasks, deduplicated) */}
      {bundle.alerts.length > 0 && (
        <GlassCard
          as="section"
          className="space-y-3 border-[var(--status-danger)]/25"
          aria-label={t('هشدارهای بحرانی', 'Critical Alerts')}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--status-danger)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t('هشدارهای بحرانی و کنترلی', 'Critical Alerts')}</span>
            </h2>
            <span className="text-xs text-[var(--text-secondary)] tabular-nums">
              {isEn ? `${bundle.alerts.length} active` : `${toPersianDigits(bundle.alerts.length)} هشدار یکتا`}
            </span>
          </div>
          <div className="divide-y divide-[var(--border-hairline)]">
            {bundle.alerts.map((alert) => (
              <div
                key={alert.id}
                className="py-2.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {isEn ? alert.titleEn : alert.titleFa}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {isEn ? alert.reasonEn : alert.reasonFa}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setInspector({ kind: 'alert', alert })}
                    className="min-h-[34px] px-3 rounded-lg bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-xs font-medium text-[var(--text-primary)] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {t('بررسی دلیل', 'Inspect')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Persistent Guided 10-Minute Onboarding (authenticated sessions) */}
      {authToken && (
        <OnboardingGuideCard
          authToken={authToken}
          onTriggerAction={(kind) => {
            if (kind === 'warehouse') onOpenPillar('workflow', 'inventory');
            else if (kind === 'policies') onOpenPillar('command', 'policies');
            else if (kind === 'import' || kind === 'migration_preview') {
              if (onOpenOnboardingImport) onOpenOnboardingImport('excel');
              else onOpenPillar('command', 'settings');
            } else {
              onOpenPillar('command', 'settings');
            }
          }}
          onOpenQuickScan={() =>
            onOpenOnboardingImport ? onOpenOnboardingImport('photos') : onOpenQuickScan()
          }
          onOpenImportExcel={() =>
            onOpenOnboardingImport ? onOpenOnboardingImport('excel') : onOpenPillar('command', 'settings')
          }
          onOpenNewSale={() =>
            onOpenOnboardingImport ? onOpenOnboardingImport('scratch') : onOpenNewSale()
          }
        />
      )}

      {/* New-Business 10-Minute Onboarding Fallback (for test/unauth preview contexts) */}
      {isNewBusiness && !authToken && (
        <GlassCard as="section" className="girih-subtle-bg space-y-4">
          <div>
            <h2 className="text-base font-bold">راه‌اندازی در ۱۰ دقیقه</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              بدون ورود دستی طولانی، یکی از مسیرهای زیر را برای شروع انتخاب کنید:
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => (onOpenOnboardingImport ? onOpenOnboardingImport('photos') : onOpenQuickScan())}
              className="text-start p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
            >
              <Upload className="w-5 h-5 text-[var(--brand-primary)] mb-2.5" />
              <div className="font-semibold text-sm">عکس فاکتورهای قدیمی</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                چند عکس بگیرید؛ دستیار ردیف‌ها را برای تأیید شما می‌چیند.
              </p>
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenOnboardingImport
                  ? onOpenOnboardingImport('excel')
                  : onOpenPillar('command', 'settings')
              }
              className="text-start p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-5 h-5 text-[var(--brand-gold)] mb-2.5" />
              <div className="font-semibold text-sm">ورود از فایل اکسل</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                فهرست مشتریان یا کالاها را با تطبیق هوشمند ستون‌ها وارد کنید.
              </p>
            </button>
            <button
              type="button"
              onClick={() => (onOpenOnboardingImport ? onOpenOnboardingImport('scratch') : onOpenNewSale())}
              className="text-start p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
            >
              <Plus className="w-5 h-5 text-[var(--status-success)] mb-2.5" />
              <div className="font-semibold text-sm">شروع از صفر</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                مستقیماً اولین مشتری یا اولین فاکتور فروش را ثبت کنید.
              </p>
            </button>
          </div>
        </GlassCard>
      )}

      {/* Sales Role Target & Commission Progress */}
      {activeRoleId === 'sales' && myTargetRial > 0 && (
        <GlassCard as="section" className="space-y-2.5" aria-label="پیشرفت تارگت و پورسانت فروش">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold">پیشرفت هدف فروش ماهانه و برآورد پورسانت</span>
            <span className="tabular-nums font-bold text-[var(--brand-primary)]">
              {toPersianDigits(targetPct)}٪ ({formatToman(totalConfirmedSalesRial)} از {formatToman(myTargetRial)})
            </span>
          </div>
          <progress
            aria-label={t('درصد تحقق هدف فروش ماهانه', 'Monthly sales target progress')}
            value={targetPct}
            max={100}
            className="w-full h-2.5 rounded-full overflow-hidden accent-[var(--brand-primary)]"
          />
          {myCommissionPct > 0 && (
            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
              نرخ پورسانت فردی: {toPersianDigits(myCommissionPct)}٪ · برآورد پورسانت دوره:{' '}
              {formatToman(Math.round((totalConfirmedSalesRial * myCommissionPct) / 100))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Main Split: Today Priorities + Dual Reasoning (Opportunity / Risk) — hidden in Simple Mode for clarity */}
      {!isSimple && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Today Priorities */}
          <GlassCard as="section" className="lg:col-span-7 2xl:col-span-8 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold">
              {t('اقدام‌های اولویت‌دار امروز', "Today's Priorities")}
            </h2>
            <button
              type="button"
              onClick={onOpenNewSale}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer whitespace-nowrap"
            >
              {t('ثبت فروش جدید ←', 'New Sale →')}
            </button>
          </div>

          {bundle.priorities.length === 0 ? (
            <div className="py-6 text-center text-sm text-[var(--text-secondary)]">
              {t(
                'مورد فوری باقی نمانده است. می‌توانید سند جدید ثبت کنید یا اسکن فاکتور بگیرید.',
                'No urgent items left. You can create a new record or scan an invoice.'
              )}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {bundle.priorities.map((act) => (
                <div
                  key={act.id}
                  className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setInspector({ kind: 'priority', priority: act })}
                    className="min-w-0 text-start cursor-pointer group"
                  >
                    <div className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] transition-colors">
                      {isEn ? act.titleEn : act.titleFa}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                      {isEn ? act.reasonEn : act.reasonFa}
                    </div>
                    {!isSimple && (
                      <div className="text-[11px] text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className={`font-medium ${severityTextClass(act.severity)}`}>
                          {severityLabel(act.severity)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{isEn ? act.ownerLabelEn : act.ownerLabelFa}</span>
                        <span aria-hidden="true">·</span>
                        <span>{isEn ? act.sourceLabelEn : act.sourceLabelFa}</span>
                        {act.dueDateIso && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{isEn ? act.dueDateIso : jalaliDateLabel(act.dueDateIso)}</span>
                          </>
                        )}
                      </div>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPillar(act.target.pillar, act.target.subTarget)}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <span>{isEn ? act.ctaLabelEn : act.ctaLabelFa}</span>
                    <ArrowIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        {/* Dual-Reasoning Card (Opportunity vs Risk) for Major Decision */}
        <GlassCard as="section" className="lg:col-span-5 2xl:col-span-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold">
              {t('استدلال دوگانه تصمیم کلیدی', 'Key Decision Reasoning')}
            </h2>
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t('پیش از تأیید نهایی', 'Before posting')}
            </span>
          </div>

          {majorDraft ? (
            <div className="space-y-3.5">
              <div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {majorDraft.number} · {majorDraft.partyName}
                </div>
                <div className="text-xl font-bold text-[var(--brand-primary)] tabular-nums mt-0.5">
                  {formatToman(majorDraft.grandTotalRial)}
                </div>
              </div>

              <div className="space-y-2.5 text-xs leading-relaxed">
                <div className="p-3 rounded-2xl bg-[var(--bg-canvas)] space-y-1">
                  <div className="font-semibold text-[var(--status-success)] flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>{t('فرصت', 'Opportunity')}</span>
                  </div>
                  <p className="text-[var(--text-secondary)]">
                    {majorDraft.type === 'sale'
                      ? 'تکمیل این فروش گردش کالا را فعال نگه می‌دارد و به هدف ماهانه فروش کمک می‌کند.'
                      : 'تأمین به‌موقع این سفارش از توقف فروش و کمبود کالاهای پرتقاضا جلوگیری می‌کند.'}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-[var(--bg-canvas)] space-y-1">
                  <div className="font-semibold text-[var(--status-warning)] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{t('ریسک', 'Risk')}</span>
                  </div>
                  <p className="text-[var(--text-secondary)]">
                    {majorDraft.type === 'purchase' && majorDraft.grandTotalRial > liquidity.totalLiquidRial
                      ? 'مبلغ این خرید از نقدینگی آزاد فعلی بالاتر است؛ زمان‌بندی چک یا پرداخت مرحله‌ای توصیه می‌شود.'
                      : 'پیش از ثبت قطعی، طرف‌حساب، تعداد اقلام و نحوه تسویه را با سند مبدأ تطبیق دهید.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfirmingInvoice(majorDraft)}
                className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{t('بررسی اثر تصمیم و تأیید', 'Review Impact & Confirm')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3 text-xs text-[var(--text-secondary)] leading-relaxed">
              <p>
                {t(
                  'در حال حاضر پیش‌نویس درشت و منتظر تأییدی وجود ندارد. به محض ثبت پیش‌نویس یا اسکن فاکتور جدید، تحلیل فرصت و ریسک آن اینجا نمایش داده می‌شود.',
                  'No major draft awaiting approval right now. New drafts or scanned invoices appear here with impact analysis.'
                )}
              </p>
              <button
                type="button"
                onClick={() => onOpenPillar('workflow', 'pods')}
                className="min-h-[40px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-[var(--text-primary)] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>{t('مشاهده جریان کار تیم', 'View Team Flow')}</span>
              </button>
            </div>
          )}
        </GlassCard>
        </div>
      )}

      {/* Non-blocking Daily Briefing from real /api/ai/briefing */}
      {showBriefing && !isNewBusiness && (
        <AiBriefingCard
          scopeKey={`${workspace.business.id}-${activeRoleId}-${lang}`}
          onOpenAdvisor={onOpenAdvisor}
          compact={isSimple}
          onNavigateTarget={(sec, subTab) => {
            if (sec === 'finance') onOpenPillar('finance_people', subTab);
            else if (sec === 'analytics') onOpenPillar('command', subTab);
            else onOpenPillar('workflow', subTab);
          }}
        />
      )}

      {/* Beris Intelligence + Business Activity Split */}
      {!isNewBusiness && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Beris Intelligence (Fact vs Recommendation strictly separated) */}
          <GlassCard as="section" className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Bot className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <span>{t('هوشمندی بریس', 'Beris Intelligence')}</span>
              </h2>
              <span className="text-[11px] text-[var(--text-secondary)]">
                {t('تفکیک مشاهده واقعی و پیشنهاد', 'Facts vs suggestions')}
              </span>
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              {bundle.insights.map((ins) => (
                <div key={ins.id} className="py-3 first:pt-1 last:pb-1 space-y-1.5">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {isEn ? ins.observationEn : ins.observationFa}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    <span className="font-medium text-[var(--text-primary)]">
                      {t('پیشنهاد:', 'Suggestion:')}{' '}
                    </span>
                    {ins.suggestedActionFa}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span>{isEn ? ins.confidenceNoteEn : ins.confidenceNoteFa}</span>
                    <button
                      type="button"
                      onClick={() => setInspector({ kind: 'insight', insight: ins })}
                      className="text-[var(--brand-primary)] hover:underline font-medium cursor-pointer whitespace-nowrap"
                    >
                      {t('جزئیات تحلیل و منبع', 'Inspect analysis')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          {/* Business Activity Timeline (reading directly from Audit Log) */}
          {!isSimple && (
            <GlassCard as="section" className="lg:col-span-5 space-y-3 beris-deferred-content">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                  <span>{t('رویدادهای اخیر کسب‌وکار', 'Business Activity')}</span>
                </h2>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {t('منبع: لاگ ممیزی', 'Audit Log')}
                </span>
              </div>

              {bundle.activities.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
                  {t('رویدادی در محدوده دسترسی شما ثبت نشده است.', 'No permitted activity records yet.')}
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] text-xs">
                  {bundle.activities.slice(0, 6).map((ev) => (
                    <div key={ev.id} className="py-2.5 first:pt-1 last:pb-1 space-y-0.5">
                      <div className="font-medium text-[var(--text-primary)] truncate">
                        {ev.titleFa}
                      </div>
                      <div className="text-[var(--text-secondary)] truncate">{ev.summary}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span>{ev.actorName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.actorType === 'ai' ? t('هوش مصنوعی', 'AI') : t('کاربر', 'Human')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{isEn ? ev.timestampIso.slice(0, 10) : jalaliDateLabel(ev.timestampIso.slice(0, 10))}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </div>
      )}

      {/* Director Exceptions Feed, Quick Task Delegation & Team Shift Overview */}
      {activeRoleId === 'admin' && !isNewBusiness && (
        <GlassCard as="section" className="space-y-4" aria-label="فید انحراف‌ها و کنترل تیم مدیر">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">فید انحراف‌ها و وضعیت شیفت تیم</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                فقط تأخیرها، مغایرت‌های خرید، چک‌های برگشتی و اسناد نیازمند واگذاری تسک
              </p>
            </div>
            <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
              {toPersianDigits(bouncedChecks.length + overdueParties.length + matchIssues.length)} انحراف فعال
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 divide-y divide-[var(--border-hairline)] text-xs">
              {bouncedChecks.length === 0 && overdueParties.length === 0 && matchIssues.length === 0 ? (
                <div className="py-3 text-[var(--status-success)] font-medium">
                  در حال حاضر انحراف بحرانی یا مغایرتی در سیستم ثبت نشده است.
                </div>
              ) : (
                <>
                  {bouncedChecks.slice(0, 2).map((chk) => (
                    <div key={chk.id} className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[var(--status-danger)] font-medium">
                        چک برگشتی «{chk.partyName}» ({formatToman(chk.amountRial)})
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenPillar('finance_people', 'checks')}
                        className="text-[var(--brand-primary)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        بررسی چک
                      </button>
                    </div>
                  ))}
                  {overdueParties.slice(0, 2).map((p) => (
                    <div key={p.partyId} className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[var(--status-warning)] font-medium tabular-nums">
                        تأخیر {toPersianDigits(p.maxOverdueDays)} روزه «{p.partyName}» ({formatToman(p.netReceivableRial)})
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenPillar('workflow', 'parties')}
                        className="text-[var(--brand-primary)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        پیگیری
                      </button>
                    </div>
                  ))}
                  {matchIssues.slice(0, 2).map((iss, i) => (
                    <div key={`${iss.invoiceId}_${i}`} className="py-2.5 flex items-center justify-between gap-2">
                      <span>{iss.description}</span>
                      <button
                        type="button"
                        onClick={() => onOpenPillar('workflow', 'purchases')}
                        className="text-[var(--brand-primary)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        مغایرت
                      </button>
                    </div>
                  ))}
                </>
              )}

              {onCreatePodHandoff && workspace.workPods && workspace.workPods.length > 0 && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (taskTitle.trim().length < 2) return;
                    setTaskBusy(true);
                    try {
                      await onCreatePodHandoff(workspace.workPods![0].id, {
                        kind: 'task',
                        titleFa: taskTitle.trim(),
                        assignedToUserId: taskAssigneeId || undefined,
                      });
                      setTaskTitle('');
                    } finally {
                      setTaskBusy(false);
                    }
                  }}
                  className="pt-3 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="واگذاری تسک سریع به یکی از همکاران…"
                    className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                  />
                  <select
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                  >
                    {workspace.users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={taskBusy || taskTitle.trim().length < 2}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    واگذاری تسک
                  </button>
                </form>
              )}
            </div>

            <div className="lg:col-span-5 divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {(workspace.userPolicies ?? []).slice(0, 5).map((pol) => {
                const onShift = isWithinShiftWindow(pol.shift);
                return (
                  <div key={pol.userId} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{pol.fullName}</div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {toPersianDigits(pol.shift.startTime)}–{toPersianDigits(pol.shift.endTime)} · سقف{' '}
                        {formatToman(pol.approvalLimitRial)}
                      </div>
                    </div>
                    <span
                      className={
                        !pol.active
                          ? 'text-[var(--status-danger)] font-medium whitespace-nowrap'
                          : onShift
                            ? 'text-[var(--status-success)] font-medium whitespace-nowrap'
                            : 'text-[var(--text-secondary)] whitespace-nowrap'
                      }
                    >
                      {!pol.active ? 'غیرفعال' : onShift ? 'در شیفت' : 'خارج شیفت'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </GlassCard>
      )}

      {/* Pending Drafts & Recent Confirmed */}
      {(draftInvoices.length > 0 || recentConfirmed.length > 0) && (
        <GlassCard as="section" className="space-y-3">
          <h2 className="text-base font-bold">
            {t('پیش‌نویس‌ها و آخرین اسناد', 'Drafts & Recent Documents')}
          </h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            {draftInvoices.map((inv) => (
              <div
                key={inv.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectInvoice(inv)}
                  className="text-start min-w-0 cursor-pointer"
                >
                  <div className="text-sm font-semibold truncate">
                    {inv.number} · {inv.partyName}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums mt-0.5">
                    پیش‌نویس · {jalaliDateLabel(inv.issueDateIso)} · {formatToman(inv.grandTotalRial)}
                  </div>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmingInvoice(inv)}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                  >
                    تأیید و ثبت
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscardDraft(inv.id)}
                    className="min-h-[38px] px-3 rounded-full bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] text-xs font-medium cursor-pointer"
                  >
                    لغو
                  </button>
                </div>
              </div>
            ))}

            {recentConfirmed.map((inv) => (
              <div
                key={inv.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectInvoice(inv)}
                  className="text-start min-w-0 cursor-pointer"
                >
                  <div className="text-sm font-medium truncate flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] shrink-0" />
                    <span>
                      {inv.number} · {inv.partyName}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums mt-0.5">
                    ثبت‌شده · {jalaliDateLabel(inv.issueDateIso)} · {formatToman(inv.grandTotalRial)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onReverseInvoice(inv.id)}
                  className="min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--status-danger)] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>برگردان</span>
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Contextual Side Panel for KPIs, Priorities, Alerts, and Insights */}
      <KpiDetailPanel
        payload={inspector}
        onClose={() => setInspector(null)}
        onNavigate={onOpenPillar}
        onInspectTrace={onInspectTrace}
        suspended={Boolean(confirmingInvoice)}
      />

      {/* Confirmation Sheet with Inline Decision Twin */}
      <GlassSheet
        open={Boolean(confirmingInvoice)}
        title="بررسی نهایی پیش از ثبت در دفتر کل"
        subtitle={confirmingInvoice ? `${confirmingInvoice.number} · ${confirmingInvoice.partyName}` : undefined}
        onClose={() => setConfirmingInvoice(null)}
        footer={
          confirmingInvoice && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmingInvoice(null)}
                className="min-h-[46px] px-5 rounded-full bg-[var(--bg-surface-muted)] text-sm font-medium cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmingInvoice.id;
                  setConfirmingInvoice(null);
                  onConfirmDraft(id);
                }}
                className="flex-1 min-h-[46px] rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold cursor-pointer"
              >
                تأیید و ثبت قطعی
              </button>
            </div>
          )
        }
      >
        {confirmingInvoice && (() => {
          const isSale = confirmingInvoice.type === 'sale';
          const cashPortion = confirmingInvoice.paidCashRial + confirmingInvoice.paidBankRial;
          const liquidDelta =
            cashPortion > 0 ? (isSale ? cashPortion : -cashPortion) : 0;
          const totalUnits = confirmingInvoice.lines.reduce((s, l) => s + l.qty, 0);
          return (
            <div className="space-y-4">
              <div className="text-2xl font-bold tabular-nums text-[var(--brand-primary)]">
                {formatToman(confirmingInvoice.grandTotalRial)}
              </div>

              <InlineDecisionTwin
                summary={{
                  directionLabelFa: isSale ? 'فاکتور فروش' : 'فاکتور خرید',
                  liquidDeltaRial: liquidDelta,
                  projectedLiquidAfterRial: liquidity.totalLiquidRial + liquidDelta,
                  inventoryDeltaLabelFa: `${isSale ? 'کاهش' : 'افزایش'} ${toPersianDigits(totalUnits)} واحد در انبار`,
                  warningFa:
                    liquidDelta === 0
                      ? 'این سند به‌صورت نسیه یا چک ثبت می‌شود و فعلاً تغییر لحظه‌ای در موجودی نقد ایجاد نمی‌کند.'
                      : undefined,
                }}
              />

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">اقلام سند</div>
                {confirmingInvoice.lines.map((line, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 text-xs py-2 border-b border-[var(--border-hairline)] last:border-b-0 tabular-nums"
                  >
                    <span className="font-medium truncate">{line.description}</span>
                    <span className="text-[var(--text-secondary)] whitespace-nowrap">
                      {toPersianDigits(line.qty)} {line.unit} · {formatToman(line.unitPriceRial)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </GlassSheet>
    </div>
  );
}
