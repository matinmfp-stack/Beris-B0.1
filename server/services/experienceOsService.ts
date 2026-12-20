import type { DatabaseSync } from 'node:sqlite';
import {
  computeLiquiditySummary,
  computePartyBalances,
  getCheckReminderStage,
} from '../../src/engine/accounting.ts';
import { findExpiringBatches } from '../../src/engine/inventory.ts';
import { addDaysIso, jalaliDateLabel, todayIsoDate } from '../../src/engine/jalali.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';
import {
  listAiMissions,
  listWorkApprovals,
  listWorkTasks,
  transitionWorkTaskStatusTx,
} from './workCenterService.ts';
import { getUserScopedWorkspaceSnapshot } from './workspaceScopeService.ts';

export type OnboardingStepId =
  | 'business_profile'
  | 'activity_type'
  | 'warehouses'
  | 'team_roles'
  | 'initial_data'
  | 'preferences';

export interface OnboardingStepStatus {
  id: OnboardingStepId;
  titleFa: string;
  titleEn: string;
  descriptionFa: string;
  descriptionEn: string;
  completed: boolean;
  autoDetected: boolean;
  skipped: boolean;
  optional: boolean;
  actionKind: 'settings' | 'warehouse' | 'policies' | 'import' | 'photos' | 'scratch' | 'migration_preview';
  phaseNoteFa?: string;
  phaseNoteEn?: string;
}

export interface OnboardingProgressDto {
  businessId: string;
  dismissed: boolean;
  activeStepId: OnboardingStepId | null;
  completedCount: number;
  totalCount: number;
  progressPct: number;
  isComplete: boolean;
  canEdit: boolean;
  steps: OnboardingStepStatus[];
  updatedAtIso: string | null;
}

export interface DailyClosingTaskRow {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDateIso?: string;
  assigneeName?: string;
  isOverdue: boolean;
  canAct: boolean;
}

export interface DailyClosingRiskRow {
  id: string;
  category: 'check' | 'receivable' | 'stock' | 'expiry' | 'ocr' | 'handoff';
  severity: 'critical' | 'high' | 'medium';
  titleFa: string;
  titleEn: string;
  detailFa: string;
  detailEn: string;
  targetPillar: 'workflow' | 'finance_people' | 'command';
  targetSubTarget: string;
}

export interface DailyClosingBriefDto {
  dateIso: string;
  dateJalali: string;
  tomorrowIso: string;
  roleId: string;
  dataScope: 'full' | 'sales' | 'warehouse' | 'buyer' | 'hr';
  metrics: {
    tasksCompletedToday: number;
    tasksOpenCount: number;
    tasksOverdueCount: number;
    pendingApprovalsCount: number;
    pendingOcrCount: number;
    missionsCompletedToday: number;
    missionsFailedToday: number;
    missionsWaitingApproval: number;
    openRisksCount: number;
    salesTodayRial: number | null;
    purchasesTodayRial: number | null;
    totalLiquidRial: number | null;
    confirmedInvoicesToday: number | null;
  };
  completedTasksToday: DailyClosingTaskRow[];
  openTasks: DailyClosingTaskRow[];
  overdueTasks: DailyClosingTaskRow[];
  pendingApprovalsPreview: Array<{ id: string; title: string; priority: string; canApprove: boolean }>;
  openRisks: DailyClosingRiskRow[];
  tomorrowPriorities: Array<{ id: string; titleFa: string; titleEn: string; reasonFa: string; reasonEn: string; kind: 'task' | 'risk' | 'approval' }>;
  savedLog: {
    noteText: string;
    keptRiskIds: string[];
    deferredTaskIds: string[];
    completedTaskIds: string[];
    updatedAtIso: string;
  } | null;
}

export interface PodSlaSummaryRow {
  podId: string;
  podName: string;
  openCount: number;
  overdueCount: number;
  completedCount: number;
  avgCycleHours: number | null;
  topBottleneckStage: string | null;
  status: 'healthy' | 'watch' | 'congested';
}

