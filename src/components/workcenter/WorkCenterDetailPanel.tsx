import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import type {
  ApprovalDomainKind,
  WorkCenterInboxItem,
  WorkTaskStatus,
} from '../../types/workCenter.ts';
import { ContextualPanel } from '../os/ContextualPanel.tsx';

export interface WorkCenterDetailPanelProps {
  item: WorkCenterInboxItem | null;
  users: Array<{ id: string; name: string }>;
  busy: boolean;
  errorMsg: string | null;
  onClose: () => void;
  onTransitionTask: (taskId: string, nextStatus: WorkTaskStatus, reason?: string) => Promise<void>;
  onDecideApproval: (payload: {
    domainKind: ApprovalDomainKind;
    entityId: string;
    decision: 'approve' | 'reject' | 'request_changes';
    reason?: string;
  }) => Promise<void>;
  onHandoffAction: (
    itemId: string,
    op: 'accept' | 'reject' | 'reassign' | 'return' | 'start' | 'complete',
    payload: { reason?: string; targetUserId?: string }
  ) => Promise<void>;
  onRetryMission: (missionId: string) => Promise<void>;
  onDecideMission: (missionId: string, decision: 'approve' | 'reject', reason?: string) => Promise<void>;
  onMarkNotificationRead: (id: string) => Promise<void>;
  onOpenRelatedModule?: (item: WorkCenterInboxItem) => void;
}

const TASK_ACTION_LABEL: Record<WorkTaskStatus, string> = {
  open: 'بازگشایی',
  accepted: 'پذیرش وظیفه',
  in_progress: 'شروع انجام',
  blocked: 'ثبت مانع',
  waiting: 'انتقال به انتظار',
  completed: 'تکمیل وظیفه',
  cancelled: 'لغو وظیفه',
};

