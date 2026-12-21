import type { DatabaseSync } from 'node:sqlite';
import { isWarehouseAllowedFailClosed } from '../../src/engine/authorization.ts';
import { findExpiringBatches } from '../../src/engine/inventory.ts';
import { jalaliDateLabel, todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import type {
  HandoffOperation,
  LifecycleStage,
  PayrollRun,
  PodHandoffItem,
  RoleId,
  SourceTrace as DocumentSourceTrace,
  UserPolicy,
} from '../../src/engine/osContracts.ts';
import { toPersianDigits } from '../../src/engine/persian.ts';
import {
  buildOcrDocumentDraft,
  deriveDefaultHandoffStateFromStage,
  deriveStageFromHandoffState,
  evaluateUserPolicyAction,
  HANDOFF_OPERATION_TRANSITIONS,
  hasPayrollAccess,
  isWithinShiftWindow,
  userRoleToRoleId,
} from '../../src/engine/policies.ts';
import type {
  AutomationRule,
  InvoiceRecord,
  OcrReviewItem,
  UserRole,
} from '../../src/engine/types.ts';
import type {
  AiMission,
  AiMissionStatus,
  ApprovalDomainKind,
  EnhancedPodHandoff,
  HandoffActionState,
  HistoryEvent,
  InboxItemKind,
  InboxViewFilter,
  SlaInfo,
  WorkActivityEvent,
  WorkApprovalItem,
  WorkCenterCounts,
  WorkCenterInboxItem,
  WorkCenterInboxResponse,
  WorkloadEntry,
  WorkNotification,
  WorkPriority,
  WorkTask,
  WorkTaskStatus,
} from '../../src/types/workCenter.ts';
import { scanBusinessAnomalies } from '../ai/agent.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import {
  confirmDraftInvoiceTx,
  HttpServiceError,
  type LifecycleActor,
} from './invoiceLifecycleService.ts';
import { transitionPayrollRunTx } from './osOperationsService.ts';
import { runInTransaction } from './transaction.ts';
import { getUserScopedWorkspaceSnapshot } from './workspaceScopeService.ts';

export const TASK_TRANSITIONS: Record<WorkTaskStatus, WorkTaskStatus[]> = {
  open: ['accepted', 'in_progress', 'blocked', 'waiting', 'cancelled'],
  accepted: ['in_progress', 'blocked', 'waiting', 'completed', 'cancelled'],
  in_progress: ['blocked', 'waiting', 'completed', 'cancelled'],
  blocked: ['open', 'accepted', 'in_progress', 'waiting', 'cancelled'],
  waiting: ['accepted', 'in_progress', 'blocked', 'completed', 'cancelled'],
  completed: [],
  cancelled: ['open'],
};

const VALID_PRIORITIES = new Set<WorkPriority>(['critical', 'high', 'medium', 'low']);
const VALID_TASK_STATUSES = new Set<WorkTaskStatus>([
  'open',
  'accepted',
  'in_progress',
  'blocked',
  'waiting',
  'completed',
  'cancelled',
]);

const PRIORITY_SCORE_BASE: Record<WorkPriority, number> = {
  critical: 90,
  high: 70,
  medium: 45,
  low: 20,
};

const TASK_STATUS_LABEL_FA: Record<WorkTaskStatus, string> = {
  open: 'باز',
  accepted: 'پذیرفته‌شده',
  in_progress: 'در حال انجام',
  blocked: 'مسدود / دارای مانع',
  waiting: 'در انتظار',
  completed: 'تکمیل‌شده',
  cancelled: 'لغوشده',
};

const HANDOFF_STATE_LABEL_FA: Record<HandoffActionState, string> = {
  draft: 'پیش‌نویس',
  sent: 'ارسال‌شده',
  received: 'دریافت‌شده',
  accepted: 'پذیرفته‌شده',
  in_progress: 'در حال انجام',
  completed: 'تکمیل‌شده',
  rejected: 'ردشده',
  reassigned: 'واگذارشده',
  returned: 'برگشت‌خورده',
  cancelled: 'لغوشده',
};

const MISSION_STATUS_LABEL_FA: Record<AiMissionStatus, string> = {
  queued: 'در صف',
  running: 'در حال اجرا',
  waiting_approval: 'در انتظار تأیید',
  paused: 'متوقف',
  completed: 'تکمیل‌شده',
  failed: 'خطا در اجرا',
  cancelled: 'لغوشده',
};

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getEffectiveRoleId(db: DatabaseSync, actor: LifecycleActor): {
  roleId: RoleId;
  policy: UserPolicy | null;
} {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  return {
    roleId: policy?.role ?? userRoleToRoleId(actor.role),
    policy,
  };
}

function isPrivilegedRole(roleId: RoleId): boolean {
  return roleId === 'admin' || roleId === 'accountant';
}

function isSensitiveHrEvent(text: string): boolean {
  return /حقوق|دستمزد|payroll|مالیات|tax|بکاپ|backup|سیاست دسترسی|user_policy/i.test(text);
}

function getUsersMap(db: DatabaseSync, businessId: string): Map<string, { id: string; name: string; role: UserRole }> {
  const rows = db
    .prepare('SELECT id, name, role FROM users WHERE business_id = ?')
    .all(businessId) as Array<{ id: string; name: string; role: UserRole }>;
  return new Map(rows.map((r) => [r.id, r]));
}

function getWarehousesMap(db: DatabaseSync, businessId: string): Map<string, { id: string; name: string }> {
  const rows = db
    .prepare('SELECT id, name FROM warehouses WHERE business_id = ?')
    .all(businessId) as Array<{ id: string; name: string }>;
  return new Map(rows.map((r) => [r.id, r]));
}

function getPodsMap(db: DatabaseSync, businessId: string): Map<string, { id: string; nameFa: string; memberUserIds: string[] }> {
  const rows = db
    .prepare('SELECT id, name_fa, member_user_ids_json FROM work_pods WHERE business_id = ?')
    .all(businessId) as Array<{ id: string; name_fa: string; member_user_ids_json: string }>;
  return new Map(
    rows.map((r) => [
      r.id,
      { id: r.id, nameFa: r.name_fa, memberUserIds: safeJsonParse<string[]>(r.member_user_ids_json, []) },
    ])
  );
}

function sanitizeIsoDate(input?: string | null): string | undefined {
  if (!input) return undefined;
  const trimmed = String(input).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  return undefined;
}

export function computeSlaInfo(params: {
  dueDateIso?: string;
  createdAtIso: string;
  isCompleted: boolean;
  policy: UserPolicy | null;
  nowDate?: Date;
}): SlaInfo {
  const now = params.nowDate ?? new Date();
  const today = todayIsoDate();
  const withinShift = params.policy ? isWithinShiftWindow(params.policy.shift, now) : true;
  const waitingHours = Math.max(
    0,
    Math.round((now.getTime() - new Date(params.createdAtIso).getTime()) / 3_600_000)
  );

  if (params.isCompleted) {
    return {
      dueDateIso: params.dueDateIso,
      status: 'completed',
      labelFa: 'تکمیل‌شده',
      waitingHours: 0,
      isEstimate: false,
      timezone: 'Asia/Tehran',
    };
  }

  if (!params.dueDateIso) {
    return {
      status: 'none',
      labelFa: waitingHours > 0 ? `${toPersianDigits(waitingHours)} ساعت در انتظار` : 'بدون موعد',
      waitingHours,
      isEstimate: false,
      timezone: 'Asia/Tehran',
    };
  }

  const due = params.dueDateIso.slice(0, 10);
  const dueMs = new Date(`${due}T17:00:00+03:30`).getTime();
  const diffHours = Math.round((dueMs - now.getTime()) / 3_600_000);

  if (due < today || diffHours < 0) {
    // Respect Asia/Tehran shift policy: don't flag off-shift hours as business overdue if shift policy exists
    if (params.policy && !withinShift && !params.policy.canOverrideAfterHours) {
      return {
        dueDateIso: due,
        status: 'off_hours_paused',
        labelFa: 'خارج از ساعت کاری (SLA متوقف)',
        waitingHours,
        isEstimate: false,
        timezone: 'Asia/Tehran',
      };
    }
    const overdueHours = Math.max(1, Math.abs(diffHours));
    return {
      dueDateIso: due,
      status: 'overdue',
      labelFa: `${toPersianDigits(overdueHours)} ساعت تأخیر`,
      overdueHours,
      waitingHours,
      isEstimate: false,
      timezone: 'Asia/Tehran',
    };
  }

  if (due === today) {
    return {
      dueDateIso: due,
      status: 'due_today',
      labelFa: diffHours > 0 ? `${toPersianDigits(diffHours)} ساعت باقی‌مانده (امروز)` : 'موعد امروز',
      remainingHours: Math.max(0, diffHours),
      waitingHours,
      isEstimate: false,
      timezone: 'Asia/Tehran',
    };
  }

  return {
    dueDateIso: due,
    status: 'on_track',
    labelFa: `${jalaliDateLabel(due)} (${toPersianDigits(Math.max(1, diffHours))} ساعت مانده)`,
    remainingHours: Math.max(1, diffHours),
    waitingHours,
    isEstimate: false,
    timezone: 'Asia/Tehran',
  };
}

function scorePriority(params: {
  priority: WorkPriority;
  sla: SlaInfo;
  sensitive?: boolean;
  amountRial?: number;
  hasDiscrepancy?: boolean;
  assignedToMe?: boolean;
}): { score: number; reasonFa: string } {
  let score = PRIORITY_SCORE_BASE[params.priority];
  const reasons: string[] = [];

  if (params.priority === 'critical') reasons.push('اولویت بحرانی');
  else if (params.priority === 'high') reasons.push('اولویت بالا');

  if (params.sla.status === 'overdue') {
    score += 35;
    reasons.push('گذشته از موعد SLA');
  } else if (params.sla.status === 'due_today') {
    score += 18;
    reasons.push('سررسید امروز');
  }

  if (params.hasDiscrepancy) {
    score += 20;
    reasons.push('مغایرت یا اطمینان پایین داده');
  }
  if (params.sensitive) {
    score += 12;
    reasons.push('عملیات حساس');
  }
  if (typeof params.amountRial === 'number' && params.amountRial >= 50_000_000) {
    score += 15;
    reasons.push('اثر مالی بالا');
  }
  if (params.assignedToMe) {
    score += 8;
    reasons.push('مستقیماً به شما ارجاع شده');
  }

  return {
    score,
    reasonFa: reasons.length > 0 ? reasons.join(' · ') : 'وظیفه استاندارد در جریان عادی',
  };
}

export function upsertNotificationTx(
  db: DatabaseSync,
  params: {
    businessId: string;
    userId?: string | null;
    category: WorkNotification['category'];
    severity: WorkNotification['severity'];
    title: string;
    body: string;
    entityType?: string;
    entityId?: string;
    dedupeKey: string;
  }
): { id: string; created: boolean } {
  const rawDedupeKey = params.dedupeKey.slice(0, 180);
  const recipientPrefix = params.userId ? `user:${params.userId}:` : 'broadcast:';
  const scopedDedupeKey = `${recipientPrefix}${rawDedupeKey.slice(0, Math.max(1, 180 - recipientPrefix.length))}`;
  const existing = db
    .prepare('SELECT id FROM work_notifications WHERE business_id = ? AND dedupe_key = ?')
    .get(params.businessId, scopedDedupeKey) as { id: string } | undefined;
  if (existing) {
    return { id: existing.id, created: false };
  }
  // Preserve idempotency for notifications created before recipient-scoped keys existed.
  const legacyExisting = db
    .prepare('SELECT id FROM work_notifications WHERE business_id = ? AND dedupe_key = ? AND user_id IS ?')
    .get(params.businessId, rawDedupeKey, params.userId ?? null) as { id: string } | undefined;
  if (legacyExisting) {
    return { id: legacyExisting.id, created: false };
  }
  const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO work_notifications (
      id, business_id, user_id, category, severity, title, body,
      entity_type, entity_id, dedupe_key, is_read, created_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    params.businessId,
    params.userId ?? null,
    params.category,
    params.severity,
    params.title.slice(0, 140),
    params.body.slice(0, 500),
    params.entityType ?? null,
    params.entityId ?? null,
    scopedDedupeKey,
    nowIso
  );
  return { id, created: true };
}

