import { useState } from 'react';
import { PackageCheck, Plus, Truck } from 'lucide-react';
import { formatToman, rialToToman, tomanToRial } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, mutateApiJson } from '../../lib/apiClient.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { GlassCard, GlassSheet } from '../os/GlassPrimitives.tsx';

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
  const { lang, t, currencyDisplay, formatMoney } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [partyId, setPartyId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [orderSheetOpen, setOrderSheetOpen] = useState(false);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderFormError, setOrderFormError] = useState<string | null>(null);
  const [orderLines, setOrderLines] = useState<Array<{ id: number; productId: string; qty: string; unitPriceDisplay: string }>>([
    { id: 1, productId: '', qty: '1', unitPriceDisplay: '' },
  ]);
  const [nextOrderLineId, setNextOrderLineId] = useState(2);

  const [dispatchOrderId, setDispatchOrderId] = useState<string | null>(null);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchQtyBySo, setDispatchQtyBySo] = useState<Record<string, string>>({});
  const [driverBySo, setDriverBySo] = useState<Record<string, string>>({});
  const [podByDlv, setPodByDlv] = useState<Record<string, string>>({});
  const [failureReasonByDlv, setFailureReasonByDlv] = useState<Record<string, string>>({});

  const warehouses = workspace.warehouses ?? [];
  const selectedDispatchOrder = data?.orders.find((order) => order.id === dispatchOrderId) ?? null;
  const selectedDispatchLines = (selectedDispatchOrder?.lines ?? [])
    .map((line) => ({
      ...line,
      remainingQty: Math.max(0, line.qty - (line.deliveredQty ?? 0)),
      inputKey: `${selectedDispatchOrder?.id ?? ''}:${line.productId}`,
    }))
    .filter((line) => line.remainingQty > 0);

  const unitPriceToRial = (displayValue: string, defaultRial: number): number => {
    if (!displayValue.trim()) return defaultRial;
    const value = Number(displayValue);
    if (!Number.isSafeInteger(value) || value < 0) return Number.NaN;
    return currencyDisplay === 'toman' ? tomanToRial(value) : value;
  };

  const previewOrderTotalRial = orderLines.reduce((total, line) => {
    const product = workspace.products.find((item) => item.id === line.productId);
    const qty = Number(line.qty);
    const priceRial = product ? unitPriceToRial(line.unitPriceDisplay, product.unitPriceRial) : 0;
    if (!Number.isSafeInteger(qty) || qty <= 0 || !Number.isSafeInteger(priceRial) || priceRial < 0) {
      return total;
    }
    return total + qty * priceRial;
  }, 0);

  const handleCreateOrder = async () => {
    const resolvedParty = partyId;
    const resolvedWh = warehouseId;
    if (!resolvedParty || !resolvedWh) {
      setOrderFormError(t('مشتری و انبار سفارش را انتخاب کنید.', 'Choose a customer and warehouse.'));
      return;
    }
    if (orderLines.length === 0) {
      setOrderFormError(t('حداقل یک کالا به سفارش اضافه کنید.', 'Add at least one product.'));
      return;
    }

    const normalizedLines = orderLines.map((line) => {
      const product = workspace.products.find((item) => item.id === line.productId);
      const qty = Number(line.qty);
      const unitPriceRial = product
        ? unitPriceToRial(line.unitPriceDisplay, product.unitPriceRial)
        : Number.NaN;
      return { product, productId: line.productId, qty, unitPriceRial };
    });
    if (normalizedLines.some((line) =>
      !line.product ||
      !Number.isSafeInteger(line.qty) ||
      line.qty <= 0 ||
      !Number.isSafeInteger(line.unitPriceRial) ||
      line.unitPriceRial < 0
    )) {
      setOrderFormError(t('کالا، تعداد و قیمت هر ردیف را بررسی کنید.', 'Check the product, quantity, and price on every line.'));
      return;
    }
    const productIds = normalizedLines.map((line) => line.productId);
    if (new Set(productIds).size !== productIds.length) {
      setOrderFormError(t('یک کالا دوبار انتخاب شده است. هر کالا را فقط در یک ردیف وارد کنید.', 'A product is selected more than once. Keep each product on one line.'));
      return;
    }

    const total = normalizedLines.reduce((sum, line) => sum + line.qty * line.unitPriceRial, 0);
    if (!Number.isSafeInteger(total)) {
      setOrderFormError(t('مبلغ سفارش از محدوده مجاز بیشتر است.', 'The order total exceeds the supported amount.'));
      return;
    }

    setOrderSubmitting(true);
    setOrderFormError(null);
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
            unitPriceRial: line.unitPriceRial,
          })),
        },
      });
      await onSuccess(t('سفارش فروش ثبت شد. موجودی تا زمان ارسال تغییر نمی‌کند.', 'Sales order created. Stock changes only when goods are dispatched.'));
      setOrderLines([{ id: 1, productId: '', qty: '1', unitPriceDisplay: '' }]);
      setNextOrderLineId(2);
      setOrderSheetOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : t('ثبت سفارش ناموفق بود. اطلاعات را بررسی و دوباره تلاش کنید.', 'Could not create the order. Check the details and try again.');
      setOrderFormError(message);
      onError(message);
    } finally {
      setOrderSubmitting(false);
    }
  };

  const handleDispatchOrder = async () => {
    if (!selectedDispatchOrder) return;
    const lines = selectedDispatchLines.map((line) => ({
      productId: line.productId,
      qty: Number(dispatchQtyBySo[line.inputKey] ?? line.remainingQty),
      remainingQty: line.remainingQty,
    }));
    if (lines.some((line) =>
      !Number.isSafeInteger(line.qty) || line.qty < 0 || line.qty > line.remainingQty
    )) {
      setDispatchError(t('مقدار ارسال باید عدد صحیح و در محدوده مانده سفارش باشد.', 'Dispatch quantities must be whole numbers within the remaining order quantity.'));
      return;
    }
    const selectedLines = lines.filter((line) => line.qty > 0);
    if (selectedLines.length === 0) {
      setDispatchError(t('مقدار حداقل یک کالا را برای ارسال وارد کنید.', 'Enter a dispatch quantity for at least one product.'));
      return;
    }

    setDispatchSubmitting(true);
    setDispatchError(null);
    try {
      await mutateApiJson({
        url: '/api/enterprise/deliveries',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          salesOrderId: selectedDispatchOrder.id,
          driverName: driverBySo[selectedDispatchOrder.id] ?? '',
          lines: selectedLines.map(({ productId, qty }) => ({ productId, qty })),
        },
      });
      await onSuccess(
        t(
          `حواله ${selectedDispatchOrder.number} با ${fmtNum(selectedLines.length)} قلم ثبت شد.`,
          `Dispatch for ${selectedDispatchOrder.number} created with ${selectedLines.length} line(s).`
        )
      );
      setDispatchOrderId(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : t('ارسال کالا انجام نشد. موجودی و مقادیر را بررسی کنید.', 'Dispatch failed. Check stock and quantities.');
      setDispatchError(message);
      onError(message);
    } finally {
      setDispatchSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {data?.permissions.canCreateOrder !== false && (
        <GlassCard as="section" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {t('سفارش فروش', 'Sales orders')}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
              {t('سفارش مشتری را یک‌بار ثبت کنید؛ ارسال و فاکتور در مراحل بعدی انجام می‌شوند.', 'Create the customer order once. Dispatch and invoicing follow as separate steps.')}
            </p>
            {(workspace.parties.length === 0 || warehouses.length === 0 || workspace.products.length === 0) && (
              <p className="text-[11px] text-[var(--status-warning)] mt-2">
                {t('برای شروع، مشتری، انبار و حداقل یک کالا باید در بریس ثبت شده باشند.', 'Add a customer, warehouse, and at least one product before creating an order.')}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={workspace.parties.length === 0 || warehouses.length === 0 || workspace.products.length === 0}
            onClick={() => {
              setPartyId(workspace.parties[0]?.id ?? '');
              setWarehouseId(warehouses[0]?.id ?? '');
              setOrderFormError(null);
              setOrderSheetOpen(true);
            }}
            className="min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t('ثبت سفارش جدید', 'New sales order')}
          </button>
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
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              const initialQuantities: Record<string, string> = {};
                              remainingLines.forEach((line) => {
                                initialQuantities[`${so.id}:${line.productId}`] = String(line.remainingQty);
                              });
                              setDispatchQtyBySo(initialQuantities);
                              setDispatchError(null);
                              setDispatchOrderId(so.id);
                            }}
                            className="min-h-[36px] w-full sm:w-auto px-3.5 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:brightness-95 transition cursor-pointer"
                          >
                            <Truck className="w-4 h-4" />
                            {t('آماده‌سازی ارسال', 'Prepare dispatch')}
                            <span className="opacity-70">· {fmtNum(remainingLines.length)} {t('قلم باقی‌مانده', 'remaining item(s)')}</span>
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
      <GlassSheet
        open={orderSheetOpen}
        title={t('ثبت سفارش فروش', 'Create sales order')}
        subtitle={t('مشتری و انبار را انتخاب کنید، سپس کالاها و تعداد را وارد کنید.', 'Choose a customer and warehouse, then add products and quantities.')}
        onClose={() => {
          if (!orderSubmitting) setOrderSheetOpen(false);
        }}
        maxWidthClass="max-w-[680px]"
        footer={
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[var(--text-secondary)]">{t('جمع برآوردی سفارش', 'Estimated order total')}</span>
              <strong className="text-base tabular-nums text-[var(--text-primary)]">{formatMoney(previewOrderTotalRial)}</strong>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                disabled={orderSubmitting}
                onClick={() => setOrderSheetOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] disabled:opacity-50"
              >
                {t('انصراف', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={orderSubmitting}
                onClick={() => void handleCreateOrder()}
                className="min-h-[42px] px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {orderSubmitting ? t('در حال ثبت…', 'Creating…') : t('ثبت پیش‌نویس سفارش', 'Create order draft')}
              </button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold">{t('مشتری', 'Customer')}</span>
            <select
              value={partyId}
              onChange={(event) => setPartyId(event.target.value)}
              disabled={orderSubmitting}
              className="w-full min-h-[42px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              <option value="">{t('انتخاب مشتری…', 'Choose customer…')}</option>
              {workspace.parties.map((party) => (
                <option key={party.id} value={party.id}>{party.name}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold">{t('انبار ارسال', 'Dispatch warehouse')}</span>
            <select
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              disabled={orderSubmitting}
              className="w-full min-h-[42px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              <option value="">{t('انتخاب انبار…', 'Choose warehouse…')}</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="rounded-2xl bg-[var(--bg-canvas)]/70 border border-[var(--border-hairline)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold">{t('اقلام سفارش', 'Order items')}</h3>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t('هر کالا را فقط یک‌بار انتخاب کنید؛ تعداد را همان‌جا تغییر دهید.', 'Add each product once and adjust its quantity on the same line.')}</p>
            </div>
            <button
              type="button"
              disabled={orderSubmitting || orderLines.length >= workspace.products.length}
              onClick={() => {
                setOrderLines((previous) => [...previous, { id: nextOrderLineId, productId: '', qty: '1', unitPriceDisplay: '' }]);
                setNextOrderLineId((value) => value + 1);
              }}
              className="min-h-[34px] px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5 inline-block me-1" />
              {t('افزودن کالا', 'Add product')}
            </button>
          </div>

          <div className="space-y-2.5">
            {orderLines.map((line, index) => {
              const selectedProduct = workspace.products.find((product) => product.id === line.productId);
              const usedElsewhere = new Set(orderLines.filter((other) => other.id !== line.id).map((other) => other.productId));
              const unitPriceRial = selectedProduct
                ? unitPriceToRial(line.unitPriceDisplay, selectedProduct.unitPriceRial)
                : 0;
              const qty = Number(line.qty);
              const validLineTotal = selectedProduct && Number.isSafeInteger(qty) && qty > 0 && Number.isSafeInteger(unitPriceRial)
                ? qty * unitPriceRial
                : null;

              return (
                <div key={line.id} className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)]">{t('کالای', 'Item')} {fmtNum(index + 1)}</span>
                    <button
                      type="button"
                      disabled={orderSubmitting || orderLines.length === 1}
                      onClick={() => setOrderLines((previous) => previous.filter((item) => item.id !== line.id))}
                      aria-label={t(`حذف کالای ردیف ${index + 1}`, `Remove item ${index + 1}`)}
                      className="w-8 h-8 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 disabled:opacity-30"
                    >
                      ×
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.7fr)_minmax(90px,0.7fr)_minmax(130px,1fr)] gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">{t('کالا', 'Product')}</span>
                      <select
                        value={line.productId}
                        disabled={orderSubmitting}
                        onChange={(event) => {
                          setOrderLines((previous) => previous.map((item) => item.id === line.id
                            ? { ...item, productId: event.target.value, unitPriceDisplay: '' }
                            : item
                          ));
                          setOrderFormError(null);
                        }}
                        className="w-full min-h-[40px] min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-xs"
                      >
                        <option value="">{t('انتخاب کالا…', 'Choose product…')}</option>
                        {workspace.products.filter((product) => product.id === line.productId || !usedElsewhere.has(product.id)).map((product) => (
                          <option key={product.id} value={product.id}>{product.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">{t('تعداد', 'Quantity')}</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={line.qty}
                        disabled={orderSubmitting}
                        onChange={(event) => {
                          setOrderLines((previous) => previous.map((item) => item.id === line.id ? { ...item, qty: event.target.value } : item));
                          setOrderFormError(null);
                        }}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-xs tabular-nums"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">{currencyDisplay === 'toman' ? t('قیمت واحد (تومان)', 'Unit price (Toman)') : t('قیمت واحد (ریال)', 'Unit price (Rial)')}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={line.unitPriceDisplay}
                        disabled={orderSubmitting}
                        onChange={(event) => {
                          setOrderLines((previous) => previous.map((item) => item.id === line.id ? { ...item, unitPriceDisplay: event.target.value } : item));
                          setOrderFormError(null);
                        }}
                        placeholder={t('قیمت پیش‌فرض کالا', 'Product default')}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-xs tabular-nums"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-[var(--text-secondary)]">
                      {selectedProduct && !line.unitPriceDisplay.trim()
                        ? t(`قیمت پیش‌فرض: ${formatMoney(selectedProduct.unitPriceRial)}`, `Default price: ${formatMoney(selectedProduct.unitPriceRial)}`)
                        : t('قیمت واردشده برای همین سفارش استفاده می‌شود.', 'The entered price applies to this order only.')}
                    </span>
                    <strong className="tabular-nums text-[var(--text-primary)]">
                      {validLineTotal !== null ? formatMoney(validLineTotal) : '—'}
                    </strong>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {orderFormError && (
          <p role="alert" className="rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/10 p-3 text-xs leading-relaxed text-[var(--status-danger)]">
            {orderFormError}
          </p>
        )}

        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
          {t('ثبت سفارش به‌تنهایی موجودی را کم نمی‌کند. کاهش موجودی فقط هنگام ارسال واقعی انجام می‌شود.', 'Creating an order does not change stock. Inventory is reduced only when the goods are actually dispatched.')}
        </p>
      </GlassSheet>

      <GlassSheet
        open={Boolean(selectedDispatchOrder)}
        title={selectedDispatchOrder ? t(`ارسال سفارش ${selectedDispatchOrder.number}`, `Dispatch order ${selectedDispatchOrder.number}`) : t('ارسال سفارش', 'Dispatch order')}
        subtitle={t('مقدار هر قلم را بازبینی کنید. می‌توانید همه یا بخشی از سفارش را ارسال کنید.', 'Review each item. You can dispatch the full order or just part of it.')}
        onClose={() => {
          if (!dispatchSubmitting) setDispatchOrderId(null);
        }}
        maxWidthClass="max-w-[620px]"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <button
              type="button"
              disabled={dispatchSubmitting}
              onClick={() => setDispatchOrderId(null)}
              className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)]"
            >
              {t('انصراف', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={dispatchSubmitting}
              onClick={() => void handleDispatchOrder()}
              className="min-h-[42px] px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Truck className="w-4 h-4" />
              {dispatchSubmitting ? t('در حال ثبت حواله…', 'Creating dispatch…') : t('ثبت حواله ارسال', 'Create dispatch')}
            </button>
          </div>
        }
      >
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold">{t('نام راننده یا پیک', 'Driver / courier')}</span>
          <input
            value={selectedDispatchOrder ? driverBySo[selectedDispatchOrder.id] ?? '' : ''}
            disabled={dispatchSubmitting}
            onChange={(event) => selectedDispatchOrder && setDriverBySo((previous) => ({ ...previous, [selectedDispatchOrder.id]: event.target.value }))}
            placeholder={t('اختیاری', 'Optional')}
            className="w-full min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
          />
        </label>
        <div className="space-y-2">
          {selectedDispatchLines.map((line) => (
            <div key={line.productId} className="grid grid-cols-[minmax(0,1fr)_100px] items-center gap-3 rounded-xl border border-[var(--border-hairline)] p-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{line.productName}</p>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t('مانده سفارش', 'Remaining')}: {fmtNum(line.remainingQty)}</p>
              </div>
              <label className="block space-y-1">
                <span className="text-[10px] text-[var(--text-secondary)]">{t('مقدار ارسال', 'Dispatch qty')}</span>
                <input
                  type="number"
                  min={0}
                  max={line.remainingQty}
                  step={1}
                  inputMode="numeric"
                  value={dispatchQtyBySo[line.inputKey] ?? String(line.remainingQty)}
                  disabled={dispatchSubmitting}
                  onChange={(event) => {
                    setDispatchQtyBySo((previous) => ({ ...previous, [line.inputKey]: event.target.value }));
                    setDispatchError(null);
                  }}
                  className="w-full min-h-[38px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs tabular-nums"
                />
              </label>
            </div>
          ))}
        </div>
        {dispatchError && (
          <p role="alert" className="rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/10 p-3 text-xs text-[var(--status-danger)]">
            {dispatchError}
          </p>
        )}
        <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
          {t('ارسال فقط پس از بررسی موجودی همان انبار ثبت می‌شود. در صورت خطا، هیچ بخشی از حواله ثبت نخواهد شد.', 'Dispatch is checked against stock in the selected warehouse. On failure, the whole shipment is rolled back.')}
        </p>
      </GlassSheet>
    </div>
  );
}
