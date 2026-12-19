import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Bell, Languages, Plus, X } from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import { useI18n } from '../i18n/index.tsx';
import {
  getQuickCreateActionsForRole,
  type QuickCreateActionDef,
} from '../navigation/navigationRegistry.ts';

interface QuickCreateMenuProps {
  open: boolean;
  onClose: () => void;
  onSelectAction: (kind: QuickCreateActionDef['kind']) => void;
  notificationCount?: number;
  syncConflictCount?: number;
  onOpenNotifications?: () => void;
  onOpenSyncConflicts?: () => void;
  onToggleLanguage?: () => void;
}

/**
 * Fast, low-height, keyboard-accessible Quick Create menu (Ctrl/Cmd + N).
 * Displays strictly real, implemented creation actions permitted for the active user's role.
 */
export function QuickCreateMenu({
  open,
  onClose,
  onSelectAction,
  notificationCount = 0,
  syncConflictCount = 0,
  onOpenNotifications,
  onOpenSyncConflicts,
  onToggleLanguage,
}: QuickCreateMenuProps) {
  const { activeRoleId } = useWorkspaceContext();
  const { t, lang, formatNum } = useI18n();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const firstBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const actions = useMemo(
    () => getQuickCreateActionsForRole(activeRoleId),
    [activeRoleId]
  );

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

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-start justify-center sm:pt-[10vh] p-0 sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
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
            className="relative z-10 w-full max-w-lg rounded-t-[28px] sm:rounded-[24px] frosted-surface border border-[var(--border-hairline)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Plus className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {t('ایجاد سریع', 'Quick Create')}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {t(
                      'فقط عملیات مجاز برای نقش فعال شما نمایش داده می‌شود',
                      'Filtered to actions permitted for your active role'
                    )}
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

            {actions.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                {t(
                  'عملیات ایجاد مستقیمی برای نقش فعلی شما تعریف نشده است.',
                  'No direct creation actions are enabled for your current role.'
                )}
              </div>
            ) : (
              <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[60vh] overflow-y-auto">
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
                      className={`min-h-[54px] px-3.5 py-2.5 rounded-xl text-start flex items-start gap-3 transition-colors cursor-pointer border ${
                        active
                          ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/35 text-[var(--text-primary)]'
                          : 'bg-[var(--bg-canvas)]/70 border-transparent hover:border-[var(--border-hairline)] text-[var(--text-primary)]'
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