function mapTaskRow(
  r: Record<string, unknown>,
  podsMap: Map<string, { id: string; nameFa: string; memberUserIds: string[] }>
): WorkTask {
  const podId = r.pod_id ? String(r.pod_id) : undefined;
  return {
    id: String(r.id),
    businessId: String(r.business_id),
    title: String(r.title),
    description: String(r.description ?? ''),
    creatorId: String(r.creator_id),
    creatorName: String(r.creator_name),
    assigneeId: r.assignee_id ? String(r.assignee_id) : undefined,
    assigneeName: r.assignee_name ? String(r.assignee_name) : undefined,
    podId,
    podName: podId ? podsMap.get(podId)?.nameFa : undefined,
    relatedEntityType: r.related_entity_type ? String(r.related_entity_type) : undefined,
    relatedEntityId: r.related_entity_id ? String(r.related_entity_id) : undefined,
    relatedDocLabel: r.related_doc_label ? String(r.related_doc_label) : undefined,
    scopeWarehouseId: r.scope_warehouse_id ? String(r.scope_warehouse_id) : undefined,
    priority: (VALID_PRIORITIES.has(String(r.priority) as WorkPriority)
      ? String(r.priority)
      : 'medium') as WorkPriority,
    sensitive: Number(r.sensitive) === 1,
    dueDateIso: r.due_date_iso ? String(r.due_date_iso) : undefined,
    slaDueIso: r.sla_due_iso ? String(r.sla_due_iso) : undefined,
    status: (VALID_TASK_STATUSES.has(String(r.status) as WorkTaskStatus)
      ? String(r.status)
      : 'open') as WorkTaskStatus,
    estimatedHours: typeof r.estimated_hours === 'number' ? r.estimated_hours : undefined,
    completedAtIso: r.completed_at_iso ? String(r.completed_at_iso) : undefined,
    dependencyIds: safeJsonParse<string[]>(r.dependency_ids_json as string, []),
    attachmentRefs: safeJsonParse<string[]>(r.attachment_refs_json as string, []),
    comments: safeJsonParse(r.comments_json as string, []),
    history: safeJsonParse<HistoryEvent[]>(r.history_json as string, []),
    createdAtIso: String(r.created_at_iso),
    updatedAtIso: String(r.updated_at_iso),
  };
}

function isPayrollRelatedTask(task: WorkTask): boolean {
  return (
    task.relatedEntityType === 'payroll_run' ||
    isSensitiveHrEvent(`${task.title} ${task.description} ${task.relatedDocLabel ?? ''}`)
  );
}

function isFinanceOrAuditTask(task: WorkTask): boolean {
  if (
    task.relatedEntityType &&
    ['invoice', 'check', 'settlement', 'bank_statement', 'journal', 'expense', 'purchase_order', 'three_way_match'].includes(
      task.relatedEntityType
    )
  ) {
    return true;
  }
  return /فاکتور|حسابداری|سند|بانک|چک|تسویه|مغایرت|مالیات|بستانکار|بدهکار|invoice|ledger|bank|check/i.test(
    `${task.title} ${task.description} ${task.relatedDocLabel ?? ''}`
  );
}

export function canViewTask(
  task: WorkTask,
  actor: LifecycleActor,
  roleId: RoleId,
  policy: UserPolicy | null,
  memberPodIds?: ReadonlySet<string>
): boolean {
  if (task.businessId !== actor.businessId) return false;
  if (policy && !policy.active) return false;

  // 1. Sensitive & payroll checks run BEFORE creator/assignee shortcuts
  if (isPayrollRelatedTask(task) && !hasPayrollAccess(roleId, policy)) {
    return false;
  }
  if (task.sensitive && roleId !== 'admin' && roleId !== 'hr' && roleId !== 'accountant') {
    return false;
  }

  // 2. Strict fail-closed warehouse scope check (empty allowedWarehouseIds = ZERO warehouse tasks!)
  if (
    task.scopeWarehouseId &&
    roleId !== 'admin' &&
    roleId !== 'accountant'
  ) {
    const whScope = roleId === 'hr' || roleId === 'restricted' ? 'none' : 'explicit_only';
    const allowed = isWarehouseAllowedFailClosed(
      whScope,
      policy?.allowedWarehouseIds ?? [],
      task.scopeWarehouseId
    );
    if (!allowed) return false;
  }

  // 3. Admin/Owner sees all business tasks
  if (roleId === 'admin' || actor.role === 'owner') return true;

  // 4. Direct involvement (creator or assignee)
  if (task.creatorId === actor.userId || task.assigneeId === actor.userId) return true;

  // 5. Explicit Work Pod membership (never leak unassigned tasks globally!)
  if (task.podId && memberPodIds?.has(task.podId)) return true;

  // 6. Scoped departmental visibility (accountant ONLY finance/audit tasks, HR ONLY HR/payroll tasks)
  if (roleId === 'accountant' && isFinanceOrAuditTask(task)) return true;
  if (roleId === 'hr' && isPayrollRelatedTask(task)) return true;

  // Unassigned tasks outside actor's pod/department are NOT globally visible (BERIS 3.0 B2/B11)
  return false;
}

export function canActOnTask(
  task: WorkTask,
  actor: LifecycleActor,
  roleId: RoleId,
  policy: UserPolicy | null,
  params: { nextStatus: WorkTaskStatus; reassigning?: boolean }
): boolean {
  if (!canViewTask(task, actor, roleId, policy)) return false;
  if (roleId === 'admin') return true;
  if (isPayrollRelatedTask(task) && !hasPayrollAccess(roleId, policy)) return false;
  if (params.reassigning) {
    return (
      roleId === 'accountant' ||
      (roleId === 'hr' && isPayrollRelatedTask(task)) ||
      task.creatorId === actor.userId ||
      task.assigneeId === actor.userId
    );
  }
  if (params.nextStatus === 'cancelled') {
    return (
      roleId === 'accountant' ||
      (roleId === 'hr' && isPayrollRelatedTask(task)) ||
      task.creatorId === actor.userId
    );
  }
  if (task.assigneeId && task.assigneeId !== actor.userId && task.creatorId !== actor.userId) {
    return roleId === 'accountant' || (roleId === 'hr' && isPayrollRelatedTask(task));
  }
  return true;
}

function getActorMemberPodIds(
  podsMap: Map<string, { id: string; nameFa: string; memberUserIds: string[] }>,
  userId: string
): Set<string> {
  const set = new Set<string>();
  for (const pod of podsMap.values()) {
    if (pod.memberUserIds.includes(userId)) set.add(pod.id);
  }
  return set;
}

export function listWorkTasks(
  db: DatabaseSync,
  actor: LifecycleActor
): WorkTask[] {
  const { roleId, policy } = getEffectiveRoleId(db, actor);
  const podsMap = getPodsMap(db, actor.businessId);
  const memberPodIds = getActorMemberPodIds(podsMap, actor.userId);
  const rows = db
    .prepare('SELECT * FROM work_tasks WHERE business_id = ? ORDER BY updated_at_iso DESC LIMIT 500')
    .all(actor.businessId) as Array<Record<string, unknown>>;
  return rows
    .map((r) => mapTaskRow(r, podsMap))
    .filter((t) => canViewTask(t, actor, roleId, policy, memberPodIds));
}

export function createWorkTaskTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  input: {
    title: string;
    description?: string;
    assigneeId?: string;
    podId?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    relatedDocLabel?: string;
    scopeWarehouseId?: string;
    priority?: WorkPriority;
    sensitive?: boolean;
    dueDateIso?: string;
    estimatedHours?: number;
  }
): { task: WorkTask } {
  return runInTransaction(db, () => {
    const title = String(input.title || '').trim();
    if (title.length < 2) {
      throw new HttpServiceError(400, 'عنوان وظیفه حداقل باید ۲ کاراکتر باشد.');
    }

    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }

    const isPayrollTask =
      input.relatedEntityType === 'payroll_run' ||
      isSensitiveHrEvent(`${title} ${input.description ?? ''} ${input.relatedDocLabel ?? ''}`);
    if (isPayrollTask && !hasPayrollAccess(roleId, policy)) {
      throw new HttpServiceError(403, 'مجوز ایجاد وظیفه مرتبط با حقوق و دستمزد را ندارید.');
    }

    const scopeWarehouseId = input.scopeWarehouseId ? String(input.scopeWarehouseId).trim() : undefined;
    if (
      scopeWarehouseId &&
      !isPrivilegedRole(roleId)
    ) {
      const whScope = roleId === 'hr' || roleId === 'restricted' ? 'none' : 'explicit_only';
      if (!isWarehouseAllowedFailClosed(whScope, policy?.allowedWarehouseIds ?? [], scopeWarehouseId)) {
        throw new HttpServiceError(403, 'ایجاد وظیفه برای انبار خارج از محدوده مجاز نیست.');
      }
    }

    const usersMap = getUsersMap(db, actor.businessId);
    let assigneeId: string | undefined;
    let assigneeName: string | undefined;
    if (input.assigneeId && String(input.assigneeId).trim()) {
      const target = usersMap.get(String(input.assigneeId).trim());
      if (!target) {
        throw new HttpServiceError(400, 'مسئول انتخاب‌شده در این کسب‌وکار یافت نشد.');
      }
      assigneeId = target.id;
      assigneeName = target.name;
    }

    const podsMap = getPodsMap(db, actor.businessId);
    const podId = input.podId && podsMap.has(String(input.podId)) ? String(input.podId) : undefined;
    const priority: WorkPriority =
      input.priority && VALID_PRIORITIES.has(input.priority) ? input.priority : 'medium';
    const dueDateIso = sanitizeIsoDate(input.dueDateIso);
    const nowIso = new Date().toISOString();
    const id = `tsk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const history: HistoryEvent[] = [
      {
        atIso: nowIso,
        actorId: actor.userId,
        actorName: actor.name,
        action: 'ایجاد وظیفه',
        toState: 'open',
      },
    ];

    db.prepare(
      `INSERT INTO work_tasks (
        id, business_id, title, description, creator_id, creator_name,
        assignee_id, assignee_name, pod_id, related_entity_type, related_entity_id,
        related_doc_label, scope_warehouse_id, priority, sensitive, due_date_iso,
        sla_due_iso, status, estimated_hours, completed_at_iso, dependency_ids_json,
        attachment_refs_json, comments_json, history_json, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL, '[]', '[]', '[]', ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      title.slice(0, 140),
      String(input.description ?? '').trim().slice(0, 1500),
      actor.userId,
      actor.name,
      assigneeId ?? null,
      assigneeName ?? null,
      podId ?? null,
      input.relatedEntityType ? String(input.relatedEntityType).slice(0, 60) : null,
      input.relatedEntityId ? String(input.relatedEntityId).slice(0, 100) : null,
      input.relatedDocLabel ? String(input.relatedDocLabel).slice(0, 140) : null,
      scopeWarehouseId ?? null,
      priority,
      input.sensitive ? 1 : 0,
      dueDateIso ?? null,
      dueDateIso ?? null,
      typeof input.estimatedHours === 'number' && Number.isFinite(input.estimatedHours) && input.estimatedHours >= 0
        ? input.estimatedHours
        : null,
      JSON.stringify(history),
      nowIso,
      nowIso
    );

    if (assigneeId && assigneeId !== actor.userId) {
      upsertNotificationTx(db, {
        businessId: actor.businessId,
        userId: assigneeId,
        category: 'task',
        severity: priority === 'critical' ? 'critical' : priority === 'high' ? 'warning' : 'info',
        title: 'وظیفه جدید به شما ارجاع شد',
        body: `${actor.name}: «${title.slice(0, 100)}»`,
        entityType: 'work_task',
        entityId: id,
        dedupeKey: `task_assigned:${id}:${assigneeId}`,
      });
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد وظیفه',
      targetType: 'work_task',
      targetId: id,
      summary: `وظیفه «${title}»${assigneeName ? ` برای ${assigneeName}` : ''} ایجاد شد`,
    });

    const row = db
      .prepare('SELECT * FROM work_tasks WHERE id = ? AND business_id = ?')
      .get(id, actor.businessId) as Record<string, unknown>;
    return { task: mapTaskRow(row, podsMap) };
  });
}

export function transitionWorkTaskStatusTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    taskId: string;
    nextStatus: WorkTaskStatus;
    reason?: string;
    assigneeId?: string;
    dueDateIso?: string;
  }
): { task: WorkTask } {
  return runInTransaction(db, () => {
    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }

    const row = db
      .prepare('SELECT * FROM work_tasks WHERE id = ? AND business_id = ?')
      .get(params.taskId, actor.businessId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new HttpServiceError(404, 'وظیفه یافت نشد.');
    }

    const podsMap = getPodsMap(db, actor.businessId);
    const task = mapTaskRow(row, podsMap);

    const isReassigning = Boolean(params.assigneeId && params.assigneeId !== task.assigneeId);
    if (!canViewTask(task, actor, roleId, policy)) {
      throw new HttpServiceError(403, 'دسترسی به این وظیفه خارج از محدوده مجاز شماست.');
    }
    if (!canActOnTask(task, actor, roleId, policy, { nextStatus: params.nextStatus, reassigning: isReassigning })) {
      throw new HttpServiceError(403, 'شما مجوز انجام این تغییر روی این وظیفه را ندارید.');
    }

    if (!VALID_TASK_STATUSES.has(params.nextStatus)) {
      throw new HttpServiceError(400, 'وضعیت درخواستی معتبر نیست.');
    }

    if (params.nextStatus !== task.status) {
      const allowedNext = TASK_TRANSITIONS[task.status] ?? [];
      if (!allowedNext.includes(params.nextStatus)) {
        throw new HttpServiceError(
          400,
          `تغییر وضعیت وظیفه از «${TASK_STATUS_LABEL_FA[task.status]}» به «${TASK_STATUS_LABEL_FA[params.nextStatus]}» مجاز نیست.`
        );
      }
    }

    const reason = params.reason ? String(params.reason).trim().slice(0, 400) : '';
    if (params.nextStatus === 'cancelled' && reason.length < 2) {
      throw new HttpServiceError(400, 'برای لغو وظیفه، ثبت دلیل الزامی است.');
    }
    if (params.nextStatus === 'blocked' && reason.length < 2) {
      throw new HttpServiceError(400, 'برای ثبت وضعیت مسدود، توضیح مانع الزامی است.');
    }

    let nextAssigneeId = task.assigneeId;
    let nextAssigneeName = task.assigneeName;
    if (params.assigneeId && params.assigneeId !== task.assigneeId) {
      const usersMap = getUsersMap(db, actor.businessId);
      const target = usersMap.get(params.assigneeId);
      if (!target) {
        throw new HttpServiceError(400, 'مسئول جدید در این کسب‌وکار یافت نشد.');
      }
      nextAssigneeId = target.id;
      nextAssigneeName = target.name;
    }

    const nextDue = params.dueDateIso !== undefined ? sanitizeIsoDate(params.dueDateIso) : task.dueDateIso;
    const nowIso = new Date().toISOString();
    const completedAtIso = params.nextStatus === 'completed' ? nowIso : task.completedAtIso;

    const historyEvent: HistoryEvent = {
      atIso: nowIso,
      actorId: actor.userId,
      actorName: actor.name,
      action:
        params.nextStatus !== task.status
          ? `تغییر وضعیت به ${TASK_STATUS_LABEL_FA[params.nextStatus]}`
          : 'به‌روزرسانی وظیفه',
      fromState: task.status,
      toState: params.nextStatus,
      reason: reason || undefined,
    };
    const nextHistory = [...task.history, historyEvent];

    db.prepare(
      `UPDATE work_tasks
       SET status = ?, assignee_id = ?, assignee_name = ?, due_date_iso = ?,
           completed_at_iso = ?, history_json = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      params.nextStatus,
      nextAssigneeId ?? null,
      nextAssigneeName ?? null,
      nextDue ?? null,
      completedAtIso ?? null,
      JSON.stringify(nextHistory),
      nowIso,
      task.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تغییر وضعیت وظیفه',
      targetType: 'work_task',
      targetId: task.id,
      summary: `وظیفه «${task.title}»: ${TASK_STATUS_LABEL_FA[task.status]} ← ${TASK_STATUS_LABEL_FA[params.nextStatus]}${reason ? ` (${reason})` : ''}`,
      beforeJson: JSON.stringify({ status: task.status, assigneeId: task.assigneeId }),
      afterJson: JSON.stringify({ status: params.nextStatus, assigneeId: nextAssigneeId, reason }),
    });

    const updated = db
      .prepare('SELECT * FROM work_tasks WHERE id = ? AND business_id = ?')
      .get(task.id, actor.businessId) as Record<string, unknown>;
    return { task: mapTaskRow(updated, podsMap) };
  });
}

function mapHandoffRow(
  r: Record<string, unknown>,
  podsMap: Map<string, { id: string; nameFa: string; memberUserIds: string[] }>,
  usersMap: Map<string, { id: string; name: string; role: UserRole }>
): EnhancedPodHandoff {
  const podId = String(r.pod_id);
  const stage = String(r.stage) as LifecycleStage;
  const rawActionState = String(r.action_state || '');
  const fallbackActionState: HandoffActionState =
    stage === 'posted'
      ? 'completed'
      : stage === 'approved'
        ? 'accepted'
        : stage === 'disputed'
          ? 'rejected'
          : 'sent';
  const actionState = (
    ['draft', 'sent', 'received', 'accepted', 'in_progress', 'completed', 'rejected', 'reassigned', 'returned', 'cancelled'].includes(rawActionState)
      ? rawActionState
      : fallbackActionState
  ) as HandoffActionState;
  const createdById = String(r.created_by_user_id);
  const assignedToId = r.assigned_to_user_id ? String(r.assigned_to_user_id) : undefined;
  return {
    id: String(r.id),
    podId,
    podName: podsMap.get(podId)?.nameFa ?? podId,
    kind: String(r.kind) as PodHandoffItem['kind'],
    titleFa: String(r.title_fa),
    stage,
    actionState,
    createdByUserId: createdById,
    creatorName: usersMap.get(createdById)?.name ?? createdById,
    assignedToUserId: assignedToId,
    assigneeName: assignedToId ? usersMap.get(assignedToId)?.name ?? assignedToId : undefined,
    amountRial: typeof r.amount_rial === 'number' ? r.amount_rial : undefined,
    trace: safeJsonParse<DocumentSourceTrace>(r.trace_json as string, {
      sourceType: 'pod_handoff',
      sourceId: String(r.id),
      extractedAtJalali: String(r.created_at_jalali || ''),
    }),
    lowConfidenceFields: safeJsonParse<string[]>(r.low_confidence_fields_json as string, []),
    createdAtJalali: String(r.created_at_jalali),
    updatedAtJalali: String(r.updated_at_jalali),
    priority: (VALID_PRIORITIES.has(String(r.priority) as WorkPriority)
      ? String(r.priority)
      : 'medium') as WorkPriority,
    dueDateIso: r.due_date_iso ? String(r.due_date_iso) : undefined,
    reasonText: r.reason_text ? String(r.reason_text) : undefined,
    contextNote: r.context_note ? String(r.context_note) : undefined,
    relatedTaskId: r.related_task_id ? String(r.related_task_id) : undefined,
    relatedEntityType: r.related_entity_type ? String(r.related_entity_type) : undefined,
    relatedEntityId: r.related_entity_id ? String(r.related_entity_id) : undefined,
    history: safeJsonParse<HistoryEvent[]>(r.status_history_json as string, []),
    acceptedAtIso: r.accepted_at_iso ? String(r.accepted_at_iso) : undefined,
    completedAtIso: r.completed_at_iso ? String(r.completed_at_iso) : undefined,
    createdAtIso: String(r.created_at),
    updatedAtIso: String(r.updated_at),
  };
}

function canAccessHandoff(
  item: EnhancedPodHandoff,
  actor: LifecycleActor,
  roleId: RoleId,
  podsMap: Map<string, { id: string; nameFa: string; memberUserIds: string[] }>
): boolean {
  if (roleId === 'admin' || actor.role === 'owner') return true;
  if (item.createdByUserId === actor.userId || item.assignedToUserId === actor.userId) return true;
  const pod = podsMap.get(item.podId);
  return Boolean(pod?.memberUserIds.includes(actor.userId));
}

export function listEnhancedHandoffs(db: DatabaseSync, actor: LifecycleActor): EnhancedPodHandoff[] {
  const { roleId } = getEffectiveRoleId(db, actor);
  const podsMap = getPodsMap(db, actor.businessId);
  const usersMap = getUsersMap(db, actor.businessId);
  const rows = db
    .prepare('SELECT * FROM pod_handoff_items WHERE business_id = ? ORDER BY updated_at DESC LIMIT 300')
    .all(actor.businessId) as Array<Record<string, unknown>>;
  return rows
    .map((r) => mapHandoffRow(r, podsMap, usersMap))
    .filter((h) => canAccessHandoff(h, actor, roleId, podsMap));
}

export function actOnHandoffTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    itemId: string;
    operation: HandoffOperation;
    reason?: string;
    targetUserId?: string;
  }
): { handoff: EnhancedPodHandoff } {
  return runInTransaction(db, () => {
    // 1. Verify active user policy
    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }

    // 2. Verify operation exists in official transition matrix
    const rule = HANDOFF_OPERATION_TRANSITIONS[params.operation];
    if (!rule) {
      throw new HttpServiceError(400, 'عملیات تحویل کار معتبر نیست.');
    }

    // 3. Load handoff inside actor's business
    const row = db
      .prepare('SELECT * FROM pod_handoff_items WHERE id = ? AND business_id = ?')
      .get(params.itemId, actor.businessId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new HttpServiceError(404, 'مورد تحویل کار یافت نشد.');
    }

    const podsMap = getPodsMap(db, actor.businessId);
    const usersMap = getUsersMap(db, actor.businessId);
    const current = mapHandoffRow(row, podsMap, usersMap);

    // 4. Verify pod membership / assignment / privileged role
    if (!canAccessHandoff(current, actor, roleId, podsMap)) {
      throw new HttpServiceError(403, 'شما مجاز به اقدام روی این تحویل کار نیستید.');
    }

    // 5. Enforce strict canonical state transition matrix
    if (!rule.allowedFrom.includes(current.actionState)) {
      throw new HttpServiceError(
        409,
        `اجرای عملیات «${params.operation}» در وضعیت «${HANDOFF_STATE_LABEL_FA[current.actionState]}» مجاز نیست.`
      );
    }

    // 6. Enforce mandatory reason when required by operation
    const reason = params.reason ? String(params.reason).trim().slice(0, 400) : '';
    if (rule.requiresReason && reason.length < 2) {
      throw new HttpServiceError(400, 'برای این عملیات تحویل کار، ثبت دلیل الزامی است.');
    }

    // 7. Enforce policy approval limit / shift on final completion for financial handoffs
    const amountRial = current.amountRial ?? 0;
    if (params.operation === 'complete' && amountRial > 0 && policy) {
      const evalRes = evaluateUserPolicyAction({
        policy,
        amountRial,
        action: 'approve_posting',
      });
      if (!evalRes.allowed) {
        throw new HttpServiceError(403, evalRes.reasonFa || 'خارج از سقف تأیید مجاز.');
      }
    }

    // 8. Segregation of Duties on high-value completion
    if (
      params.operation === 'complete' &&
      current.createdByUserId === actor.userId &&
      roleId !== 'admin' &&
      amountRial >= 50_000_000
    ) {
      throw new HttpServiceError(403, 'تفکیک وظایف: تحویل‌دهنده مجاز به تکمیل نهایی مبلغ بالا نیست.');
    }

    // 9. Derive next canonical state and deterministic stage (single source of truth)
    const nextState: HandoffActionState = rule.nextState;
    const nextStage: LifecycleStage = deriveStageFromHandoffState(nextState);
    let nextAssignee = current.assignedToUserId;
    const nowIso = new Date().toISOString();
    let acceptedAtIso = current.acceptedAtIso;
    let completedAtIso = current.completedAtIso;

    if (params.operation === 'accept') {
      acceptedAtIso = nowIso;
    } else if (params.operation === 'return') {
      nextAssignee = current.createdByUserId;
    } else if (params.operation === 'reassign') {
      if (!params.targetUserId || !usersMap.has(params.targetUserId)) {
        throw new HttpServiceError(400, 'کاربر مقصد معتبر در این کسب‌وکار انتخاب نشده است.');
      }
      nextAssignee = params.targetUserId;
    } else if (params.operation === 'complete') {
      completedAtIso = nowIso;
    }

    // 10. Persist atomic update + structured history event
    const updatedJalali = jalaliDateLabel(todayIsoDate());
    const historyEvent: HistoryEvent = {
      atIso: nowIso,
      actorId: actor.userId,
      actorName: actor.name,
      action: `${HANDOFF_STATE_LABEL_FA[nextState]} (${params.operation})`,
      fromState: current.actionState,
      toState: nextState,
      reason: reason || undefined,
    };
    const nextHistory = [...current.history, historyEvent];

    db.prepare(
      `UPDATE pod_handoff_items
       SET stage = ?, action_state = ?, assigned_to_user_id = ?, reason_text = ?,
           status_history_json = ?, accepted_at_iso = ?, completed_at_iso = ?,
           updated_at_jalali = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      nextStage,
      nextState,
      nextAssignee ?? null,
      reason || current.reasonText || null,
      JSON.stringify(nextHistory),
      acceptedAtIso ?? null,
      completedAtIso ?? null,
      updatedJalali,
      nowIso,
      current.id,
      actor.businessId
    );
    db.prepare('UPDATE work_pods SET updated_at = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      current.podId,
      actor.businessId
    );

    // 11. Notify recipient when assigned to another user
    if (nextAssignee && nextAssignee !== actor.userId) {
      upsertNotificationTx(db, {
        businessId: actor.businessId,
        userId: nextAssignee,
        category: 'handoff',
        severity: nextState === 'rejected' ? 'warning' : 'info',
        title: `به‌روزرسانی تحویل کار (${HANDOFF_STATE_LABEL_FA[nextState]})`,
        body: `${actor.name}: «${current.titleFa}»`,
        entityType: 'pod_handoff',
        entityId: current.id,
        dedupeKey: `handoff:${current.id}:${nextState}:${nextAssignee}:${nowIso.slice(0, 13)}`,
      });
    }

    // 12. Audit log with full before/after stage and state
    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: `تحویل کار: ${HANDOFF_STATE_LABEL_FA[nextState]}`,
      targetType: 'pod_handoff',
      targetId: current.id,
      summary: `«${current.titleFa}» ← ${HANDOFF_STATE_LABEL_FA[nextState]}${reason ? ` (${reason})` : ''}`,
      beforeJson: JSON.stringify({
        operation: params.operation,
        actionState: current.actionState,
        stage: current.stage,
        assignedTo: current.assignedToUserId,
      }),
      afterJson: JSON.stringify({
        operation: params.operation,
        actionState: nextState,
        stage: nextStage,
        assignedTo: nextAssignee,
        reason,
      }),
    });

    const refreshed = db
      .prepare('SELECT * FROM pod_handoff_items WHERE id = ? AND business_id = ?')
      .get(current.id, actor.businessId) as Record<string, unknown>;
    return { handoff: mapHandoffRow(refreshed, podsMap, usersMap) };
  });
}

