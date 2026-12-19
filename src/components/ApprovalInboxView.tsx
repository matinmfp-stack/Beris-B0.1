import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  GitBranch,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { computeLiquiditySummary, getCheckReminderStage } from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import type { LifecycleStage, PodHandoffItem, RoleId } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { buildOcrDocumentDraft, checkApprovalFatigue } from '../engine/policies.ts';
import type { CheckRecord, InvoiceRecord, OcrReviewItem, SourceTrace } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { GlassCard, GlassSheet, InlineDecisionTwin } from './os/GlassPrimitives.tsx';
import { SourceTraceButton } from './SourceTraceButton.tsx';

export type ApprovalFilterId =
  | 'all'
  | 'high_risk'
  | 'draft_invoice'
  | 'ocr_review'
  | 'pod_handoff'
  | 'check_alert';

interface UnifiedApprovalItem {
  id: string;
  kind: 'draft_invoice' | 'ocr_review' | 'pod_handoff' | 'check_alert';
  title: string;
  subtitle: string;
  amountRial?: number;
  highRisk: boolean;
  riskReason?: string;
  lockedManual?: boolean;
  stageLabel: string;
  trace: SourceTrace;
  invoice?: InvoiceRecord;
  ocr?: OcrReviewItem;
  handoff?: PodHandoffItem;
  podName?: string;
  check?: CheckRecord;
  nextHandoffStage?: LifecycleStage;
  nextHandoffLabel?: string;
}

interface ApprovalInboxViewProps {
  workspace: WorkspaceSnapshot;
  activeRoleId: RoleId;
  recentApprovalTimestampsMs: number[];
  onConfirmDraft: (invoiceId: string) => Promise<void> | void;
  onDiscardDraft: (invoiceId: string) => Promise<void> | void;
  onTransitionHandoff: (itemId: string, nextStage: LifecycleStage) => Promise<void>;
  onOpenOcrReview: () => void;
  onOpenPods: () => void;
  onOpenChecks: () => void;
  onInspectTrace: (trace: SourceTrace) => void;
}

