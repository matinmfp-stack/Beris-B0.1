import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  Landmark,
  LifeBuoy,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Wallet,
} from 'lucide-react';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, fetchApiJson, mutateApiJson } from '../../lib/apiClient.ts';
import { loadOfflineReadCache, saveOfflineReadCache, type OfflineScope } from '../../lib/offline.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { GlassCard, GlassSheet } from '../os/GlassPrimitives.tsx';
import { DocumentCenterTab, type DocumentsOverview } from './DocumentCenterTab.tsx';
import { SalesLogisticsTab, type SalesLogisticsOverview } from './SalesLogisticsTab.tsx';
import { SupportReturnsTab, type SupportOverview } from './SupportReturnsTab.tsx';
import { TreasuryReconcileTab, type TreasuryOverview } from './TreasuryReconcileTab.tsx';

type EnterpriseTab =
  | 'sales'
  | 'procurement'
  | 'settlements'
  | 'treasury'
  | 'support'
  | 'documents'
  | 'organization';

interface ProcurementOverview {
  requisitions: Array<{
    id: string;
    number: string;
    requestedByName: string;
    status: string;
    estimatedTotalRial: number;
    lines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }>;
    convertedPoId: string | null;
    createdAtIso: string;
  }>;
  orders: Array<{
    id: string;
    number: string;
    supplierId: string;
    supplierName: string;
    warehouseId: string;
    status: string;
    totalAmountRial: number;
    lines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }>;
    createdAtIso: string;
  }>;
  grns: Array<{
    id: string;
    number: string;
    poId: string | null;
    supplierName: string;
    status: string;
    totalReceivedValueRial: number;
    receivedDateIso: string;
    lines: Array<{
      productId: string;
      productName: string;
      orderedQty: number;
      acceptedQty: number;
      quarantinedQty: number;
      damagedQty: number;
      unitCostRial: number;
    }>;
  }>;
  inspections: Array<{
    id: string;
    productName: string;
    quarantinedQty: number;
    acceptedQty: number;
    damagedQty: number;
    status: string;
  }>;
  matches: Array<{
    id: string;
    poId: string;
    grnId: string;
    invoiceId: string;
    status: string;
    summary: { poNumber?: string; grnNumber?: string; invoiceNumber?: string; discrepancyCount?: number; orderRemainingQty?: number };
    discrepancies: Array<{ kind?: string; detailFa: string; poVal?: number; grnVal?: number; invVal?: number }>;
  }>;
  permissions: { canApprove: boolean; canReceive: boolean; canMatch: boolean };
}

interface SettlementOverview {
  payments: Array<{
    id: string;
    direction: string;
    partyName: string;
    dateIso: string;
    method: string;
    totalAmountRial: number;
    allocatedAmountRial: number;
    unallocatedAmountRial: number;
    status: string;
    notes: string;
  }>;
  openInvoices: Array<{
    invoiceId: string;
    number: string;
    type: string;
    partyId: string;
    partyName: string;
    grandTotalRial: number;
    outstandingRial: number;
  }>;
  canReverse: boolean;
}

interface OrgOverview {
  departments: Array<{ id: string; name: string; code: string; active: boolean }>;
  positions: Array<{
    id: string;
    title: string;
    code: string;
    permissionRole: string;
    approvalLimitRial: number;
    active: boolean;
  }>;
  assignments: Array<{
    id: string;
    userId: string;
    userName: string;
    positionTitle: string;
    permissionRole: string;
    isPrimary: boolean;
    active: boolean;
    effectiveFromIso: string;
  }>;
  delegations: Array<{
    id: string;
    fromUserName: string;
    toUserName: string;
    scopeRole: string;
    endsAtIso: string;
    active: boolean;
  }>;
  canManage: boolean;
  isOwner: boolean;
}

interface EnterpriseOpsViewProps {
  workspace: WorkspaceSnapshot;
  authToken: string | null;
  isOffline?: boolean;
  pendingQueueCount?: number;
  offlineScope?: OfflineScope;
  onQueueOfflineMutation?: (mutation: {
    url: string;
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    expectedVersion?: number;
    idempotencyKey: string;
    description: string;
  }) => number;
  onRefreshWorkspace?: () => Promise<void>;
  onToast?: (msg: string) => void;
  initialTab?: EnterpriseTab;
}

