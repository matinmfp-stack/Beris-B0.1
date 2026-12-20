import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  CheckCheck,
  CheckSquare,
  GitBranch,
  Inbox,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, fetchApiJson, mutateApiJson } from '../../lib/apiClient.ts';
import type {
  ApprovalDomainKind,
  InboxItemKind,
  InboxViewFilter,
  WorkCenterInboxItem,
  WorkCenterInboxResponse,
  WorkPriority,
  WorkTaskStatus,
} from '../../types/workCenter.ts';
import { PodSlaClearingStrip } from '../experience/PodSlaClearingStrip.tsx';
import { GlassSheet } from '../os/GlassPrimitives.tsx';
import { IdentityAvatar } from '../os/IdentityAvatar.tsx';
import { WorkCenterDetailPanel } from './WorkCenterDetailPanel.tsx';

export interface WorkCenterViewProps {
  /** In-memory Bearer session token from React state (never localStorage). */
  authToken?: string | null;
  /** Optional injected loader for testing or custom integration. */
  fetchInbox?: (query: {
    view: InboxViewFilter;
    kind: InboxItemKind | 'all';
    priority: WorkPriority | 'all';
    q: string;
    page: number;
  }) => Promise<WorkCenterInboxResponse>;
  onNavigateToModule?: (target: 'approvals' | 'pods' | 'ocr' | 'sales' | 'purchases' | 'hr_assets') => void;
  onRefreshWorkspace?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

export function WorkCenterView({
  authToken = null,
  fetchInbox,
  onNavigateToModule,
  onRefreshWorkspace,
  onToast,
}: WorkCenterViewProps) {
  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const fmt = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [section, setSection] = useState<InboxItemKind | 'all'>('all');
  const [view, setView] = useState<InboxViewFilter>('all');
  const [priority, setPriority] = useState<WorkPriority | 'all'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<WorkCenterInboxResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<WorkCenterInboxItem | null>(null);

  // Create Task sheet
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<WorkPriority>('medium');
  const [newTaskDue, setNewTaskDue] = useState('');

  // Create Handoff sheet
  const [createHandoffOpen, setCreateHandoffOpen] = useState(false);
  const [newHandoffPod, setNewHandoffPod] = useState('');
  const [newHandoffTitle, setNewHandoffTitle] = useState('');
  const [newHandoffTarget, setNewHandoffTarget] = useState('');
  const [newHandoffNote, setNewHandoffNote] = useState('');
  const pendingIdempotencyKeysRef = useRef<Map<string, string>>(new Map());

  const defaultFetchInbox = useMemo(
    () =>
      async (query: {
        view: InboxViewFilter;
        kind: InboxItemKind | 'all';
        priority: WorkPriority | 'all';
        q: string;
        page: number;
      }): Promise<WorkCenterInboxResponse> => {
        const params = new URLSearchParams({
          view: query.view,
          kind: query.kind,
          priority: query.priority,
          q: query.q,
          page: String(query.page),
          pageSize: '20',
        });
        return fetchApiJson<WorkCenterInboxResponse>({
          url: `/api/work-center/inbox?${params.toString()}`,
          token: authToken,
        });
      },
    [authToken]
  );

  const activeFetchInbox = fetchInbox ?? defaultFetchInbox;

  const authedMutate = useCallback(
    async (
      actionKey: string,
      url: string,
      body?: unknown,
      method: 'POST' | 'PATCH' = 'POST'
    ) => {
      let idemKey = pendingIdempotencyKeysRef.current.get(actionKey);
      if (!idemKey) {
        idemKey = createIdempotencyKey();
        pendingIdempotencyKeysRef.current.set(actionKey, idemKey);
      }
      const result = await mutateApiJson({
        url,
        method,
        token: authToken,
        body,
        idempotencyKey: idemKey,
      });
      pendingIdempotencyKeysRef.current.delete(actionKey);
      return result;
    },
    [authToken]
  );

  const load = useCallback(async () => {
    if (!fetchInbox && !authToken) {
      setLoading(false);
      setLoadError(t('نشست کاربری معتبر نیست. لطفاً مجدداً وارد شوید.', 'Session token missing. Please sign in again.'));
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const result = await activeFetchInbox({
        view,
        kind: section,
        priority,
        q: searchQuery,
        page,
      });
      setData(result);
      if (result.workPods.length > 0) {
        setNewHandoffPod((prev) => prev || result.workPods[0].id);
      }
      // Keep open detail panel synced with refreshed snapshot
      setSelectedItem((prev) => {
        if (!prev) return null;
        return result.items.find((i) => i.id === prev.id) ?? null;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('خطا در بارگذاری مرکز کار', 'Failed to load Work Center'));
    } finally {
      setLoading(false);
    }
  }, [activeFetchInbox, authToken, fetchInbox, view, section, priority, searchQuery, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const runMutation = async (fn: () => Promise<unknown>, successMessage: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      onToast?.(successMessage);
      await load();
      await onRefreshWorkspace?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('خطا در اجرای عملیات', 'Action failed'));
    } finally {
      setBusy(false);
    }
  };

  const sections: Array<{ id: InboxItemKind | 'all'; label: string; icon: typeof Inbox; count: number }> = [
    { id: 'all', label: t('صندوق یکپارچه', 'Inbox'), icon: Inbox, count: data?.counts.all ?? 0 },
    { id: 'task', label: t('وظایف من', 'My Tasks'), icon: CheckSquare, count: data?.counts.tasks ?? 0 },
    { id: 'approval', label: t('تأییدها', 'Approvals'), icon: ShieldCheck, count: data?.counts.approvals ?? 0 },
    { id: 'handoff', label: t('تحویل‌های کار', 'Handoffs'), icon: GitBranch, count: data?.counts.handoffs ?? 0 },
    { id: 'ai_mission', label: t('مأموریت‌های AI', 'AI Missions'), icon: Bot, count: data?.counts.missions ?? 0 },
    { id: 'activity', label: t('فعالیت‌ها', 'Activity'), icon: Activity, count: data?.counts.activity ?? 0 },
    {
      id: 'notification',
      label: t('اعلان‌ها', 'Notifications'),
      icon: Bell,
      count: data?.counts.notificationsUnread ?? 0,
    },
  ];

  const views: Array<{ id: InboxViewFilter; label: string; count?: number }> = [
    { id: 'all', label: t('همه', 'All'), count: data?.counts.all },
    { id: 'needs_action', label: t('نیازمند اقدام من', 'Needs Action'), count: data?.counts.needsAction },
    { id: 'priority', label: t('فوری', 'Priority'), count: data?.counts.priority },
    { id: 'due_today', label: t('موعد امروز', 'Due Today'), count: data?.counts.dueToday },
    { id: 'overdue', label: t('عقب‌افتاده', 'Overdue'), count: data?.counts.overdue },
    { id: 'waiting', label: t('در انتظار', 'Waiting'), count: data?.counts.waiting },
    { id: 'completed', label: t('تکمیل‌شده', 'Completed'), count: data?.counts.completed },
  ];

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const getKindLabel = (kind: InboxItemKind) => {
    switch (kind) {
      case 'task':
        return t('وظیفه', 'Task');
      case 'approval':
        return t('تأیید', 'Approval');
      case 'handoff':
        return t('تحویل کار', 'Handoff');
      case 'ai_mission':
        return t('مأموریت AI', 'AI Mission');
      case 'notification':
        return t('اعلان', 'Notification');
      case 'activity':
        return t('رویداد', 'Activity');
    }
  };

  const getPriorityLabel = (p: WorkPriority) => {
    switch (p) {
      case 'critical':
        return t('بحرانی', 'Critical');
      case 'high':
        return t('بالا', 'High');
      case 'medium':
        return t('متوسط', 'Medium');
      case 'low':
        return t('عادی', 'Low');
    }
  };

  const getPriorityTextClass = (p: WorkPriority) => {
    if (p === 'critical') return 'text-[var(--status-danger)] font-semibold';
    if (p === 'high') return 'text-[var(--status-warning)] font-semibold';
    return 'text-[var(--text-secondary)]';
  };

  return (
    <div className="space-y-5">
      {/* Live Work-Pod SLA Clearing Strip (Innovation #3) */}
      <PodSlaClearingStrip authToken={authToken} />

      {/* Header Surface */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
              {t('مرکز کار یکپارچه', 'Unified Work Center')}
            </h1>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-2xl">
              {t(
                'یک صندوق عملیاتی برای وظایف، درخواست‌های تأیید، تحویل کار بین‌تیمی، مأموریت‌های AI، اعلان‌ها و تاریخچه ممیزی.',
                'One operational inbox for tasks, approvals, cross-team handoffs, AI missions, notifications, and audit activity.'
              )}
            </p>
            {data && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums pt-0.5">
                <span>{t('شیفت', 'Shift')}: {data.shiftLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{data.withinShift ? t('در بازه کاری مجاز', 'Within shift') : t('خارج از ساعت شیفت', 'Outside shift')}</span>
                <span aria-hidden="true">·</span>
                <span>{fmt(data.counts.needsAction)} {t('مورد نیازمند اقدام شما', 'requiring your action')}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCreateTaskOpen(true)}
              className="min-h-[40px] px-4 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap hover:opacity-90 transition-opacity"
            >
              <Plus className="w-4 h-4" />
              <span>{t('وظیفه جدید', 'New Task')}</span>
            </button>
            <button
              type="button"
              disabled={!data || data.workPods.length === 0}
              onClick={() => setCreateHandoffOpen(true)}
              className="min-h-[40px] px-4 rounded-lg border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>{t('تحویل کار جدید', 'New Handoff')}</span>
            </button>
            <button
              type="button"
              onClick={() => void load()}
              aria-label={t('به‌روزرسانی صندوق کار', 'Refresh Work Center')}
              className="min-h-[40px] min-w-[40px] rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label={t('بخش‌های مرکز کار', 'Work Center sections')}
          className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[var(--border-hairline)]"
        >
          {sections.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSection(tab.id);
                  setPage(1);
                }}
                className={`min-h-[40px] px-3.5 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border-b-2 transition-colors tabular-nums ${
                  active
                    ? 'border-[var(--brand-primary)] text-[var(--text-primary)] font-semibold'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                <span className="text-[11px] text-[var(--text-secondary)]">{fmt(tab.count)}</span>
              </button>
            );
          })}
        </div>

        {/* Search + View Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {section === 'all' &&
              views.map((v) => {
                const active = view === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setView(v.id);
                      setPage(1);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                      active
                        ? 'bg-[var(--bg-surface-muted)] text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]'
                    }`}
                  >
                    {v.label}
                    {v.count !== undefined ? ` · ${fmt(v.count)}` : ''}
                  </button>
                );
              })}