export function listWorkApprovals(db: DatabaseSync, actor: LifecycleActor): WorkApprovalItem[] {
  const { roleId, policy } = getEffectiveRoleId(db, actor);
  const usersMap = getUsersMap(db, actor.businessId);
  const podsMap = getPodsMap(db, actor.businessId);
  const withinShift = policy ? isWithinShiftWindow(policy.shift) : true;
  const list: WorkApprovalItem[] = [];

  // 1. Draft invoices (canonical owner: invoices)
  if (roleId !== 'warehouse' && roleId !== 'hr') {
    const draftRows = db
      .prepare("SELECT data_json, status FROM invoices WHERE business_id = ? AND status = 'draft' ORDER BY created_at DESC LIMIT 100")
      .all(actor.businessId) as Array<{ data_json: string; status: string }>;
    for (const r of draftRows) {
      const inv = safeJsonParse<InvoiceRecord | null>(r.data_json, null);
      if (!inv || inv.status !== 'draft') continue;
      const evalRes = policy
        ? evaluateUserPolicyAction({
            policy,
            amountRial: inv.grandTotalRial,
            warehouseId: inv.warehouseId,
            action: 'approve_posting',
          })
        : { allowed: isPrivilegedRole(roleId), requiresSecondApprover: false };
      const isSelf = inv.createdBy === actor.userId;
      const selfBlocked =
        isSelf &&
        roleId !== 'admin' &&
        (evalRes.requiresSecondApprover || inv.grandTotalRial >= 50_000_000);
      const canApprove = Boolean(evalRes.allowed && !selfBlocked && (isPrivilegedRole(roleId) || roleId === 'sales'));
      const blockedReasonFa = selfBlocked
        ? 'تفکیک وظایف: ایجادکننده سند مجاز به تأیید خود سند با مبلغ بالا نیست.'
        : !evalRes.allowed
          ? evalRes.reasonFa
          : undefined;
      const requesterName = usersMap.get(inv.createdBy)?.name ?? inv.createdBy;
      list.push({
        id: `draft_invoice:${inv.id}`,
        domainKind: 'draft_invoice',
        entityId: inv.id,
        title: `تأیید فاکتور ${inv.number} · ${inv.partyName}`,
        subtitle: inv.type === 'purchase' ? 'پیش‌نویس خرید' : inv.type === 'sale' ? 'پیش‌نویس فروش' : 'پیش‌نویس مرجوعی',
        requesterId: inv.createdBy,
        requesterName,
        whyAssignedFa: isPrivilegedRole(roleId)
          ? 'تأیید نهایی اسناد پیش‌نویس پیش از ثبت در دفتر کل'
          : 'مرتبط با محدوده فعالیت شما',
        amountRial: inv.grandTotalRial,
        impactSummaryFa:
          inv.type === 'purchase'
            ? `خروج وجه / افزایش بدهی به مبلغ ${formatToman(inv.grandTotalRial)}`
            : `افزایش درآمد / مطالبات به مبلغ ${formatToman(inv.grandTotalRial)}`,
        policyCompatible: evalRes.allowed && !selfBlocked,
        policyNoteFa: blockedReasonFa ?? (withinShift ? 'سازگار با سیاست و شیفت فعال' : 'خارج از ساعت شیفت'),
        hasDiscrepancy: inv.grandTotalRial <= 0,
        onApproveEffectFa: 'سند از draft به confirmed منتقل و سند حسابداری + حرکت انبار به‌صورت اتمیک ثبت می‌شود.',
        onRejectEffectFa: 'پیش‌نویس با ثبت دلیل در تاریخچه ممیزی باقی می‌ماند یا از مسیر اسناد لغو می‌شود.',
        canApprove,
        blockedReasonFa,
        isSelfApprovalBlocked: selfBlocked,
        requiresSecondApprover: evalRes.requiresSecondApprover,
        documentStage: 'draft',
        scopeWarehouseId: inv.warehouseId,
        createdAtIso: inv.createdAt,
        dueDateIso: inv.dueDateIso,
        priority: inv.grandTotalRial >= 50_000_000 || !evalRes.allowed ? 'high' : 'medium',
      });
    }
  }

  // 2. Pending OCR review items (canonical owner: review_queue)
  if (roleId !== 'hr') {
    const ocrRows = db
      .prepare("SELECT data_json, status, verified_fields_json FROM review_queue WHERE business_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 80")
      .all(actor.businessId) as Array<{ data_json: string; status: string; verified_fields_json?: string | null }>;
    for (const r of ocrRows) {
      const item = safeJsonParse<OcrReviewItem | null>(r.data_json, null);
      if (!item || item.status !== 'pending') continue;
      const verified = safeJsonParse<string[]>(r.verified_fields_json, item.verifiedFields ?? []);
      const draft = buildOcrDocumentDraft(item, verified);
      const locked = draft.requiresManualLock;
      list.push({
        id: `ocr_review:${item.id}`,
        domainKind: 'ocr_review',
        entityId: item.id,
        title: `بازبینی سند OCR: ${item.title}`,
        subtitle: item.partyName || 'طرف‌حساب نامشخص',
        requesterId: 'system_ocr',
        requesterName: item.providerName || 'استخراج OCR',
        whyAssignedFa: locked
          ? 'فیلد با اطمینان پایین وجود دارد و تا بازبینی دستی قفل است'
          : 'اسکن آماده بررسی و انتقال به مرحله بعد',
        amountRial: draft.totalAmountRial.value,
        impactSummaryFa: `مبلغ استخراج‌شده: ${formatToman(draft.totalAmountRial.value)}`,
        policyCompatible: !locked,
        policyNoteFa: locked ? 'نیازمند تأیید دستی فیلدهای کم‌اطمینان پیش از ثبت' : 'فیلدها تأیید شده است',
        hasDiscrepancy: locked,
        onApproveEffectFa: 'سند وارد جریان بررسی/تأیید نهایی می‌شود؛ هیچ ثبت مستقیم بدون کنترل رخ نمی‌دهد.',
        onRejectEffectFa: 'آیتم با ثبت دلیل در صف بازبینی رد می‌شود.',
        canApprove: !locked && (isPrivilegedRole(roleId) || roleId === 'buyer' || roleId === 'sales'),
        blockedReasonFa: locked
          ? 'فیلد کم‌اطمینان OCR باید ابتدا در بخش بازبینی OCR تأیید دستی شود.'
          : !isPrivilegedRole(roleId) && roleId !== 'buyer' && roleId !== 'sales'
            ? 'نقش فعلی مجوز تأیید سند OCR را ندارد.'
            : undefined,
        isSelfApprovalBlocked: false,
        requiresSecondApprover: false,
        documentStage: 'pending',
        createdAtIso: item.createdAt,
        dueDateIso: item.dueDateIso,
        priority: locked ? 'high' : 'medium',
      });
    }
  }

  // 3. Work Pod handoffs needing approval (canonical owner: pod_handoff_items)
  const handoffRows = db
    .prepare(
      "SELECT * FROM pod_handoff_items WHERE business_id = ? AND stage IN ('needs_review', 'handed_off', 'approved', 'disputed') ORDER BY updated_at DESC LIMIT 80"
    )
    .all(actor.businessId) as Array<Record<string, unknown>>;
  for (const r of handoffRows) {
    const h = mapHandoffRow(r, podsMap, usersMap);
    if (!canAccessHandoff(h, actor, roleId, podsMap)) continue;
    const isSelf = h.createdByUserId === actor.userId;
    const selfBlocked = isSelf && roleId !== 'admin' && (h.amountRial ?? 0) >= 50_000_000;
    const evalRes = policy
      ? evaluateUserPolicyAction({
          policy,
          amountRial: h.amountRial ?? 0,
          action: 'approve_posting',
        })
      : { allowed: true, requiresSecondApprover: false };
    const canApprove = Boolean(!selfBlocked && evalRes.allowed && (isPrivilegedRole(roleId) || h.assignedToUserId === actor.userId));
    list.push({
      id: `pod_handoff:${h.id}`,
      domainKind: 'pod_handoff',
      entityId: h.id,
      title: h.titleFa,
      subtitle: `${h.podName} · ${HANDOFF_STATE_LABEL_FA[h.actionState]}`,
      requesterId: h.createdByUserId,
      requesterName: h.creatorName,
      whyAssignedFa:
        h.assignedToUserId === actor.userId
          ? 'مستقیماً به شما در اتاق همکاری تحویل شده است'
          : `ارجاع فعال در اتاق همکاری «${h.podName}»`,
      amountRial: h.amountRial,
      impactSummaryFa: h.amountRial ? formatToman(h.amountRial) : 'کنترل و تطبیق عملیاتی بدون تغییر مستقیم دفتر کل',
      policyCompatible: evalRes.allowed && !selfBlocked,
      policyNoteFa: selfBlocked
        ? 'تفکیک وظایف: تحویل‌دهنده مجاز به تأیید نهایی نیست.'
        : !evalRes.allowed
          ? evalRes.reasonFa ?? 'محدودیت سیاست'
          : 'در محدوده اختیار فعال',
      hasDiscrepancy: h.stage === 'disputed' || h.lowConfidenceFields.length > 0,
      onApproveEffectFa: 'وضعیت ارجاع به مرحله بعدی چرخه کار منتقل و تاریخچه ممیزی ثبت می‌شود.',
      onRejectEffectFa: 'ارجاع با دلیل به وضعیت اختلاف/مغایرت (disputed) منتقل می‌شود.',
      canApprove,
      blockedReasonFa: selfBlocked
        ? 'تفکیک وظایف: تحویل‌دهنده نمی‌تواند ارجاع مبلغ بالا را تأیید کند.'
        : !evalRes.allowed
          ? evalRes.reasonFa
          : undefined,
      isSelfApprovalBlocked: selfBlocked,
      requiresSecondApprover: evalRes.requiresSecondApprover,
      documentStage: h.stage,
      createdAtIso: h.createdAtIso,
      dueDateIso: h.dueDateIso,
      priority: h.stage === 'disputed' ? 'critical' : h.priority,
    });
  }

  // 4. Payroll runs awaiting approval (STRICT: admin, hr, or accountant WITH explicit canAccessPayroll)
  if (hasPayrollAccess(roleId, policy)) {
    const prRows = db
      .prepare("SELECT * FROM payroll_runs WHERE business_id = ? AND status IN ('draft', 'accountant_review', 'approved') ORDER BY created_at DESC LIMIT 30")
      .all(actor.businessId) as Array<{
      id: string;
      period_jalali: string;
      status: PayrollRun['status'];
      lines_json: string;
      created_by: string;
      created_at: string;
    }>;
    for (const r of prRows) {
      const lines = safeJsonParse<Array<{ netPayableRial: number }>>(r.lines_json, []);
      const totalNet = lines.reduce((sum, l) => sum + (l.netPayableRial || 0), 0);
      const isSelf = r.created_by === actor.userId;
      const selfBlocked = isSelf && roleId !== 'admin' && r.status === 'accountant_review';
      const canApprove = (roleId === 'admin' || roleId === 'accountant') && !selfBlocked;
      list.push({
        id: `payroll_run:${r.id}`,
        domainKind: 'payroll_run',
        entityId: r.id,
        title: `تأیید لیست حقوق ${r.period_jalali}`,
        subtitle: `${toPersianDigits(lines.length)} پرسنل · ${r.status}`,
        requesterId: r.created_by,
        requesterName: usersMap.get(r.created_by)?.name ?? r.created_by,
        whyAssignedFa: 'تأیید حقوق و دستمزد فقط در اختیار مدیر یا حسابدار است',
        amountRial: totalNet,
        impactSummaryFa: `جمع خالص پرداختی: ${formatToman(totalNet)}`,
        policyCompatible: canApprove,
        policyNoteFa: selfBlocked ? 'ایجادکننده مجاز به تأیید نهایی حقوق نیست.' : 'کنترل دوامضایی مالی',
        hasDiscrepancy: totalNet <= 0,
        onApproveEffectFa: 'لیست حقوق به مرحله بعدی چرخه تأیید منتقل می‌شود.',
        onRejectEffectFa: 'لیست حقوق برای اصلاح به پیش‌نویس برگردانده می‌شود.',
        canApprove,
        blockedReasonFa: selfBlocked
          ? 'تفکیک وظایف: ایجادکننده لیست حقوق نمی‌تواند تأیید نهایی کند.'
          : !canApprove
            ? 'فقط مدیر یا حسابدار مجاز به تأیید لیست حقوق است.'
            : undefined,
        isSelfApprovalBlocked: selfBlocked,
        requiresSecondApprover: true,
        documentStage: r.status === 'approved' ? 'approved' : r.status === 'accountant_review' ? 'accountant_review' : 'draft',
        createdAtIso: r.created_at,
        priority: 'high',
      });
    }
  }

  return list;
}

