import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, CreditCard, Info, Plus, Trash2, X } from 'lucide-react';
import { computeInvoiceTotals, computePartyBalances, simulateInvoiceImpact, validateSayadId } from '../engine/accounting.ts';
import { addDaysIso, diffDaysIso, jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, rialToToman, tomanToRial } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type {
  CheckRecord,
  CheckStatus,
  ComputedInvoice,
  InvoiceRecord,
  InvoiceType,
  Party,
  Product,
  SourceTrace,
} from '../engine/types.ts';
import { SourceTraceButton } from './SourceTraceButton.tsx';

export type DetailPanelItem =
  | { kind: 'trace'; trace: SourceTrace }
  | { kind: 'check'; check: CheckRecord }
  | { kind: 'invoice'; invoice: InvoiceRecord }
  | null;

interface DetailPanelProps {
  item: DetailPanelItem;
  parties: Party[];
  checks: CheckRecord[];
  onClose: () => void;
  onChangeCheckStatus: (checkId: string, nextStatus: CheckStatus, endorsedToPartyId?: string) => Promise<void>;
  onSendReminder: (partyId: string, channel: 'sms' | 'bale' | 'eitaa', tone: 'ملایم' | 'رسمی' | 'قاطع', body: string) => Promise<void>;
  onConfirmDraft: (invoiceId: string) => Promise<void>;
  onReverseInvoice: (invoiceId: string) => Promise<void>;
}

