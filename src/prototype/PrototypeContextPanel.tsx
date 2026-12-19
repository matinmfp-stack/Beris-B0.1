import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  CheckCircle2,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import {
  APPROVAL_CATEGORY_LABELS,
  APPROVAL_STATUS_LABELS,
  computeAvailableStock,
  computeDaysOfCover,
  formatDemoToman,
  HANDOFF_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  MISSION_STATUS_LABELS,
  PRIORITY_LABELS,
  ROLE_LABELS,
  TASK_STATUS_LABELS,
} from './format.ts';
import { computeLiveKpis, type PrototypeAction } from './state.ts';
import type { PrototypeRoleId, PrototypeState, TaskStatus } from './types.ts';

export function PrototypeContextPanel({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const active = state.contextStack.at(-1) ?? null;
  const canGoBack = state.contextStack.length > 1;

  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [handoffRole, setHandoffRole] = useState<PrototypeRoleId>('accountant');
  const [handoffNote, setHandoffNote] = useState('');
  const [handoffActionNote, setHandoffActionNote] = useState('');

  useEffect(() => {
    setRejectReason('');
    setRejectError('');
    setHandoffNote('');
    setHandoffActionNote('');
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch({ type: 'CLOSE_CONTEXT' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, dispatch]);

  let headerTitle = 'جزئیات';
  let headerSubtitle = 'داده نمایشی · بدون تغییر در پایگاه داده واقعی';

  if (active) {
    if (active.kind === 'customer') headerTitle = 'پرونده مشتری';
    if (active.kind === 'invoice') headerTitle = `فاکتور ${active.id}`;
    if (active.kind === 'product') headerTitle = `وضعیت کالا ${active.id}`;
    if (active.kind === 'order') headerTitle = `سفارش ${active.id}`;
    if (active.kind === 'task') headerTitle = `وظیفه ${active.id}`;
    if (active.kind === 'approval') headerTitle = `درخواست تأیید ${active.id}`;
    if (active.kind === 'mission') headerTitle = `مأموریت هوشمند ${active.id}`;
    if (active.kind === 'handoff') headerTitle = `ارجاع تیمی ${active.id}`;
    if (active.kind === 'kpi') headerTitle = 'منشأ محاسبه شاخص (Source Trace)';
    if (active.kind === 'po_draft') headerTitle = 'پیش‌نویس سفارش خرید (قابل ویرایش)';
    if (active.kind === 'ai_query') headerTitle = 'پاسخ تحلیلی دستیار';
  }

  return (
    <AnimatePresence>
      {active && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-stretch sm:justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => dispatch({ type: 'CLOSE_CONTEXT' })}
            className="fixed inset-0 bg-black/35 backdrop-blur-[2px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={headerTitle}
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 w-full ${
              state.contextExpanded ? 'max-w-4xl' : 'max-w-[520px]'
            } max-h-[88vh] sm:max-h-full sm:h-full frosted-surface border-t sm:border-t-0 sm:border-s border-[var(--border-hairline)] rounded-t-[28px] sm:rounded-none sm:rounded-s-[28px] flex flex-col shadow-2xl overflow-hidden transition-[max-width] duration-200`}
          >
            {/* Mobile grab bar */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <div className="w-10 h-1.5 rounded-full bg-black/15 dark:bg-white/20" />
            </div>

            {/* Header */}
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                {canGoBack && (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'POP_CONTEXT' })}
                    aria-label="بازگشت به مورد قبلی"
                    className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-[var(--text-primary)] truncate">
                    {headerTitle}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                    {headerSubtitle}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'TOGGLE_CONTEXT_EXPANDED' })}
                  aria-label={state.contextExpanded ? 'بازگشت به عرض معمولی' : 'گسترش به نمای کامل'}
                  className="hidden sm:flex w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] items-center justify-center cursor-pointer"
                >
                  {state.contextExpanded ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'CLOSE_CONTEXT' })}
                  aria-label="بستن پنل کناری"
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm pb-safe">
              {/* CUSTOMER */}
              {active.kind === 'customer' && (() => {
                const c = state.customers.find((x) => x.id === active.id);
                if (!c) return <div className="text-xs text-[var(--text-secondary)]">مشتری یافت نشد.</div>;
                const custInvoices = state.invoices.filter((i) => i.customerId === c.id);
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">{c.id} · {c.city} · {c.phone}</div>
                      <h3 className="text-xl font-bold text-[var(--text-primary)]">{c.name}</h3>
                      <p className="text-xs text-[var(--text-secondary)]">فرد رابط: {c.contactName}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums text-xs">
                      <div>
                        <div className="text-[var(--text-secondary)]">مانده بدهی</div>
                        <div className="text-base font-bold text-[var(--text-primary)] mt-1">
                          {formatDemoToman(c.balanceToman)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">سقف اعتبار</div>
                        <div className="text-base font-bold text-[var(--text-primary)] mt-1">
                          {formatDemoToman(c.creditLimitToman)}
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{c.notes}</p>
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">فاکتورهای مرتبط</h4>
                      {custInvoices.length === 0 ? (
                        <div className="text-xs text-[var(--text-secondary)]">فاکتوری ثبت نشده است.</div>
                      ) : (
                        <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] overflow-hidden">
                          {custInvoices.map((inv) => (
                            <button
                              key={inv.id}
                              type="button"
                              onClick={() => dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'invoice', id: inv.id } })}
                              className="w-full p-3 flex items-center justify-between text-xs hover:bg-[var(--bg-surface-muted)]/50 cursor-pointer"
                            >
                              <span className="font-semibold text-[var(--brand-primary)]">{inv.id} · {INVOICE_STATUS_LABELS[inv.status]}</span>
                              <span className="tabular-nums text-[var(--text-primary)]">{formatDemoToman(inv.totalToman - inv.paidToman)} باز</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* INVOICE */}
              {active.kind === 'invoice' && (() => {
                const inv = state.invoices.find((x) => x.id === active.id);
                if (!inv) return <div className="text-xs text-[var(--text-secondary)]">فاکتور یافت نشد.</div>;
                const cust = state.customers.find((c) => c.id === inv.customerId);
                const remaining = Math.max(0, inv.totalToman - inv.paidToman);
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">
                        {inv.id} · {INVOICE_STATUS_LABELS[inv.status]} · سررسید: {inv.dueDate}
                      </div>
                      <h3 className="text-xl font-bold text-[var(--text-primary)]">
                        {cust?.name ?? inv.customerId}
                      </h3>
                    </div>
                    <div className="grid grid-cols-3 gap-3 p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums">
                      <div>
                        <div className="text-[var(--text-secondary)]">مبلغ کل</div>
                        <div className="font-bold text-[var(--text-primary)] mt-1">{formatDemoToman(inv.totalToman)}</div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">پرداخت‌شده</div>
                        <div className="font-bold text-[var(--status-success)] mt-1">{formatDemoToman(inv.paidToman)}</div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">مانده</div>
                        <div className="font-bold text-[var(--status-danger)] mt-1">{formatDemoToman(remaining)}</div>
                      </div>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{inv.notes}</p>
                    <div className="flex flex-wrap gap-2">
                      {cust && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'customer', id: cust.id } })}
                          className="min-h-[42px] px-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold cursor-pointer hover:bg-[var(--bg-surface-muted)]"
                        >
                          باز کردن پرونده مشتری
                        </button>
                      )}
                      {remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE', kind: 'receipt' })}
                          className="min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer hover:bg-[var(--brand-primary-hover)]"
                        >
                          ثبت دریافت نمایشی
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* PRODUCT (with Contextual AI button) */}
              {active.kind === 'product' && (() => {
                const p = state.products.find((x) => x.id === active.id);
                if (!p) return <div className="text-xs text-[var(--text-secondary)]">کالا یافت نشد.</div>;
                const avail = computeAvailableStock(p.onHand, p.reserved);
                const days = computeDaysOfCover(avail, p.avgDailySales);
                const low = avail < p.reorderPoint;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">{p.id} · {p.sku} · {p.category}</div>
                      <h3 className="text-xl font-bold text-[var(--text-primary)]">{p.name}</h3>
                      <div className="text-xs text-[var(--text-secondary)]">تأمین‌کننده: {p.supplierName}</div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums">
                      <div>
                        <div className="text-[var(--text-secondary)]">فیزیکی</div>
                        <div className="font-bold text-base mt-1">{toPersianDigits(p.onHand)}</div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">رزروشده</div>
                        <div className="font-bold text-base mt-1">{toPersianDigits(p.reserved)}</div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">در راه</div>
                        <div className="font-bold text-base mt-1">{toPersianDigits(p.inTransit)}</div>
                      </div>
                      <div>
                        <div className="text-[var(--text-secondary)]">قابل فروش</div>
                        <div className={`font-bold text-base mt-1 ${low ? 'text-[var(--status-warning)]' : 'text-[var(--status-success)]'}`}>
                          {toPersianDigits(avail)}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs text-[var(--text-secondary)] tabular-nums">
                      <div>نقطه سفارش: {toPersianDigits(p.reorderPoint)} {p.unit}</div>
                      <div>میانگین فروش روزانه (فرضی): {toPersianDigits(p.avgDailySales)} {p.unit}</div>
                      <div>تخمین کفاف موجودی: <span className="font-bold text-[var(--text-primary)]">{toPersianDigits(days)} روز</span></div>
                      <div>قیمت خرید: {formatDemoToman(p.unitCostToman)} · قیمت فروش: {formatDemoToman(p.salePriceToman)}</div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      <button
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_AI_DRAWER', open: true });
                          dispatch({
                            type: 'ASK_AI',
                            prompt: `این موجودی برای چند روز فروش کافی است؟ (${p.name})`,
                            activeContext: active,
                          });
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>پرسش از AI: چند روز کفاف می‌دهد؟</span>
                      </button>
                      {low && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true })}
                          className="min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer hover:bg-[var(--brand-primary-hover)]"
                        >
                          تهیه پیش‌نویس سفارش خرید
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* ORDER */}
              {active.kind === 'order' && (() => {
                const ord = state.orders.find((x) => x.id === active.id);
                if (!ord) return <div className="text-xs text-[var(--text-secondary)]">سفارش یافت نشد.</div>;
                const cust = state.customers.find((c) => c.id === ord.customerId);
                return (
                  <div className="space-y-4">
                    <div className="text-xs text-[var(--text-secondary)]">{ord.id} · {ord.date}</div>
                    <h3 className="text-lg font-bold text-[var(--text-primary)]">{cust?.name ?? ord.customerId}</h3>
                    <div className="text-sm font-bold tabular-nums">{formatDemoToman(ord.totalToman)}</div>
                    <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] overflow-hidden text-xs tabular-nums">
                      {ord.lines.map((l) => (
                        <div key={l.productId} className="p-3 flex items-center justify-between gap-2">
                          <span>{l.productName} × {toPersianDigits(l.qty)}</span>
                          <span className="font-semibold">{formatDemoToman(l.qty * l.unitPriceToman)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* TASK (with Status + Handoff to Teammate) */}
              {active.kind === 'task' && (() => {
                const t = state.tasks.find((x) => x.id === active.id);
                if (!t) return <div className="text-xs text-[var(--text-secondary)]">وظیفه یافت نشد.</div>;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">
                        {t.id} · {TASK_STATUS_LABELS[t.status]} · {PRIORITY_LABELS[t.priority]}
                      </div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{t.title}</h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.description}</p>
                    </div>

                    <div className="text-xs space-y-1 text-[var(--text-secondary)]">
                      <div>مسئول فعلی: <span className="text-[var(--text-primary)] font-semibold">{t.ownerName}</span> ({ROLE_LABELS[t.ownerRole]})</div>
                      <div>سررسید: {t.dueLabel} · منشأ: {t.sourceLabel}</div>
                    </div>

                    {t.linkedEntityType && t.linkedEntityId && (
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: 'PUSH_CONTEXT',
                            selection: { kind: t.linkedEntityType as 'invoice' | 'product' | 'order' | 'customer' | 'approval' | 'mission', id: t.linkedEntityId! },
                          })
                        }
                        className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                      >
                        مشاهده پرونده مرتبط ({t.linkedEntityId})
                      </button>
                    )}

                    <div className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
                      <label className="text-xs font-semibold block" htmlFor="ctx-task-status">تغییر وضعیت وظیفه</label>
                      <select
                        id="ctx-task-status"
                        value={t.status}
                        onChange={(e) =>
                          dispatch({ type: 'SET_TASK_STATUS', taskId: t.id, status: e.target.value as TaskStatus })
                        }
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs"
                      >
                        <option value="urgent">فوری</option>
                        <option value="today">امروز</option>
                        <option value="pending">در انتظار</option>
                        <option value="overdue">سررسید گذشته</option>
                        <option value="done">انجام‌شده</option>
                      </select>
                    </div>

                    {/* Handoff task to teammate */}
                    <div className="space-y-2.5 p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">ارجاع این وظیفه به همکار</h4>
                      <select
                        aria-label="گیرنده ارجاع"
                        value={handoffRole}
                        onChange={(e) => setHandoffRole(e.target.value as PrototypeRoleId)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs"
                      >
                        <option value="owner">مالک کسب‌وکار (مهدی کاظمی)</option>
                        <option value="accountant">حسابدار (سارا رحیمی)</option>
                        <option value="warehouse">اپراتور انبار (حسین مرادی)</option>
                        <option value="sales">فروشنده (نیلوفر احمدی)</option>
                        <option value="procurement">مدیر تدارکات (فرهاد شریفی)</option>
                      </select>
                      <input
                        type="text"
                        value={handoffNote}
                        onChange={(e) => setHandoffNote(e.target.value)}
                        placeholder="توضیح کوتاه برای همکار..."
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          dispatch({
                            type: 'HANDOFF_TASK',
                            taskId: t.id,
                            receiverRole: handoffRole,
                            note: handoffNote,
                          });
                          setHandoffNote('');
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer hover:bg-[var(--brand-primary-hover)]"
                      >
                        ارسال ارجاع به مرکز کار
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* APPROVAL (Approve or Reject WITH REQUIRED REASON) */}
              {active.kind === 'approval' && (() => {
                const a = state.approvals.find((x) => x.id === active.id);
                if (!a) return <div className="text-xs text-[var(--text-secondary)]">درخواست یافت نشد.</div>;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">
                        {a.id} · {APPROVAL_CATEGORY_LABELS[a.category]} · {APPROVAL_STATUS_LABELS[a.status]}
                      </div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{a.title}</h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{a.description}</p>
                    </div>

                    <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">درخواست‌دهنده</span>
                        <span className="font-semibold text-[var(--text-primary)]">{a.requestedBy}</span>
                      </div>
                      {a.amountToman !== undefined && (
                        <div className="flex justify-between gap-2 tabular-nums">
                          <span className="text-[var(--text-secondary)]">مبلغ / اثر مالی</span>
                          <span className="font-bold text-[var(--text-primary)]">{formatDemoToman(a.amountToman)}</span>
                        </div>
                      )}
                      <div className="pt-2 border-t border-[var(--border-hairline)] text-[var(--text-primary)] leading-relaxed">
                        <span className="font-semibold">اثر تصمیم: </span>{a.impactSummary}
                      </div>
                    </div>

                    {a.status === 'pending' ? (
                      <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({
                              type: 'DECIDE_APPROVAL',
                              approvalId: a.id,
                              decision: 'approved',
                              note: rejectReason.trim(),
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer"
                        >
                          تأیید درخواست (داده نمایشی)
                        </button>

                        <div className="space-y-2 pt-2">
                          <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="reject-reason-input">
                            رد کردن درخواست (ثبت دلیل الزامی است)
                          </label>
                          <textarea
                            id="reject-reason-input"
                            rows={2}
                            value={rejectReason}
                            onChange={(e) => {
                              setRejectReason(e.target.value);
                              setRejectError('');
                            }}
                            placeholder="مثلاً: بودجه هفته جاری برای این خرید تخصیص نیافته است..."
                            className="w-full p-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--status-danger)]"
                          />
                          {rejectError && (
                            <p className="text-xs text-[var(--status-danger)] font-medium">{rejectError}</p>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (!rejectReason.trim()) {
                                setRejectError('برای رد کردن این درخواست باید دلیل مشخصی بنویسید.');
                                return;
                              }
                              dispatch({
                                type: 'DECIDE_APPROVAL',
                                approvalId: a.id,
                                decision: 'rejected',
                                note: rejectReason,
                              });
                            }}
                            className="min-h-[44px] w-full rounded-xl border border-[var(--status-danger)]/50 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            رد درخواست با ذکر دلیل
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1">
                        <div className="font-bold text-[var(--text-primary)]">
                          تصمیم نهایی: {APPROVAL_STATUS_LABELS[a.status]} · {a.decidedBy}
                        </div>
                        <div className="text-[var(--text-secondary)]">{a.decidedAt}</div>
                        <div className="text-[var(--text-primary)] pt-1">{a.decisionNote}</div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* AI MISSION */}
              {active.kind === 'mission' && (() => {
                const m = state.missions.find((x) => x.id === active.id);
                if (!m) return <div className="text-xs text-[var(--text-secondary)]">مأموریت یافت نشد.</div>;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[var(--brand-primary)]">
                        {m.id} · {MISSION_STATUS_LABELS[m.status]}
                      </div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{m.title}</h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{m.objective}</p>
                    </div>

                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">مراحل اجرا</h4>
                      <div className="space-y-3">
                        {m.steps.map((s) => (
                          <div key={s.id} className="p-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
                              <span className="flex items-center gap-1.5">
                                <CheckCircle2
                                  className={`w-3.5 h-3.5 ${
                                    s.status === 'done'
                                      ? 'text-[var(--status-success)]'
                                      : s.status === 'waiting_approval'
                                        ? 'text-[var(--status-warning)]'
                                        : s.status === 'error'
                                          ? 'text-[var(--status-danger)]'
                                          : 'text-[var(--brand-primary)]'
                                  }`}
                                />
                                {s.title}
                              </span>
                              <span className="text-[var(--text-secondary)] tabular-nums">{s.timestamp}</span>
                            </div>
                            <div className="text-[var(--text-secondary)] leading-relaxed">{s.detail}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="text-xs text-[var(--text-secondary)] space-y-1">
                      <div className="font-semibold text-[var(--text-primary)]">منابع استفاده‌شده:</div>
                      <div>{m.dataSources.join(' · ')}</div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      {m.status === 'running' && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'SET_MISSION_STATUS', missionId: m.id, status: 'paused' })}
                          className="min-h-[40px] px-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold cursor-pointer"
                        >
                          توقف موقت مأموریت
                        </button>
                      )}
                      {m.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'SET_MISSION_STATUS', missionId: m.id, status: 'running' })}
                          className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                        >
                          ادامه مأموریت
                        </button>
                      )}
                      {m.id === 'MSN-701' && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true })}
                          className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                        >
                          ایجاد پیش‌نویس سفارش خرید
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* HANDOFF */}
              {active.kind === 'handoff' && (() => {
                const h = state.handoffs.find((x) => x.id === active.id);
                if (!h) return <div className="text-xs text-[var(--text-secondary)]">ارجاع یافت نشد.</div>;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">
                        {h.id} · {HANDOFF_STATUS_LABELS[h.status]} · مهلت: {h.deadlineLabel}
                      </div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{h.subject}</h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{h.summary}</p>
                    </div>

                    <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1.5">
                      <div>فرستنده: <span className="font-semibold">{h.senderName}</span> ({ROLE_LABELS[h.senderRole]})</div>
                      <div>گیرنده: <span className="font-semibold">{h.receiverName}</span> ({ROLE_LABELS[h.receiverRole]})</div>
                      <div>مالک فعلی: <span className="font-semibold">{h.ownerName}</span></div>
                      <div>اسناد مرتبط: {h.linkedDocIds.join(' · ')}</div>
                    </div>

                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">تاریخچه ارجاع</h4>
                      <div className="space-y-2 text-xs">
                        {h.history.map((entry) => (
                          <div key={entry.id} className="p-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)]">
                            <div className="flex justify-between gap-2 font-semibold text-[var(--text-primary)]">
                              <span>{entry.actor} · {entry.action}</span>
                              <span className="text-[var(--text-secondary)] tabular-nums">{entry.timestamp}</span>
                            </div>
                            <div className="text-[var(--text-secondary)] mt-1">{entry.note}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                      <input
                        type="text"
                        value={handoffActionNote}
                        onChange={(e) => setHandoffActionNote(e.target.value)}
                        placeholder="یادداشت کوتاه (اختیاری)..."
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'UPDATE_HANDOFF_STATUS', handoffId: h.id, status: 'accepted', note: handoffActionNote })}
                          className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                        >
                          پذیرش ارجاع
                        </button>
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'UPDATE_HANDOFF_STATUS', handoffId: h.id, status: 'completed', note: handoffActionNote })}
                          className="min-h-[40px] px-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold cursor-pointer"
                        >
                          تکمیل‌شده
                        </button>
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'UPDATE_HANDOFF_STATUS', handoffId: h.id, status: 'returned', note: handoffActionNote })}
                          className="min-h-[40px] px-4 rounded-xl text-[var(--status-danger)] border border-[var(--status-danger)]/40 text-xs font-semibold cursor-pointer"
                        >
                          برگشت جهت اصلاح
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* KPI SOURCE TRACE */}
              {active.kind === 'kpi' && (() => {
                const kpi = computeLiveKpis(state).find((k) => k.id === active.id);
                if (!kpi) return null;
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-[var(--text-secondary)]">ردپای عدد · محاسبه زنده از حافظه نمایشی</div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{kpi.label}</h3>
                      <div className="text-2xl font-bold tabular-nums text-[var(--brand-primary)]">{kpi.valueText}</div>
                    </div>
                    <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-1">
                      <div className="font-semibold text-[var(--text-primary)]">فرمول محاسبه:</div>
                      <div className="text-[var(--text-secondary)] leading-relaxed">{kpi.formula}</div>
                    </div>
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-[var(--text-primary)]">اقلام تشکیل‌دهنده</h4>
                      <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] overflow-hidden text-xs tabular-nums">
                        {kpi.details.map((d, idx) =>
                          d.entity ? (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => dispatch({ type: 'PUSH_CONTEXT', selection: d.entity! })}
                              className="w-full p-3 flex items-center justify-between gap-2 text-start hover:bg-[var(--bg-surface-muted)]/50 cursor-pointer"
                            >
                              <span className="text-[var(--brand-primary)] font-medium truncate">{d.label}</span>
                              <span className="font-bold text-[var(--text-primary)] whitespace-nowrap shrink-0">{d.value}</span>
                            </button>
                          ) : (
                            <div key={idx} className="p-3 flex items-center justify-between gap-2">
                              <span className="text-[var(--text-secondary)]">{d.label}</span>
                              <span className="font-semibold text-[var(--text-primary)] whitespace-nowrap">{d.value}</span>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* EDITABLE AI PURCHASE ORDER DRAFT */}
              {active.kind === 'po_draft' && (() => {
                const draft = state.poDrafts.find((d) => d.id === active.draftId);
                if (!draft) return <div className="text-xs text-[var(--text-secondary)]">پیش‌نویس یافت نشد.</div>;
                const total = draft.lines.reduce((s, l) => s + l.suggestedQty * l.unitCostToman, 0);
                return (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>تهیه‌شده توسط هوش مصنوعی عملیاتی (قابل ویرایش)</span>
                      </div>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">{draft.title}</h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{draft.reason}</p>
                    </div>

                    <div className="space-y-2.5">
                      {draft.lines.map((line) => (
                        <div key={line.productId} className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-bold text-[var(--text-primary)]">{line.productName}</div>
                              <div className="text-[var(--text-secondary)] tabular-nums mt-0.5">
                                {line.productId} · آزاد: {toPersianDigits(line.availableQty)} · کفاف: {toPersianDigits(line.daysOfCover)} روز · {line.supplierName}
                              </div>
                            </div>
                            <span className="font-semibold tabular-nums shrink-0">{formatDemoToman(line.unitCostToman)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <label className="text-[var(--text-secondary)]" htmlFor={`qty-${line.productId}`}>
                              تعداد پیشنهادی:
                            </label>
                            <input
                              id={`qty-${line.productId}`}
                              type="number"
                              min={0}
                              value={line.suggestedQty}
                              disabled={Boolean(draft.submittedApprovalId)}
                              onChange={(e) =>
                                dispatch({
                                  type: 'UPDATE_PO_DRAFT_QTY',
                                  draftId: draft.id,
                                  productId: line.productId,
                                  qty: Number(e.target.value) || 0,
                                })
                              }
                              className="w-24 min-h-[38px] px-2.5 rounded-lg bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-center tabular-nums font-bold"
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] flex items-center justify-between text-xs tabular-nums">
                      <span className="text-[var(--text-secondary)]">برآورد کل پیش‌نویس</span>
                      <span className="text-base font-bold text-[var(--text-primary)]">{formatDemoToman(total)}</span>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold block" htmlFor="po-draft-notes">یادداشت بازبینی انسانی</label>
                      <textarea
                        id="po-draft-notes"
                        rows={2}
                        value={draft.notes}
                        disabled={Boolean(draft.submittedApprovalId)}
                        onChange={(e) =>
                          dispatch({ type: 'UPDATE_PO_DRAFT_NOTES', draftId: draft.id, notes: e.target.value })
                        }
                        className="w-full p-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-xs"
                      />
                    </div>

                    {draft.submittedApprovalId ? (
                      <div className="p-4 rounded-2xl bg-[var(--brand-primary-soft)] text-xs text-[var(--brand-primary)] space-y-2">
                        <div className="font-bold">این پیش‌نویس با کد {draft.submittedApprovalId} به صف تأییدیه‌ها ارسال شد.</div>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'approval', id: draft.submittedApprovalId! } })
                          }
                          className="underline font-semibold cursor-pointer"
                        >
                          باز کردن درخواست تأیید
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'SUBMIT_PO_DRAFT_FOR_APPROVAL', draftId: draft.id })}
                        className="min-h-[44px] w-full rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer"
                      >
                        ارسال به صف تأییدیه‌ها (بدون ثبت نهایی خرید)
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
