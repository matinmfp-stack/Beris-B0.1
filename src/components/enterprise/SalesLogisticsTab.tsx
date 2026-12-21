import { useState } from 'react';
import { PackageCheck, Truck } from 'lucide-react';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, mutateApiJson } from '../../lib/apiClient.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

export interface SalesLogisticsOverview {
  orders: Array<{
    id: string;
    number: string;
    partyId: string;
    partyName: string;
    warehouseId: string;
    status: string;
    lines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number; deliveredQty?: number }>;
    totalAmountRial: number;
    expectedDeliveryIso: string | null;
    notes: string;
    createdAtIso: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    invoiceReady: boolean;
  }>;
  reservations: Array<{
    id: string;
    salesOrderId: string;
    productId: string;
    warehouseId: string;
    reservedQty: number;
    releasedQty: number;
    status: string;
  }>;
  deliveries: Array<{
    id: string;
    number: string;
    salesOrderId: string | null;
    partyId: string;
    partyName: string;
    warehouseId: string;
    driverName: string;
    vehicleInfo: string;
    routeLabel: string;
    status: string;
    lines: Array<{ productId: string; productName: string; qty: number }>;
    transportCostRial: number;
    dispatchedAtIso: string | null;
    deliveredAtIso: string | null;
    proofOfDeliveryNote: string;
    failureReason: string;
    customerReturnId: string | null;
  }>;
  permissions: { canCreateOrder: boolean; canDispatch: boolean; canReturnDelivery: boolean };
}

interface Props {
  data: SalesLogisticsOverview | null;
  workspace: WorkspaceSnapshot;
  authToken: string | null;
  onSuccess: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}

const SO_STATUS_LABELS: Record<string, [string, string]> = {
  draft: ['پیش‌نویس (بدون رزرو)', 'Draft (no reservation)'],
  reserved: ['رزروشده', 'Reserved'],
  partially_delivered: ['ارسال جزئی', 'Partially delivered'],
  delivered: ['تحویل کامل', 'Delivered'],
  cancelled: ['لغوشده', 'Cancelled'],
};

const DLV_STATUS_LABELS: Record<string, [string, string]> = {
  in_transit: ['در حال ارسال', 'In transit'],
  delivered: ['تحویل‌شده', 'Delivered'],
  failed: ['تحویل ناموفق', 'Failed'],
  returned: ['برگشت‌خورده', 'Returned'],
};

