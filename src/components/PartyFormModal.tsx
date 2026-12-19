import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, X } from 'lucide-react';
import { rialToToman, tomanToRial } from '../engine/money.ts';
import type {
  CustomerGroup,
  Party,
  PartyOrganizationType,
  PartyType,
  PricingTier,
  UserAccount,
} from '../engine/types.ts';

interface PartyFormModalProps {
  open: boolean;
  party?: Party | null;
  users: UserAccount[];
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, existingParty?: Party | null) => Promise<void>;
}

const CUSTOMER_GROUP_OPTIONS: Array<{ value: CustomerGroup; label: string }> = [
  { value: 'hospital', label: 'بیمارستان' },
  { value: 'clinic', label: 'درمانگاه / کلینیک' },
  { value: 'pharmacy', label: 'داروخانه' },
  { value: 'doctor_office', label: 'مطب / پزشک' },
  { value: 'distributor', label: 'شرکت پخش / همکار' },
  { value: 'wholesale', label: 'عمده‌فروش' },
  { value: 'retail', label: 'فروشگاه / خرد' },
];

const PRICING_TIER_OPTIONS: Array<{ value: PricingTier; label: string }> = [
  { value: 'standard', label: 'استاندارد' },
  { value: 'wholesale', label: 'عمده / همکار' },
  { value: 'institutional', label: 'بیمارستانی / سازمانی' },
  { value: 'vip', label: 'ویژه (VIP)' },
];

