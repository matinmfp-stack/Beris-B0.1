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
  partially_delivered: ['ارسال جزئی', 'Partially dispatched'],
  in_transit: ['در حال ارسال', 'In transit'],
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
  const [orderLines, setOrderLines] = useState<Array<{ id: number; productId: string; qty: string; unitPriceRial: string }>>([
    { id: 1, productId: '', qty: '1', unitPriceRial: '' },
  ]);
  const [nextOrderLineId, setNextOrderLineId] = useState(2);

  // Dispatch modal-free inline controls
  const [dispatchQtyBySo, setDispatchQtyBySo] = useState<Record<string, string>>({});
  const [driverBySo, setDriverBySo] = useState<Record<string, string>>({});
  const [podByDlv, setPodByDlv] = useState<Record<string, string>>({});
  const [failureReasonByDlv, setFailureReasonByDlv] = useState<Record<string, string>>({});

  const warehouses = workspace.warehouses ?? [];

  const handleCreateOrder = async () => {
    const resolvedParty = partyId || workspace.parties[0]?.id;
    const resolvedWh = warehouseId || warehouses[0]?.id;
    if (!resolvedParty || !resolvedWh || workspace.products.length === 0) {
      onError(t('ابتدا مشتری، انبار و حداقل یک کالا تعریف کنید.', 'Define a customer, warehouse, and product first.'));
      return;
    }

    const normalizedLines = orderLines.map((line) => {
      const product = workspace.products.find((item) => item.id === line.productId);
      const quantity = Number(line.qty);
      const rawPrice = line.unitPriceRial.trim() === '' ? product?.unitPriceRial : Number(line.unitPriceRial);
      return {
        product,
        productId: line.productId,
        qty: quantity,
        unitPriceRial: rawPrice,
      };
    });
    if (
      normalizedLines.some((line) =>
        !line.product ||
        !Number.isSafeInteger(line.qty) ||
        line.qty <= 0 ||
        !Number.isSafeInteger(line.unitPriceRial) ||
        Number(line.unitPriceRial) < 0
      )
    ) {
      onError(t('کالا، تعداد و قیمت هر ردیف را بررسی کنید.', 'Check the product, quantity, and price on every line.'));
      return;
    }
    const productIds = normalizedLines.map((line) => line.productId);
    if (new Set(productIds).size !== productIds.length) {
      onError(t('هر کالا را فقط یک بار اضافه کنید و تعداد را در همان ردیف وارد کنید.', 'Add each product once and enter its quantity on that line.'));
      return;
    }

    try {
      await mutateApiJson({
        url: '/api/enterprise/sales-orders',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          partyId: resolvedParty,
          warehouseId: resolvedWh,
          lines: normalizedLines.map((line) => ({
            productId: line.productId,
            qty: line.qty,
            unitPriceRial: Number(line.unitPriceRial),
          })),
        },
      });
      setOrderLines([{ id: 1, productId: '', qty: '1', unitPriceRial: '' }]);
      setNextOrderLineId(2);
      await onSuccess(t('سفارش فروش پیش‌نویس ثبت شد؛ موجودی هنوز تغییر نکرده است ✓', 'Draft sales order created; stock remains unchanged ✓'));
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
              aria-label={t('مشتری سفارش', 'Order customer')}
            >
              <option value="">{t('انتخاب مشتری', 'Select customer')}</option>
              {workspace.parties.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
              aria-label={t('انبار سفارش', 'Order warehouse')}
            >
              <option value="">{t('انتخاب انبار', 'Select warehouse')}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {t('اقلام سفارش', 'Order lines')}
              </span>
              <button
                type="button"
                onClick={() => {
                  setOrderLines((prev) => [...prev, { id: nextOrderLineId, productId: '', qty: '1', unitPriceRial: '' }]);
                  setNextOrderLineId((value) => value + 1);
                }}
                className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold cursor-pointer"
              >
                {t('+ افزودن کالا', '+ Add product')}
              </button>
            </div>
            {orderLines.map((line, index) => (
              <div key={line.id} className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(72px,0.7fr)_minmax(110px,1fr)_auto] gap-2">
                <select
                  value={line.productId}
                  onChange={(e) => setOrderLines((prev) => prev.map((item) => item.id === line.id ? { ...item, productId: e.target.value } : item))}
                  className="min-h-[38px] min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                  aria-label={t(`کالای ردیف ${index + 1}`, `Product line ${index + 1}`)}
                >
                  <option value="">{t('انتخاب کالا', 'Select product')}</option>
                  {workspace.products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={line.qty}
                  onChange={(e) => setOrderLines((prev) => prev.map((item) => item.id === line.id ? { ...item, qty: e.target.value } : item))}
                  placeholder={t('تعداد', 'Qty')}
                  aria-label={t(`تعداد ردیف ${index + 1}`, `Quantity line ${index + 1}`)}
                  className="min-h-[38px] min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
                />
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={line.unitPriceRial}
                  onChange={(e) => setOrderLines((prev) => prev.map((item) => item.id === line.id ? { ...item, unitPriceRial: e.target.value } : item))}
                  placeholder={t('قیمت واحد؛ خالی = قیمت کالا', 'Unit price; blank = product price')}
                  aria-label={t(`قیمت ردیف ${index + 1}`, `Unit price line ${index + 1}`)}
                  className="min-h-[38px] min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
                />
                <button
                  type="button"
                  disabled={orderLines.length === 1}
                  onClick={() => setOrderLines((prev) => prev.filter((item) => item.id !== line.id))}
                  className="min-h-[38px] px-3 rounded-xl border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-30 disabled:cursor-not-allowed"
                  aria-label={t(`حذف ردیف ${index + 1}`, `Remove line ${index + 1}`)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end">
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
                const remainingLines = so.lines
                  .map((line) => ({
                    ...line,
                    remainingQty: Math.max(0, line.qty - (line.deliveredQty ?? 0)),
                    inputKey: `${so.id}:${line.productId}`,
                  }))
                  .filter((line) => line.remainingQty > 0);
                const statusLabel = SO_STATUS_LABELS[so.status]
                  ? isEn
                    ? SO_STATUS_LABELS[so.status][1]
                    : SO_STATUS_LABELS[so.status][0]
                  : so.status;
                return (
                  <div key={so.id} className="py-2.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-bold">{so.number}</span>
                        <span className="text-[var(--text-secondary)]">
                          {' · '}{so.partyName} · {formatToman(so.totalAmountRial)}
                        </span>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {statusLabel}
                          {so.invoiceNumber && (
                            <span className="text-[var(--status-success)]">
                              {' · '}{t('فاکتور', 'Invoice')} {so.invoiceNumber}
                            </span>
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
                                  idempotencyKey: createIdempotencyKey(),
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

                    <div className="space-y-1 rounded-xl bg-[var(--bg-canvas)]/70 px-3 py-2">
                      {so.lines.map((line) => (
                        <div key={line.productId} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-[var(--text-secondary)]">{line.productName}</span>
                          <span className="font-medium tabular-nums">
                            {fmtNum(line.deliveredQty ?? 0)} {t('ارسال‌شده', 'dispatched')} / {fmtNum(line.qty)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {data.permissions.canDispatch &&
                      remainingLines.length > 0 &&
                      so.status !== 'cancelled' &&
                      so.status !== 'delivered' && (
                        <div className="space-y-2 pt-1">
                          <input
                            type="text"
                            value={driverBySo[so.id] ?? ''}
                            onChange={(e) => setDriverBySo((prev) => ({ ...prev, [so.id]: e.target.value }))}
                            placeholder={t('نام راننده/پیک', 'Driver name')}
                            className="min-h-[32px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                          />
                          {remainingLines.map((line) => (
                            <div key={line.productId} className="flex flex-wrap items-center gap-2">
                              <span className="min-w-[110px] flex-1 text-[11px] text-[var(--text-secondary)]">
                                {line.productName} · {t('مانده', 'Remaining')} {fmtNum(line.remainingQty)}
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={line.remainingQty}
                                value={dispatchQtyBySo[line.inputKey] ?? String(line.remainingQty)}
                                onChange={(e) => setDispatchQtyBySo((prev) => ({ ...prev, [line.inputKey]: e.target.value }))}
                                className="min-h-[32px] w-20 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs tabular-nums"
                                aria-label={t(`مقدار ارسال ${line.productName}`, `Dispatch quantity ${line.productName}`)}
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  const sendQty = Math.max(
                                    1,
                                    Math.min(line.remainingQty, Math.trunc(Number(dispatchQtyBySo[line.inputKey] ?? line.remainingQty)))
                                  );
                                  try {
                                    await mutateApiJson({
                                      url: '/api/enterprise/deliveries',
                                      method: 'POST',
                                      token: authToken,
                                      idempotencyKey: createIdempotencyKey(),
                                      body: {
                                        salesOrderId: so.id,
                                        driverName: driverBySo[so.id] ?? '',
                                        lines: [{ productId: line.productId, qty: sendQty }],
                                      },
                                    });
                                    setDispatchQtyBySo((prev) => {
                                      const next = { ...prev };
                                      delete next[line.inputKey];
                                      return next;
                                    });
                                    await onSuccess(
                                      t(
                                        `حواله ارسال ${fmtNum(sendQty)} عدد از «${line.productName}» ثبت شد ✓`,
                                        `Dispatched ${sendQty} units of ${line.productName} ✓`
                                      )
                                    );
                                  } catch (err) {
                                    onError(err instanceof Error ? err.message : t('خطا در ارسال حواله.', 'Dispatch failed.'));
                                  }
                                }}
                                className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                              >
                                {t('ارسال این کالا', 'Dispatch this item')}
                              </button>
                            </div>
                          ))}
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