export function decideApprovalTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    domainKind: ApprovalDomainKind;
    entityId: string;
    decision: 'approve' | 'reject' | 'request_changes';
    reason?: string;
  }
): { ok: boolean; statusMessage: string; newStage?: string } {
  return runInTransaction(db, () => {
    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }

    const reason = params.reason ? String(params.reason).trim().slice(0, 400) : '';
    if ((params.decision === 'reject' || params.decision === 'request_changes') && reason.length < 2) {
      throw new HttpServiceError(
        400,
        params.decision === 'reject'
          ? 'برای رد درخواست، ثبت دلیل الزامی است.'
          : 'برای درخواست اصلاح، مشخص کردن موارد نیازمند اصلاح الزامی است.'
      );
    }

    // Re-validate live state against backend authority before mutating any domain entity
    if (params.domainKind === 'draft_invoice') {
      const invRow = db
        .prepare('SELECT data_json, status FROM invoices WHERE id = ? AND business_id = ?')
        .get(params.entityId, actor.businessId) as { data_json: string; status: string } | undefined;
      if (!invRow) throw new HttpServiceError(404, 'پیش‌نویس فاکتور یافت نشد.');
      if (invRow.status !== 'draft') {
        throw new HttpServiceError(409, 'این سند قبلاً تأیید یا تغییر وضعیت یافته است.');
      }
      const inv = safeJsonParse<InvoiceRecord | null>(invRow.data_json, null);
      if (!inv) throw new HttpServiceError(500, 'داده فاکتور معتبر نیست.');

      if (roleId === 'warehouse' || roleId === 'hr') {
        throw new HttpServiceError(403, 'نقش شما مجاز به تأیید فاکتور مالی نیست.');
      }

      if (params.decision === 'approve') {
        const evalRes = policy
          ? evaluateUserPolicyAction({
              policy,
              amountRial: inv.grandTotalRial,
              warehouseId: inv.warehouseId,
              action: 'approve_posting',
            })
          : { allowed: isPrivilegedRole(roleId), requiresSecondApprover: false };
        if (!evalRes.allowed) {
          throw new HttpServiceError(403, evalRes.reasonFa || 'خارج از محدوده اختیار تأیید.');
        }
        if (
          inv.createdBy === actor.userId &&
          roleId !== 'admin' &&
          (evalRes.requiresSecondApprover || inv.grandTotalRial >= 50_000_000)
        ) {
          throw new HttpServiceError(403, 'تفکیک وظایف: تأیید سند مبلغ بالا توسط خود ایجادکننده مجاز نیست.');
        }
        confirmDraftInvoiceTx(db, { actor, invoiceId: params.entityId });
        return { ok: true, statusMessage: 'فاکتور با موفقیت تأیید و ثبت قطعی شد.', newStage: 'confirmed' };
      }

      insertAuditLogRow(db, {
        businessId: actor.businessId,
        userId: actor.userId,
        userName: actor.name,
        userRole: actor.role,
        action: params.decision === 'reject' ? 'رد درخواست تأیید فاکتور' : 'درخواست اصلاح فاکتور',
        targetType: 'invoice',
        targetId: params.entityId,
        summary: `${inv.number}: ${reason}`,
      });
      return {
        ok: true,
        statusMessage:
          params.decision === 'reject' ? 'رد درخواست در لاگ ممیزی ثبت شد.' : 'درخواست اصلاح ثبت شد.',
        newStage: 'draft',
      };
    }

    if (params.domainKind === 'pod_handoff') {
      const hRow = db
        .prepare('SELECT * FROM pod_handoff_items WHERE id = ? AND business_id = ?')
        .get(params.entityId, actor.businessId) as Record<string, unknown> | undefined;
      if (!hRow) throw new HttpServiceError(404, 'مورد تحویل کار یافت نشد.');
      const currentStage = String(hRow.stage) as LifecycleStage;
      const currentState = (String(hRow.action_state || '') ||
        deriveDefaultHandoffStateFromStage(currentStage)) as HandoffActionState;

      if (params.decision === 'approve') {
        if (currentState === 'completed' || currentState === 'cancelled') {
          throw new HttpServiceError(409, 'این تحویل کار قبلاً نهایی یا لغو شده است.');
        }
        const op: HandoffOperation =
          currentState === 'accepted' || currentState === 'in_progress' ? 'complete' : 'accept';
        const { handoff } = actOnHandoffTx(db, actor, {
          itemId: params.entityId,
          operation: op,
          reason: reason || undefined,
        });
        return {
          ok: true,
          statusMessage:
            op === 'complete'
              ? 'تحویل کار تأیید و تکمیل نهایی شد.'
              : 'تحویل کار پذیرفته و تأیید شد.',
          newStage: handoff.stage,
        };
      }

      const { handoff } = actOnHandoffTx(db, actor, {
        itemId: params.entityId,
        operation: params.decision === 'reject' ? 'reject' : 'return',
        reason,
      });
      return {
        ok: true,
        statusMessage:
          params.decision === 'reject' ? 'ارجاع رد و به وضعیت مغایرت منتقل شد.' : 'برای اصلاح برگشت داده شد.',
        newStage: handoff.stage,
      };
    }

    if (params.domainKind === 'payroll_run') {
      if (!hasPayrollAccess(roleId, policy) || (roleId !== 'admin' && roleId !== 'accountant')) {
        throw new HttpServiceError(403, 'فقط مدیر یا حسابدار دارای مجوز حقوق مجاز به تصمیم‌گیری روی لیست حقوق است.');
      }
      const pr = db
        .prepare('SELECT status, created_by FROM payroll_runs WHERE id = ? AND business_id = ?')
        .get(params.entityId, actor.businessId) as { status: PayrollRun['status']; created_by: string } | undefined;
      if (!pr) throw new HttpServiceError(404, 'لیست حقوق یافت نشد.');

      if (params.decision === 'approve') {
        if (pr.created_by === actor.userId && roleId !== 'admin' && pr.status === 'accountant_review') {
          throw new HttpServiceError(403, 'تفکیک وظایف: ایجادکننده مجاز به تأیید نهایی حقوق نیست.');
        }
        const nextStatus: PayrollRun['status'] =
          pr.status === 'draft'
            ? 'accountant_review'
            : pr.status === 'accountant_review'
              ? 'approved'
              : 'batch_paid';
        transitionPayrollRunTx(db, actor, { runId: params.entityId, nextStatus });
        return { ok: true, statusMessage: 'لیست حقوق تأیید و منتقل شد.', newStage: nextStatus };
      }

      if (pr.status === 'accountant_review') {
        transitionPayrollRunTx(db, actor, { runId: params.entityId, nextStatus: 'draft' });
      }
      insertAuditLogRow(db, {
        businessId: actor.businessId,
        userId: actor.userId,
        userName: actor.name,
        userRole: actor.role,
        action: params.decision === 'reject' ? 'رد لیست حقوق' : 'درخواست اصلاح لیست حقوق',
        targetType: 'payroll_run',
        targetId: params.entityId,
        summary: reason,
      });
      return { ok: true, statusMessage: 'درخواست اصلاح/رد لیست حقوق ثبت شد.', newStage: 'draft' };
    }

    if (params.domainKind === 'ocr_review') {
      const rRow = db
        .prepare('SELECT data_json, status, verified_fields_json FROM review_queue WHERE id = ? AND business_id = ?')
        .get(params.entityId, actor.businessId) as
        | { data_json: string; status: string; verified_fields_json?: string | null }
        | undefined;
      if (!rRow) throw new HttpServiceError(404, 'آیتم بازبینی OCR یافت نشد.');
      if (rRow.status !== 'pending') {
        throw new HttpServiceError(409, 'این آیتم OCR قبلاً تعیین تکلیف شده است.');
      }
      if (params.decision === 'reject') {
        const item = safeJsonParse<OcrReviewItem | null>(rRow.data_json, null);
        if (item) {
          item.status = 'rejected';
          db.prepare("UPDATE review_queue SET status = 'rejected', data_json = ? WHERE id = ? AND business_id = ?").run(
            JSON.stringify(item),
            params.entityId,
            actor.businessId
          );
        }
        insertAuditLogRow(db, {
          businessId: actor.businessId,
          userId: actor.userId,
          userName: actor.name,
          userRole: actor.role,
          action: 'رد سند OCR',
          targetType: 'review_queue',
          targetId: params.entityId,
          summary: reason,
        });
        return { ok: true, statusMessage: 'آیتم OCR رد شد.', newStage: 'rejected' };
      }
      throw new HttpServiceError(
        400,
        'برای تأیید و ثبت قطعی اسناد OCR، ابتدا از بخش «صف اسکن و بازبینی» فیلدها را تطبیق دهید.'
      );
    }

    throw new HttpServiceError(400, 'نوع درخواست تأیید پشتیبانی نمی‌شود.');
  });
}