export function SalesLogisticsTab({ data, workspace, authToken, onSuccess, onError }: Props) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [partyId, setPartyId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [priceRial, setPriceRial] = useState('');

  // Dispatch modal-free inline controls
  const [dispatchQtyBySo, setDispatchQtyBySo] = useState<Record<string, string>>({});
  const [driverBySo, setDriverBySo] = useState<Record<string, string>>({});
  const [podByDlv, setPodByDlv] = useState<Record<string, string>>({});
  const [failureReasonByDlv, setFailureReasonByDlv] = useState<Record<string, string>>({});

  const warehouses = workspace.warehouses ?? [];

  const handleCreateOrder = async () => {
    const resolvedParty = partyId || workspace.parties[0]?.id;
    const resolvedWh = warehouseId || warehouses[0]?.id;
    const prod = workspace.products.find((p) => p.id === productId) ?? workspace.products[0];
    if (!resolvedParty || !resolvedWh || !prod) {
      onError(t('ابتدا مشتری، انبار و حداقل یک کالا تعریف کنید.', 'Define a customer, warehouse, and product first.'));
      return;
    }
    const orderQty = Math.max(1, Math.trunc(Number(qty) || 1));
    const unitPriceRial = priceRial ? Math.max(0, Math.trunc(Number(priceRial))) : prod.unitPriceRial;

    try {
      await mutateApiJson({
        url: '/api/enterprise/sales-orders',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          partyId: resolvedParty,
          warehouseId: resolvedWh,
          lines: [{ productId: prod.id, qty: orderQty, unitPriceRial }],
        },
      });
      setQty('1');
      setPriceRial('');
      await onSuccess(t('سفارش فروش پیش‌نویس ثبت شد (موجودی تغییر نکرد) ✓', 'Draft sales order created (stock unchanged) ✓'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ثبت سفارش فروش.', 'Failed to create sales order.'));
    }
  };

  return (
    <div className="space-y-4">
      {data?.permissions.canCreateOrder !== false && (
        <GlassCard as="section" className="space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            {t('ثبت سفارش فروش جدید (SO)', 'New Sales Order (SO)')}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <select
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {workspace.parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <select
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {workspace.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder={t('تعداد', 'Qty')}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
            <input
              type="number"
              min={0}
              value={priceRial}
              onChange={(e) => setPriceRial(e.target.value)}
              placeholder={t('قیمت واحد (ریال)', 'Unit price (Rial)')}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
            <button
              type="button"
              onClick={() => void handleCreateOrder()}
              className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
            >
              {t('ثبت سفارش فروش', 'Create SO')}
            </button>
          </div>
        </GlassCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <PackageCheck className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>
              {t('سفارش‌های فروش و رزرو موجودی', 'Sales Orders & Reservations')} ({fmtNum(data?.orders.length ?? 0)})
            </span>
          </h3>
          {(data?.orders.length ?? 0) === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {t('هنوز سفارش فروشی ثبت نشده است.', 'No sales orders yet.')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {data?.orders.map((so) => {
                const firstLine = so.lines[0];
                const remaining = firstLine ? Math.max(0, firstLine.qty - (firstLine.deliveredQty ?? 0)) : 0;
                const statusLabel = SO_STATUS_LABELS[so.status]
                  ? isEn
                    ? SO_STATUS_LABELS[so.status][1]
                    : SO_STATUS_LABELS[so.status][0]
                  : so.status;
                return (
                  <div key={so.id} className="py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold">{so.number}</span>
                        <span className="text-[var(--text-secondary)]">
                          {' · '}{so.partyName} · {formatToman(so.totalAmountRial)}
                        </span>
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {statusLabel}
                          {so.invoiceNumber && (
                            <span className="text-[var(--status-success)]">
                              {' · '}{t('فاکتور', 'Invoice')} {so.invoiceNumber}
                            </span>
                          )}
                          {firstLine && (
                            <>
                              {' · '}{firstLine.productName}: {fmtNum(firstLine.deliveredQty ?? 0)}/{fmtNum(firstLine.qty)}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {so.status === 'draft' && (
                          <button
                          type="button"
                          onClick={async () => {
                            try {
                              await mutateApiJson({
                                url: `/api/enterprise/sales-orders/${so.id}/reserve`,
                                method: 'POST',
                                token: authToken,
                                body: {},
                              });
                              await onSuccess(t(`موجودی سفارش ${so.number} رزرو شد ✓`, `Reserved stock for ${so.number} ✓`));
                            } catch (err) {
                              onError(err instanceof Error ? err.message : t('رزرو ناموفق بود.', 'Reserve failed.'));
                            }
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer"
                        >
                            {t('رزرو موجودی', 'Reserve')}
                          </button>
                        )}
                        {so.invoiceReady && !so.invoiceId && data.permissions.canCreateOrder && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await mutateApiJson({
                                  url: `/api/enterprise/sales-orders/${so.id}/invoice-draft`,
                                  method: 'POST',
                                  token: authToken,
                                  idempotencyKey: createIdempotencyKey(),
                                  body: {},
                                });
                                await onSuccess(
                                  t(
                                    `پیش‌نویس فاکتور سفارش ${so.number} ایجاد شد. موجودی دوباره کسر نشده است.`,
                                    `Invoice draft created for ${so.number}. Stock was not deducted again.`
                                  )
                                );
                              } catch (err) {
                                onError(err instanceof Error ? err.message : t('ایجاد پیش‌نویس فاکتور ناموفق بود.', 'Invoice draft creation failed.'));
                              }
                            }}
                            className="min-h-[30px] px-2.5 rounded-lg bg-[var(--status-success)]/15 text-[var(--status-success)] font-semibold cursor-pointer"
                          >
                            {t('ایجاد پیش‌نویس فاکتور', 'Create invoice draft')}
                          </button>
                        )}
                      </div>
                    </div>

                    {data.permissions.canDispatch &&
                      firstLine &&
                      remaining > 0 &&
                      so.status !== 'cancelled' &&
                      so.status !== 'delivered' && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="number"
                            min={1}
                            max={remaining}
                            value={dispatchQtyBySo[so.id] ?? String(remaining)}
                            onChange={(e) => setDispatchQtyBySo((prev) => ({ ...prev, [so.id]: e.target.value }))}
                            className="min-h-[32px] w-20 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs tabular-nums"
                            aria-label={t('مقدار ارسال', 'Dispatch qty')}
                          />
                          <input
                            type="text"
                            value={driverBySo[so.id] ?? ''}
                            onChange={(e) => setDriverBySo((prev) => ({ ...prev, [so.id]: e.target.value }))}
                            placeholder={t('نام راننده/پیک', 'Driver name')}
                            className="min-h-[32px] flex-1 min-w-[120px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const sendQty = Math.max(1, Math.min(remaining, Math.trunc(Number(dispatchQtyBySo[so.id] ?? remaining))));
                              try {
                                await mutateApiJson({
                                  url: '/api/enterprise/deliveries',
                                  method: 'POST',
                                  token: authToken,
                                  idempotencyKey: createIdempotencyKey(),
                                  body: {
                                    salesOrderId: so.id,
                                    driverName: driverBySo[so.id] ?? '',
                                    lines: [{ productId: firstLine.productId, qty: sendQty }],
                                  },
                                });
                                setDispatchQtyBySo((prev) => {
                                  const next = { ...prev };
                                  delete next[so.id];
                                  return next;
                                });
                                await onSuccess(t(`حواله ارسال ${fmtNum(sendQty)} عدد ثبت شد ✓`, `Dispatched ${sendQty} units ✓`));
                              } catch (err) {
                                onError(err instanceof Error ? err.message : t('خطا در ارسال حواله.', 'Dispatch failed.'));
                              }
                            }}
                            className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                          >
                            {t('ارسال حواله', 'Dispatch')}
                          </button>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <Truck className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>
              {t('حواله‌های ارسال و اثبات تحویل (PoD)', 'Deliveries & Proof of Delivery')} ({fmtNum(data?.deliveries.length ?? 0)})
            </span>
          </h3>
          {(data?.deliveries.length ?? 0) === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {t('هنوز حواله ارسالی صادر نشده است.', 'No delivery orders dispatched yet.')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {data?.deliveries.map((dlv) => {
                const label = DLV_STATUS_LABELS[dlv.status]
                  ? isEn
                    ? DLV_STATUS_LABELS[dlv.status][1]
                    : DLV_STATUS_LABELS[dlv.status][0]
                  : dlv.status;
                return (
                  <div key={dlv.id} className="py-2.5 space-y-2">
                    <div>
                      <span className="font-bold">{dlv.number}</span>
                      <span className="text-[var(--text-secondary)]">
                        {' · '}{dlv.partyName}
                        {dlv.driverName ? ` · ${dlv.driverName}` : ''}
                      </span>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {label}
                        {dlv.proofOfDeliveryNote ? ` · ${t('رسید:', 'PoD:')} ${dlv.proofOfDeliveryNote}` : ''}
                      </div>
                    </div>
                    {dlv.status === 'in_transit' && data.permissions.canDispatch && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={podByDlv[dlv.id] ?? ''}
                            onChange={(e) => setPodByDlv((prev) => ({ ...prev, [dlv.id]: e.target.value }))}
                            placeholder={t('نام گیرنده یا توضیح تحویل (PoD)', 'Receiver / PoD note')}
                            className="min-h-[32px] flex-1 min-w-[140px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await mutateApiJson({
                                  url: `/api/enterprise/deliveries/${dlv.id}/status`,
                                  method: 'POST',
                                  token: authToken,
                                  idempotencyKey: createIdempotencyKey(),
                                  body: { status: 'delivered', proofOfDeliveryNote: podByDlv[dlv.id] ?? 'تحویل کامل' },
                                });
                                await onSuccess(t(`تحویل حواله ${dlv.number} ثبت شد ✓`, `${dlv.number} marked delivered ✓`));
                              } catch (err) {
                                onError(err instanceof Error ? err.message : t('خطا در ثبت تحویل.', 'Delivery update failed.'));
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[var(--status-success)]/15 text-[var(--status-success)] font-semibold cursor-pointer"
                          >
                            {t('تأیید تحویل', 'Mark Delivered')}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={failureReasonByDlv[dlv.id] ?? ''}
                            onChange={(e) => setFailureReasonByDlv((prev) => ({ ...prev, [dlv.id]: e.target.value }))}
                            placeholder={t('علت عدم تحویل', 'Reason delivery failed')}
                            className="min-h-[32px] flex-1 min-w-[140px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const reason = (failureReasonByDlv[dlv.id] ?? '').trim();
                              if (reason.length < 2) {
                                onError(t('علت عدم تحویل را وارد کنید.', 'Enter a reason for failed delivery.'));
                                return;
                              }
                              try {
                                await mutateApiJson({
                                  url: `/api/enterprise/deliveries/${dlv.id}/status`,
                                  method: 'POST',
                                  token: authToken,
                                  idempotencyKey: createIdempotencyKey(),
                                  body: { status: 'failed', failureReason: reason },
                                });
                                await onSuccess(t(`عدم تحویل حواله ${dlv.number} ثبت شد.`, `${dlv.number} marked as failed.`));
                              } catch (err) {
                                onError(err instanceof Error ? err.message : t('ثبت عدم تحویل ناموفق بود.', 'Failed to record failed delivery.'));
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[var(--status-danger)]/10 text-[var(--status-danger)] font-semibold cursor-pointer"
                          >
                            {t('ثبت عدم تحویل', 'Mark Failed')}
                          </button>
                        </div>
                      </div>
                    )}
                    {dlv.status === 'failed' && data.permissions.canReturnDelivery && !dlv.customerReturnId && (
                      <div className="flex flex-wrap gap-2">
                        <input
                          value={failureReasonByDlv[dlv.id] ?? ''}
                          onChange={(e) => setFailureReasonByDlv((prev) => ({ ...prev, [dlv.id]: e.target.value }))}
                          placeholder={t('شرح بازگشت فیزیکی کالا به انبار', 'Describe physical return to warehouse')}
                          className="min-h-[32px] flex-1 min-w-[140px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const reason = (failureReasonByDlv[dlv.id] ?? '').trim();
                            if (reason.length < 3) {
                              onError(t('شرح بازگشت کالا باید حداقل ۳ نویسه باشد.', 'Enter at least 3 characters describing the return.'));
                              return;
                            }
                            try {
                              await mutateApiJson({
                                url: `/api/enterprise/deliveries/${dlv.id}/status`,
                                method: 'POST',
                                token: authToken,
                                idempotencyKey: createIdempotencyKey(),
                                body: { status: 'returned', failureReason: reason },
                              });
                              await onSuccess(t(`حواله ${dlv.number} به قرنطینه کنترل کیفیت منتقل شد.`, `${dlv.number} was routed to quality quarantine.`));
                            } catch (err) {
                              onError(err instanceof Error ? err.message : t('ثبت بازگشت کالا ناموفق بود.', 'Failed to record the returned goods.'));
                            }
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg bg-[var(--status-warning)]/15 text-[var(--status-warning)] font-semibold cursor-pointer"
                        >
                          {t('ثبت بازگشت به قرنطینه', 'Return to quarantine')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
