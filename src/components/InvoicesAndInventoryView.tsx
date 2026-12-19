import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  FileSpreadsheet,
  Minus,
  Package,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  computeCashFlowForecast,
  computeLiquiditySummary,
  computeProfitAndLoss,
  computeTrialBalance,
} from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman, rialToToman } from '../engine/money.ts';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import type { CashFlowScenario, InvoiceRecord, SourceTrace } from '../engine/types.ts';
import { downloadBusinessExcelWorkbook, downloadCsvFile } from '../lib/excel.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { SourceTraceButton } from './SourceTraceButton.tsx';

interface InvoicesViewProps {
  mode: 'sales' | 'purchases';
  workspace: WorkspaceSnapshot;
  searchQuery: string;
  onCreateInvoice: () => void;
  onCreateReturn: () => void;
  onCreateExpense?: () => void;
  onConfirmDraft: (id: string) => void;
  onConvertToInvoice?: (id: string) => void;
  onReverseInvoice: (id: string) => void;
  onSelectInvoice: (inv: InvoiceRecord) => void;
  onInspectTrace: (trace: SourceTrace) => void;
}

export function InvoicesListView({
  mode,
  workspace,
  searchQuery,
  onCreateInvoice,
  onCreateReturn,
  onCreateExpense,
  onConfirmDraft,
  onConvertToInvoice,
  onReverseInvoice,
  onSelectInvoice,
  onInspectTrace,
}: InvoicesViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'draft' | 'reversed'>('all');
  const [subSection, setSubSection] = useState<'invoices' | 'expenses'>('invoices');

  const baseList = workspace.invoices.filter((inv) => {
    const isModeMatch =
      mode === 'sales'
        ? inv.type === 'sale' || inv.type === 'sale_return'
        : inv.type === 'purchase' || inv.type === 'purchase_return';
    if (!isModeMatch) return false;
    if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
    if (searchQuery && !persianMatch(inv.partyName, searchQuery) && !persianMatch(inv.number, searchQuery)) {
      return false;
    }
    return true;
  });

  const confirmedInMode = workspace.invoices.filter(
    (inv) =>
      inv.status === 'confirmed' &&
      (mode === 'sales' ? inv.type === 'sale' : inv.type === 'purchase')
  );
  const totalAmount = confirmedInMode.reduce((s, i) => s + i.grandTotalRial, 0);
  const totalRemaining = confirmedInMode.reduce((s, i) => s + i.remainingCreditRial, 0);
  const draftCount = workspace.invoices.filter(
    (inv) =>
      inv.status === 'draft' &&
      (mode === 'sales'
        ? inv.type === 'sale' || inv.type === 'sale_return'
        : inv.type === 'purchase' || inv.type === 'purchase_return')
  ).length;

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">
            {mode === 'sales' ? 'فاکتورهای فروش' : 'خرید کالا و هزینه‌ها'}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            هر فاکتور یا هزینه تأییدشده به‌صورت خودکار سند حسابداری دوطرفه تولید می‌کند.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCreateReturn}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{mode === 'sales' ? 'ثبت برگشت از فروش' : 'ثبت برگشت از خرید'}</span>
          </button>

          {mode === 'purchases' && onCreateExpense && (
            <button
              type="button"
              onClick={onCreateExpense}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-medium cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>ثبت هزینه جدید</span>
            </button>
          )}

          <button
            type="button"
            onClick={onCreateInvoice}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-medium active:scale-[0.97] shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{mode === 'sales' ? 'فاکتور فروش جدید' : 'فاکتور خرید جدید'}</span>
          </button>
        </div>
      </div>

      {/* AI Contextual Summary Strip */}
      <div className="soft-card p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm tabular-nums">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
          <span>
            جمع {mode === 'sales' ? 'فروش قطعی' : 'خرید قطعی'}: <strong>{formatToman(totalAmount)}</strong> · مانده نسیه:{' '}
            <strong className="text-[var(--brand-primary)]">{formatToman(totalRemaining)}</strong>
          </span>
        </div>
        {draftCount > 0 && (
          <button
            type="button"
            onClick={() => {
              setSubSection('invoices');
              setStatusFilter('draft');
            }}
            className="text-xs font-semibold text-[var(--brand-gold)] hover:underline cursor-pointer"
          >
            {toPersianDigits(draftCount)} پیش‌نویس منتظر تأیید ←
          </button>
        )}
      </div>

      {/* Purchases/Expenses switcher & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {mode === 'purchases' ? (
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
            <button
              type="button"
              onClick={() => setSubSection('invoices')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                subSection === 'invoices'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              فاکتورهای خرید
            </button>
            <button
              type="button"
              onClick={() => setSubSection('expenses')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                subSection === 'expenses'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              هزینه‌های عملیاتی ({toPersianDigits(workspace.expenses.length)})
            </button>
          </div>
        ) : (
          <div />
        )}

        {subSection === 'invoices' && (
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: 'all' as const, label: 'همه' },
              { id: 'confirmed' as const, label: 'ثبت قطعی' },
              { id: 'draft' as const, label: 'پیش‌نویس' },
              { id: 'reversed' as const, label: 'برگردان' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {subSection === 'expenses' && mode === 'purchases' ? (
        <div className="soft-card divide-y divide-[var(--border-hairline)]">
          {workspace.expenses.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              هنوز هزینه‌ای ثبت نشده است.
            </div>
          ) : (
            workspace.expenses.map((exp) => (
              <div key={exp.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{exp.title}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                    {exp.category} · {exp.paymentSource === 'cash' ? 'صندوق نقد' : 'حساب بانکی'} ·{' '}
                    {jalaliDateLabel(exp.dateIso)}
                  </div>
                </div>
                <div className="font-bold text-sm text-[var(--status-danger)] tabular-nums">
                  {formatToman(exp.amountRial)}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="soft-card divide-y divide-[var(--border-hairline)]">
          {baseList.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              هنوز فاکتوری با این فیلتر ثبت نشده است.
            </div>
          ) : (
            baseList.map((inv) => (
              <div
                key={inv.id}
                onClick={() => onSelectInvoice(inv)}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-canvas)]/50 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">{inv.partyName}</span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-md font-medium ${
                        inv.status === 'confirmed'
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : inv.status === 'draft'
                            ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                            : 'bg-red-500/12 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {inv.status === 'confirmed' ? 'ثبت قطعی' : inv.status === 'draft' ? 'پیش‌نویس' : 'برگردان شده'}
                    </span>
                    {(inv.type === 'sale_return' || inv.type === 'purchase_return') && (
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10">
                        برگشتی
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                    <span>{inv.number}</span>
                    <span>·</span>
                    <span>صدور {jalaliDateLabel(inv.issueDateIso)}</span>
                    <span>·</span>
                    <span>سررسید {jalaliDateLabel(inv.dueDateIso)}</span>
                    {workspace.business.settings.enableMoadianPrep && inv.moadianStatus && (
                      <>
                        <span>·</span>
                        <span
                          className={
                            inv.moadianStatus.ready ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'
                          }
                        >
                          {inv.moadianStatus.ready ? 'آماده مودیان' : 'نیاز به کد اقتصادی'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-left tabular-nums">
                    <div className="text-base font-bold">{formatToman(inv.grandTotalRial)}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1 justify-end">
                      <span>مانده: {formatToman(inv.remainingCreditRial)}</span>
                      <SourceTraceButton trace={inv.trace} onInspect={onInspectTrace} />
                    </div>
                  </div>
                  {inv.status === 'draft' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (inv.docKind && inv.docKind !== 'invoice' && onConvertToInvoice) {
                          onConvertToInvoice(inv.id);
                        } else {
                          onConfirmDraft(inv.id);
                        }
                      }}
                      className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer"
                    >
                      {inv.docKind && inv.docKind !== 'invoice' ? 'تبدیل به فاکتور قطعی' : 'تأیید و ثبت'}
                    </button>
                  )}
                  {inv.status === 'confirmed' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onReverseInvoice(inv.id);
                      }}
                      className="min-h-[38px] px-3 rounded-full border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--status-danger)] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>برگردان</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function InventoryView({
  workspace,
  searchQuery,
  onOrderRestock,
  onAddProduct,
  onAdjustStock,
  onGenerateLowStockDraft,
}: {
  workspace: WorkspaceSnapshot;
  searchQuery: string;
  onOrderRestock: () => void;
  onAddProduct: () => void;
  onAdjustStock: (productId: string, mode: 'in' | 'out', qty: number, reason: string) => Promise<void>;
  onGenerateLowStockDraft: () => Promise<void>;
}) {
  const [lowOnly, setLowOnly] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);

  const lowProducts = workspace.products.filter((p) => p.stockQty <= p.minStockThreshold);
  const products = workspace.products.filter((p) => {
    if (lowOnly && p.stockQty > p.minStockThreshold) return false;
    if (searchQuery && !persianMatch(p.name, searchQuery) && !persianMatch(p.sku, searchQuery)) return false;
    return true;
  });

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">انبار و کالاها</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            موجودی کالاها با ثبت فاکتور فروش و خرید به‌صورت خودکار به‌روز می‌شود.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddProduct}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>تعریف کالای جدید</span>
          </button>

          <button
            type="button"
            onClick={onOrderRestock}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-sm font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>فاکتور خرید / شارژ انبار</span>
          </button>
        </div>
      </div>

      {/* AI Low-Stock Alert + 1-tap Purchase Draft */}
      {lowProducts.length > 0 && (
        <div className="soft-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">
                پیشنهاد هوشمند انبار: {toPersianDigits(lowProducts.length)} کالا به حداقل موجودی رسیده است
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                {lowProducts.map((p) => p.name).join('، ')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLowOnly((v) => !v)}
              className="min-h-[38px] px-3 rounded-full border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
            >
              {lowOnly ? 'نمایش همه' : 'فقط کم‌موجودها'}
            </button>
            <button
              type="button"
              disabled={draftBusy}
              onClick={async () => {
                setDraftBusy(true);
                try {
                  await onGenerateLowStockDraft();
                } finally {
                  setDraftBusy(false);
                }
              }}
              className="min-h-[38px] px-4 rounded-full bg-[var(--brand-gold)] text-white text-xs font-semibold cursor-pointer"
            >
              {draftBusy ? 'در حال ساخت پیش‌نویس...' : 'ساخت پیش‌نویس سفارش خرید'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {products.map((pr) => {
          const isLow = pr.stockQty <= pr.minStockThreshold;
          return (
            <div key={pr.id} className="soft-card p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-base">{pr.name}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">کد {pr.sku}</div>
                </div>
                <Package className={`w-5 h-5 shrink-0 ${isLow ? 'text-[var(--status-warning)]' : 'text-[var(--brand-primary)]'}`} />
              </div>

              <div className="flex items-end justify-between pt-2 border-t border-[var(--border-hairline)] tabular-nums">
                <div>
                  <div className="text-xs text-[var(--text-secondary)]">فی فروش</div>
                  <div className="font-bold text-sm">{formatToman(pr.unitPriceRial)}</div>
                </div>
                <div className="text-left">
                  <div className="text-xs text-[var(--text-secondary)]">موجودی فعلی</div>
                  <div className={`font-bold text-sm flex items-center gap-1 ${isLow ? 'text-[var(--status-warning)]' : ''}`}>
                    {isLow && <AlertTriangle className="w-3.5 h-3.5" />}
                    <span>
                      {toPersianDigits(pr.stockQty)} {pr.unit}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => onAdjustStock(pr.id, 'in', 1, 'ورود دستی ۱ واحد')}
                  className="flex-1 min-h-[34px] rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-soft)] text-xs font-medium flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ورود ۱</span>
                </button>
                <button
                  type="button"
                  disabled={pr.stockQty <= 0}
                  onClick={() => onAdjustStock(pr.id, 'out', 1, 'خروج دستی ۱ واحد')}
                  className="flex-1 min-h-[34px] rounded-xl bg-[var(--bg-canvas)] hover:bg-red-500/10 text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                  <span>خروج ۱</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ReportsView({
  workspace,
  onDownloadBackup,
  onInspectTrace,
}: {
  workspace: WorkspaceSnapshot;
  onDownloadBackup: () => void;
  onInspectTrace: (trace: SourceTrace) => void;
}) {
  const [horizonDays, setHorizonDays] = useState<30 | 60 | 90>(30);
  const [scenario, setScenario] = useState<CashFlowScenario>('baseline');
  const [excludedCheckId, setExcludedCheckId] = useState<string>(
    workspace.checks.find((c) => c.status === 'in_flow' || c.status === 'deposited')?.id ?? ''
  );

  const today = todayIsoDate();
  const liquidity = computeLiquiditySummary(
    workspace.journalEntries,
    workspace.invoices,
    workspace.checks,
    today
  );
  const pnl = computeProfitAndLoss(workspace.journalEntries);
  const forecast = computeCashFlowForecast(
    workspace.journalEntries,
    workspace.invoices,
    workspace.checks,
    workspace.parties,
    today,
    horizonDays,
    scenario,
    scenario === 'exclude_specific_check' ? excludedCheckId : undefined
  );

  const openChecks = workspace.checks.filter((c) => c.status === 'in_flow' || c.status === 'deposited');
  const maxBucketVal = Math.max(1, ...forecast.buckets.map((b) => Math.max(b.inflowRial, b.outflowRial)));

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">گزارش‌ها، سود و زیان و پیش‌بینی نقدینگی</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            تمام اعداد مستقیماً از دفتر روزنامه و موتور قطعی محاسبه می‌شوند.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() =>
              downloadBusinessExcelWorkbook({
                businessName: workspace.business.name,
                invoices: workspace.invoices,
                checks: workspace.checks,
                parties: workspace.parties,
                journalEntries: workspace.journalEntries,
              })
            }
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs sm:text-sm font-medium cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>خروجی اکسل کامل (.xls)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const tb = computeTrialBalance(workspace.journalEntries);
              downloadCsvFile(
                `تراز-و-سود-زیان-${workspace.business.name.replace(/\s+/g, '-')}.csv`,
                ['کد حساب', 'نام حساب', 'گردش بدهکار (تومان)', 'گردش بستانکار (تومان)', 'مانده خالص (تومان)'],
                [
                  ...tb.map((row) => [
                    row.accountCode,
                    row.accountName,
                    rialToToman(row.debitTotalRial),
                    rialToToman(row.creditTotalRial),
                    rialToToman(row.netBalanceRial),
                  ]),
                  ['—', 'فروش خالص', '', '', rialToToman(pnl.netSalesRial)],
                  ['—', 'سود (زیان) عملیاتی', '', '', rialToToman(pnl.operatingProfitRial)],
                ]
              );
            }}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs sm:text-sm font-medium cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>خروجی CSV تراز</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs sm:text-sm font-medium cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>چاپ / PDF گزارش</span>
          </button>

          <button
            type="button"
            onClick={onDownloadBackup}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs sm:text-sm font-medium cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>نسخه پشتیبان کامل</span>
          </button>
        </div>
      </div>

      {/* Profit & Loss Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="soft-card p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>جمع نقد و بانک فعلی</span>
            <SourceTraceButton trace={liquidity.traces.cash} onInspect={onInspectTrace} />
          </div>
          <div className="text-xl font-bold mt-2 tabular-nums text-[var(--brand-primary)]">
            {formatToman(liquidity.totalLiquidRial)}
          </div>
        </div>
        <div className="soft-card p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>فروش خالص ثبت‌شده</span>
            <SourceTraceButton trace={pnl.trace} onInspect={onInspectTrace} />
          </div>
          <div className="text-xl font-bold mt-2 tabular-nums">{formatToman(pnl.netSalesRial)}</div>
        </div>
        <div className="soft-card p-4">
          <div className="text-xs text-[var(--text-secondary)]">جمع خرید کالا و هزینه‌ها</div>
          <div className="text-xl font-bold mt-2 tabular-nums text-[var(--status-danger)]">
            {formatToman(pnl.purchasesRial + pnl.expensesRial)}
          </div>
        </div>
        <div className="soft-card p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>سود (زیان) عملیاتی</span>
            <SourceTraceButton trace={pnl.trace} onInspect={onInspectTrace} />
          </div>
          <div
            className={`text-xl font-bold mt-2 tabular-nums ${
              pnl.operatingProfitRial >= 0 ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'
            }`}
          >
            {formatToman(pnl.operatingProfitRial)}
          </div>
        </div>
      </div>

      {/* Interactive Cash-Flow Forecast & What-If Simulator */}
      <section className="soft-card p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[var(--brand-primary)]" />
              <h2 className="text-lg font-bold">پیش‌بینی هوشمند جریان نقد و شبیه‌ساز «چه می‌شود اگر»</h2>
              <SourceTraceButton trace={forecast.trace} onInspect={onInspectTrace} />
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              بررسی نقدینگی پیش‌رو بر اساس سررسید چک‌ها و فاکتورهای تاییدشده
            </p>
          </div>

          {/* 30 / 60 / 90 Horizon */}
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)] self-start">
            {([30, 60, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setHorizonDays(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  horizonDays === d
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {toPersianDigits(d)} روز آینده
              </button>
            ))}
          </div>
        </div>

        {/* What-If Scenario Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'baseline' as const, label: 'حالت پایه (واقع‌بینانه)' },
            { id: 'exclude_risky_checks' as const, label: 'اگر چک‌های پرریسک پاس نشوند؟' },
            { id: 'collect_overdue_50' as const, label: 'اگر ۵۰٪ معوقات وصول شود؟' },
            ...(openChecks.length > 0
              ? [{ id: 'exclude_specific_check' as const, label: 'اگر یک چک خاص وصول نشود؟' }]
              : []),
          ].map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setScenario(sc.id)}
              className={`px-3.5 py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                scenario === sc.id
                  ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                  : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
              }`}
            >
              {sc.label}
            </button>
          ))}

          {scenario === 'exclude_specific_check' && openChecks.length > 0 && (
            <select
              value={excludedCheckId}
              onChange={(e) => setExcludedCheckId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
            >
              {openChecks.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.partyName} — {formatToman(c.amountRial)}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
          <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
              <ArrowDownLeft className="w-3.5 h-3.5 text-[var(--status-success)]" />
              <span>ورودی پیش‌بینی‌شده</span>
            </div>
            <div className="text-base font-bold text-[var(--status-success)] mt-1">
              +{formatToman(forecast.totalInflowRial)}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
              <ArrowUpRight className="w-3.5 h-3.5 text-[var(--status-danger)]" />
              <span>خروجی پیش‌بینی‌شده</span>
            </div>
            <div className="text-base font-bold text-[var(--status-danger)] mt-1">
              -{formatToman(forecast.totalOutflowRial)}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <div className="text-xs text-[var(--text-secondary)]">مانده نقدینگی پایان دوره</div>
            <div
              className={`text-base font-bold mt-1 ${
                forecast.endingProjectedRial >= 0 ? 'text-[var(--brand-primary)]' : 'text-[var(--status-danger)]'
              }`}
            >
              {formatToman(forecast.endingProjectedRial)}
            </div>
          </div>
        </div>

        {/* Period Buckets */}
        <div className="space-y-2.5">
          {forecast.buckets.map((b) => (
            <div key={b.label} className="p-3 rounded-xl bg-[var(--bg-canvas)]/70 space-y-2 tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{b.label}</span>
                <div className="flex items-center gap-3">
                  <span className="text-[var(--status-success)]">ورودی: {formatToman(b.inflowRial)}</span>
                  <span className="text-[var(--status-danger)]">خروجی: {formatToman(b.outflowRial)}</span>
                  <span className="font-bold">مانده: {formatToman(b.projectedBalanceRial)}</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="h-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--status-success)]"
                    style={{ width: `${Math.round((b.inflowRial / maxBucketVal) * 100)}%` }}
                  />
                </div>
                <div className="h-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--status-danger)]"
                    style={{ width: `${Math.round((b.outflowRial / maxBucketVal) * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