export function PartyFormModal({ open, party, users, onClose, onSave }: PartyFormModalProps) {
  const isEdit = Boolean(party);
  const [formTab, setFormTab] = useState<'identity' | 'commercial' | 'address'>('identity');

  const [name, setName] = useState('');
  const [type, setType] = useState<PartyType>('customer');
  const [customerGroup, setCustomerGroup] = useState<CustomerGroup>('clinic');
  const [phone, setPhone] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [email, setEmail] = useState('');
  const [nationalOrEconomicId, setNationalOrEconomicId] = useState('');

  const [pricingTier, setPricingTier] = useState<PricingTier>('standard');
  const [contractDiscountPct, setContractDiscountPct] = useState('0');
  const [creditLimitToman, setCreditLimitToman] = useState('50000000');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [assignedSalespersonId, setAssignedSalespersonId] = useState('');
  const [suppliedCategoriesText, setSuppliedCategoriesText] = useState('');
  const [suppliedBrandsText, setSuppliedBrandsText] = useState('');

  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [nextFollowUpIso, setNextFollowUpIso] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [notes, setNotes] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFormTab('identity');
    if (party) {
      setName(party.name);
      setType(party.type);
      setCustomerGroup(party.customerGroup ?? 'clinic');
      setPhone(party.phone ?? '');
      setSecondaryPhone(party.secondaryPhone ?? '');
      setContactPerson(party.contactPerson ?? '');
      setEmail(party.email ?? '');
      setNationalOrEconomicId(party.nationalOrEconomicId ?? '');
      setPricingTier(party.pricingTier ?? 'standard');
      setContractDiscountPct(String(Math.round((party.contractDiscountBps ?? 0) / 100)));
      setCreditLimitToman(String(rialToToman(party.creditLimitRial ?? 0)));
      setPaymentTermsDays(String(party.paymentTermsDays ?? 30));
      setAssignedSalespersonId(party.assignedSalespersonId ?? '');
      setSuppliedCategoriesText((party.suppliedCategories ?? []).join('، '));
      setSuppliedBrandsText((party.suppliedBrands ?? []).join('، '));
      setCity(party.city ?? '');
      setAddress(party.address ?? '');
      setPostalCode(party.postalCode ?? '');
      setNextFollowUpIso(party.nextFollowUpIso ?? '');
      setFollowUpNote(party.followUpNote ?? '');
      setNotes(party.notes ?? '');
    } else {
      setName('');
      setType('customer');
      setCustomerGroup('clinic');
      setPhone('');
      setSecondaryPhone('');
      setContactPerson('');
      setEmail('');
      setNationalOrEconomicId('');
      setPricingTier('standard');
      setContractDiscountPct('0');
      setCreditLimitToman('50000000');
      setPaymentTermsDays('30');
      setAssignedSalespersonId(users.find((u) => u.role === 'salesperson')?.id ?? '');
      setSuppliedCategoriesText('');
      setSuppliedBrandsText('');
      setCity('تهران');
      setAddress('');
      setPostalCode('');
      setNextFollowUpIso('');
      setFollowUpNote('');
      setNotes('');
    }
  }, [open, party, users]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const mapOrganizationType = (grp: CustomerGroup): PartyOrganizationType => {
    if (grp === 'hospital' || grp === 'clinic' || grp === 'pharmacy' || grp === 'distributor') {
      return grp;
    }
    return 'retail';
  };

  const splitChips = (txt: string) =>
    txt
      .split(/[،,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('نام مشتری یا تأمین‌کننده حداقل باید ۲ کاراکتر باشد.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const creditNum = Math.max(0, parseInt(creditLimitToman || '0', 10) || 0);
      const discPct = Math.max(0, Math.min(50, parseInt(contractDiscountPct || '0', 10) || 0));
      const terms = Math.max(0, parseInt(paymentTermsDays || '30', 10) || 0);
      const spUser = users.find((u) => u.id === assignedSalespersonId);

      const payload: Record<string, unknown> = {
        name: name.trim(),
        type,
        customerGroup,
        organizationType: mapOrganizationType(customerGroup),
        phone: phone.trim(),
        secondaryPhone: secondaryPhone.trim() || undefined,
        contactPerson: contactPerson.trim() || undefined,
        email: email.trim() || undefined,
        nationalOrEconomicId: nationalOrEconomicId.trim(),
        pricingTier,
        contractDiscountBps: discPct * 100,
        creditLimitRial: tomanToRial(creditNum),
        paymentTermsDays: terms,
        assignedSalespersonId: assignedSalespersonId || undefined,
        assignedSalespersonName: spUser?.name,
        suppliedCategories: splitChips(suppliedCategoriesText),
        suppliedBrands: splitChips(suppliedBrandsText),
        city: city.trim() || undefined,
        address: address.trim() || undefined,
        postalCode: postalCode.trim() || undefined,
        nextFollowUpIso: nextFollowUpIso.trim() || undefined,
        followUpNote: followUpNote.trim() || undefined,
        notes: notes.trim(),
      };
      if (isEdit && party?.version !== undefined) {
        payload.expectedVersion = party.version;
      }

      await onSave(payload, party);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره پرونده طرف‌حساب');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/45 backdrop-blur-xs" />
      <motion.form
        onSubmit={handleSubmit}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        className="relative z-10 w-full max-w-2xl frosted-surface border border-[var(--border-hairline)] sm:rounded-3xl rounded-t-3xl p-5 max-h-[90vh] overflow-y-auto shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="text-lg font-bold">
              {isEdit ? `ویرایش پرونده: ${party?.name}` : 'ایجاد پرونده جدید مشتری / تأمین‌کننده'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              مشخصات هویتی، شرایط تسویه و تعرفه، ویزیتور مسئول و اطلاعات پیگیری
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 text-[var(--status-danger)] text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-[var(--bg-surface-muted)]">
          {[
            { id: 'identity' as const, label: '۱. هویت و تماس' },
            { id: 'commercial' as const, label: '۲. اعتبار، تعرفه و دسته‌بندی' },
            { id: 'address' as const, label: '۳. نشانی و پیگیری' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFormTab(t.id)}
              className={`flex-1 px-2.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                formTab === t.id
                  ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {formTab === 'identity' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">نام کامل شخص، مرکز یا شرکت *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثلاً بیمارستان میلاد / پخش تجهیزات پزشکی سینا"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">نقش در کسب‌وکار</label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as PartyType)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  <option value="customer">مشتری</option>
                  <option value="supplier">تأمین‌کننده</option>
                  <option value="both">هم مشتری و هم تأمین‌کننده</option>
                </select>
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">گروه / صنف مرکز</label>
                <select
                  value={customerGroup}
                  onChange={(e) => setCustomerGroup(e.target.value as CustomerGroup)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  {CUSTOMER_GROUP_OPTIONS.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">شماره تماس اصلی</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0912..."
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شماره تماس دوم / ثابت</label>
                <input
                  type="text"
                  value={secondaryPhone}
                  onChange={(e) => setSecondaryPhone(e.target.value)}
                  placeholder="021-..."
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">نام رابط / مسئول خرید یا فروش</label>
                <input
                  type="text"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="مثلاً خانم کریمی (تدارکات)"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">کد ملی / شناسه اقتصادی</label>
                <input
                  type="text"
                  value={nationalOrEconomicId}
                  onChange={(e) => setNationalOrEconomicId(e.target.value)}
                  placeholder="اختیاری (برای فاکتور رسمی)"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">ایمیل</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="info@example.ir"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>
          </div>
        )}

        {formTab === 'commercial' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">سطح تعرفه قیمت</label>
                <select
                  value={pricingTier}
                  onChange={(e) => setPricingTier(e.target.value as PricingTier)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  {PRICING_TIER_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">تخفیف قراردادی (درصد)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={contractDiscountPct}
                  onChange={(e) => setContractDiscountPct(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>

              <div>
                <label className="text-xs text-[var(--text-secondary)]">سقف اعتبار نسیه (تومان)</label>
                <input
                  type="number"
                  min={0}
                  value={creditLimitToman}
                  onChange={(e) => setCreditLimitToman(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شرایط تسویه پیش‌فرض (روز)</label>
                <input
                  type="number"
                  min={0}
                  value={paymentTermsDays}
                  onChange={(e) => setPaymentTermsDays(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">مسئول فروش / بازاریاب اختصاصی</label>
                <select
                  value={assignedSalespersonId}
                  onChange={(e) => setAssignedSalespersonId(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                >
                  <option value="">تعیین نشده</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>

              {(type === 'supplier' || type === 'both') && (
                <>
                  <div>
                    <label className="text-xs text-[var(--text-secondary)]">گروه کالاهای تأمینی (با ویرگول جدا کنید)</label>
                    <input
                      type="text"
                      value={suppliedCategoriesText}
                      onChange={(e) => setSuppliedCategoriesText(e.target.value)}
                      placeholder="سرنگ، دستکش، آنژیوکت"
                      className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[var(--text-secondary)]">برندهای قابل تأمین (با ویرگول جدا کنید)</label>
                    <input
                      type="text"
                      value={suppliedBrandsText}
                      onChange={(e) => setSuppliedBrandsText(e.target.value)}
                      placeholder="سوپا، آوا، حریر"
                      className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {formTab === 'address' && (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[var(--text-secondary)]">شهر / منطقه</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="مثلاً تهران - ولیعصر"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">کد پستی</label>
                <input
                  type="text"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">نشانی دقیق</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="خیابان، پلاک، طبقه..."
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">تاریخ پیگیری بعدی</label>
                <input
                  type="date"
                  value={nextFollowUpIso}
                  onChange={(e) => setNextFollowUpIso(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div>
                <label className="text-xs text-[var(--text-secondary)]">موضوع پیگیری بعدی</label>
                <input
                  type="text"
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  placeholder="مثلاً تمدید سفارش ماهانه دستکش"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-[var(--text-secondary)]">توضیحات کلی پرونده</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={busy || name.trim().length < 2}
            className="min-h-[42px] px-6 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs sm:text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'در حال ذخیره...' : isEdit ? 'ذخیره تغییرات پرونده' : 'ثبت طرف‌حساب'}
          </button>
        </div>
      </motion.form>
    </div>
  );
}
