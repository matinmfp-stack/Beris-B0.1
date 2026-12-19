import { useEffect, useState } from 'react';
import {
  Banknote,
  Building2,
  CalendarCheck,
  Edit3,
  GitMerge,
  History,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import { analyzeSupplierPriceHistory, computeCustomerLtv, computePartyBalances, findDuplicateParties } from '../engine/accounting.ts';
import { computeCustomerDossierMetrics, computeSupplierDossierMetrics } from '../engine/catalog.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, tomanToRial } from '../engine/money.ts';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import type {
  CheckRecord,
  InteractionMessage,
  InvoiceRecord,
  JournalEntry,
  Party,
  PartyActivity,
  PartyActivityType,
  PaymentPromise,
  Product,
  ProductSupplierLink,
  SourceTrace,
} from '../engine/types.ts';
import { SourceTraceButton } from './SourceTraceButton.tsx';

interface PartiesViewProps {
  parties: Party[];
  invoices: InvoiceRecord[];
  checks: CheckRecord[];
  journalEntries: JournalEntry[];
  messages: InteractionMessage[];
  paymentPromises?: PaymentPromise[];
  products?: Product[];
  productSuppliers?: ProductSupplierLink[];
  partyActivities?: PartyActivity[];
  initialSelectedPartyId?: string | null;
  onClearInitialParty?: () => void;
  searchQuery: string;
  onInspectTrace: (trace: SourceTrace) => void;
  onOpenNewParty: () => void;
  onEditParty?: (party: Party) => void;
  onOpenSettlement: (partyId: string) => void;
  onSendMessage: (partyId: string, channel: 'sms' | 'bale' | 'eitaa', tone: 'ملایم' | 'رسمی' | 'قاطع', body: string) => Promise<void>;
  onMergeDuplicate?: (primaryPartyId: string, duplicatePartyId: string) => Promise<void>;
  onCreatePromise?: (payload: {
    partyId: string;
    promisedDateIso: string;
    amountRial: number;
    notes?: string;
  }) => Promise<void>;
  onUpdatePromiseStatus?: (promiseId: string, status: 'kept' | 'broken' | 'open') => Promise<void>;
  onLogActivity?: (
    partyId: string,
    payload: {
      activityType: PartyActivityType;
      title: string;
      notes?: string;
      dateIso: string;
      nextFollowUpIso?: string;
    }
  ) => Promise<void>;
  onOpenProductDetail?: (productId: string) => void;
}

const GROUP_LABELS: Record<string, string> = {
  hospital: 'بیمارستان',
  clinic: 'درمانگاه / کلینیک',
  pharmacy: 'داروخانه',
  doctor_office: 'مطب / پزشک',
  distributor: 'شرکت پخش',
  wholesale: 'عمده‌فروش',
  retail: 'فروشگاه / خرد',
};

const TIER_LABELS: Record<string, string> = {
  standard: 'استاندارد',
  wholesale: 'عمده / همکار',
  institutional: 'بیمارستانی / سازمانی',
  vip: 'ویژه (VIP)',
};

const ACTIVITY_LABELS: Record<PartyActivityType, string> = {
  call: 'تماس تلفنی',
  visit: 'بازدید حضوری / ویزیت',
  complaint: 'شکایت / نارضایتی',
  return_note: 'یادداشت مرجوعی',
  buyer_note: 'یادداشت تدارکات / خرید',
  follow_up: 'پیگیری دوره‌ای',
};

