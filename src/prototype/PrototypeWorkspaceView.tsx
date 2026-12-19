import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Calendar, CheckCircle2, Clock, Sparkles } from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import {
  formatDemoToman,
  HANDOFF_STATUS_LABELS,
  MISSION_STATUS_LABELS,
  ROLE_LABELS,
  TASK_STATUS_LABELS,
} from './format.ts';
import { ROLE_DEFINITIONS } from './mockData.ts';
import type { PrototypeAction } from './state.ts';
import type { PrototypeRoleId, PrototypeState, TaskStatus } from './types.ts';

const ROLE_ORDER: PrototypeRoleId[] = [
  'owner',
  'accountant',
  'warehouse',
  'sales',
  'procurement',
];

const TASK_GROUPS: TaskStatus[] = ['urgent', 'today', 'pending', 'overdue', 'done'];

export function PrototypeWorkspaceView({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const roleDef = ROLE_DEFINITIONS[state.activeRole];
  const visibleBlocks = new Set(roleDef.visibleWorkspaceBlocks);

  const branchMatch = (branchId: string) =>
    state.activeBranchId === 'all' || branchId === 'all' || branchId === state.activeBranchId;

  const myTasks = state.tasks.filter(
    (t) =>
      branchMatch(t.branchId) &&
      (state.activeRole === 'owner' || t.ownerRole === state.activeRole)
  );
  const myApprovals = state.approvals.filter(
    (a) =>
      branchMatch(a.branchId) &&
      a.status === 'pending' &&
      a.approverRoles.includes(state.activeRole)
  );
  const incomingHandoffs = state.handoffs.filter(
    (h) =>
      branchMatch(h.branchId) &&
      (h.receiverRole === state.activeRole || state.activeRole === 'owner')
  );
  const myMissions = state.missions.filter(
    (m) =>
      branchMatch(m.branchId) &&
      (m.assignedRole === state.activeRole || state.activeRole === 'owner')
  );
  const mySchedule = state.schedules.filter(
    (s) => branchMatch(s.branchId) && s.roles.includes(state.activeRole)
  );

  const doneCount = myTasks.filter((t) => t.status === 'done').length;
  const openCount = myTasks.length - doneCount;

  return (
    <div className="space-y-7">
      {/* Header & Role Switcher */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-[var(--text-secondary)]">
              فضای کار شخصی · تغییر نقش بدون بارگذاری مجدد
            </div>
            <h1 className="text-2xl font-bold text-[var(--text-primary)]">
              میز کار {roleDef.titleFa}
            </h1>
            <p className="text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
              {roleDef.personName} · {roleDef.summaryFa}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE', kind: roleDef.primaryQuickCreates[0] })}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer self-start lg:self-auto whitespace-nowrap shrink-0"
          >
            ایجاد سریع برای این نقش
          </button>
        </div>

        {/* Interactive Role Switcher segmented bar */}
        <div
          role="tablist"
          aria-label="تغییر نقش کاری"
          className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface-muted)]/70 border border-[var(--border-hairline)] overflow-x-auto"
        >
          {ROLE_ORDER.map((r) => {
            const active = r === state.activeRole;
            const info = ROLE_DEFINITIONS[r];
            return (
              <button
                key={r}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => dispatch({ type: 'SET_ROLE', role: r })}
                className={`relative min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="protoRoleActiveTab"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-[var(--bg-surface-solid)] shadow-sm border border-[var(--border-hairline)]"
                  />
                )}
                <span className="relative z-10">{info.titleFa}</span>
              </button>
            );
          })}
        </div>
      </section>

      <AnimatePresence mode="wait">
        <motion.div
          key={state.activeRole}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-6"
        >
          {/* Performance summary row (real counts from state — no fake scores) */}
          {visibleBlocks.has('performance') && (
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">کارهای باز</div>
                <div className="text-xl font-bold tabular-nums text-[var(--text-primary)] mt-1">
                  {toPersianDigits(openCount)}
                </div>
              </div>
              <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">کارهای انجام‌شده</div>
                <div className="text-xl font-bold tabular-nums text-[var(--status-success)] mt-1">
                  {toPersianDigits(doneCount)}
                </div>
              </div>
              <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">ارجاعات دریافتی</div>
                <div className="text-xl font-bold tabular-nums text-[var(--brand-primary)] mt-1">
                  {toPersianDigits(incomingHandoffs.length)}
                </div>
              </div>
              <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">تأییدیه‌های این نقش</div>
                <div className="text-xl font-bold tabular-nums text-[var(--status-warning)] mt-1">
                  {toPersianDigits(myApprovals.length)}
                </div>
              </div>
            </section>
          )}

          {/* Main Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left/Main column */}
            <div className="lg:col-span-8 space-y-6">
              {/* My Work grouped by status */}
              {visibleBlocks.has('my_work') && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-[var(--text-primary)]">کارهای من</h2>
                    <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                      {toPersianDigits(myTasks.length)} مورد
                    </span>
                  </div>

                  <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
                    {myTasks.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                        کاری برای این نقش در شعبه انتخاب‌شده ثبت نشده است.
                      </div>
                    ) : (
                      TASK_GROUPS.map((status) => {
                        const group = myTasks.filter((t) => t.status === status);
                        if (group.length === 0) return null;
                        return (
                          <div key={status} className="p-4 space-y-2.5">
                            <div className="text-xs font-semibold text-[var(--text-secondary)]">
                              {TASK_STATUS_LABELS[status]} · {toPersianDigits(group.length)}
                            </div>
                            <div className="space-y-2">
                              {group.map((task) => (
                                <button
                                  key={task.id}
                                  type="button"
                                  onClick={() =>
                                    dispatch({
                                      type: 'PUSH_CONTEXT',
                                      selection: { kind: 'task', id: task.id },
                                    })
                                  }
                                  className="w-full py-2 px-3 rounded-xl bg-[var(--bg-canvas)]/70 hover:bg-[var(--bg-surface-muted)] transition-colors flex items-center justify-between gap-3 text-start cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                                      {task.title}
                                    </div>
                                    <div className="text-xs text-[var(--text-secondary)]">
                                      {task.id} · {task.dueLabel} · {task.sourceLabel}
                                    </div>
                                  </div>
                                  <span className="text-xs text-[var(--brand-primary)] shrink-0">
                                    باز کردن
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              )}

              {/* My Approvals (hidden automatically for roles without approval blocks) */}
              {visibleBlocks.has('approvals') && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-[var(--text-primary)]">تأییدیه‌های من</h2>
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({ type: 'SET_HUB', hub: 'work_center', workTab: 'approvals' })
                      }
                      className="text-xs text-[var(--brand-primary)] hover:underline cursor-pointer"
                    >
                      رفتن به صندوق تأیید
                    </button>
                  </div>
                  <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
                    {myApprovals.length === 0 ? (
                      <div className="p-5 text-xs text-[var(--text-secondary)]">
                        هیچ تأییدیه در انتظاری برای نقش «{roleDef.titleFa}» باقی نمانده است.
                      </div>
                    ) : (
                      myApprovals.map((apr) => (
                        <button
                          key={apr.id}
                          type="button"
                          onClick={() =>
                            dispatch({
                              type: 'PUSH_CONTEXT',
                              selection: { kind: 'approval', id: apr.id },
                            })
                          }
                          className="w-full p-4 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                              {apr.title}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                              {apr.id} · درخواست‌دهنده: {apr.requestedBy}
                            </div>
                          </div>
                          {apr.amountToman !== undefined && (
                            <span className="text-xs font-bold tabular-nums text-[var(--text-primary)] whitespace-nowrap shrink-0">
                              {formatDemoToman(apr.amountToman)}
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </section>
              )}

              {/* Incoming Handoffs */}
              {visibleBlocks.has('handoffs') && (
                <section className="space-y-3">
                  <h2 className="text-base font-bold text-[var(--text-primary)]">ارجاعات ورودی</h2>
                  <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
                    {incomingHandoffs.length === 0 ? (
                      <div className="p-5 text-xs text-[var(--text-secondary)]">
                        ارجاع فعالی برای این نقش وجود ندارد.
                      </div>
                    ) : (
                      incomingHandoffs.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() =>
                            dispatch({
                              type: 'PUSH_CONTEXT',
                              selection: { kind: 'handoff', id: h.id },
                            })
                          }
                          className="w-full p-4 flex items-start justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="text-sm font-semibold text-[var(--text-primary)]">
                              {h.subject}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">
                              از {h.senderName} ({ROLE_LABELS[h.senderRole]}) · مهلت: {h.deadlineLabel} ·{' '}
                              {HANDOFF_STATUS_LABELS[h.status]}
                            </div>
                          </div>
                          <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0 mt-1" />
                        </button>
                      ))
                    )}
                  </div>
                </section>
              )}

              {/* AI Missions (shown only for owner & procurement) */}
              {visibleBlocks.has('ai_missions') && (
                <section className="space-y-3">
                  <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[var(--brand-primary)]" />
                    <span>مأموریت‌های هوشمند من</span>
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {myMissions.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: 'PUSH_CONTEXT',
                            selection: { kind: 'mission', id: m.id },
                          })
                        }
                        className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 text-start hover:border-[var(--brand-primary)]/45 transition-colors cursor-pointer space-y-2"
                      >
                        <div className="text-xs text-[var(--brand-primary)] font-medium">
                          {m.id} · {MISSION_STATUS_LABELS[m.status]}
                        </div>
                        <div className="text-sm font-bold text-[var(--text-primary)]">{m.title}</div>
                        <div className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                          {m.outputSummary}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Secondary column: Responsibilities, Schedule, Shortcuts */}
            <div className="lg:col-span-4 space-y-5">
              {visibleBlocks.has('responsibilities') && (
                <section className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[var(--text-primary)]">مسئولیت‌های این نقش</h2>
                  <ul className="space-y-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                    {roleDef.responsibilities.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {visibleBlocks.has('schedule') && (
                <section className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-[var(--text-secondary)]" />
                    <span>برنامه امروز</span>
                  </h2>
                  {mySchedule.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">جلسه زمان‌بندی‌شده‌ای نیست.</p>
                  ) : (
                    <div className="space-y-3">
                      {mySchedule.map((s) => (
                        <div key={s.id} className="flex items-start gap-3 text-xs">
                          <span className="tabular-nums font-semibold text-[var(--brand-primary)] shrink-0 flex items-center gap-1 pt-0.5">
                            <Clock className="w-3 h-3" />
                            {s.timeLabel}
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)]">{s.title}</div>
                            <div className="text-[var(--text-secondary)]">{s.withLabel}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {visibleBlocks.has('shortcuts') && (
                <section className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[var(--text-primary)]">میانبرهای شخصی</h2>
                  <div className="space-y-1.5">
                    {roleDef.shortcuts.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'SET_HUB', hub: sc.hub, workTab: sc.tab })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <span>{sc.label}</span>
                        <ArrowLeft className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
