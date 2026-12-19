import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckSquare,
  FileText,
  Package,
  Receipt,
  ShoppingCart,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { ROLE_DEFINITIONS } from './mockData.ts';
import { QUICK_CREATE_LABELS } from './format.ts';
import { getUnpaidInvoices, type PrototypeAction } from './state.ts';
import type { PrototypeState, QuickCreateKind } from './types.ts';

const ALL_KINDS: Array<{ kind: QuickCreateKind; icon: typeof Wallet }> = [
  { kind: 'sale', icon: ShoppingCart },
  { kind: 'purchase', icon: Package },
  { kind: 'expense', icon: Wallet },
  { kind: 'receipt', icon: Receipt },
  { kind: 'document', icon: FileText },
  { kind: 'task', icon: CheckSquare },
  { kind: 'customer', icon: UserPlus },
  { kind: 'product', icon: Package },
];

export function PrototypeQuickCreate({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const [kind, setKind] = useState<QuickCreateKind>(state.quickCreateKind);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('عملیاتی');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState('medium');
  const [customerId, setCustomerId] = useState(state.customers[0]?.id ?? '');
  const [invoiceId, setInvoiceId] = useState('');
  const [contact, setContact] = useState('');
  const [city, setCity] = useState('تهران');
  const [qty, setQty] = useState('20');

  const roleDef = ROLE_DEFINITIONS[state.activeRole];
  const unpaidInvoices = getUnpaidInvoices(state);

  useEffect(() => {
    if (state.quickCreateOpen) {
      setKind(state.quickCreateKind);
      setTitle('');
      setAmount('');
      setNotes('');
      setContact('');
      setInvoiceId(unpaidInvoices[0]?.id ?? '');
    }
  }, [state.quickCreateOpen, state.quickCreateKind]);

  const orderedKinds = [
    ...ALL_KINDS.filter((k) => roleDef.primaryQuickCreates.includes(k.kind)),
    ...ALL_KINDS.filter((k) => !roleDef.primaryQuickCreates.includes(k.kind)),
  ];

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    dispatch({
      type: 'QUICK_CREATE_SUBMIT',
      kind,
      payload: {
        title,
        amount,
        category,
        notes,
        priority,
        customerId,
        invoiceId,
        contact,
        city,
        qty,
      },
    });
  }

  return (
    <AnimatePresence>
      {state.quickCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => dispatch({ type: 'CLOSE_QUICK_CREATE' })}
            className="fixed inset-0 bg-black/45 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="ایجاد سریع"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-xl rounded-t-[28px] sm:rounded-[24px] frosted-surface border border-[var(--border-hairline)] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)]">ایجاد سریع</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  مرتب‌شده برای نقش «{roleDef.titleFa}» · فقط در حافظه نمایشی ثبت می‌شود
                </p>
              </div>
              <button
                type="button"
                onClick={() => dispatch({ type: 'CLOSE_QUICK_CREATE' })}
                aria-label="بستن ایجاد سریع"
                className="w-10 h-10 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Kind switcher */}
            <div className="px-5 pt-3 pb-2 border-b border-[var(--border-hairline)] overflow-x-auto">
              <div className="flex items-center gap-1.5 min-w-max">
                {orderedKinds.map(({ kind: k, icon: Icon }) => {
                  const active = k === kind;
                  const isPrimary = roleDef.primaryQuickCreates.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKind(k)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--brand-primary)] text-white'
                          : isPrimary
                            ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-surface-muted)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{QUICK_CREATE_LABELS[k]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Short form */}
            <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-title">
                  {kind === 'customer'
                    ? 'نام مشتری'
                    : kind === 'product'
                      ? 'نام کالا'
                      : 'عنوان'}
                </label>
                <input
                  id="qc-title"
                  type="text"
                  required={kind !== 'receipt'}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    kind === 'expense'
                      ? 'مثلاً: خرید لوازم بسته‌بندی'
                      : kind === 'task'
                        ? 'مثلاً: پیگیری چک هفته آینده'
                        : 'عنوان کوتاه...'
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              {(kind === 'sale' || kind === 'purchase' || kind === 'expense' || kind === 'receipt' || kind === 'product') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-amount">
                      {kind === 'product' ? 'قیمت فروش (تومان)' : 'مبلغ (تومان)'}
                    </label>
                    <input
                      id="qc-amount"
                      type="text"
                      inputMode="numeric"
                      required={kind === 'expense' || kind === 'sale'}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="مثلاً: 2500000"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                  </div>

                  {kind === 'expense' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-cat">
                        دسته‌بندی هزینه
                      </label>
                      <select
                        id="qc-cat"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                      >
                        <option value="لجستیک و حمل">لجستیک و حمل</option>
                        <option value="تأسیسات و نگهداری">تأسیسات و نگهداری</option>
                        <option value="ملزومات اداری">ملزومات اداری</option>
                        <option value="عملیاتی">عملیاتی</option>
                      </select>
                    </div>
                  )}

                  {kind === 'product' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-qty">
                        موجودی اولیه
                      </label>
                      <input
                        id="qc-qty"
                        type="text"
                        inputMode="numeric"
                        value={qty}
                        onChange={(e) => setQty(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                      />
                    </div>
                  )}

                  {kind === 'sale' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-cust">
                        مشتری
                      </label>
                      <select
                        id="qc-cust"
                        value={customerId}
                        onChange={(e) => setCustomerId(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                      >
                        {state.customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {kind === 'receipt' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-inv">
                        فاکتور مرتبط
                      </label>
                      <select
                        id="qc-inv"
                        value={invoiceId}
                        onChange={(e) => setInvoiceId(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                      >
                        {unpaidInvoices.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.id} — مانده {(inv.totalToman - inv.paidToman).toLocaleString('fa-IR')} تومان
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {kind === 'task' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-priority">
                    اولویت
                  </label>
                  <select
                    id="qc-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  >
                    <option value="high">اولویت بالا</option>
                    <option value="medium">اولویت متوسط</option>
                    <option value="low">اولویت عادی</option>
                  </select>
                </div>
              )}

              {kind === 'customer' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-contact">
                      نام فرد رابط
                    </label>
                    <input
                      id="qc-contact"
                      type="text"
                      value={contact}
                      onChange={(e) => setContact(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-city">
                      شهر
                    </label>
                    <input
                      id="qc-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block" htmlFor="qc-notes">
                  توضیحات کوتاه (اختیاری)
                </label>
                <textarea
                  id="qc-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)] pb-safe">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  داده نمایشی · بدون ارسال به سرور
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'CLOSE_QUICK_CREATE' })}
                    className="min-h-[44px] px-4 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 rounded-xl text-xs font-semibold bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer"
                  >
                    ثبت در نمونه نمایشی
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