export interface PodSlaClearingDto {
  generatedAtIso: string;
  totalOpen: number;
  totalOverdue: number;
  totalCompleted: number;
  pods: PodSlaSummaryRow[];
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function getOnboardingProgress(
  db: DatabaseSync,
  actor: LifecycleActor
): OnboardingProgressDto {
  const snapshot = getUserScopedWorkspaceSnapshot(db, actor, { includeWorkTasks: false });
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const canEdit = roleId === 'admin' || roleId === 'accountant';

  const row = db
    .prepare('SELECT * FROM business_onboarding_state WHERE business_id = ?')
    .get(actor.businessId) as
    | {
        completed_steps_json: string;
        skipped_steps_json: string;
        active_step_id: string | null;
        dismissed: number;
        updated_at_iso: string;
      }
    | undefined;

  const manualDone = new Set(safeJsonArray(row?.completed_steps_json));
  const skipped = new Set(safeJsonArray(row?.skipped_steps_json));

  const autoProfile = Boolean(snapshot.business.name && snapshot.business.name.trim().length >= 2);
  const autoActivity = Boolean(snapshot.business.tradeSegment && snapshot.business.tradeSegment.trim().length >= 2);
  const autoWarehouses = snapshot.warehouses.length > 0;
  const autoTeam = snapshot.users.length > 1 || manualDone.has('team_roles');
  const autoData =
    snapshot.products.length > 0 ||
    snapshot.parties.length > 0 ||
    snapshot.invoices.length > 0;
  const autoPrefs = Boolean(
    snapshot.business.settings.currencyDisplay && snapshot.business.settings.language
  );

  const rawSteps: Array<Omit<OnboardingStepStatus, 'completed' | 'skipped'> & { auto: boolean }> = [
    {
      id: 'business_profile',
      titleFa: 'مشخصات کسب‌وکار',
      titleEn: 'Business profile',
      descriptionFa: 'نام تجاری، اطلاعات مالک و تنظیمات پایه سازمان را تأیید کنید.',
      descriptionEn: 'Confirm your business name, owner details, and base profile.',
      auto: autoProfile,
      autoDetected: autoProfile,
      optional: false,
      actionKind: 'settings',
    },
    {
      id: 'activity_type',
      titleFa: 'نوع فعالیت و ماژول‌ها',
      titleEn: 'Activity type & modules',
      descriptionFa: 'رسته کاری و ماژول‌های موردنیاز (مثل بچ/انقضا یا منابع انسانی) را مشخص کنید.',
      descriptionEn: 'Select your trade segment and needed operational modules.',
      auto: autoActivity,
      autoDetected: autoActivity,
      optional: false,
      actionKind: 'settings',
    },
    {
      id: 'warehouses',
      titleFa: 'انبارها و شعب',
      titleEn: 'Warehouses & locations',
      descriptionFa: 'حداقل یک انبار اصلی برای کنترل موجودی و گردش کالا ثبت کنید.',
      descriptionEn: 'Verify at least one primary warehouse for inventory tracking.',
      auto: autoWarehouses,
      autoDetected: autoWarehouses,
      optional: false,
      actionKind: 'warehouse',
    },
    {
      id: 'team_roles',
      titleFa: 'اعضای تیم و سطح دسترسی',
      titleEn: 'Team members & roles',
      descriptionFa: 'نقش‌های کلیدی (حسابدار، فروش، خرید، انبار) و محدودیت‌های تأیید را بازبینی کنید.',
      descriptionEn: 'Review key roles (accountant, sales, buyer, warehouse) and approval limits.',
      auto: autoTeam,
      autoDetected: autoTeam,
      optional: true,
      actionKind: 'policies',
    },
    {
      id: 'initial_data',
      titleFa: 'ورود داده‌های اولیه (کالا، مشتری یا فاکتور)',
      titleEn: 'Initial data import',
      descriptionFa: 'با اسکن عکس فاکتور، فایل اکسل/CSV یا ثبت اولین فاکتور شروع کنید.',
      descriptionEn: 'Start via invoice photos, Excel/CSV import, or your first sale.',
      auto: autoData,
      autoDetected: autoData,
      optional: false,
      actionKind: 'import',
      phaseNoteFa: 'مهاجرت کامل تاریخی از نرم‌افزارهای قبلی در Phase 2E (Beris Migration Studio) تکمیل می‌شود.',
      phaseNoteEn: 'Full historical migration completes in Phase 2E (Beris Migration Studio).',
    },
    {
      id: 'preferences',
      titleFa: 'ترجیحات نمایش و رنگ‌بندی',
      titleEn: 'Display & theme preferences',
      descriptionFa: 'واحد پول (تومان/ریال)، زبان، حالت ساده/حرفه‌ای و رنگ نقش‌ها را تنظیم کنید.',
      descriptionEn: 'Set currency display, language, Simple/Pro mode, and role color identity.',
      auto: autoPrefs && manualDone.has('preferences'),
      autoDetected: autoPrefs && manualDone.has('preferences'),
      optional: true,
      actionKind: 'settings',
    },
  ];

  const steps: OnboardingStepStatus[] = rawSteps.map((s) => ({
    id: s.id,
    titleFa: s.titleFa,
    titleEn: s.titleEn,
    descriptionFa: s.descriptionFa,
    descriptionEn: s.descriptionEn,
    completed: s.auto || manualDone.has(s.id),
    autoDetected: s.autoDetected,
    skipped: skipped.has(s.id) && !(s.auto || manualDone.has(s.id)),
    optional: s.optional,
    actionKind: s.actionKind,
    phaseNoteFa: s.phaseNoteFa,
    phaseNoteEn: s.phaseNoteEn,
  }));

  const completedCount = steps.filter((s) => s.completed || s.skipped).length;
  const totalCount = steps.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 100;
  const firstPending = steps.find((s) => !s.completed && !s.skipped)?.id ?? null;

  return {
    businessId: actor.businessId,
    dismissed: row?.dismissed === 1,
    activeStepId: (row?.active_step_id as OnboardingStepId | null) ?? firstPending,
    completedCount,
    totalCount,
    progressPct,
    isComplete: completedCount >= totalCount,
    canEdit,
    steps,
    updatedAtIso: row?.updated_at_iso ?? null,
  };
}

export function updateOnboardingProgressTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  patch: {
    markCompleted?: OnboardingStepId;
    markSkipped?: OnboardingStepId;
    resetStep?: OnboardingStepId;
    activeStepId?: OnboardingStepId | null;
    dismissed?: boolean;
  }
): OnboardingProgressDto {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (roleId !== 'admin' && roleId !== 'accountant') {
    throw new HttpServiceError(403, 'فقط مالک یا حسابدار مجاز به تغییر وضعیت راه‌اندازی اولیه است.');
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM business_onboarding_state WHERE business_id = ?')
      .get(actor.businessId) as
      | {
          completed_steps_json: string;
          skipped_steps_json: string;
          active_step_id: string | null;
          dismissed: number;
        }
      | undefined;

    const completed = new Set(safeJsonArray(existing?.completed_steps_json));
    const skipped = new Set(safeJsonArray(existing?.skipped_steps_json));
    let activeStepId = existing?.active_step_id ?? null;
    let dismissed = existing?.dismissed === 1 ? 1 : 0;

    if (patch.markCompleted) {
      completed.add(patch.markCompleted);
      skipped.delete(patch.markCompleted);
    }
    if (patch.markSkipped) {
      skipped.add(patch.markSkipped);
      completed.delete(patch.markSkipped);
    }
    if (patch.resetStep) {
      completed.delete(patch.resetStep);
      skipped.delete(patch.resetStep);
    }
    if (patch.activeStepId !== undefined) {
      activeStepId = patch.activeStepId;
    }
    if (typeof patch.dismissed === 'boolean') {
      dismissed = patch.dismissed ? 1 : 0;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO business_onboarding_state (
        business_id, completed_steps_json, skipped_steps_json,
        active_step_id, dismissed, updated_by_user_id, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        completed_steps_json = excluded.completed_steps_json,
        skipped_steps_json = excluded.skipped_steps_json,
        active_step_id = excluded.active_step_id,
        dismissed = excluded.dismissed,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at_iso = excluded.updated_at_iso`
    ).run(
      actor.businessId,
      JSON.stringify(Array.from(completed)),
      JSON.stringify(Array.from(skipped)),
      activeStepId,
      dismissed,
      actor.userId,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'به‌روزرسانی راه‌اندازی اولیه کسب‌وکار',
      targetType: 'onboarding',
      targetId: actor.businessId,
      summary: `تغییر وضعیت مراحل راه‌اندازی اولیه (${completed.size} تکمیل، ${skipped.size} ردشده)`,
    });

    return getOnboardingProgress(db, actor);
  });
}

export function getDailyClosingBrief(
  db: DatabaseSync,
  actor: LifecycleActor,
  dateIsoInput?: string
): DailyClosingBriefDto {
  const dateIso = dateIsoInput && /^\d{4}-\d{2}-\d{2}$/.test(dateIsoInput)
    ? dateIsoInput
    : todayIsoDate();
  const tomorrowIso = addDaysIso(dateIso, 1);

  const snapshot = getUserScopedWorkspaceSnapshot(db, actor, { includeWorkTasks: true });
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const isWarehouse = roleId === 'warehouse';
  const isSales = roleId === 'sales';
  const isBuyer = roleId === 'buyer';
  const isHr = roleId === 'hr';
  const canSeeFullFinancials = roleId === 'admin' || roleId === 'accountant';

  const dataScope: DailyClosingBriefDto['dataScope'] = canSeeFullFinancials
    ? 'full'
    : isWarehouse
      ? 'warehouse'
      : isSales
        ? 'sales'
        : isBuyer
          ? 'buyer'
          : 'hr';

  // Tasks from canonical work_tasks
  const tasks = listWorkTasks(db, actor);
  const toTaskRow = (t: (typeof tasks)[number]): DailyClosingTaskRow => ({
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    dueDateIso: t.dueDateIso,
    assigneeName: t.assigneeName,
    isOverdue:
      t.status !== 'completed' &&
      t.status !== 'cancelled' &&
      Boolean(t.dueDateIso && t.dueDateIso.slice(0, 10) < dateIso),
    canAct:
      roleId === 'admin' ||
      roleId === 'accountant' ||
      t.assigneeId === actor.userId ||
      t.creatorId === actor.userId ||
      !t.assigneeId,
  });

  const completedTasksToday = tasks
    .filter(
      (t) =>
        t.status === 'completed' &&
        (t.completedAtIso?.slice(0, 10) === dateIso || t.updatedAtIso.slice(0, 10) === dateIso)
    )
    .map(toTaskRow);

  const openTasks = tasks
    .filter((t) => t.status !== 'completed' && t.status !== 'cancelled')
    .map(toTaskRow);

  const overdueTasks = openTasks.filter((t) => t.isOverdue);

  // Approvals & OCR
  const approvals = listWorkApprovals(db, actor);
  const pendingOcrCount = snapshot.reviewQueue.filter((r) => r.status === 'pending').length;

  // Scoped AI Missions
  const missions = listAiMissions(db, actor);
  const missionsCompletedToday = missions.filter(
    (m) => m.status === 'completed' && (m.completedAtIso?.slice(0, 10) === dateIso || m.updatedAtIso.slice(0, 10) === dateIso)
  ).length;
  const missionsFailedToday = missions.filter(
    (m) => m.status === 'failed' && m.updatedAtIso.slice(0, 10) === dateIso
  ).length;
  const missionsWaitingApproval = missions.filter((m) => m.status === 'waiting_approval').length;

  // Financial pulse (strictly role-scoped)
  let salesTodayRial: number | null = null;
  let purchasesTodayRial: number | null = null;
  let totalLiquidRial: number | null = null;
  let confirmedInvoicesToday: number | null = null;

  if (canSeeFullFinancials || isSales) {
    const todayConfirmedSales = snapshot.invoices.filter(
      (i) => i.status === 'confirmed' && i.type === 'sale' && i.issueDateIso === dateIso
    );
    salesTodayRial = todayConfirmedSales.reduce((s, i) => s + i.grandTotalRial, 0);
    confirmedInvoicesToday = snapshot.invoices.filter(
      (i) => i.status === 'confirmed' && i.issueDateIso === dateIso
    ).length;
  }

  if (canSeeFullFinancials || isBuyer) {
    purchasesTodayRial = snapshot.invoices
      .filter((i) => i.status === 'confirmed' && i.type === 'purchase' && i.issueDateIso === dateIso)
      .reduce((s, i) => s + i.grandTotalRial, 0);
  }

  if (canSeeFullFinancials) {
    const liq = computeLiquiditySummary(
      snapshot.journalEntries,
      snapshot.invoices,
      snapshot.checks,
      dateIso
    );
    totalLiquidRial = liq.totalLiquidRial;
  }

  // Open risks (role-filtered, real DB truth only)
  const openRisks: DailyClosingRiskRow[] = [];

  if (canSeeFullFinancials || isSales) {
    const bounced = snapshot.checks.filter((c) => c.status === 'bounced');
    if (bounced.length > 0) {
      openRisks.push({
        id: 'risk_bounced_checks',
        category: 'check',
        severity: 'critical',
        titleFa: `${bounced.length} چک برگشتی باز`,
        titleEn: `${bounced.length} bounced check(s) open`,
        detailFa: 'نیازمند پیگیری حقوقی یا جایگزینی پرداخت با مشتری.',
        detailEn: 'Requires collection follow-up or replacement payment.',
        targetPillar: 'finance_people',
        targetSubTarget: 'checks',
      });
    }

    const dueSoon = snapshot.checks.filter(
      (c) =>
        (c.status === 'in_flow' || c.status === 'deposited') &&
        getCheckReminderStage(c.dueDateIso, dateIso) !== null
    );
    if (dueSoon.length > 0) {
      openRisks.push({
        id: 'risk_due_soon_checks',
        category: 'check',
        severity: 'high',
        titleFa: `${dueSoon.length} چک نزدیک سررسید`,
        titleEn: `${dueSoon.length} check(s) due soon`,
        detailFa: 'برای جلوگیری از برگشت یا تأخیر وصول بررسی شود.',
        detailEn: 'Verify funds and deposit timing before maturity.',
        targetPillar: 'finance_people',
        targetSubTarget: 'checks',
      });
    }

    const overdueParties = computePartyBalances(
      snapshot.parties,
      snapshot.invoices,
      snapshot.checks,
      snapshot.journalEntries,
      dateIso
    ).filter((p) => p.maxOverdueDays > 0 && p.netReceivableRial > 0);
    if (overdueParties.length > 0) {
      openRisks.push({
        id: 'risk_overdue_receivables',
        category: 'receivable',
        severity: 'high',
        titleFa: `${overdueParties.length} مشتری دارای مانده معوق`,
        titleEn: `${overdueParties.length} overdue receivable account(s)`,
        detailFa: 'برنامه‌ریزی پیگیری وصول در ابتدای فردا توصیه می‌شود.',
        detailEn: 'Schedule collection follow-ups first thing tomorrow.',
        targetPillar: 'finance_people',
        targetSubTarget: 'receivables',
      });
    }
  }

  if (!isHr) {
    const lowStock = snapshot.products.filter(
      (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
    );
    if (lowStock.length > 0) {
      openRisks.push({
        id: 'risk_low_stock',
        category: 'stock',
        severity: 'high',
        titleFa: `${lowStock.length} کالا زیر نقطه سفارش`,
        titleEn: `${lowStock.length} product(s) below reorder point`,
        detailFa: 'درخواست خرید یا بررسی موجودی بین انبارها پیشنهاد می‌شود.',
        detailEn: 'Consider drafting a purchase request or stock transfer.',
        targetPillar: 'workflow',
        targetSubTarget: 'inventory',
      });
    }

    const expiring = findExpiringBatches(
      snapshot.batches,
      snapshot.products,
      snapshot.warehouses,
      dateIso,
      45
    );
    if (expiring.length > 0) {
      openRisks.push({
        id: 'risk_expiring_batches',
        category: 'expiry',
        severity: 'medium',
        titleFa: `${expiring.length} بچ نزدیک انقضا (۴۵ روز آینده)`,
        titleEn: `${expiring.length} batch(es) expiring within 45 days`,
        detailFa: 'اولویت خروج FEFO یا کمپین فروش کنترل‌شده بررسی شود.',
        detailEn: 'Prioritize FEFO dispatch or controlled clearance.',
        targetPillar: 'workflow',
        targetSubTarget: 'inventory',
      });
    }
  }

  if (pendingOcrCount > 0) {
    openRisks.push({
      id: 'risk_pending_ocr',
      category: 'ocr',
      severity: 'medium',
      titleFa: `${pendingOcrCount} سند اسکن‌شده بدون تعیین تکلیف`,
      titleEn: `${pendingOcrCount} pending OCR document(s)`,
      detailFa: 'اسناد در صف بازبینی منتظر بررسی و تأیید انسانی هستند.',
      detailEn: 'Scanned items remain queued for human verification.',
      targetPillar: 'workflow',
      targetSubTarget: 'review',
    });
  }

  const tomorrowPriorities: DailyClosingBriefDto['tomorrowPriorities'] = [
    ...overdueTasks.slice(0, 3).map((t) => ({
      id: `tp_task_${t.id}`,
      titleFa: t.title,
      titleEn: t.title,
      reasonFa: t.dueDateIso ? `عقب‌افتاده از ${jalaliDateLabel(t.dueDateIso.slice(0, 10))}` : 'وظیفه معوق',
      reasonEn: t.dueDateIso ? `Overdue since ${t.dueDateIso.slice(0, 10)}` : 'Overdue task',
      kind: 'task' as const,
    })),
    ...approvals
      .filter((a) => a.canApprove)
      .slice(0, 2)
      .map((a) => ({
        id: `tp_appr_${a.id}`,
        titleFa: a.title,
        titleEn: a.title,
        reasonFa: 'منتظر تصمیم و تأیید مجاز شما',
        reasonEn: 'Awaiting your authorized decision',
        kind: 'approval' as const,
      })),
    ...openRisks.slice(0, 2).map((r) => ({
      id: `tp_risk_${r.id}`,
      titleFa: r.titleFa,
      titleEn: r.titleEn,
      reasonFa: r.detailFa,
      reasonEn: r.detailEn,
      kind: 'risk' as const,
    })),
  ].slice(0, 5);

  const savedRow = db
    .prepare(
      'SELECT * FROM daily_closing_logs WHERE business_id = ? AND user_id = ? AND date_iso = ?'
    )
    .get(actor.businessId, actor.userId, dateIso) as
    | {
        note_text: string;
        kept_risk_ids_json: string;
        deferred_task_ids_json: string;
        completed_task_ids_json: string;
        updated_at_iso: string;
      }
    | undefined;

  return {
    dateIso,
    dateJalali: jalaliDateLabel(dateIso),
    tomorrowIso,
    roleId,
    dataScope,
    metrics: {
      tasksCompletedToday: completedTasksToday.length,
      tasksOpenCount: openTasks.length,
      tasksOverdueCount: overdueTasks.length,
      pendingApprovalsCount: approvals.length,
      pendingOcrCount,
      missionsCompletedToday,
      missionsFailedToday,
      missionsWaitingApproval,
      openRisksCount: openRisks.length,
      salesTodayRial,
      purchasesTodayRial,
      totalLiquidRial,
      confirmedInvoicesToday,
    },
    completedTasksToday,
    openTasks: openTasks.slice(0, 12),
    overdueTasks: overdueTasks.slice(0, 12),
    pendingApprovalsPreview: approvals.slice(0, 6).map((a) => ({
      id: a.id,
      title: a.title,
      priority: a.priority,
      canApprove: a.canApprove,
    })),
    openRisks,
    tomorrowPriorities,
    savedLog: savedRow
      ? {
          noteText: savedRow.note_text,
          keptRiskIds: safeJsonArray(savedRow.kept_risk_ids_json),
          deferredTaskIds: safeJsonArray(savedRow.deferred_task_ids_json),
          completedTaskIds: safeJsonArray(savedRow.completed_task_ids_json),
          updatedAtIso: savedRow.updated_at_iso,
        }
      : null,
  };
}

export function performDailyClosingActionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    action: 'complete_task' | 'defer_task_tomorrow' | 'save_closing';
    dateIso?: string;
    taskId?: string;
    noteText?: string;
    keptRiskIds?: string[];
  }
): { ok: true; brief: DailyClosingBriefDto } {
  const dateIso = params.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(params.dateIso)
    ? params.dateIso
    : todayIsoDate();
  const tomorrowIso = addDaysIso(dateIso, 1);

  if (params.action === 'complete_task') {
    const taskId = params.taskId;
    if (!taskId) throw new HttpServiceError(400, 'شناسه وظیفه الزامی است.');
    const existing = db
      .prepare('SELECT status FROM work_tasks WHERE id = ? AND business_id = ?')
      .get(taskId, actor.businessId) as { status: string } | undefined;
    if (!existing) throw new HttpServiceError(404, 'وظیفه یافت نشد.');
    if (existing.status === 'open' || existing.status === 'blocked') {
      transitionWorkTaskStatusTx(db, actor, {
        taskId,
        nextStatus: 'in_progress',
        reason: 'شروع برای تکمیل در جمع‌بندی پایان روز کاری',
      });
    }
    transitionWorkTaskStatusTx(db, actor, {
      taskId,
      nextStatus: 'completed',
      reason: 'تکمیل‌شده از جمع‌بندی پایان روز کاری',
    });
    return { ok: true, brief: getDailyClosingBrief(db, actor, dateIso) };
  }

  if (params.action === 'defer_task_tomorrow') {
    const taskId = params.taskId;
    if (!taskId) throw new HttpServiceError(400, 'شناسه وظیفه الزامی است.');
    runInTransaction(db, () => {
      const task = db
        .prepare('SELECT id, title, creator_id, assignee_id, status FROM work_tasks WHERE id = ? AND business_id = ?')
        .get(taskId, actor.businessId) as
        | { id: string; title: string; creator_id: string; assignee_id: string | null; status: string }
        | undefined;
      if (!task) throw new HttpServiceError(404, 'وظیفه یافت نشد.');

      const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
      const roleId = policy?.role ?? userRoleToRoleId(actor.role);
      const canDefer =
        roleId === 'admin' ||
        roleId === 'accountant' ||
        task.creator_id === actor.userId ||
        task.assignee_id === actor.userId ||
        !task.assignee_id;
      if (!canDefer) {
        throw new HttpServiceError(403, 'مجوز انتقال این وظیفه به فردا را ندارید.');
      }

      const nowIso = new Date().toISOString();
      db.prepare('UPDATE work_tasks SET due_date_iso = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?').run(
        tomorrowIso,
        nowIso,
        task.id,
        actor.businessId
      );

      insertAuditLogRow(db, {
        businessId: actor.businessId,
        userId: actor.userId,
        userName: actor.name,
        userRole: actor.role,
        action: 'انتقال وظیفه به فردا',
        targetType: 'work_task',
        targetId: task.id,
        summary: `انتقال «${task.title}» به تاریخ ${jalaliDateLabel(tomorrowIso)} در جمع‌بندی پایان روز`,
      });
    });
    return { ok: true, brief: getDailyClosingBrief(db, actor, dateIso) };
  }

  // save_closing
  runInTransaction(db, () => {
    const brief = getDailyClosingBrief(db, actor, dateIso);
    const nowIso = new Date().toISOString();
    const noteText = String(params.noteText ?? '').trim().slice(0, 1500);
    const keptRiskIds = Array.isArray(params.keptRiskIds)
      ? params.keptRiskIds.map(String).slice(0, 30)
      : brief.openRisks.map((r) => r.id);

    db.prepare(
      `INSERT INTO daily_closing_logs (
        id, business_id, user_id, date_iso, note_text,
        kept_risk_ids_json, deferred_task_ids_json, completed_task_ids_json,
        summary_snapshot_json, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)
      ON CONFLICT(business_id, user_id, date_iso) DO UPDATE SET
        note_text = excluded.note_text,
        kept_risk_ids_json = excluded.kept_risk_ids_json,
        completed_task_ids_json = excluded.completed_task_ids_json,
        summary_snapshot_json = excluded.summary_snapshot_json,
        updated_at_iso = excluded.updated_at_iso`
    ).run(
      genId('dcl'),
      actor.businessId,
      actor.userId,
      dateIso,
      noteText,
      JSON.stringify(keptRiskIds),
      JSON.stringify(brief.completedTasksToday.map((t) => t.id)),
      JSON.stringify(brief.metrics),
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت جمع‌بندی پایان روز کاری',
      targetType: 'daily_closing',
      targetId: `${actor.businessId}:${dateIso}`,
      summary: `ثبت جمع‌بندی روز ${jalaliDateLabel(dateIso)} (${brief.metrics.tasksCompletedToday} تکمیل، ${brief.metrics.tasksOverdueCount} عقب‌افتاده، ${brief.metrics.openRisksCount} ریسک باز)`,
    });
  });

  return { ok: true, brief: getDailyClosingBrief(db, actor, dateIso) };
}

/**
 * Innovation #3: Internal Work-Pod SLA Clearing Analytics
 * Strictly scoped by tenant and pod membership for non-admin/accountant roles.
 */
export function getPodSlaClearingMetrics(
  db: DatabaseSync,
  actor: LifecycleActor
): PodSlaClearingDto {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const isPrivileged = roleId === 'admin' || roleId === 'accountant';

  const pods = db
    .prepare('SELECT id, name_fa, member_user_ids_json FROM work_pods WHERE business_id = ? ORDER BY created_at ASC')
    .all(actor.businessId) as Array<{ id: string; name_fa: string; member_user_ids_json: string }>;

  const visiblePods = isPrivileged
    ? pods
    : pods.filter((p) => safeJsonArray(p.member_user_ids_json).includes(actor.userId));

  const handoffRows = db
    .prepare(
      `SELECT pod_id, stage, action_state, due_date_iso, created_at, completed_at_iso
       FROM pod_handoff_items
       WHERE business_id = ?`
    )
    .all(actor.businessId) as Array<{
    pod_id: string;
    stage: string;
    action_state: string | null;
    due_date_iso: string | null;
    created_at: string | null;
    completed_at_iso: string | null;
  }>;

  const today = todayIsoDate();
  let totalOpen = 0;
  let totalOverdue = 0;
  let totalCompleted = 0;

  const summaryPods: PodSlaSummaryRow[] = visiblePods.map((pod) => {
    const items = handoffRows.filter((h) => h.pod_id === pod.id);
    const openItems = items.filter(
      (h) => h.stage !== 'posted' && h.stage !== 'reversed' && h.action_state !== 'completed' && h.action_state !== 'cancelled'
    );
    const completedItems = items.filter(
      (h) => h.stage === 'posted' || h.action_state === 'completed'
    );
    const overdueItems = openItems.filter(
      (h) => Boolean(h.due_date_iso && h.due_date_iso.slice(0, 10) < today)
    );

    const cycleHours: number[] = [];
    for (const h of completedItems) {
      if (h.created_at && h.completed_at_iso) {
        const ms = Date.parse(h.completed_at_iso) - Date.parse(h.created_at);
        if (Number.isFinite(ms) && ms >= 0) cycleHours.push(ms / 3_600_000);
      }
    }
    const avgCycleHours =
      cycleHours.length > 0
        ? Math.round((cycleHours.reduce((a, b) => a + b, 0) / cycleHours.length) * 10) / 10
        : null;

    const stageCounts = new Map<string, number>();
    for (const h of openItems) {
      const key = h.stage || 'handed_off';
      stageCounts.set(key, (stageCounts.get(key) ?? 0) + 1);
    }
    let topBottleneckStage: string | null = null;
    let maxCount = 0;
    for (const [stage, count] of stageCounts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        topBottleneckStage = stage;
      }
    }

    totalOpen += openItems.length;
    totalOverdue += overdueItems.length;
    totalCompleted += completedItems.length;

    const status: PodSlaSummaryRow['status'] =
      overdueItems.length >= 2 || openItems.length >= 8
        ? 'congested'
        : overdueItems.length >= 1 || openItems.length >= 4
          ? 'watch'
          : 'healthy';

    return {
      podId: pod.id,
      podName: pod.name_fa,
      openCount: openItems.length,
      overdueCount: overdueItems.length,
      completedCount: completedItems.length,
      avgCycleHours,
      topBottleneckStage,
      status,
    };
  });

  return {
    generatedAtIso: new Date().toISOString(),
    totalOpen,
    totalOverdue,
    totalCompleted,
    pods: summaryPods,
  };
}