export function DetailPanel({
  item,
  parties,
  checks,
  onClose,
  onChangeCheckStatus,
  onSendReminder,
  onConfirmDraft,
  onReverseInvoice,
}: DetailPanelProps) {
  const [endorsePartyId, setEndorsePartyId] = useState(parties.find((p) => p.type === 'supplier')?.id ?? parties[0]?.id ?? '');
  const today = todayIsoDate();

  return (
    <AnimatePresence>
      {item && (
        <>
          {/* Mobile backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-xs z-40 xl:hidden"
          />

          {/* Collapsible left-edge panel */}
          <motion.aside
            initial={{ x: -340, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -340, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            aria-label="جزئیات انتخاب‌شده"
            style={{ willChange: 'transform, opacity' }}
            className="mac-glass-window fixed top-0 left-0 bottom-0 w-full max-w-[360px] z-50 xl:static xl:w-[340px] xl:shrink-0 frosted-surface border-r border-[var(--border-hairline)] p-5 overflow-y-auto shadow-xl xl:shadow-none"
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-hairline)]">
              <div className="font-semibold text-sm flex items-center gap-2">
                <Info className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>
                  {item.kind === 'trace'
                    ? 'منبع و فرمول عدد'
                    : item.kind === 'check'
                      ? 'پرونده چک'
                      : 'جزئیات فاکتور'}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن پنل جزئیات"
                className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {item.kind === 'trace' && (
              <div className="space-y-4">
                <div className="text-base font-bold">{item.trace.label}</div>
                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1.5">
                  <div className="text-xs text-[var(--text-secondary)]">فرمول قطعی محاسبه:</div>
                  <div className="text-sm font-medium leading-relaxed">{item.trace.formula}</div>
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">جزئیات و اسناد پشتیبان:</div>
                  {item.trace.details.map((d, i) => (
                    <div key={i} className="text-sm p-2.5 rounded-xl bg-[var(--bg-canvas)]/70 tabular-nums">
                      {d}
                    </div>
                  ))}
                  {(item.trace.actorName || item.trace.timestampIso || item.trace.lineRef) && (
                    <div className="p-2.5 rounded-xl bg-[var(--brand-primary-soft)]/50 text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                      {item.trace.actorName && <div>ثبت‌کننده / بررسی‌کننده: {item.trace.actorName}</div>}
                      {item.trace.timestampIso && <div>زمان ثبت: {jalaliDateLabel(item.trace.timestampIso.slice(0, 10))}</div>}
                      {item.trace.lineRef && <div>مرجع ردیف / صفحه: {item.trace.lineRef}</div>}
                    </div>
                  )}
                  {item.trace.documentIds.length > 0 && (
                    <div className="text-xs text-[var(--text-secondary)] pt-2">
                      شناسه اسناد: {item.trace.documentIds.join('، ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {item.kind === 'check' && (() => {
              const c = item.check;
              const pSummary = computePartyBalances(parties, [], checks, [], today).find((p) => p.partyId === c.partyId);
              return (
                <div className="space-y-4">
                  <div>
                    <div className="text-lg font-bold">{c.partyName}</div>
                    <div className="text-2xl font-bold text-[var(--brand-primary)] mt-1 tabular-nums">
                      {formatToman(c.amountRial)}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                      سریال {toPersianDigits(c.serialNumber)} · {c.bankName} · سررسید {jalaliDateLabel(c.dueDateIso)}
                    </div>
                  </div>

                  {/* Customer Risk Ring */}
                  {pSummary && (
                    <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center gap-3">
                      <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
                        <svg className="w-12 h-12 -rotate-90" viewBox="0 0 36 36">
                          <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" className="text-black/10 dark:text-white/10" />
                          <circle
                            cx="18"
                            cy="18"
                            r="15"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeDasharray={`${pSummary.riskScore}, 100`}
                            className={
                              pSummary.riskLevel === 'بالا'
                                ? 'text-[var(--status-danger)]'
                                : pSummary.riskLevel === 'متوسط'
                                  ? 'text-[var(--status-warning)]'
                                  : 'text-[var(--status-success)]'
                            }
                          />
                        </svg>
                        <span className="absolute text-xs font-bold tabular-nums">{toPersianDigits(pSummary.riskScore)}</span>
                      </div>
                      <div className="text-xs">
                        <div className="font-semibold">امتیاز ریسک مشتری: {pSummary.riskLevel}</div>
                        <div className="text-[var(--text-secondary)] mt-0.5 tabular-nums">
                          چک برگشتی: {toPersianDigits(pSummary.bouncedChecksCount)} · تأخیر: {toPersianDigits(pSummary.maxOverdueDays)} روز
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] text-xs space-y-1 tabular-nums">
                    <div>شناسه صیاد (۱۶ رقم): {toPersianDigits(c.sayadId)}</div>
                    <div>وضعیت فعلی: {c.status}</div>
                    {c.endorsedToPartyName && <div>واگذار شده به: {c.endorsedToPartyName}</div>}
                  </div>

                  {/* Status Flow Actions */}
                  {(c.status === 'in_flow' || c.status === 'deposited' || c.status === 'bounced') && (
                    <div className="space-y-2 pt-2">
                      <div className="text-xs font-semibold text-[var(--text-secondary)]">تغییر وضعیت در چرخه چک:</div>
                      {c.status === 'in_flow' && (
                        <button
                          type="button"
                          onClick={() => onChangeCheckStatus(c.id, 'deposited')}
                          className="w-full min-h-[40px] rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
                        >
                          خواباندن چک به بانک
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onChangeCheckStatus(c.id, 'cleared')}
                        className="w-full min-h-[42px] rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                      >
                        تأیید وصول شدن چک ✓
                      </button>
                      {c.status !== 'bounced' && (
                        <button
                          type="button"
                          onClick={() => onChangeCheckStatus(c.id, 'bounced')}
                          className="w-full min-h-[40px] rounded-full border border-[var(--status-danger)] text-[var(--status-danger)] text-xs font-medium cursor-pointer"
                        >
                          ثبت برگشت خوردن چک
                        </button>
                      )}
                      {c.status === 'in_flow' && c.direction === 'receivable' && parties.length > 1 && (
                        <div className="p-3 rounded-xl bg-[var(--bg-canvas)] space-y-2">
                          <label className="text-xs font-medium">واگذاری (ظهرنویسی) به:</label>
                          <select
                            value={endorsePartyId}
                            onChange={(e) => setEndorsePartyId(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
                          >
                            {parties.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => onChangeCheckStatus(c.id, 'endorsed', endorsePartyId)}
                            className="w-full min-h-[38px] rounded-full bg-[var(--brand-gold)] text-white text-xs font-medium cursor-pointer"
                          >
                            ثبت واگذاری چک
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {c.direction === 'receivable' && (
                    <button
                      type="button"
                      onClick={() =>
                        onSendReminder(
                          c.partyId,
                          'sms',
                          'رسمی',
                          `با سلام، یادآوری سررسید چک شماره ${c.serialNumber} به مبلغ ${formatToman(
                            c.amountRial
                          )} در تاریخ ${jalaliDateLabel(c.dueDateIso)}.`
                        )
                      }
                      className="w-full min-h-[40px] rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-medium cursor-pointer"
                    >
                      ارسال یادآوری سررسید (پیامک)
                    </button>
                  )}
                </div>
              );
            })()}

            {item.kind === 'invoice' && (
              <div className="space-y-4">
                <div>
                  <div className="text-xs text-[var(--text-secondary)]">{item.invoice.number}</div>
                  <div className="text-lg font-bold mt-0.5">{item.invoice.partyName}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                    صدور: {jalaliDateLabel(item.invoice.issueDateIso)} · سررسید: {jalaliDateLabel(item.invoice.dueDateIso)}
                  </div>
                </div>

                <div className="space-y-2">
                  {item.invoice.lines.map((l, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-[var(--bg-canvas)] text-xs flex items-center justify-between tabular-nums">
                      <div>
                        <div className="font-medium">{l.description}</div>
                        <div className="text-[var(--text-secondary)]">
                          {toPersianDigits(l.qty)} {l.unit} × {formatToman(l.unitPriceRial)}
                        </div>
                      </div>
                      <div className="font-semibold">{formatToman(l.netRial)}</div>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-1 text-sm tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">جمع کل:</span>
                    <span className="font-bold text-[var(--brand-primary)]">{formatToman(item.invoice.grandTotalRial)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">پرداخت‌شده:</span>
                    <span>{formatToman(item.invoice.paidTotalRial)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">مانده نسیه:</span>
                    <span>{formatToman(item.invoice.remainingCreditRial)}</span>
                  </div>
                </div>

                {item.invoice.status === 'draft' && (
                  <button
                    type="button"
                    onClick={() => onConfirmDraft(item.invoice.id)}
                    className="w-full min-h-[42px] rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                  >
                    تأیید و ثبت قطعی
                  </button>
                )}
                {item.invoice.status === 'confirmed' && (
                  <button
                    type="button"
                    onClick={() => onReverseInvoice(item.invoice.id)}
                    className="w-full min-h-[40px] rounded-full border border-[var(--status-danger)] text-[var(--status-danger)] text-xs font-medium cursor-pointer"
                  >
                    برگردان سند (ثبت سند معکوس)
                  </button>
                )}
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

export interface AssistantDraftPreview {
  type: InvoiceType;
  partyId: string;
  partyName: string;
  issueDateIso: string;
  dueDateIso: string;
  paymentMode: 'cash' | 'bank' | 'credit' | 'check';
  computed: ComputedInvoice;
  providerName: string;
}

export function CommandDraftSheet({
  open,
  draft,
  clarifyingQuestion,
  queryMessage,
  onClose,
  onConfirm,
  onInspectTrace,
}: {
  open: boolean;
  draft: AssistantDraftPreview | null;
  clarifyingQuestion: string | null;
  queryMessage: string | null;
  onClose: () => void;
  onConfirm: (draft: AssistantDraftPreview, asDraftOnly: boolean) => Promise<void>;
  onInspectTrace: (trace: SourceTrace) => void;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            style={{ willChange: 'transform, opacity' }}
            className="mac-glass-window fixed bottom-0 left-0 right-0 sm:max-w-xl sm:mx-auto sm:bottom-6 sm:rounded-3xl rounded-t-3xl frosted-surface border border-[var(--border-hairline)] p-5 z-50 shadow-2xl"
          >
            <div className="w-10 h-1.5 bg-black/15 dark:bg-white/20 rounded-full mx-auto mb-4 sm:hidden" />

            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)]">
                  پیش‌نویس دستیار
                </span>
                {draft && <span className="text-xs text-[var(--text-secondary)]">{draft.providerName}</span>}
              </div>
              <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {clarifyingQuestion && (
              <div className="space-y-3 py-2">
                <div className="text-base font-semibold">{clarifyingQuestion}</div>
                <p className="text-xs text-[var(--text-secondary)]">
                  دستیار برای حفظ دقت حسابداری، در موارد مبهم حدس نمی‌زند. دستور را کامل‌تر در نوار پایین بنویسید.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-sm font-medium cursor-pointer"
                >
                  متوجه شدم
                </button>
              </div>
            )}

            {queryMessage && (
              <div className="space-y-3 py-2">
                <div className="text-base font-bold text-[var(--brand-primary)]">{queryMessage}</div>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-sm font-medium cursor-pointer"
                >
                  بستن
                </button>
              </div>
            )}

            {draft && (
              <div className="space-y-4">
                <div>
                  <div className="text-lg font-bold">
                    {draft.type === 'sale' ? 'پیش‌نویس فاکتور فروش' : 'پیش‌نویس فاکتور خرید'} — {draft.partyName}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                    صدور: {jalaliDateLabel(draft.issueDateIso)} · سررسید: {jalaliDateLabel(draft.dueDateIso)}
                  </div>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {draft.computed.lines.map((l, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-[var(--bg-canvas)] flex justify-between items-center text-sm tabular-nums">
                      <div>
                        <div className="font-medium">{l.description}</div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {toPersianDigits(l.qty)} {l.unit} × {formatToman(l.unitPriceRial)}
                        </div>
                      </div>
                      <div className="font-semibold">{formatToman(l.netRial)}</div>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">جمع کل (موتور قطعی):</span>
                    <SourceTraceButton trace={draft.computed.trace} onInspect={onInspectTrace} />
                  </div>
                  <span className="text-lg font-bold text-[var(--brand-primary)] tabular-nums">
                    {formatToman(draft.computed.grandTotalRial)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onConfirm(draft, false);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="flex-1 min-h-[44px] rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold cursor-pointer"
                  >
                    {busy ? 'در حال ثبت...' : 'تأیید و ثبت'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onConfirm(draft, true);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="min-h-[44px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
                  >
                    ذخیره به‌عنوان پیش‌نویس
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-full text-xs font-medium text-[var(--status-danger)] cursor-pointer"
                  >
                    لغو
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

export interface CheckPrefill {
  partyId?: string;
  partyName?: string;
  partyConfidence?: number;
  sayadId?: string;
  sayadConfidence?: number;
  serialNumber?: string;
  bankName?: string;
  amountRial?: number;
  amountConfidence?: number;
  dueDateIso?: string;
  dateConfidence?: number;
  providerName?: string;
}

export type QuickModalKind =
  | 'sale'
  | 'purchase'
  | 'sale_return'
  | 'purchase_return'
  | 'check'
  | 'expense'
  | 'party'
  | 'settlement'
  | 'product'
  | 'help'
  | null;

export function QuickActionModal({
  modalType,
  parties,
  products,
  initialPartyId,
  prefillCheck,
  currentLiquidRial = 0,
  onClose,
  onSubmitInvoice,
  onSubmitCheck,
  onSubmitExpense,
  onSubmitParty,
  onSubmitSettlement,
  onSubmitProduct,
  onRestartOnboarding,
}: {
  modalType: QuickModalKind;
  parties: Party[];
  products: Product[];
  initialPartyId?: string;
  prefillCheck?: CheckPrefill | null;
  currentLiquidRial?: number;
  onClose: () => void;
  onSubmitInvoice: (payload: Record<string, unknown>) => Promise<void>;
  onSubmitCheck: (payload: Record<string, unknown>) => Promise<void>;
  onSubmitExpense: (payload: Record<string, unknown>) => Promise<void>;
  onSubmitParty: (payload: Record<string, unknown>) => Promise<void>;
  onSubmitSettlement?: (payload: Record<string, unknown>) => Promise<void>;
  onSubmitProduct?: (payload: Record<string, unknown>) => Promise<void>;
  onRestartOnboarding?: () => void;
}) {
  const today = todayIsoDate();
  const [partyId, setPartyId] = useState(initialPartyId || parties[0]?.id || '');
  const [dueDays, setDueDays] = useState(30);
  const [paymentMode, setPaymentMode] = useState<'credit' | 'cash' | 'bank' | 'check'>('credit');
  const [discountToman, setDiscountToman] = useState(0);
  const [lines, setLines] = useState<Array<{ productId?: string; description: string; qty: number; unit: string; unitPriceToman: number }>>([
    products[0]
      ? {
          productId: products[0].id,
          description: products[0].name,
          qty: 1,
          unit: products[0].unit,
          unitPriceToman: rialToToman(products[0].unitPriceRial),
        }
      : { description: 'کالای نمونه', qty: 1, unit: 'عدد', unitPriceToman: 100_000 },
  ]);

  // Check state
  const [sayadId, setSayadId] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [bankName, setBankName] = useState('بانک ملت');
  const [checkAmountToman, setCheckAmountToman] = useState(5_000_000);
  const [checkDueDays, setCheckDueDays] = useState(30);

  // Expense state
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('حمل‌ونقل');
  const [expAmountToman, setExpAmountToman] = useState(500_000);
  const [expSource, setExpSource] = useState<'cash' | 'bank'>('cash');

  // Party state
  const [newPartyName, setNewPartyName] = useState('');
  const [newPartyType, setNewPartyType] = useState<'customer' | 'supplier'>('customer');
  const [newPartyPhone, setNewPartyPhone] = useState('');

  // Settlement state
  const [settleDirection, setSettleDirection] = useState<'receive' | 'pay'>('receive');
  const [settleChannel, setSettleChannel] = useState<'cash' | 'bank'>('bank');
  const [settleAmountToman, setSettleAmountToman] = useState(1_000_000);
  const [settleNotes, setSettleNotes] = useState('');

  // Product state
  const [prodName, setProdName] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodUnit, setProdUnit] = useState('عدد');
  const [prodPriceToman, setProdPriceToman] = useState(100_000);
  const [prodCostToman, setProdCostToman] = useState(80_000);
  const [prodStock, setProdStock] = useState(10);
  const [prodMinStock, setProdMinStock] = useState(5);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (initialPartyId) {
      setPartyId(initialPartyId);
      const targetParty = parties.find((p) => p.id === initialPartyId);
      if (targetParty) {
        setSettleDirection(targetParty.type === 'supplier' ? 'pay' : 'receive');
      }
    } else if (!partyId && parties[0]?.id) {
      setPartyId(parties[0].id);
    }
  }, [modalType, initialPartyId, parties, partyId]);

  useEffect(() => {
    if (modalType === 'check' && prefillCheck) {
      if (prefillCheck.partyId) setPartyId(prefillCheck.partyId);
      if (prefillCheck.sayadId) setSayadId(prefillCheck.sayadId);
      if (prefillCheck.serialNumber) setSerialNumber(prefillCheck.serialNumber);
      if (prefillCheck.bankName) setBankName(prefillCheck.bankName);
      if (prefillCheck.amountRial && prefillCheck.amountRial > 0) {
        setCheckAmountToman(rialToToman(prefillCheck.amountRial));
      }
      if (prefillCheck.dueDateIso) {
        const diff = diffDaysIso(today, prefillCheck.dueDateIso);
        setCheckDueDays(Math.max(0, diff));
      }
    }
  }, [modalType, prefillCheck, today]);

  useEffect(() => {
    if (!modalType) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalType, onClose]);

  if (!modalType) return null;

  const isInvoiceModal =
    modalType === 'sale' ||
    modalType === 'purchase' ||
    modalType === 'sale_return' ||
    modalType === 'purchase_return';

  let invPreview: ComputedInvoice | null = null;
  let impactSim: ReturnType<typeof simulateInvoiceImpact> | null = null;
  if (isInvoiceModal) {
    try {
      const rialLines = lines.map((l) => ({
        productId: l.productId,
        description: l.description,
        qty: Math.max(1, l.qty),
        unit: l.unit,
        unitPriceRial: tomanToRial(Math.max(0, Math.trunc(l.unitPriceToman))),
      }));
      const rawSubtotal = rialLines.reduce((s, l) => s + l.qty * l.unitPriceRial, 0);
      const discRial = Math.min(rawSubtotal, tomanToRial(Math.max(0, Math.trunc(discountToman))));
      const netTotal = Math.max(0, rawSubtotal - discRial);
      invPreview = computeInvoiceTotals({
        type: modalType,
        partyId,
        issueDateIso: today,
        dueDateIso: addDaysIso(today, dueDays),
        lines: rialLines,
        invoiceDiscountRial: discRial,
        paidCashRial: paymentMode === 'cash' ? netTotal : 0,
        paidBankRial: paymentMode === 'bank' ? netTotal : 0,
        paidCheckRial: paymentMode === 'check' ? netTotal : 0,
      });
      impactSim = simulateInvoiceImpact({
        type: modalType,
        lines: rialLines,
        products,
        discountRial: discRial,
        paymentMode,
        dueDays,
        currentLiquidRial,
      });
    } catch {
      invPreview = null;
      impactSim = null;
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div onClick={onClose} className="fixed inset-0 bg-black/45 backdrop-blur-xs" />
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        className="relative w-full max-w-lg frosted-surface border border-[var(--border-hairline)] sm:rounded-3xl rounded-t-3xl p-5 z-10 max-h-[88vh] overflow-y-auto shadow-2xl"
      >
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-hairline)]">
          <h2 className="text-lg font-bold">
            {modalType === 'sale' && 'ثبت فاکتور فروش جدید'}
            {modalType === 'purchase' && 'ثبت فاکتور خرید جدید'}
            {modalType === 'sale_return' && 'ثبت برگشت از فروش'}
            {modalType === 'purchase_return' && 'ثبت برگشت از خرید'}
            {modalType === 'check' && (prefillCheck ? 'تأیید چک استخراج‌شده از عکس' : 'ثبت دریافت چک صیادی')}
            {modalType === 'expense' && 'ثبت هزینه جدید'}
            {modalType === 'party' && 'افزودن مشتری / تأمین‌کننده'}
            {modalType === 'settlement' && 'ثبت دریافت یا پرداخت وجه (تسویه)'}
            {modalType === 'product' && 'تعریف کالای جدید در انبار'}
            {modalType === 'help' && 'راهنمای بریس (Beris) و میانبرها'}
          </h2>
          <button type="button" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mb-3 p-3 rounded-xl bg-red-500/10 text-[var(--status-danger)] text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isInvoiceModal && (
          <div className="space-y-4">
            {parties.length === 0 ? (
              <p className="text-sm text-[var(--status-warning)]">
                ابتدا یک مشتری یا تأمین‌کننده ثبت کنید.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-[var(--text-secondary)]">طرف‌حساب</label>
                    <select
                      value={partyId}
                      onChange={(e) => setPartyId(e.target.value)}
                      className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      {parties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-[var(--text-secondary)]">نحوه تسویه</label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value as 'credit' | 'cash' | 'bank' | 'check')}
                      className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      <option value="credit">نسیه ({toPersianDigits(dueDays)} روزه)</option>
                      <option value="check">چک صیادی ({toPersianDigits(dueDays)} روزه)</option>
                      <option value="cash">نقدی (صندوق)</option>
                      <option value="bank">کارت‌خوان / انتقال بانکی</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(paymentMode === 'credit' || paymentMode === 'check') && (
                    <div>
                      <label className="text-xs text-[var(--text-secondary)]">مهلت تسویه / سررسید چک (روز)</label>
                      <input
                        type="number"
                        min={1}
                        value={dueDays}
                        onChange={(e) => setDueDays(Math.max(1, parseInt(e.target.value || '30', 10)))}
                        className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                      />
                    </div>
                  )}
                  <div>
                    <label className="text-xs text-[var(--text-secondary)]">تخفیف کل فاکتور (تومان)</label>
                    <input
                      type="number"
                      min={0}
                      value={discountToman}
                      onChange={(e) => setDiscountToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                      className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-secondary)]">اقلام فاکتور</span>
                    <button
                      type="button"
                      onClick={() =>
                        setLines([
                          ...lines,
                          products[0]
                            ? {
                                productId: products[0].id,
                                description: products[0].name,
                                qty: 1,
                                unit: products[0].unit,
                                unitPriceToman: rialToToman(products[0].unitPriceRial),
                              }
                            : { description: 'کالا', qty: 1, unit: 'عدد', unitPriceToman: 100_000 },
                        ])
                      }
                      className="text-xs text-[var(--brand-primary)] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>افزودن ردیف</span>
                    </button>
                  </div>

                  {lines.map((l, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-[var(--bg-canvas)] space-y-2">
                      <div className="flex items-center gap-2">
                        {products.length > 0 && (
                          <select
                            value={l.productId ?? ''}
                            onChange={(e) => {
                              const pr = products.find((p) => p.id === e.target.value);
                              if (!pr) return;
                              const next = [...lines];
                              next[idx] = {
                                ...l,
                                productId: pr.id,
                                description: pr.name,
                                unit: pr.unit,
                                unitPriceToman: rialToToman(
                                  modalType === 'purchase' ? pr.costPriceRial : pr.unitPriceRial
                                ),
                              };
                              setLines(next);
                            }}
                            className="flex-1 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
                          >
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        )}
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                            className="p-1.5 text-[var(--status-danger)] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] text-[var(--text-secondary)]">تعداد ({l.unit})</label>
                          <input
                            type="number"
                            min={1}
                            value={l.qty}
                            onChange={(e) => {
                              const next = [...lines];
                              next[idx] = { ...l, qty: Math.max(1, parseInt(e.target.value || '1', 10)) };
                              setLines(next);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-[var(--text-secondary)]">فی واحد (تومان)</label>
                          <input
                            type="number"
                            min={0}
                            value={l.unitPriceToman}
                            onChange={(e) => {
                              const next = [...lines];
                              next[idx] = { ...l, unitPriceToman: Math.max(0, parseInt(e.target.value || '0', 10)) };
                              setLines(next);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {invPreview && (
                  <div className="space-y-2.5">
                    <div className="p-3.5 rounded-2xl bg-[var(--brand-primary-soft)]/60 flex items-center justify-between">
                      <span className="text-xs font-medium">جمع قطعی فاکتور:</span>
                      <span className="text-base font-bold text-[var(--brand-primary)] tabular-nums">
                        {formatToman(invPreview.grandTotalRial)}
                      </span>
                    </div>

                    {impactSim && (
                      <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-xs">
                        <div className="font-semibold text-[var(--text-primary)]">
                          شبیه‌ساز لحظه‌ای اثر روی نقدینگی و سود
                        </div>
                        <div className="grid grid-cols-2 gap-2 tabular-nums">
                          <div>
                            <div className="text-[var(--text-secondary)]">تغییر نقدینگی فوری</div>
                            <div className={impactSim.liquidDeltaNowRial >= 0 ? 'font-bold text-[var(--status-success)]' : 'font-bold text-[var(--status-danger)]'}>
                              {impactSim.liquidDeltaNowRial >= 0 ? '+' : ''}
                              {formatToman(impactSim.liquidDeltaNowRial)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[var(--text-secondary)]">مطالبه/تعهد آتی</div>
                            <div className="font-bold text-[var(--text-primary)]">
                              {formatToman(Math.abs(impactSim.deferredReceivableRial))}
                            </div>
                          </div>
                          {modalType === 'sale' && (
                            <>
                              <div>
                                <div className="text-[var(--text-secondary)]">سود ناخالص برآوردی</div>
                                <div className={impactSim.marginWarning ? 'font-bold text-[var(--status-warning)]' : 'font-bold text-[var(--status-success)]'}>
                                  {formatToman(impactSim.grossProfitRial)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[var(--text-secondary)]">حاشیه سود (قبل ← بعد)</div>
                                <div className={impactSim.marginWarning ? 'font-bold text-[var(--status-warning)]' : 'font-bold text-[var(--text-primary)]'}>
                                  {toPersianDigits(impactSim.marginBeforeDiscountPct)}٪ ← {toPersianDigits(impactSim.grossMarginPct)}٪
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                        {impactSim.alternativeSuggestionFa && (
                          <div className="p-2.5 rounded-xl bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-[11px] leading-relaxed">
                            {impactSim.alternativeSuggestionFa}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busy || !invPreview}
                    onClick={async () => {
                      setError(null);
                      setBusy(true);
                      try {
                        const rialLines = lines.map((l) => ({
                          productId: l.productId,
                          description: l.description,
                          qty: l.qty,
                          unit: l.unit,
                          unitPriceRial: tomanToRial(l.unitPriceToman),
                        }));
                        const totalRial = invPreview?.grandTotalRial ?? 0;
                        await onSubmitInvoice({
                          type: modalType,
                          partyId,
                          issueDateIso: today,
                          dueDateIso: addDaysIso(today, paymentMode === 'credit' || paymentMode === 'check' ? dueDays : 0),
                          lines: rialLines,
                          invoiceDiscountRial: invPreview?.invoiceDiscountRial ?? 0,
                          paidCashRial: paymentMode === 'cash' ? totalRial : 0,
                          paidBankRial: paymentMode === 'bank' ? totalRial : 0,
                          paidCheckRial: paymentMode === 'check' ? totalRial : 0,
                          confirmNow: true,
                        });
                        onClose();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'خطا');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="flex-1 min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
                  >
                    {busy ? 'در حال ثبت...' : 'تأیید و ثبت قطعی'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {modalType === 'check' && (
          <div className="space-y-3">
            {prefillCheck && (
              <div className="p-3 rounded-xl bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs space-y-1">
                <div className="font-semibold">
                  مشخصات این چک از تصویر استخراج شد — لطفاً پیش از ثبت قطعی بررسی و تأیید کنید:
                </div>
                <div className="text-[11px] opacity-90 tabular-nums">
                  اطمینان مبلغ: {toPersianDigits(Math.round((prefillCheck.amountConfidence ?? 0.7) * 100))}٪ · اطمینان صیاد:{' '}
                  {toPersianDigits(Math.round((prefillCheck.sayadConfidence ?? 0.7) * 100))}٪
                </div>
              </div>
            )}
            <div>
              <label className="text-xs text-[var(--text-secondary)]">صادرکننده چک (مشتری)</label>
              <select
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
              >
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شناسه صیاد (۱۶ رقم)</label>
                <input
                  type="text"
                  maxLength={16}
                  value={sayadId}
                  onChange={(e) => setSayadId(e.target.value)}
                  placeholder="4059123456789012"
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شماره سریال چک</label>
                <input
                  type="text"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="۸۷۶۵۴۳"
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نام بانک</label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">مبلغ (تومان)</label>
                <input
                  type="number"
                  value={checkAmountToman}
                  onChange={(e) => setCheckAmountToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-[var(--text-secondary)]">تعداد روز تا سررسید</label>
              <input
                type="number"
                min={0}
                value={checkDueDays}
                onChange={(e) => setCheckDueDays(Math.max(0, parseInt(e.target.value || '0', 10)))}
                className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
              />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setError(null);
                const sCheck = validateSayadId(sayadId);
                if (!sCheck.valid) {
                  setError(sCheck.message ?? 'شناسه صیاد نامعتبر است.');
                  return;
                }
                setBusy(true);
                try {
                  await onSubmitCheck({
                    direction: 'receivable',
                    partyId,
                    sayadId: sCheck.normalized,
                    serialNumber: serialNumber || '۰۰۰۰۰۱',
                    bankName,
                    amountRial: tomanToRial(checkAmountToman),
                    issueDateIso: today,
                    dueDateIso: addDaysIso(today, checkDueDays),
                  });
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'خطا');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              {busy ? 'در حال ثبت...' : 'تأیید و ثبت چک'}
            </button>
          </div>
        )}

        {modalType === 'expense' && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-[var(--text-secondary)]">شرح هزینه</label>
              <input
                type="text"
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="مثلاً کرایه بار، قبض برق، بسته‌بندی"
                className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">مبلغ (تومان)</label>
                <input
                  type="number"
                  value={expAmountToman}
                  onChange={(e) => setExpAmountToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">پرداخت از</label>
                <select
                  value={expSource}
                  onChange={(e) => setExpSource(e.target.value as 'cash' | 'bank')}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="cash">صندوق (نقد)</option>
                  <option value="bank">حساب بانکی</option>
                </select>
              </div>
            </div>
            <button
              type="button"
              disabled={busy || !expTitle.trim()}
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  await onSubmitExpense({
                    title: expTitle.trim(),
                    category: expCategory,
                    amountRial: tomanToRial(expAmountToman),
                    paymentSource: expSource,
                    dateIso: today,
                  });
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'خطا');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              تأیید و ثبت هزینه
            </button>
          </div>
        )}

        {modalType === 'party' && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-[var(--text-secondary)]">نام کامل یا عنوان فروشگاه</label>
              <input
                type="text"
                value={newPartyName}
                onChange={(e) => setNewPartyName(e.target.value)}
                placeholder="مثلاً آقای احمدی (پخش شرق)"
                className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نوع طرف‌حساب</label>
                <select
                  value={newPartyType}
                  onChange={(e) => setNewPartyType(e.target.value as 'customer' | 'supplier')}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="customer">مشتری</option>
                  <option value="supplier">تأمین‌کننده</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شماره تماس</label>
                <input
                  type="text"
                  value={newPartyPhone}
                  onChange={(e) => setNewPartyPhone(e.target.value)}
                  placeholder="0912..."
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={busy || newPartyName.trim().length < 2}
              onClick={async () => {
                setBusy(true);
                try {
                  await onSubmitParty({
                    name: newPartyName.trim(),
                    type: newPartyType,
                    phone: newPartyPhone.trim(),
                  });
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'خطا');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              ذخیره طرف‌حساب
            </button>
          </div>
        )}

        {modalType === 'settlement' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">طرف‌حساب</label>
                <select
                  value={partyId}
                  onChange={(e) => setPartyId(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نوع تراکنش</label>
                <select
                  value={settleDirection}
                  onChange={(e) => setSettleDirection(e.target.value as 'receive' | 'pay')}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="receive">دریافت وجه از مشتری (کاهش بدهی)</option>
                  <option value="pay">پرداخت وجه به تأمین‌کننده</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">مبلغ (تومان)</label>
                <input
                  type="number"
                  min={1}
                  value={settleAmountToman}
                  onChange={(e) => setSettleAmountToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">حساب دریافت / پرداخت</label>
                <select
                  value={settleChannel}
                  onChange={(e) => setSettleChannel(e.target.value as 'cash' | 'bank')}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="bank">حساب بانکی / کارت‌خوان</option>
                  <option value="cash">صندوق (نقد)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs text-[var(--text-secondary)]">توضیح (اختیاری)</label>
              <input
                type="text"
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                placeholder="مثلاً واریز کارت به کارت بابت تسویه فاکتور"
                className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
              />
            </div>

            <button
              type="button"
              disabled={busy || !partyId || settleAmountToman <= 0 || !onSubmitSettlement}
              onClick={async () => {
                if (!onSubmitSettlement) return;
                setError(null);
                setBusy(true);
                try {
                  await onSubmitSettlement({
                    partyId,
                    direction: settleDirection,
                    channel: settleChannel,
                    amountRial: tomanToRial(settleAmountToman),
                    dateIso: today,
                    notes: settleNotes.trim(),
                  });
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'خطا');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              {busy ? 'در حال ثبت...' : 'تأیید و صدور سند تسویه'}
            </button>
          </div>
        )}

        {modalType === 'product' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">نام کالا</label>
                <input
                  type="text"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="مثلاً پنیر خامه‌ای ۲۰۰ گرمی"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">کد کالا / بارکد (اختیاری)</label>
                <input
                  type="text"
                  value={prodSku}
                  onChange={(e) => setProdSku(e.target.value)}
                  placeholder="مثلاً D-106"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">واحد</label>
                <input
                  type="text"
                  value={prodUnit}
                  onChange={(e) => setProdUnit(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">فی فروش (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={prodPriceToman}
                  onChange={(e) => setProdPriceToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">فی خرید (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={prodCostToman}
                  onChange={(e) => setProdCostToman(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">موجودی اولیه</label>
                <input
                  type="number"
                  min={0}
                  value={prodStock}
                  onChange={(e) => setProdStock(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">حداقل هشدار کسری</label>
                <input
                  type="number"
                  min={0}
                  value={prodMinStock}
                  onChange={(e) => setProdMinStock(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm tabular-nums"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={busy || prodName.trim().length < 2 || !onSubmitProduct}
              onClick={async () => {
                if (!onSubmitProduct) return;
                setError(null);
                setBusy(true);
                try {
                  await onSubmitProduct({
                    name: prodName.trim(),
                    sku: prodSku.trim(),
                    unit: prodUnit.trim() || 'عدد',
                    unitPriceRial: tomanToRial(prodPriceToman),
                    costPriceRial: tomanToRial(prodCostToman),
                    stockQty: prodStock,
                    minStockThreshold: prodMinStock,
                  });
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'خطا');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              {busy ? 'در حال ثبت...' : 'افزودن کالا به انبار'}
            </button>
          </div>
        )}

        {modalType === 'help' && (
          <div className="space-y-4 text-sm leading-relaxed text-[var(--text-secondary)]">
            <div className="p-3.5 rounded-2xl bg-[var(--brand-primary-soft)]/60 border border-[var(--brand-primary)]/15 text-[var(--text-primary)] space-y-1">
              <div className="font-bold text-sm text-[var(--brand-primary)]">
                بریس (Beris) · دستیار هوشمند کسب‌وکار شما
              </div>
              <p className="text-xs leading-6">
                شما داده وارد نمی‌کنید؛ عکس یا جمله‌تان را به «دستیار» می‌دهید، پیش‌نویس آماده می‌شود و با یک «تأیید و ثبت» همه‌چیز در حسابداری و انبار می‌نشیند.
              </p>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5 text-[var(--text-primary)]">
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] mt-0.5 shrink-0" />
                <span>
                  <strong>موتور حسابداری قطعی:</strong> دستیار هوشمند هرگز عدد، جمع کل یا مانده حساب را محاسبه نمی‌کند؛ همه ارقام با عدد صحیح ریال در موتور حسابداری محاسبه می‌شوند.
                </span>
              </div>
              <div className="flex items-start gap-2.5 text-[var(--text-primary)]">
                <CreditCard className="w-4 h-4 text-[var(--brand-primary)] mt-0.5 shrink-0" />
                <span>
                  <strong>مثال‌های فرمان سریع یا صوتی:</strong> «به کلینیک پارسیان ۱۰ جعبه دستکش لاتکس نسیه یک‌ماهه بفروش»، «کرایه پیک ۲۵۰ هزار تومان»، «مانده حساب آقای رضایی چقدره؟».
                </span>
              </div>
              <div className="flex items-start gap-2.5 text-[var(--text-primary)]">
                <Info className="w-4 h-4 text-[var(--brand-gold)] mt-0.5 shrink-0" />
                <span>
                  <strong>شفافیت و برگردان:</strong> کنار هر عدد دکمه «منبع» فرمول و اسناد پشت آن را نشان می‌دهد و هر سند قطعی با یک کلیک «برگردان» (سند معکوس حسابداری) برمی‌گردد.
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-xs">
              <div className="font-bold text-[var(--text-primary)]">میانبرهای صفحه کلید و حرکت سریع</div>
              <div className="flex items-center justify-between">
                <span>جست‌وجوی سریع و دستور همه‌جانبه</span>
                <kbd className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono text-[11px] text-[var(--text-primary)]">
                  Ctrl + K
                </kbd>
              </div>
              <div className="flex items-center justify-between">
                <span>بستن پنجره یا منوی باز</span>
                <kbd className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono text-[11px] text-[var(--text-primary)]">
                  Esc
                </kbd>
              </div>
            </div>

            {onRestartOnboarding && (
              <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs">می‌خواهید فایل اکسل یا عکس فاکتورهای قبلی را وارد کنید؟</span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRestartOnboarding();
                  }}
                  className="min-h-[40px] px-4 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
                >
                  شروع دوباره‌ی راه‌اندازی
                </button>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}
