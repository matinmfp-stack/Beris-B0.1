import {
  computeLiquiditySummary,
  computePartyBalances,
  computeProfitAndLoss,
  getCheckReminderStage,
  performThreeWayMatch,
} from '../engine/accounting.ts';
import { computeAnomalyAndCollusionRadar } from '../engine/governance.ts';
import { computeFourBucketStock, findExpiringBatches } from '../engine/inventory.ts';
import { diffDaysIso, jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import type { LifecycleStage, PodHandoffItem, RoleId, UserPolicy } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { isWithinShiftWindow, ROLE_WORKSPACES } from '../engine/policies.ts';
import type {
  AuditLogEntry,
  AutomationRule,
  CheckRecord,
  InvoiceRecord,
  OcrReviewItem,
  SourceTrace,
} from '../engine/types.ts';
import { getPermissionsForRole, type PermissionKey } from '../navigation/navigationRegistry.ts';
import type { WorkTask } from '../types/workCenter.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

export type KpiTone = 'neutral' | 'positive' | 'warning' | 'danger';
export type KpiDomain = 'finance' | 'sales' | 'purchases' | 'inventory' | 'operations';

export interface HomeKpiItem {
  id: string;
  domain: KpiDomain;
  labelFa: string;
  labelEn: string;
  /** null explicitly means no underlying data exists (never fake 0). */
  value: number | null;
  valueType: 'money_rial' | 'count';
  unitFa: string;
  unitEn: string;
  formattedFa: string;
  formattedEn: string;
  noDataReasonFa?: string;
  noDataReasonEn?: string;
  tone: KpiTone;
  periodLabelFa: string;
  periodLabelEn: string;
  formulaFa: string;
  formulaEn: string;
  filtersFa: string[];
  filtersEn: string[];
  dataSourcesFa: string[];
  dataSourcesEn: string[];
  sourceDependenciesFa?: string;
  permission: PermissionKey;
  lastUpdatedIso: string;
  comparison?: {
    deltaPct: number;
    labelFa: string;
    labelEn: string;
  };
  relatedRecords: Array<{
    id: string;
    title: string;
    meta: string;
    amountRial?: number;
  }>;
  fullPageTarget: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string; labelFa: string; labelEn: string };
  trace: SourceTrace;
}

export type PrioritySeverity = 'critical' | 'high' | 'medium' | 'low';

export interface HomePriorityItem {
  id: string;
  kind: 'ocr' | 'check' | 'stock' | 'match' | 'expiry' | 'handoff' | 'draft' | 'promise' | 'ai_stopped';
  titleFa: string;
  titleEn: string;
  reasonFa: string;
  reasonEn: string;
  severity: PrioritySeverity;
  dueDateIso?: string;
  ownerLabelFa: string;
  ownerLabelEn: string;
  sourceLabelFa: string;
  sourceLabelEn: string;
  statusLabelFa: string;
  statusLabelEn: string;
  ctaLabelFa: string;
  ctaLabelEn: string;
  rankScore: number; // Deterministic ranking explanation
  rankReasonFa: string;
  amountRial?: number;
  relatedInvoiceId?: string;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
  trace: SourceTrace;
}

export interface CriticalAlertItem {
  id: string;
  signature: string; // Deduplication key
  severity: 'critical' | 'high';
  category: 'stockout' | 'bounced_check' | 'match_discrepancy' | 'duplicate' | 'expiry_urgent' | 'policy_breach' | 'ai_guard';
  titleFa: string;
  titleEn: string;
  reasonFa: string;
  reasonEn: string;
  sourceLabelFa: string;
  impactFa: string;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
  trace: SourceTrace;
}

export interface IntelligenceInsightItem {
  id: string;
  isReliable: boolean;
  confidenceNoteFa: string;
  confidenceNoteEn: string;
  observationFa: string;
  observationEn: string;
  dataSourceFa: string;
  whyItMattersFa: string;
  possibleImpactFa: string;
  suggestedActionFa: string;
  target?: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string; labelFa: string };
  asOfIso: string;
  trace: SourceTrace;
}

export interface BusinessActivityItem {
  id: string;
  eventType: string;
  titleFa: string;
  summary: string;
  actorName: string;
  actorType: 'human' | 'ai' | 'system';
  targetType: string;
  targetId: string;
  timestampIso: string;
  sourceLabelFa: string;
}

export interface HomeDataBundle {
  asOfIso: string;
  lastUpdatedIso: string;
  activeRoleId: RoleId;
  activeWarehouseId: string;
  warehouseLabelFa: string;
  warehouseLabelEn: string;
  kpis: HomeKpiItem[];
  priorities: HomePriorityItem[];
  alerts: CriticalAlertItem[];
  insights: IntelligenceInsightItem[];
  activities: BusinessActivityItem[];
  sectionErrors: Partial<Record<'kpis' | 'priorities' | 'alerts' | 'insights' | 'activities', string>>;
}

export type TaskFilterId = 'today' | 'week' | 'urgent' | 'overdue' | 'waiting' | 'completed';

export interface WorkspaceResponsibility {
  id: string;
  titleFa: string;
  titleEn: string;
  basisFa: string;
  basisEn: string;
  scopeFa: string;
  scopeEn: string;
  policyBound: boolean;
}

export interface WorkspaceTaskItem {
  id: string;
  source: 'work_task' | 'pod_handoff' | 'draft_invoice' | 'ocr_review' | 'payment_promise' | 'follow_up';
  titleFa: string;
  metaFa: string;
  dueDateIso?: string;
  severity: PrioritySeverity;
  bucket: Exclude<TaskFilterId, 'week'> | 'upcoming';
  isCompleted: boolean;
  amountRial?: number;
  podName?: string;
  workTask?: WorkTask;
  handoffItem?: PodHandoffItem;
  nextStage?: LifecycleStage;
  nextStageLabelFa?: string;
  nextStageLabelEn?: string;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
  trace: SourceTrace;
}

export interface WorkspaceApprovalSummaryItem {
  id: string;
  kind: 'draft_invoice' | 'ocr_locked' | 'pod_handoff' | 'bounced_check';
  subjectFa: string;
  requesterLabelFa: string;
  reasonFa: string;
  dueDateIso?: string;
  statusFa: string;
  amountRial?: number;
  requiredAuthorityFa: string;
  canApprove: boolean;
  blockedReasonFa?: string;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
  trace: SourceTrace;
}

export interface WorkspaceAiMissionItem {
  id: string;
  kind: 'automation' | 'ocr_queue' | 'ai_audit';
  titleFa: string;
  purposeFa: string;
  dataUsedFa: string;
  authorityLevelFa: string;
  supervisorFa: string;
  currentStepFa: string;
  status: 'ready' | 'running' | 'needs_approval' | 'paused' | 'completed' | 'error';
  requiresHumanAction: boolean;
  lastRunAt?: string;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
}

export interface WorkspaceScheduleItem {
  id: string;
  timeLabelFa: string;
  titleFa: string;
  categoryFa: string;
  dateIso: string;
  severity: PrioritySeverity;
  target: { pillar: 'workflow' | 'finance_people' | 'command'; subTarget: string };
}

export interface PersonalWorkspaceBundle {
  asOfIso: string;
  roleTitleFa: string;
  inShift: boolean;
  shiftLabelFa: string;
  shiftLabelEn: string;
  approvalLimitRial: number | null;
  responsibilities: WorkspaceResponsibility[];
  myDay: WorkspaceTaskItem[];
  tasks: WorkspaceTaskItem[];
  approvals: WorkspaceApprovalSummaryItem[];
  incomingHandoffs: Array<{
    item: PodHandoffItem;
    podName: string;
    senderLabel: string;
    canAccept: boolean;
    canReject: boolean;
    trace: SourceTrace;
  }>;
  aiMissions: WorkspaceAiMissionItem[];
  schedule: WorkspaceScheduleItem[];
  performance: {
    hasSalesTarget: boolean;
    confirmedSalesRial: number | null;
    monthlyTargetRial: number | null;
    targetPct: number | null;
    commissionRatePct: number | null;
    estimatedCommissionRial: number | null;
    completedHandoffsCount: number;
    openAssignedCount: number;
    confirmedInvoicesByMeCount: number;
  };
}

function moneyText(rial: number | null, lang: 'fa' | 'en'): string {
  if (rial === null) return lang === 'en' ? 'No data' : 'بدون داده';
  const toman = Math.round(rial / 10);
  return lang === 'en' ? `${toman.toLocaleString('en-US')} Toman` : formatToman(rial);
}

function countText(n: number | null, lang: 'fa' | 'en'): string {
  if (n === null) return lang === 'en' ? 'No data' : 'بدون داده';
  return lang === 'en' ? String(n) : toPersianDigits(n);
}

function filterInvoicesByWarehouse(invoices: InvoiceRecord[], warehouseId: string): InvoiceRecord[] {
  if (!warehouseId || warehouseId === 'all') return invoices;
  return invoices.filter((i) => !i.warehouseId || i.warehouseId === warehouseId);
}

function isSensitiveAuditLog(log: AuditLogEntry, role: RoleId): boolean {
  if (role === 'admin' || role === 'accountant' || role === 'medical_plugin') return true;
  const hay = `${log.action} ${log.targetType} ${log.summary}`.toLowerCase();
  if (role === 'warehouse') {
    return /انبار|کالا|بچ|موجودی|خرید|inventory|product|batch|warehouse|ocr|pod|handoff|غرفه/.test(hay);
  }
  if (role === 'sales') {
    return !/حقوق|payroll|سیاست|policy|قفل دوره|مالیات|backup|پشتیبان/.test(hay);
  }
  if (role === 'buyer') {
    return !/حقوق|payroll|سیاست|policy|قفل دوره|مالیات|backup|پشتیبان/.test(hay);
  }
  return false;
}

function resolvePeriodComparison(
  invoices: InvoiceRecord[],
  type: 'sale' | 'purchase',
  asOfIso: string
): { deltaPct: number; labelFa: string; labelEn: string } | undefined {
  let current = 0;
  let previous = 0;
  let currentCount = 0;
  let previousCount = 0;
  for (const inv of invoices) {
    if (inv.status !== 'confirmed' || inv.type !== type) continue;
    const daysAgo = diffDaysIso(inv.issueDateIso, asOfIso);
    if (daysAgo >= 0 && daysAgo < 30) {
      current += inv.grandTotalRial;
      currentCount++;
    } else if (daysAgo >= 30 && daysAgo < 60) {
      previous += inv.grandTotalRial;
      previousCount++;
    }
  }
  if (currentCount === 0 || previousCount === 0 || previous <= 0) return undefined;
  const deltaPct = Math.round(((current - previous) / previous) * 100);
  const sign = deltaPct > 0 ? '+' : '';
  return {
    deltaPct,
    labelFa: `${sign}${toPersianDigits(deltaPct)}٪ نسبت به ۳۰ روز قبل`,
    labelEn: `${sign}${deltaPct}% vs prior 30d`,
  };
}

/**
 * Deterministic single-pass Data Aggregation Layer for Beris Intelligent Home.
 * - Uses only real workspace data and deterministic accounting/inventory engines.
 * - Never fabricates zeros for missing data (returns null).
 * - Never leaks unauthorized financial KPIs to restricted roles.
 * - Deduplicates critical alerts by deterministic signature.
 */