function mapMissionRow(r: Record<string, unknown>): AiMission {
  return {
    id: String(r.id),
    businessId: String(r.business_id),
    agentName: String(r.agent_name),
    missionType: String(r.mission_type),
    title: String(r.title),
    goal: String(r.goal),
    initiatedByUserId: String(r.initiated_by_user_id),
    initiatedByName: String(r.initiated_by_name),
    authorizedScope: safeJsonParse(r.authorized_scope_json as string, {}),
    inputRefs: safeJsonParse(r.input_refs_json as string, []),
    plannedActions: safeJsonParse(r.planned_actions_json as string, []),
    executedSteps: safeJsonParse(r.executed_steps_json as string, []),
    status: String(r.status) as AiMissionStatus,
    requiresApproval: Number(r.requires_approval) === 1,
    outputRefs: safeJsonParse(r.output_refs_json as string, []),
    errorDetails: r.error_details ? String(r.error_details) : undefined,
    retryCount: Number(r.retry_count ?? 0),
    aiUsage: safeJsonParse(r.ai_usage_json as string, { provider: 'deterministic_engine' }),
    sourceAutomationId: r.source_automation_id ? String(r.source_automation_id) : undefined,
    startedAtIso: String(r.started_at_iso),
    completedAtIso: r.completed_at_iso ? String(r.completed_at_iso) : undefined,
    updatedAtIso: String(r.updated_at_iso),
  };
}

function isHrOrPayrollMission(mission: AiMission): boolean {
  const scope = mission.authorizedScope ?? {};
  const domain = String(scope.missionDomain ?? '').toLowerCase();
  return (
    domain === 'hr' ||
    domain === 'payroll' ||
    /payroll|hr_/.test(mission.missionType.toLowerCase()) ||
    isSensitiveHrEvent(`${mission.title} ${mission.goal}`)
  );
}

export function canViewAiMission(
  mission: AiMission,
  actor: LifecycleActor,
  roleId: RoleId,
  policy: UserPolicy | null
): boolean {
  if (policy && !policy.active) return false;
  if (mission.businessId !== actor.businessId) return false;

  const scope = mission.authorizedScope ?? {};
  // 1. Tenant scope check
  if (typeof scope.tenantId === 'string' && scope.tenantId && scope.tenantId !== actor.businessId) {
    return false;
  }

  // 2. HR / Payroll sensitivity check BEFORE any initiator or accountant shortcut
  if (isHrOrPayrollMission(mission) && !hasPayrollAccess(roleId, policy)) {
    return false;
  }

  // 3. Explicit allowedUserIds / allowedRoles in authorizedScope
  const allowedRoles = Array.isArray(scope.allowedRoles)
    ? scope.allowedRoles.map(String)
    : undefined;
  const allowedUserIds = Array.isArray(scope.allowedUserIds)
    ? scope.allowedUserIds.map(String)
    : undefined;
  const allowedWarehouseIds = Array.isArray(scope.allowedWarehouseIds)
    ? scope.allowedWarehouseIds.map(String)
    : undefined;
  const sensitivity = String(scope.sensitivity ?? 'normal').toLowerCase();

  if (roleId === 'admin') return true;

  if (allowedUserIds && allowedUserIds.length > 0 && !allowedUserIds.includes(actor.userId)) {
    return false;
  }
  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(roleId) && !allowedRoles.includes(actor.role)) {
    return false;
  }
  if (sensitivity === 'restricted' && roleId !== 'accountant' && roleId !== 'hr') {
    return false;
  }
  if (sensitivity === 'high' && !isPrivilegedRole(roleId) && roleId !== 'hr') {
    return false;
  }

  // An explicit warehouse scope is a hard boundary. Missing or empty actor scope
  // grants zero access; it must never silently turn into unrestricted visibility.
  if (allowedWarehouseIds !== undefined && !isPrivilegedRole(roleId)) {
    const actorWarehouseIds = policy?.allowedWarehouseIds ?? [];
    if (allowedWarehouseIds.length === 0 || actorWarehouseIds.length === 0) return false;
    const intersects = allowedWarehouseIds.some((wid) => actorWarehouseIds.includes(wid));
    if (!intersects) return false;
  }

  // 4. Default role-domain allowlist (NO open fallback!)
  if (isPrivilegedRole(roleId)) return true;
  if (roleId === 'hr') return isHrOrPayrollMission(mission);
  if (mission.initiatedByUserId === actor.userId && sensitivity === 'normal') return true;

  if (roleId === 'warehouse') {
    return ['expiry_watch', 'low_stock'].includes(mission.missionType);
  }
  if (roleId === 'buyer') {
    return ['expiry_watch', 'low_stock', 'price_watch'].includes(mission.missionType);
  }
  if (roleId === 'sales') {
    return ['overdue_followup', 'low_stock'].includes(mission.missionType);
  }
  return false;
}

export function canRetryAiMission(
  mission: AiMission,
  actor: LifecycleActor,
  roleId: RoleId,
  policy: UserPolicy | null
): boolean {
  if (!canViewAiMission(mission, actor, roleId, policy)) return false;
  if (roleId === 'admin') return true;

  const scope = mission.authorizedScope ?? {};
  const allowRetryRoles = Array.isArray(scope.allowRetryRoles)
    ? scope.allowRetryRoles.map(String)
    : undefined;
  if (allowRetryRoles && allowRetryRoles.length > 0) {
    return allowRetryRoles.includes(roleId) || allowRetryRoles.includes(actor.role);
  }
  if (isHrOrPayrollMission(mission) && !hasPayrollAccess(roleId, policy)) {
    return false;
  }
  if (isPrivilegedRole(roleId)) return true;
  const sensitivity = String(scope.sensitivity ?? 'normal').toLowerCase();
  return mission.initiatedByUserId === actor.userId && sensitivity === 'normal';
}

export function listAiMissions(db: DatabaseSync, actor: LifecycleActor): AiMission[] {
  const { roleId, policy } = getEffectiveRoleId(db, actor);
  const rows = db
    .prepare('SELECT * FROM ai_missions WHERE business_id = ? ORDER BY updated_at_iso DESC LIMIT 100')
    .all(actor.businessId) as Array<Record<string, unknown>>;
  return rows
    .map(mapMissionRow)
    .filter((m) => canViewAiMission(m, actor, roleId, policy));
}

export function recordAutomationMissionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  automationId: string,
  resultSummary: string,
  status: 'completed' | 'failed',
  errorDetails?: string
): AiMission {
  const auto = db
    .prepare('SELECT * FROM automations WHERE id = ? AND business_id = ?')
    .get(automationId, actor.businessId) as { id: string; title: string; trigger_type: string; action_summary: string } | undefined;
  const id = `msn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const nowIso = new Date().toISOString();
  const mission: AiMission = {
    id,
    businessId: actor.businessId,
    agentName: 'Beris Rule Engine',
    missionType: auto?.trigger_type ?? 'daily_briefing',
    title: auto?.title ?? 'اجرای پایش هوشمند',
    goal: auto?.action_summary ?? 'تحلیل قطعی داده‌های کسب‌وکار',
    initiatedByUserId: actor.userId,
    initiatedByName: actor.name,
    authorizedScope: { role: actor.role, readOnly: true },
    inputRefs: auto ? [{ type: 'automation', id: auto.id, label: auto.title }] : [],
    plannedActions: ['خواندن داده‌های واقعی در محدوده مجاز', 'ثبت خلاصه نتیجه بدون تغییر دفتر کل'],
    executedSteps: [
      { label: 'اجرای قانون پایش', status: status === 'completed' ? 'done' : 'failed', atIso: nowIso, note: resultSummary },
    ],
    status,
    requiresApproval: false,
    outputRefs: [{ type: 'summary', id, label: resultSummary }],
    errorDetails,
    retryCount: 0,
    aiUsage: { provider: 'deterministic_engine' },
    sourceAutomationId: auto?.id,
    startedAtIso: nowIso,
    completedAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  db.prepare(
    `INSERT INTO ai_missions (
      id, business_id, agent_name, mission_type, title, goal,
      initiated_by_user_id, initiated_by_name, authorized_scope_json,
      input_refs_json, planned_actions_json, executed_steps_json,
      status, requires_approval, output_refs_json, error_details,
      retry_count, ai_usage_json, source_automation_id, started_at_iso,
      completed_at_iso, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?, ?)`
  ).run(
    mission.id,
    mission.businessId,
    mission.agentName,
    mission.missionType,
    mission.title,
    mission.goal,
    mission.initiatedByUserId,
    mission.initiatedByName,
    JSON.stringify(mission.authorizedScope),
    JSON.stringify(mission.inputRefs),
    JSON.stringify(mission.plannedActions),
    JSON.stringify(mission.executedSteps),
    mission.status,
    JSON.stringify(mission.outputRefs),
    mission.errorDetails ?? null,
    JSON.stringify(mission.aiUsage),
    mission.sourceAutomationId ?? null,
    mission.startedAtIso,
    mission.completedAtIso ?? null,
    mission.updatedAtIso
  );
  return mission;
}

export function retryAiMissionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  missionId: string
): { mission: AiMission } {
  return runInTransaction(db, () => {
    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }
    const row = db
      .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
      .get(missionId, actor.businessId) as Record<string, unknown> | undefined;
    if (!row) throw new HttpServiceError(404, 'مأموریت AI یافت نشد.');
    const mission = mapMissionRow(row);
    if (!canRetryAiMission(mission, actor, roleId, policy)) {
      throw new HttpServiceError(403, 'مجوز اجرای مجدد این مأموریت را ندارید.');
    }
    if (!mission.sourceAutomationId) {
      throw new HttpServiceError(400, 'این مأموریت به هیچ قانون اتوماسیون قابل اجرای مجدد متصل نیست.');
    }
    const autoRow = db
      .prepare('SELECT * FROM automations WHERE id = ? AND business_id = ?')
      .get(mission.sourceAutomationId, actor.businessId) as
      | { id: string; trigger_type: AutomationRule['triggerType']; title: string }
      | undefined;
    if (!autoRow) {
      throw new HttpServiceError(404, 'قانون اتوماسیون منبع یافت نشد.');
    }

    const snapshot = getUserScopedWorkspaceSnapshot(db, actor, { includeWorkTasks: false });
    const today = todayIsoDate();
    let resultSummary = '';
    if (autoRow.trigger_type === 'expiry_watch') {
      const expiring = findExpiringBatches(snapshot.batches, snapshot.products, snapshot.warehouses, today, 60);
      resultSummary =
        expiring.length === 0
          ? 'هیچ بچی در ۶۰ روز آینده منقضی نمی‌شود.'
          : `${toPersianDigits(expiring.length)} بچ نیازمند توجه`;
    } else if (autoRow.trigger_type === 'low_stock') {
      const low = snapshot.products.filter((p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold));
      resultSummary =
        low.length === 0 ? 'موجودی تمام کالاها کافی است.' : `${toPersianDigits(low.length)} قلم زیر نقطه سفارش`;
    } else {
      const anomalies = scanBusinessAnomalies(snapshot, today);
      resultSummary =
        anomalies.length === 0 ? 'همه شاخص‌ها در وضعیت عادی هستند.' : `${toPersianDigits(anomalies.length)} مورد شناسایی شد`;
    }

    const nowIso = new Date().toISOString();
    const nextSteps = [
      ...mission.executedSteps,
      { label: 'اجرای مجدد مجاز', status: 'done' as const, atIso: nowIso, note: resultSummary },
    ];
    const nextOutputs = [{ type: 'summary', id: mission.id, label: resultSummary }];
    db.prepare(
      `UPDATE ai_missions
       SET status = 'completed', error_details = NULL, retry_count = retry_count + 1,
           executed_steps_json = ?, output_refs_json = ?, completed_at_iso = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      JSON.stringify(nextSteps),
      JSON.stringify(nextOutputs),
      nowIso,
      nowIso,
      mission.id,
      actor.businessId
    );
    db.prepare('UPDATE automations SET last_run_at = ?, last_result_summary = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      resultSummary,
      autoRow.id,
      actor.businessId
    );
    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'اجرای مجدد مأموریت AI',
      targetType: 'ai_mission',
      targetId: mission.id,
      summary: `Retry مأموریت «${mission.title}»: ${resultSummary}`,
    });

    const refreshed = db
      .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
      .get(mission.id, actor.businessId) as Record<string, unknown>;
    return { mission: mapMissionRow(refreshed) };
  });
}

