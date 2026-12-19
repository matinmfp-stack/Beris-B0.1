import { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  CheckCircle2,
  Play,
  Plus,
  Scale,
  Sliders,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  computeBalanceSheet,
  computeCashFlowStatement,
  computeLiquiditySummary,
  computeProfitAndLoss,
} from '../engine/accounting.ts';
import { computeInventoryAnalytics, computeWhatIfDigitalTwin } from '../engine/inventory.ts';
import { todayIsoDate } from '../engine/jalali.ts';
import { tomanToRial } from '../engine/money.ts';
import type { SourceTrace } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import type { AnalyticsSubTab, WorkspaceSnapshot } from '../types/workspace.ts';
import { ReportsView } from './InvoicesAndInventoryView.tsx';
import { SourceTraceButton } from './SourceTraceButton.tsx';

interface AnalyticsCenterViewProps {
  workspace: WorkspaceSnapshot;
  token: string;
  activeSubTab: AnalyticsSubTab;
  onChangeSubTab: (tab: AnalyticsSubTab) => void;
  onDownloadBackup: () => void;
  onInspectTrace: (trace: SourceTrace) => void;
  onRefreshWorkspace: () => Promise<void>;
}

export function AnalyticsCenterView({
  workspace,
  token,
  activeSubTab,
  onChangeSubTab,
  onDownloadBackup,
  onInspectTrace,
  onRefreshWorkspace,
}: AnalyticsCenterViewProps) {
  const { lang, t, formatMoney, formatNum, formatDate } = useI18n();
  const today = todayIsoDate();

  // Digital Twin sliders
  const [pricePct, setPricePct] = useState(5);
  const [volumePct, setVolumePct] = useState(0);
  const [delayDays, setDelayDays] = useState(7);
  const [extraStockToman, setExtraStockToman] = useState(0);

  // Automations composer
  const [autoPrompt, setAutoPrompt] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);

  const pnl = computeProfitAndLoss(workspace.journalEntries);
  const liquidity = computeLiquiditySummary(
    workspace.journalEntries,
    workspace.invoices,
    workspace.checks,
    today
  );
  const bs = computeBalanceSheet(workspace.journalEntries, workspace.products, today);
  const cfStmt = computeCashFlowStatement(workspace.journalEntries);
  const invAnalytics = computeInventoryAnalytics(workspace.products, workspace.invoices);

  const simResult = computeWhatIfDigitalTwin({
    baseRevenueRial: Math.max(pnl.netSalesRial, 1),
    baseCostOfGoodsRial: pnl.purchasesRial,
    baseExpensesRial: pnl.expensesRial,
    baseLiquidRial: liquidity.totalLiquidRial,
    baseReceivables30dRial: liquidity.receivablesDue7DaysRial * 2,
    basePayables30dRial: liquidity.payablesDue7DaysRial * 2,
    priceChangePct: pricePct,
    volumeChangePct: volumePct,
    collectionDelayDays: delayDays,
    extraInventoryPurchaseRial: tomanToRial(Math.max(0, Math.round(extraStockToman))),
  });

  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoPrompt.trim() || autoBusy) return;
    setAutoBusy(true);
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ promptText: autoPrompt.trim() }),
      });
      if (res.ok) {
        setAutoPrompt('');
        await onRefreshWorkspace();
      }
    } finally {
      setAutoBusy(false);
    }
  };

  const handleRunAutomation = async (id: string) => {
    const res = await fetch(`/api/automations/${id}/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) await onRefreshWorkspace();
  };

  const handleToggleAutomation = async (id: string) => {
    const res = await fetch(`/api/automations/${id}/toggle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) await onRefreshWorkspace();
  };

  const subTabs: Array<{ id: AnalyticsSubTab; label: string; icon: typeof BarChart3 }> = [
    { id: 'overview', label: t('سودآوری و ترازنامه', 'Financial Statements'), icon: Scale },
    { id: 'reports', label: t('پیش‌بینی نقدینگی و خروجی', 'Cash Forecast & Export'), icon: TrendingUp },
    { id: 'simulator', label: t('شبیه‌ساز دوقلوی دیجیتال', 'Digital Twin Simulator'), icon: Sliders },
    { id: 'automations', label: t('اتوماسیون‌های هوشمند', 'AI Automations'), icon: Bot },
  ];

  return (
    <div className="space-y-5 pb-10">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('تحلیل، صورت‌های مالی و پیش‌بینی', 'Analytics, Statements & Digital Twin')}</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            {t(
              'گزارش‌های حسابرسی‌پذیر با ترازنامه، جریان وجوه نقد، شبیه‌ساز تصمیم‌گیری و قوانین خودکار',
              'Auditable Balance Sheet, Cash Flow statement, What-If simulator, and workflow automations'
            )}
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-[var(--bg-surface-muted)]">
          {subTabs.map((st) => {
            const Icon = st.icon;
            const active = activeSubTab === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onChangeSubTab(st.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{st.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeSubTab === 'overview' && (
        <div className="space-y-5">
          {/* Balance Sheet + Cash Flow Statement */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="soft-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scale className="w-5 h-5 text-[var(--brand-primary)]" />
                  <h2 className="text-base font-bold">{t('ترازنامه لحظه‌ای (Balance Sheet)', 'Real-Time Balance Sheet')}</h2>
                  <SourceTraceButton trace={bs.trace} onInspect={onInspectTrace} />
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-success)]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {bs.balanced ? t('تراز کامل ✓', 'Balanced ✓') : t('نامتوازن', 'Out of balance')}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs tabular-nums">
                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-2">
                  <div className="font-bold text-[var(--brand-primary)]">{t('دارایی‌ها', 'Assets')}</div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('صندوق (نقد)', 'Cash')}</span>
                    <span>{formatMoney(bs.assets.cashRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('بانک', 'Bank')}</span>
                    <span>{formatMoney(bs.assets.bankRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('حساب‌های دریافتنی', 'Accounts Receivable')}</span>
                    <span>{formatMoney(bs.assets.accountsReceivableRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('اسناد دریافتنی (چک)', 'Notes Receivable')}</span>
                    <span>{formatMoney(bs.assets.notesReceivableRial)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[var(--border-hairline)] font-bold">
                    <span>{t('جمع دارایی‌ها', 'Total Assets')}</span>
                    <span>{formatMoney(bs.assets.totalAssetsRial)}</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] space-y-2">
                  <div className="font-bold text-[var(--brand-primary)]">{t('بدهی‌ها و حقوق صاحبان سرمایه', 'Liabilities & Equity')}</div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('حساب‌های پرداختنی', 'Accounts Payable')}</span>
                    <span>{formatMoney(bs.liabilities.accountsPayableRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('اسناد پرداختنی', 'Notes Payable')}</span>
                    <span>{formatMoney(bs.liabilities.notesPayableRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('مالیات ارزش افزوده', 'VAT Payable')}</span>
                    <span>{formatMoney(bs.liabilities.vatPayableRial)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">{t('سود انباشته عملیاتی', 'Operating Retained Earnings')}</span>
                    <span>{formatMoney(bs.equity.retainedOperatingEarningsRial)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[var(--border-hairline)] font-bold">
                    <span>{t('جمع بدهی + سرمایه', 'Total Liab. + Equity')}</span>
                    <span>{formatMoney(bs.liabilities.totalLiabilitiesRial + bs.equity.totalEquityRial)}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Cash Flow Statement + Valuation */}
            <section className="soft-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-5 h-5 text-[var(--brand-primary)]" />
                  <h2 className="text-base font-bold">{t('صورت جریان وجوه نقد و ارزش انبار', 'Cash Flow Statement & Inventory Value')}</h2>
                  <SourceTraceButton trace={cfStmt.trace} onInspect={onInspectTrace} />
                </div>
              </div>

              <div className="space-y-2.5 text-sm tabular-nums">
                <div className="p-3 rounded-xl bg-[var(--bg-canvas)] flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{t('کل ورودی نقد و بانک', 'Operating Cash Inflows')}</span>
                  <span className="font-bold text-[var(--status-success)]">+{formatMoney(cfStmt.operatingCashInRial)}</span>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-canvas)] flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{t('کل خروجی نقد و بانک', 'Operating Cash Outflows')}</span>
                  <span className="font-bold text-[var(--status-danger)]">-{formatMoney(cfStmt.operatingCashOutRial)}</span>
                </div>
                <div className="p-3 rounded-xl bg-[var(--brand-primary-soft)] flex items-center justify-between">
                  <span className="font-semibold text-[var(--brand-primary)]">{t('خالص جریان نقد عملیاتی', 'Net Operating Cash Flow')}</span>
                  <span className="font-bold text-[var(--brand-primary)]">{formatMoney(cfStmt.netOperatingCashFlowRial)}</span>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-canvas)] flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{t('ارزش موجودی انبار (بهای تمام‌شده)', 'Inventory Valuation (Cost)')}</span>
                  <span className="font-bold">{formatMoney(invAnalytics.totalCostValuationRial)}</span>
                </div>
              </div>
            </section>
          </div>

          {/* Product Profitability & Dead-Stock Analytics */}
          <section className="soft-card p-5 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">{t('سودآوری کالاها، کالاهای راکد و پیشنهاد سفارش', 'Product Profitability & Reorder Signals')}</h2>
            </div>
            <table className="w-full text-xs sm:text-sm tabular-nums">
              <thead>
                <tr className="text-[var(--text-secondary)] border-b border-[var(--border-hairline)] text-start">
                  <th className="py-2 font-medium">{t('کالا', 'Product')}</th>
                  <th className="py-2 font-medium">{t('موجودی', 'Stock')}</th>
                  <th className="py-2 font-medium">{t('تعداد فروش', 'Sold')}</th>
                  <th className="py-2 font-medium">{t('سود تخمینی', 'Est. Profit')}</th>
                  <th className="py-2 font-medium">{t('وضعیت و پیشنهاد', 'Signal')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {invAnalytics.rows.map((r) => (
                  <tr key={r.productId}>
                    <td className="py-2.5 font-medium">{r.productName}</td>
                    <td className="py-2.5">{formatNum(r.stockQty)}</td>
                    <td className="py-2.5">{formatNum(r.unitsSold)}</td>
                    <td className="py-2.5 font-semibold">{formatMoney(r.estimatedProfitRial)}</td>
                    <td className="py-2.5">
                      {r.reorderSuggestedQty > 0 ? (
                        <span className="text-xs font-semibold text-[var(--status-warning)]">
                          {t(`سفارش ${formatNum(r.reorderSuggestedQty)} عدد`, `Reorder ${r.reorderSuggestedQty}`)}
                        </span>
                      ) : r.isDeadStock ? (
                        <span className="text-xs text-[var(--text-secondary)]">{t('راکد (بدون فروش)', 'Slow / No sales')}</span>
                      ) : (
                        <span className="text-xs text-[var(--status-success)]">{t('نرمال ✓', 'Healthy ✓')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {activeSubTab === 'reports' && (
        <ReportsView
          workspace={workspace}
          onDownloadBackup={onDownloadBackup}
          onInspectTrace={onInspectTrace}
        />
      )}

      {activeSubTab === 'simulator' && (
        <section className="soft-card p-6 space-y-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[var(--brand-primary)]" />
                <h2 className="text-lg font-bold">{t('دوقلوی دیجیتال کسب‌وکار — شبیه‌سازی What-If', 'Business Digital Twin — What-If Simulator')}</h2>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                {t(
                  'تغییر قیمت، حجم فروش، تأخیر وصول مشتریان یا خرید موجودی مازاد را آزمایش کنید تا اثر قطعی روی سود و نقدینگی را ببینید.',
                  'Test pricing, demand, receivable collection delays, and extra inventory purchases deterministically.'
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="p-4 rounded-2xl bg-[var(--bg-canvas)] space-y-2 block">
              <div className="flex justify-between text-xs font-semibold">
                <span>{t('تغییر قیمت فروش', 'Price Change')}</span>
                <span className="text-[var(--brand-primary)] tabular-nums">{pricePct > 0 ? `+${pricePct}%` : `${pricePct}%`}</span>
              </div>
              <input
                type="range"
                min={-25}
                max={35}
                value={pricePct}
                onChange={(e) => setPricePct(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)]"
              />
            </label>

            <label className="p-4 rounded-2xl bg-[var(--bg-canvas)] space-y-2 block">
              <div className="flex justify-between text-xs font-semibold">
                <span>{t('تغییر حجم فروش', 'Sales Volume')}</span>
                <span className="text-[var(--brand-primary)] tabular-nums">{volumePct > 0 ? `+${volumePct}%` : `${volumePct}%`}</span>
              </div>
              <input
                type="range"
                min={-40}
                max={50}
                value={volumePct}
                onChange={(e) => setVolumePct(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)]"
              />
            </label>

            <label className="p-4 rounded-2xl bg-[var(--bg-canvas)] space-y-2 block">
              <div className="flex justify-between text-xs font-semibold">
                <span>{t('تأخیر وصول مشتریان', 'Collection Delay')}</span>
                <span className="text-[var(--brand-primary)] tabular-nums">{formatNum(delayDays)} {t('روز', 'days')}</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                value={delayDays}
                onChange={(e) => setDelayDays(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)]"
              />
            </label>

            <label className="p-4 rounded-2xl bg-[var(--bg-canvas)] space-y-2 block">
              <div className="flex justify-between text-xs font-semibold">
                <span>{t('خرید موجودی اضافه (تومان)', 'Extra Inventory (Toman)')}</span>
              </div>
              <input
                type="number"
                min={0}
                step={500000}
                value={extraStockToman}
                onChange={(e) => setExtraStockToman(Number(e.target.value) || 0)}
                className="w-full px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
              <div className="text-xs text-[var(--text-secondary)]">{t('فروش شبیه‌سازی‌شده', 'Simulated Revenue')}</div>
              <div className="text-lg font-bold mt-1">{formatMoney(simResult.projectedRevenueRial)}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
              <div className="text-xs text-[var(--text-secondary)]">{t('سود ناخالص', 'Gross Profit')}</div>
              <div className="text-lg font-bold mt-1">{formatMoney(simResult.projectedGrossProfitRial)}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
              <div className="text-xs text-[var(--text-secondary)]">{t('سود عملیاتی شبیه‌سازی‌شده', 'Simulated Operating Profit')}</div>
              <div
                className={`text-lg font-bold mt-1 ${
                  simResult.projectedOperatingProfitRial >= 0 ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'
                }`}
              >
                {formatMoney(simResult.projectedOperatingProfitRial)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--brand-primary-soft)] border border-[var(--brand-primary)]/20">
              <div className="text-xs text-[var(--brand-primary)]">{t('نقدینگی ۳۰ روزه پیش‌بینی‌شده', 'Simulated 30d Liquidity')}</div>
              <div className="text-lg font-bold mt-1 text-[var(--brand-primary)]">
                {formatMoney(simResult.projectedCash30dRial)}
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] text-xs space-y-1.5">
            <div className="font-bold">{lang === 'en' ? simResult.summaryTextEn : simResult.summaryTextFa}</div>
            <div className="text-[var(--text-secondary)]">
              {t('فرض‌های مدل:', 'Model assumptions:')} {simResult.assumptions.join(' · ')}
            </div>
          </div>
        </section>
      )}

      {activeSubTab === 'automations' && (
        <section className="soft-card p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Bot className="w-5 h-5 text-[var(--brand-primary)]" />
              <span>{t('اتوماسیون‌های هوشمند با زبان طبیعی', 'Natural-Language Workflow Automations')}</span>
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              {t(
                'قاعده خود را به فارسی یا انگلیسی بنویسید تا سیستم به قانون اجرایی و قابل پایش تبدیلش کند.',
                'Describe a rule in plain language to monitor overdue invoices, low stock, or expiring batches.'
              )}
            </p>
          </div>

          <form onSubmit={handleCreateAutomation} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={autoPrompt}
              onChange={(e) => setAutoPrompt(e.target.value)}
              placeholder={t(
                'مثلاً: هر صبح مشتریان معوق یا بچ‌های نزدیک انقضا را بررسی و گزارش کن',
                'e.g. Check overdue customers and expiring medical batches every morning'
              )}
              className="flex-1 h-11 px-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
            />
            <button
              type="submit"
              disabled={autoBusy || !autoPrompt.trim()}
              className="h-11 px-5 rounded-2xl bg-[var(--brand-primary)] text-white text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t('ساخت قانون خودکار', 'Create Automation')}</span>
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {workspace.automations.map((rule) => (
              <div
                key={rule.id}
                className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">{rule.title}</div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5">{rule.actionSummary}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleAutomation(rule.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                      rule.enabled
                        ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {rule.enabled ? t('فعال', 'Active') : t('متوقف', 'Paused')}
                  </button>
                </div>

                {rule.lastResultSummary && (
                  <div className="text-xs p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                    <span className="font-semibold">{t('آخرین خروجی:', 'Last run:')}</span> {rule.lastResultSummary}
                    {rule.lastRunAt && (
                      <span className="text-[var(--text-secondary)]"> ({formatDate(rule.lastRunAt)})</span>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleRunAutomation(rule.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] text-xs font-medium cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                    <span>{t('اجرای فوری', 'Run Now')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
