import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Layers,
  Lock,
  PackageCheck,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { performThreeWayMatch } from '../engine/accounting.ts';
import { computeFourBucketStock } from '../engine/inventory.ts';
import { formatToman } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { useI18n } from '../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { GlassCard } from './os/GlassPrimitives.tsx';

interface OperationsStockAndMatchPanelProps {
  mode: 'inventory' | 'sales' | 'purchases';
  workspace: WorkspaceSnapshot;
  onOpenApprovals?: () => void;
  onOpenInventory?: () => void;
}

export function OperationsStockAndMatchPanel({
  mode,
  workspace,
  onOpenApprovals,
  onOpenInventory,
}: OperationsStockAndMatchPanelProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));
  const [onlyConstrained, setOnlyConstrained] = useState(false);

  const stockSummary = useMemo(
    () =>
      computeFourBucketStock(workspace.products, workspace.invoices, workspace.batches),
    [workspace.products, workspace.invoices, workspace.batches]
  );

  const matchIssues = useMemo(
    () => performThreeWayMatch(workspace.invoices, workspace.products),
    [workspace.invoices, workspace.products]
  );

  const purchasePipeline = useMemo(() => {
    const orders = workspace.invoices.filter(
      (i) => i.type === 'purchase' && i.status !== 'reversed' && i.docKind === 'order'
    ).length;
    const awaitingReceipt = workspace.invoices.filter(
      (i) => i.type === 'purchase' && i.status === 'draft' && i.docKind !== 'order'
    ).length;
    const posted = workspace.invoices.filter(
      (i) => i.type === 'purchase' && i.status === 'confirmed'
    ).length;
    return { orders, awaitingReceipt, posted };
  }, [workspace.invoices]);

  const visibleRows = useMemo(() => {
    const base = onlyConstrained
      ? stockSummary.rows.filter((r) => r.needsRestock)
      : stockSummary.rows;
    return base.slice(0, 8);
  }, [stockSummary.rows, onlyConstrained]);

  if (mode === 'sales') {
    return (
      <GlassCard as="section" className="p-4 space-y-3" aria-label={t('وضعیت موجودی قابل فروش', 'Sellable stock readiness')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
            <PackageCheck className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            <span>{t('آمادگی فروش بر اساس موجودی چهارگانه', 'Sales Readiness — 4-Bucket Stock')}</span>
          </div>
          {onOpenInventory && (
            <button
              type="button"
              onClick={onOpenInventory}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              {t('مشاهده جزئیات انبار', 'View Inventory')}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('قابل فروش واقعی', 'Available to Sell')}</div>
            <div className="text-base font-bold text-[var(--status-success)] mt-0.5">{fmtNum(stockSummary.totalAvailableToSellQty)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('رزروشده در سفارش/پیش‌نویس', 'Reserved')}</div>
            <div className="text-base font-bold text-[var(--brand-primary)] mt-0.5">{fmtNum(stockSummary.totalReservedQty)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('قرنطینه / بلوکه‌شده', 'Quarantined')}</div>
            <div className="text-base font-bold text-[var(--status-warning)] mt-0.5">{fmtNum(stockSummary.totalQuarantinedQty)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('کالا با کمبود فروش', 'Constrained SKUs')}</div>
            <div className={`text-base font-bold mt-0.5 ${stockSummary.constrainedCount > 0 ? 'text-[var(--status-danger)]' : 'text-[var(--text-primary)]'}`}>
              {fmtNum(stockSummary.constrainedCount)}
            </div>
          </div>
        </div>
      </GlassCard>
    );
  }

  if (mode === 'purchases') {
    return (
      <GlassCard as="section" className="p-4 space-y-3" aria-label={t('زنجیره خرید و تطبیق سه‌جانبه', 'Procurement pipeline and 3-way match')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
            <ClipboardList className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            <span>{t('تفکیک زنجیره خرید (سفارش ← رسید ← فاکتور) و تطبیق سه‌جانبه', 'Procurement Flow & 3-Way Match')}</span>
          </div>
          {onOpenApprovals && (
            <button
              type="button"
              onClick={onOpenApprovals}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              {t('بازبینی در صف تأییدها', 'Review in Approvals')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('سفارش خرید باز', 'Open Orders')}</div>
            <div className="text-base font-bold text-[var(--brand-primary)] mt-0.5">{fmtNum(purchasePipeline.orders)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('در انتظار رسید / تأیید', 'Awaiting Receipt')}</div>
            <div className="text-base font-bold text-[var(--status-warning)] mt-0.5">{fmtNum(purchasePipeline.awaitingReceipt)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('فاکتور قطعی‌شده', 'Posted Invoices')}</div>
            <div className="text-base font-bold text-[var(--status-success)] mt-0.5">{fmtNum(purchasePipeline.posted)}</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
            <div className="text-[var(--text-secondary)]">{t('واحد در راه انبار', 'In-Transit Units')}</div>
            <div className="text-base font-bold text-[var(--text-primary)] mt-0.5">{fmtNum(stockSummary.totalInTransitQty)}</div>
          </div>
        </div>

        {matchIssues.length > 0 ? (
          <div className="rounded-2xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 space-y-1.5 text-xs">
            <div className="font-bold text-[var(--status-warning)] flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{t(`${fmtNum(matchIssues.length)} هشدار تطبیق سه‌جانبه شناسایی شد`, `${fmtNum(matchIssues.length)} 3-way match alert(s) detected`)}</span>
            </div>
            {matchIssues.slice(0, 3).map((iss, i) => (
              <div key={`${iss.invoiceId}_${i}`} className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-primary)]">
                <span>{iss.description}</span>
                <span className="font-bold tabular-nums text-[var(--status-danger)]">
                  {formatToman(Math.abs(iss.varianceRial))}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-[var(--status-success)] font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{t('هیچ مغایرت قیمت (>۱۰٪) یا فاکتور تکراری در خریدها دیده نشد.', 'No price variances (>10%) or suspected duplicate invoices found.')}</span>
          </div>
        )}
      </GlassCard>
    );
  }

  // mode === 'inventory'
  return (
    <GlassCard as="section" className="p-4 space-y-4" aria-label={t('موجودی چهارگانه انبار', 'Four-bucket inventory visibility')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              {t('تفکیک چهارگانه موجودی انبار', '4-Bucket Stock Visibility')}
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {t(
                'موجودی واقعی = فیزیکی − رزروشده فروش − قرنطینه (به‌علاوه پیگیری واحدهای در راه خرید)',
                'Available to Sell = On Hand − Reserved − Quarantined (plus In-Transit tracking)'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOnlyConstrained((v) => !v)}
          className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium border cursor-pointer transition-colors ${
            onlyConstrained
              ? 'bg-[var(--status-warning)] text-white border-[var(--status-warning)]'
              : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
          }`}
        >
          {t(`فقط اقلام محدود (${fmtNum(stockSummary.constrainedCount)})`, `Constrained only (${fmtNum(stockSummary.constrainedCount)})`)}
        </button>
      </div>

      {/* 4 Summary Counters + Real Available */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
        <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
          <div className="text-[var(--text-secondary)]">{t('فیزیکی', 'On Hand')}</div>
          <div className="text-base font-bold text-[var(--text-primary)] mt-0.5">{fmtNum(stockSummary.totalOnHandQty)}</div>
        </div>
        <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
          <div className="text-[var(--text-secondary)] flex items-center gap-1">
            <Lock className="w-3 h-3 text-[var(--brand-primary)] shrink-0" />
            <span>{t('رزروشده', 'Reserved')}</span>
          </div>
          <div className="text-base font-bold text-[var(--brand-primary)] mt-0.5">{fmtNum(stockSummary.totalReservedQty)}</div>
        </div>
        <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
          <div className="text-[var(--text-secondary)] flex items-center gap-1">
            <AlertTriangle className="w-3 h-3 text-[var(--status-warning)] shrink-0" />
            <span>{t('قرنطینه', 'Quarantined')}</span>
          </div>
          <div className="text-base font-bold text-[var(--status-warning)] mt-0.5">{fmtNum(stockSummary.totalQuarantinedQty)}</div>
        </div>
        <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
          <div className="text-[var(--text-secondary)] flex items-center gap-1">
            <Truck className="w-3 h-3 text-[var(--text-secondary)] shrink-0" />
            <span>{t('در راه', 'In Transit')}</span>
          </div>
          <div className="text-base font-bold text-[var(--text-primary)] mt-0.5">{fmtNum(stockSummary.totalInTransitQty)}</div>
        </div>
        <div className="rounded-2xl bg-[var(--brand-primary-soft)]/70 border border-[var(--brand-primary)]/30 p-3 col-span-2 sm:col-span-1">
          <div className="text-[var(--brand-primary)] font-semibold">{t('قابل فروش', 'Available')}</div>
          <div className="text-base font-bold text-[var(--status-success)] mt-0.5">{fmtNum(stockSummary.totalAvailableToSellQty)}</div>
        </div>
      </div>

      {/* Per-Product Breakdown Table */}
      {visibleRows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
          <table className="w-full text-xs text-start tabular-nums">
            <thead className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-2.5 px-3 text-start font-semibold">{t('کالا', 'Product')}</th>
                <th className="py-2.5 px-2.5 text-end font-semibold">{t('فیزیکی', 'On Hand')}</th>
                <th className="py-2.5 px-2.5 text-end font-semibold">{t('رزرو', 'Reserved')}</th>
                <th className="py-2.5 px-2.5 text-end font-semibold">{t('قرنطینه', 'Quarantined')}</th>
                <th className="py-2.5 px-2.5 text-end font-semibold">{t('در راه', 'In Transit')}</th>
                <th className="py-2.5 px-3 text-end font-semibold">{t('قابل فروش', 'Available')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {visibleRows.map((row) => (
                <tr key={row.productId}>
                  <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">{row.productName}</td>
                  <td className="py-2.5 px-2.5 text-end">{fmtNum(row.onHandQty)}</td>
                  <td className="py-2.5 px-2.5 text-end text-[var(--brand-primary)]">{fmtNum(row.reservedQty)}</td>
                  <td className="py-2.5 px-2.5 text-end text-[var(--status-warning)]">{fmtNum(row.quarantinedQty)}</td>
                  <td className="py-2.5 px-2.5 text-end text-[var(--text-secondary)]">{fmtNum(row.inTransitQty)}</td>
                  <td
                    className={`py-2.5 px-3 text-end font-bold ${
                      row.needsRestock ? 'text-[var(--status-danger)]' : 'text-[var(--status-success)]'
                    }`}
                  >
                    {fmtNum(row.availableToSellQty)} {row.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
}