export function ApprovalInboxView({
  workspace,
  activeRoleId,
  recentApprovalTimestampsMs,
  onConfirmDraft,
  onDiscardDraft,
  onTransitionHandoff,
  onOpenOcrReview,
  onOpenPods,
  onOpenChecks,
  onInspectTrace,
}: ApprovalInboxViewProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));
  const today = todayIsoDate();

  const [filter, setFilter] = useState<ApprovalFilterId>('all');
  const [selectedDraft, setSelectedDraft] = useState<InvoiceRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const liquidity = useMemo(
    () =>
      computeLiquiditySummary(
        workspace.journalEntries,
        workspace.invoices,
        workspace.checks,
        today
      ),
    [workspace.journalEntries, workspace.invoices, workspace.checks, today]
  );

  const approvalLimitRial = workspace.activeUserPolicy?.approvalLimitRial ?? Number.MAX_SAFE_INTEGER;

  const items = useMemo<UnifiedApprovalItem[]>(() => {
    const list: UnifiedApprovalItem[] = [];

    // 1. Draft invoices awaiting human confirmation
    for (const inv of workspace.invoices) {
      if (inv.status !== 'draft') continue;
      const isOutflow = inv.type === 'purchase' || inv.type === 'sale_return';
      const overPolicyLimit = inv.grandTotalRial > approvalLimitRial;
      const overLiquid = isOutflow && inv.grandTotalRial > liquidity.totalLiquidRial;
      const highRisk = overPolicyLimit || overLiquid || inv.grandTotalRial >= 10_000_000;
      const riskReason = overPolicyLimit
        ? t('بالاتر از سقف تأیید فردی', 'Above personal approval limit')
        : overLiquid
          ? t('بیشتر از نقدینگی در دسترس', 'Exceeds available liquidity')
          : highRisk
            ? t('مبلغ کلان نیازمند بررسی دقیق', 'High-value document')
            : undefined;

      list.push({
        id: `inv_${inv.id}`,
        kind: 'draft_invoice',
        title: `${inv.partyName} · ${inv.number}`,
        subtitle: `${inv.type === 'sale' ? t('پیش‌نویس فروش', 'Sale draft') : inv.type === 'purchase' ? t('پیش‌نویس خرید', 'Purchase draft') : t('پیش‌نویس مرجوعی', 'Return draft')} · ${jalaliDateLabel(inv.issueDateIso)}`,
        amountRial: inv.grandTotalRial,
        highRisk,
        riskReason,
        stageLabel: t('در انتظار تأیید', 'Pending Approval'),
        invoice: inv,
        trace: {
          label: `${t('پیش‌نویس فاکتور', 'Draft Invoice')} ${inv.number}`,
          formula: t(
            'مبلغ کل فاکتور پیش از ثبت در دفتر کل (قفل‌شده تا تأیید انسانی)',
            'Invoice grand total awaiting human approval before ledger posting'
          ),
          documentIds: [inv.number],
          actorName: inv.createdBy,
          timestampIso: inv.createdAt,
          details: [
            `${t('طرف‌حساب', 'Party')}: ${inv.partyName}`,
            `${t('مبلغ قابل پرداخت', 'Grand total')}: ${formatToman(inv.grandTotalRial)}`,
          ],
        },
      });
    }

    // 2. Pending OCR items (NEVER auto-posted)
    for (const ocr of workspace.reviewQueue) {
      if (ocr.status !== 'pending') continue;
      const draft = buildOcrDocumentDraft(ocr, ocr.verifiedFields ?? []);
      const locked = draft.requiresManualLock;
      list.push({
        id: `ocr_${ocr.id}`,
        kind: 'ocr_review',
        title: ocr.title || ocr.partyName || t('سند اسکن‌شده', 'Scanned document'),
        subtitle: `${ocr.partyName || t('طرف‌حساب نامشخص', 'Unknown party')} · ${jalaliDateLabel(ocr.issueDateIso || today)}`,
        amountRial: draft.totalAmountRial.value,
        highRisk: locked,
        riskReason: locked
          ? t('فیلد کم‌اطمینان قفل‌شده است', 'Low-confidence field locked')
          : undefined,
        lockedManual: locked,
        stageLabel: locked
          ? t('قفل‌شده · بازبینی دستی', 'Locked · Manual Review')
          : t('آماده بازبینی انسانی', 'Ready for Review'),
        ocr,
        trace: {
          label: ocr.title || t('استخراج OCR', 'OCR Extraction'),
          formula: t(
            'خروجی OCR فقط پیش‌نویس می‌سازد و حق ثبت مستقیم ندارد',
            'OCR output creates a draft only and can never post directly'
          ),
          documentIds: [ocr.id],
          timestampIso: ocr.createdAt,
          details: [
            `${t('ضریب اطمینان کل', 'Min confidence')}: ${fmtNum(Math.round((draft.trace.confidence ?? 0) * 100))}%`,
            `${t('وضعیت قفل دستی', 'Manual lock')}: ${locked ? t('فعال', 'Active') : t('باز', 'Cleared')}`,
          ],
        },
      });
    }

    // 3. Work Pod handoffs awaiting action
    for (const pod of workspace.workPods ?? []) {
      for (const item of pod.items) {
        if (
          item.stage !== 'needs_review' &&
          item.stage !== 'handed_off' &&
          item.stage !== 'approved' &&
          item.stage !== 'disputed'
        ) {
          continue;
        }
        let nextStage: LifecycleStage | undefined;
        let nextLabel: string | undefined;
        if (item.stage === 'needs_review') {
          nextStage = 'handed_off';
          nextLabel = t('تحویل به مرحله بعد', 'Hand Off');
        } else if (item.stage === 'handed_off') {
          nextStage = 'approved';
          nextLabel = t('تأیید بررسی', 'Approve Handoff');
        } else if (item.stage === 'approved') {
          nextStage = 'posted';
          nextLabel = t('ثبت و تکمیل', 'Mark Posted');
        } else if (item.stage === 'disputed') {
          nextStage = 'needs_review';
          nextLabel = t('بازگشایی برای بازبینی', 'Reopen Review');
        }

        const isDisputed = item.stage === 'disputed';
        const overLimit = typeof item.amountRial === 'number' && item.amountRial > approvalLimitRial;
        list.push({
          id: `pod_${item.id}`,
          kind: 'pod_handoff',
          title: item.titleFa,
          subtitle: `${pod.nameFa} · ${item.updatedAtJalali}`,
          amountRial: item.amountRial,
          highRisk: isDisputed || overLimit || item.lowConfidenceFields.length > 0,
          riskReason: isDisputed
            ? t('دارای مغایرت یا اعتراض', 'Disputed item')
            : item.lowConfidenceFields.length > 0
              ? t('فیلد نیازمند تطبیق دستی', 'Unverified OCR fields')
              : overLimit
                ? t('بالاتر از سقف تأیید فردی', 'Above personal approval limit')
                : undefined,
          stageLabel:
            item.stage === 'disputed'
              ? t('مغایرت / اعتراض', 'Disputed')
              : item.stage === 'approved'
                ? t('تأییدشده', 'Approved')
                : item.stage === 'handed_off'
                  ? t('تحویل‌شده', 'Handed Off')
                  : t('نیازمند بررسی', 'Needs Review'),
          handoff: item,
          podName: pod.nameFa,
          nextHandoffStage: nextStage,
          nextHandoffLabel: nextLabel,
          trace: {
            label: item.titleFa,
            formula: `${pod.nameFa} · ${item.stage}`,
            documentIds: [item.id, item.trace.sourceId],
            actorName: item.createdByUserId,
            details: [
              `${t('نوع منشأ', 'Source type')}: ${item.trace.sourceType}`,
              `${t('تاریخ ثبت', 'Created')}: ${item.createdAtJalali}`,
            ],
          },
        });
      }
    }

    // 4. Bounced or due-soon checks (hidden only for warehouse/hr)
    if (activeRoleId !== 'warehouse' && activeRoleId !== 'hr') {
      for (const chk of workspace.checks) {
        const isBounced = chk.status === 'bounced';
        const stage =
          chk.status === 'in_flow' || chk.status === 'deposited'
            ? getCheckReminderStage(chk.dueDateIso, today)
            : null;
        if (!isBounced && stage === null) continue;
        const overdue = stage === 'overdue';
        list.push({
          id: `chk_${chk.id}`,
          kind: 'check_alert',
          title: `${t('چک', 'Check')} ${chk.partyName} · ${chk.sayadId || chk.serialNumber}`,
          subtitle: `${t('سررسید', 'Due')} ${jalaliDateLabel(chk.dueDateIso)}`,
          amountRial: chk.amountRial,
          highRisk: isBounced || overdue,
          riskReason: isBounced
            ? t('چک برگشتی — اقدام فوری', 'Bounced check — urgent')
            : overdue
              ? t('سررسید گذشته', 'Overdue check')
              : undefined,
          stageLabel: isBounced
            ? t('برگشتی', 'Bounced')
            : overdue
              ? t('معوق', 'Overdue')
              : t('نزدیک به سررسید', 'Due Soon'),
          check: chk,
          trace: {
            label: `${t('چک صیادی', 'Sayad Check')} ${chk.sayadId || chk.serialNumber}`,
            formula: t('کنترل سررسید و وضعیت نقدشوندگی چک', 'Check due-date and status tracking'),
            documentIds: [chk.id],
            details: [
              `${t('طرف‌حساب', 'Party')}: ${chk.partyName}`,
              `${t('بانک', 'Bank')}: ${chk.bankName}`,
            ],
          },
        });
      }
    }

    // Prioritize high-risk items first
    return list.sort((a, b) => Number(b.highRisk) - Number(a.highRisk));
  }, [
    workspace.invoices,
    workspace.reviewQueue,
    workspace.workPods,
    workspace.checks,
    activeRoleId,
    approvalLimitRial,
    liquidity.totalLiquidRial,
    today,
    t,
    fmtNum,
  ]);

  const counts = useMemo(
    () => ({
      all: items.length,
      high_risk: items.filter((i) => i.highRisk).length,
      draft_invoice: items.filter((i) => i.kind === 'draft_invoice').length,
      ocr_review: items.filter((i) => i.kind === 'ocr_review').length,
      pod_handoff: items.filter((i) => i.kind === 'pod_handoff').length,
      check_alert: items.filter((i) => i.kind === 'check_alert').length,
    }),
    [items]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'high_risk') return items.filter((i) => i.highRisk);
    return items.filter((i) => i.kind === filter);
  }, [items, filter]);

  const selectedDraftIsHighRisk = useMemo(() => {
    if (!selectedDraft) return false;
    const isOutflow = selectedDraft.type === 'purchase' || selectedDraft.type === 'sale_return';
    return (
      selectedDraft.grandTotalRial > approvalLimitRial ||
      (isOutflow && selectedDraft.grandTotalRial > liquidity.totalLiquidRial) ||
      selectedDraft.grandTotalRial >= 10_000_000
    );
  }, [selectedDraft, approvalLimitRial, liquidity.totalLiquidRial]);

  const fatigueCheck = useMemo(
    () =>
      checkApprovalFatigue({
        recentTimestampsMs: recentApprovalTimestampsMs,
        isHighRisk: selectedDraftIsHighRisk,
      }),
    [recentApprovalTimestampsMs, selectedDraftIsHighRisk]
  );

  const handleConfirmSelectedDraft = async () => {
    if (!selectedDraft) return;
    setBusyId(selectedDraft.id);
    setErrorMsg(null);
    try {
      await onConfirmDraft(selectedDraft.id);
      setSelectedDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در تأیید سند', 'Failed to confirm document'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscardSelectedDraft = async (inv: InvoiceRecord) => {
    setBusyId(inv.id);
    setErrorMsg(null);
    try {
      await onDiscardDraft(inv.id);
      if (selectedDraft?.id === inv.id) setSelectedDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در حذف پیش‌نویس', 'Failed to discard draft'));
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (itemId: string, nextStage: LifecycleStage) => {
    setBusyId(itemId);
    setErrorMsg(null);
    try {
      await onTransitionHandoff(itemId, nextStage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در تغییر وضعیت ارجاع', 'Failed to transition handoff'));
    } finally {
      setBusyId(null);
    }
  };

  const filterChips: Array<{ id: ApprovalFilterId; label: string; count: number }> = [
    { id: 'all', label: t('همه', 'All'), count: counts.all },
    { id: 'high_risk', label: t('پرریسک', 'High Risk'), count: counts.high_risk },
    { id: 'draft_invoice', label: t('پیش‌نویس فاکتور', 'Draft Invoices'), count: counts.draft_invoice },
    { id: 'ocr_review', label: t('اسناد OCR', 'OCR Reviews'), count: counts.ocr_review },
    { id: 'pod_handoff', label: t('تحویل‌های تیم', 'Team Handoffs'), count: counts.pod_handoff },
    { id: 'check_alert', label: t('چک‌ها', 'Checks'), count: counts.check_alert },
  ];

  const renderIcon = (kind: UnifiedApprovalItem['kind']) => {
    if (kind === 'draft_invoice') return FileText;
    if (kind === 'ocr_review') return Camera;
    if (kind === 'pod_handoff') return GitBranch;
    return CreditCard;
  };

  return (
    <div className="space-y-5">
      {/* Compact Header Summary */}
      <GlassCard as="section" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-[var(--text-primary)]">
                {t('صف تأییدهای یکپارچه', 'Unified Approval Inbox')}
              </h1>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                {t(
                  'همه پیش‌نویس‌های مالی، اسناد OCR، تحویل‌های بین‌تیمی و چک‌های فوری در یک صف قابل ممیزی — هیچ سندی بدون تأیید انسانی ثبت قطعی نمی‌شود.',
                  'All financial drafts, OCR reviews, team handoffs, and urgent checks in one auditable inbox — nothing posts without human approval.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
            <div className="text-end">
              <div className="text-[var(--text-secondary)]">{t('کل منتظر اقدام', 'Total Pending')}</div>
              <div className="text-base font-bold text-[var(--text-primary)]">{fmtNum(counts.all)}</div>
            </div>
            <div className="h-7 w-px bg-[var(--border-hairline)]" />
            <div className="text-end">
              <div className="text-[var(--text-secondary)]">{t('موارد پرریسک', 'High Risk')}</div>
              <div
                className={`text-base font-bold ${
                  counts.high_risk > 0 ? 'text-[var(--status-danger)]' : 'text-[var(--status-success)]'
                }`}
              >
                {fmtNum(counts.high_risk)}
              </div>
            </div>
          </div>
        </div>

        {/* Filter Chips */}
        <div
          className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-hairline)]"
          role="tablist"
          aria-label={t('فیلتر صف تأییدها', 'Filter approval inbox')}
        >
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(chip.id)}
                className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  active
                    ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white font-semibold'
                    : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{chip.label}</span>
                <span className={active ? 'text-white/90' : 'text-[var(--text-secondary)]'}>
                  ({fmtNum(chip.count)})
                </span>
              </button>
            );
          })}
        </div>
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

      {/* Unified Queue List */}
      {visibleItems.length === 0 ? (
        <GlassCard as="section" className="text-center py-12 space-y-2">
          <CheckCircle2 className="w-9 h-9 mx-auto text-[var(--status-success)]" />
          <div className="text-sm font-bold text-[var(--text-primary)]">
            {t('صف تأییدها پاک و به‌روز است', 'Your approval inbox is all clear')}
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {t(
              'در این فیلتر موردی برای تأیید یا بررسی انسانی باقی نمانده است.',
              'There are no items awaiting human review or approval in this view.'
            )}
          </p>
        </GlassCard>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const Icon = renderIcon(item.kind);
            const isBusy = busyId === item.invoice?.id || busyId === item.handoff?.id;
            return (
              <GlassCard key={item.id} as="article" className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                        item.highRisk
                          ? 'bg-[var(--status-danger)]/12 text-[var(--status-danger)]'
                          : 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-bold text-[var(--text-primary)]">{item.title}</h2>
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          · {item.stageLabel}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{item.subtitle}</p>
                      {item.riskReason && (
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--status-warning)]">
                          {item.lockedManual ? (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{item.riskReason}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {typeof item.amountRial === 'number' && (
                    <div className="text-end shrink-0 tabular-nums">
                      <div className="text-[11px] text-[var(--text-secondary)]">{t('مبلغ', 'Amount')}</div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {formatToman(item.amountRial)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--border-hairline)]">
                  <SourceTraceButton trace={item.trace} onInspect={onInspectTrace} />

                  <div className="flex flex-wrap items-center gap-2">
                    {item.kind === 'draft_invoice' && item.invoice && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDiscardSelectedDraft(item.invoice!)}
                          className="min-h-[44px] px-3.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--status-danger)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('حذف', 'Discard')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setSelectedDraft(item.invoice!)}
                          className="min-h-[44px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t('تأیید و ثبت', 'Approve & Post')}</span>
                        </button>
                      </>
                    )}

                    {item.kind === 'ocr_review' && (
                      <button
                        type="button"
                        onClick={onOpenOcrReview}
                        className="min-h-[44px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>
                          {item.lockedManual
                            ? t('بازبینی و بازگشایی قفل دستی', 'Review & Unlock Manually')
                            : t('باز کردن بررسی OCR', 'Open OCR Review')}
                        </span>
                      </button>
                    )}

                    {item.kind === 'pod_handoff' && item.handoff && (
                      <>
                        <button
                          type="button"
                          onClick={onOpenPods}
                          className="min-h-[44px] px-3.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {t('مشاهده غرفه', 'Open Pod')}
                        </button>
                        {item.nextHandoffStage && item.nextHandoffLabel && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleTransition(item.handoff!.id, item.nextHandoffStage!)}
                            className="min-h-[44px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{item.nextHandoffLabel}</span>
                          </button>
                        )}
                      </>
                    )}

                    {item.kind === 'check_alert' && (
                      <button
                        type="button"
                        onClick={onOpenChecks}
                        className="min-h-[44px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <CreditCard className="w-4 h-4" />
                        <span>{t('مدیریت چک', 'Manage Check')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Confirmation GlassSheet with Inline Decision Twin, Dual-Voice & Approval Fatigue Detector */}
      <GlassSheet
        open={Boolean(selectedDraft)}
        title={
          selectedDraft
            ? `${t('بررسی نهایی پیش‌نویس', 'Final Review')} ${selectedDraft.number}`
            : ''
        }
        subtitle={
          selectedDraft
            ? `${selectedDraft.partyName} · ${jalaliDateLabel(selectedDraft.issueDateIso)}`
            : undefined
        }
        onClose={() => setSelectedDraft(null)}
        footer={
          selectedDraft ? (
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedDraft(null)}
                className="min-h-[44px] px-4 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
              >
                {t('انصراف', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={busyId === selectedDraft.id}
                onClick={handleConfirmSelectedDraft}
                className="min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{t('تأیید و ثبت قطعی', 'Confirm & Post')}</span>
              </button>
            </div>
          ) : undefined
        }
      >
        {selectedDraft && (() => {
          const isOutflow = selectedDraft.type === 'purchase' || selectedDraft.type === 'sale_return';
          const delta = isOutflow ? -selectedDraft.grandTotalRial : selectedDraft.grandTotalRial;
          const projected = liquidity.totalLiquidRial + delta;
          const overLimit = selectedDraft.grandTotalRial > approvalLimitRial;
          return (
            <div className="space-y-4">
              {fatigueCheck.triggered && fatigueCheck.reasonFa && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[var(--status-warning)]/50 bg-[var(--status-warning)]/12 p-3.5 text-xs leading-relaxed text-[var(--status-warning)] font-medium flex items-start gap-2.5"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{fatigueCheck.reasonFa}</span>
                </div>
              )}

              <InlineDecisionTwin
                summary={{
                  liquidDeltaRial: delta,
                  projectedLiquidAfterRial: projected,
                  directionLabelFa: isOutflow
                    ? t('خروج وجه / افزایش بدهی', 'Cash Outflow / Payable')
                    : t('ورود وجه / افزایش طلب', 'Cash Inflow / Receivable'),
                  inventoryDeltaLabelFa: `${fmtNum(selectedDraft.lines.reduce((s, l) => s + l.qty, 0))} ${t('واحد کالا', 'units')}`,
                  warningFa: overLimit
                    ? t(
                        'مبلغ این سند از سقف تأیید فردی شما بالاتر است و در لاگ ممیزی ثبت می‌شود.',
                        'This document exceeds your personal approval limit and will be logged in audit.'
                      )
                    : projected < 0
                      ? t(
                          'نقدینگی پس از این ثبت منفی می‌شود؛ لطفاً زمان پرداخت یا تسویه را بررسی کنید.',
                          'Projected liquidity turns negative; review payment timing.'
                        )
                      : undefined,
                }}
              />

              {/* Dual-Voice Analysis */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-1">
                  <div className="font-bold text-[var(--status-success)]">{t('فرصت', 'Opportunity')}</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    {isOutflow
                      ? t(
                          'تأمین به‌موقع موجودی و ثبت دقیق بهای تمام‌شده کالا در دفتر کل.',
                          'Timely stock replenishment and accurate cost posting in the ledger.'
                        )
                      : t(
                          `افزایش ${formatToman(selectedDraft.grandTotalRial)} در جریان درآمد و شفاف‌سازی مطالبات.`,
                          `Adds ${formatToman(selectedDraft.grandTotalRial)} to revenue and receivable clarity.`
                        )}
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-1">
                  <div className="font-bold text-[var(--status-danger)]">{t('ریسک', 'Risk')}</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    {overLimit
                      ? t(
                          'فراتر از سقف تأیید فردی؛ نیازمند ثبت دلیل و پایش مدیر.',
                          'Exceeds individual approval threshold; requires managerial oversight.'
                        )
                      : isOutflow && projected < 0
                        ? t(
                            'فشار فوری بر نقدینگی در دسترس پس از ثبت قطعی.',
                            'Immediate pressure on available liquidity after posting.'
                          )
                        : t(
                            'ثبت قطعی سند دفتر کل را تغییر می‌دهد و اصلاح آن فقط از مسیر سند برگشتی ممکن است.',
                            'Posting updates the ledger permanently; corrections require a reversal entry.'
                          )}
                  </p>
                </div>
              </div>

              <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                {t(
                  'پس از کلیک روی «تأیید و ثبت قطعی»، سند از مرحله draft به posted منتقل و ردپای ممیزی ثبت می‌شود.',
                  'Clicking Confirm & Post transitions this record from draft to posted and records an immutable audit trail.'
                )}
              </div>
            </div>
          );
        })()}
      </GlassSheet>
    </div>
  );
}
