import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpLeft,
  Bell,
  Camera,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileText,
  Languages,
  Package,
  Plus,
  Receipt,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import type { RoleId } from '../engine/osContracts.ts';
import { ROLE_WORKSPACES } from '../engine/policies.ts';
import { useI18n } from '../i18n/index.tsx';
import {
  getQuickCreateActionsForRole,
  type QuickCreateActionDef,
} from '../navigation/navigationRegistry.ts';

interface SessionTaskDef {
  id: string;
  labelFa: string;
  labelEn: string;
  descFa: string;
  descEn: string;
  icon: typeof Sparkles;
  runType: 'ai' | 'scan' | 'nav' | 'action';
  aiPromptFa?: string;
  aiPromptEn?: string;
  navSection?: 'home' | 'checks' | 'inventory' | 'review' | 'parties' | 'sales' | 'purchases' | 'work_center' | 'settings';
  actionKind?: QuickCreateActionDef['kind'];
}

function getSessionQuickTasks(roleId: RoleId): SessionTaskDef[] {
  switch (roleId) {
    case 'sales':
      return [
        {
          id: 'sales_draft',
          labelFa: 'ثبت سریع فروش',
          labelEn: 'Quick Sale Draft',
          descFa: 'ایجاد فاکتور یا پیش‌فاکتور جدید',
          descEn: 'Start a new sales invoice',
          icon: FileText,
          runType: 'action',
          actionKind: 'sale',
        },
        {
          id: 'sales_overdue',
          labelFa: 'پیگیری بدهی مشتریان',
          labelEn: 'Follow Up Overdue AR',
          descFa: 'تحلیل فوری بدهکاران برتر با دستیار',
          descEn: 'Ask AI for top overdue clients',
          icon: Sparkles,
          runType: 'ai',
          aiPromptFa: 'مشتریان دارای بدهی سررسید گذشته را لیست کن',
          aiPromptEn: 'List customers with overdue balances',
        },
        {
          id: 'sales_stock',
          labelFa: 'استعلام موجودی کالا',
          labelEn: 'Check Stock Levels',
          descFa: 'مشاهده سریع موجودی انبار',
          descEn: 'View live stock availability',
          icon: Package,
          runType: 'nav',
          navSection: 'inventory',
        },
        {
          id: 'sales_client',
          labelFa: 'افزودن مشتری جدید',
          labelEn: 'Add New Customer',
          descFa: 'ثبت مشخصات و سقف اعتبار',
          descEn: 'Create party with credit limit',
          icon: Users,
          runType: 'action',
          actionKind: 'party',
        },
      ];
    case 'warehouse':
      return [
        {
          id: 'wh_scan',
          labelFa: 'اسکن رسید / حواله',
          labelEn: 'Scan Receipt',
          descFa: 'تشخیص خودکار برگه با دوربین',
          descEn: 'Auto-read slip with camera',
          icon: Camera,
          runType: 'scan',
        },
        {
          id: 'wh_low',
          labelFa: 'کالاهای رو به اتمام',
          labelEn: 'Low Stock Alert',
          descFa: 'لیست فوری اقلام نیازمند سفارش',
          descEn: 'Ask AI for low-stock items',
          icon: Sparkles,
          runType: 'ai',
          aiPromptFa: 'کالاهای رو به اتمام انبار را نشان بده',
          aiPromptEn: 'Show low stock warehouse items',
        },
        {
          id: 'wh_inventory',
          labelFa: 'شمارش و انبارگردانی',
          labelEn: 'Stock Overview',
          descFa: 'ورود سریع به موجودی انبار',
          descEn: 'Open warehouse inventory',
          icon: Package,
          runType: 'nav',
          navSection: 'inventory',
        },
        {
          id: 'wh_tasks',
          labelFa: 'کارهای تحویل و ارسال',
          labelEn: 'Pending Dispatches',
          descFa: 'مشاهده حواله‌های در صف اقدام',
          descEn: 'Open work center queue',
          icon: ClipboardList,
          runType: 'nav',
          navSection: 'work_center',
        },
      ];
    case 'accountant':
      return [
        {
          id: 'acc_check',
          labelFa: 'ثبت چک صیادی',
          labelEn: 'Record Sayad Check',
          descFa: 'ثبت سریع چک دریافتی یا پرداختی',
          descEn: 'Add incoming or outgoing check',
          icon: CreditCard,
          runType: 'action',
          actionKind: 'check',
        },
        {
          id: 'acc_due',
          labelFa: 'چک‌های نزدیک سررسید',
          labelEn: 'Due Checks Briefing',
          descFa: 'گزارش فوری چک‌های این هفته',
          descEn: 'Ask AI for due checks summary',
          icon: Sparkles,
          runType: 'ai',
          aiPromptFa: 'وضعیت چک‌های نزدیک سررسید و نقدینگی این هفته چطوره؟',
          aiPromptEn: 'Summarize due checks and cash flow this week',
        },
        {
          id: 'acc_expense',
          labelFa: 'ثبت هزینه روزانه',
          labelEn: 'Log Expense',
          descFa: 'ثبت سریع کرایه، قبض یا پیک',
          descEn: 'Record daily operational expense',
          icon: Receipt,
          runType: 'action',
          actionKind: 'expense',
        },
        {
          id: 'acc_review',
          labelFa: 'بازبینی اسناد اسکن‌شده',
          labelEn: 'Review Scanned Docs',
          descFa: 'تأیید و تطبیق صف بررسی',
          descEn: 'Inspect OCR review queue',
          icon: CheckCircle2,
          runType: 'nav',
          navSection: 'review',
        },
      ];
    case 'buyer':
      return [
        {
          id: 'buy_scan',
          labelFa: 'اسکن فاکتور خرید',
          labelEn: 'Scan Supplier Invoice',
          descFa: 'خواندن عکس یا PDF فاکتور',
          descEn: 'Extract invoice image or PDF',
          icon: Camera,
          runType: 'scan',
        },
        {
          id: 'buy_new',
          labelFa: 'ثبت خرید جدید',
          labelEn: 'New Purchase Draft',
          descFa: 'ایجاد فاکتور خرید کالا',
          descEn: 'Create a purchase invoice',
          icon: FileText,
          runType: 'action',
          actionKind: 'purchase',
        },
        {
          id: 'buy_low',
          labelFa: 'چه کالاهایی کم داریم؟',
          labelEn: 'Reorder Suggestions',
          descFa: 'پرسش آنی از موجودی بحرانی',
          descEn: 'Ask AI what to reorder now',
          icon: Sparkles,
          runType: 'ai',
          aiPromptFa: 'کالاهای رو به اتمام انبار را نشان بده',
          aiPromptEn: 'Which items need reordering now?',
        },
        {
          id: 'buy_parties',
          labelFa: 'لیست تأمین‌کنندگان',
          labelEn: 'Suppliers Directory',
          descFa: 'مشاهده حساب و مانده طرف‌حساب‌ها',
          descEn: 'Open supplier balances',
          icon: Users,
          runType: 'nav',
          navSection: 'parties',
        },
      ];
    case 'restricted':
      return [];
    default:
      return [
        {
          id: 'own_pulse',
          labelFa: 'خلاصه امروز با AI',
          labelEn: 'AI Today Briefing',
          descFa: 'تحلیل فوری نقدینگی، چک و فروش',
          descEn: 'Instant cash, checks & sales summary',
          icon: Sparkles,
          runType: 'ai',
          aiPromptFa: 'خلاصه وضعیت امروز کسب‌وکار، چک‌ها و نقدینگی چطوره؟',
          aiPromptEn: 'Give me a quick summary of today’s cash, checks, and alerts',
        },
        {
          id: 'own_scan',
          labelFa: 'اسکن سریع فاکتور',
          labelEn: 'Quick Scan Invoice',
          descFa: 'استخراج فوری از دوربین یا PDF',
          descEn: 'Scan photo or upload PDF',
          icon: Camera,
          runType: 'scan',
        },
        {
          id: 'own_review',
          labelFa: 'بررسی موارد منتظر تأیید',
          labelEn: 'Open Pending Approvals',
          descFa: 'ورود به صف بررسی اسناد',
          descEn: 'Review waiting documents',
          icon: CheckCircle2,
          runType: 'nav',
          navSection: 'review',
        },
        {
          id: 'own_sale',
          labelFa: 'ثبت فاکتور فروش',
          labelEn: 'New Sales Invoice',
          descFa: 'شروع سریع یک فروش جدید',
          descEn: 'Draft a new sale quickly',
          icon: FileText,
          runType: 'action',
          actionKind: 'sale',
        },
      ];
  }
}

