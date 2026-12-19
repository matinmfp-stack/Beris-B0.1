import { useMemo, useState } from 'react';
import {
  Camera,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { computeLiquiditySummary, computePartyBalances, getCheckReminderStage } from '../engine/accounting.ts';
import { findExpiringBatches } from '../engine/inventory.ts';
import { todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import type { RoleId } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { ROLE_WORKSPACES } from '../engine/policies.ts';
import { useI18n } from '../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { GlassSheet } from './os/GlassPrimitives.tsx';
import type { OsPillarId } from './OsShellLayout.tsx';

interface ContextualAiPanelProps {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceSnapshot;
  activePillar: OsPillarId;
  activeSubTarget?: string;
  activeRoleId: RoleId;
  commandBusy: boolean;
  onSubmitCommand: (prompt: string) => void;
  onTriggerScan: () => void;
  onNavigateHub: (pillar: OsPillarId, subTarget?: string) => void;
}

interface ContextSuggestion {
  id: string;
  label: string;
  prompt?: string;
  action?: () => void;
}

export function ContextualAiPanel({
  open,
  onClose,
  workspace,
  activePillar,
  activeSubTarget,
  activeRoleId,
  commandBusy,
  onSubmitCommand,
  onTriggerScan,
  onNavigateHub,
}: ContextualAiPanelProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));
  const [prompt, setPrompt] = useState('');
  const today = todayIsoDate();

  const contextMeta = useMemo(() => {
    const draftCount = workspace.invoices.filter((i) => i.status === 'draft').length;
    const ocrCount = workspace.reviewQueue.filter((r) => r.status === 'pending').length;
    const bouncedChecks = workspace.checks.filter((c) => c.status === 'bounced');
    const dueSoonChecks = workspace.checks.filter(
      (c) => (c.status === 'in_flow' || c.status === 'deposited') && getCheckReminderStage(c.dueDateIso, today) !== null
    );
    const lowStock = workspace.products.filter(
      (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
    );
    const expiring = findExpiringBatches(
      workspace.batches,
      workspace.products,
      workspace.warehouses,
      today,
      60
    );
    const liquidity = computeLiquiditySummary(workspace.journalEntries, workspace.invoices, workspace.checks, today);
    const overdueParties = computePartyBalances(
      workspace.parties,
      workspace.invoices,
      workspace.checks,
      workspace.journalEntries,
      today
    ).filter((p) => p.maxOverdueDays > 0 && p.netReceivableRial > 0);
    const openHandoffs = (workspace.workPods ?? []).reduce(
      (s, pod) => s + pod.items.filter((i) => i.stage !== 'posted' && i.stage !== 'reversed').length,
      0
    );

    let title = t('خانه و پالس امروز', 'Home & Today Pulse');
    let insights: string[] = [];
    let suggestions: ContextSuggestion[] = [];

    if (activePillar === 'work_center') {
      if (activeSubTarget === 'ocr') {
        title = t('مرکز اسناد و OCR', 'Documents & OCR');
        insights = [
          t(`${fmtNum(ocrCount)} سند اسکن‌شده در انتظار بازبینی انسانی است.`, `${fmtNum(ocrCount)} scanned documents await human review.`),
          t('فیلدهای کم‌اطمینان به‌صورت خودکار قفل می‌شوند تا بدون بررسی ثبت نشوند.', 'Low-confidence fields stay locked until manually verified.'),
        ];
        suggestions = [
          { id: 'scan', label: t('اسکن فاکتور یا چک جدید', 'Scan new invoice or check'), action: () => { onClose(); onTriggerScan(); } },
          { id: 'to_approvals', label: t('رفتن به صف تأییدهای یکپارچه', 'Open unified approvals'), action: () => { onClose(); onNavigateHub('work_center', 'approvals'); } },
        ];
      } else if (activeSubTarget === 'pods') {
        title = t('غرفه‌های همکاری بین‌تیمی', 'Work Pods Collaboration');
        insights = [
          t(`${fmtNum(openHandoffs)} تحویل باز در غرفه‌های همکاری فعال است.`, `${fmtNum(openHandoffs)} open handoffs across active pods.`),
        ];
        suggestions = [
          { id: 'task_prompt', label: t('خلاصه تحویل‌های باز امروز', 'Summarize open handoffs today'), prompt: 'خلاصه کارهای باز و ارجاعات امروز را بده' },
          { id: 'to_desk', label: t('مشاهده میز کار شخصی من', 'Open My Desk'), action: () => { onClose(); onNavigateHub('work_center', 'my_desk'); } },
        ];
      } else {
        title = activeSubTarget === 'my_desk' ? t('میز کار من', 'My Desk') : t('صف تأییدهای یکپارچه', 'Unified Approval Inbox');
        insights = [
          t(`${fmtNum(draftCount)} پیش‌نویس فاکتور و ${fmtNum(ocrCount)} سند OCR منتظر اقدام است.`, `${fmtNum(draftCount)} draft invoices and ${fmtNum(ocrCount)} OCR items await action.`),
          t(`نقدینگی زنده در دسترس: ${formatToman(liquidity.totalLiquidRial)}`, `Live available liquidity: ${formatToman(liquidity.totalLiquidRial)}`),
        ];
        suggestions = [
          { id: 'sum_pending', label: t('تحلیل اولویت تأییدهای امروز', 'Prioritize today’s approvals'), prompt: 'کدام پیش‌نویس‌ها و چک‌ها امروز بیشترین اولویت و ریسک را دارند؟' },
          { id: 'scan_doc', label: t('اسکن سند جدید به پیش‌نویس', 'Scan new draft document'), action: () => { onClose(); onTriggerScan(); } },
        ];
      }
    } else if (activePillar === 'business_space') {
      if (activeSubTarget === 'inventory') {
        title = t('انبار، موجودی و بچ', 'Inventory & Batches');
        insights = [
          t(`${fmtNum(lowStock.length)} کالا زیر نقطه سفارش قرار دارند.`, `${fmtNum(lowStock.length)} products are below reorder point.`),
          ...(expiring.length > 0
            ? [t(`${fmtNum(expiring.length)} بچ طی ۶۰ روز آینده منقضی می‌شود.`, `${fmtNum(expiring.length)} batches expire within 60 days.`)]
            : []),
        ];
        suggestions = [
          { id: 'restock', label: t('پیشنهاد سفارش خرید کم‌موجودی‌ها', 'Suggest restock order'), prompt: 'کدام کالاها زیر نقطه سفارش هستند و چقدر باید خرید کنیم؟' },
          { id: 'go_buy', label: t('رفتن به بخش خرید', 'Open Purchases'), action: () => { onClose(); onNavigateHub('business_space', 'purchases'); } },
        ];
      } else if (activeSubTarget === 'checks') {
        title = t('چک‌های صیادی', 'Sayad Checks');
        insights = [
          t(`${fmtNum(bouncedChecks.length)} چک برگشتی و ${fmtNum(dueSoonChecks.length)} چک نزدیک به سررسید.`, `${fmtNum(bouncedChecks.length)} bounced and ${fmtNum(dueSoonChecks.length)} due-soon checks.`),
        ];
        suggestions = [
          { id: 'chk_plan', label: t('تحلیل ریسک سررسید چک‌ها', 'Analyze check maturity risk'), prompt: 'وضعیت چک‌های نزدیک به سررسید و برگشتی و اثر آن روی نقدینگی چیست؟' },
        ];
      } else if (activeSubTarget === 'parties' || activeSubTarget === 'receivables') {
        title = t('طرف‌حساب‌ها و مطالبات', 'Parties & Receivables');
        insights = [
          t(`${fmtNum(overdueParties.length)} مشتری دارای مانده معوق هستند.`, `${fmtNum(overdueParties.length)} customers have overdue balances.`),
        ];
        suggestions = [
          { id: 'follow_up', label: t('لیست مشتریان معوق برای پیگیری', 'List overdue customers'), prompt: 'مشتریانی که بیشترین تأخیر پرداخت دارند چه کسانی هستند؟' },
        ];
      } else {
        title =
          activeSubTarget === 'purchases'
            ? t('خرید و هزینه‌ها', 'Purchases & Expenses')
            : activeSubTarget === 'accountant'
              ? t('دفتر کل و حسابداری', 'General Ledger')
              : t('فروش و پیش‌فاکتورها', 'Sales & Quotes');
        insights = [
          t(`نقدینگی در دسترس: ${formatToman(liquidity.totalLiquidRial)}`, `Available liquidity: ${formatToman(liquidity.totalLiquidRial)}`),
          t(`${fmtNum(draftCount)} پیش‌نویس آماده بازبینی و تأیید نهایی است.`, `${fmtNum(draftCount)} drafts are ready for review and posting.`),
        ];
        suggestions = [
          { id: 'draft_sale', label: t('پیش‌نویس سریع فاکتور فروش', 'Quick draft a sale invoice'), prompt: 'گزارش سریع فروش و مطالبات امروز را بده' },
          { id: 'open_approvals', label: t('بررسی پیش‌نویس‌ها در صف تأیید', 'Review drafts in Approvals'), action: () => { onClose(); onNavigateHub('work_center', 'approvals'); } },
        ];
      }
    } else if (activePillar === 'system_admin') {
      title = t('مدیریت سیستم و سیاست دسترسی', 'System Admin & Policies');
      insights = [
        t(`${fmtNum((workspace.userPolicies ?? []).length)} سیاست کاربری با ساعت شیفت تهران فعال است.`, `${fmtNum((workspace.userPolicies ?? []).length)} user policies with Tehran shift rules are active.`),
      ];
      suggestions = [
        { id: 'pol_example', label: t('نمونه: تغییر سقف تأیید فروشنده', 'Example: Update sales limit'), prompt: 'سقف تایید فروشنده را ۵ میلیون تومان کن' },
        { id: 'go_pol', label: t('باز کردن مترجم فارسی دسترسی', 'Open Policy Translator'), action: () => { onClose(); onNavigateHub('system_admin', 'policies'); } },
      ];
    } else {
      insights = [
        t(`نقدینگی زنده: ${formatToman(liquidity.totalLiquidRial)}`, `Live liquidity: ${formatToman(liquidity.totalLiquidRial)}`),
        t(`${fmtNum(draftCount + ocrCount + bouncedChecks.length)} مورد فوری منتظر تصمیم انسانی.`, `${fmtNum(draftCount + ocrCount + bouncedChecks.length)} urgent items await human decision.`),
      ];
      suggestions = [
        { id: 'brief', label: t('خلاصه مدیریتی وضعیت امروز', 'Executive summary of today'), prompt: 'خلاصه نقدینگی، فروش و ریسک‌های امروز را بگو' },
        { id: 'go_app', label: t('باز کردن صف تأییدهای یکپارچه', 'Open Approval Inbox'), action: () => { onClose(); onNavigateHub('work_center', 'approvals'); } },
        { id: 'scan_now', label: t('اسکن سریع فاکتور با دوربین', 'Quick scan invoice'), action: () => { onClose(); onTriggerScan(); } },
      ];
    }

    return { title, insights, suggestions };
  }, [workspace, activePillar, activeSubTarget, today, t, fmtNum, onClose, onNavigateHub, onTriggerScan]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned) return;
    setPrompt('');
    onClose();
    onSubmitCommand(cleaned);
  };

  return (
    <GlassSheet
      open={open}
      title={t('همکار هوشمند زمینه‌ای', 'Contextual AI Side Panel')}
      subtitle={`${contextMeta.title} · ${ROLE_WORKSPACES[activeRoleId].titleFa}`}
      onClose={onClose}
      maxWidthClass="max-w-[440px]"
    >
      <div className="space-y-4">
        {/* Authority Contract Notice */}
        <div className="rounded-2xl bg-[var(--brand-primary-soft)]/60 border border-[var(--brand-primary)]/20 px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-primary)] flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
          <span>
            {t(
              'قرارداد اختیار فعال: هوش مصنوعی فقط تحلیل و پیش‌نویس می‌سازد؛ هیچ سندی بدون تأیید انسانی در دفتر کل ثبت نمی‌شود.',
              'Active Authority Contract: AI creates analysis and drafts only; nothing posts to the ledger without human approval.'
            )}
          </span>
        </div>

        {/* Live Context Insights */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[var(--text-secondary)]">
            {t('تصویر زنده از صفحه فعلی', 'Live snapshot of current screen')}
          </div>
          <div className="space-y-1.5">
            {contextMeta.insights.map((line, i) => (
              <div
                key={i}
                className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] tabular-nums leading-relaxed"
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        {/* Contextual Quick Actions */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[var(--text-secondary)]">
            {t('پیشنهادهای متناسب با همین بخش', 'Suggested actions for this context')}
          </div>
          <div className="space-y-2">
            {contextMeta.suggestions.map((sug) => (
              <button
                key={sug.id}
                type="button"
                disabled={commandBusy}
                onClick={() => {
                  if (sug.action) {
                    sug.action();
                  } else if (sug.prompt) {
                    onClose();
                    onSubmitCommand(sug.prompt);
                  }
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40 hover:bg-[var(--brand-primary-soft)]/50 text-xs font-medium text-start flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                {sug.id.includes('scan') ? (
                  <Camera className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                )}
                <span>{sug.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Direct Contextual Command Input */}
        <form onSubmit={handleSubmit} className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
          <label className="text-xs font-semibold text-[var(--text-secondary)] block">
            {t('دستور مستقیم در همین زمینه', 'Run a command in this context')}
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t(
                'مثلاً: تحلیل چک‌های معوق یا تغییر سقف تأیید…',
                'e.g., analyze overdue checks or update approval limit…'
              )}
              className="flex-1 min-h-[44px] px-3.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--brand-primary)]"
            />
            <button
              type="submit"
              disabled={commandBusy || !prompt.trim()}
              aria-label={t('ارسال دستور زمینه‌ای', 'Send contextual command')}
              className="w-11 h-11 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </GlassSheet>
  );
}