export function buildHomeDataBundle(
  workspace: WorkspaceSnapshot,
  activeRoleId: RoleId,
  activeWarehouseId = 'all',
  asOfIso = todayIsoDate()
): HomeDataBundle {
  const lastUpdatedIso = new Date().toISOString();
  const permissions = getPermissionsForRole(activeRoleId);
  const scopedInvoices = filterInvoicesByWarehouse(workspace.invoices, activeWarehouseId);
  const selectedWarehouse =
    activeWarehouseId !== 'all'
      ? workspace.warehouses.find((w) => w.id === activeWarehouseId)
      : undefined;
  const warehouseLabelFa = selectedWarehouse ? selectedWarehouse.name : 'همه انبارها';
  const warehouseLabelEn = selectedWarehouse ? selectedWarehouse.name : 'All Warehouses';
  const sectionErrors: HomeDataBundle['sectionErrors'] = {};

  const hasLedgerData = workspace.journalEntries.length > 0;
  const hasInvoices = scopedInvoices.length > 0;
  const hasProducts = workspace.products.length > 0;
  const hasChecks = workspace.checks.length > 0;

  const liquidity = computeLiquiditySummary(
    workspace.journalEntries,
    scopedInvoices,
    workspace.checks,
    asOfIso
  );
  const pnl = computeProfitAndLoss(workspace.journalEntries);
  const partyBalances = computePartyBalances(
    workspace.parties,
    scopedInvoices,
    workspace.checks,
    workspace.journalEntries,
    asOfIso
  );

  const dueChecks = workspace.checks.filter((c) => {
    if (c.status !== 'in_flow' && c.status !== 'deposited') return false;
    const stage = getCheckReminderStage(c.dueDateIso, asOfIso);
    return stage === 1 || stage === 0 || stage === 'overdue';
  });
  const bouncedChecks = workspace.checks.filter((c) => c.status === 'bounced');
  const overdueParties = partyBalances.filter((p) => p.maxOverdueDays > 0 && p.netReceivableRial > 0);
  const pendingReviews = workspace.reviewQueue.filter((r) => r.status === 'pending');
  const draftInvoices = scopedInvoices.filter((i) => i.status === 'draft');
  const lowStockProducts = workspace.products.filter(
    (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
  );
  const matchIssues = performThreeWayMatch(scopedInvoices, workspace.products);
  const expiringBatches = findExpiringBatches(
    activeWarehouseId !== 'all'
      ? workspace.batches.filter((b) => b.warehouseId === activeWarehouseId)
      : workspace.batches,
    workspace.products,
    workspace.warehouses,
    asOfIso,
    60
  );
  const scopedBatches =
    activeWarehouseId !== 'all'
      ? workspace.batches.filter((b) => b.warehouseId === activeWarehouseId)
      : workspace.batches;
  const fourBucketStock = computeFourBucketStock(
    workspace.products,
    scopedInvoices,
    scopedBatches
  );
  const totalAvailableToSell = hasProducts ? fourBucketStock.totalAvailableToSellQty : null;
  const totalQuarantinedQty = hasProducts ? fourBucketStock.totalQuarantinedQty : null;

  const openOrders = scopedInvoices.filter(
    (i) => i.status === 'draft' || i.docKind === 'order' || i.docKind === 'proforma'
  );
  const unpaidSales = scopedInvoices.filter(
    (i) => i.type === 'sale' && i.status === 'confirmed' && i.remainingCreditRial > 0
  );
  const openPurchases = scopedInvoices.filter(
    (i) => i.type === 'purchase' && (i.status === 'draft' || i.docKind === 'order')
  );
  const openHandoffs = (workspace.workPods ?? []).flatMap((pod) =>
    pod.items
      .filter((i) => i.stage !== 'posted' && i.stage !== 'reversed')
      .map((item) => ({ pod, item }))
  );

  const totalReceivablesRial =
    hasInvoices || hasLedgerData || hasChecks
      ? partyBalances
          .filter((p) => p.netReceivableRial > 0)
          .reduce((s, p) => s + p.netReceivableRial, 0)
      : null;
  const totalPayablesRial =
    hasInvoices || hasLedgerData || hasChecks
      ? partyBalances
          .filter((p) => p.netReceivableRial < 0)
          .reduce((s, p) => s + Math.abs(p.netReceivableRial), 0)
      : null;

  const filtersFa = [`انبار: ${warehouseLabelFa}`, `نقش: ${ROLE_WORKSPACES[activeRoleId].titleFa}`];
  const filtersEn = [`Warehouse: ${warehouseLabelEn}`, `Role: ${activeRoleId}`];

  const kpis: HomeKpiItem[] = [];

  const pushKpi = (item: HomeKpiItem) => {
    if (permissions.has(item.permission)) {
      kpis.push(item);
    }
  };

  // --- ROLE-SCOPED KPI SELECTION (focused, never dump every KPI on one screen) ---
  if (activeRoleId === 'warehouse' || activeRoleId === 'medical_plugin') {
    pushKpi({
      id: 'kpi_available_stock',
      domain: 'inventory',
      labelFa: 'موجودی قابل فروش',
      labelEn: 'Available to Sell',
      value: totalAvailableToSell,
      valueType: 'count',
      unitFa: 'واحد',
      unitEn: 'units',
      formattedFa: countText(totalAvailableToSell, 'fa'),
      formattedEn: countText(totalAvailableToSell, 'en'),
      noDataReasonFa: 'هنوز کالایی در کاتالوگ ثبت نشده است.',
      noDataReasonEn: 'No products registered yet.',
      tone: totalAvailableToSell !== null && totalAvailableToSell > 0 ? 'positive' : 'neutral',
      periodLabelFa: `لحظه‌ای · ${jalaliDateLabel(asOfIso)}`,
      periodLabelEn: `Live · ${asOfIso}`,
      formulaFa: 'موجودی فیزیکی − رزروشده − قرنطینه (محاسبه ۴گانه انبار)',
      formulaEn: 'Physical stock - reserved - quarantined (4-bucket engine)',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['کاتالوگ کالا', 'بچ‌های انبار', 'پیش‌نویس/سفارش‌های باز'],
      dataSourcesEn: ['Products catalog', 'Warehouse batches', 'Open orders'],
      permission: 'view_inventory',
      lastUpdatedIso,
      relatedRecords: fourBucketStock.rows.slice(0, 5).map((r) => ({
        id: r.productId,
        title: r.productName,
        meta: `قابل فروش: ${toPersianDigits(r.availableToSellQty)} · فیزیکی: ${toPersianDigits(r.onHandQty)}`,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'inventory', labelFa: 'باز کردن کالا و انبار', labelEn: 'Open Inventory' },
      trace: {
        label: 'موجودی قابل فروش ۴گانه',
        formula: 'جمع (موجودی فیزیکی − رزروشده − قرنطینه) روی تمام کالاهای مجاز',
        documentIds: fourBucketStock.rows.slice(0, 5).map((r) => r.productId),
        details: [`تعداد کالاهای بررسی‌شده: ${toPersianDigits(fourBucketStock.rows.length)}`],
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_low_stock',
      domain: 'inventory',
      labelFa: 'اقلام کم‌موجودی',
      labelEn: 'Low Stock Items',
      value: hasProducts ? lowStockProducts.length : null,
      valueType: 'count',
      unitFa: 'قلم',
      unitEn: 'SKUs',
      formattedFa: countText(hasProducts ? lowStockProducts.length : null, 'fa'),
      formattedEn: countText(hasProducts ? lowStockProducts.length : null, 'en'),
      noDataReasonFa: 'هنوز کالایی تعریف نشده است.',
      tone: lowStockProducts.length > 0 ? 'warning' : 'positive',
      periodLabelFa: `لحظه‌ای · ${jalaliDateLabel(asOfIso)}`,
      periodLabelEn: `Live · ${asOfIso}`,
      formulaFa: 'کالاهایی که موجودی آن‌ها ≤ نقطه سفارش یا حداقل موجودی است',
      formulaEn: 'Products with stockQty <= reorderPoint or minStockThreshold',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['کاتالوگ کالا'],
      dataSourcesEn: ['Products catalog'],
      permission: 'view_inventory',
      lastUpdatedIso,
      relatedRecords: lowStockProducts.slice(0, 5).map((p) => ({
        id: p.id,
        title: p.name,
        meta: `موجودی: ${toPersianDigits(p.stockQty)} / نقطه سفارش: ${toPersianDigits(p.reorderPoint ?? p.minStockThreshold)}`,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'inventory', labelFa: 'بررسی اقلام انبار', labelEn: 'View Inventory' },
      trace: {
        label: 'اقلام کم‌موجودی',
        formula: 'تعداد اقلام با موجودی کمتر یا مساوی نقطه سفارش',
        documentIds: lowStockProducts.slice(0, 5).map((p) => p.sku),
        details: lowStockProducts.slice(0, 4).map((p) => `${p.name}: ${toPersianDigits(p.stockQty)} ${p.unit}`),
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_expiring',
      domain: 'inventory',
      labelFa: 'بچ‌های نزدیک انقضا (۶۰ روز)',
      labelEn: 'Expiring Batches (60d)',
      value: workspace.batches.length > 0 ? expiringBatches.length : null,
      valueType: 'count',
      unitFa: 'بچ',
      unitEn: 'lots',
      formattedFa: countText(workspace.batches.length > 0 ? expiringBatches.length : null, 'fa'),
      formattedEn: countText(workspace.batches.length > 0 ? expiringBatches.length : null, 'en'),
      noDataReasonFa: 'ردیابی بچ/انقضا برای این انبار فعال یا ثبت نشده است.',
      tone: expiringBatches.length > 0 ? 'danger' : 'positive',
      periodLabelFa: '۶۰ روز آینده (FEFO)',
      periodLabelEn: 'Next 60 days (FEFO)',
      formulaFa: 'بچ‌های فعال با تاریخ انقضای ≤ ۶۰ روز و موجودی > صفر',
      formulaEn: 'Active batches expiring within 60 days with qty > 0',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['بچ‌های کالا و تاریخ انقضا'],
      dataSourcesEn: ['Product batches'],
      permission: 'view_inventory',
      lastUpdatedIso,
      relatedRecords: expiringBatches.slice(0, 5).map((e) => ({
        id: e.batch.id,
        title: `${e.productName} (${e.batch.lotNumber})`,
        meta: `${toPersianDigits(e.daysUntilExpiry)} روز تا انقضا · ${toPersianDigits(e.batch.qtyOnHand)} عدد`,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'inventory', labelFa: 'مدیریت انقضا و FEFO', labelEn: 'Manage FEFO' },
      trace: {
        label: 'بچ‌های نزدیک انقضا',
        formula: 'پایش تاریخ انقضای بچ‌ها در افق ۶۰ روزه با اولویت خروج FEFO',
        documentIds: expiringBatches.slice(0, 5).map((e) => e.batch.lotNumber),
        details: [`موجودی قرنطینه‌شده فعلی: ${countText(totalQuarantinedQty, 'fa')}`],
        timestampIso: lastUpdatedIso,
      },
    });
  } else if (activeRoleId === 'sales') {
    const confirmedSales = scopedInvoices.filter((i) => i.type === 'sale' && i.status === 'confirmed');
    const confirmedSalesSum = confirmedSales.length > 0 ? confirmedSales.reduce((s, i) => s + i.grandTotalRial, 0) : null;
    pushKpi({
      id: 'kpi_sales_total',
      domain: 'sales',
      labelFa: 'فروش ثبت‌شده',
      labelEn: 'Confirmed Sales',
      value: confirmedSalesSum,
      valueType: 'money_rial',
      unitFa: 'تومان',
      unitEn: 'Toman',
      formattedFa: moneyText(confirmedSalesSum, 'fa'),
      formattedEn: moneyText(confirmedSalesSum, 'en'),
      noDataReasonFa: 'هنوز فاکتور فروش قطعی ثبت نشده است.',
      tone: 'positive',
      periodLabelFa: 'کل دوره فعال',
      periodLabelEn: 'Active period',
      formulaFa: 'جمع مبلغ کل فاکتورهای فروش قطعی‌شده',
      formulaEn: 'Sum of confirmed sales invoice grand totals',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['فاکتورهای فروش'],
      dataSourcesEn: ['Sales invoices'],
      permission: 'view_sales',
      lastUpdatedIso,
      comparison: resolvePeriodComparison(scopedInvoices, 'sale', asOfIso),
      relatedRecords: confirmedSales.slice(0, 5).map((i) => ({
        id: i.id,
        title: `${i.number} · ${i.partyName}`,
        meta: jalaliDateLabel(i.issueDateIso),
        amountRial: i.grandTotalRial,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'sales', labelFa: 'فروش و فاکتورها', labelEn: 'Open Sales' },
      trace: {
        label: 'فروش ثبت‌شده',
        formula: 'جمع فاکتورهای فروش در وضعیت قطعی',
        documentIds: confirmedSales.slice(0, 5).map((i) => i.number),
        details: [`تعداد فاکتور فروش قطعی: ${toPersianDigits(confirmedSales.length)}`],
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_unpaid_sales',
      domain: 'sales',
      labelFa: 'فاکتورهای پرداخت‌نشده',
      labelEn: 'Unpaid Invoices',
      value: hasInvoices ? unpaidSales.length : null,
      valueType: 'count',
      unitFa: 'فاکتور',
      unitEn: 'invoices',
      formattedFa: countText(hasInvoices ? unpaidSales.length : null, 'fa'),
      formattedEn: countText(hasInvoices ? unpaidSales.length : null, 'en'),
      noDataReasonFa: 'هنوز فاکتوری ثبت نشده است.',
      tone: unpaidSales.length > 0 ? 'warning' : 'positive',
      periodLabelFa: 'باز و در انتظار تسویه',
      periodLabelEn: 'Open balance',
      formulaFa: 'فاکتورهای فروش قطعی با مانده اعتبار > صفر',
      formulaEn: 'Confirmed sales invoices with remainingCreditRial > 0',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['فاکتورهای فروش', 'تسویه‌ها'],
      dataSourcesEn: ['Sales invoices', 'Settlements'],
      permission: 'view_sales',
      lastUpdatedIso,
      relatedRecords: unpaidSales.slice(0, 5).map((i) => ({
        id: i.id,
        title: `${i.number} · ${i.partyName}`,
        meta: `سررسید: ${jalaliDateLabel(i.dueDateIso)}`,
        amountRial: i.remainingCreditRial,
      })),
      fullPageTarget: { pillar: 'finance_people', subTarget: 'receivables', labelFa: 'پیگیری مطالبات', labelEn: 'Receivables' },
      trace: {
        label: 'فاکتورهای پرداخت‌نشده',
        formula: 'تعداد فاکتورهای فروش دارای مانده تسویه‌نشده',
        documentIds: unpaidSales.slice(0, 5).map((i) => i.number),
        details: [`جمع مانده باز: ${formatToman(unpaidSales.reduce((s, i) => s + i.remainingCreditRial, 0))}`],
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_open_orders',
      domain: 'sales',
      labelFa: 'سفارش‌ها و پیش‌فاکتورهای باز',
      labelEn: 'Open Orders & Quotes',
      value: hasInvoices ? openOrders.length : null,
      valueType: 'count',
      unitFa: 'سند',
      unitEn: 'docs',
      formattedFa: countText(hasInvoices ? openOrders.length : null, 'fa'),
      formattedEn: countText(hasInvoices ? openOrders.length : null, 'en'),
      noDataReasonFa: 'هنوز سفارش یا پیش‌فاکتوری ثبت نشده است.',
      tone: 'neutral',
      periodLabelFa: 'در حال پیگیری',
      periodLabelEn: 'In progress',
      formulaFa: 'پیش‌نویس‌ها + پیش‌فاکتورها و سفارش‌های تبدیل‌نشده',
      formulaEn: 'Drafts + open orders/proformas',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['اسناد فروش'],
      dataSourcesEn: ['Sales documents'],
      permission: 'view_sales',
      lastUpdatedIso,
      relatedRecords: openOrders.slice(0, 5).map((i) => ({
        id: i.id,
        title: `${i.number} · ${i.partyName}`,
        meta: jalaliDateLabel(i.issueDateIso),
        amountRial: i.grandTotalRial,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'sales', labelFa: 'باز کردن فروش', labelEn: 'Open Sales' },
      trace: {
        label: 'سفارش‌های باز',
        formula: 'اسناد فروش در وضعیت پیش‌نویس یا سفارش باز',
        documentIds: openOrders.slice(0, 5).map((i) => i.number),
        details: [`تعداد: ${toPersianDigits(openOrders.length)}`],
        timestampIso: lastUpdatedIso,
      },
    });
  } else if (activeRoleId === 'buyer') {
    pushKpi({
      id: 'kpi_open_purchases',
      domain: 'purchases',
      labelFa: 'سفارش‌های خرید باز',
      labelEn: 'Open Purchase Orders',
      value: hasInvoices ? openPurchases.length : null,
      valueType: 'count',
      unitFa: 'سفارش',
      unitEn: 'POs',
      formattedFa: countText(hasInvoices ? openPurchases.length : null, 'fa'),
      formattedEn: countText(hasInvoices ? openPurchases.length : null, 'en'),
      noDataReasonFa: 'هنوز سفارش خریدی ثبت نشده است.',
      tone: openPurchases.length > 0 ? 'warning' : 'neutral',
      periodLabelFa: 'فعال',
      periodLabelEn: 'Active',
      formulaFa: 'فاکتورها و سفارش‌های خرید در وضعیت پیش‌نویس یا سفارش باز',
      formulaEn: 'Draft or open purchase orders',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['اسناد خرید'],
      dataSourcesEn: ['Purchase documents'],
      permission: 'view_purchases',
      lastUpdatedIso,
      relatedRecords: openPurchases.slice(0, 5).map((i) => ({
        id: i.id,
        title: `${i.number} · ${i.partyName}`,
        meta: jalaliDateLabel(i.issueDateIso),
        amountRial: i.grandTotalRial,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'purchases', labelFa: 'خرید و تأمین', labelEn: 'Purchases' },
      trace: {
        label: 'سفارش‌های خرید باز',
        formula: 'تعداد اسناد خرید منتظر تکمیل یا دریافت',
        documentIds: openPurchases.slice(0, 5).map((i) => i.number),
        details: [`مبلغ کل باز: ${formatToman(openPurchases.reduce((s, i) => s + i.grandTotalRial, 0))}`],
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_match_issues',
      domain: 'purchases',
      labelFa: 'مغایرت‌های تطبیق فاکتور',
      labelEn: '3-Way Match Discrepancies',
      value: hasInvoices ? matchIssues.length : null,
      valueType: 'count',
      unitFa: 'مورد',
      unitEn: 'issues',
      formattedFa: countText(hasInvoices ? matchIssues.length : null, 'fa'),
      formattedEn: countText(hasInvoices ? matchIssues.length : null, 'en'),
      noDataReasonFa: 'فاکتور خریدی برای بررسی تطبیق ثبت نشده است.',
      tone: matchIssues.length > 0 ? 'danger' : 'positive',
      periodLabelFa: 'پایش مداوم',
      periodLabelEn: 'Continuous check',
      formulaFa: 'اختلاف قیمت بیش از ۱۰٪ با نرخ پایه یا احتمال فاکتور تکراری',
      formulaEn: 'Price variance > 10% vs base cost or duplicate invoice signature',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['فاکتورهای خرید', 'نرخ پایه کاتالوگ'],
      dataSourcesEn: ['Purchase invoices', 'Catalog cost'],
      permission: 'view_purchases',
      lastUpdatedIso,
      relatedRecords: matchIssues.slice(0, 5).map((m, idx) => ({
        id: `${m.invoiceId}_${idx}`,
        title: `${m.invoiceNumber} · ${m.partyName}`,
        meta: m.description,
        amountRial: Math.abs(m.varianceRial),
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'purchases', labelFa: 'بررسی تطبیق خرید', labelEn: 'Review Purchases' },
      trace: {
        label: 'مغایرت تطبیق سه‌جانبه',
        formula: 'مقایسه قیمت واحد فاکتور خرید با هزینه پایه انبار و شناسایی تکراری',
        documentIds: matchIssues.slice(0, 5).map((m) => m.invoiceNumber),
        details: matchIssues.slice(0, 4).map((m) => m.description),
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_low_stock_buy',
      domain: 'inventory',
      labelFa: 'اقلام نیازمند تأمین',
      labelEn: 'Items to Reorder',
      value: hasProducts ? lowStockProducts.length : null,
      valueType: 'count',
      unitFa: 'قلم',
      unitEn: 'SKUs',
      formattedFa: countText(hasProducts ? lowStockProducts.length : null, 'fa'),
      formattedEn: countText(hasProducts ? lowStockProducts.length : null, 'en'),
      noDataReasonFa: 'هنوز کالایی ثبت نشده است.',
      tone: lowStockProducts.length > 0 ? 'warning' : 'positive',
      periodLabelFa: 'لحظه‌ای',
      periodLabelEn: 'Live',
      formulaFa: 'کالاهای با موجودی ≤ نقطه سفارش',
      formulaEn: 'Products with stock <= reorder point',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['کاتالوگ کالا'],
      dataSourcesEn: ['Products'],
      permission: 'view_inventory',
      lastUpdatedIso,
      relatedRecords: lowStockProducts.slice(0, 5).map((p) => ({
        id: p.id,
        title: p.name,
        meta: `موجودی: ${toPersianDigits(p.stockQty)} / نقطه سفارش: ${toPersianDigits(p.reorderPoint ?? p.minStockThreshold)}`,
      })),
      fullPageTarget: { pillar: 'workflow', subTarget: 'inventory', labelFa: 'باز کردن انبار', labelEn: 'Inventory' },
      trace: {
        label: 'اقلام نیازمند تأمین',
        formula: 'تعداد اقلام زیر نقطه سفارش',
        documentIds: lowStockProducts.slice(0, 5).map((p) => p.sku),
        details: lowStockProducts.slice(0, 4).map((p) => `${p.name}: ${toPersianDigits(p.stockQty)}`),
        timestampIso: lastUpdatedIso,
      },
    });
  } else {
    // Owner / Admin / Accountant (Finance + Operations balance)
    pushKpi({
      id: 'kpi_liquidity',
      domain: 'finance',
      labelFa: 'نقدینگی آزاد',
      labelEn: 'Available Liquidity',
      value: hasLedgerData ? liquidity.totalLiquidRial : null,
      valueType: 'money_rial',
      unitFa: 'تومان',
      unitEn: 'Toman',
      formattedFa: moneyText(hasLedgerData ? liquidity.totalLiquidRial : null, 'fa'),
      formattedEn: moneyText(hasLedgerData ? liquidity.totalLiquidRial : null, 'en'),
      noDataReasonFa: 'هنوز سند دفتر کل برای محاسبه نقدینگی ثبت نشده است.',
      noDataReasonEn: 'No ledger entries posted yet.',
      tone: liquidity.totalLiquidRial >= 0 ? 'neutral' : 'danger',
      periodLabelFa: `لحظه‌ای · ${jalaliDateLabel(asOfIso)}`,
      periodLabelEn: `Live · ${asOfIso}`,
      formulaFa: 'مانده صندوق (۱۰۱۰) + مانده بانک‌ها (۱۰۲۰) از اسناد قطعی دفتر کل',
      formulaEn: 'Cash (1010) + Bank (1020) balances from posted journal entries',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['دفتر کل (۱۰۱۰ و ۱۰۲۰)'],
      dataSourcesEn: ['General Ledger (1010, 1020)'],
      sourceDependenciesFa: 'ترکیب مانده بدهکار/بستانکار حساب‌های نقدی و بانکی',
      permission: 'view_finance',
      lastUpdatedIso,
      relatedRecords: workspace.journalEntries.slice(0, 5).map((j) => ({
        id: j.id,
        title: j.description,
        meta: jalaliDateLabel(j.dateIso),
      })),
      fullPageTarget: { pillar: 'finance_people', subTarget: 'accountant', labelFa: 'باز کردن دفتر کل', labelEn: 'Open Ledger' },
      trace: {
        label: 'نقدینگی آزاد (صندوق + بانک)',
        formula: 'مانده صندوق (۱۰۱۰) + مانده بانک‌ها (۱۰۲۰) از اسناد ثبت‌شده دفتر کل',
        documentIds: workspace.journalEntries.slice(0, 5).map((j) => j.id),
        details: [
          `صندوق: ${formatToman(liquidity.cashBalanceRial)}`,
          `بانک: ${formatToman(liquidity.bankBalanceRial)}`,
        ],
        timestampIso: lastUpdatedIso,
      },
    });

    pushKpi({
      id: 'kpi_receivables',
      domain: 'finance',
      labelFa: 'مطالبات باز از مشتریان',
      labelEn: 'Open Receivables',
      value: totalReceivablesRial,
      valueType: 'money_rial',
      unitFa: 'تومان',
      unitEn: 'Toman',
      formattedFa: moneyText(totalReceivablesRial, 'fa'),
      formattedEn: moneyText(totalReceivablesRial, 'en'),
      noDataReasonFa: 'هنوز فروش نسیه یا چک دریافتی ثبت نشده است.',
      tone: overdueParties.length > 0 ? 'warning' : 'neutral',
      periodLabelFa: 'مانده باز فعلی',
      periodLabelEn: 'Current open balance',
      formulaFa: 'جمع مانده بدهکاری مشتریان پس از کسر تسویه‌ها و چک‌های وصول‌شده',
      formulaEn: 'Sum of positive customer balances net of settlements and cleared checks',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['فاکتورهای فروش', 'چک‌های دریافتی', 'دفتر کل'],
      dataSourcesEn: ['Sales invoices', 'Receivable checks', 'Ledger'],
      sourceDependenciesFa: 'مانده مشتریان بر اساس هم‌بستگی فاکتور + تسویه + چک',
      permission: 'view_finance',
      lastUpdatedIso,
      relatedRecords: partyBalances
        .filter((p) => p.netReceivableRial > 0)
        .sort((a, b) => b.netReceivableRial - a.netReceivableRial)
        .slice(0, 5)
        .map((p) => ({
          id: p.partyId,
          title: p.partyName,
          meta: p.maxOverdueDays > 0 ? `تأخیر ${toPersianDigits(p.maxOverdueDays)} روز` : 'جاری',
          amountRial: p.netReceivableRial,
        })),
      fullPageTarget: { pillar: 'finance_people', subTarget: 'receivables', labelFa: 'مدیریت مطالبات', labelEn: 'Open Receivables' },
      trace: {
        label: 'جمع مطالبات باز از مشتریان',
        formula: 'جمع مانده بدهکاری طرف‌حساب‌های مشتری پس از کسر تسویه‌ها و چک‌های وصول‌شده',
        documentIds: scopedInvoices.filter((i) => i.status === 'confirmed').slice(0, 5).map((i) => i.number),
        details: [
          `تعداد مشتریان بدهکار: ${toPersianDigits(partyBalances.filter((p) => p.netReceivableRial > 0).length)}`,
          `سررسید ۷ روز آینده: ${formatToman(liquidity.receivablesDue7DaysRial)}`,
        ],
        timestampIso: lastUpdatedIso,
      },
    });

    if (activeRoleId === 'accountant') {
      pushKpi({
        id: 'kpi_payables',
        domain: 'finance',
        labelFa: 'پرداختنی‌های باز',
        labelEn: 'Open Payables',
        value: totalPayablesRial,
        valueType: 'money_rial',
        unitFa: 'تومان',
        unitEn: 'Toman',
        formattedFa: moneyText(totalPayablesRial, 'fa'),
        formattedEn: moneyText(totalPayablesRial, 'en'),
        noDataReasonFa: 'هنوز تعهد پرداختی ثبت نشده است.',
        tone: liquidity.payablesDue7DaysRial > liquidity.totalLiquidRial ? 'warning' : 'neutral',
        periodLabelFa: 'مانده باز فعلی',
        periodLabelEn: 'Current open payables',
        formulaFa: 'جمع مانده بستانکاری تأمین‌کنندگان پس از کسر پرداخت‌ها',
        formulaEn: 'Sum of supplier payable balances',
        filtersFa,
        filtersEn,
        dataSourcesFa: ['فاکتورهای خرید', 'چک‌های پرداختی', 'دفتر کل'],
        dataSourcesEn: ['Purchase invoices', 'Payable checks', 'Ledger'],
        permission: 'view_finance',
        lastUpdatedIso,
        relatedRecords: partyBalances
          .filter((p) => p.netReceivableRial < 0)
          .slice(0, 5)
          .map((p) => ({
            id: p.partyId,
            title: p.partyName,
            meta: 'تأمین‌کننده',
            amountRial: Math.abs(p.netReceivableRial),
          })),
        fullPageTarget: { pillar: 'finance_people', subTarget: 'checks', labelFa: 'مدیریت پرداخت‌ها و چک‌ها', labelEn: 'Checks & Payables' },
        trace: {
          label: 'پرداختنی‌های باز',
          formula: 'جمع بدهی باز به تأمین‌کنندگان + چک‌های پرداختنی در جریان',
          documentIds: scopedInvoices.filter((i) => i.type === 'purchase' && i.status === 'confirmed').slice(0, 5).map((i) => i.number),
          details: [`سررسید ۷ روز آینده: ${formatToman(liquidity.payablesDue7DaysRial)}`],
          timestampIso: lastUpdatedIso,
        },
      });
    }

    pushKpi({
      id: 'kpi_pending_decisions',
      domain: 'operations',
      labelFa: 'اسناد منتظر تصمیم',
      labelEn: 'Pending Decisions',
      value: draftInvoices.length + pendingReviews.length + openHandoffs.length,
      valueType: 'count',
      unitFa: 'مورد',
      unitEn: 'items',
      formattedFa: countText(draftInvoices.length + pendingReviews.length + openHandoffs.length, 'fa'),
      formattedEn: countText(draftInvoices.length + pendingReviews.length + openHandoffs.length, 'en'),
      tone: draftInvoices.length + pendingReviews.length > 0 ? 'warning' : 'positive',
      periodLabelFa: 'در صف اقدام',
      periodLabelEn: 'In queue',
      formulaFa: 'پیش‌نویس‌های فاکتور + صف بازبینی OCR + ارجاعات باز غرفه‌ها',
      formulaEn: 'Draft invoices + pending OCR reviews + open pod handoffs',
      filtersFa,
      filtersEn,
      dataSourcesFa: ['فاکتورهای پیش‌نویس', 'صف OCR', 'اتاق‌های همکاری'],
      dataSourcesEn: ['Draft invoices', 'OCR queue', 'Work pods'],
      permission: 'view_work_center',
      lastUpdatedIso,
      relatedRecords: [
        ...draftInvoices.slice(0, 3).map((d) => ({
          id: d.id,
          title: `${d.number} · ${d.partyName}`,
          meta: 'پیش‌نویس فاکتور',
          amountRial: d.grandTotalRial,
        })),
        ...pendingReviews.slice(0, 2).map((r) => ({
          id: r.id,
          title: r.title,
          meta: 'صف OCR',
        })),
      ],
      fullPageTarget: { pillar: 'workflow', subTarget: 'approvals', labelFa: 'صندوق تأییدها', labelEn: 'Approval Inbox' },
      trace: {
        label: 'اسناد در مسیر draft / review',
        formula: 'پیش‌نویس‌های فاکتور + صف بررسی عکس فاکتور (OCR) + ارجاعات باز',
        documentIds: [
          ...draftInvoices.slice(0, 3).map((d) => d.number),
          ...pendingReviews.slice(0, 3).map((r) => r.id),
        ],
        details: [
          `پیش‌نویس فاکتور: ${toPersianDigits(draftInvoices.length)}`,
          `صف بررسی OCR: ${toPersianDigits(pendingReviews.length)}`,
          `تحویل باز غرفه‌ها: ${toPersianDigits(openHandoffs.length)}`,
        ],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  // --- PRIORITY ITEMS (Deterministic & Explainable Ranking) ---
  const priorities: HomePriorityItem[] = [];

  if (bouncedChecks.length > 0 && activeRoleId !== 'warehouse' && permissions.has('view_finance')) {
    const chk = bouncedChecks[0];
    priorities.push({
      id: 'prio_bounced',
      kind: 'check',
      titleFa: `${toPersianDigits(bouncedChecks.length)} چک برگشتی نیازمند پیگیری فوری`,
      titleEn: `${bouncedChecks.length} bounced check(s) require immediate follow-up`,
      reasonFa: `چک صیادی «${chk.partyName}» به مبلغ ${formatToman(chk.amountRial)} برگشت خورده است.`,
      reasonEn: `Sayad check for ${chk.partyName} bounced.`,
      severity: 'critical',
      dueDateIso: chk.dueDateIso,
      ownerLabelFa: 'مالی / مدیر',
      ownerLabelEn: 'Finance / Owner',
      sourceLabelFa: `چک ${chk.serialNumber}`,
      sourceLabelEn: `Check ${chk.serialNumber}`,
      statusLabelFa: 'برگشتی',
      statusLabelEn: 'Bounced',
      ctaLabelFa: 'بررسی چک‌ها',
      ctaLabelEn: 'Review Checks',
      rankScore: 100,
      rankReasonFa: 'اثر مستقیم بر نقدینگی و ریسک اعتباری',
      amountRial: bouncedChecks.reduce((s, c) => s + c.amountRial, 0),
      target: { pillar: 'finance_people', subTarget: 'checks' },
      trace: {
        label: 'چک‌های برگشتی',
        formula: 'چک‌هایی با وضعیت bounced',
        documentIds: bouncedChecks.slice(0, 5).map((c) => c.serialNumber),
        details: [`جمع مبلغ: ${formatToman(bouncedChecks.reduce((s, c) => s + c.amountRial, 0))}`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (pendingReviews.length > 0) {
    priorities.push({
      id: 'prio_ocr',
      kind: 'ocr',
      titleFa: `${toPersianDigits(pendingReviews.length)} سند اسکن‌شده آماده بررسی`,
      titleEn: `${pendingReviews.length} scanned document(s) ready for review`,
      reasonFa: 'صف OCR · هیچ سندی بدون تأیید انسانی در دفتر کل ثبت نمی‌شود.',
      reasonEn: 'OCR queue · No document is posted without human verification.',
      severity: 'high',
      ownerLabelFa: 'مسئول بازبینی اسناد',
      ownerLabelEn: 'Document Reviewer',
      sourceLabelFa: 'صف OCR',
      sourceLabelEn: 'OCR Queue',
      statusLabelFa: 'منتظر تأیید انسانی',
      statusLabelEn: 'Awaiting review',
      ctaLabelFa: 'بررسی و تأیید',
      ctaLabelEn: 'Review Queue',
      rankScore: 86,
      rankReasonFa: 'گلوگاه ثبت اسناد دریافتی',
      target: { pillar: 'workflow', subTarget: 'ocr' },
      trace: {
        label: 'صف اسکن و بازبینی',
        formula: 'اسناد استخراج‌شده در وضعیت pending',
        documentIds: pendingReviews.slice(0, 5).map((r) => r.id),
        details: pendingReviews.slice(0, 3).map((r) => `${r.title} (${r.partyName})`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (dueChecks.length > 0 && activeRoleId !== 'warehouse' && permissions.has('view_finance')) {
    const dueSum = dueChecks.reduce((s, c) => s + c.amountRial, 0);
    priorities.push({
      id: 'prio_due_checks',
      kind: 'check',
      titleFa: `${toPersianDigits(dueChecks.length)} چک نزدیک به سررسید`,
      titleEn: `${dueChecks.length} check(s) due soon`,
      reasonFa: `جمع ${formatToman(dueSum)} · کنترل موجودی حساب یا پیگیری وصول`,
      reasonEn: `${moneyText(dueSum, 'en')} total`,
      severity: 'high',
      dueDateIso: dueChecks[0]?.dueDateIso,
      ownerLabelFa: 'حسابدار / مدیر',
      ownerLabelEn: 'Accountant / Owner',
      sourceLabelFa: 'دفتر چک‌ها',
      sourceLabelEn: 'Checks Register',
      statusLabelFa: 'سررسید نزدیک',
      statusLabelEn: 'Due soon',
      ctaLabelFa: 'مدیریت چک‌ها',
      ctaLabelEn: 'Manage Checks',
      rankScore: 84,
      rankReasonFa: 'سررسید نزدیک یا گذشته',
      amountRial: dueSum,
      target: { pillar: 'finance_people', subTarget: 'checks' },
      trace: {
        label: 'چک‌های سررسید نزدیک',
        formula: 'چک‌های در جریان یا واگذارشده با سررسید ≤ ۱ روز یا عقب‌افتاده',
        documentIds: dueChecks.slice(0, 5).map((c) => c.serialNumber),
        details: [`جمع مبلغ: ${formatToman(dueSum)}`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (matchIssues.length > 0 && (activeRoleId === 'admin' || activeRoleId === 'accountant' || activeRoleId === 'buyer')) {
    const iss = matchIssues[0];
    priorities.push({
      id: 'prio_match',
      kind: 'match',
      titleFa: `${toPersianDigits(matchIssues.length)} مغایرت تطبیق سه‌جانبه`,
      titleEn: `${matchIssues.length} 3-way match discrepancy(ies)`,
      reasonFa: iss.description,
      reasonEn: `Variance detected in ${iss.invoiceNumber}`,
      severity: iss.issueType === 'duplicate_suspected' ? 'critical' : 'high',
      ownerLabelFa: 'تأمین / حسابداری',
      ownerLabelEn: 'Procurement / Finance',
      sourceLabelFa: iss.invoiceNumber,
      sourceLabelEn: iss.invoiceNumber,
      statusLabelFa: 'نیازمند بررسی مغایرت',
      statusLabelEn: 'Discrepancy open',
      ctaLabelFa: 'بررسی مغایرت',
      ctaLabelEn: 'Inspect Match',
      rankScore: iss.issueType === 'duplicate_suspected' ? 92 : 78,
      rankReasonFa: 'احتمال خطای مالی یا ثبت تکراری',
      amountRial: Math.abs(iss.varianceRial),
      relatedInvoiceId: iss.invoiceId,
      target: { pillar: 'workflow', subTarget: 'purchases' },
      trace: {
        label: 'مغایرت تطبیق سه‌جانبه',
        formula: 'مقایسه فاکتور خرید با هزینه پایه انبار و کنترل امضای تکراری',
        documentIds: matchIssues.slice(0, 5).map((m) => m.invoiceNumber),
        details: matchIssues.slice(0, 3).map((m) => m.description),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (lowStockProducts.length > 0 && (activeRoleId === 'admin' || activeRoleId === 'buyer' || activeRoleId === 'warehouse')) {
    priorities.push({
      id: 'prio_low_stock',
      kind: 'stock',
      titleFa: `${toPersianDigits(lowStockProducts.length)} کالا زیر حد سفارش`,
      titleEn: `${lowStockProducts.length} product(s) below reorder point`,
      reasonFa: lowStockProducts.slice(0, 2).map((p) => p.name).join(' · '),
      reasonEn: lowStockProducts.slice(0, 2).map((p) => p.name).join(' · '),
      severity: lowStockProducts.some((p) => p.stockQty <= 0) ? 'critical' : 'medium',
      ownerLabelFa: 'انبار / تأمین',
      ownerLabelEn: 'Warehouse / Buyer',
      sourceLabelFa: 'کاتالوگ کالا',
      sourceLabelEn: 'Product Catalog',
      statusLabelFa: 'کمبود موجودی',
      statusLabelEn: 'Low stock',
      ctaLabelFa: 'بررسی انبار',
      ctaLabelEn: 'Check Stock',
      rankScore: lowStockProducts.some((p) => p.stockQty <= 0) ? 90 : 68,
      rankReasonFa: 'ریسک توقف فروش در صورت اتمام موجودی',
      target: { pillar: 'workflow', subTarget: 'inventory' },
      trace: {
        label: 'کالاهای زیر نقطه سفارش',
        formula: 'موجودی فعلی ≤ نقطه سفارش کالا',
        documentIds: lowStockProducts.slice(0, 5).map((p) => p.sku),
        details: lowStockProducts.slice(0, 4).map((p) => `${p.name}: ${toPersianDigits(p.stockQty)}`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (expiringBatches.length > 0 && (activeRoleId === 'medical_plugin' || activeRoleId === 'warehouse')) {
    priorities.push({
      id: 'prio_expiring',
      kind: 'expiry',
      titleFa: `${toPersianDigits(expiringBatches.length)} بچ نزدیک به انقضا`,
      titleEn: `${expiringBatches.length} batch(es) nearing expiry`,
      reasonFa: 'نیازمند بررسی اولویت خروج FEFO',
      reasonEn: 'Requires FEFO dispatch prioritization',
      severity: expiringBatches.some((e) => e.daysUntilExpiry <= 15) ? 'critical' : 'medium',
      dueDateIso: expiringBatches[0]?.batch.expiryDateIso,
      ownerLabelFa: 'اپراتور انبار',
      ownerLabelEn: 'Warehouse Operator',
      sourceLabelFa: expiringBatches[0]?.batch.lotNumber ?? 'بچ‌های انبار',
      sourceLabelEn: expiringBatches[0]?.batch.lotNumber ?? 'Batches',
      statusLabelFa: 'FEFO فعال',
      statusLabelEn: 'FEFO active',
      ctaLabelFa: 'بررسی انقضا',
      ctaLabelEn: 'Check Expiry',
      rankScore: expiringBatches.some((e) => e.daysUntilExpiry <= 15) ? 89 : 72,
      rankReasonFa: 'خطر ضایعات یا خروج کالای منقضی',
      target: { pillar: 'workflow', subTarget: 'inventory' },
      trace: {
        label: 'بچ‌های نزدیک انقضا',
        formula: 'تاریخ انقضای بچ در افق ۶۰ روز آینده',
        documentIds: expiringBatches.slice(0, 5).map((e) => e.batch.lotNumber),
        details: expiringBatches.slice(0, 3).map((e) => `${e.productName} (${e.batch.lotNumber}): ${toPersianDigits(e.daysUntilExpiry)} روز`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (openHandoffs.length > 0) {
    priorities.push({
      id: 'prio_handoffs',
      kind: 'handoff',
      titleFa: `${toPersianDigits(openHandoffs.length)} تحویل باز در غرفه‌های همکاری`,
      titleEn: `${openHandoffs.length} open handoff(s) in Work Pods`,
      reasonFa: 'هماهنگی بین خرید، انبار و مالی',
      reasonEn: 'Cross-team workflow awaiting next step',
      severity: 'medium',
      ownerLabelFa: 'تیم عملیات',
      ownerLabelEn: 'Operations Team',
      sourceLabelFa: 'اتاق‌های همکاری',
      sourceLabelEn: 'Work Pods',
      statusLabelFa: 'در جریان',
      statusLabelEn: 'In progress',
      ctaLabelFa: 'باز کردن جریان کار',
      ctaLabelEn: 'Open Pods',
      rankScore: 60,
      rankReasonFa: 'وابستگی بین واحدها',
      target: { pillar: 'workflow', subTarget: 'pods' },
      trace: {
        label: 'تحویل‌های باز غرفه‌ها',
        formula: 'آیتم‌هایی با وضعیت غیر از posted و reversed',
        documentIds: openHandoffs.slice(0, 5).map((h) => h.item.id),
        details: openHandoffs.slice(0, 3).map((h) => `${h.pod.nameFa}: ${h.item.titleFa}`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  const openBrokenPromises = workspace.paymentPromises.filter(
    (p) => p.status === 'broken' || (p.status === 'open' && diffDaysIso(p.promisedDateIso, asOfIso) > 0)
  );
  if (openBrokenPromises.length > 0 && activeRoleId !== 'warehouse' && permissions.has('view_finance')) {
    priorities.push({
      id: 'prio_promises',
      kind: 'promise',
      titleFa: `${toPersianDigits(openBrokenPromises.length)} وعده پرداخت عقب‌افتاده`,
      titleEn: `${openBrokenPromises.length} overdue payment promise(s)`,
      reasonFa: `اولین مورد: ${openBrokenPromises[0].partyName} (${formatToman(openBrokenPromises[0].amountRial)})`,
      reasonEn: `${openBrokenPromises[0].partyName}`,
      severity: 'medium',
      dueDateIso: openBrokenPromises[0].promisedDateIso,
      ownerLabelFa: 'فروش / وصول',
      ownerLabelEn: 'Sales / AR',
      sourceLabelFa: 'دفتر وعده پرداخت',
      sourceLabelEn: 'Payment Promises',
      statusLabelFa: 'موعد گذشته',
      statusLabelEn: 'Past due',
      ctaLabelFa: 'پیگیری مطالبات',
      ctaLabelEn: 'Follow Up',
      rankScore: 65,
      rankReasonFa: 'تأخیر در وعده وصول',
      amountRial: openBrokenPromises.reduce((s, p) => s + p.amountRial, 0),
      target: { pillar: 'finance_people', subTarget: 'receivables' },
      trace: {
        label: 'وعده‌های پرداخت عقب‌افتاده',
        formula: 'وعده‌های باز با تاریخ گذشته یا وضعیت broken',
        documentIds: openBrokenPromises.slice(0, 5).map((p) => p.id),
        details: openBrokenPromises.slice(0, 3).map((p) => `${p.partyName}: ${formatToman(p.amountRial)}`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  priorities.sort((a, b) => b.rankScore - a.rankScore);

  // --- CRITICAL ALERTS (Strictly separated from tasks & deduplicated) ---
  const alertMap = new Map<string, CriticalAlertItem>();
  const addAlert = (alert: CriticalAlertItem) => {
    if (!alertMap.has(alert.signature)) {
      alertMap.set(alert.signature, alert);
    }
  };

  for (const chk of bouncedChecks.slice(0, 3)) {
    if (activeRoleId === 'warehouse') continue;
    addAlert({
      id: `al_chk_${chk.id}`,
      signature: `bounced:${chk.id}`,
      severity: 'critical',
      category: 'bounced_check',
      titleFa: `چک برگشتی «${chk.partyName}»`,
      titleEn: `Bounced check: ${chk.partyName}`,
      reasonFa: `سریال ${chk.serialNumber} به مبلغ ${formatToman(chk.amountRial)} در وضعیت برگشتی است.`,
      reasonEn: `Serial ${chk.serialNumber} is bounced.`,
      sourceLabelFa: `چک ${chk.serialNumber}`,
      impactFa: 'ریسک نقدینگی و توقف اعتبار مشتری',
      target: { pillar: 'finance_people', subTarget: 'checks' },
      trace: {
        label: `هشدار چک برگشتی ${chk.serialNumber}`,
        formula: 'بررسی وضعیت واقعی چک‌های ثبت‌شده',
        documentIds: [chk.serialNumber],
        details: [`مبلغ: ${formatToman(chk.amountRial)}`, `سررسید: ${jalaliDateLabel(chk.dueDateIso)}`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  const zeroStockProducts = lowStockProducts.filter((p) => p.stockQty <= 0);
  for (const p of zeroStockProducts.slice(0, 3)) {
    addAlert({
      id: `al_stk_${p.id}`,
      signature: `stockout:${p.id}`,
      severity: 'critical',
      category: 'stockout',
      titleFa: `اتمام موجودی «${p.name}»`,
      titleEn: `Out of stock: ${p.name}`,
      reasonFa: 'موجودی این کالا به صفر رسیده و احتمال توقف فروش وجود دارد.',
      reasonEn: 'Stock is at zero; risk of halted sales.',
      sourceLabelFa: p.sku,
      impactFa: 'توقف احتمالی فروش تا تأمین مجدد',
      target: { pillar: 'workflow', subTarget: 'inventory' },
      trace: {
        label: `هشدار اتمام موجودی ${p.sku}`,
        formula: 'موجودی فعلی کالا ≤ ۰',
        documentIds: [p.sku],
        details: [`نقطه سفارش: ${toPersianDigits(p.reorderPoint ?? p.minStockThreshold)}`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  const radarAlerts = computeAnomalyAndCollusionRadar(
    scopedInvoices,
    workspace.products,
    workspace.auditLogs,
    workspace.userPolicies ?? []
  );
  for (const ra of radarAlerts) {
    if (activeRoleId === 'warehouse' && ra.category !== 'duplicate') continue;
    if (activeRoleId === 'sales' && ra.category === 'limit_breach') continue;
    if (ra.severity !== 'high' && ra.category !== 'price_variance') continue;
    addAlert({
      id: `al_radar_${ra.id}`,
      signature: `radar:${ra.category}:${ra.titleFa}`,
      severity: ra.severity === 'high' ? 'critical' : 'high',
      category:
        ra.category === 'duplicate'
          ? 'duplicate'
          : ra.category === 'limit_breach'
            ? 'policy_breach'
            : ra.category === 'after_hours'
              ? 'ai_guard'
              : 'match_discrepancy',
      titleFa: ra.titleFa,
      titleEn: ra.titleFa,
      reasonFa: ra.detailFa,
      reasonEn: ra.detailFa,
      sourceLabelFa: ra.category === 'after_hours' ? 'گزارش ممیزی AI' : 'رادار کنترل داخلی',
      impactFa: ra.amountRial ? `مبلغ در معرض اثر: ${formatToman(ra.amountRial)}` : 'نیازمند بازبینی کنترلی',
      target:
        ra.category === 'after_hours'
          ? { pillar: 'command', subTarget: 'policies' }
          : { pillar: 'workflow', subTarget: 'purchases' },
      trace: {
        label: ra.titleFa,
        formula: 'تحلیل قطعی تطبیق سه‌جانبه، سقف تأیید و لاگ ممیزی',
        documentIds: [ra.id],
        details: [ra.detailFa],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  const alerts = Array.from(alertMap.values()).slice(0, 6);

  // --- BERIS INTELLIGENCE INSIGHTS (Fact vs Suggestion clearly separated) ---
  const insights: IntelligenceInsightItem[] = [];

  if (overdueParties.length > 0 && activeRoleId !== 'warehouse' && permissions.has('view_finance')) {
    const overdueSum = overdueParties.reduce((s, p) => s + p.netReceivableRial, 0);
    const worst = [...overdueParties].sort((a, b) => b.maxOverdueDays - a.maxOverdueDays)[0];
    insights.push({
      id: 'ins_overdue_aging',
      isReliable: true,
      confidenceNoteFa: 'مبتنی بر داده قطعی فاکتورها و چک‌ها',
      confidenceNoteEn: 'Based on deterministic invoice and check data',
      observationFa: `${toPersianDigits(overdueParties.length)} مشتری مجموعاً ${formatToman(overdueSum)} بدهی سررسیدگذشته دارند.`,
      observationEn: `${overdueParties.length} customers have overdue balances.`,
      dataSourceFa: 'فاکتورهای فروش قطعی، تسویه‌ها و سررسید چک‌ها',
      whyItMattersFa: `طولانی‌ترین تأخیر مربوط به «${worst.partyName}» (${toPersianDigits(worst.maxOverdueDays)} روز) است که چرخه نقدینگی را کند می‌کند.`,
      possibleImpactFa: 'ادامه تأخیر ممکن است پوشش پرداخت‌های ۷ روز آینده را با فشار مواجه کند.',
      suggestedActionFa: 'ارسال یادآوری محترمانه و ثبت وعده پرداخت جدید در صفحه مطالبات.',
      target: { pillar: 'finance_people', subTarget: 'receivables', labelFa: 'رفتن به مطالبات' },
      asOfIso: lastUpdatedIso,
      trace: {
        label: 'تحلیل مطالبات سررسیدگذشته',
        formula: 'جمع مانده بدهکاری طرف‌حساب‌های دارای maxOverdueDays > 0',
        documentIds: overdueParties.slice(0, 5).map((p) => p.partyId),
        details: [`بدترین تأخیر: ${worst.partyName} (${toPersianDigits(worst.maxOverdueDays)} روز)`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (lowStockProducts.length > 0 && (activeRoleId === 'admin' || activeRoleId === 'buyer' || activeRoleId === 'warehouse')) {
    const sample = lowStockProducts[0];
    insights.push({
      id: 'ins_reorder_risk',
      isReliable: true,
      confidenceNoteFa: 'مبتنی بر موجودی فعلی و نقطه سفارش ثبت‌شده',
      confidenceNoteEn: 'Based on current stock and configured reorder point',
      observationFa: `${toPersianDigits(lowStockProducts.length)} قلم کالا از نقطه سفارش عبور کرده‌اند (مانند «${sample.name}»).`,
      observationEn: `${lowStockProducts.length} items crossed reorder thresholds.`,
      dataSourceFa: 'کاتالوگ کالا و آستانه حداقل موجودی',
      whyItMattersFa: 'کاهش موجودی کالاهای پرتقاضا ریسک ازدست‌رفتن سفارش مشتری را بالا می‌برد.',
      possibleImpactFa: 'در صورت تأخیر تأمین‌کننده، تحویل سفارش‌های بعدی با وقفه روبه‌رو می‌شود.',
      suggestedActionFa: 'ایجاد پیش‌نویس سفارش خرید یا ارجاع به اتاق همکاری تأمین ↔ انبار.',
      target: { pillar: 'workflow', subTarget: 'inventory', labelFa: 'بررسی کالا و انبار' },
      asOfIso: lastUpdatedIso,
      trace: {
        label: 'پایش نقطه سفارش کالاها',
        formula: 'موجودی فعلی ≤ reorderPoint',
        documentIds: lowStockProducts.slice(0, 5).map((p) => p.sku),
        details: lowStockProducts.slice(0, 3).map((p) => `${p.name}: ${toPersianDigits(p.stockQty)}`),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  const priceVarianceIssues = matchIssues.filter((i) => i.issueType === 'price_variance');
  if (priceVarianceIssues.length > 0 && (activeRoleId === 'admin' || activeRoleId === 'accountant' || activeRoleId === 'buyer')) {
    insights.push({
      id: 'ins_purchase_inflation',
      isReliable: true,
      confidenceNoteFa: 'مقایسه مستقیم با نرخ پایه انبار (انحراف > ۱۰٪)',
      confidenceNoteEn: 'Direct comparison against catalog base cost (>10% variance)',
      observationFa: `در ${toPersianDigits(priceVarianceIssues.length)} فاکتور خرید، نرخ خرید بیش از ۱۰٪ با نرخ پایه اختلاف دارد.`,
      observationEn: `${priceVarianceIssues.length} purchase lines deviate >10% from base cost.`,
      dataSourceFa: 'فاکتورهای خرید قطعی و نرخ پایه کالاها',
      whyItMattersFa: 'افزایش نرخ خرید بدون بازنگری قیمت فروش، حاشیه سود را کاهش می‌دهد.',
      possibleImpactFa: 'احتمال افت سود ناخالص در فروش‌های دوره بعدی.',
      suggestedActionFa: 'بررسی تطبیق فاکتور تأمین‌کننده و به‌روزرسانی فهرست قیمت در صورت تأیید.',
      target: { pillar: 'workflow', subTarget: 'purchases', labelFa: 'بررسی فاکتورهای خرید' },
      asOfIso: lastUpdatedIso,
      trace: {
        label: 'تحلیل نوسان نرخ خرید',
        formula: '|unitPriceRial - costPriceRial| > 0.1 * costPriceRial',
        documentIds: priceVarianceIssues.slice(0, 5).map((i) => i.invoiceNumber),
        details: priceVarianceIssues.slice(0, 3).map((i) => i.description),
        timestampIso: lastUpdatedIso,
      },
    });
  }

  if (insights.length === 0) {
    const enoughData = scopedInvoices.filter((i) => i.status === 'confirmed').length >= 3;
    insights.push({
      id: 'ins_honest_empty',
      isReliable: false,
      confidenceNoteFa: enoughData
        ? 'در حال حاضر انحراف یا ریسک معناداری شناسایی نشد.'
        : 'داده تاریخی کافی برای تحلیل روند قابل اتکا وجود ندارد.',
      confidenceNoteEn: enoughData
        ? 'No meaningful anomaly detected.'
        : 'Insufficient historical data for reliable trend analysis.',
      observationFa: enoughData
        ? 'شاخص‌های اصلی در محدوده عادی قرار دارند.'
        : 'تعداد اسناد قطعی ثبت‌شده هنوز برای تحلیل روند کافی نیست.',
      observationEn: enoughData
        ? 'Core indicators are within normal bounds.'
        : 'Not enough confirmed records for trend insight.',
      dataSourceFa: 'اسناد قطعی، چک‌ها و موجودی انبار',
      whyItMattersFa: 'بریس بدون داده واقعی پیش‌بینی یا امتیاز ساختگی تولید نمی‌کند.',
      possibleImpactFa: 'پس از ثبت اسناد بیشتر، تحلیل‌های عملیاتی خودکار فعال می‌شوند.',
      suggestedActionFa: 'ثبت اسناد واقعی یا بررسی مرکز تحلیل‌ها برای گزارش‌های پایه‌ای.',
      target: { pillar: 'command', subTarget: 'overview', labelFa: 'رفتن به تحلیل‌ها' },
      asOfIso: lastUpdatedIso,
      trace: {
        label: 'وضعیت کفایت داده تحلیل',
        formula: 'کنترل حداقل داده واقعی پیش از صدور پیشنهاد',
        documentIds: [],
        details: [`تعداد فاکتورهای قطعی: ${toPersianDigits(scopedInvoices.filter((i) => i.status === 'confirmed').length)}`],
        timestampIso: lastUpdatedIso,
      },
    });
  }

  // --- BUSINESS ACTIVITY (Read directly from real auditLogs — no duplicate timeline store) ---
  const activities: BusinessActivityItem[] = workspace.auditLogs
    .filter((log) => isSensitiveAuditLog(log, activeRoleId))
    .slice(0, 10)
    .map((log) => ({
      id: log.id,
      eventType: log.action,
      titleFa: log.action,
      summary: log.summary,
      actorName: log.userName,
      actorType: log.actorType ?? 'human',
      targetType: log.targetType,
      targetId: log.targetId,
      timestampIso: log.timestampIso,
      sourceLabelFa: 'گزارش ممیزی (Audit Log)',
    }));

  return {
    asOfIso,
    lastUpdatedIso,
    activeRoleId,
    activeWarehouseId,
    warehouseLabelFa,
    warehouseLabelEn,
    kpis: kpis.slice(0, 4),
    priorities,
    alerts,
    insights,
    activities,
    sectionErrors,
  };
}

/**
 * Deterministic aggregator for the Role-Aware Personal Workspace.
 * Reuses real UserPolicy, WorkPod handoffs, invoices, reviewQueue, automations, and paymentPromises.
 * Never fabricates missions or grants UI-only approval authority.
 */
export function buildPersonalWorkspaceBundle(params: {
  workspace: WorkspaceSnapshot;
  currentUserId: string;
  currentUserName: string;
  activeRoleId: RoleId;
  asOfIso?: string;
}): PersonalWorkspaceBundle {
  const { workspace, currentUserId, activeRoleId } = params;
  const asOfIso = params.asOfIso ?? todayIsoDate();
  const policy: UserPolicy | undefined =
    workspace.activeUserPolicy ??
    workspace.userPolicies?.find((p) => p.userId === currentUserId) ??
    workspace.userPolicies?.find((p) => p.role === activeRoleId);
  const roleCfg = ROLE_WORKSPACES[activeRoleId];
  const inShift = policy ? isWithinShiftWindow(policy.shift) : true;
  const shiftLabelFa = policy
    ? `${policy.shift.startTime} – ${policy.shift.endTime} · ${inShift ? 'در شیفت' : 'خارج از شیفت'}`
    : 'شیفت آزاد';
  const shiftLabelEn = policy
    ? `${policy.shift.startTime} – ${policy.shift.endTime} · ${inShift ? 'In Shift' : 'Off Shift'}`
    : 'Unrestricted';

  const isFullWhRole = activeRoleId === 'admin' || activeRoleId === 'accountant';
  const allowedWarehouseNames = isFullWhRole
    ? workspace.warehouses.map((w) => w.name)
    : !policy || policy.allowedWarehouseIds.length === 0
      ? []
      : workspace.warehouses
          .filter((w) => policy.allowedWarehouseIds.includes(w.id))
          .map((w) => w.name);

  // --- Official Responsibilities bound to Policy & Org data ---
  const responsibilities: WorkspaceResponsibility[] = [
    {
      id: 'resp_role',
      titleFa: roleCfg.titleFa,
      titleEn: activeRoleId,
      basisFa: policy ? 'سیاست کاربری ثبت‌شده (UserPolicy)' : 'نقش نشست احرازشده',
      basisEn: policy ? 'Saved UserPolicy' : 'Authenticated session role',
      scopeFa: policy
        ? `سقف تأیید فردی: ${formatToman(policy.approvalLimitRial)}`
        : activeRoleId === 'admin'
          ? 'اختیار کامل مدیریتی'
          : 'محدود به مجوزهای سمت',
      scopeEn: policy ? `Approval limit: ${moneyText(policy.approvalLimitRial, 'en')}` : activeRoleId,
      policyBound: true,
    },
    {
      id: 'resp_warehouse',
      titleFa: 'محدوده انبارهای مجاز',
      titleEn: 'Authorized Warehouses',
      basisFa: isFullWhRole
        ? 'دسترسی کامل نظارتی/مالی سازمان'
        : policy?.allowedWarehouseIds.length
          ? 'تخصیص صریح در سیاست دسترسی'
          : 'بدون انبار تخصیص‌یافته (سیاست Fail-Closed)',
      basisEn: 'Warehouse access policy',
      scopeFa:
        allowedWarehouseNames.length > 0
          ? allowedWarehouseNames.join('، ')
          : isFullWhRole
            ? 'انباری تعریف نشده'
            : 'هیچ انباری تخصیص نیافته است',
      scopeEn: allowedWarehouseNames.length > 0 ? allowedWarehouseNames.join(', ') : 'None assigned',
      policyBound: true,
    },
  ];

  const assignedCustomers = workspace.parties.filter(
    (p) => p.assignedSalespersonId === currentUserId
  );
  if (assignedCustomers.length > 0 || activeRoleId === 'sales') {
    responsibilities.push({
      id: 'resp_customers',
      titleFa: 'مشتریان تخصیص‌یافته',
      titleEn: 'Assigned Customers',
      basisFa: 'تخصیص فروشنده در پرونده مشتریان',
      basisEn: 'Party assignedSalespersonId',
      scopeFa:
        assignedCustomers.length > 0
          ? `${toPersianDigits(assignedCustomers.length)} مشتری فعال (${assignedCustomers.slice(0, 2).map((c) => c.name).join('، ')})`
          : 'مشتری مستقیمی به نام شما تخصیص داده نشده است',
      scopeEn: `${assignedCustomers.length} assigned customers`,
      policyBound: true,
    });
  }

  // --- Tasks (canonical work_tasks first, then pods, drafts, OCR queue, promises) ---
  const userNameById = new Map(workspace.users.map((u) => [u.id, u.name]));
  const tasks: WorkspaceTaskItem[] = [];
  const incomingHandoffs: PersonalWorkspaceBundle['incomingHandoffs'] = [];

  for (const wt of workspace.workTasks ?? []) {
    const isCompleted = wt.status === 'completed' || wt.status === 'cancelled';
    const isOverdue = !isCompleted && wt.dueDateIso ? diffDaysIso(wt.dueDateIso, asOfIso) > 0 : false;
    const isWaiting = wt.status === 'waiting' || wt.status === 'blocked';
    const severity: PrioritySeverity =
      wt.priority === 'critical'
        ? 'critical'
        : wt.priority === 'high'
          ? 'high'
          : wt.priority === 'low'
            ? 'low'
            : 'medium';
    const bucket: WorkspaceTaskItem['bucket'] = isCompleted
      ? 'completed'
      : isOverdue
        ? 'overdue'
        : wt.priority === 'critical'
          ? 'urgent'
          : isWaiting
            ? 'waiting'
            : !wt.dueDateIso || wt.dueDateIso <= asOfIso
              ? 'today'
              : 'upcoming';

    tasks.push({
      id: wt.id,
      source: 'work_task',
      titleFa: wt.title,
      metaFa: `${wt.assigneeName ?? 'تخصیص‌نیافته'}${wt.dueDateIso ? ` · ${jalaliDateLabel(wt.dueDateIso)}` : ''}`,
      dueDateIso: wt.dueDateIso,
      severity,
      bucket,
      isCompleted,
      podName: wt.podName,
      workTask: wt,
      target: { pillar: 'workflow', subTarget: 'inbox' },
      trace: {
        label: wt.title,
        formula: `وظیفه رسمی مرکز کار · وضعیت: ${wt.status}`,
        documentIds: wt.relatedEntityId ? [wt.id, wt.relatedEntityId] : [wt.id],
        actorName: wt.creatorName,
        details: wt.description ? [wt.description] : [],
      },
    });
  }

  for (const pod of workspace.workPods ?? []) {
    for (const item of pod.items) {
      const isAssignedToMe = item.assignedToUserId === currentUserId;
      const isCreatedByMe = item.createdByUserId === currentUserId;
      const isRelevant = isAssignedToMe || isCreatedByMe || activeRoleId === 'admin';
      if (!isRelevant) continue;

      const isCompleted = item.stage === 'posted' || item.stage === 'reversed';
      let nextStage: LifecycleStage | undefined;
      let nextStageLabelFa: string | undefined;
      let nextStageLabelEn: string | undefined;

      if (item.stage === 'draft' || item.stage === 'needs_review') {
        nextStage = 'handed_off';
        nextStageLabelFa = 'تحویل به مرحله بعد';
        nextStageLabelEn = 'Hand Off';
      } else if (item.stage === 'handed_off') {
        nextStage = 'approved';
        nextStageLabelFa = 'تأیید و تکمیل بررسی';
        nextStageLabelEn = 'Approve Review';
      } else if (item.stage === 'approved') {
        nextStage = 'posted';
        nextStageLabelFa = 'ثبت نهایی';
        nextStageLabelEn = 'Mark Posted';
      } else if (item.stage === 'disputed') {
        nextStage = 'needs_review';
        nextStageLabelFa = 'بازگشایی';
        nextStageLabelEn = 'Reopen';
      }

      const trace: SourceTrace = {
        label: item.titleFa,
        formula: `${pod.nameFa} · ${item.stage}`,
        documentIds: [item.id, item.trace.sourceId],
        actorName: userNameById.get(item.createdByUserId) ?? item.createdByUserId,
        details: [`منشأ: ${item.trace.sourceType}`],
      };

      const isIncoming =
        !isCompleted &&
        item.stage === 'handed_off' &&
        (isAssignedToMe || (activeRoleId === 'admin' && item.createdByUserId !== currentUserId));
      if (isIncoming) {
        incomingHandoffs.push({
          item,
          podName: pod.nameFa,
          senderLabel: userNameById.get(item.createdByUserId) ?? item.createdByUserId,
          canAccept: activeRoleId === 'admin' || isAssignedToMe,
          canReject: activeRoleId === 'admin' || isAssignedToMe,
          trace,
        });
      }

      tasks.push({
        id: `task_pod_${item.id}`,
        source: 'pod_handoff',
        titleFa: item.titleFa,
        metaFa: `${pod.nameFa} · ${item.updatedAtJalali}`,
        severity: item.stage === 'disputed' ? 'critical' : item.stage === 'handed_off' ? 'high' : 'medium',
        bucket: isCompleted
          ? 'completed'
          : item.stage === 'disputed'
            ? 'urgent'
            : item.stage === 'needs_review'
              ? 'waiting'
              : 'today',
        isCompleted,
        amountRial: item.amountRial,
        podName: pod.nameFa,
        handoffItem: item,
        nextStage,
        nextStageLabelFa,
        nextStageLabelEn,
        target: { pillar: 'workflow', subTarget: 'pods' },
        trace,
      });
    }
  }

  for (const inv of workspace.invoices) {
    if (inv.status !== 'draft') continue;
    if (inv.createdBy !== currentUserId && activeRoleId !== 'admin' && activeRoleId !== 'accountant') {
      continue;
    }
    tasks.push({
      id: `task_inv_${inv.id}`,
      source: 'draft_invoice',
      titleFa: `بازبینی پیش‌نویس ${inv.number} (${inv.partyName})`,
      metaFa: `${jalaliDateLabel(inv.issueDateIso)} · ${formatToman(inv.grandTotalRial)}`,
      dueDateIso: inv.dueDateIso,
      severity: 'high',
      bucket: diffDaysIso(inv.dueDateIso, asOfIso) > 0 ? 'overdue' : 'waiting',
      isCompleted: false,
      amountRial: inv.grandTotalRial,
      target: { pillar: 'workflow', subTarget: 'approvals' },
      trace: inv.trace,
    });
  }

  const pendingOcrItems = workspace.reviewQueue.filter((r) => r.status === 'pending');
  for (const ocr of pendingOcrItems.slice(0, 6)) {
    tasks.push({
      id: `task_ocr_${ocr.id}`,
      source: 'ocr_review',
      titleFa: `بررسی اسکن: ${ocr.title}`,
      metaFa: `${ocr.partyName} · منتظر تأیید انسانی`,
      dueDateIso: ocr.issueDateIso,
      severity: 'high',
      bucket: 'waiting',
      isCompleted: false,
      target: { pillar: 'workflow', subTarget: 'ocr' },
      trace: {
        label: ocr.title,
        formula: 'استخراج OCR قفل‌شده تا بازبینی انسانی',
        documentIds: [ocr.id],
        details: [`موتور استخراج: ${ocr.providerName}`],
      },
    });
  }

  if (activeRoleId !== 'warehouse') {
    for (const pr of workspace.paymentPromises.filter((p) => p.status !== 'kept')) {
      const overdue = pr.status === 'broken' || diffDaysIso(pr.promisedDateIso, asOfIso) > 0;
      tasks.push({
        id: `task_prom_${pr.id}`,
        source: 'payment_promise',
        titleFa: `پیگیری وعده پرداخت «${pr.partyName}»`,
        metaFa: `${jalaliDateLabel(pr.promisedDateIso)} · ${formatToman(pr.amountRial)}`,
        dueDateIso: pr.promisedDateIso,
        severity: overdue ? 'high' : 'medium',
        bucket: overdue ? 'overdue' : 'today',
        isCompleted: false,
        amountRial: pr.amountRial,
        target: { pillar: 'finance_people', subTarget: 'receivables' },
        trace: {
          label: `وعده پرداخت ${pr.partyName}`,
          formula: 'رکورد پیگیری وصول',
          documentIds: [pr.id],
          details: [`مبلغ: ${formatToman(pr.amountRial)}`],
        },
      });
    }
  }

  const severityOrder: Record<PrioritySeverity, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  const myDay = [...tasks]
    .filter((t) => !t.isCompleted)
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  // --- Approvals Summary (strictly checks real policy & role authority) ---
  const approvals: WorkspaceApprovalSummaryItem[] = [];
  const canUserApproveAmount = (amountRial?: number): { ok: boolean; reason?: string } => {
    if (activeRoleId === 'warehouse') {
      return { ok: false, reason: 'نقش انبار اجازه تأیید مالی ندارد.' };
    }
    if (policy && typeof amountRial === 'number' && amountRial > policy.approvalLimitRial && activeRoleId !== 'admin') {
      return {
        ok: false,
        reason: `مبلغ بالاتر از سقف تأیید فردی شما (${formatToman(policy.approvalLimitRial)}) است.`,
      };
    }
    return { ok: true };
  };

  for (const inv of workspace.invoices.filter((i) => i.status === 'draft').slice(0, 5)) {
    const auth = canUserApproveAmount(inv.grandTotalRial);
    approvals.push({
      id: `app_inv_${inv.id}`,
      kind: 'draft_invoice',
      subjectFa: `${inv.number} · ${inv.partyName}`,
      requesterLabelFa: userNameById.get(inv.createdBy) ?? inv.createdBy,
      reasonFa: 'پیش‌نویس فاکتور منتظر ثبت نهایی در دفتر کل',
      dueDateIso: inv.dueDateIso,
      statusFa: 'پیش‌نویس',
      amountRial: inv.grandTotalRial,
      requiredAuthorityFa:
        policy && activeRoleId !== 'admin'
          ? `سقف شما: ${formatToman(policy.approvalLimitRial)}`
          : 'مدیر یا حسابدار مجاز',
      canApprove: auth.ok,
      blockedReasonFa: auth.reason,
      target: { pillar: 'workflow', subTarget: 'approvals' },
      trace: inv.trace,
    });
  }

  for (const ocr of pendingOcrItems.slice(0, 3)) {
    const isLocked = ocr.fields.some((f) => f.needsReview);
    approvals.push({
      id: `app_ocr_${ocr.id}`,
      kind: 'ocr_locked',
      subjectFa: `${ocr.title} · ${ocr.partyName}`,
      requesterLabelFa: `OCR (${ocr.providerName})`,
      reasonFa: isLocked
        ? 'دارای فیلد با اطمینان پایین — قفل‌شده تا بازبینی دستی'
        : 'سند اسکن‌شده منتظر تأیید انسانی',
      dueDateIso: ocr.issueDateIso,
      statusFa: isLocked ? 'قفل بازبینی' : 'آماده بررسی',
      requiredAuthorityFa: 'بازبینی انسانی',
      canApprove: activeRoleId !== 'hr',
      blockedReasonFa: activeRoleId === 'hr' ? 'این نقش مسئول بازبینی اسناد تجاری نیست.' : undefined,
      target: { pillar: 'workflow', subTarget: 'ocr' },
      trace: {
        label: ocr.title,
        formula: 'کنترل کیفیت OCR پیش از ورود به دفتر کل',
        documentIds: [ocr.id],
        details: [`وضعیت قفل: ${isLocked ? 'بله' : 'خیر'}`],
      },
    });
  }

  // --- AI Missions (derived ONLY from real automations, pending OCR queue, and AI audit logs) ---
  const aiMissions: WorkspaceAiMissionItem[] = [];
  for (const auto of workspace.automations.slice(0, 4)) {
    aiMissions.push({
      id: `ai_auto_${auto.id}`,
      kind: 'automation',
      titleFa: auto.title,
      purposeFa: auto.actionSummary,
      dataUsedFa: auto.triggerType === 'expiry_watch' ? 'بچ‌ها و تاریخ انقضا' : auto.triggerType === 'low_stock' ? 'موجودی کالا' : 'اسناد و چک‌ها',
      authorityLevelFa: 'فقط تحلیل و پیش‌نویس (بدون ثبت مستقیم)',
      supervisorFa: activeRoleId === 'admin' ? 'مدیر کسب‌وکار' : roleCfg.titleFa,
      currentStepFa: auto.lastResultSummary ?? (auto.enabled ? 'آماده اجرا در چرخه بعدی' : 'متوقف‌شده توسط کاربر'),
      status: auto.enabled ? 'ready' : 'paused',
      requiresHumanAction: false,
      lastRunAt: auto.lastRunAt,
      target: { pillar: 'command', subTarget: 'automations' },
    });
  }
  if (pendingOcrItems.length > 0) {
    aiMissions.push({
      id: 'ai_ocr_batch',
      kind: 'ocr_queue',
      titleFa: `استخراج ${toPersianDigits(pendingOcrItems.length)} سند اسکن‌شده (OCR)`,
      purposeFa: 'آماده‌سازی پیش‌نویس فاکتور/چک از روی تصویر بدون ثبت نهایی',
      dataUsedFa: 'تصاویر بارگذاری‌شده در صف بازبینی',
      authorityLevelFa: 'قفل‌شده روی تأیید انسانی',
      supervisorFa: roleCfg.titleFa,
      currentStepFa: 'منتظر بازبینی و تأیید کاربر',
      status: 'needs_approval',
      requiresHumanAction: true,
      target: { pillar: 'workflow', subTarget: 'ocr' },
    });
  }

  // --- Schedule (Shift + Real Due Dates Today / Upcoming) ---
  const schedule: WorkspaceScheduleItem[] = [];
  if (policy) {
    schedule.push({
      id: 'sch_shift',
      timeLabelFa: `ساعت ${toPersianDigits(policy.shift.startTime)} تا ${toPersianDigits(policy.shift.endTime)}`,
      titleFa: inShift ? 'شیفت کاری فعال (تهران)' : 'خارج از پنجره شیفت کاری',
      categoryFa: 'برنامه شیفت',
      dateIso: asOfIso,
      severity: inShift ? 'low' : 'medium',
      target: { pillar: 'workflow', subTarget: 'my_desk' },
    });
  }
  if (activeRoleId !== 'warehouse') {
    for (const chk of workspace.checks
      .filter((c) => (c.status === 'in_flow' || c.status === 'deposited') && diffDaysIso(asOfIso, c.dueDateIso) <= 7)
      .slice(0, 3)) {
      schedule.push({
        id: `sch_chk_${chk.id}`,
        timeLabelFa: jalaliDateLabel(chk.dueDateIso),
        titleFa: `سررسید چک «${chk.partyName}» (${formatToman(chk.amountRial)})`,
        categoryFa: 'چک صیادی',
        dateIso: chk.dueDateIso,
        severity: diffDaysIso(asOfIso, chk.dueDateIso) <= 1 ? 'high' : 'medium',
        target: { pillar: 'finance_people', subTarget: 'checks' },
      });
    }
  }
  for (const p of workspace.parties.filter((pt) => pt.nextFollowUpIso).slice(0, 3)) {
    schedule.push({
      id: `sch_fup_${p.id}`,
      timeLabelFa: jalaliDateLabel(p.nextFollowUpIso!),
      titleFa: `پیگیری مشتری/تأمین‌کننده «${p.name}»`,
      categoryFa: 'پیگیری',
      dateIso: p.nextFollowUpIso!,
      severity: diffDaysIso(p.nextFollowUpIso!, asOfIso) > 0 ? 'high' : 'low',
      target: { pillar: 'workflow', subTarget: 'parties' },
    });
  }

  // --- Performance (strictly deterministic from real records) ---
  const confirmedSalesRial = workspace.invoices
    .filter((i) => i.type === 'sale' && i.status === 'confirmed')
    .reduce((sum, i) => sum + i.grandTotalRial, 0);
  const monthlyTargetRial = policy?.monthlyTargetRial && policy.monthlyTargetRial > 0 ? policy.monthlyTargetRial : null;
  const targetPct = monthlyTargetRial ? Math.min(100, Math.round((confirmedSalesRial / monthlyTargetRial) * 100)) : null;
  const commissionRatePct = policy?.commissionRatePct ?? null;
  const estimatedCommissionRial =
    monthlyTargetRial && commissionRatePct ? Math.round((confirmedSalesRial * commissionRatePct) / 100) : null;

  const completedHandoffsCount = tasks.filter((t) => t.source === 'pod_handoff' && t.isCompleted).length;
  const openAssignedCount = tasks.filter((t) => !t.isCompleted).length;
  const confirmedInvoicesByMeCount = workspace.invoices.filter(
    (i) => i.status === 'confirmed' && i.createdBy === currentUserId
  ).length;

  return {
    asOfIso,
    roleTitleFa: roleCfg.titleFa,
    inShift,
    shiftLabelFa,
    shiftLabelEn,
    approvalLimitRial: policy ? policy.approvalLimitRial : activeRoleId === 'admin' ? null : 0,
    responsibilities,
    myDay,
    tasks,
    approvals,
    incomingHandoffs,
    aiMissions,
    schedule,
    performance: {
      hasSalesTarget: Boolean(monthlyTargetRial),
      confirmedSalesRial: workspace.invoices.some((i) => i.type === 'sale' && i.status === 'confirmed')
        ? confirmedSalesRial
        : null,
      monthlyTargetRial,
      targetPct,
      commissionRatePct,
      estimatedCommissionRial,
      completedHandoffsCount,
      openAssignedCount,
      confirmedInvoicesByMeCount,
    },
  };
}

export function filterWorkspaceTasks(
  tasks: WorkspaceTaskItem[],
  filter: TaskFilterId,
  asOfIso = todayIsoDate()
): WorkspaceTaskItem[] {
  switch (filter) {
    case 'today':
      return tasks.filter((t) => !t.isCompleted && (t.bucket === 'today' || (t.dueDateIso && diffDaysIso(asOfIso, t.dueDateIso) <= 0)));
    case 'week':
      return tasks.filter((t) => !t.isCompleted && (!t.dueDateIso || diffDaysIso(asOfIso, t.dueDateIso) <= 7));
    case 'urgent':
      return tasks.filter((t) => !t.isCompleted && (t.severity === 'critical' || t.severity === 'high'));
    case 'overdue':
      return tasks.filter((t) => !t.isCompleted && t.bucket === 'overdue');
    case 'waiting':
      return tasks.filter((t) => !t.isCompleted && t.bucket === 'waiting');
    case 'completed':
      return tasks.filter((t) => t.isCompleted);
    default:
      return tasks;
  }
}

export function getQuickActionsForRole(roleId: RoleId): Array<{
  id: 'sale' | 'purchase' | 'expense' | 'settlement' | 'scan' | 'party' | 'product' | 'task';
  labelFa: string;
  labelEn: string;
  permission?: PermissionKey;
}> {
  const perms = getPermissionsForRole(roleId);
  const all: Array<{
    id: 'sale' | 'purchase' | 'expense' | 'settlement' | 'scan' | 'party' | 'product' | 'task';
    labelFa: string;
    labelEn: string;
    permission?: PermissionKey;
  }> = [
    { id: 'sale', labelFa: 'فروش جدید', labelEn: 'New Sale', permission: 'create_sale' },
    { id: 'purchase', labelFa: 'خرید جدید', labelEn: 'New Purchase', permission: 'create_purchase' },
    { id: 'expense', labelFa: 'ثبت هزینه', labelEn: 'Expense', permission: 'create_expense' },
    { id: 'settlement', labelFa: 'دریافت / پرداخت', labelEn: 'Settlement', permission: 'create_settlement' },
    { id: 'scan', labelFa: 'اسکن سند', labelEn: 'Scan Document' },
    { id: 'party', labelFa: 'مشتری / تأمین‌کننده', labelEn: 'New Party', permission: 'create_party' },
    { id: 'product', labelFa: 'افزودن کالا', labelEn: 'New Product', permission: 'create_product' },
    { id: 'task', labelFa: 'ایجاد وظیفه', labelEn: 'New Task', permission: 'view_work_center' },
  ];

  const allowed = all.filter((a) => !a.permission || perms.has(a.permission));
  if (roleId === 'warehouse' || roleId === 'medical_plugin') {
    return allowed.sort((a, b) => {
      const ord: Record<string, number> = { scan: 1, product: 2, task: 3, party: 4 };
      return (ord[a.id] ?? 99) - (ord[b.id] ?? 99);
    });
  }
  if (roleId === 'buyer') {
    return allowed.sort((a, b) => {
      const ord: Record<string, number> = { purchase: 1, scan: 2, product: 3, party: 4, task: 5, expense: 6 };
      return (ord[a.id] ?? 99) - (ord[b.id] ?? 99);
    });
  }
  if (roleId === 'sales') {
    return allowed.sort((a, b) => {
      const ord: Record<string, number> = { sale: 1, party: 2, settlement: 3, scan: 4, task: 5 };
      return (ord[a.id] ?? 99) - (ord[b.id] ?? 99);
    });
  }
  return allowed;
}