interface QuickCreateMenuProps {
  open: boolean;
  onClose: () => void;
  onSelectAction: (kind: QuickCreateActionDef['kind']) => void;
  onRunAiPrompt?: (prompt: string) => void;
  onTriggerScan?: () => void;
  onQuickNavigate?: (section: NonNullable<SessionTaskDef['navSection']>) => void;
  notificationCount?: number;
  syncConflictCount?: number;
  onOpenNotifications?: () => void;
  onOpenSyncConflicts?: () => void;
  onToggleLanguage?: () => void;
}

/**
 * Effortless Role- & Session-Aware Quick Action Launcher (Ctrl/Cmd + N).
 * Gives each role tailored 1-click daily workflows above permission-gated document creation.
 */
export function QuickCreateMenu({
  open,
  onClose,
  onSelectAction,
  onRunAiPrompt,
  onTriggerScan,
  onQuickNavigate,
  notificationCount = 0,
  syncConflictCount = 0,
  onOpenNotifications,
  onOpenSyncConflicts,
  onToggleLanguage,
}: QuickCreateMenuProps) {
  const { activeRoleId, activeWorkspaceDef } = useWorkspaceContext();
  const { t, lang, formatNum } = useI18n();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const firstBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const actions = useMemo(
    () => getQuickCreateActionsForRole(activeRoleId),
    [activeRoleId]
  );

  const sessionTasks = useMemo(
    () => getSessionQuickTasks(activeRoleId),
    [activeRoleId]
  );

  const roleTitle = activeWorkspaceDef
    ? lang === 'en'
      ? activeWorkspaceDef.labelEn
      : activeWorkspaceDef.labelFa
    : ROLE_WORKSPACES[activeRoleId]?.titleFa ?? t('میز کار فعال', 'Active workspace');

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    setSelectedIndex(0);
    const raf = window.requestAnimationFrame(() => firstBtnRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(raf);
      prevFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (actions.length ? (i + 1) % actions.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (actions.length ? (i - 1 + actions.length) % actions.length : 0));
      } else if (e.key === 'Enter' && actions[selectedIndex]) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        e.preventDefault();
        const act = actions[selectedIndex];
        onClose();
        onSelectAction(act.kind);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, actions, selectedIndex, onClose, onSelectAction]);

  const handleRunSessionTask = (task: SessionTaskDef) => {
    onClose();
    if (task.runType === 'ai' && onRunAiPrompt) {
      onRunAiPrompt(lang === 'en' ? task.aiPromptEn ?? task.aiPromptFa ?? '' : task.aiPromptFa ?? '');
    } else if (task.runType === 'scan' && onTriggerScan) {
      onTriggerScan();
    } else if (task.runType === 'nav' && task.navSection && onQuickNavigate) {
      onQuickNavigate(task.navSection);
    } else if (task.runType === 'action' && task.actionKind) {
      onSelectAction(task.actionKind);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-start justify-center sm:pt-[9vh] p-0 sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 bg-black/35 backdrop-blur-[6px]"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t('ایجاد سریع', 'Quick Create')}
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-xl rounded-t-[28px] sm:rounded-[26px] frosted-surface border border-[var(--border-hairline)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                  <Plus className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {t('اقدام و تسک سریع نشست', 'Quick Session Tasks')}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {roleTitle} · {t('متناسب با نقش و کار فعلی شما', 'Tailored to your current role')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden sm:inline text-[11px] text-[var(--text-secondary)] tabular-nums">
                  Ctrl+N
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('بستن ایجاد سریع', 'Close Quick Create')}
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-3.5 space-y-4 max-h-[68vh] overflow-y-auto">
              {/* Role-Aware 1-Click Session Tasks */}
              {sessionTasks.length > 0 && (
                <div className="space-y-2">
                  <div className="px-1 text-[11px] font-semibold text-[var(--text-secondary)] flex items-center justify-between">
                    <span>{t('وظایف دم‌دستی این نشست', 'One-click tasks for this session')}</span>
                    <span className="text-[10px] font-normal text-[var(--brand-primary)]">
                      {t('پیشنهاد هوشمند نقش', 'Role-aware')}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {sessionTasks.map((task) => {
                      const Icon = task.icon;
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => handleRunSessionTask(task)}
                          className="group min-h-[52px] px-3 py-2.5 rounded-2xl text-start flex items-center justify-between gap-2.5 bg-[var(--bg-canvas)]/75 hover:bg-[var(--brand-primary-soft)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/30 transition-all cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-8 h-8 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] flex items-center justify-center shrink-0 text-[var(--brand-primary)]">
                              <Icon className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                {lang === 'en' ? task.labelEn : task.labelFa}
                              </div>
                              <div className="text-[10.5px] text-[var(--text-secondary)] truncate">
                                {lang === 'en' ? task.descEn : task.descFa}
                              </div>
                            </div>
                          </div>
                          <ArrowUpLeft className="w-3.5 h-3.5 text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Standard Permission-Gated Document Creation */}
              <div className="space-y-2">
                {sessionTasks.length > 0 && actions.length > 0 && (
                  <div className="px-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t('ایجاد سند جدید', 'Create new record')}
                  </div>
                )}

                {actions.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                    {t(
                      'عملیات ایجاد مستقیمی برای نقش فعلی شما تعریف نشده است.',
                      'No direct creation actions are enabled for your current role.'
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {actions.map((act, idx) => {
                      const Icon = act.icon;
                      const active = idx === selectedIndex;
                      return (
                        <button
                          key={act.id}
                          ref={idx === 0 ? firstBtnRef : undefined}
                          type="button"
                          onMouseEnter={() => setSelectedIndex(idx)}
                          onClick={() => {
                            onClose();
                            onSelectAction(act.kind);
                          }}
                          className={`min-h-[50px] px-3.5 py-2 rounded-2xl text-start flex items-start gap-3 transition-colors cursor-pointer border ${
                            active
                              ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/30 text-[var(--text-primary)]'
                              : 'bg-[var(--bg-surface-solid)]/60 border-[var(--border-hairline)]/60 hover:border-[var(--brand-primary)]/25 text-[var(--text-primary)]'
                          }`}
                        >
                          <Icon className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              {lang === 'en' ? act.labelEn : act.labelFa}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] line-clamp-1 mt-0.5">
                              {lang === 'en' ? act.descEn : act.descFa}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="px-4 py-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] pb-safe">
              <div className="flex items-center gap-2">
                {onOpenNotifications && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenNotifications();
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span className="tabular-nums">
                      {t('اعلان‌ها', 'Alerts')} ({formatNum(notificationCount)})
                    </span>
                  </button>
                )}
                {onToggleLanguage && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onToggleLanguage();
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                  >
                    <Languages className="w-3.5 h-3.5" />
                    <span>{lang === 'fa' ? 'English' : 'فارسی'}</span>
                  </button>
                )}
                {syncConflictCount > 0 && onOpenSyncConflicts && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSyncConflicts();
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--status-danger)]/10 text-[var(--status-danger)] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span className="tabular-nums">
                      {t('تضاد همگام‌سازی', 'Sync Conflicts')} ({formatNum(syncConflictCount)})
                    </span>
                  </button>
                )}
              </div>
              <span className="hidden sm:inline text-[var(--text-secondary)]">
                {t('حرکت با ↑↓ · انتخاب با Enter · بستن با Esc', '↑↓ Navigate · Enter Select · Esc Close')}
              </span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
