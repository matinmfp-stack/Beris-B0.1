import { type ReactNode, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useI18n } from '../../i18n/index.tsx';

export interface ContextualPanelProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Desktop default panel width (Tailwind max-w class). */
  widthClass?: string;
  /** Allows user to expand panel to a wider inspection layout on desktop. */
  allowExpand?: boolean;
  /** Set true when another modal is on top so Escape doesn't close the panel underneath it. */
  suspended?: boolean;
}

/**
 * Reusable Phase 2A Contextual Panel Foundation.
 * - Desktop: responsive slide-over side panel (keeps page context visible underneath).
 * - Mobile: Bottom Sheet with drag handle and safe-area footer padding.
 * - Focus management: moves focus into panel on open and restores trigger focus on close.
 * - Keyboard: Escape closes cleanly without conflicting with stacked modals.
 */
export function ContextualPanel({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  widthClass = 'max-w-[480px]',
  allowExpand = true,
  suspended = false,
}: ContextualPanelProps) {
  const { t, dir } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      setExpanded(false);
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      panelRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open || suspended) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, suspended, onClose]);

  const enterX = dir === 'ltr' ? 32 : -32;

  return (
    <AnimatePresence>
      {open && (
        <div
          data-contextual-panel="true"
          className="fixed inset-0 z-40 flex items-end sm:items-stretch sm:justify-end pointer-events-none"
        >
          {/* Subtle scrim keeping background page context recognizable */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/25 backdrop-blur-[1px] pointer-events-auto"
          />

          <motion.aside
            ref={panelRef}
            tabIndex={-1}
            role="complementary"
            aria-label={title}
            initial={{ opacity: 0, x: enterX, y: 16 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, x: enterX, y: 16 }}
            transition={{ type: 'spring', stiffness: 340, damping: 32, mass: 0.9 }}
            style={{ willChange: 'transform, opacity' }}
            className={`mac-glass-window relative z-10 pointer-events-auto w-full ${
              expanded ? 'sm:max-w-3xl' : widthClass
            } max-h-[88vh] sm:max-h-full sm:h-full frosted-surface border-t sm:border-t-0 sm:border-s border-[var(--border-hairline)] rounded-t-[28px] sm:rounded-none sm:rounded-s-[24px] flex flex-col shadow-2xl overflow-hidden outline-none transition-[max-width] duration-200`}
          >
            {/* Mobile grab indicator */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <div className="w-10 h-1.5 rounded-full bg-black/15 dark:bg-white/20" />
            </div>

            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[var(--text-primary)] truncate">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {subtitle}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {allowExpand && (
                  <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    aria-label={
                      expanded
                        ? t('بازگرداندن عرض پنل', 'Restore panel width')
                        : t('گسترش عرض پنل', 'Expand panel width')
                    }
                    className="hidden sm:flex w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] items-center justify-center cursor-pointer transition-colors"
                  >
                    {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('بستن پنل', 'Close panel')}
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>

            {footer && (
              <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/75 pb-safe">
                {footer}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
