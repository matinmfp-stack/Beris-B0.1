import {
  ArrowLeft,
  CheckSquare,
  FilePlus2,
  Package,
  Plus,
  Receipt,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import {
  formatDemoToman,
  PRIORITY_LABELS,
  QUICK_CREATE_LABELS,
  statusTextToneClass,
  TASK_STATUS_LABELS,
} from './format.ts';
import { ROLE_DEFINITIONS } from './mockData.ts';
import { computeLiveKpis, getUnpaidInvoices, type PrototypeAction } from './state.ts';
import type { PrototypeRoleId, PrototypeState, QuickCreateKind } from './types.ts';

const QUICK_ICONS: Record<QuickCreateKind, typeof Plus> = {
  sale: FilePlus2,
  purchase: Package,
  expense: Wallet,
  receipt: Receipt,
  document: FilePlus2,
  task: CheckSquare,
  customer: Plus,
  product: Package,
};

export function PrototypeHomeView({
  state,
  dispatch,
  simpleMode = false,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
  simpleMode?: boolean;
}) {
  const roleDef = ROLE_DEFINITIONS[state.activeRole];
  const branchMatch = (branchId: string) =>
    state.activeBranchId === 'all' || branchId === 'all' || branchId === state.activeBranchId;

  const kpis = computeLiveKpis(state);
  const unpaidInvoices = getUnpaidInvoices(state);
  const pendingApprovals = state.approvals.filter(
    (a) => a.status === 'pending' && branchMatch(a.branchId) &&
      (state.activeRole === 'owner' || a.approverRoles.includes(state.activeRole))
  );
  const urgentTasks = state.tasks.filter(
    (t) => t.status !== 'done' && branchMatch(t.branchId) &&
      (state.activeRole === 'owner' || t.ownerRole === state.activeRole)
  ).slice(0, 4);

  const visibleAlerts = state.alerts.filter((a) =>
    a.targetRoles.includes(state.activeRole)
  );
  const activities = state.activities
    .filter((a) => branchMatch(a.branchId) && (state.activeRole === 'owner' || a.actor === roleDef.personName))
    .slice(0, 5);
  const visibleKpiIds: Record<PrototypeRoleId, string[]> = {
    owner: ['cash', 'receivables', 'low_stock', 'pending_approvals'],
    accountant: ['cash', 'receivables', 'pending_approvals'],
    warehouse: ['low_stock'],
    sales: ['cash', 'receivables'],
    procurement: ['low_stock', 'pending_approvals'],
  };
  const roleKpis = kpis.filter((kpi) => visibleKpiIds[state.activeRole].includes(kpi.id));

  const overdueTotal = unpaidInvoices
    .filter((i) => i.status === 'overdue')
    .reduce((sum, i) => sum + (i.totalToman - i.paidToman), 0);

  return (
    <div className="space-y-8">
      {/* Greeting & AI Briefing Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="text-xs text-[var(--text-secondary)]">
            خانه · {roleDef.titleFa} · {roleDef.personName}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)] leading-snug [text-wrap:balance]">
            امروز {toPersianDigits(pendingApprovals.length)} تصمیم منتظر بررسی است و{' '}
            {toPersianDigits(unpaidInvoices.filter((i) => i.status === 'overdue').length)} فاکتور معوق نیاز به پیگیری دارد.
          </h1>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            این خلاصه از داده‌های نمایشی لحظه‌ای محاسبه شده است. برای دیدن منشأ دقیق هر عدد روی آن کلیک کنید.
          </p>
        </div>

        {/* Role-adaptive Quick Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {roleDef.primaryQuickCreates.slice(0, 3).map((kind, idx) => {
            const Icon = QUICK_ICONS[kind];
            const isPrimary = idx === 0;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE', kind })}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isPrimary
                    ? 'bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)]'
                    : 'bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{QUICK_CREATE_LABELS[kind]}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* A. Business Pulse KPIs (clickable → Source Trace in Contextual Panel) */}
      <section aria-label="نبض کسب‌وکار" className={`grid grid-cols-1 sm:grid-cols-2 ${simpleMode ? 'xl:grid-cols-2' : 'xl:grid-cols-4'} gap-4`}>
        {roleKpis.map((kpi) => (
          <button
            key={kpi.id}
            type="button"
            onClick={() =>
              dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'kpi', id: kpi.id } })
            }
            className="text-start rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 hover:border-[var(--brand-primary)]/45 transition-colors cursor-pointer flex flex-col justify-between gap-3 shadow-[var(--shadow-glass)]"
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                {kpi.label}
              </span>
              <span className="text-[11px] text-[var(--brand-primary)] whitespace-nowrap shrink-0">
                منشأ عدد
              </span>
            </div>
            <div className={`text-xl font-bold tabular-nums ${statusTextToneClass(kpi.tone)}`}>
              {kpi.valueText}
            </div>
            <div className="text-xs text-[var(--text-secondary)] tabular-nums leading-relaxed">
              {kpi.subText}
            </div>
          </button>
        ))}
      </section>

      {/* Main Split: Today Priorities + AI Briefing / Beris Intelligence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* B. Today Priorities (center stage) */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">اولویت‌های امروز</h2>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_HUB', hub: 'work_center', workTab: 'tasks' })}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
            >
              <span>مشاهده همه در مرکز کار</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
            {pendingApprovals.slice(0, 2).map((apr) => (
              <button
                key={apr.id}
                type="button"
                onClick={() =>
                  dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'approval', id: apr.id } })
                }
                className="w-full p-4 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer flex items-start justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-[var(--status-warning)] font-medium">
                    تأییدیه منتظر تصمیم · {apr.id} · {apr.requestedBy}
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {apr.title}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                    {apr.impactSummary}
                  </div>
                </div>
                <div className="text-start shrink-0 space-y-1">
                  {apr.amountToman !== undefined && (
                    <div className="text-xs font-bold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                      {formatDemoToman(apr.amountToman)}
                    </div>
                  )}
                  <div className="text-xs text-[var(--brand-primary)] whitespace-nowrap">
                    بررسی و تصمیم
                  </div>
                </div>
              </button>
            ))}

            {urgentTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() =>
                  dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'task', id: task.id } })
                }
                className="w-full p-4 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer flex items-start justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-[var(--text-secondary)]">
                    {TASK_STATUS_LABELS[task.status]} · {PRIORITY_LABELS[task.priority]} · {task.id}
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {task.title}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    مسئول: {task.ownerName} · سررسید: {task.dueLabel}
                  </div>
                </div>
                <span className="text-xs text-[var(--brand-primary)] shrink-0 whitespace-nowrap pt-1">
                  جزئیات
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* F. AI Briefing with source trace & action links */}
        <section className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">خلاصه هوشمند روزانه</h2>
            <span className="text-xs text-[var(--text-secondary)]">مبتنی بر داده نمایشی</span>
          </div>

          <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--brand-primary)]">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>تحلیل سریع وضعیت فعلی</span>
            </div>

            <p className="text-sm text-[var(--text-primary)] leading-7">
              مانده فاکتورهای معوق اکنون{' '}
              <span className="font-bold tabular-nums">{formatDemoToman(overdueTotal)}</span> است. هم‌زمان چند کالای پرتقاضا در شعبه تهران و غرب به زیر نقطه سفارش رسیده‌اند. پیشنهاد می‌شود پیش از ثبت سفارش جدید، وصول فاکتور INV-401 پیگیری و پیش‌نویس خرید کم‌موجودی بررسی شود.
            </p>

            <div className="text-xs text-[var(--text-secondary)] space-y-1 pt-2 border-t border-[var(--border-hairline)]">
              <div>منابع بررسی‌شده: فاکتورهای نمایشی (INV-401 تا INV-405)، موجودی آزاد ۱۰ کالا و صف تأییدیه‌ها</div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true })
                }
                className="min-h-[42px] px-3.5 rounded-xl text-xs font-semibold bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer"
              >
                تهیه پیش‌نویس سفارش خرید
              </button>
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'invoice', id: 'INV-401' } })
                }
                className="min-h-[42px] px-3.5 rounded-xl text-xs font-medium bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] transition-colors cursor-pointer"
              >
                بررسی INV-401
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_AI_DRAWER', open: true })}
                className="min-h-[42px] px-3 rounded-xl text-xs font-medium text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] transition-colors cursor-pointer"
              >
                پرسش از دستیار
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* C. Beris Intelligence Cards (NO fake AI confidence %) */}
      {!simpleMode && <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-primary)]">هوش بریس</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              موضوع، دلیل، داده پشتیبان، اثر و اقدام پیشنهادی — بدون درصد اطمینان ساختگی
            </p>
          </div>
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {toPersianDigits(visibleAlerts.length)} مورد مرتبط با نقش «{roleDef.titleFa}»
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleAlerts.map((alert) => {
            const severityText =
              alert.severity === 'high'
                ? 'نیاز به توجه فوری'
                : alert.severity === 'medium'
                  ? 'نیاز به بررسی امروز'
                  : 'اطلاع عملیاتی';
            const severityClass =
              alert.severity === 'high'
                ? 'text-[var(--status-danger)]'
                : alert.severity === 'medium'
                  ? 'text-[var(--status-warning)]'
                  : 'text-[var(--brand-primary)]';

            return (
              <article
                key={alert.id}
                className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className={`text-xs font-semibold ${severityClass}`}>
                    {severityText} · {alert.id}
                  </div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                    {alert.subject}
                  </h3>
                  <dl className="space-y-1.5 text-xs leading-relaxed">
                    <div>
                      <dt className="inline font-semibold text-[var(--text-primary)]">دلیل: </dt>
                      <dd className="inline text-[var(--text-secondary)]">{alert.reason}</dd>
                    </div>
                    <div>
                      <dt className="inline font-semibold text-[var(--text-primary)]">داده پشتیبان: </dt>
                      <dd className="inline text-[var(--text-secondary)] tabular-nums">{alert.supportingData}</dd>
                    </div>
                    <div>
                      <dt className="inline font-semibold text-[var(--text-primary)]">اثر: </dt>
                      <dd className="inline text-[var(--text-secondary)]">{alert.impact}</dd>
                    </div>
                  </dl>
                </div>

                <div className="pt-2 border-t border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => {
                      if (alert.actionType === 'prepare_po_draft') {
                        dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true });
                      } else {
                        dispatch({
                          type: 'PUSH_CONTEXT',
                          selection: { kind: alert.linkedEntityType, id: alert.linkedEntityId },
                        });
                      }
                    }}
                    className="min-h-[40px] w-full rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span>{alert.suggestedActionLabel}</span>
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      </section>}

      {/* D. Business Activity Feed */}
      {!simpleMode && <section className="space-y-3">
        <h2 className="text-lg font-bold text-[var(--text-primary)]">فعالیت‌های اخیر کسب‌وکار</h2>
        <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
          {activities.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() => {
                if (act.linkedEntityType && act.linkedEntityId) {
                  dispatch({
                    type: 'PUSH_CONTEXT',
                    selection: { kind: act.linkedEntityType, id: act.linkedEntityId },
                  });
                }
              }}
              className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer"
            >
              <div className="text-xs sm:text-sm text-[var(--text-primary)]">
                <span className="font-semibold">{act.actor}</span>{' '}
                <span className="text-[var(--text-secondary)]">{act.action}</span>{' '}
                <span className="font-medium text-[var(--brand-primary)]">{act.targetLabel}</span>
              </div>
              <span className="text-xs text-[var(--text-secondary)] tabular-nums shrink-0">
                {act.timestamp}
              </span>
            </button>
          ))}
        </div>
      </section>}
    </div>
  );
}