            {section === 'notification' && (data?.counts.notificationsUnread ?? 0) > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runMutation(
                    () => authedMutate('notif_read_all', '/api/work-center/notifications/read-all'),
                    t('همه اعلان‌ها خوانده‌شده علامت زده شدند.', 'All notifications marked read.')
                  )
                }
                className="min-h-[34px] px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{t('خواندن همه اعلان‌ها', 'Mark all read')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label={t('فیلتر اولویت', 'Filter priority')}
              value={priority}
              onChange={(e) => {
                setPriority(e.target.value as WorkPriority | 'all');
                setPage(1);
              }}
              className="min-h-[36px] rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">{t('همه اولویت‌ها', 'All priorities')}</option>
              <option value="critical">{t('بحرانی', 'Critical')}</option>
              <option value="high">{t('بالا', 'High')}</option>
              <option value="medium">{t('متوسط', 'Medium')}</option>
              <option value="low">{t('عادی', 'Low')}</option>
            </select>
            <div className="relative flex-1 sm:w-60">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t('جست‌وجو در مرکز کار…', 'Search Work Center…')}
                className="w-full min-h-[36px] rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] ps-8 pe-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Partial Failure Banner (one source failing must NOT break Work Center) */}
      {data && data.sourceErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 text-[var(--status-warning)] px-4 py-3 text-xs space-y-1"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{t('برخی منابع موقتاً در دسترس نبودند (بقیه بخش‌ها فعال‌اند):', 'Some sources failed to load (other sections remain available):')}</span>
          </div>
          <div className="text-[11px]">
            {data.sourceErrors.map((e) => `${e.source}: ${e.message}`).join(' · ')}
          </div>
        </div>
      )}

      {/* Load Error State */}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] px-4 py-4 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[36px] px-3.5 rounded-lg border border-[var(--status-danger)]/40 font-semibold cursor-pointer"
          >
            {t('تلاش مجدد', 'Retry')}
          </button>
        </div>
      )}

      {/* Main List Surface — Single elevation, compact scannable rows */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
        {loading && !data ? (
          <div className="divide-y divide-[var(--border-hairline)]">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 w-1/3 rounded bg-[var(--bg-surface-muted)]" />
                  <div className="h-3 w-2/3 rounded bg-[var(--bg-surface-muted)]" />
                </div>
                <div className="h-3 w-24 rounded bg-[var(--bg-surface-muted)]" />
              </div>
            ))}
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-2">
            <Inbox className="w-8 h-8 mx-auto text-[var(--text-secondary)]" />
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {t('موردی در این نما وجود ندارد', 'No items match this view')}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              {t(
                'می‌توانید فیلترها را پاک کنید یا یک وظیفه / تحویل کار جدید ثبت کنید.',
                'Clear filters or create a new task or handoff.'
              )}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]" role="list">
            {data.items.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const isOverdue = item.sla.status === 'overdue';
              const isBlockedApproval = item.kind === 'approval' && item.approval && !item.approval.canApprove;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="listitem"
                  onClick={() => {
                    setActionError(null);
                    setSelectedItem(item);
                  }}
                  className={`w-full text-start px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--brand-primary-soft)]'
                      : 'hover:bg-[var(--bg-canvas)]/70'
                  }`}
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {getKindLabel(item.kind)} · {item.statusLabelFa}
                      </span>
                      {isBlockedApproval && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-warning)] font-medium">
                          <Lock className="w-3 h-3" />
                          {t('محدودیت اختیار', 'Restricted')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {item.shortDescription}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                      <span className={getPriorityTextClass(item.priority)}>
                        {getPriorityLabel(item.priority)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.priorityReasonFa}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.orgScope}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                        <IdentityAvatar
                          name={item.currentOwnerName}
                          userId={
                            item.task?.assigneeId ??
                            item.handoff?.assignedToUserId ??
                            item.approval?.requesterId ??
                            item.mission?.initiatedByUserId ??
                            item.activity?.actorId ??
                            item.currentOwnerName
                          }
                          colorBy="person"
                          size="xs"
                        />
                        <span>{item.currentOwnerName}</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 text-xs tabular-nums">
                    <span
                      className={
                        isOverdue
                          ? 'text-[var(--status-danger)] font-semibold'
                          : item.sla.status === 'due_today'
                            ? 'text-[var(--status-warning)] font-semibold'
                            : 'text-[var(--text-secondary)]'
                      }
                    >
                      {item.sla.labelFa}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {item.approval?.amountRial !== undefined
                        ? formatToman(item.approval.amountRial)
                        : item.dueDateIso
                          ? jalaliDateLabel(item.dueDateIso.slice(0, 10))
                          : jalaliDateLabel(item.createdAtIso.slice(0, 10))}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {data && totalPages > 1 && (
          <div className="px-5 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs tabular-nums">
            <span className="text-[var(--text-secondary)]">
              {t('صفحه', 'Page')} {fmt(data.page)} {t('از', 'of')} {fmt(totalPages)} · {fmt(data.total)}{' '}
              {t('مورد', 'items')}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[34px] px-3 rounded-lg border border-[var(--border-hairline)] disabled:opacity-40 cursor-pointer"
              >
                {t('قبلی', 'Prev')}
              </button>
              <button
                type="button"
                disabled={data.page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[34px] px-3 rounded-lg border border-[var(--border-hairline)] disabled:opacity-40 cursor-pointer"
              >
                {t('بعدی', 'Next')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Lightweight Workload Summary (visible only when data exists) */}
      {data && data.workload.length > 0 && section === 'all' && (
        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              {t('بار کاری فعال تیم', 'Active Team Workload')}
            </h2>
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t('اطلاعات واقعی؛ بدون انتقال خودکار وظایف', 'Live counts; no auto-reassignment')}
            </span>
          </div>
          <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
            {data.workload.map((w) => (
              <div key={w.userId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-[var(--text-primary)]">{w.userName}</div>
                <div className="flex items-center gap-3 text-[var(--text-secondary)]">
                  <span>{fmt(w.activeTasks)} {t('وظیفه فعال', 'active tasks')}</span>
                  <span aria-hidden="true">·</span>
                  <span>{fmt(w.openHandoffs)} {t('تحویل باز', 'open handoffs')}</span>
                  {w.overdueCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--status-danger)] font-semibold">
                        {fmt(w.overdueCount)} {t('عقب‌افتاده', 'overdue')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Contextual Side Panel */}
      <WorkCenterDetailPanel
        item={selectedItem}
        users={data?.users ?? []}
        busy={busy}
        errorMsg={actionError}
        onClose={() => {
          setSelectedItem(null);
          setActionError(null);
        }}
        onTransitionTask={(taskId: string, nextStatus: WorkTaskStatus, reason?: string) =>
          runMutation(
            () =>
              authedMutate(
                `task_status:${taskId}:${nextStatus}:${reason ?? ''}`,
                `/api/work-center/tasks/${taskId}/status`,
                { nextStatus, reason },
                'PATCH'
              ),
            t('وضعیت وظیفه به‌روزرسانی شد.', 'Task status updated.')
          )
        }
        onDecideApproval={(payload: {
          domainKind: ApprovalDomainKind;
          entityId: string;
          decision: 'approve' | 'reject' | 'request_changes';
          reason?: string;
        }) =>
          runMutation(
            () =>
              authedMutate(
                `approval:${payload.domainKind}:${payload.entityId}:${payload.decision}:${payload.reason ?? ''}`,
                '/api/work-center/approvals/decision',
                payload
              ),
            t('تصمیم تأیید ثبت شد.', 'Approval decision recorded.')
          )
        }
        onHandoffAction={(itemId, op, payload) =>
          runMutation(
            () =>
              authedMutate(
                `handoff:${itemId}:${op}:${payload?.targetUserId ?? ''}:${payload?.reason ?? ''}`,
                `/api/work-center/handoffs/${itemId}/${op}`,
                payload
              ),
            t('وضعیت تحویل کار به‌روزرسانی شد.', 'Handoff updated.')
          )
        }
        onRetryMission={(missionId) =>
          runMutation(
            () =>
              authedMutate(
                `mission_retry:${missionId}`,
                `/api/work-center/missions/${missionId}/retry`
              ),
            t('مأموریت دوباره اجرا شد.', 'Mission retried.')
          )
        }
        onDecideMission={(missionId, decision, reason) =>
          runMutation(
            () =>
              authedMutate(
                `mission_decision:${missionId}:${decision}:${reason ?? ''}`,
                `/api/work-center/missions/${missionId}/decision`,
                { decision, reason }
              ),
            t('تصمیم مأموریت AI ثبت شد.', 'AI mission decision recorded.')
          )
        }
        onMarkNotificationRead={(id) =>
          runMutation(
            () =>
              authedMutate(
                `notif_read:${id}`,
                `/api/work-center/notifications/${id}/read`
              ),
            t('اعلان خوانده‌شده علامت زده شد.', 'Notification marked read.')
          )
        }
        onOpenRelatedModule={(item) => {
          if (!onNavigateToModule) return;
          if (item.approval?.domainKind === 'ocr_review') onNavigateToModule('ocr');
          else if (item.approval?.domainKind === 'payroll_run') onNavigateToModule('hr_assets');
          else if (item.kind === 'handoff') onNavigateToModule('pods');
          else onNavigateToModule('approvals');
        }}
      />

      {/* Create Task Sheet */}
      <GlassSheet
        open={createTaskOpen}
        title={t('ایجاد وظیفه جدید', 'Create New Task')}
        subtitle={t('ثبت واقعی در Task Service با تاریخچه ممیزی', 'Stored in Task Service with audit trail')}
        onClose={() => setCreateTaskOpen(false)}
        footer={
          <button
            type="button"
            disabled={busy || newTaskTitle.trim().length < 2}
            onClick={async () => {
              await runMutation(async () => {
                await authedMutate(
                  `create_task:${newTaskTitle.trim()}:${newTaskAssignee}:${newTaskPriority}:${newTaskDue}`,
                  '/api/work-center/tasks',
                  {
                    title: newTaskTitle.trim(),
                    description: newTaskDesc.trim(),
                    assigneeId: newTaskAssignee || undefined,
                    priority: newTaskPriority,
                    dueDateIso: newTaskDue || undefined,
                  }
                );
                setNewTaskTitle('');
                setNewTaskDesc('');
                setNewTaskAssignee('');
                setNewTaskDue('');
                setCreateTaskOpen(false);
              }, t('وظیفه جدید ثبت شد.', 'Task created.'));
            }}
            className="w-full min-h-[44px] rounded-xl bg-[var(--brand-primary)] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {t('ثبت وظیفه', 'Create Task')}
          </button>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('عنوان وظیفه', 'Task title')}</span>
            <input
              type="text"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder={t('مثلاً پیگیری تطبیق فاکتور تأمین‌کننده', 'e.g. Reconcile supplier invoice')}
              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('توضیحات', 'Description')}</span>
            <textarea
              rows={3}
              value={newTaskDesc}
              onChange={(e) => setNewTaskDesc(e.target.value)}
              className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[var(--text-secondary)]">{t('مسئول', 'Assignee')}</span>
              <select
                value={newTaskAssignee}
                onChange={(e) => setNewTaskAssignee(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
              >
                <option value="">{t('تخصیص‌نیافته (تیم)', 'Unassigned (team)')}</option>
                {(data?.users ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[var(--text-secondary)]">{t('اولویت', 'Priority')}</span>
              <select
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as WorkPriority)}
                className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
              >
                <option value="low">{t('عادی', 'Low')}</option>
                <option value="medium">{t('متوسط', 'Medium')}</option>
                <option value="high">{t('بالا', 'High')}</option>
                <option value="critical">{t('بحرانی', 'Critical')}</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('موعد انجام (اختیاری)', 'Due date (optional)')}</span>
            <input
              type="date"
              value={newTaskDue}
              onChange={(e) => setNewTaskDue(e.target.value)}
              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
            />
          </label>
        </div>
      </GlassSheet>

      {/* Create Handoff Sheet */}
      <GlassSheet
        open={createHandoffOpen}
        title={t('ایجاد تحویل کار بین‌تیمی', 'Create Work Handoff')}
        subtitle={t('تحویل رسمی از یک نقش به همکار دیگر با تاریخچه کامل', 'Formal cross-role handoff with full history')}
        onClose={() => setCreateHandoffOpen(false)}
        footer={
          <button
            type="button"
            disabled={busy || !newHandoffPod || newHandoffTitle.trim().length < 2}
            onClick={async () => {
              await runMutation(async () => {
                await authedMutate(
                  `create_handoff:${newHandoffPod}:${newHandoffTitle.trim()}:${newHandoffTarget}`,
                  '/api/work-center/handoffs',
                  {
                    podId: newHandoffPod,
                    kind: 'task',
                    titleFa: newHandoffTitle.trim(),
                    assignedToUserId: newHandoffTarget || undefined,
                    contextNote: newHandoffNote.trim() || undefined,
                  }
                );
                setNewHandoffTitle('');
                setNewHandoffNote('');
                setNewHandoffTarget('');
                setCreateHandoffOpen(false);
              }, t('تحویل کار ارسال شد.', 'Work handoff sent.'));
            }}
            className="w-full min-h-[44px] rounded-xl bg-[var(--brand-primary)] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {t('ارسال تحویل کار', 'Send Handoff')}
          </button>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('غرفه همکاری (Work Pod)', 'Work Pod')}</span>
            <select
              value={newHandoffPod}
              onChange={(e) => setNewHandoffPod(e.target.value)}
              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
            >
              {(data?.workPods ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nameFa}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('موضوع / اقدام موردنیاز', 'Required action')}</span>
            <input
              type="text"
              value={newHandoffTitle}
              onChange={(e) => setNewHandoffTitle(e.target.value)}
              placeholder={t('مثلاً بررسی تعداد و تاریخ انقضای محموله', 'e.g. Check shipment count and expiry dates')}
              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('تحویل‌گیرنده', 'Target colleague')}</span>
            <select
              value={newHandoffTarget}
              onChange={(e) => setNewHandoffTarget(e.target.value)}
              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs"
            >
              <option value="">{t('همه اعضای غرفه', 'All pod members')}</option>
              {(data?.users ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">{t('توضیح زمینه (اختیاری)', 'Context note (optional)')}</span>
            <textarea
              rows={2}
              value={newHandoffNote}
              onChange={(e) => setNewHandoffNote(e.target.value)}
              className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs"
            />
          </label>
        </div>
      </GlassSheet>
    </div>
  );
}
