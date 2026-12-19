import { useState } from 'react';
import { Building2, Calculator, CheckCircle2, Download, Landmark, Plus, Users } from 'lucide-react';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, tomanToRial } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type { PayrollRun } from '../engine/osContracts.ts';
import { useI18n } from '../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

export type PayrollAdjustmentsMap = Record<
  string,
  {
    overtimePayRial?: number;
    commissionRial?: number;
    loanDeductionRial?: number;
  }
>;

interface HrAndAssetsViewProps {
  workspace: WorkspaceSnapshot;
  token: string;
  onRefreshWorkspace: () => Promise<void>;
  onToast: (msg: string) => void;
  onCreatePayrollRun?: (periodJalali: string, adjustmentsByEmployee?: PayrollAdjustmentsMap) => Promise<void>;
  onTransitionPayrollRun?: (runId: string, nextStatus: PayrollRun['status']) => Promise<void>;
}

interface PayslipPreviewResult {
  employeeId: string;
  fullName: string;
  roleTitle: string;
  baseSalaryRial: number;
  overtimeRial: number;
  bonusRial: number;
  grossRial: number;
  insuranceEmployeeRial: number;
  advancesRial: number;
  otherDeductionRial: number;
  netPayableRial: number;
  disclaimerFa: string;
}

export function HrAndAssetsView({
  workspace,
  token,
  onRefreshWorkspace,
  onToast,
  onCreatePayrollRun,
  onTransitionPayrollRun,
}: HrAndAssetsViewProps) {
  const { t, formatNum } = useI18n();
  const enabled = workspace.business.settings.enabledModules ?? [];
  const hrEnabled = enabled.includes('hr_payroll');
  const assetsEnabled = enabled.includes('fixed_assets');

  const [tab, setTab] = useState<'hr' | 'assets'>(hrEnabled ? 'hr' : 'assets');

  // HR Form
  const [empName, setEmpName] = useState('');
  const [empRole, setEmpRole] = useState('فروشنده / همکار');
  const [empPhone, setEmpPhone] = useState('');
  const [empSalaryToman, setEmpSalaryToman] = useState('15000000');
  const [empAdvancesToman, setEmpAdvancesToman] = useState('0');
  const [payslipEmpId, setPayslipEmpId] = useState(workspace.employees[0]?.id ?? '');
  const [overtimeToman, setOvertimeToman] = useState('0');
  const [bonusToman, setBonusToman] = useState('0');
  const [applyInsurance, setApplyInsurance] = useState(true);
  const [payslipPreview, setPayslipPreview] = useState<PayslipPreviewResult | null>(null);
  const [payrollPeriod, setPayrollPeriod] = useState(() => jalaliDateLabel(todayIsoDate()).slice(0, 7));
  const [payrollBusy, setPayrollBusy] = useState(false);
  const [runOvertimeToman, setRunOvertimeToman] = useState('0');
  const [runCommissionToman, setRunCommissionToman] = useState('0');
  const [runLoanDeductionToman, setRunLoanDeductionToman] = useState('0');

  const exportPayrollCsv = (run: PayrollRun) => {
    const csvEscape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const headers = [
      'نام همکار',
      'حقوق پایه (ریال)',
      'اضافه‌کار (ریال)',
      'پورسانت (ریال)',
      'بیمه/مالیات برآوردی (ریال)',
      'کسر مساعده (ریال)',
      'کسر وام (ریال)',
      'خالص پرداختی (ریال)',
    ];
    const rows = run.lines.map((l) =>
      [
        l.employeeName,
        l.baseSalaryRial,
        l.overtimePayRial,
        l.commissionRial,
        l.taxAndInsuranceEstimateRial,
        l.advanceDeductionRial,
        l.loanDeductionRial,
        l.netPayableRial,
      ]
        .map(csvEscape)
        .join(',')
    );
    const csv = `\uFEFF${[
      csvEscape(`لیست حقوق دوره ${run.periodJalali} — نیازمند تأیید مشاور و منابع رسمی`),
      headers.map(csvEscape).join(','),
      ...rows,
    ].join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payroll-${run.periodJalali.replace(/\//g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('خروجی CSV لیست حقوق آماده شد (نیازمند تأیید مشاور و منابع رسمی)');
  };

  // Asset Form
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState('تجهیزات فروشگاهی');
  const [assetCostToman, setAssetCostToman] = useState('45000000');
  const [assetLifeMonths, setAssetLifeMonths] = useState('60');
  const [assetSalvageToman, setAssetSalvageToman] = useState('5000000');

  // Loan Form
  const [lenderName, setLenderName] = useState('');
  const [loanPrincipalToman, setLoanPrincipalToman] = useState('100000000');
  const [loanInstallmentToman, setLoanInstallmentToman] = useState('6500000');
  const [loanRemaining, setLoanRemaining] = useState('18');
  const [loanNextDue, setLoanNextDue] = useState(todayIsoDate());

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empName.trim()) return;
    const res = await fetch('/api/hr/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fullName: empName.trim(),
        roleTitle: empRole.trim(),
        phone: empPhone.trim(),
        baseSalaryRial: tomanToRial(Math.max(0, parseInt(empSalaryToman, 10) || 0)),
        advancesRial: tomanToRial(Math.max(0, parseInt(empAdvancesToman, 10) || 0)),
        hireDateIso: todayIsoDate(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data.error || 'خطا در ثبت همکار');
      return;
    }
    setEmpName('');
    setEmpPhone('');
    if (data.employee?.id) setPayslipEmpId(data.employee.id);
    await onRefreshWorkspace();
    onToast(t('پرونده همکار ثبت شد ✓', 'Employee added ✓'));
  };

  const handlePreviewPayslip = async () => {
    const targetId = payslipEmpId || workspace.employees[0]?.id;
    if (!targetId) return;
    const res = await fetch('/api/hr/payslip-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        employeeId: targetId,
        overtimeRial: tomanToRial(Math.max(0, parseInt(overtimeToman, 10) || 0)),
        bonusRial: tomanToRial(Math.max(0, parseInt(bonusToman, 10) || 0)),
        applyInsurance7Pct: applyInsurance,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data.error || 'خطا در محاسبه فیش');
      return;
    }
    setPayslipPreview(data.preview);
  };

  const handleAddAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetName.trim()) return;
    const res = await fetch('/api/assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: assetName.trim(),
        category: assetCategory.trim(),
        purchaseDateIso: todayIsoDate(),
        purchaseCostRial: tomanToRial(Math.max(1, parseInt(assetCostToman, 10) || 0)),
        usefulLifeMonths: Math.max(1, parseInt(assetLifeMonths, 10) || 60),
        salvageValueRial: tomanToRial(Math.max(0, parseInt(assetSalvageToman, 10) || 0)),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data.error || 'خطا در ثبت دارایی');
      return;
    }
    setAssetName('');
    await onRefreshWorkspace();
    onToast(t('دارایی ثابت ثبت شد ✓', 'Fixed asset recorded ✓'));
  };

  const handleAddLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lenderName.trim()) return;
    const res = await fetch('/api/loans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        lenderName: lenderName.trim(),
        principalRial: tomanToRial(Math.max(1, parseInt(loanPrincipalToman, 10) || 0)),
        monthlyInstallmentRial: tomanToRial(Math.max(1, parseInt(loanInstallmentToman, 10) || 0)),
        remainingInstallments: Math.max(1, parseInt(loanRemaining, 10) || 1),
        nextDueDateIso: loanNextDue,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data.error || 'خطا در ثبت تسهیلات');
      return;
    }
    setLenderName('');
    await onRefreshWorkspace();
    onToast(t('تعهد وام و اقساط ثبت شد ✓', 'Loan obligation saved ✓'));
  };

  const totalMonthlyInstallmentsRial = workspace.loans.reduce((s, l) => s + l.monthlyInstallmentRial, 0);
  const totalMonthlyDepreciationRial = workspace.fixedAssets
    .filter((a) => a.status === 'active')
    .reduce((s, a) => s + Math.round((a.purchaseCostRial - a.salvageValueRial) / Math.max(1, a.usefulLifeMonths)), 0);

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('پرسنل، دارایی‌های ثابت و تسهیلات', 'HR, Fixed Assets & Loans')}</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            {t(
              'مدیریت همکاران و پیش‌نویس حقوق، استهلاک خط مستقیم دارایی‌ها و زمان‌بندی اقساط بانکی',
              'Team payroll drafts, straight-line asset depreciation, and loan installment obligations'
            )}
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-[var(--bg-surface-muted)] self-start">
          {hrEnabled && (
            <button
              type="button"
              onClick={() => setTab('hr')}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                tab === 'hr' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>{t(`پرسنل و حقوق (${formatNum(workspace.employees.length)})`, `HR & Payroll (${workspace.employees.length})`)}</span>
            </button>
          )}
          {assetsEnabled && (
            <button
              type="button"
              onClick={() => setTab('assets')}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                tab === 'assets' ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{t(`دارایی ثابت و وام (${formatNum(workspace.fixedAssets.length + workspace.loans.length)})`, 'Assets & Loans')}</span>
            </button>
          )}
        </div>
      </div>

      {tab === 'hr' && hrEnabled && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Add employee + list */}
          <div className="lg:col-span-6 space-y-4">
            <form onSubmit={handleAddEmployee} className="soft-card p-5 space-y-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Plus className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>{t('ثبت همکار جدید', 'Add Team Member')}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <input
                  type="text"
                  value={empName}
                  onChange={(e) => setEmpName(e.target.value)}
                  placeholder={t('نام و نام خانوادگی', 'Full name')}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <input
                  type="text"
                  value={empRole}
                  onChange={(e) => setEmpRole(e.target.value)}
                  placeholder={t('سمت شغلی', 'Role title')}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <input
                  type="text"
                  value={empPhone}
                  onChange={(e) => setEmpPhone(e.target.value)}
                  placeholder={t('شماره موبایل', 'Phone')}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={empSalaryToman}
                  onChange={(e) => setEmpSalaryToman(e.target.value)}
                  placeholder={t('حقوق پایه (تومان)', 'Base salary (Toman)')}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={empAdvancesToman}
                  onChange={(e) => setEmpAdvancesToman(e.target.value)}
                  placeholder={t('مساعده فعلی (تومان)', 'Advances (Toman)')}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                >
                  {t('ثبت همکار', 'Save Employee')}
                </button>
              </div>
            </form>

            <div className="soft-card divide-y divide-[var(--border-hairline)]">
              {workspace.employees.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  {t('هنوز همکاری ثبت نشده است.', 'No employees added yet.')}
                </div>
              ) : (
                workspace.employees.map((emp) => (
                  <div key={emp.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm">{emp.fullName}</div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                        {emp.roleTitle} · {toPersianDigits(emp.phone || '—')}
                      </div>
                    </div>
                    <div className="text-left tabular-nums">
                      <div className="font-bold text-sm">{formatToman(emp.baseSalaryRial)}</div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        مساعده: {formatToman(emp.advancesRial)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Deterministic Payslip Draft Preview */}
          <div className="lg:col-span-6 soft-card p-5 space-y-4">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[var(--brand-gold)]" />
              <span>{t('محاسبه پیش‌نویس فیش حقوقی (قطعی)', 'Deterministic Payslip Draft')}</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <select
                value={payslipEmpId || workspace.employees[0]?.id || ''}
                onChange={(e) => setPayslipEmpId(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
              >
                {workspace.employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({formatToman(emp.baseSalaryRial)})
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={overtimeToman}
                onChange={(e) => setOvertimeToman(e.target.value)}
                placeholder="اضافه‌کار (تومان)"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
              />
              <input
                type="number"
                value={bonusToman}
                onChange={(e) => setBonusToman(e.target.value)}
                placeholder="پاداش / پورسانت (تومان)"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
              />
              <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyInsurance}
                  onChange={(e) => setApplyInsurance(e.target.checked)}
                />
                <span>کسر ۷٪ حق بیمه سهم کارمند از حقوق پایه</span>
              </label>
            </div>

            <button
              type="button"
              disabled={workspace.employees.length === 0}
              onClick={handlePreviewPayslip}
              className="w-full min-h-[42px] rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              محاسبه پیش‌نویس حقوق
            </button>

            {payslipPreview && (
              <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-xs tabular-nums">
                <div className="font-bold text-sm">{payslipPreview.fullName} — {payslipPreview.roleTitle}</div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">جمع ناخالص (پایه + اضافه‌کار + پاداش)</span>
                  <span className="font-semibold">{formatToman(payslipPreview.grossRial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">بیمه سهم کارمند (۷٪)</span>
                  <span className="text-[var(--status-danger)]">-{formatToman(payslipPreview.insuranceEmployeeRial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">کسر مساعده</span>
                  <span className="text-[var(--status-danger)]">-{formatToman(payslipPreview.advancesRial)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[var(--border-hairline)] font-bold text-sm">
                  <span>خالص قابل پرداخت</span>
                  <span className="text-[var(--brand-primary)]">{formatToman(payslipPreview.netPayableRial)}</span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed pt-1">
                  {payslipPreview.disclaimerFa}
                </p>
              </div>
            )}
          </div>

          {/* PayrollRun Group Lifecycle */}
          <div className="lg:col-span-12 soft-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">دوره‌های حقوق و دستمزد (محاسبه گروهی و ثبت سند تراز)</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  چرخه کامل: پیش‌نویس ← بررسی حسابدار ← تأیید ← پرداخت گروهی ← ثبت سند ۶۱۰۰/۱۰۲۰
                </p>
              </div>
              {onCreatePayrollRun && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={payrollPeriod}
                    onChange={(e) => setPayrollPeriod(e.target.value)}
                    placeholder="مثلاً ۱۴۰۵/۱۰"
                    className="w-28 min-h-[38px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={payrollBusy || workspace.employees.length === 0 || !payrollPeriod.trim()}
                    onClick={async () => {
                      setPayrollBusy(true);
                      try {
                        const otRial = tomanToRial(Math.max(0, parseInt(runOvertimeToman, 10) || 0));
                        const commRial = tomanToRial(Math.max(0, parseInt(runCommissionToman, 10) || 0));
                        const loanRial = tomanToRial(Math.max(0, parseInt(runLoanDeductionToman, 10) || 0));
                        const adjustments: PayrollAdjustmentsMap = {};
                        const salesPolicy = (workspace.userPolicies ?? []).find(
                          (p) => p.role === 'sales' && (p.commissionRatePct ?? 0) > 0
                        );
                        const totalSalesRial = workspace.invoices
                          .filter((i) => i.type === 'sale' && i.status === 'confirmed')
                          .reduce((s, i) => s + i.grandTotalRial, 0);
                        for (const emp of workspace.employees) {
                          const isSalesEmp =
                            /فروش/.test(emp.roleTitle) ||
                            (salesPolicy && emp.fullName.includes(salesPolicy.fullName.split(' ')[0] || '__'));
                          const autoCommRial =
                            isSalesEmp && salesPolicy?.commissionRatePct
                              ? Math.round(totalSalesRial * (salesPolicy.commissionRatePct / 100))
                              : 0;
                          adjustments[emp.id] = {
                            overtimePayRial: otRial,
                            commissionRial: commRial > 0 ? commRial : autoCommRial,
                            loanDeductionRial: loanRial,
                          };
                        }
                        await onCreatePayrollRun(payrollPeriod.trim(), adjustments);
                      } finally {
                        setPayrollBusy(false);
                      }
                    }}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
                  >
                    ایجاد لیست حقوق ماه
                  </button>
                </div>
              )}
            </div>

            {onCreatePayrollRun && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[var(--text-secondary)]">اضافه‌کار پیش‌فرض هر نفر (تومان)</span>
                  <input
                    type="number"
                    min={0}
                    value={runOvertimeToman}
                    onChange={(e) => setRunOvertimeToman(e.target.value)}
                    className="w-full min-h-[36px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--text-secondary)]">پورسانت دستی (۰ = خودکار از سیاست فروشنده)</span>
                  <input
                    type="number"
                    min={0}
                    value={runCommissionToman}
                    onChange={(e) => setRunCommissionToman(e.target.value)}
                    className="w-full min-h-[36px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--text-secondary)]">کسر وام ماهانه (تومان)</span>
                  <input
                    type="number"
                    min={0}
                    value={runLoanDeductionToman}
                    onChange={(e) => setRunLoanDeductionToman(e.target.value)}
                    className="w-full min-h-[36px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                  />
                </label>
              </div>
            )}

            {(workspace.payrollRuns ?? []).length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] py-3">
                هنوز لیست حقوق ماهانه‌ای ایجاد نشده است.
              </div>
            ) : (
              <div className="space-y-3">
                {(workspace.payrollRuns ?? []).map((run) => {
                  const totalNet = run.lines.reduce((s, l) => s + l.netPayableRial, 0);
                  const stageLabel =
                    run.status === 'draft'
                      ? 'پیش‌نویس'
                      : run.status === 'accountant_review'
                        ? 'در انتظار بررسی حسابدار'
                        : run.status === 'approved'
                          ? 'تأییدشده'
                          : run.status === 'batch_paid'
                            ? 'پرداخت گروهی انجام شد'
                            : 'ثبت سند قطعی ✓';
                  const nextTransition: { next: PayrollRun['status']; label: string } | null =
                    run.status === 'draft'
                      ? { next: 'accountant_review', label: 'ارسال به حسابدار' }
                      : run.status === 'accountant_review'
                        ? { next: 'approved', label: 'تأیید حسابدار/مدیر' }
                        : run.status === 'approved'
                          ? { next: 'batch_paid', label: 'پرداخت گروهی' }
                          : run.status === 'batch_paid'
                            ? { next: 'posted', label: 'ثبت سند ۶۱۰۰/۱۰۲۰ در دفتر روزنامه' }
                            : null;

                  return (
                    <div
                      key={run.id}
                      className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="text-sm font-bold tabular-nums">
                            دوره {run.periodJalali} · {stageLabel}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                            {toPersianDigits(run.lines.length)} نفر · جمع خالص قابل پرداخت: {formatToman(totalNet)}
                            {run.journalEntryId ? ` · سند: ${run.journalEntryId}` : ''}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => exportPayrollCsv(run)}
                            className="min-h-[36px] px-3 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>خروجی CSV سند حقوق</span>
                          </button>
                          {nextTransition && onTransitionPayrollRun ? (
                            <button
                              type="button"
                              disabled={payrollBusy}
                              onClick={async () => {
                                setPayrollBusy(true);
                                try {
                                  await onTransitionPayrollRun(run.id, nextTransition.next);
                                } finally {
                                  setPayrollBusy(false);
                                }
                              }}
                              className="min-h-[36px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              {nextTransition.label}
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--status-success)] font-medium flex items-center gap-1">
                              <CheckCircle2 className="w-4 h-4" />
                              <span>نهایی‌شده</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
                        {run.lines.map((line) => (
                          <div key={line.employeeId} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{line.employeeName}</span>
                            <span className="text-[var(--text-secondary)]">
                              پایه {formatToman(line.baseSalaryRial)}
                              {line.overtimePayRial > 0 ? ` · اضافه‌کار ${formatToman(line.overtimePayRial)}` : ''}
                              {line.commissionRial > 0 ? ` · پورسانت ${formatToman(line.commissionRial)}` : ''}
                              {' · '}بیمه {formatToman(line.taxAndInsuranceEstimateRial)} · مساعده {formatToman(line.advanceDeductionRial)}
                              {line.loanDeductionRial > 0 ? ` · وام ${formatToman(line.loanDeductionRial)}` : ''}
                            </span>
                            <span className="font-bold text-[var(--brand-primary)]">
                              {formatToman(line.netPayableRial)}
                            </span>
                          </div>
                        ))}
                      </div>

                      <p className="text-[11px] text-[var(--status-warning)] font-medium">
                        {run.policyDisclaimerFa} — نیازمند تأیید مشاور و منابع رسمی
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'assets' && assetsEnabled && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Fixed Assets & Depreciation */}
          <div className="space-y-4">
            <form onSubmit={handleAddAsset} className="soft-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[var(--brand-primary)]" />
                  <span>ثبت دارایی ثابت و محاسبه استهلاک</span>
                </h2>
                <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                  استهلاک ماهانه کل: {formatToman(totalMonthlyDepreciationRial)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <input
                  type="text"
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  placeholder="نام دارایی (مثلاً یخچال صنعتی)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <input
                  type="text"
                  value={assetCategory}
                  onChange={(e) => setAssetCategory(e.target.value)}
                  placeholder="دسته‌بندی"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <input
                  type="number"
                  value={assetCostToman}
                  onChange={(e) => setAssetCostToman(e.target.value)}
                  placeholder="بهای خرید (تومان)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={assetLifeMonths}
                  onChange={(e) => setAssetLifeMonths(e.target.value)}
                  placeholder="عمر مفید (ماه)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={assetSalvageToman}
                  onChange={(e) => setAssetSalvageToman(e.target.value)}
                  placeholder="ارزش اسقاط (تومان)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                >
                  ثبت دارایی ثابت
                </button>
              </div>
            </form>

            <div className="soft-card divide-y divide-[var(--border-hairline)]">
              {workspace.fixedAssets.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  دارایی ثابتی ثبت نشده است.
                </div>
              ) : (
                workspace.fixedAssets.map((a) => {
                  const monthlyDep = Math.round(
                    (a.purchaseCostRial - a.salvageValueRial) / Math.max(1, a.usefulLifeMonths)
                  );
                  return (
                    <div key={a.id} className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-sm">{a.name} ({a.assetCode})</div>
                        <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                          {a.category} · خرید {jalaliDateLabel(a.purchaseDateIso)} · عمر {toPersianDigits(a.usefulLifeMonths)} ماه
                        </div>
                      </div>
                      <div className="text-left tabular-nums">
                        <div className="font-bold text-sm">{formatToman(a.purchaseCostRial)}</div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          استهلاک ماهانه: {formatToman(monthlyDep)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Loans & Installments */}
          <div className="space-y-4">
            <form onSubmit={handleAddLoan} className="soft-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-[var(--brand-gold)]" />
                  <span>تعهدات وام و اقساط بانکی</span>
                </h2>
                <span className="text-xs text-[var(--status-danger)] font-semibold tabular-nums">
                  تعهد قسط ماهانه: {formatToman(totalMonthlyInstallmentsRial)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <input
                  type="text"
                  value={lenderName}
                  onChange={(e) => setLenderName(e.target.value)}
                  placeholder="نام بانک یا صندوق"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <input
                  type="number"
                  value={loanPrincipalToman}
                  onChange={(e) => setLoanPrincipalToman(e.target.value)}
                  placeholder="اصل وام (تومان)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={loanInstallmentToman}
                  onChange={(e) => setLoanInstallmentToman(e.target.value)}
                  placeholder="مبلغ هر قسط (تومان)"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="number"
                  value={loanRemaining}
                  onChange={(e) => setLoanRemaining(e.target.value)}
                  placeholder="تعداد اقساط باقی‌مانده"
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] tabular-nums"
                />
                <input
                  type="date"
                  value={loanNextDue}
                  onChange={(e) => setLoanNextDue(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                >
                  ثبت وام و اقساط
                </button>
              </div>
            </form>

            <div className="soft-card divide-y divide-[var(--border-hairline)]">
              {workspace.loans.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  تسهیلات یا قسطی ثبت نشده است.
                </div>
              ) : (
                workspace.loans.map((l) => (
                  <div key={l.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm">{l.lenderName}</div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                        {toPersianDigits(l.remainingInstallments)} قسط باقی‌مانده · سررسید بعدی {jalaliDateLabel(l.nextDueDateIso)}
                      </div>
                    </div>
                    <div className="text-left tabular-nums">
                      <div className="font-bold text-sm text-[var(--status-danger)]">
                        {formatToman(l.monthlyInstallmentRial)} / ماه
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        مانده کل: {formatToman(l.monthlyInstallmentRial * l.remainingInstallments)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
