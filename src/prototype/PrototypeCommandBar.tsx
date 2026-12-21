import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  CheckSquare,
  FilePlus2,
  FileText,
  Home,
  Inbox,
  LayoutDashboard,
  Package,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import { computeAvailableStock, formatDemoToman, INVOICE_STATUS_LABELS } from './format.ts';
import { getLowStockProducts, getUnpaidInvoices, type PrototypeAction } from './state.ts';
import type { PrototypeState } from './types.ts';

interface PrototypeCommandBarProps {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}

const SAMPLE_PROMPTS = [
  'فاکتورهای پرداخت‌نشده مشتریان را نشان بده',
  'یک پیش‌نویس سفارش خرید برای کالاهای کم‌موجودی آماده کن',
];

export function PrototypeCommandBar({ state, dispatch }: PrototypeCommandBarProps) {
  const [query, setQuery] = useState('');
  const [draftPreviewOpen, setDraftPreviewOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.commandBarOpen) {
      setQuery('');
      setDraftPreviewOpen(false);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [state.commandBarOpen]);

  const trimmed = query.trim();

  const searchResults = useMemo(() => {
    const q = trimmed;
    const isUnpaidIntent =
      persianMatch(q, 'پرداخت نشده') ||
      persianMatch(q, 'معوق') ||
      persianMatch(q, 'بدهکار');

    const customers = state.customers.filter(
      (c) => !q || persianMatch(`${c.name} ${c.id} ${c.city} ${c.contactName}`, q)
    );
    const products = state.products.filter(
      (p) => !q || persianMatch(`${p.name} ${p.sku} ${p.id} ${p.category}`, q)
    );
    const invoices = state.invoices.filter((inv) => {
      if (isUnpaidIntent) return inv.status !== 'paid';
      const custName = state.customers.find((c) => c.id === inv.customerId)?.name ?? '';
      return !q || persianMatch(`${inv.id} ${custName} ${inv.notes}`, q);
    });
    const documents = state.documents.filter(
      (d) => !q || persianMatch(`${d.title} ${d.id} ${d.summary}`, q)
    );
    const tasks = state.tasks.filter(
      (task) => !q || persianMatch(`${task.title} ${task.id} ${task.ownerName} ${task.description}`, q)
    );
    const approvals = state.approvals.filter(
      (approval) => !q || persianMatch(`${approval.title} ${approval.id} ${approval.requestedBy} ${approval.impactSummary}`, q)
    );

    const limit = q ? 5 : 2;
    return {
      customers: customers.slice(0, limit),
      products: products.slice(0, limit),
      invoices: isUnpaidIntent ? invoices : invoices.slice(0, limit),
      documents: documents.slice(0, limit),
      tasks: tasks.slice(0, limit),
      approvals: approvals.slice(0, limit),
      isUnpaidIntent,
    };
  }, [trimmed, state.customers, state.products, state.invoices, state.documents, state.tasks, state.approvals]);

  const isPoDraftIntent =
    persianMatch(trimmed, 'پیش نویس') ||
    persianMatch(trimmed, 'سفارش خرید') ||
    persianMatch(trimmed, 'کم موجود');

  const lowStockPreview = useMemo(() => getLowStockProducts(state), [state]);
  const unpaidPreview = useMemo(() => getUnpaidInvoices(state), [state]);

  const totalMatches =
    searchResults.customers.length +
    searchResults.products.length +
    searchResults.invoices.length +
    searchResults.documents.length +
    searchResults.tasks.length +
    searchResults.approvals.length;

  const actions = [
    {
      id: 'act-po-draft',
      label: 'آماده‌سازی پیش‌نویس سفارش خرید کالاهای کم‌موجودی',
      desc: `شناسایی ${toPersianDigits(lowStockPreview.length)} قلم زیر نقطه سفارش (نیازمند بررسی انسانی)`,
      icon: Package,
      run: () => setDraftPreviewOpen(true),
    },
    {
      id: 'act-unpaid',
      label: 'نمایش فاکتورهای پرداخت‌نشده مشتریان',
      desc: `${toPersianDigits(unpaidPreview.length)} فاکتور باز در داده‌های نمایشی`,
      icon: FileText,
      run: () => {
        dispatch({ type: 'SET_COMMAND_BAR', open: false });
        dispatch({
          type: 'PUSH_CONTEXT',
          selection: { kind: 'kpi', id: 'receivables' },
        });
      },
    },
    {
      id: 'act-new-expense',
      label: 'ثبت هزینه جدید (ایجاد سریع)',
      desc: 'باز کردن فرم کوتاه ثبت هزینه در حافظه نمایشی',
      icon: FilePlus2,
      run: () => dispatch({ type: 'OPEN_QUICK_CREATE', kind: 'expense' }),
    },
    {
      id: 'act-new-task',
      label: 'ایجاد وظیفه جدید',
      desc: 'افزودن به مرکز کار بدون جابه‌جایی صفحه',
      icon: CheckSquare,
      run: () => dispatch({ type: 'OPEN_QUICK_CREATE', kind: 'task' }),
    },
    {
      id: 'act-nav-home',
      label: 'رفتن به صفحه خانه',
      desc: 'نبض کسب‌وکار، اولویت‌ها و هوش بریس',
      icon: Home,
      run: () => dispatch({ type: 'SET_HUB', hub: 'home' }),
    },
    {
      id: 'act-nav-workspace',
      label: 'رفتن به فضای کار شخصی',
      desc: 'مشاهده محیط تطبیق‌یافته با نقش فعال',
      icon: LayoutDashboard,
      run: () => dispatch({ type: 'SET_HUB', hub: 'workspace' }),
    },
    {
      id: 'act-nav-work',
      label: 'رفتن به مرکز کار و تأییدیه‌ها',
      desc: 'وظایف، تأییدیه‌ها، مأموریت‌های هوشمند و ارجاعات',
      icon: Inbox,
      run: () => dispatch({ type: 'SET_HUB', hub: 'work_center', workTab: 'approvals' }),
    },
  ].filter((a) => !trimmed || isPoDraftIntent || persianMatch(`${a.label} ${a.desc}`, trimmed));

  return (
    <AnimatePresence>
      {state.commandBarOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] px-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => dispatch({ type: 'SET_COMMAND_BAR', open: false })}
            className="fixed inset-0 bg-black/45 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="نوار فرمان سراسری بریس"
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl rounded-[24px] frosted-surface border border-[var(--border-hairline)] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
          >
            {/* Input row */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-hairline)]">
              <Search className="w-5 h-5 text-[var(--text-secondary)] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDraftPreviewOpen(false);
                }}
                placeholder="جستجوی مشتری، کالا، فاکتور یا نوشتن دستور..."
                aria-label="جستجو یا فرمان سراسری"
                className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
              />
              {trimmed && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 cursor-pointer"
                >
                  پاک کردن
                </button>
              )}
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_COMMAND_BAR', open: false })}
                aria-label="بستن نوار فرمان"
                className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Sample prompts */}
              {!trimmed && !draftPreviewOpen && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--text-secondary)]">
                    پیشنهادهای سریع برای آزمایش
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {SAMPLE_PROMPTS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setQuery(sp)}
                        className="text-xs px-3 py-2 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] border border-[var(--border-hairline)] text-[var(--text-primary)] transition-colors cursor-pointer text-start"
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Draft Preview before any sensitive/PO action */}
              {(draftPreviewOpen || isPoDraftIntent) && (
                <section className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--brand-primary)]/30 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>پیش‌نمایش اقدام پیش از اجرا (بدون ثبت خودکار)</span>
                      </div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)] mt-1">
                        تهیه پیش‌نویس سفارش خرید برای {toPersianDigits(lowStockPreview.length)} کالای کم‌موجودی
                      </h3>
                    </div>
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
                    {lowStockPreview.map((p) => {
                      const avail = computeAvailableStock(p.onHand, p.reserved);
                      return (
                        <div key={p.id} className="py-2 flex items-center justify-between gap-3">
                          <span className="text-[var(--text-primary)] font-medium truncate">
                            {p.name} · <span className="text-[var(--text-secondary)]">{p.id}</span>
                          </span>
                          <span className="text-[var(--status-warning)] whitespace-nowrap shrink-0">
                            آزاد: {toPersianDigits(avail)} / نقطه سفارش: {toPersianDigits(p.reorderPoint)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDraftPreviewOpen(false)}
                      className="px-3 py-2 text-xs font-medium rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                    >
                      انصراف
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true })
                      }
                      className="px-4 py-2 text-xs font-semibold rounded-xl bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer"
                    >
                      باز کردن پیش‌نویس قابل ویرایش
                    </button>
                  </div>
                </section>
              )}

              {/* Section 1: SEARCH RESULTS */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span className="font-semibold">نتایج جستجو</span>
                  <span className="tabular-nums">
                    {toPersianDigits(totalMatches)} مورد نمایشی
                  </span>
                </div>

                {totalMatches === 0 ? (
                  <div className="py-5 text-center text-xs text-[var(--text-secondary)]">
                    موردی با این عبارت پیدا نشد. می‌توانید از دستورهای هوش مصنوعی یا دکمه‌های اقدام پایین استفاده کنید.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 overflow-hidden">
                    {searchResults.tasks.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_COMMAND_BAR', open: false });
                          dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'task', id: task.id } });
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CheckSquare className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--text-primary)] truncate">{task.title}</div>
                            <div className="text-xs text-[var(--text-secondary)]">{task.id} · وظیفه · {task.ownerName}</div>
                          </div>
                        </div>
                        <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      </button>
                    ))}
                    {searchResults.approvals.map((approval) => (
                      <button
                        key={approval.id}
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_COMMAND_BAR', open: false });
                          dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'approval', id: approval.id } });
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CheckSquare className="w-4 h-4 text-[var(--status-warning)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--text-primary)] truncate">{approval.title}</div>
                            <div className="text-xs text-[var(--text-secondary)]">{approval.id} · تأییدیه · {approval.requestedBy}</div>
                          </div>
                        </div>
                        <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      </button>
                    ))}
                    {searchResults.invoices.map((inv) => {
                      const custName =
                        state.customers.find((c) => c.id === inv.customerId)?.name ?? inv.customerId;
                      return (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => {
                            dispatch({ type: 'SET_COMMAND_BAR', open: false });
                            dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'invoice', id: inv.id } });
                          }}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                                {inv.id} · {custName}
                              </div>
                              <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                                فاکتور · {INVOICE_STATUS_LABELS[inv.status]} · مانده{' '}
                                {formatDemoToman(inv.totalToman - inv.paidToman)}
                              </div>
                            </div>
                          </div>
                          <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        </button>
                      );
                    })}

                    {searchResults.customers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_COMMAND_BAR', open: false });
                          dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'customer', id: c.id } });
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Users className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {c.name}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                              مشتری · {c.id} · {c.city}
                            </div>
                          </div>
                        </div>
                        <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      </button>
                    ))}

                    {searchResults.products.map((p) => {
                      const avail = computeAvailableStock(p.onHand, p.reserved);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            dispatch({ type: 'SET_COMMAND_BAR', open: false });
                            dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'product', id: p.id } });
                          }}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Package className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                                {p.name}
                              </div>
                              <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                                کالا · {p.sku} · آزاد: {toPersianDigits(avail)} {p.unit}
                              </div>
                            </div>
                          </div>
                          <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        </button>
                      );
                    })}

                    {searchResults.documents.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_COMMAND_BAR', open: false });
                          if (d.linkedEntityId?.startsWith('INV')) {
                            dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'invoice', id: d.linkedEntityId } });
                          } else if (d.linkedEntityId?.startsWith('PRD')) {
                            dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'product', id: d.linkedEntityId } });
                          } else {
                            dispatch({ type: 'SET_HUB', hub: 'business_space' });
                          }
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {d.title}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">
                              سند · {d.id} · {d.date}
                            </div>
                          </div>
                        </div>
                        <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 2: EXECUTABLE ACTIONS (visually distinct from Search Results) */}
              <section className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--brand-primary)]">اقدامات قابل اجرا</span>
                  <span>مجاز در محیط نمایشی</span>
                </div>

                <div className="space-y-1">
                  {actions.map((act) => {
                    const Icon = act.icon;
                    return (
                      <button
                        key={act.id}
                        type="button"
                        onClick={act.run}
                        className="w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-start hover:bg-[var(--brand-primary-soft)] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {act.label}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)] truncate">
                              {act.desc}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs text-[var(--brand-primary)] shrink-0 whitespace-nowrap">
                          اجرا
                        </span>
                      </button>
                    );
                  })}

                  {trimmed && (
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: 'SET_COMMAND_BAR', open: false });
                        dispatch({ type: 'SET_AI_DRAWER', open: true });
                        dispatch({ type: 'ASK_AI', prompt: trimmed, activeContext: state.contextStack.at(-1) });
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-start bg-[var(--brand-gold-soft)]/50 hover:bg-[var(--brand-gold-soft)] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                            پرسیدن از هوش مصنوعی: «{trimmed}»
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            پاسخ شبیه‌سازی‌شده با ذکر منبع داده‌های نمایشی
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--brand-gold)] shrink-0">پرسش</span>
                    </button>
                  )}
                </div>
              </section>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