export function PartiesView({
  parties,
  invoices,
  checks,
  journalEntries,
  messages,
  paymentPromises = [],
  products = [],
  productSuppliers = [],
  partyActivities = [],
  initialSelectedPartyId,
  onClearInitialParty,
  searchQuery,
  onInspectTrace,
  onOpenNewParty,
  onEditParty,
  onOpenSettlement,
  onSendMessage,
  onMergeDuplicate,
  onCreatePromise,
  onUpdatePromiseStatus,
  onLogActivity,
  onOpenProductDetail,
}: PartiesViewProps) {
  const [tab, setTab] = useState<'customer' | 'supplier' | 'all'>('customer');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [selectedPartyId, setSelectedPartyId] = useState<string>(initialSelectedPartyId || parties[0]?.id || '');
  const [profileTab, setProfileTab] = useState<
    'summary' | 'activities' | 'invoices' | 'checks' | 'promises' | 'messages'
  >('summary');
  const [tone, setTone] = useState<'ملایم' | 'رسمی' | 'قاطع'>('رسمی');
  const [channel, setChannel] = useState<'sms' | 'bale' | 'eitaa'>('sms');
  const [customBody, setCustomBody] = useState<string>('');
  const [promiseDate, setPromiseDate] = useState(todayIsoDate());
  const [promiseAmountToman, setPromiseAmountToman] = useState('');
  const [promiseNotes, setPromiseNotes] = useState('');
  const [mergeBusy, setMergeBusy] = useState(false);

  // Activity Log Form
  const [actType, setActType] = useState<PartyActivityType>('call');
  const [actTitle, setActTitle] = useState('');
  const [actNotes, setActNotes] = useState('');
  const [actNextDate, setActNextDate] = useState('');
  const [actBusy, setActBusy] = useState(false);

  useEffect(() => {
    if (!initialSelectedPartyId) return;
    const found = parties.find((p) => p.id === initialSelectedPartyId);
    if (found) {
      if (found.type === 'supplier') setTab('supplier');
      else if (found.type === 'customer') setTab('customer');
      else setTab('all');
      setSelectedPartyId(found.id);
      onClearInitialParty?.();
    }
  }, [initialSelectedPartyId, parties, onClearInitialParty]);

  const today = todayIsoDate();
  const summaries = computePartyBalances(parties, invoices, checks, journalEntries, today);
  const duplicates = findDuplicateParties(parties);
  const ltvList = computeCustomerLtv(parties, invoices);
  const allPriceHistory = analyzeSupplierPriceHistory(invoices, products);

  const filteredParties = parties.filter((p) => {
    if (tab === 'customer' && p.type === 'supplier') return false;
    if (tab === 'supplier' && p.type === 'customer') return false;
    if (groupFilter !== 'all' && (p.customerGroup ?? p.organizationType ?? 'retail') !== groupFilter) return false;
    if (searchQuery) {
      const hay = [p.name, p.phone, p.city ?? '', p.contactPerson ?? ''].join(' ');
      if (!persianMatch(hay, searchQuery)) return false;
    }
    return true;
  });

  const activeParty =
    filteredParties.find((p) => p.id === selectedPartyId) ?? filteredParties[0] ?? parties[0];
  const activeSummary = activeParty ? summaries.find((s) => s.partyId === activeParty.id) : undefined;
  const activeLtv = activeParty ? ltvList.find((l) => l.partyId === activeParty.id) : undefined;

  const isSupplierProfile = activeParty ? activeParty.type === 'supplier' || activeParty.type === 'both' : false;
  const isCustomerProfile = activeParty ? activeParty.type === 'customer' || activeParty.type === 'both' : false;

  const customerMetrics = activeParty && isCustomerProfile ? computeCustomerDossierMetrics(activeParty.id, invoices) : null;
  const supplierMetrics =
    activeParty && isSupplierProfile ? computeSupplierDossierMetrics(activeParty.id, invoices, productSuppliers) : null;

  const buildToneTemplate = (p: Party, balanceRial: number, selectedTone: 'ملایم' | 'رسمی' | 'قاطع') => {
    const amt = formatToman(Math.abs(balanceRial));
    if (selectedTone === 'ملایم') {
      return `${p.name} عزیز، سلام و وقت بخیر. خواستم یادآوری کنم مانده حساب شما مبلغ ${amt} است. هر زمان امکان داشت هماهنگ بفرمایید. ممنون.`;
    }
    if (selectedTone === 'قاطع') {
      return `${p.name} محترم، با توجه به سررسید گذشته مانده حساب به مبلغ ${amt}، خواهشمند است حداکثر ظرف ۴۸ ساعت نسبت به تسویه یا اعلام وضعیت چک اقدام فرمایید.`;
    }
    return `${p.name} گرامی، با سلام. بدین‌وسیله یادآوری می‌گردد مانده حساب فعلی شما مبلغ ${amt} می‌باشد. لطفاً جهت هماهنگی تسویه اطلاع دهید.`;
  };

  const partyInvoices = activeParty ? invoices.filter((i) => i.partyId === activeParty.id) : [];
  const partyChecks = activeParty ? checks.filter((c) => c.partyId === activeParty.id) : [];
  const partyMessages = activeParty ? messages.filter((m) => m.partyId === activeParty.id) : [];
  const partyPromises = activeParty ? paymentPromises.filter((pr) => pr.partyId === activeParty.id) : [];
  const activePartyActivities = activeParty ? partyActivities.filter((a) => a.partyId === activeParty.id) : [];
  const supplierLinkedCatalog = activeParty ? productSuppliers.filter((ps) => ps.supplierId === activeParty.id) : [];
  const supplierPriceDeltas = activeParty
    ? allPriceHistory.filter((d) =>
        supplierLinkedCatalog.some((l) => l.productId === d.productId) || d.latestSupplierName === activeParty.name
      )
    : [];

  const remainingCreditRial =
    activeParty && activeSummary
      ? Math.max(0, activeParty.creditLimitRial - Math.max(0, activeSummary.netReceivableRial))
      : 0;

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">پرونده کامل مشتریان و تأمین‌کنندگان</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            تراز دقیق حساب، مصرف کالاها، سوابق تماس و پیگیری، شرایط تسویه تأمین‌کنندگان و ارسال یادآوری
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenNewParty}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-medium active:scale-[0.97] shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>مشتری / تأمین‌کننده جدید</span>
        </button>
      </div>

      {/* Smart Duplicate Party Alert */}
      {duplicates.length > 0 && (
        <div className="soft-card p-4 space-y-2 border border-[var(--status-warning)]/35">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[var(--brand-gold)]">
            <GitMerge className="w-4 h-4" />
            <span>هشدار هوشمند پرونده‌های تکراری احتمالی ({toPersianDigits(duplicates.length)} مورد)</span>
          </div>
          <div className="space-y-2">
            {duplicates.slice(0, 3).map((d) => (
              <div
                key={`${d.primaryPartyId}_${d.duplicatePartyId}`}
                className="p-2.5 rounded-xl bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span>
                  <strong>{d.primaryPartyName}</strong> و <strong>{d.duplicatePartyName}</strong> ({d.reason})
                </span>
                {onMergeDuplicate && (
                  <button
                    type="button"
                    disabled={mergeBusy}
                    onClick={async () => {
                      setMergeBusy(true);
                      try {
                        await onMergeDuplicate(d.primaryPartyId, d.duplicatePartyId);
                      } finally {
                        setMergeBusy(false);
                      }
                    }}
                    className="px-3 py-1 rounded-full bg-[var(--brand-primary)] text-white font-medium cursor-pointer"
                  >
                    ادغام در یک پرونده
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Customers / Suppliers / All switch + Group Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
          {[
            { id: 'customer' as const, label: 'مشتری‌ها' },
            { id: 'supplier' as const, label: 'تأمین‌کنندگان' },
            { id: 'all' as const, label: 'همه طرف‌حساب‌ها' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                tab === t.id ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          aria-label="فیلتر گروه طرف‌حساب"
          className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
        >
          <option value="all">همه گروه‌ها</option>
          {Object.entries(GROUP_LABELS).map(([k, lbl]) => (
            <option key={k} value={k}>
              {lbl}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Parties List */}
        <div className="lg:col-span-5 soft-card divide-y divide-[var(--border-hairline)]">
          {filteredParties.length === 0 ? (
            <div className="p-6 text-center text-sm text-[var(--text-secondary)]">موردی یافت نشد.</div>
          ) : (
            filteredParties.map((p) => {
              const s = summaries.find((item) => item.partyId === p.id);
              const isSelected = activeParty?.id === p.id;
              const grp = p.customerGroup || p.organizationType;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPartyId(p.id);
                    setCustomBody('');
                  }}
                  className={`w-full text-right p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--brand-primary-soft)]/50' : 'hover:bg-[var(--bg-canvas)]/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0">
                      {p.type === 'supplier' ? (
                        <Building2 className="w-4 h-4 text-[var(--brand-gold)]" />
                      ) : (
                        <User className="w-4 h-4 text-[var(--brand-primary)]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-sm truncate">{p.name}</div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span>{toPersianDigits(p.phone || 'بدون شماره')}</span>
                        {grp && <span>· {GROUP_LABELS[grp] || grp}</span>}
                        {s && s.riskLevel !== 'کم' && (
                          <span
                            className={`font-medium ${
                              s.riskLevel === 'بالا' ? 'text-[var(--status-danger)]' : 'text-[var(--status-warning)]'
                            }`}
                          >
                            · ریسک {s.riskLevel}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-left shrink-0">
                    <div
                      className={`text-sm font-bold tabular-nums ${
                        (s?.netReceivableRial ?? 0) > 0
                          ? 'text-[var(--status-warning)]'
                          : (s?.netReceivableRial ?? 0) < 0
                            ? 'text-[var(--brand-primary)]'
                            : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {formatToman(Math.abs(s?.netReceivableRial ?? 0))}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {(s?.netReceivableRial ?? 0) > 0
                        ? 'بدهکار به شما'
                        : (s?.netReceivableRial ?? 0) < 0
                          ? 'طلبکار از شما'
                          : 'تسویه'}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Full Profile Dossier */}
        {activeParty && activeSummary && (
          <div className="lg:col-span-7 space-y-4">
            <div className="soft-card p-5 space-y-4">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold">{activeParty.name}</h2>
                    <span className="text-xs text-[var(--text-secondary)]">
                      · {activeParty.type === 'supplier' ? 'تأمین‌کننده' : activeParty.type === 'both' ? 'مشتری و تأمین‌کننده' : 'مشتری'}
                      {(activeParty.customerGroup || activeParty.organizationType)
                        ? ` (${GROUP_LABELS[activeParty.customerGroup || activeParty.organizationType || ''] || ''})`
                        : ''}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" />
                      {toPersianDigits(activeParty.phone || 'ثبت نشده')}
                    </span>
                    {activeParty.secondaryPhone && (
                      <span>· {toPersianDigits(activeParty.secondaryPhone)}</span>
                    )}
                    {activeParty.contactPerson && <span>· رابط: {activeParty.contactPerson}</span>}
                    {activeParty.city && (
                      <span className="inline-flex items-center gap-1">
                        · <MapPin className="w-3 h-3" /> {activeParty.city}
                      </span>
                    )}
                  </div>
                  {activeParty.address && (
                    <div className="text-xs text-[var(--text-secondary)]">نشانی: {activeParty.address}</div>
                  )}
                </div>

                <div className="text-left space-y-2">
                  <div className="flex items-center gap-2 justify-end">
                    <SourceTraceButton trace={activeSummary.trace} onInspect={onInspectTrace} />
                    <span className="text-lg font-bold tabular-nums text-[var(--brand-primary)]">
                      {formatToman(Math.abs(activeSummary.netReceivableRial))}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1 justify-end">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>
                      امتیاز ریسک: {activeSummary.riskLevel} ({toPersianDigits(activeSummary.riskScore)} از ۱۰۰)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {onEditParty && (
                      <button
                        type="button"
                        onClick={() => onEditParty(activeParty)}
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>ویرایش پرونده</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenSettlement(activeParty.id)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>ثبت دریافت / پرداخت وجه</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Commercial Terms Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-2xl bg-[var(--bg-canvas)] text-xs tabular-nums">
                <div>
                  <div className="text-[var(--text-secondary)]">سقف و مانده اعتبار</div>
                  <div className="font-semibold mt-0.5">{formatToman(activeParty.creditLimitRial)}</div>
                  <div className="text-[11px] text-[var(--status-success)]">
                    باقی‌مانده: {formatToman(remainingCreditRial)}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-secondary)]">تعرفه و تسویه</div>
                  <div className="font-semibold mt-0.5">
                    {TIER_LABELS[activeParty.pricingTier || 'standard']} ·{' '}
                    {toPersianDigits(activeParty.paymentTermsDays ?? 30)} روز
                  </div>
                  {(activeParty.contractDiscountBps ?? 0) > 0 && (
                    <div className="text-[11px] text-[var(--brand-primary)]">
                      تخفیف قراردادی: {toPersianDigits(Math.round((activeParty.contractDiscountBps ?? 0) / 100))}٪
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[var(--text-secondary)]">مسئول فروش / بازاریاب</div>
                  <div className="font-semibold mt-0.5">{activeParty.assignedSalespersonName || 'تعیین نشده'}</div>
                  {activeParty.nationalOrEconomicId && (
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      شناسه: {toPersianDigits(activeParty.nationalOrEconomicId)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[var(--text-secondary)]">آخرین تماس / پیگیری بعدی</div>
                  <div className="font-semibold mt-0.5">
                    {activeParty.lastContactIso ? jalaliDateLabel(activeParty.lastContactIso) : 'ثبت نشده'}
                  </div>
                  {activeParty.nextFollowUpIso && (
                    <div className="text-[11px] text-[var(--brand-gold)]">
                      پیگیری: {jalaliDateLabel(activeParty.nextFollowUpIso)}
                    </div>
                  )}
                </div>
              </div>

              {/* Customer Behavioral Analytics + Top Consumed Products */}
              {customerMetrics && (
                <div className="space-y-3 p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums">
                  <div className="font-bold">شاخص‌های رفتاری و الگوی خرید مشتری</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <div className="text-[var(--text-secondary)]">خالص خرید (LTV)</div>
                      <div className="font-bold mt-0.5">
                        {formatToman(activeLtv?.totalNetSalesRial ?? customerMetrics.totalNetSalesRial)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">تعداد و میانگین سفارش</div>
                      <div className="font-bold mt-0.5">
                        {toPersianDigits(customerMetrics.orderCount)} سفارش ·{' '}
                        {formatToman(customerMetrics.averageOrderValueRial)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">فاصله میانگین خرید</div>
                      <div className="font-bold mt-0.5">
                        {customerMetrics.averageIntervalDays !== null
                          ? `هر ${toPersianDigits(customerMetrics.averageIntervalDays)} روز`
                          : 'تک‌خرید'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">آخرین خرید / مرجوعی</div>
                      <div className="font-bold mt-0.5">
                        {customerMetrics.lastPurchaseDateIso
                          ? jalaliDateLabel(customerMetrics.lastPurchaseDateIso)
                          : '—'}{' '}
                        · {toPersianDigits(customerMetrics.returnsCount)} مرجوعی
                      </div>
                    </div>
                  </div>

                  {customerMetrics.topProducts.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                      <div className="text-[var(--text-secondary)] font-semibold">کالاهای پرمصرف این مشتری:</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {customerMetrics.topProducts.map((tp, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={!tp.productId || !onOpenProductDetail}
                            onClick={() => tp.productId && onOpenProductDetail?.(tp.productId)}
                            className="p-2 rounded-xl bg-[var(--bg-surface)] flex items-center justify-between gap-2 text-start hover:border-[var(--brand-primary)] border border-transparent cursor-pointer disabled:cursor-default"
                          >
                            <span className="truncate font-medium">{tp.description}</span>
                            <span className="text-[var(--brand-primary)] font-semibold shrink-0">
                              {toPersianDigits(tp.totalQty)} {tp.unit}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Supplier Dossier: Categories, Catalog Links, Price Deltas, Reliability */}
              {supplierMetrics && (
                <div className="space-y-3 p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">پرونده تأمین‌کننده و عملکرد تأمین</span>
                    {(activeParty.suppliedCategories?.length || activeParty.suppliedBrands?.length) && (
                      <span className="text-[var(--text-secondary)]">
                        {activeParty.suppliedCategories?.join('، ')}
                        {activeParty.suppliedBrands?.length ? ` · برندها: ${activeParty.suppliedBrands.join('، ')}` : ''}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <div className="text-[var(--text-secondary)]">جمع خرید خالص</div>
                      <div className="font-bold mt-0.5">{formatToman(supplierMetrics.totalNetPurchasesRial)}</div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">سفارش خرید / مرجوعی</div>
                      <div className="font-bold mt-0.5">
                        {toPersianDigits(supplierMetrics.purchaseCount)} فاکتور · {toPersianDigits(supplierMetrics.returnsCount)} مرجوعی
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">نرخ تحقق / میانگین تحویل</div>
                      <div className="font-bold mt-0.5 text-[var(--status-success)]">
                        {toPersianDigits(supplierMetrics.fulfillmentScorePct)}٪ ·{' '}
                        {supplierMetrics.averageLeadTimeDays !== null
                          ? `${toPersianDigits(supplierMetrics.averageLeadTimeDays)} روز`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">آخرین خرید</div>
                      <div className="font-bold mt-0.5">
                        {supplierMetrics.lastPurchaseDateIso ? jalaliDateLabel(supplierMetrics.lastPurchaseDateIso) : 'ثبت نشده'}
                      </div>
                    </div>
                  </div>

                  {supplierLinkedCatalog.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                      <div className="font-semibold text-[var(--text-secondary)]">
                        کالاهای قابل تأمین و آخرین قیمت استعلام ({toPersianDigits(supplierLinkedCatalog.length)}):
                      </div>
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {supplierLinkedCatalog.map((link) => {
                          const prod = products.find((p) => p.id === link.productId);
                          return (
                            <div key={link.id} className="py-1.5 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onOpenProductDetail?.(link.productId)}
                                className="inline-flex items-center gap-1.5 font-semibold text-[var(--brand-primary)] hover:underline text-start cursor-pointer"
                              >
                                <Package className="w-3.5 h-3.5 shrink-0" />
                                <span>{prod?.name ?? link.productId}</span>
                              </button>
                              <span className="text-[var(--text-secondary)] shrink-0">
                                {formatToman(link.lastQuotedPriceRial)} · MOQ {toPersianDigits(link.minOrderQty)} ·{' '}
                                {toPersianDigits(link.leadTimeDays)} روز
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {supplierPriceDeltas.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1">
                      <div className="font-semibold text-[var(--text-secondary)]">تاریخچه تغییر قیمت اقلام:</div>
                      {supplierPriceDeltas.slice(0, 4).map((d) => (
                        <div key={d.productId} className="flex items-center justify-between">
                          <span>{d.productName}</span>
                          <span
                            className={
                              d.deltaPct > 0
                                ? 'text-[var(--status-danger)] font-semibold'
                                : d.deltaPct < 0
                                  ? 'text-[var(--status-success)] font-semibold'
                                  : ''
                            }
                          >
                            {formatToman(d.latestUnitCostRial)} ({d.deltaPct > 0 ? `+${toPersianDigits(d.deltaPct)}%` : `${toPersianDigits(d.deltaPct)}%`})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* AI Follow-up Guidance */}
              <div className="p-3 rounded-xl bg-[var(--brand-gold-soft)]/50 border border-[var(--border-hairline)] flex items-start gap-2 text-xs">
                <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0 mt-0.5" />
                <span>
                  <strong>راهنمای دستیار:</strong>{' '}
                  {activeSummary.bouncedChecksCount > 0
                    ? `به دلیل ${toPersianDigits(activeSummary.bouncedChecksCount)} چک برگشتی، فروش نسیه جدید بدون تسویه قبلی توصیه نمی‌شود؛ یادآوری «قاطع» ارسال کنید.`
                    : activeSummary.maxOverdueDays > 7
                      ? `فاکتور معوق با ${toPersianDigits(activeSummary.maxOverdueDays)} روز تأخیر وجود دارد؛ ارسال پیام یادآوری «رسمی» توصیه می‌شود.`
                      : activeSummary.netReceivableRial > 0
                        ? 'وضعیت خوش‌حسابی مناسب است؛ برای تسویه حساب می‌توانید دریافت وجه را ثبت کنید.'
                        : activeSummary.netReceivableRial < 0
                          ? 'مانده بستانکاری به این تأمین‌کننده ثبت شده است؛ در سررسید، پرداخت وجه را ثبت کنید.'
                          : 'حساب این طرف‌حساب در حال حاضر تسویه است.'}
                </span>
              </div>

              {/* Aging Bars (30/60/90) */}
              {activeSummary.netReceivableRial > 0 && (
                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">مرور سررسید بدهی (Aging)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                    <div>
                      <div className="text-[var(--text-secondary)]">جاری (سررسید نشده)</div>
                      <div className="font-semibold mt-0.5">{formatToman(activeSummary.aging.currentRial)}</div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">۱ تا ۳۰ روز</div>
                      <div className="font-semibold mt-0.5 text-[var(--status-warning)]">
                        {formatToman(activeSummary.aging.days1To30Rial)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">۳۱ تا ۶۰ روز</div>
                      <div className="font-semibold mt-0.5 text-[var(--status-danger)]">
                        {formatToman(activeSummary.aging.days31To60Rial)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-secondary)]">۶۱ تا ۹۰+ روز</div>
                      <div className="font-semibold mt-0.5 text-[var(--status-danger)]">
                        {formatToman(activeSummary.aging.days61To90Rial + activeSummary.aging.over90DaysRial)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Profile Sub-tabs */}
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
                {[
                  { id: 'summary' as const, label: 'یادآوری' },
                  { id: 'activities' as const, label: `تعاملات (${toPersianDigits(activePartyActivities.length)})` },
                  { id: 'invoices' as const, label: `فاکتورها (${toPersianDigits(partyInvoices.length)})` },
                  { id: 'checks' as const, label: `چک‌ها (${toPersianDigits(partyChecks.length)})` },
                  { id: 'promises' as const, label: `قول پرداخت (${toPersianDigits(partyPromises.length)})` },
                  { id: 'messages' as const, label: `پیام‌ها (${toPersianDigits(partyMessages.length)})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setProfileTab(t.id)}
                    className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      profileTab === t.id
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {profileTab === 'summary' && (
                <div className="space-y-3 pt-1">
                  <div className="text-sm font-semibold">ارسال یادآوری بدهی یا سررسید</div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-[var(--text-secondary)]">لحن پیام:</span>
                      {(['ملایم', 'رسمی', 'قاطع'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setTone(t);
                            setCustomBody(buildToneTemplate(activeParty, activeSummary.netReceivableRial, t));
                          }}
                          className={`px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                            tone === t
                              ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-[var(--text-secondary)]">مسیر ارسال:</span>
                      {[
                        { id: 'sms' as const, label: 'پیامک' },
                        { id: 'bale' as const, label: 'بله' },
                        { id: 'eitaa' as const, label: 'ایتا' },
                      ].map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setChannel(ch.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                            channel === ch.id
                              ? 'bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] border-[var(--brand-gold)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {ch.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <textarea
                    rows={3}
                    value={customBody || buildToneTemplate(activeParty, activeSummary.netReceivableRial, tone)}
                    onChange={(e) => setCustomBody(e.target.value)}
                    className="w-full p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  />

                  <button
                    type="button"
                    onClick={async () => {
                      const body =
                        customBody || buildToneTemplate(activeParty, activeSummary.netReceivableRial, tone);
                      await onSendMessage(activeParty.id, channel, tone, body);
                      setCustomBody('');
                      setProfileTab('messages');
                    }}
                    className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-medium cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>ثبت و ارسال یادآوری</span>
                  </button>
                </div>
              )}

              {profileTab === 'activities' && (
                <div className="space-y-3 text-xs">
                  {onLogActivity && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (actTitle.trim().length < 2) return;
                        setActBusy(true);
                        try {
                          await onLogActivity(activeParty.id, {
                            activityType: actType,
                            title: actTitle.trim(),
                            notes: actNotes.trim() || undefined,
                            dateIso: today,
                            nextFollowUpIso: actNextDate.trim() || undefined,
                          });
                          setActTitle('');
                          setActNotes('');
                          setActNextDate('');
                        } finally {
                          setActBusy(false);
                        }
                      }}
                      className="p-3 rounded-2xl bg-[var(--bg-canvas)] grid grid-cols-1 sm:grid-cols-4 gap-2"
                    >
                      <select
                        value={actType}
                        onChange={(e) => setActType(e.target.value as PartyActivityType)}
                        className="px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      >
                        {Object.entries(ACTIVITY_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={actTitle}
                        onChange={(e) => setActTitle(e.target.value)}
                        placeholder="خلاصه تماس، ویزیت یا یادداشت..."
                        className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      />
                      <input
                        type="date"
                        value={actNextDate}
                        onChange={(e) => setActNextDate(e.target.value)}
                        title="تاریخ پیگیری بعدی"
                        className="px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      />
                      <input
                        type="text"
                        value={actNotes}
                        onChange={(e) => setActNotes(e.target.value)}
                        placeholder="جزئیات تکمیلی (اختیاری)"
                        className="sm:col-span-3 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      />
                      <button
                        type="submit"
                        disabled={actBusy || actTitle.trim().length < 2}
                        className="px-3 py-2 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                      >
                        {actBusy ? '...' : 'ثبت تعامل'}
                      </button>
                    </form>
                  )}

                  {activePartyActivities.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] py-3">هنوز تماس یا پیگیری ثبت نشده است.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {activePartyActivities.map((act) => (
                        <div key={act.id} className="py-2.5 flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            <History className="w-4 h-4 text-[var(--brand-primary)] mt-0.5 shrink-0" />
                            <div>
                              <div className="font-semibold">
                                {ACTIVITY_LABELS[act.activityType]} — {act.title}
                              </div>
                              {act.notes && <div className="text-[var(--text-secondary)] mt-0.5">{act.notes}</div>}
                              {act.nextFollowUpIso && (
                                <div className="text-[var(--brand-gold)] mt-0.5 tabular-nums">
                                  پیگیری بعدی: {jalaliDateLabel(act.nextFollowUpIso)}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="text-left text-[11px] text-[var(--text-secondary)] shrink-0 tabular-nums">
                            <div>{jalaliDateLabel(act.dateIso)}</div>
                            <div>{act.createdBy}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {profileTab === 'invoices' && (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {partyInvoices.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] py-3">فاکتوری ثبت نشده است.</p>
                  ) : (
                    partyInvoices.map((inv) => (
                      <div key={inv.id} className="py-2.5 flex items-center justify-between text-sm">
                        <div>
                          <div className="font-medium">{inv.number}</div>
                          <div className="text-xs text-[var(--text-secondary)]">{jalaliDateLabel(inv.issueDateIso)}</div>
                        </div>
                        <div className="text-left tabular-nums">
                          <div className="font-semibold">{formatToman(inv.grandTotalRial)}</div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            مانده: {formatToman(inv.remainingCreditRial)}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileTab === 'checks' && (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {partyChecks.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] py-3">چکی ثبت نشده است.</p>
                  ) : (
                    partyChecks.map((c) => (
                      <div key={c.id} className="py-2.5 flex items-center justify-between text-sm">
                        <div>
                          <div className="font-medium tabular-nums">چک {toPersianDigits(c.serialNumber)} ({c.bankName})</div>
                          <div className="text-xs text-[var(--text-secondary)]">سررسید: {jalaliDateLabel(c.dueDateIso)}</div>
                        </div>
                        <div className="font-semibold tabular-nums">{formatToman(c.amountRial)}</div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileTab === 'promises' && (
                <div className="space-y-3">
                  {onCreatePromise && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const tom = parseInt(promiseAmountToman, 10) || 0;
                        if (tom <= 0) return;
                        await onCreatePromise({
                          partyId: activeParty.id,
                          promisedDateIso: promiseDate,
                          amountRial: tomanToRial(tom),
                          notes: promiseNotes,
                        });
                        setPromiseAmountToman('');
                        setPromiseNotes('');
                      }}
                      className="p-3 rounded-2xl bg-[var(--bg-canvas)] grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs"
                    >
                      <input
                        type="date"
                        value={promiseDate}
                        onChange={(e) => setPromiseDate(e.target.value)}
                        className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      />
                      <input
                        type="number"
                        value={promiseAmountToman}
                        onChange={(e) => setPromiseAmountToman(e.target.value)}
                        placeholder="مبلغ قول پرداخت (تومان)"
                        className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] tabular-nums"
                      />
                      <input
                        type="text"
                        value={promiseNotes}
                        onChange={(e) => setPromiseNotes(e.target.value)}
                        placeholder="توضیح (اختیاری)"
                        className="px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      />
                      <button
                        type="submit"
                        className="px-3 py-2 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                      >
                        ثبت قول پرداخت
                      </button>
                    </form>
                  )}

                  {partyPromises.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] py-3">قول پرداختی ثبت نشده است.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {partyPromises.map((pr) => (
                        <div key={pr.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <CalendarCheck className="w-4 h-4 text-[var(--brand-primary)]" />
                            <div>
                              <div className="font-semibold tabular-nums">
                                {formatToman(pr.amountRial)} — تا {jalaliDateLabel(pr.promisedDateIso)}
                              </div>
                              {pr.notes && <div className="text-[var(--text-secondary)]">{pr.notes}</div>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-semibold ${
                                pr.status === 'kept'
                                  ? 'text-[var(--status-success)]'
                                  : pr.status === 'broken'
                                    ? 'text-[var(--status-danger)]'
                                    : 'text-[var(--status-warning)]'
                              }`}
                            >
                              {pr.status === 'kept' ? 'ایفا شد ✓' : pr.status === 'broken' ? 'بدقولی' : 'در انتظار'}
                            </span>
                            {onUpdatePromiseStatus && pr.status === 'open' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onUpdatePromiseStatus(pr.id, 'kept')}
                                  className="px-2 py-1 rounded-lg bg-emerald-500/10 text-[var(--status-success)] cursor-pointer"
                                >
                                  انجام شد
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUpdatePromiseStatus(pr.id, 'broken')}
                                  className="px-2 py-1 rounded-lg bg-red-500/10 text-[var(--status-danger)] cursor-pointer"
                                >
                                  خلف وعده
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {profileTab === 'messages' && (
                <div className="space-y-2.5">
                  {partyMessages.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] py-3">هنوز پیامی ثبت نشده است.</p>
                  ) : (
                    partyMessages.map((m) => (
                      <div key={m.id} className="p-3 rounded-xl bg-[var(--bg-canvas)] text-sm space-y-1">
                        <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare className="w-3.5 h-3.5" />
                            {m.channel === 'sms' ? 'پیامک' : m.channel === 'bale' ? 'بله' : 'ایتا'} · لحن {m.tone}
                          </span>
                          <span>{jalaliDateLabel(m.createdAt)}</span>
                        </div>
                        <p className="text-[var(--text-primary)] leading-relaxed">{m.body}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
