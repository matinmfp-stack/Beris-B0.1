import { useEffect, useState } from 'react';
import { Clock, ShieldCheck } from 'lucide-react';
import { formatToman, rialToToman, tomanToRial } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type { RoleId, UserPolicy } from '../engine/osContracts.ts';

interface UserPoliciesPanelProps {
  policies: UserPolicy[];
  warehouses?: Array<{ id: string; name: string }>;
  onSavePolicy: (userId: string, patch: Partial<UserPolicy>) => Promise<void>;
}

const CUSTOMER_GROUP_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'hospital', label: 'بیمارستان' },
  { id: 'clinic', label: 'کلینیک / درمانگاه' },
  { id: 'pharmacy', label: 'داروخانه' },
  { id: 'doctor_office', label: 'مطب پزشک' },
  { id: 'distributor', label: 'پخش‌کننده' },
  { id: 'wholesale', label: 'عمده‌فروش' },
  { id: 'retail', label: 'خرده‌فروش' },
];

const ROLE_OPTIONS: Array<{ id: RoleId; label: string }> = [
  { id: 'admin', label: 'مدیر (کنترل استثناها)' },
  { id: 'accountant', label: 'حسابدار' },
  { id: 'buyer', label: 'تأمین و خرید' },
  { id: 'warehouse', label: 'انباردار' },
  { id: 'sales', label: 'فروشنده' },
  { id: 'hr', label: 'منابع انسانی' },
  { id: 'medical_plugin', label: 'تخصصی تجهیزات پزشکی' },
];

const WEEKDAYS_FA = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];