export function EnterpriseOpsView({
  workspace,
  authToken,
  isOffline = false,
  pendingQueueCount = 0,
  offlineScope,
  onQueueOfflineMutation,
  onRefreshWorkspace,
  onToast,
  initialTab = 'procurement',
}: EnterpriseOpsViewProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));
  const canQueuePurchaseRequisitionOffline = Boolean(
    isOffline &&
    offlineScope?.businessId === workspace.business.id &&
    offlineScope.userId &&
    workspace.authContext?.active === true &&
    workspace.authContext.businessId === workspace.business.id &&
    workspace.authContext.userId === offlineScope.userId &&
    workspace.authContext.permissions.includes('procurement.request.create') &&
    onQueueOfflineMutation
  );

  const [tab, setTab] = useState<EnterpriseTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [salesData, setSalesData] = useState<SalesLogisticsOverview | null>(null);
  const [procurement, setProcurement] = useState<ProcurementOverview | null>(null);
  const [procurementCacheSavedAt, setProcurementCacheSavedAt] = useState<string | null>(null);
  const [settlements, setSettlements] = useState<SettlementOverview | null>(null);
  const [treasury, setTreasury] = useState<TreasuryOverview | null>(null);
  const [support, setSupport] = useState<SupportOverview | null>(null);
  const [docsData, setDocsData] = useState<DocumentsOverview | null>(null);
  const [org, setOrg] = useState<OrgOverview | null>(null);

  // Quick PR form state
  const [prProductId, setPrProductId] = useState('');
  const [prQty, setPrQty] = useState('1');
  const [prPriceRial, setPrPriceRial] = useState('');
  const [grnPoId, setGrnPoId] = useState<string | null>(null);
  const [grnSubmitting, setGrnSubmitting] = useState(false);
  const [grnError, setGrnError] = useState<string | null>(null);
  const [grnLineValues, setGrnLineValues] = useState<Record<string, {
    acceptedQty: string;
    quarantinedQty: string;
    damagedQty: string;
    unitCostRial: string;
  }>>({});
  const [matchPoId, setMatchPoId] = useState('');
  const [matchGrnId, setMatchGrnId] = useState('');
  const [matchInvoiceId, setMatchInvoiceId] = useState('');
  const [matchSubmitting, setMatchSubmitting] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

  // Quick Mixed Settlement form state
  const [stDirection, setStDirection] = useState<'receive' | 'pay'>('receive');
  const [stPartyId, setStPartyId] = useState('');
  const [stCashRial, setStCashRial] = useState('');
  const [stBankRial, setStBankRial] = useState('');
  const [stInvoiceId, setStInvoiceId] = useState('');

  // Quick Dept / Position / Assignment state
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [posTitle, setPosTitle] = useState('');
  const [posCode, setPosCode] = useState('');
  const [posRole, setPosRole] = useState('buyer');
  const [assignUserId, setAssignUserId] = useState('');
  const [assignPosId, setAssignPosId] = useState('');

  const loadTabData = useCallback(
    async (target: EnterpriseTab) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        if (target === 'sales') {
          const data = await fetchApiJson<SalesLogisticsOverview>({
            url: '/api/enterprise/sales-logistics',
            token: authToken,
          });
          setSalesData(data);
        } else if (target === 'procurement') {
          const data = await fetchApiJson<ProcurementOverview>({
            url: '/api/enterprise/procurement',
            token: authToken,
          });
          setProcurement(data);
          const cached = saveOfflineReadCache('enterprise_procurement', data, offlineScope);
          setProcurementCacheSavedAt(cached?.savedAtIso ?? null);
        } else if (target === 'settlements') {
          const data = await fetchApiJson<SettlementOverview>({
            url: '/api/enterprise/settlements',
            token: authToken,
          });
          setSettlements(data);
        } else if (target === 'treasury') {
          const data = await fetchApiJson<TreasuryOverview>({
            url: '/api/enterprise/treasury',
            token: authToken,
          });
          setTreasury(data);
        } else if (target === 'support') {
          const data = await fetchApiJson<SupportOverview>({
            url: '/api/enterprise/support',
            token: authToken,
          });
          setSupport(data);
        } else if (target === 'documents') {
          const data = await fetchApiJson<DocumentsOverview>({
            url: '/api/enterprise/documents',
            token: authToken,
          });
          setDocsData(data);
        } else {
          const data = await fetchApiJson<OrgOverview>({
            url: '/api/enterprise/org',
            token: authToken,
          });
          setOrg(data);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('خطا در دریافت اطلاعات.', 'Failed to load data.'));
      } finally {
        setLoading(false);
      }
    },
    [authToken, offlineScope, t]
  );

  useEffect(() => {
    if (isOffline) {
      if (tab === 'procurement') {
        const cached = loadOfflineReadCache<ProcurementOverview>('enterprise_procurement', offlineScope);
        setProcurement(cached?.data ?? null);
        setProcurementCacheSavedAt(cached?.savedAtIso ?? null);
      }
      setLoading(false);
      return;
    }
    void loadTabData(tab);
  }, [tab, loadTabData, isOffline, offlineScope]);

  const previousQueueCountRef = useRef(pendingQueueCount);
  useEffect(() => {
    const queueWasDrained = pendingQueueCount < previousQueueCountRef.current;
    previousQueueCountRef.current = pendingQueueCount;
    if (queueWasDrained && !isOffline) {
      void loadTabData(tab);
    }
  }, [pendingQueueCount, isOffline, tab, loadTabData]);

  const notifyOk = async (msg: string, reloadTab: EnterpriseTab) => {
    setSuccessMsg(msg);
    setErrorMsg(null);
    onToast?.(msg);
    await loadTabData(reloadTab);
    if (onRefreshWorkspace) await onRefreshWorkspace();
  };

  const handleCreatePr = async () => {
    const product = workspace.products.find((p) => p.id === prProductId) ?? workspace.products[0];
    if (!product) {
      setErrorMsg(t('ابتدا حداقل یک کالا تعریف کنید.', 'Create at least one product first.'));
      return;
    }
    const qty = Number(prQty);
    const unitPriceRial = prPriceRial === '' ? product.costPriceRial : Number(prPriceRial);
    if (!Number.isSafeInteger(qty) || qty <= 0 || !Number.isSafeInteger(unitPriceRial) || unitPriceRial < 0) {
      setErrorMsg(t('تعداد باید عدد صحیح مثبت و قیمت واحد باید عدد صحیح نامنفی باشد.', 'Quantity must be a positive whole number and unit price must be a non-negative whole number.'));
      return;
    }
    const url = '/api/enterprise/procurement/requisitions';
    const method = 'POST' as const;
    const idempotencyKey = createIdempotencyKey();
    const body = { lines: [{ productId: product.id, qty, unitPriceRial }] };
    try {
      if (isOffline) {
        if (!canQueuePurchaseRequisitionOffline || !offlineScope || !onQueueOfflineMutation) {
          throw new Error(t('مجوز یا صف آفلاین درخواست خرید در این نشست موجود نیست؛ چیزی ذخیره نشد.', 'Offline purchase requisition permission or queue is unavailable; nothing was saved.'));
        }
        const queuedCount = onQueueOfflineMutation({
          url,
          method,
          idempotencyKey,
          body,
          description: 'ثبت درخواست خرید برای ' + product.name,
        });
        if (queuedCount < 0) {
          throw new Error(t('ذخیره درخواست در صف آفلاین ناموفق بود؛ فضای ذخیره‌سازی را بررسی کنید.', 'Could not save the request to the offline queue; check local storage.'));
        }
        const queuedMessage = t(
          'درخواست خرید برای «' + product.name + '» در صف امن ذخیره شد. تا تأیید سرور، درخواست ثبت‌شده محسوب نمی‌شود. (' + fmtNum(queuedCount) + ' عملیات در صف)',
          'Purchase requisition for “' + product.name + '” is in the secure queue. It is not a submitted requisition until the server accepts it. (' + queuedCount + ' queued operations)'
        );
        setSuccessMsg(queuedMessage);
        setErrorMsg(null);
        setPrQty('1');
        setPrPriceRial('');
        onToast?.(queuedMessage);
        return;
      }

      await mutateApiJson({ url, method, token: authToken, idempotencyKey, body });
      setPrQty('1');
      setPrPriceRial('');
      await notifyOk(t('درخواست خرید (PR) ثبت شد ✓', 'Purchase requisition created ✓'), 'procurement');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در ثبت درخواست خرید.', 'Failed to create PR.'));
    }
  };

  const selectedGrnOrder = procurement?.orders.find((order) => order.id === grnPoId) ?? null;
  const getPreviouslyReceivedQty = (poId: string, productId: string): number =>
    (procurement?.grns ?? [])
      .filter((grn) => grn.poId === poId)
      .flatMap((grn) => grn.lines ?? [])
      .filter((line) => line.productId === productId)
      .reduce((sum, line) => sum + line.acceptedQty + line.quarantinedQty + line.damagedQty, 0);

  const openGoodsReceipt = (po: ProcurementOverview['orders'][number]) => {
    setGrnPoId(po.id);
    setGrnError(null);
    setGrnLineValues(Object.fromEntries(po.lines.map((line) => {
      const remainingQty = Math.max(0, line.qty - getPreviouslyReceivedQty(po.id, line.productId));
      return [line.productId, {
        acceptedQty: String(remainingQty),
        quarantinedQty: '0',
        damagedQty: '0',
        unitCostRial: String(line.unitPriceRial),
      }];
    })));
  };

  const handlePostGoodsReceipt = async () => {
    if (!selectedGrnOrder || !procurement?.permissions.canReceive) return;
    const lines = selectedGrnOrder.lines.map((line) => {
      const values = grnLineValues[line.productId] ?? {
        acceptedQty: '0',
        quarantinedQty: '0',
        damagedQty: '0',
        unitCostRial: String(line.unitPriceRial),
      };
      return {
        productId: line.productId,
        acceptedQty: Number(values.acceptedQty),
        quarantinedQty: Number(values.quarantinedQty),
        damagedQty: Number(values.damagedQty),
        unitCostRial: Number(values.unitCostRial),
      };
    });
    const invalidLine = lines.find((line) => {
      const remaining = Math.max(0,
        (selectedGrnOrder.lines.find((item) => item.productId === line.productId)?.qty ?? 0) -
        getPreviouslyReceivedQty(selectedGrnOrder.id, line.productId)
      );
      const physicalQty = line.acceptedQty + line.quarantinedQty + line.damagedQty;
      return !Number.isSafeInteger(line.acceptedQty) || line.acceptedQty < 0 ||
        !Number.isSafeInteger(line.quarantinedQty) || line.quarantinedQty < 0 ||
        !Number.isSafeInteger(line.damagedQty) || line.damagedQty < 0 ||
        !Number.isSafeInteger(line.unitCostRial) || line.unitCostRial < 0 ||
        !Number.isSafeInteger(physicalQty) || physicalQty > remaining;
    });
    if (invalidLine) {
      setGrnError(t('مقادیر باید عدد صحیح و نامنفی باشند و از مانده سفارش بیشتر نشوند.', 'Enter whole non-negative quantities within the remaining order quantity.'));
      return;
    }
    const receivedLines = lines.filter((line) =>
      line.acceptedQty + line.quarantinedQty + line.damagedQty > 0
    );
    if (receivedLines.length === 0) {
      setGrnError(t('مقدار دریافتی حداقل یک کالا را وارد کنید.', 'Enter a received quantity for at least one product.'));
      return;
    }

    setGrnSubmitting(true);
    setGrnError(null);
    try {
      const url = '/api/enterprise/procurement/grns';
      const method = 'POST' as const;
      const idempotencyKey = createIdempotencyKey();
      const body = {
        poId: selectedGrnOrder.id,
        supplierId: selectedGrnOrder.supplierId,
        warehouseId: selectedGrnOrder.warehouseId,
        lines: receivedLines,
      };
      const queueReceipt = () => {
        if (!onQueueOfflineMutation) return false;
        const remaining = onQueueOfflineMutation({
          url,
          method,
          idempotencyKey,
          body,
          description: `ثبت رسید کالا برای سفارش ${selectedGrnOrder.number}`,
        });
        if (remaining < 0) return false;
        const queuedMessage = t(
          `رسید کالا برای سفارش ${selectedGrnOrder.number} در صف آفلاین ذخیره شد. موجودی تا همگام‌سازی تغییر نمی‌کند. (${fmtNum(remaining)} عملیات در صف)`,
          `Goods receipt for ${selectedGrnOrder.number} is queued offline. Stock remains unchanged until sync. (${remaining} queued operations)`
        );
        setGrnPoId(null);
        setSuccessMsg(queuedMessage);
        setErrorMsg(null);
        onToast?.(queuedMessage);
        return true;
      };

      const browserOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isOffline || browserOffline) {
        if (!queueReceipt()) {
          throw new Error(t('صف آفلاین در دسترس نیست؛ رسید ثبت نشد.', 'Offline queue is unavailable; the receipt was not submitted.'));
        }
        return;
      }

      try {
        await mutateApiJson({
          url,
          method,
          token: authToken,
          idempotencyKey,
          body,
        });
      } catch (requestError) {
        const connectionDropped = typeof navigator !== 'undefined' && !navigator.onLine;
        if (connectionDropped && queueReceipt()) return;
        throw requestError;
      }

      setGrnPoId(null);
      await notifyOk(
        t('رسید کالا ثبت شد؛ موجودی سالم به‌روزرسانی شد و اقلام قرنطینه در انتظار کنترل کیفیت هستند.', 'Goods receipt posted. Accepted stock was updated and quarantined items await quality review.'),
        'procurement'
      );    } catch (err) {
      setGrnError(err instanceof Error ? err.message : t('ثبت رسید کالا ناموفق بود.', 'Goods receipt could not be posted.'));
    } finally {
      setGrnSubmitting(false);
    }
  };

  const selectedMatchOrder = procurement?.orders.find((order) => order.id === matchPoId) ?? null;
  const availableMatchGrns = (procurement?.grns ?? []).filter(
    (grn) => grn.poId === matchPoId && grn.status !== 'qc_pending'
  );
  const availableMatchInvoices = (Array.isArray(workspace.invoices) ? workspace.invoices : []).filter(
    (invoice) =>
      invoice.type === 'purchase' &&
      invoice.status !== 'reversed' &&
      Boolean(selectedMatchOrder) &&
      invoice.partyId === selectedMatchOrder?.supplierId
  );
  const alreadyMatchedInvoiceIds = new Set((procurement?.matches ?? []).filter((match) => match.status === 'matched').map((match) => match.invoiceId));

  const handleRunThreeWayMatch = async () => {
    if (!procurement?.permissions.canMatch) return;
    const order = procurement.orders.find((item) => item.id === matchPoId);
    const grn = procurement.grns.find((item) => item.id === matchGrnId && item.poId === matchPoId);
    const invoice = workspace.invoices?.find((item) => item.id === matchInvoiceId);
    if (!order || !grn || !invoice || invoice.type !== 'purchase' ||
        invoice.status === 'reversed' || invoice.partyId !== order.supplierId) {
      setMatchError(t(
        'ترکیب سفارش، رسید و فاکتور معتبر نیست. تأمین‌کننده هر سه سند باید یکسان باشد.',
        'The selected PO, GRN and invoice are not a valid combination. All three documents must belong to the same supplier.'
      ));
      return;
    }
    if (grn.status === 'qc_pending') {
      setMatchError(t('ابتدا کنترل کیفیت تمام اقلام رسید را تعیین تکلیف کنید.', 'Resolve all quality inspections before matching.'));
      return;
    }
    setMatchSubmitting(true);
    setMatchError(null);
    try {
      const result = await mutateApiJson<{
        status: string;
        discrepancies: Array<{ detailFa: string }>;
      }>({
        url: '/api/enterprise/procurement/three-way-match',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          poId: order.id,
          grnId: grn.id,
          invoiceId: invoice.id,
          toleranceBps: 100,
        },
      });
      await notifyOk(
        result.status === 'matched'
          ? t('سه سند مطابق هستند. کنترل سه‌طرفه ثبت شد.', 'All three documents match. Control record saved.')
          : t(
              `تطبیق انجام شد، اما ${result.discrepancies.length} مغایرت پیدا شد. جزئیات در گزارش پایین ثبت شده است.`,
              `Match completed with ${result.discrepancies.length} discrepancies. See the report below.`
            ),
        'procurement'
      );
      setMatchInvoiceId('');
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : t('اجرای تطبیق سه‌طرفه ناموفق بود.', 'Three-way match failed.'));
    } finally {
      setMatchSubmitting(false);
    }
  };

  const handleCreateMixedSettlement = async () => {
    const partyId = stPartyId || workspace.parties[0]?.id;
    if (!partyId) {
      setErrorMsg(t('طرف‌حساب را انتخاب کنید.', 'Select a party.'));
      return;
    }
    const instruments: Array<{ kind: 'cash' | 'bank_transfer'; amountRial: number }> = [];
    const cash = Math.max(0, Math.trunc(Number(stCashRial) || 0));
    const bank = Math.max(0, Math.trunc(Number(stBankRial) || 0));
    if (cash > 0) instruments.push({ kind: 'cash', amountRial: cash });
    if (bank > 0) instruments.push({ kind: 'bank_transfer', amountRial: bank });
    if (instruments.length === 0) {
      setErrorMsg(t('حداقل مبلغ نقد یا بانکی باید بزرگ‌تر از صفر باشد.', 'Enter cash or bank amount > 0.'));
      return;
    }
    const total = cash + bank;
    const inv = settlements?.openInvoices.find((i) => i.invoiceId === stInvoiceId);
    const allocations = inv
      ? [{ invoiceId: inv.invoiceId, amountRial: Math.min(total, inv.outstandingRial) }]
      : [];

    try {
      await mutateApiJson({
        url: '/api/enterprise/settlements',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: { direction: stDirection, partyId, instruments, allocations },
      });
      setStCashRial('');
      setStBankRial('');
      setStInvoiceId('');
      await notifyOk(t('سند تسویه و تخصیص فاکتور ثبت شد ✓', 'Settlement & allocation posted ✓'), 'settlements');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('خطا در ثبت تسویه.', 'Failed to post settlement.'));
    }
  };

  const tabs: Array<{ id: EnterpriseTab; label: string; icon: typeof Scale }> = [
    { id: 'sales', label: t('فروش، رزرو و ارسال', 'Sales & Logistics'), icon: Truck },
    { id: 'procurement', label: t('تدارکات و کنترل ۳طرفه', 'Procurement & 3-Way Match'), icon: ShoppingCart },
    { id: 'settlements', label: t('تسویه ترکیبی و تخصیص', 'Mixed Settlements'), icon: Wallet },
    { id: 'treasury', label: t('خزانه‌داری و تطبیق بانکی', 'Treasury & Match'), icon: Landmark },
    { id: 'support', label: t('پشتیبانی و مرجوعی', 'Support & Returns'), icon: LifeBuoy },
    { id: 'documents', label: t('مرکز اسناد', 'Document Center'), icon: FileText },
    { id: 'organization', label: t('ساختار سازمانی و سمت‌ها', 'Org & Positions'), icon: Building2 },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)]">
            {t('مرکز کنترل عملیات و حاکمیت سازمانی', 'Enterprise Operations & Governance Center')}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            {t(
              'فروش و ارسال با رزرو موجودی، تدارکات سه‌طرفه، تسویه ترکیبی، تطبیق بانکی چندسیگناله، پشتیبانی و مرجوعی قرنطینه، مرکز اسناد نسخه‌بندی‌شده و ساختار چندسمتی',
              'Sales & reservations, 3-way procurement, mixed settlements, multi-signal treasury matching, support & quarantine returns, versioned docs, and org governance.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTabData(tab)}
          className="min-h-[38px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('بروزرسانی', 'Refresh')}</span>
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 w-fit">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSuccessMsg(null);
                setTab(item.id);
              }}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] px-3.5 py-2.5 text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--status-success)] px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 w-full">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TAB 0: SALES, RESERVATION & LOGISTICS */}
      {tab === 'sales' && (
        <SalesLogisticsTab
          data={salesData}
          workspace={workspace}
          authToken={authToken}
          onSuccess={(msg) => notifyOk(msg, 'sales')}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {/* TAB 1: PROCUREMENT */}
      {tab === 'procurement' && (
        <div className="space-y-4">
          {isOffline && (
            <div role="status" data-testid="offline-procurement-snapshot" className="rounded-2xl border border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 px-3.5 py-3 text-xs">
              <div className="font-semibold text-[var(--text-primary)]">{t('نمای آفلاین تدارکات', 'Offline procurement view')}</div>
              <p className="mt-1 leading-relaxed text-[var(--text-secondary)]">
                {procurementCacheSavedAt
                  ? t(
                    'اطلاعات از آخرین نسخه ذخیره‌شده در ' + new Date(procurementCacheSavedAt).toLocaleString('fa-IR') + ' نمایش داده می‌شود؛ ممکن است تغییرات جدید سرور را نداشته باشد.',
                    'Showing the last saved snapshot from ' + new Date(procurementCacheSavedAt).toLocaleString('en-US') + '; newer server changes may be missing.'
                  )
                  : t('نسخه ذخیره‌شده‌ای از تدارکات برای این کاربر وجود ندارد. یک بار آنلاین وارد این بخش شوید تا داده‌های مجاز برای مشاهده آفلاین ذخیره شوند.', 'No procurement snapshot is cached for this user yet. Open this section online once to cache the permitted read data.')}
              </p>
              <p className="mt-1 text-[10px] text-[var(--text-secondary)]">{t('در این حالت مشاهده، صف‌گذاری درخواست خرید مجاز برای نقش شما و ثبت رسید در صف امن آفلاین ممکن است؛ تأیید، تطبیق مالی و تغییر سفارش غیرفعال است.', 'Viewing, queuing a permitted purchase requisition and queuing a goods receipt are available offline; approvals, matching and order changes are disabled.')}</p>
            </div>
          )}
          <GlassCard as="section" className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {t('ثبت درخواست خرید جدید (PR)', 'New Purchase Requisition (PR)')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <select
                value={prProductId}
                onChange={(e) => setPrProductId(e.target.value)}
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
                value={prQty}
                onChange={(e) => setPrQty(e.target.value)}
                placeholder={t('تعداد', 'Qty')}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={prPriceRial}
                onChange={(e) => setPrPriceRial(e.target.value)}
                placeholder={t('قیمت واحد برآوردی (ریال)', 'Est. unit price (Rial)')}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
              />
              <button
                type="button"
                disabled={isOffline ? !canQueuePurchaseRequisitionOffline : !authToken}
                onClick={() => void handleCreatePr()}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {t('ثبت درخواست خرید', 'Submit PR')}
              </button>
            </div>
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <GlassCard as="section" className="space-y-2.5">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>
                  {t('درخواست‌ها و سفارش‌های خرید', 'Requisitions & Purchase Orders')} ({fmtNum(procurement?.requisitions.length ?? 0)} / {fmtNum(procurement?.orders.length ?? 0)})
                </span>
              </h3>
              {(procurement?.requisitions.length ?? 0) === 0 && (procurement?.orders.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  {t('هنوز درخواست یا سفارش خریدی ثبت نشده است.', 'No requisitions or orders recorded yet.')}
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] text-xs">
                  {procurement?.requisitions.slice(0, 6).map((pr) => (
                    <div key={pr.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold">{pr.number}</span>
                        <span className="text-[var(--text-secondary)]"> · {pr.requestedByName} · {formatToman(pr.estimatedTotalRial)}</span>
                        <div className="text-[11px] text-[var(--text-secondary)]">{pr.status}</div>
                      </div>
                      {procurement.permissions.canApprove && pr.status === 'pending_approval' && (
                        <button
                          type="button"
                          disabled={isOffline || !authToken}
                          onClick={async () => {
                            try {
                              await mutateApiJson({
                                url: `/api/enterprise/procurement/requisitions/${pr.id}/decision`,
                                method: 'POST',
                                token: authToken,
                                body: { decision: 'approve' },
                              });
                              await notifyOk(t(`درخواست ${pr.number} تأیید شد ✓`, `${pr.number} approved ✓`), 'procurement');
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : t('خطا در تأیید.', 'Approve failed.'));
                            }
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer"
                        >
                          {t('تأیید', 'Approve')}
                        </button>
                      )}
                    </div>
                  ))}
                  {procurement?.orders.slice(0, 6).map((po) => (
                    <div key={po.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-bold">{po.number}</span>
                        <span className="text-[var(--text-secondary)]"> · {po.supplierName} · {formatToman(po.totalAmountRial)}</span>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {po.status} · {t('بدون افزایش موجودی قبل از GRN', 'No stock impact until GRN')}
                        </div>
                      </div>
                      {procurement.permissions.canReceive && !['cancelled', 'received'].includes(po.status) && (
                        <button
                          type="button"
                          onClick={() => openGoodsReceipt(po)}
                          className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <PackageCheck className="w-3.5 h-3.5" />
                          {t('ثبت رسید', 'Receive')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard as="section" className="space-y-2.5">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>
                  {t('رسید کالا (GRN)، کنترل کیفیت و تطبیق ۳طرفه', 'GRNs, Quality Control & 3-Way Match')}
                </span>
              </h3>
              {procurement?.permissions.canMatch && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
                  <div>
                    <div className="text-xs font-semibold">{t('کنترل سه‌طرفه سفارش، رسید و فاکتور', 'PO · GRN · Supplier invoice control')}</div>
                    <p className="text-[10px] mt-1 text-[var(--text-secondary)]">
                      {t('فقط اسناد یک تأمین‌کننده قابل انتخاب هستند. تلورانس پیش‌فرض اختلاف قیمت ۱٪ است.', 'Only documents from the same supplier can be selected. Default price tolerance is 1%.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="space-y-1 text-[10px] text-[var(--text-secondary)]">
                      <span>{t('سفارش خرید (PO)', 'Purchase order (PO)')}</span>
                      <select
                        aria-label="سفارش خرید برای تطبیق"
                        value={matchPoId}
                        onChange={(event) => {
                          setMatchPoId(event.target.value);
                          setMatchGrnId('');
                          setMatchInvoiceId('');
                          setMatchError(null);
                        }}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2.5 text-xs"
                      >
                        <option value="">{t('انتخاب سفارش…', 'Select order…')}</option>
                        {procurement.orders.filter((order) => order.status !== 'cancelled').map((order) => (
                          <option key={order.id} value={order.id}>{order.number} · {order.supplierName}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-[10px] text-[var(--text-secondary)]">
                      <span>{t('رسید کالا (GRN)', 'Goods receipt (GRN)')}</span>
                      <select
                        aria-label="رسید کالا برای تطبیق"
                        value={matchGrnId}
                        onChange={(event) => setMatchGrnId(event.target.value)}
                        disabled={!selectedMatchOrder}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2.5 text-xs disabled:opacity-50"
                      >
                        <option value="">{t('انتخاب رسید تأییدشده…', 'Select cleared receipt…')}</option>
                        {availableMatchGrns.map((grn) => (
                          <option key={grn.id} value={grn.id}>{grn.number} · {formatToman(grn.totalReceivedValueRial)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-[10px] text-[var(--text-secondary)]">
                      <span>{t('فاکتور تأمین‌کننده', 'Supplier invoice')}</span>
                      <select
                        aria-label="فاکتور تأمین‌کننده برای تطبیق"
                        value={matchInvoiceId}
                        onChange={(event) => setMatchInvoiceId(event.target.value)}
                        disabled={!selectedMatchOrder}
                        className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2.5 text-xs disabled:opacity-50"
                      >
                        <option value="">{t('انتخاب فاکتور خرید…', 'Select purchase invoice…')}</option>
                        {availableMatchInvoices.map((invoice) => (
                          <option key={invoice.id} value={invoice.id}>
                            {invoice.number} · {invoice.status === 'draft' ? t('پیش‌نویس', 'Draft') : t('تأییدشده', 'Confirmed')} · {formatToman(invoice.grandTotalRial)}
                            {alreadyMatchedInvoiceIds.has(invoice.id) ? ` · ${t('تطبیق‌شده، بررسی مجدد', 'Matched, recheck')}` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {selectedMatchOrder && availableMatchInvoices.length === 0 && (
                    <p className="text-[10px] text-[var(--text-secondary)]">
                      {t('برای این تأمین‌کننده هنوز فاکتور خرید قابل تطبیقی در فضای کاری وجود ندارد.', 'No eligible supplier invoice is available for this supplier.')}
                    </p>
                  )}
                  {selectedMatchOrder && availableMatchGrns.length === 0 && (
                    <p className="text-[10px] text-[var(--text-secondary)]">
                      {t('رسیدِ قابل تطبیقی برای این سفارش وجود ندارد؛ رسیدهای دارای کنترل کیفیت باز تا تعیین تکلیف قابل انتخاب نیستند.', 'No eligible receipt is available. Receipts with pending quality checks cannot be selected.')}
                    </p>
                  )}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <span className="text-[10px] text-[var(--text-secondary)]">
                      {t('مقایسه خودکار تعداد فیزیکی دریافت، تعداد فاکتور و قیمت واحد با تلورانس ۱٪', 'Compares physical received quantity, invoiced quantity and unit prices with 1% tolerance')}
                    </span>
                    <button
                      type="button"
                      disabled={isOffline || !authToken || matchSubmitting || !matchPoId || !matchGrnId || !matchInvoiceId}
                      onClick={() => void handleRunThreeWayMatch()}
                      className="min-h-[38px] px-4 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold disabled:opacity-45 inline-flex items-center justify-center gap-2"
                    >
                      <Scale className="w-3.5 h-3.5" />
                      {matchSubmitting ? t('در حال تطبیق…', 'Matching…') : t('اجرای تطبیق سه‌طرفه', 'Run three-way match')}
                    </button>
                  </div>
                  {matchError && (
                    <p role="alert" className="rounded-lg border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 p-2.5 text-[11px] text-[var(--status-danger)]">
                      {matchError}
                    </p>
                  )}
                </div>
              )}
              {(procurement?.grns.length ?? 0) === 0 && (procurement?.inspections.length ?? 0) === 0 && (procurement?.matches.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  {t('رسید کالا یا تطبیق سه‌طرفه‌ای هنوز ثبت نشده است.', 'No GRNs, QC records, or 3-way matches yet.')}
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] text-xs">
                  {procurement?.grns.slice(0, 5).map((g) => (
                    <div key={g.id} className="py-2">
                      <span className="font-bold">{g.number}</span> · {g.supplierName} · {formatToman(g.totalReceivedValueRial)} ({g.status})
                    </div>
                  ))}
                  {procurement?.inspections
                    .filter((qc) => qc.status === 'pending')
                    .map((qc) => (
                      <div key={qc.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {t('قرنطینه:', 'Quarantine:')} <strong>{qc.productName}</strong> ({fmtNum(qc.quarantinedQty)})
                        </span>
                        <button
                          type="button"
                          disabled={isOffline || !authToken}
                          onClick={async () => {
                            try {
                              await mutateApiJson({
                                url: `/api/enterprise/procurement/inspections/${qc.id}/resolve`,
                                method: 'POST',
                                token: authToken,
                                body: { acceptedQty: qc.quarantinedQty, damagedQty: 0, notes: 'تأیید کیفیت سالم' },
                              });
                              await notifyOk(t('کالا از قرنطینه آزاد شد ✓', 'Released from quarantine ✓'), 'procurement');
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : t('خطا در آزادسازی.', 'QC release failed.'));
                            }
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[var(--status-success)]/15 text-[var(--status-success)] font-semibold cursor-pointer"
                        >
                          {t('آزادسازی سالم', 'Release OK')}
                        </button>
                      </div>
                    ))}
                  {procurement?.matches.slice(0, 5).map((m) => (
                    <div key={m.id} className="py-2 space-y-1.5">
                      <div>
                        <span className={m.status === 'matched' ? 'text-[var(--status-success)] font-bold' : 'text-[var(--status-danger)] font-bold'}>
                          {m.status === 'matched' ? t('مطابق', 'Matched') : t('مغایرت', 'Discrepancy')}
                        </span>{' '}
                        · {m.summary.poNumber} / {m.summary.grnNumber} / {m.summary.invoiceNumber}
                        {Number(m.summary.orderRemainingQty ?? 0) > 0 && (
                          <span className="text-[var(--text-secondary)]"> · {t('مانده سفارش:', 'Order remaining:')} {fmtNum(Number(m.summary.orderRemainingQty))}</span>
                        )}
                      </div>
                      {m.discrepancies.slice(0, 4).map((item, index) => (
                        <p key={index} className="pr-2 border-r-2 border-[var(--status-danger)]/50 text-[10px] leading-relaxed text-[var(--status-danger)]">
                          {item.detailFa}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB 2: MIXED SETTLEMENTS */}
      {tab === 'settlements' && (
        <div className="space-y-4">
          <GlassCard as="section" className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {t('ثبت دریافت/پرداخت ترکیبی و تخصیص فاکتور', 'Post Mixed Payment & Invoice Allocation')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <select
                value={stDirection}
                onChange={(e) => setStDirection(e.target.value as 'receive' | 'pay')}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
              >
                <option value="receive">{t('دریافت از مشتری', 'Customer Receipt')}</option>
                <option value="pay">{t('پرداخت به تأمین‌کننده', 'Supplier Payment')}</option>
              </select>
              <select
                value={stPartyId}
                onChange={(e) => setStPartyId(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
              >
                {workspace.parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                value={stCashRial}
                onChange={(e) => setStCashRial(e.target.value)}
                placeholder={t('نقد (ریال)', 'Cash (Rial)')}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={stBankRial}
                onChange={(e) => setStBankRial(e.target.value)}
                placeholder={t('بانکی (ریال)', 'Bank (Rial)')}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
              />
              <select
                value={stInvoiceId}
                onChange={(e) => setStInvoiceId(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
              >
                <option value="">{t('اعتبار آزاد (بدون تخصیص)', 'Unallocated credit')}</option>
                {settlements?.openInvoices.map((inv) => (
                  <option key={inv.invoiceId} value={inv.invoiceId}>
                    {inv.number} ({formatToman(inv.outstandingRial)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleCreateMixedSettlement()}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
              >
                {t('ثبت سند تسویه', 'Post Settlement')}
              </button>
            </div>
          </GlassCard>

          <GlassCard as="section" className="space-y-2.5">
            <h3 className="text-sm font-bold">
              {t('اسناد تسویه ثبت‌شده', 'Posted Settlement Payments')} ({fmtNum(settlements?.payments.length ?? 0)})
            </h3>
            {(settlements?.payments.length ?? 0) === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                {t('هنوز سند تسویه مستقلی ثبت نشده است.', 'No independent settlement payments posted yet.')}
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
                {settlements?.payments.map((p) => (
                  <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold">{p.partyName}</span>
                      <span className="text-[var(--text-secondary)]">
                        {' · '}{p.direction === 'receive' ? t('دریافت', 'Receipt') : t('پرداخت', 'Payment')}
                        {' · '}{p.method}
                        {' · '}{t('کل:', 'Total:')} {formatToman(p.totalAmountRial)}
                        {' · '}{t('آزاد:', 'Unalloc:')} {formatToman(p.unallocatedAmountRial)}
                      </span>
                      <div className="text-[11px] text-[var(--text-secondary)]">{p.status} · {p.dateIso}</div>
                    </div>
                    {settlements.canReverse && p.status === 'posted' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await mutateApiJson({
                              url: `/api/enterprise/settlements/${p.id}/reverse`,
                              method: 'POST',
                              token: authToken,
                              body: { reason: 'اصلاح سند تسویه از مرکز کنترل مالی' },
                            });
                            await notifyOk(t('سند تسویه برگردان شد ✓', 'Settlement reversed ✓'), 'settlements');
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : t('برگردان ناموفق بود.', 'Reverse failed.'));
                          }
                        }}
                        className="min-h-[30px] px-2.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('برگردان', 'Reverse')}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB 3: TREASURY & MULTI-SIGNAL RECONCILIATION */}
      {tab === 'treasury' && (
        <TreasuryReconcileTab
          data={treasury}
          authToken={authToken}
          onSuccess={(msg) => notifyOk(msg, 'treasury')}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {/* TAB 4: SUPPORT TICKETS & QUARANTINE RETURNS */}
      {tab === 'support' && (
        <SupportReturnsTab
          data={support}
          workspace={workspace}
          authToken={authToken}
          onSuccess={(msg) => notifyOk(msg, 'support')}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {/* TAB 5: VERSIONED DOCUMENT CENTER */}
      {tab === 'documents' && (
        <DocumentCenterTab
          data={docsData}
          authToken={authToken}
          onSuccess={(msg) => notifyOk(msg, 'documents')}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {/* TAB 6: ORGANIZATION & POSITIONS */}
      {tab === 'organization' && (
        <div className="space-y-4">
          {org?.canManage && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <GlassCard as="section" className="space-y-2.5">
                <h3 className="text-sm font-bold">{t('ایجاد واحد سازمانی', 'Create Department')}</h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                    placeholder={t('نام واحد (مثلاً تدارکات)', 'Department name')}
                    className="min-h-[38px] flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                  />
                  <input
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    placeholder={t('کد (PROC)', 'Code')}
                    className="min-h-[38px] w-28 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await mutateApiJson({
                          url: '/api/enterprise/org/departments',
                          method: 'POST',
                          token: authToken,
                          body: { name: deptName, code: deptCode },
                        });
                        setDeptName('');
                        setDeptCode('');
                        await notifyOk(t('واحد سازمانی ایجاد شد ✓', 'Department created ✓'), 'organization');
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : t('خطا.', 'Failed.'));
                      }
                    }}
                    className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t('ثبت', 'Add')}
                  </button>
                </div>
              </GlassCard>

              <GlassCard as="section" className="space-y-2.5">
                <h3 className="text-sm font-bold">{t('ایجاد سمت و سطح دسترسی', 'Create Position')}</h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={posTitle}
                    onChange={(e) => setPosTitle(e.target.value)}
                    placeholder={t('عنوان سمت', 'Position title')}
                    className="min-h-[38px] flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                  />
                  <input
                    value={posCode}
                    onChange={(e) => setPosCode(e.target.value)}
                    placeholder={t('کد', 'Code')}
                    className="min-h-[38px] w-24 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                  />
                  <select
                    value={posRole}
                    onChange={(e) => setPosRole(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs"
                  >
                    <option value="buyer">buyer</option>
                    <option value="warehouse">warehouse</option>
                    <option value="sales">sales</option>
                    <option value="accountant">accountant</option>
                    <option value="hr">hr</option>
                    <option value="quality">quality</option>
                    <option value="logistics">logistics</option>
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await mutateApiJson({
                          url: '/api/enterprise/org/positions',
                          method: 'POST',
                          token: authToken,
                          body: { title: posTitle, code: posCode, permissionRole: posRole },
                        });
                        setPosTitle('');
                        setPosCode('');
                        await notifyOk(t('سمت سازمانی ایجاد شد ✓', 'Position created ✓'), 'organization');
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : t('خطا.', 'Failed.'));
                      }
                    }}
                    className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t('ثبت', 'Add')}
                  </button>
                </div>
              </GlassCard>
            </div>
          )}

          {org?.canManage && org.positions.length > 0 && (
            <GlassCard as="section" className="space-y-2.5">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>{t('انتساب چندسمتی به کاربر', 'Assign Position to User')}</span>
              </h3>
              <div className="flex flex-wrap gap-2">
                <select
                  value={assignUserId}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="min-h-[38px] flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                >
                  {workspace.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
                <select
                  value={assignPosId}
                  onChange={(e) => setAssignPosId(e.target.value)}
                  className="min-h-[38px] flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
                >
                  {org.positions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.permissionRole})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const userId = assignUserId || workspace.users[0]?.id;
                    const positionId = assignPosId || org.positions[0]?.id;
                    if (!userId || !positionId) return;
                    try {
                      await mutateApiJson({
                        url: '/api/enterprise/org/assignments',
                        method: 'POST',
                        token: authToken,
                        body: { userId, positionId },
                      });
                      await notifyOk(t('سمت به کاربر تخصیص یافت ✓', 'Position assigned ✓'), 'organization');
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : t('خطا.', 'Failed.'));
                    }
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                >
                  {t('انتساب', 'Assign')}
                </button>
              </div>
            </GlassCard>
          )}

          <GlassCard as="section" className="space-y-2.5">
            <h3 className="text-sm font-bold">
              {t('احکام انتساب فعال', 'Active Position Assignments')} ({fmtNum(org?.assignments.filter((a) => a.active).length ?? 0)})
            </h3>
            {(org?.assignments.length ?? 0) === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                {t('هنوز حکم انتساب سمتی ثبت نشده است.', 'No position assignments recorded yet.')}
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] text-xs">
                {org?.assignments.map((a) => (
                  <div key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{a.userName}</strong> — {a.positionTitle} ({a.permissionRole}) ·{' '}
                      <span className="text-[var(--text-secondary)]">{a.active ? t('فعال', 'Active') : t('لغوشده', 'Revoked')}</span>
                    </div>
                    {org.canManage && a.active && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await mutateApiJson({
                              url: `/api/enterprise/org/assignments/${a.id}/revoke`,
                              method: 'POST',
                              token: authToken,
                              body: {},
                            });
                            await notifyOk(
                              t('سمت لغو و نشست‌های فعال کاربر ابطال شد ✓', 'Assignment revoked & sessions invalidated ✓'),
                              'organization'
                            );
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : t('خطا در لغو.', 'Revoke failed.'));
                          }
                        }}
                        className="min-h-[30px] px-2.5 rounded-lg border border-[var(--status-danger)]/40 text-[var(--status-danger)] font-medium cursor-pointer"
                      >
                        {t('لغو و ابطال نشست', 'Revoke')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}
      <GlassSheet
        open={Boolean(selectedGrnOrder)}
        title={selectedGrnOrder
          ? t(`ثبت رسید کالا برای ${selectedGrnOrder.number}`, `Goods receipt for ${selectedGrnOrder.number}`)
          : t('ثبت رسید کالا', 'Goods receipt')}
        subtitle={t(
          'مقادیر دریافتی را به سالم، قرنطینه و آسیب‌دیده تفکیک کنید. فقط کالای سالم وارد موجودی قابل فروش می‌شود.',
          'Split received quantities into accepted, quarantined and damaged. Only accepted goods enter available stock.'
        )}
        onClose={() => {
          if (!grnSubmitting) {
            setGrnPoId(null);
            setGrnError(null);
          }
        }}
        maxWidthClass="max-w-[760px]"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <button
              type="button"
              disabled={grnSubmitting}
              onClick={() => setGrnPoId(null)}
              className="min-h-[40px] px-4 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] disabled:opacity-40"
            >
              {t('انصراف', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={grnSubmitting || !selectedGrnOrder || !procurement?.permissions.canReceive}
              onClick={() => void handlePostGoodsReceipt()}
              className="min-h-[42px] px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <PackageCheck className="w-4 h-4" />
              {grnSubmitting ? t('در حال ثبت رسید…', 'Posting receipt…') : t('ثبت نهایی رسید کالا', 'Post goods receipt')}
            </button>
          </div>
        }
      >
        {selectedGrnOrder && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <span className="block text-[var(--text-secondary)]">{t('تأمین‌کننده', 'Supplier')}</span>
                <strong className="block mt-1">{selectedGrnOrder.supplierName}</strong>
              </div>
              <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <span className="block text-[var(--text-secondary)]">{t('انبار مقصد', 'Destination warehouse')}</span>
                <strong className="block mt-1">{workspace.warehouses.find((warehouse) => warehouse.id === selectedGrnOrder.warehouseId)?.name ?? '—'}</strong>
              </div>
              <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3">
                <span className="block text-[var(--text-secondary)]">{t('وضعیت سفارش', 'Order status')}</span>
                <strong className="block mt-1">{selectedGrnOrder.status}</strong>
              </div>
            </div>

            {selectedGrnOrder.lines.map((line) => {
              const receivedBefore = getPreviouslyReceivedQty(selectedGrnOrder.id, line.productId);
              const remainingQty = Math.max(0, line.qty - receivedBefore);
              const values = grnLineValues[line.productId] ?? {
                acceptedQty: '0',
                quarantinedQty: '0',
                damagedQty: '0',
                unitCostRial: String(line.unitPriceRial),
              };
              return (
                <section key={line.productId} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs">{line.productName}</strong>
                    <span className="text-[10px] text-[var(--text-secondary)]">
                      {t('سفارش:', 'Ordered:')} {fmtNum(line.qty)} · {t('قبلاً دریافت:', 'Received:')} {fmtNum(receivedBefore)} · {t('مانده:', 'Remaining:')} {fmtNum(remainingQty)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    {([
                      ['acceptedQty', t('سالم', 'Accepted')],
                      ['quarantinedQty', t('قرنطینه', 'Quarantined')],
                      ['damagedQty', t('آسیب‌دیده', 'Damaged')],
                      ['unitCostRial', t('بهای واحد (ریال)', 'Unit cost (Rial)')],
                    ] as const).map(([key, label]) => (
                      <label key={key} className="block space-y-1">
                        <span className="text-[10px] text-[var(--text-secondary)]">{label}</span>
                        <input
                          type="number"
                          min={0}
                          max={key === 'unitCostRial' ? undefined : remainingQty}
                          step={1}
                          inputMode="numeric"
                          value={values[key]}
                          disabled={grnSubmitting}
                          onChange={(event) => setGrnLineValues((previous) => ({
                            ...previous,
                            [line.productId]: { ...values, [key]: event.target.value },
                          }))}
                          className="w-full min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2.5 text-xs tabular-nums"
                        />
                      </label>
                    ))}
                  </div>
                </section>
              );
            })}

            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {t(
                'ثبت رسید اتمیک است. اگر یکی از مقادیر از مانده سفارش بیشتر باشد یا تأمین‌کننده/انبار با سفارش یکی نباشد، هیچ بخشی ثبت نمی‌شود. اقلام قرنطینه تا تأیید کنترل کیفیت قابل فروش نیستند.',
                'Receipt posting is atomic. If any line exceeds the remaining order quantity or the supplier/warehouse does not match the PO, nothing is posted. Quarantined units remain unavailable until quality approval.'
              )}
            </p>
            {grnError && (
              <p role="alert" className="rounded-xl border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 p-3 text-xs text-[var(--status-danger)]">
                {grnError}
              </p>
            )}
          </div>
        )}
      </GlassSheet>
    </div>
  );
}