export function decideAiMissionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { missionId: string; decision: 'approve' | 'reject'; reason?: string }
): { mission: AiMission } {
  return runInTransaction(db, () => {
    const { roleId, policy } = getEffectiveRoleId(db, actor);
    if (policy && !policy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }
    if (!isPrivilegedRole(roleId) && roleId !== 'hr') {
      throw new HttpServiceError(403, 'تأیید یا رد مأموریت حساس AI فقط برای مدیر یا حسابدار مجاز است.');
    }
    const row = db
      .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
      .get(params.missionId, actor.businessId) as Record<string, unknown> | undefined;
    if (!row) throw new HttpServiceError(404, 'مأموریت AI یافت نشد.');
    const mission = mapMissionRow(row);
    if (!canViewAiMission(mission, actor, roleId, policy)) {
      throw new HttpServiceError(403, 'شما مجاز به مشاهده یا تصمیم‌گیری روی این مأموریت نیستید.');
    }
    if (isHrOrPayrollMission(mission) && !hasPayrollAccess(roleId, policy)) {
      throw new HttpServiceError(403, 'تصمیم‌گیری روی مأموریت‌های حقوق و دستمزد نیازمند مجوز صریح است.');
    }
    const reason = params.reason ? String(params.reason).trim().slice(0, 300) : '';
    if (params.decision === 'reject' && reason.length < 2) {
      throw new HttpServiceError(400, 'برای رد مأموریت AI، ثبت دلیل الزامی است.');
    }
    const nowIso = new Date().toISOString();
    const nextStatus: AiMissionStatus = params.decision === 'approve' ? 'completed' : 'cancelled';
    const nextSteps = [
      ...mission.executedSteps,
      {
        label: params.decision === 'approve' ? 'تأیید انسانی' : 'رد انسانی',
        status: params.decision === 'approve' ? ('done' as const) : ('failed' as const),
        atIso: nowIso,
        note: reason || undefined,
      },
    ];
    db.prepare(
      `UPDATE ai_missions
       SET status = ?, requires_approval = 0, executed_steps_json = ?,
           error_details = ?, completed_at_iso = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      nextStatus,
      JSON.stringify(nextSteps),
      params.decision === 'reject' ? reason : null,
      nowIso,
      nowIso,
      mission.id,
      actor.businessId
    );
    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: params.decision === 'approve' ? 'تأیید مأموریت AI' : 'رد مأموریت AI',
      targetType: 'ai_mission',
      targetId: mission.id,
      summary: `«${mission.title}»${reason ? `: ${reason}` : ''}`,
    });
    const refreshed = db
      .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
      .get(mission.id, actor.businessId) as Record<string, unknown>;
    return { mission: mapMissionRow(refreshed) };
  });
}

export function listNotifications(db: DatabaseSync, actor: LifecycleActor): WorkNotification[] {
  const rows = db
    .prepare(
      `SELECT n.*,
              CASE WHEN n.user_id IS NULL THEN COALESCE(r.is_read, 0) ELSE n.is_read END AS effective_is_read,
              CASE WHEN n.user_id IS NULL THEN r.read_at_iso ELSE n.read_at_iso END AS effective_read_at_iso
       FROM work_notifications AS n
       LEFT JOIN work_notification_reads AS r
         ON r.notification_id = n.id
        AND r.business_id = n.business_id
        AND r.user_id = ?
       WHERE n.business_id = ? AND (n.user_id IS NULL OR n.user_id = ?)
       ORDER BY n.created_at_iso DESC LIMIT 120`
    )
    .all(actor.userId, actor.businessId, actor.userId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    businessId: String(r.business_id),
    userId: r.user_id ? String(r.user_id) : undefined,
    category: String(r.category) as WorkNotification['category'],
    severity: String(r.severity) as WorkNotification['severity'],
    title: String(r.title),
    body: String(r.body),
    entityType: r.entity_type ? String(r.entity_type) : undefined,
    entityId: r.entity_id ? String(r.entity_id) : undefined,
    dedupeKey: String(r.dedupe_key),
    isRead: Number(r.effective_is_read) === 1,
    createdAtIso: String(r.created_at_iso),
    readAtIso: r.effective_read_at_iso ? String(r.effective_read_at_iso) : undefined,
  }));
}

export function markNotificationReadTx(db: DatabaseSync, actor: LifecycleActor, notificationId: string): void {
  const notification = db
    .prepare('SELECT user_id FROM work_notifications WHERE id = ? AND business_id = ?')
    .get(notificationId, actor.businessId) as { user_id: string | null } | undefined;
  if (!notification || (notification.user_id !== null && notification.user_id !== actor.userId)) {
    throw new HttpServiceError(404, 'اعلان یافت نشد.');
  }

  const nowIso = new Date().toISOString();
  if (notification.user_id === null) {
    db.prepare(
      `INSERT INTO work_notification_reads (
         notification_id, business_id, user_id, is_read, read_at_iso, created_at_iso
       ) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(notification_id, user_id)
       DO UPDATE SET is_read = 1, read_at_iso = excluded.read_at_iso`
    ).run(notificationId, actor.businessId, actor.userId, nowIso, nowIso);
    return;
  }

  const res = db
    .prepare(
      `UPDATE work_notifications SET is_read = 1, read_at_iso = ?
       WHERE id = ? AND business_id = ? AND user_id = ?`
    )
    .run(nowIso, notificationId, actor.businessId, actor.userId);
  if (Number(res.changes) === 0) {
    throw new HttpServiceError(404, 'اعلان یافت نشد.');
  }
}

export function markAllNotificationsReadTx(db: DatabaseSync, actor: LifecycleActor): number {
  const nowIso = new Date().toISOString();
  const targeted = db
    .prepare(
      `UPDATE work_notifications SET is_read = 1, read_at_iso = ?
       WHERE business_id = ? AND user_id = ? AND is_read = 0`
    )
    .run(nowIso, actor.businessId, actor.userId);

  const broadcasts = db
    .prepare('SELECT id FROM work_notifications WHERE business_id = ? AND user_id IS NULL')
    .all(actor.businessId) as Array<{ id: string }>;
  const saveReceipt = db.prepare(
    `INSERT INTO work_notification_reads (
       notification_id, business_id, user_id, is_read, read_at_iso, created_at_iso
     ) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(notification_id, user_id)
     DO UPDATE SET is_read = 1, read_at_iso = excluded.read_at_iso
     WHERE work_notification_reads.is_read = 0`
  );
  let broadcastUpdated = 0;
  for (const notification of broadcasts) {
    const result = saveReceipt.run(
      notification.id,
      actor.businessId,
      actor.userId,
      nowIso,
      nowIso
    );
    broadcastUpdated += Number(result.changes ?? 0);
  }

  return Number(targeted.changes ?? 0) + broadcastUpdated;
}

export function listWorkActivity(db: DatabaseSync, actor: LifecycleActor, limit = 80): WorkActivityEvent[] {
  const { roleId } = getEffectiveRoleId(db, actor);
  const rows = db
    .prepare('SELECT * FROM audit_logs WHERE business_id = ? ORDER BY timestamp_iso DESC LIMIT ?')
    .all(actor.businessId, Math.min(200, Math.max(10, limit))) as Array<{
    id: string;
    user_id: string;
    user_name: string;
    user_role: UserRole;
    actor_type?: 'human' | 'ai' | 'system';
    action: string;
    target_type: string;
    target_id: string;
    summary: string;
    timestamp_iso: string;
  }>;

  return rows
    .filter((r) => {
      if (isPrivilegedRole(roleId)) return true;
      if (roleId === 'warehouse') {
        const combined = `${r.action} ${r.target_type} ${r.summary}`;
        return !isSensitiveHrEvent(combined) && r.target_type !== 'invoice_payment';
      }
      if (roleId === 'sales' || roleId === 'buyer') {
        return r.target_type !== 'payroll_run';
      }
      return true;
    })
    .map((r) => ({
      id: r.id,
      actorId: r.user_id,
      actorName: r.user_name,
      actorRole: r.user_role,
      actorType: r.actor_type ?? 'human',
      eventType: r.action,
      entityType: r.target_type,
      entityId: r.target_id,
      description: r.summary,
      scope: r.target_type,
      timestampIso: r.timestamp_iso,
      sourceRef: `${r.target_type}:${r.target_id}`,
    }));
}

/**
 * Unified Work Center Aggregation Read Model.
 * Pulls live items from canonical domain tables without duplicating ownership.
 * Each source is isolated with try/catch for partial-failure resilience.
 */
export function getWorkCenterInbox(
  db: DatabaseSync,
  actor: LifecycleActor,
  options: {
    view?: InboxViewFilter;
    kind?: InboxItemKind | 'all';
    priority?: WorkPriority | 'all';
    search?: string;
    page?: number;
    pageSize?: number;
    failSourceForTest?: InboxItemKind;
  } = {}
): WorkCenterInboxResponse {
  const { roleId, policy } = getEffectiveRoleId(db, actor);
  const nowDate = new Date();
  const withinShift = policy ? isWithinShiftWindow(policy.shift, nowDate) : true;
  const shiftLabel = policy
    ? `${policy.shift.startTime} – ${policy.shift.endTime} (${policy.shift.timezone})`
    : 'Asia/Tehran';

  const sourceErrors: Array<{ source: string; message: string }> = [];
  const allItems: WorkCenterInboxItem[] = [];

  const usersMap = getUsersMap(db, actor.businessId);
  const warehousesMap = getWarehousesMap(db, actor.businessId);
  const podsMap = getPodsMap(db, actor.businessId);

  let tasks: WorkTask[] = [];
  let approvals: WorkApprovalItem[] = [];
  let handoffs: EnhancedPodHandoff[] = [];
  let missions: AiMission[] = [];
  let notifications: WorkNotification[] = [];
  let activities: WorkActivityEvent[] = [];

  const safeLoad = <T>(source: InboxItemKind, labelFa: string, fn: () => T, fallback: T): T => {
    try {
      if (options.failSourceForTest === source) {
        throw new Error(`خطای شبیه‌سازی‌شده در منبع ${labelFa}`);
      }
      return fn();
    } catch (err) {
      sourceErrors.push({
        source,
        message: err instanceof Error ? err.message : `خطا در خواندن ${labelFa}`,
      });
      return fallback;
    }
  };

  tasks = safeLoad('task', 'وظایف', () => listWorkTasks(db, actor), []);
  approvals = safeLoad('approval', 'تأییدها', () => listWorkApprovals(db, actor), []);
  handoffs = safeLoad('handoff', 'تحویل‌های کار', () => listEnhancedHandoffs(db, actor), []);
  missions = safeLoad('ai_mission', 'مأموریت‌های AI', () => listAiMissions(db, actor), []);
  notifications = safeLoad('notification', 'اعلان‌ها', () => listNotifications(db, actor), []);
  activities = safeLoad('activity', 'تاریخچه فعالیت', () => listWorkActivity(db, actor, 50), []);

  for (const t of tasks) {
    const sla = computeSlaInfo({
      dueDateIso: t.dueDateIso,
      createdAtIso: t.createdAtIso,
      isCompleted: t.status === 'completed' || t.status === 'cancelled',
      policy,
      nowDate,
    });
    const assignedToMe = t.assigneeId === actor.userId;
    const { score, reasonFa } = scorePriority({
      priority: t.priority,
      sla,
      sensitive: t.sensitive,
      assignedToMe,
    });
    allItems.push({
      id: `task:${t.id}`,
      kind: 'task',
      sourceModule: 'TaskService',
      sourceRecordId: t.id,
      title: t.title,
      shortDescription: t.description || t.relatedDocLabel || 'وظیفه عملیاتی ثبت‌شده',
      currentOwnerName: t.assigneeName || 'تخصیص‌نیافته',
      senderName: t.creatorName,
      priority: t.priority,
      priorityScore: score,
      priorityReasonFa: reasonFa,
      dueDateIso: t.dueDateIso,
      createdAtIso: t.createdAtIso,
      statusLabelFa: TASK_STATUS_LABEL_FA[t.status],
      statusKey: t.status,
      needsAction: t.status !== 'completed' && t.status !== 'cancelled' && (assignedToMe || !t.assigneeId),
      allowedActions: TASK_TRANSITIONS[t.status] ?? [],
      sensitivity: t.sensitive ? 'high' : 'normal',
      orgScope: t.scopeWarehouseId
        ? warehousesMap.get(t.scopeWarehouseId)?.name ?? t.scopeWarehouseId
        : t.podName ?? 'سازمان',
      sla,
      task: t,
    });
  }

  for (const a of approvals) {
    const sla = computeSlaInfo({
      dueDateIso: a.dueDateIso,
      createdAtIso: a.createdAtIso,
      isCompleted: false,
      policy,
      nowDate,
    });
    const { score, reasonFa } = scorePriority({
      priority: a.priority,
      sla,
      sensitive: a.domainKind === 'payroll_run' || a.isSelfApprovalBlocked,
      amountRial: a.amountRial,
      hasDiscrepancy: a.hasDiscrepancy,
      assignedToMe: a.canApprove,
    });
    allItems.push({
      id: `approval:${a.id}`,
      kind: 'approval',
      sourceModule: a.domainKind,
      sourceRecordId: a.entityId,
      title: a.title,
      shortDescription: a.subtitle,
      currentOwnerName: actor.name,
      senderName: a.requesterName,
      priority: a.priority,
      priorityScore: score + 10,
      priorityReasonFa: reasonFa,
      dueDateIso: a.dueDateIso,
      createdAtIso: a.createdAtIso,
      statusLabelFa: a.canApprove ? 'در انتظار تأیید' : 'نیازمند اختیار بالاتر',
      statusKey: a.documentStage,
      needsAction: a.canApprove,
      allowedActions: a.canApprove ? ['approve', 'reject', 'request_changes'] : ['view_only'],
      sensitivity: a.domainKind === 'payroll_run' ? 'restricted' : a.amountRial && a.amountRial >= 50_000_000 ? 'high' : 'normal',
      orgScope: a.scopeWarehouseId ? warehousesMap.get(a.scopeWarehouseId)?.name ?? a.scopeWarehouseId : 'مالی / مدیریت',
      sla,
      approval: a,
    });
  }

  for (const h of handoffs) {
    const isCompleted = h.actionState === 'completed' || h.actionState === 'cancelled' || h.stage === 'posted';
    const sla = computeSlaInfo({
      dueDateIso: h.dueDateIso,
      createdAtIso: h.createdAtIso,
      isCompleted,
      policy,
      nowDate,
    });
    const assignedToMe = h.assignedToUserId === actor.userId;
    const { score, reasonFa } = scorePriority({
      priority: h.priority,
      sla,
      amountRial: h.amountRial,
      hasDiscrepancy: h.actionState === 'rejected' || h.lowConfidenceFields.length > 0,
      assignedToMe,
    });
    allItems.push({
      id: `handoff:${h.id}`,
      kind: 'handoff',
      sourceModule: 'WorkPodHandoff',
      sourceRecordId: h.id,
      title: h.titleFa,
      shortDescription: `${h.podName} · ${h.creatorName} ← ${h.assigneeName ?? 'اعضای غرفه'}`,
      currentOwnerName: h.assigneeName ?? 'اعضای غرفه',
      senderName: h.creatorName,
      priority: h.priority,
      priorityScore: score,
      priorityReasonFa: reasonFa,
      dueDateIso: h.dueDateIso,
      createdAtIso: h.createdAtIso,
      statusLabelFa: HANDOFF_STATE_LABEL_FA[h.actionState],
      statusKey: h.actionState,
      needsAction: !isCompleted && (assignedToMe || h.actionState === 'rejected'),
      allowedActions: isCompleted ? [] : ['accept', 'reject', 'reassign', 'return', 'complete'],
      sensitivity: h.amountRial && h.amountRial >= 50_000_000 ? 'high' : 'normal',
      orgScope: h.podName,
      sla,
      handoff: h,
    });
  }

  for (const m of missions) {
    const isCompleted = m.status === 'completed' || m.status === 'cancelled';
    const sla = computeSlaInfo({
      createdAtIso: m.startedAtIso,
      isCompleted,
      policy,
      nowDate,
    });
    const { score, reasonFa } = scorePriority({
      priority: m.status === 'failed' ? 'high' : m.status === 'waiting_approval' ? 'high' : 'low',
      sla,
      hasDiscrepancy: m.status === 'failed',
      sensitive: m.requiresApproval,
    });
    allItems.push({
      id: `mission:${m.id}`,
      kind: 'ai_mission',
      sourceModule: 'AiMissionLog',
      sourceRecordId: m.id,
      title: m.title,
      shortDescription: m.goal,
      currentOwnerName: m.agentName,
      senderName: m.initiatedByName,
      priority: m.status === 'failed' || m.status === 'waiting_approval' ? 'high' : 'low',
      priorityScore: score,
      priorityReasonFa: m.status === 'failed' ? 'خطا در اجرای مأموریت AI · قابل تلاش مجدد' : reasonFa,
      createdAtIso: m.startedAtIso,
      statusLabelFa: MISSION_STATUS_LABEL_FA[m.status],
      statusKey: m.status,
      needsAction: m.status === 'failed' || m.status === 'waiting_approval',
      allowedActions: [
        ...(m.sourceAutomationId ? ['retry'] : []),
        ...(m.status === 'waiting_approval' && isPrivilegedRole(roleId) ? ['approve', 'reject'] : []),
      ],
      sensitivity: m.requiresApproval ? 'high' : 'normal',
      orgScope: 'نیروی کار هوشمند',
      sla,
      mission: m,
    });
  }

  for (const n of notifications) {
    allItems.push({
      id: `notification:${n.id}`,
      kind: 'notification',
      sourceModule: 'NotificationService',
      sourceRecordId: n.id,
      title: n.title,
      shortDescription: n.body,
      currentOwnerName: actor.name,
      senderName: 'سیستم بریس',
      priority: n.severity === 'critical' ? 'critical' : n.severity === 'warning' ? 'high' : 'low',
      priorityScore: n.isRead ? 5 : n.severity === 'critical' ? 60 : n.severity === 'warning' ? 40 : 15,
      priorityReasonFa: n.isRead ? 'اعلان خوانده‌شده (اطلاع‌رسانی)' : 'اعلان خوانده‌نشده (فقط اطلاع‌رسانی، نه وظیفه)',
      createdAtIso: n.createdAtIso,
      statusLabelFa: n.isRead ? 'خوانده‌شده' : 'جدید',
      statusKey: n.isRead ? 'read' : 'unread',
      needsAction: false, // Notifications are NEVER automatically treated as tasks or approvals
      allowedActions: n.isRead ? [] : ['mark_read'],
      sensitivity: n.severity === 'critical' ? 'high' : 'normal',
      orgScope: n.category,
      sla: { status: 'none', labelFa: 'اطلاع‌رسانی', isEstimate: false, timezone: 'Asia/Tehran' },
      notification: n,
    });
  }

  for (const ev of activities) {
    allItems.push({
      id: `activity:${ev.id}`,
      kind: 'activity',
      sourceModule: 'AuditLog',
      sourceRecordId: ev.entityId,
      title: ev.eventType,
      shortDescription: ev.description,
      currentOwnerName: ev.actorName,
      senderName: ev.actorName,
      priority: 'low',
      priorityScore: 1,
      priorityReasonFa: 'رویداد تاریخی تغییرناپذیر',
      createdAtIso: ev.timestampIso,
      statusLabelFa: 'ثبت‌شده',
      statusKey: 'logged',
      needsAction: false,
      allowedActions: [],
      sensitivity: 'normal',
      orgScope: ev.scope,
      sla: { status: 'completed', labelFa: 'ثبت‌شده', isEstimate: false, timezone: 'Asia/Tehran' },
      activity: ev,
    });
  }

  // Workload intelligence across visible users
  const workload: WorkloadEntry[] = [];
  for (const [uid, u] of usersMap) {
    const activeTasks = tasks.filter(
      (t) => t.assigneeId === uid && t.status !== 'completed' && t.status !== 'cancelled'
    ).length;
    const openHandoffs = handoffs.filter(
      (h) => h.assignedToUserId === uid && h.actionState !== 'completed' && h.actionState !== 'cancelled'
    ).length;
    const overdueCount = tasks.filter((t) => {
      if (t.assigneeId !== uid || t.status === 'completed' || t.status === 'cancelled') return false;
      const sla = computeSlaInfo({ dueDateIso: t.dueDateIso, createdAtIso: t.createdAtIso, isCompleted: false, policy, nowDate });
      return sla.status === 'overdue';
    }).length;
    if (isPrivilegedRole(roleId) || uid === actor.userId) {
      workload.push({
        userId: uid,
        userName: u.name,
        role: u.role,
        activeTasks,
        openHandoffs,
        pendingApprovals: uid === actor.userId ? approvals.filter((a) => a.canApprove).length : 0,
        overdueCount,
      });
    }
  }

  // Counts (actionable inbox excludes pure historical activity & read notifications from "All")
  const primaryPool = allItems.filter((i) => i.kind !== 'activity' && i.kind !== 'notification');
  const counts: WorkCenterCounts = {
    all: primaryPool.length,
    needsAction: primaryPool.filter((i) => i.needsAction).length,
    priority: primaryPool.filter((i) => i.priority === 'critical' || i.priority === 'high').length,
    dueToday: primaryPool.filter((i) => i.sla.status === 'due_today').length,
    overdue: primaryPool.filter((i) => i.sla.status === 'overdue').length,
    waiting: primaryPool.filter((i) => i.statusKey === 'waiting' || i.statusKey === 'blocked' || i.statusKey === 'waiting_approval').length,
    completed: primaryPool.filter((i) => i.statusKey === 'completed' || i.statusKey === 'cancelled').length,
    tasks: tasks.length,
    approvals: approvals.length,
    handoffs: handoffs.length,
    missions: missions.length,
    activity: activities.length,
    notificationsUnread: notifications.filter((n) => !n.isRead).length,
  };

  // Apply backend-validated filters
  const kindFilter = options.kind && options.kind !== 'all' ? options.kind : undefined;
  let filtered = kindFilter ? allItems.filter((i) => i.kind === kindFilter) : primaryPool;

  const view = options.view ?? 'all';
  if (!kindFilter) {
    if (view === 'needs_action') filtered = filtered.filter((i) => i.needsAction);
    else if (view === 'priority') filtered = filtered.filter((i) => i.priority === 'critical' || i.priority === 'high');
    else if (view === 'due_today') filtered = filtered.filter((i) => i.sla.status === 'due_today');
    else if (view === 'overdue') filtered = filtered.filter((i) => i.sla.status === 'overdue');
    else if (view === 'waiting') {
      filtered = filtered.filter(
        (i) => i.statusKey === 'waiting' || i.statusKey === 'blocked' || i.statusKey === 'waiting_approval'
      );
    } else if (view === 'completed') {
      filtered = filtered.filter((i) => i.statusKey === 'completed' || i.statusKey === 'cancelled');
    }
  }

  if (options.priority && options.priority !== 'all') {
    filtered = filtered.filter((i) => i.priority === options.priority);
  }

  if (options.search && options.search.trim()) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.shortDescription.toLowerCase().includes(q) ||
        i.currentOwnerName.toLowerCase().includes(q) ||
        i.senderName.toLowerCase().includes(q) ||
        i.orgScope.toLowerCase().includes(q)
    );
  }

  // Deterministic sorting: priority score DESC, then newest first
  filtered.sort((a, b) => {
    if (kindFilter === 'activity' || kindFilter === 'notification') {
      return b.createdAtIso.localeCompare(a.createdAtIso);
    }
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return b.createdAtIso.localeCompare(a.createdAtIso);
  });

  const pageSize = Math.min(100, Math.max(5, Number(options.pageSize) || 25));
  const total = filtered.length;
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(maxPage, Math.max(1, Number(options.page) || 1));
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  const workPods = Array.from(podsMap.values()).map((p) => ({
    ...p,
    openHandoffsCount: handoffs.filter(
      (h) => h.podId === p.id && h.actionState !== 'completed' && h.actionState !== 'cancelled'
    ).length,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    counts,
    sourceErrors,
    workPods,
    users: Array.from(usersMap.values()),
    warehouses: Array.from(warehousesMap.values()),
    workload,
    generatedAtIso: nowDate.toISOString(),
    roleId,
    withinShift,
    shiftLabel,
  };
}