export function WorkCenterDetailPanel({
  item,
  users,
  busy,
  errorMsg,
  onClose,
  onTransitionTask,
  onDecideApproval,
  onHandoffAction,
  onRetryMission,
  onDecideMission,
  onMarkNotificationRead,
  onOpenRelatedModule,
}: WorkCenterDetailPanelProps) {
  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const fmt = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [reason, setReason] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const resetInputs = () => {
    setReason('');
    setTargetUserId('');
    setLocalError(null);
  };

  const handleClose = () => {
    resetInputs();
    onClose();
  };

  const requireReason = (minLen = 2) => {
    const clean = reason.trim();
    if (clean.length < minLen) {
      setLocalError(t('ثبت دلیل برای این اقدام الزامی است.', 'A reason is required for this action.'));
      return null;
    }
    setLocalError(null);
    return clean;
  };

  const subtitle = item
    ? `${item.sourceModule} · ${item.orgScope} · ${item.statusLabelFa}`
    : undefined;

  const activeError = localError || errorMsg;

  return (
    <ContextualPanel
      open={Boolean(item)}
      title={item?.title ?? ''}
      subtitle={subtitle}
      onClose={handleClose}
      widthClass="max-w-[520px]"
    >
      {item && (
        <div className="space-y-5 text-xs">
          {activeError && (
            <div
              role="alert"
              className="rounded-xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] px-3.5 py-2.5 flex items-start gap-2 font-medium"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{activeError}</span>
            </div>
          )}

          {/* Transparent priority & SLA explanation */}
          <section className="space-y-2 pb-4 border-b border-[var(--border-hairline)]">
            <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
              {t('دلیل اولویت و وضعیت SLA', 'Priority Rationale & SLA')}
            </div>
            <p className="text-[var(--text-primary)] leading-relaxed">{item.priorityReasonFa}</p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-secondary)] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {item.sla.labelFa}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t('فرستنده', 'From')}: {item.senderName}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t('مسئول فعلی', 'Owner')}: {item.currentOwnerName}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
              {t('ثبت', 'Created')}: {jalaliDateLabel(item.createdAtIso.slice(0, 10))}
              {item.dueDateIso ? ` · ${t('موعد', 'Due')}: ${jalaliDateLabel(item.dueDateIso.slice(0, 10))}` : ''}
            </div>
          </section>

          {/* TASK DETAILS */}
          {item.kind === 'task' && item.task && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('شرح وظیفه', 'Task Description')}
                </div>
                <p className="text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                  {item.task.description || t('بدون توضیح تکمیلی', 'No extra description')}
                </p>
                {item.task.relatedDocLabel && (
                  <div className="text-[var(--text-secondary)] pt-1">
                    {t('سند مرتبط', 'Related record')}: {item.task.relatedDocLabel}
                  </div>
                )}
                {item.task.estimatedHours !== undefined && (
                  <div className="text-[var(--text-secondary)] tabular-nums">
                    {t('تخمین زمان', 'Estimated effort')}: {fmt(item.task.estimatedHours)} {t('ساعت', 'hrs')}
                  </div>
                )}
              </section>

              <section className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('اقدام‌های مجاز', 'Allowed Actions')}
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {t('یادداشت / دلیل (برای لغو یا ثبت مانع الزامی است)', 'Note / Reason (required for cancel or block)')}
                  </span>
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('توضیح کوتاه یا دلیل تغییر وضعیت…', 'Short note or reason…')}
                    className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  {(item.allowedActions as WorkTaskStatus[]).map((nextStatus) => {
                    const isDanger = nextStatus === 'cancelled' || nextStatus === 'blocked';
                    const isPrimary = nextStatus === 'completed' || nextStatus === 'accepted' || nextStatus === 'in_progress';
                    return (
                      <button
                        key={nextStatus}
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          let note: string | undefined;
                          if (isDanger) {
                            const valid = requireReason();
                            if (!valid) return;
                            note = valid;
                          } else if (reason.trim()) {
                            note = reason.trim();
                          }
                          await onTransitionTask(item.task!.id, nextStatus, note);
                          resetInputs();
                        }}
                        className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ${
                          isPrimary
                            ? 'bg-[var(--brand-primary)] text-white hover:opacity-90'
                            : isDanger
                              ? 'border border-[var(--status-danger)]/40 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10'
                              : 'border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]'
                        }`}
                      >
                        {TASK_ACTION_LABEL[nextStatus] ?? nextStatus}
                      </button>
                    );
                  })}
                </div>
              </section>

              {item.task.history.length > 0 && (
                <section className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t('تاریخچه وظیفه', 'Task History')}
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {item.task.history.map((h, i) => (
                      <div key={`${h.atIso}_${i}`} className="py-2 space-y-0.5">
                        <div className="text-[var(--text-primary)] font-medium">
                          {h.action} · {h.actorName}
                        </div>
                        {h.reason && <div className="text-[var(--text-secondary)]">{h.reason}</div>}
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {jalaliDateLabel(h.atIso.slice(0, 10))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* APPROVAL DETAILS */}
          {item.kind === 'approval' && item.approval && (
            <div className="space-y-4">
              <section className="space-y-2">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('خلاصه درخواست و اثر عملیاتی', 'Request & Impact Summary')}
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{t('درخواست‌کننده', 'Requester')}</div>
                    <div className="font-semibold text-[var(--text-primary)] mt-0.5">{item.approval.requesterName}</div>
                  </div>
                  {typeof item.approval.amountRial === 'number' && (
                    <div>
                      <div className="text-[11px] text-[var(--text-secondary)]">{t('مبلغ / اثر مالی', 'Amount / Impact')}</div>
                      <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                        {formatToman(item.approval.amountRial)}
                      </div>
                    </div>
                  )}
                </div>
                <p className="text-[var(--text-primary)] leading-relaxed">{item.approval.impactSummaryFa}</p>
                <div className="text-[var(--text-secondary)] leading-relaxed">
                  {t('علت ارجاع به شما', 'Why assigned')}: {item.approval.whyAssignedFa}
                </div>
              </section>

              <section className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('انطباق با سیاست و پیامد تصمیم', 'Policy Check & Outcomes')}
                </div>
                <div
                  className={`flex items-start gap-2 font-medium ${
                    item.approval.policyCompatible ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'
                  }`}
                >
                  {item.approval.policyCompatible ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{item.approval.policyNoteFa}</span>
                </div>
                <div className="text-[var(--text-secondary)] leading-relaxed">
                  <strong className="text-[var(--text-primary)]">{t('در صورت تأیید:', 'On approve:')}</strong>{' '}
                  {item.approval.onApproveEffectFa}
                </div>
                <div className="text-[var(--text-secondary)] leading-relaxed">
                  <strong className="text-[var(--text-primary)]">{t('در صورت رد:', 'On reject:')}</strong>{' '}
                  {item.approval.onRejectEffectFa}
                </div>
              </section>

              <section className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {t('دلیل رد یا درخواست اصلاح (الزامی برای رد/اصلاح)', 'Reason for reject or changes (required)')}
                  </span>
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('دلیل تصمیم خود را شفاف بنویسید…', 'Enter clear rationale…')}
                    className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || !item.approval.canApprove}
                    onClick={async () => {
                      await onDecideApproval({
                        domainKind: item.approval!.domainKind,
                        entityId: item.approval!.entityId,
                        decision: 'approve',
                        reason: reason.trim() || undefined,
                      });
                      resetInputs();
                    }}
                    className="min-h-[40px] px-4 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('تأیید نهایی', 'Approve')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const valid = requireReason();
                      if (!valid) return;
                      await onDecideApproval({
                        domainKind: item.approval!.domainKind,
                        entityId: item.approval!.entityId,
                        decision: 'request_changes',
                        reason: valid,
                      });
                      resetInputs();
                    }}
                    className="min-h-[40px] px-3.5 rounded-lg border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t('درخواست اصلاح', 'Request Changes')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const valid = requireReason();
                      if (!valid) return;
                      await onDecideApproval({
                        domainKind: item.approval!.domainKind,
                        entityId: item.approval!.entityId,
                        decision: 'reject',
                        reason: valid,
                      });
                      resetInputs();
                    }}
                    className="min-h-[40px] px-3.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>{t('رد با دلیل', 'Reject')}</span>
                  </button>
                </div>

                {!item.approval.canApprove && item.approval.blockedReasonFa && (
                  <div className="flex items-start gap-2 text-[11px] text-[var(--status-warning)] pt-1">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{item.approval.blockedReasonFa}</span>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* HANDOFF DETAILS */}
          {item.kind === 'handoff' && item.handoff && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('اطلاعات تحویل کار', 'Handoff Context')}
                </div>
                <div className="text-[var(--text-primary)] font-medium">
                  {item.handoff.creatorName} ← {item.handoff.assigneeName ?? t('اعضای غرفه', 'Pod members')}
                </div>
                <div className="text-[var(--text-secondary)]">
                  {t('غرفه همکاری', 'Work Pod')}: {item.handoff.podName}
                  {typeof item.handoff.amountRial === 'number' ? ` · ${formatToman(item.handoff.amountRial)}` : ''}
                </div>
                {item.handoff.contextNote && (
                  <p className="text-[var(--text-primary)] leading-relaxed pt-1">{item.handoff.contextNote}</p>
                )}
                {item.handoff.reasonText && (
                  <div className="text-[var(--status-warning)] pt-1">
                    {t('آخرین دلیل/یادداشت', 'Latest reason')}: {item.handoff.reasonText}
                  </div>
                )}
              </section>

              {item.allowedActions.length > 0 && (
                <section className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('دلیل رد، برگشت یا واگذاری مجدد…', 'Reason for reject, return, or reassign…')}
                    className="w-full rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t('انتخاب همکار برای واگذاری', 'Select colleague to reassign')}
                      value={targetUserId}
                      onChange={(e) => setTargetUserId(e.target.value)}
                      className="flex-1 min-h-[38px] rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-primary)]"
                    >
                      <option value="">{t('واگذاری مجدد به…', 'Reassign to…')}</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy || !targetUserId}
                      onClick={async () => {
                        const valid = requireReason();
                        if (!valid) return;
                        await onHandoffAction(item.handoff!.id, 'reassign', {
                          targetUserId,
                          reason: valid,
                        });
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{t('واگذاری', 'Reassign')}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await onHandoffAction(item.handoff!.id, 'accept', { reason: reason.trim() || undefined });
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>{t('پذیرش تحویل', 'Accept')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await onHandoffAction(item.handoff!.id, 'complete', { reason: reason.trim() || undefined });
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3.5 rounded-lg border border-[var(--status-success)]/50 text-[var(--status-success)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('تکمیل', 'Complete')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const valid = requireReason();
                        if (!valid) return;
                        await onHandoffAction(item.handoff!.id, 'return', { reason: valid });
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3.5 rounded-lg border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {t('برگشت برای اصلاح', 'Return')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const valid = requireReason();
                        if (!valid) return;
                        await onHandoffAction(item.handoff!.id, 'reject', { reason: valid });
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {t('رد / اختلاف', 'Reject')}
                    </button>
                  </div>
                </section>
              )}

              {item.handoff.history.length > 0 && (
                <section className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t('تاریخچه انتقال', 'Handoff Trail')}
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {item.handoff.history.map((h, i) => (
                      <div key={`${h.atIso}_${i}`} className="py-2 space-y-0.5">
                        <div className="text-[var(--text-primary)] font-medium">
                          {h.action} · {h.actorName}
                        </div>
                        {h.reason && <div className="text-[var(--text-secondary)]">{h.reason}</div>}
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {jalaliDateLabel(h.atIso.slice(0, 10))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* AI MISSION DETAILS */}
          {item.kind === 'ai_mission' && item.mission && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('هدف مأموریت و موتور اجرا', 'Mission Goal & Runtime')}
                </div>
                <p className="text-[var(--text-primary)] leading-relaxed">{item.mission.goal}</p>
                <div className="text-[var(--text-secondary)] tabular-nums">
                  {item.mission.agentName} · {item.mission.aiUsage.provider} · {t('تعداد تلاش مجدد', 'Retries')}:{' '}
                  {fmt(item.mission.retryCount)}
                </div>
              </section>

              {item.mission.errorDetails && (
                <section className="rounded-xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 p-3 text-[var(--status-danger)]">
                  <div className="font-semibold">{t('جزئیات خطا', 'Error Details')}</div>
                  <p className="mt-1 leading-relaxed">{item.mission.errorDetails}</p>
                </section>
              )}

              <section className="space-y-1.5 pt-3 border-t border-[var(--border-hairline)]">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t('مراحل اجراشده', 'Executed Steps')}
                </div>
                <div className="divide-y divide-[var(--border-hairline)]">
                  {item.mission.executedSteps.map((st, idx) => (
                    <div key={idx} className="py-2 space-y-0.5">
                      <div className="font-medium text-[var(--text-primary)]">
                        {st.label} · {st.status === 'done' ? t('موفق', 'Done') : st.status === 'failed' ? t('خطا', 'Failed') : t('در انتظار', 'Pending')}
                      </div>
                      {st.note && <div className="text-[var(--text-secondary)]">{st.note}</div>}
                    </div>
                  ))}
                </div>
              </section>

              <div className="flex flex-wrap gap-2 pt-3 border-t border-[var(--border-hairline)]">
                {item.mission.sourceAutomationId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRetryMission(item.mission!.id)}
                    className="min-h-[38px] px-4 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('اجرای مجدد', 'Retry Mission')}</span>
                  </button>
                )}
                {item.mission.status === 'waiting_approval' && item.allowedActions.includes('approve') && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDecideMission(item.mission!.id, 'approve')}
                      className="min-h-[38px] px-3.5 rounded-lg border border-[var(--status-success)]/50 text-[var(--status-success)] text-xs font-medium cursor-pointer"
                    >
                      {t('تأیید مأموریت', 'Approve')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const valid = requireReason();
                        if (!valid) return;
                        await onDecideMission(item.mission!.id, 'reject', valid);
                        resetInputs();
                      }}
                      className="min-h-[38px] px-3.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] text-xs font-medium cursor-pointer"
                    >
                      {t('رد مأموریت', 'Reject')}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* NOTIFICATION DETAILS */}
          {item.kind === 'notification' && item.notification && (
            <div className="space-y-3">
              <p className="text-[var(--text-primary)] leading-relaxed">{item.notification.body}</p>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {t(
                  'این مورد فقط اطلاع‌رسانی است و به‌صورت خودکار وظیفه یا تأیید محسوب نمی‌شود.',
                  'This is informational only and is never automatically treated as a task or approval.'
                )}
              </div>
              {!item.notification.isRead && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onMarkNotificationRead(item.notification!.id)}
                  className="min-h-[38px] px-4 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {t('علامت‌گذاری به‌عنوان خوانده‌شده', 'Mark as Read')}
                </button>
              )}
            </div>
          )}

          {/* ACTIVITY DETAILS */}
          {item.kind === 'activity' && item.activity && (
            <div className="space-y-2">
              <p className="text-[var(--text-primary)] leading-relaxed">{item.activity.description}</p>
              <div className="text-[var(--text-secondary)] tabular-nums">
                {item.activity.actorName} ({item.activity.actorRole}) · {item.activity.sourceRef}
              </div>
            </div>
          )}

          {/* Optional link back to canonical domain module */}
          {onOpenRelatedModule && (item.kind === 'approval' || item.kind === 'handoff') && (
            <div className="pt-3 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => onOpenRelatedModule(item)}
                className="min-h-[36px] text-xs font-medium text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('باز کردن رکورد در ماژول اصلی', 'Open in Source Module')}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </ContextualPanel>
  );
}