export function UserPoliciesPanel({ policies, warehouses = [], onSavePolicy }: UserPoliciesPanelProps) {
  const [selectedUserId, setSelectedUserId] = useState<string>(policies[0]?.userId ?? '');
  const activePolicy = policies.find((p) => p.userId === selectedUserId) ?? policies[0];

  const [role, setRole] = useState<RoleId>(activePolicy?.role ?? 'sales');
  const [active, setActive] = useState<boolean>(activePolicy?.active ?? true);
  const [startTime, setStartTime] = useState<string>(activePolicy?.shift.startTime ?? '08:00');
  const [endTime, setEndTime] = useState<string>(activePolicy?.shift.endTime ?? '20:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(
    activePolicy?.shift.daysOfWeek ?? [0, 1, 2, 3, 4, 5]
  );
  const [approvalLimitToman, setApprovalLimitToman] = useState<string>(
    String(rialToToman(activePolicy?.approvalLimitRial ?? 2_000_000_000))
  );
  const [secondApproverToman, setSecondApproverToman] = useState<string>(
    activePolicy?.requiresSecondApproverAboveRial
      ? String(rialToToman(activePolicy.requiresSecondApproverAboveRial))
      : ''
  );
  const [canOverrideAfterHours, setCanOverrideAfterHours] = useState<boolean>(
    activePolicy?.canOverrideAfterHours ?? false
  );
  const [commissionPct, setCommissionPct] = useState<string>(
    activePolicy?.commissionRatePct !== undefined ? String(activePolicy.commissionRatePct) : ''
  );
  const [monthlyTargetToman, setMonthlyTargetToman] = useState<string>(
    activePolicy?.monthlyTargetRial ? String(rialToToman(activePolicy.monthlyTargetRial)) : ''
  );
  const [allowedWhIds, setAllowedWhIds] = useState<string[]>(activePolicy?.allowedWarehouseIds ?? []);
  const [allowedGroupIds, setAllowedGroupIds] = useState<string[]>(activePolicy?.allowedCustomerGroupIds ?? []);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activePolicy) return;
    setRole(activePolicy.role);
    setActive(activePolicy.active);
    setStartTime(activePolicy.shift.startTime);
    setEndTime(activePolicy.shift.endTime);
    setDaysOfWeek(activePolicy.shift.daysOfWeek);
    setApprovalLimitToman(String(rialToToman(activePolicy.approvalLimitRial)));
    setSecondApproverToman(
      activePolicy.requiresSecondApproverAboveRial
        ? String(rialToToman(activePolicy.requiresSecondApproverAboveRial))
        : ''
    );
    setCanOverrideAfterHours(activePolicy.canOverrideAfterHours);
    setCommissionPct(
      activePolicy.commissionRatePct !== undefined ? String(activePolicy.commissionRatePct) : ''
    );
    setMonthlyTargetToman(
      activePolicy.monthlyTargetRial ? String(rialToToman(activePolicy.monthlyTargetRial)) : ''
    );
    setAllowedWhIds(activePolicy.allowedWarehouseIds);
    setAllowedGroupIds(activePolicy.allowedCustomerGroupIds);
  }, [activePolicy]);

  if (!activePolicy) return null;

  const toggleDay = (dayIndex: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(dayIndex) ? prev.filter((d) => d !== dayIndex) : [...prev, dayIndex].sort()
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const limitNum = Math.max(0, Number.parseInt(approvalLimitToman || '0', 10) || 0);
      const secondNum = Number.parseInt(secondApproverToman || '0', 10);
      const commNum = Number.parseFloat(commissionPct);
      const targetNum = Number.parseInt(monthlyTargetToman || '0', 10);

      await onSavePolicy(activePolicy.userId, {
        role,
        active,
        shift: {
          daysOfWeek,
          startTime,
          endTime,
          timezone: 'Asia/Tehran',
        },
        approvalLimitRial: tomanToRial(limitNum),
        requiresSecondApproverAboveRial:
          Number.isFinite(secondNum) && secondNum > 0 ? tomanToRial(secondNum) : undefined,
        canOverrideAfterHours,
        commissionRatePct: Number.isFinite(commNum) && commNum >= 0 ? commNum : undefined,
        monthlyTargetRial:
          Number.isFinite(targetNum) && targetNum > 0 ? tomanToRial(targetNum) : undefined,
        allowedWarehouseIds: allowedWhIds,
        allowedCustomerGroupIds: allowedGroupIds,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="soft-card p-5 space-y-4 lg:col-span-2" aria-label="سیاست دسترسی و شیفت کاربران">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[var(--brand-primary)]" />
          <div>
            <h2 className="text-base font-semibold">سیاست دسترسی، شیفت و سقف تأیید هر همکار</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              محدودیت ساعت کاری (تهران)، سقف مبلغ تأیید سند، پورسانت و هدف فروش فردی در سرور کنترل می‌شوند
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {policies.map((p) => (
            <button
              key={p.userId}
              type="button"
              onClick={() => setSelectedUserId(p.userId)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                p.userId === activePolicy.userId
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'bg-[var(--bg-surface-muted)] text-[var(--text-primary)]'
              }`}
            >
              {p.fullName} · {ROLE_OPTIONS.find((r) => r.id === p.role)?.label ?? p.role}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <label className="block text-[var(--text-secondary)] mb-1">نقش اختصاصی (RoleId)</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as RoleId)}
            className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
          >
            {ROLE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">سقف مبلغ تأیید مستقیم (تومان)</label>
          <input
            type="number"
            min={0}
            value={approvalLimitToman}
            onChange={(e) => setApprovalLimitToman(e.target.value)}
            className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">نیازمند تأیید دوم بالای (تومان)</label>
          <input
            type="number"
            min={0}
            value={secondApproverToman}
            onChange={(e) => setSecondApproverToman(e.target.value)}
            placeholder="اختیاری"
            className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            <span>بازه شیفت کاری (تهران)</span>
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="flex-1 min-h-[40px] px-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
            />
            <span>تا</span>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="flex-1 min-h-[40px] px-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
            />
          </div>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-[var(--text-secondary)] mb-1">روزهای مجاز هفته</label>
          <div className="flex flex-wrap items-center gap-1.5">
            {WEEKDAYS_FA.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                onClick={() => toggleDay(idx)}
                className={`w-9 h-9 rounded-xl font-semibold cursor-pointer transition-colors ${
                  daysOfWeek.includes(idx)
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">درصد پورسانت (اختیاری)</label>
          <input
            type="number"
            step="0.1"
            min={0}
            max={100}
            value={commissionPct}
            onChange={(e) => setCommissionPct(e.target.value)}
            placeholder="مثلاً ۲.۵"
            className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[var(--text-secondary)] mb-1">هدف فروش ماهانه (تومان)</label>
          <input
            type="number"
            min={0}
            value={monthlyTargetToman}
            onChange={(e) => setMonthlyTargetToman(e.target.value)}
            placeholder="اختیاری"
            className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
          />
        </div>

        {warehouses.length > 0 && (
          <div className="sm:col-span-2">
            <label className="block text-[var(--text-secondary)] mb-1">انبارهای مجاز</label>
            <div className="flex flex-wrap gap-1.5">
              {warehouses.map((w) => {
                const checked = allowedWhIds.includes(w.id);
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() =>
                      setAllowedWhIds((prev) =>
                        prev.includes(w.id) ? prev.filter((id) => id !== w.id) : [...prev, w.id]
                      )
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                      checked
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {w.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="sm:col-span-2">
          <label className="block text-[var(--text-secondary)] mb-1">گروه‌های مشتری مجاز</label>
          <div className="flex flex-wrap gap-1.5">
            {CUSTOMER_GROUP_OPTIONS.map((grp) => {
              const checked = allowedGroupIds.includes(grp.id);
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() =>
                    setAllowedGroupIds((prev) =>
                      prev.includes(grp.id) ? prev.filter((id) => id !== grp.id) : [...prev, grp.id]
                    )
                  }
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                    checked
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {grp.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span>حساب کاربری فعال باشد</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={canOverrideAfterHours}
                onChange={(e) => setCanOverrideAfterHours(e.target.checked)}
              />
              <span>اجازه ثبت خارج از ساعت شیفت</span>
            </label>
            <span className="text-[var(--text-secondary)] tabular-nums">
              سقف فعلی: {formatToman(tomanToRial(Number.parseInt(approvalLimitToman || '0', 10) || 0))} ·{' '}
              {toPersianDigits(activePolicy.allowedWarehouseIds.length)} انبار مجاز
            </span>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {saving ? 'در حال ذخیره...' : 'ذخیره سیاست کاربر'}
          </button>
        </div>
      </form>
    </section>
  );
}
