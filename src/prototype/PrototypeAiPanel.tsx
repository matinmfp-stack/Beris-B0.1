import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Send, Sparkles, X } from 'lucide-react';
import type { PrototypeAction } from './state.ts';
import type { PrototypeState } from './types.ts';

const QUICK_AI_QUESTIONS = [
  'فاکتورهای پرداخت‌نشده مشتریان را نشان بده',
  'یک پیش‌نویس سفارش خرید برای کالاهای کم‌موجودی آماده کن',
  'این موجودی برای چند روز فروش کافی است؟',
];

export function PrototypeAiPanel({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const [input, setInput] = useState('');
  const activeContext = state.contextStack.at(-1) ?? null;

  function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    dispatch({ type: 'ASK_AI', prompt: text, activeContext });
    setInput('');
  }

  return (
    <AnimatePresence>
      {state.aiDrawerOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-start">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => dispatch({ type: 'SET_AI_DRAWER', open: false })}
            className="fixed inset-0 bg-black/35 backdrop-blur-[2px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label="دستیار هوشمند نمایشی بریس"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-[420px] max-h-[85vh] sm:max-h-full sm:h-full frosted-surface border-t sm:border-t-0 sm:border-e border-[var(--border-hairline)] rounded-t-[28px] sm:rounded-none sm:rounded-e-[28px] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[var(--brand-primary)]" />
                  <span>دستیار هوشمند (نمایشی)</span>
                </h2>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  آگاه از صفحه فعلی · هیچ API واقعی فراخوانی نمی‌شود
                </p>
              </div>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_AI_DRAWER', open: false })}
                aria-label="بستن دستیار"
                className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeContext && (
              <div className="px-5 py-2 bg-[var(--brand-primary-soft)]/50 border-b border-[var(--border-hairline)] text-[11px] text-[var(--brand-primary)]">
                زمینه فعال: {'id' in activeContext ? activeContext.id : activeContext.kind}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {state.aiMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-2xl p-3.5 text-xs leading-relaxed space-y-2 ${
                    msg.role === 'user'
                      ? 'bg-[var(--brand-primary)] text-white ms-6'
                      : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] me-4'
                  }`}
                >
                  <div className="whitespace-pre-line">{msg.text}</div>
                  {msg.clarifyingQuestion && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] text-[var(--brand-primary)] font-medium">
                      سؤال شفاف‌سازی: {msg.clarifyingQuestion}
                    </div>
                  )}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
                      منابع: {msg.sources.join(' · ')}
                    </div>
                  )}
                  {msg.actionButton && (
                    <button
                      type="button"
                      onClick={() => {
                        if (msg.actionButton?.kind === 'prepare_po_draft') {
                          dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true });
                        } else if (msg.actionButton?.kind === 'open_approvals') {
                          dispatch({ type: 'SET_HUB', hub: 'work_center', workTab: 'approvals' });
                          dispatch({ type: 'SET_AI_DRAWER', open: false });
                        }
                      }}
                      className="min-h-[38px] px-3 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer"
                    >
                      {msg.actionButton.label}
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-[var(--border-hairline)] space-y-2.5 pb-safe">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {QUICK_AI_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => dispatch({ type: 'ASK_AI', prompt: q, activeContext })}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-primary)] whitespace-nowrap shrink-0 hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form onSubmit={handleSend} className="flex items-center gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="سؤال یا درخواست خود را بنویسید..."
                  aria-label="پیام به دستیار"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
                <button
                  type="submit"
                  aria-label="ارسال پیام"
                  className="w-11 h-11 rounded-xl bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0 cursor-pointer hover:bg-[var(--brand-primary-hover)]"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
