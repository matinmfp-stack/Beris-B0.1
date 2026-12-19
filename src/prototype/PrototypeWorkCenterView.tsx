import { useState, type FormEvent } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import {
  APPROVAL_CATEGORY_LABELS,
  APPROVAL_STATUS_LABELS,
  formatDemoToman,
  HANDOFF_STATUS_LABELS,
  MISSION_STATUS_LABELS,
  PRIORITY_LABELS,
  ROLE_LABELS,
  TASK_STATUS_LABELS,
} from './format.ts';
import type { PrototypeAction } from './state.ts';
import type {
  AiMissionStatus,
  ApprovalStatus,
  HandoffStatus,
  PrototypeState,
  TaskStatus,
  WorkCenterTab,
} from './types.ts';

export function PrototypeWorkCenterView({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const [taskFilter, setTaskFilter] = useState<'all' | TaskStatus>('all');
  const [approvalFilter, setApprovalFilter] = useState<'all' | ApprovalStatus>('all');
  const [missionFilter, setMissionFilter] = useState<'all' | AiMissionStatus>('all');
  const [handoffFilter, setHandoffFilter] = useState<'all' | HandoffStatus>('all');
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const branchMatch = (branchId: string) =>
    state.activeBranchId === 'all' || branchId === 'all' || branchId === state.activeBranchId;

  const tasks = state.tasks.filter(
    (t) => branchMatch(t.branchId) && (taskFilter === 'all' || t.status === taskFilter)
  );
  const approvals = state.approvals.filter(
    (a) => branchMatch(a.branchId) && (approvalFilter === 'all' || a.status === approvalFilter)
  );
  const missions = state.missions.filter(
    (m) => branchMatch(m.branchId) && (missionFilter === 'all' || m.status === missionFilter)
  );
  const handoffs = state.handoffs.filter(
    (h) => branchMatch(h.branchId) && (handoffFilter === 'all' || h.status === handoffFilter)
  );

  const tabs: Array<{ id: WorkCenterTab; label: string; count: number }> = [
    { id: 'tasks', label: 'وظایف من', count: state.tasks.filter((t) => t.status !== 'done' && branchMatch(t.branchId)).length },
    { id: 'approvals', label: 'تأییدیه‌ها', count: state.approvals.filter((a) => a.status === 'pending' && branchMatch(a.branchId)).length },
    { id: 'missions', label: 'مأموریت‌های هوشمند', count: state.missions.filter((m) => branchMatch(m.branchId)).length },
    { id: 'handoffs', label: 'ارجاعات تیمی', count: state.handoffs.filter((h) => h.status === 'awaiting_acceptance' && branchMatch(h.branchId)).length },
  ];

  function handleQuickTask(e: FormEvent) {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    dispatch({ type: 'CREATE_TASK', title: newTaskTitle, priority: 'medium' });
    setNewTaskTitle('');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-[var(--text-secondary)]">مرکز کار · قلب عملیات روزانه</div>
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">
            مدیریت یکپارچه وظایف، تأییدیه‌ها و ارجاعات
          </h1>
        </div>
        <button
          type="button"
          onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE', kind: 'task' })}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>وظیفه جدید</span>
        </button>
      </div>

      {/* Section tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface-muted)]/70 border border-[var(--border-hairline)] overflow-x-auto">
        {tabs.map((tab) => {
          const active = state.activeWorkTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => dispatch({ type: 'SET_WORK_TAB', tab: tab.id })}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm border border-[var(--border-hairline)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label} ({toPersianDigits(tab.count)})
            </button>
          );
        })}
      </div>

      {/* A. MY TASKS */}
      {state.activeWorkTab === 'tasks' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(['all', 'urgent', 'today', 'pending', 'overdue', 'done'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTaskFilter(st)}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    taskFilter === st
                      ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                  }`}
                >
                  {st === 'all' ? 'همه' : TASK_STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            <form onSubmit={handleQuickTask} className="flex items-center gap-2">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="افزودن سریع وظیفه..."
                aria-label="افزودن سریع وظیفه"
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] w-52 focus:outline-none focus:border-[var(--brand-primary)]"
              />
              <button
                type="submit"
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
              >
                ثبت
              </button>
            </form>
          </div>

          <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
            {tasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
                وظیفه‌ای با این فیلتر پیدا نشد.
              </div>
            ) : (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-surface-muted)]/35 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'task', id: task.id } })
                    }
                    className="text-start min-w-0 flex-1 space-y-1 cursor-pointer"
                  >
                    <div className="text-xs text-[var(--text-secondary)]">
                      {task.id} · {TASK_STATUS_LABELS[task.status]} · {PRIORITY_LABELS[task.priority]} · {task.ownerName}
                    </div>
                    <div className={`text-sm font-semibold ${task.status === 'done' ? 'line-through text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'}`}>
                      {task.title}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">{task.sourceLabel} · سررسید: {task.dueLabel}</div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={`تغییر وضعیت ${task.id}`}
                      value={task.status}
                      onChange={(e) =>
                        dispatch({
                          type: 'SET_TASK_STATUS',
                          taskId: task.id,
                          status: e.target.value as TaskStatus,
                        })
                      }
                      className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="urgent">فوری</option>
                      <option value="today">امروز</option>
                      <option value="pending">در انتظار</option>
                      <option value="overdue">سررسید گذشته</option>
                      <option value="done">انجام‌شده</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'task', id: task.id } })
                      }
                      className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] cursor-pointer whitespace-nowrap"
                    >
                      جزئیات / ارجاع
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* B. APPROVALS */}
      {state.activeWorkTab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setApprovalFilter(st)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  approvalFilter === st
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                }`}
              >
                {st === 'all' ? 'همه' : APPROVAL_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
            {approvals.map((apr) => {
              const statusColor =
                apr.status === 'approved'
                  ? 'text-[var(--status-success)]'
                  : apr.status === 'rejected'
                    ? 'text-[var(--status-danger)]'
                    : 'text-[var(--status-warning)]';
              return (
                <button
                  key={apr.id}
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'approval', id: apr.id } })
                  }
                  className="w-full p-4 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs text-[var(--text-secondary)]">
                      {apr.id} · {APPROVAL_CATEGORY_LABELS[apr.category]} ·{' '}
                      <span className={`font-semibold ${statusColor}`}>
                        {APPROVAL_STATUS_LABELS[apr.status]}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-[var(--text-primary)]">{apr.title}</div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      درخواست‌دهنده: {apr.requestedBy} · {apr.createdAt}
                    </div>
                    {apr.decisionNote && (
                      <div className="text-xs text-[var(--text-primary)] pt-0.5">
                        یادداشت تصمیم: {apr.decisionNote}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {apr.amountToman !== undefined && (
                      <span className="text-xs font-bold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                        {formatDemoToman(apr.amountToman)}
                      </span>
                    )}
                    <span className="text-xs text-[var(--brand-primary)] whitespace-nowrap">
                      {apr.status === 'pending' ? 'تصمیم‌گیری' : 'مشاهده'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* C. AI MISSIONS */}
      {state.activeWorkTab === 'missions' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['all', 'running', 'needs_approval', 'completed', 'paused', 'error'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setMissionFilter(st)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  missionFilter === st
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                }`}
              >
                {st === 'all' ? 'همه' : MISSION_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {missions.length === 0 ? (
              <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-8 text-center text-xs text-[var(--text-secondary)] lg:col-span-2">
                مأموریتی با این وضعیت وجود ندارد.
              </div>
            ) : (
              missions.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'mission', id: m.id } })
                  }
                  className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 text-start hover:border-[var(--brand-primary)]/45 transition-colors cursor-pointer space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--brand-primary)]">
                      {m.id} · {MISSION_STATUS_LABELS[m.status]}
                    </span>
                    <span className="text-[var(--text-secondary)]">{m.startedAt}</span>
                  </div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">{m.title}</h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {m.outputSummary}
                  </p>
                  <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span>{toPersianDigits(m.steps.length)} مرحله اجرا</span>
                    <span className="text-[var(--brand-primary)] flex items-center gap-1">
                      مشاهده گام‌ها <ArrowLeft className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* D. TEAM HANDOFFS */}
      {state.activeWorkTab === 'handoffs' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['all', 'awaiting_acceptance', 'accepted', 'returned', 'completed'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setHandoffFilter(st)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  handoffFilter === st
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                }`}
              >
                {st === 'all' ? 'همه' : HANDOFF_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
            {handoffs.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() =>
                  dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'handoff', id: h.id } })
                }
                className="w-full p-4 text-start hover:bg-[var(--bg-surface-muted)]/45 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-[var(--text-secondary)]">
                    {h.id} · {HANDOFF_STATUS_LABELS[h.status]} · {PRIORITY_LABELS[h.priority]} · مهلت: {h.deadlineLabel}
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">{h.subject}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    فرستنده: {h.senderName} ({ROLE_LABELS[h.senderRole]}) ← گیرنده: {h.receiverName} ({ROLE_LABELS[h.receiverRole]}) · مالک فعلی: {h.ownerName}
                  </div>
                </div>
                <span className="text-xs text-[var(--brand-primary)] shrink-0 whitespace-nowrap">
                  سابقه و اقدام
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
