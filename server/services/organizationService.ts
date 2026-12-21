import type { DatabaseSync } from 'node:sqlite';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { revokeAllUserSessions } from '../auth.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

export type PositionPermissionRole =
  | 'owner'
  | 'admin'
  | 'accountant'
  | 'sales'
  | 'buyer'
  | 'warehouse'
  | 'hr'
  | 'support'
  | 'quality'
  | 'logistics';

const ALLOWED_PERMISSION_ROLES = new Set<PositionPermissionRole>([
  'owner',
  'admin',
  'accountant',
  'sales',
  'buyer',
  'warehouse',
  'hr',
  'support',
  'quality',
  'logistics',
]);

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isOwnerOrAdmin(db: DatabaseSync, actor: LifecycleActor): boolean {
  if (actor.role === 'owner') return true;
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  return policy?.role === 'admin';
}

function assertPermissionDelegationManager(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است و مجاز به تفویض اختیار نیست.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const hasDelegatedAdmin = resolveEffectiveUserAuthorities(db, actor.businessId, actor.userId).activeRoles.includes('admin');
  if (actor.role !== 'owner' && roleId !== 'admin' && !hasDelegatedAdmin) {
    throw new HttpServiceError(403, 'فقط مالک یا مدیر سیستم مجاز به تفویض اختیار است.');
  }
}

function assertOrgManager(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'hr') {
    throw new HttpServiceError(403, 'فقط مالک، مدیر سیستم یا منابع انسانی مجاز به مدیریت ساختار سازمانی است.');
  }
}

export interface DepartmentDto {
  id: string;
  businessId: string;
  name: string;
  code: string;
  parentId: string | null;
  managerUserId: string | null;
  active: boolean;
  createdAtIso: string;
}

export interface PositionDto {
  id: string;
  businessId: string;
  departmentId: string | null;
  title: string;
  code: string;
  permissionRole: PositionPermissionRole;
  approvalLimitRial: number;
  active: boolean;
  createdAtIso: string;
}

export interface PositionAssignmentDto {
  id: string;
  businessId: string;
  userId: string;
  userName: string;
  employeeId: string | null;
  positionId: string;
  positionTitle: string;
  permissionRole: PositionPermissionRole;
  approvalLimitRial: number;
  isPrimary: boolean;
  active: boolean;
  effectiveFromIso: string;
  effectiveToIso: string | null;
}

export interface PermissionDelegationDto {
  id: string;
  businessId: string;
  fromUserId: string;
  fromUserName: string;
  toUserId: string;
  toUserName: string;
  scopeRole: string;
  maxAmountRial: number;
  reason: string;
  startsAtIso: string;
  endsAtIso: string;
  active: boolean;
}

export interface OrganizationOverviewDto {
  departments: DepartmentDto[];
  positions: PositionDto[];
  assignments: PositionAssignmentDto[];
  delegations: PermissionDelegationDto[];
  canManage: boolean;
  isOwner: boolean;
}

export function getOrganizationOverview(
  db: DatabaseSync,
  actor: LifecycleActor
): OrganizationOverviewDto {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const isOwner = actor.role === 'owner';
  const canManage = isOwner || roleId === 'admin' || roleId === 'hr';

  const usersRows = db
    .prepare('SELECT id, name FROM users WHERE business_id = ?')
    .all(actor.businessId) as Array<{ id: string; name: string }>;
  const userNames = new Map(usersRows.map((u) => [u.id, u.name]));

  const departments = (
    db
      .prepare('SELECT * FROM org_departments WHERE business_id = ? ORDER BY created_at_iso ASC')
      .all(actor.businessId) as Array<{
      id: string;
      business_id: string;
      name: string;
      code: string;
      parent_id: string | null;
      manager_user_id: string | null;
      active: number;
      created_at_iso: string;
    }>
  ).map((d) => ({
    id: d.id,
    businessId: d.business_id,
    name: d.name,
    code: d.code,
    parentId: d.parent_id,
    managerUserId: d.manager_user_id,
    active: d.active === 1,
    createdAtIso: d.created_at_iso,
  }));

  const posRows = db
    .prepare('SELECT * FROM org_positions WHERE business_id = ? ORDER BY created_at_iso ASC')
    .all(actor.businessId) as Array<{
    id: string;
    business_id: string;
    department_id: string | null;
    title: string;
    code: string;
    permission_role: string;
    approval_limit_rial: number;
    active: number;
    created_at_iso: string;
  }>;
  const posMap = new Map(posRows.map((p) => [p.id, p]));

  const positions: PositionDto[] = posRows.map((p) => ({
    id: p.id,
    businessId: p.business_id,
    departmentId: p.department_id,
    title: p.title,
    code: p.code,
    permissionRole: p.permission_role as PositionPermissionRole,
    approvalLimitRial: p.approval_limit_rial,
    active: p.active === 1,
    createdAtIso: p.created_at_iso,
  }));

  const allAssignments = db
    .prepare('SELECT * FROM position_assignments WHERE business_id = ? ORDER BY is_primary DESC, created_at_iso ASC')
    .all(actor.businessId) as Array<{
    id: string;
    business_id: string;
    user_id: string;
    employee_id: string | null;
    position_id: string;
    is_primary: number;
    active: number;
    effective_from_iso: string;
    effective_to_iso: string | null;
  }>;

  // Non-managers only see their own assignments
  const visibleAssignments = canManage
    ? allAssignments
    : allAssignments.filter((a) => a.user_id === actor.userId);

  const assignments: PositionAssignmentDto[] = visibleAssignments.map((a) => {
    const pos = posMap.get(a.position_id);
    return {
      id: a.id,
      businessId: a.business_id,
      userId: a.user_id,
      userName: userNames.get(a.user_id) ?? a.user_id,
      employeeId: a.employee_id,
      positionId: a.position_id,
      positionTitle: pos?.title ?? a.position_id,
      permissionRole: (pos?.permission_role ?? 'support') as PositionPermissionRole,
      approvalLimitRial: pos?.approval_limit_rial ?? 0,
      isPrimary: a.is_primary === 1,
      active: a.active === 1,
      effectiveFromIso: a.effective_from_iso,
      effectiveToIso: a.effective_to_iso,
    };
  });

  const allDelegations = db
    .prepare('SELECT * FROM permission_delegations WHERE business_id = ? ORDER BY created_at_iso DESC')
    .all(actor.businessId) as Array<{
    id: string;
    business_id: string;
    from_user_id: string;
    to_user_id: string;
    scope_role: string;
    max_amount_rial: number;
    reason: string;
    starts_at_iso: string;
    ends_at_iso: string;
    active: number;
  }>;

  const visibleDelegations = canManage
    ? allDelegations
    : allDelegations.filter((d) => d.from_user_id === actor.userId || d.to_user_id === actor.userId);

  const delegations: PermissionDelegationDto[] = visibleDelegations.map((d) => ({
    id: d.id,
    businessId: d.business_id,
    fromUserId: d.from_user_id,
    fromUserName: userNames.get(d.from_user_id) ?? d.from_user_id,
    toUserId: d.to_user_id,
    toUserName: userNames.get(d.to_user_id) ?? d.to_user_id,
    scopeRole: d.scope_role,
    maxAmountRial: d.max_amount_rial,
    reason: d.reason,
    startsAtIso: d.starts_at_iso,
    endsAtIso: d.ends_at_iso,
    active: d.active === 1,
  }));

  return { departments, positions, assignments, delegations, canManage, isOwner };
}

export function createDepartmentTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { name: string; code: string; parentId?: string | null; managerUserId?: string | null }
): DepartmentDto {
  assertOrgManager(db, actor);
  const name = String(params.name ?? '').trim();
  const code = String(params.code ?? '').trim().toUpperCase();
  if (name.length < 2 || code.length < 2) {
    throw new HttpServiceError(400, 'نام و کد واحد سازمانی (حداقل ۲ کاراکتر) الزامی است.');
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM org_departments WHERE business_id = ? AND code = ?')
      .get(actor.businessId, code);
    if (existing) {
      throw new HttpServiceError(409, `کد واحد «${code}» تکراری است.`);
    }
    const id = genId('dep');
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO org_departments (id, business_id, name, code, parent_id, manager_user_id, active, created_at_iso, updated_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, actor.businessId, name, code, params.parentId ?? null, params.managerUserId ?? null, nowIso, nowIso);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد واحد سازمانی',
      targetType: 'org_department',
      targetId: id,
      summary: `ایجاد واحد «${name}» (${code})`,
    });

    return {
      id,
      businessId: actor.businessId,
      name,
      code,
      parentId: params.parentId ?? null,
      managerUserId: params.managerUserId ?? null,
      active: true,
      createdAtIso: nowIso,
    };
  });
}

export function createPositionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    title: string;
    code: string;
    departmentId?: string | null;
    permissionRole: PositionPermissionRole;
    approvalLimitRial?: number;
  }
): PositionDto {
  assertOrgManager(db, actor);
  const title = String(params.title ?? '').trim();
  const code = String(params.code ?? '').trim().toUpperCase();
  const permissionRole = params.permissionRole;
  const approvalLimitRial = Math.max(0, Math.trunc(Number(params.approvalLimitRial) || 0));

  if (title.length < 2 || code.length < 2) {
    throw new HttpServiceError(400, 'عنوان و کد سمت سازمانی الزامی است.');
  }
  if (!ALLOWED_PERMISSION_ROLES.has(permissionRole)) {
    throw new HttpServiceError(400, 'نقش دسترسی سمت نامعتبر است.');
  }

  // SECURITY: A non-owner (even HR/admin) CANNOT create positions with owner/admin privileges!
  if ((permissionRole === 'owner' || permissionRole === 'admin') && actor.role !== 'owner') {
    throw new HttpServiceError(403, 'فقط مالک کسب‌وکار مجاز به تعریف سمت با دسترسی مالک یا مدیر سیستم است.');
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM org_positions WHERE business_id = ? AND code = ?')
      .get(actor.businessId, code);
    if (existing) {
      throw new HttpServiceError(409, `کد سمت «${code}» تکراری است.`);
    }
    const id = genId('pos');
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO org_positions (
        id, business_id, department_id, title, code, permission_role,
        approval_limit_rial, active, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, actor.businessId, params.departmentId ?? null, title, code, permissionRole, approvalLimitRial, nowIso, nowIso);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد سمت سازمانی',
      targetType: 'org_position',
      targetId: id,
      summary: `ایجاد سمت «${title}» (${code}) با سطح دسترسی ${permissionRole}`,
    });

    return {
      id,
      businessId: actor.businessId,
      departmentId: params.departmentId ?? null,
      title,
      code,
      permissionRole,
      approvalLimitRial,
      active: true,
      createdAtIso: nowIso,
    };
  });
}

export function assignPositionToUserTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    userId: string;
    positionId: string;
    employeeId?: string | null;
    isPrimary?: boolean;
    effectiveFromIso?: string;
    effectiveToIso?: string | null;
  }
): PositionAssignmentDto {
  assertOrgManager(db, actor);
  const userId = String(params.userId ?? '').trim();
  const positionId = String(params.positionId ?? '').trim();
  if (!userId || !positionId) {
    throw new HttpServiceError(400, 'انتخاب کاربر و سمت سازمانی الزامی است.');
  }

  return runInTransaction(db, () => {
    const userRow = db
      .prepare('SELECT id, name, role FROM users WHERE id = ? AND business_id = ?')
      .get(userId, actor.businessId) as { id: string; name: string; role: string } | undefined;
    if (!userRow) throw new HttpServiceError(404, 'کاربر در این کسب‌وکار یافت نشد.');

    const posRow = db
      .prepare('SELECT id, title, permission_role, approval_limit_rial, active FROM org_positions WHERE id = ? AND business_id = ?')
      .get(positionId, actor.businessId) as
      | { id: string; title: string; permission_role: PositionPermissionRole; approval_limit_rial: number; active: number }
      | undefined;
    if (!posRow || posRow.active !== 1) throw new HttpServiceError(404, 'سمت سازمانی فعال یافت نشد.');

    // SECURITY: Never let a non-owner grant owner/admin position assignments!
    // AND assigning a position NEVER silently alters users.role into owner!
    if ((posRow.permission_role === 'owner' || posRow.permission_role === 'admin') && actor.role !== 'owner') {
      throw new HttpServiceError(403, 'فقط مالک کسب‌وکار مجاز به انتساب سمت مدیریتی عالی است.');
    }

    const existing = db
      .prepare(
        'SELECT id FROM position_assignments WHERE business_id = ? AND user_id = ? AND position_id = ? AND active = 1'
      )
      .get(actor.businessId, userId, positionId);
    if (existing) {
      throw new HttpServiceError(409, 'این سمت قبلاً به صورت فعال به این کاربر تخصیص داده شده است.');
    }

    const id = genId('pa');
    const nowIso = new Date().toISOString();
    const effectiveFromIso = params.effectiveFromIso && /^\d{4}-\d{2}-\d{2}$/.test(params.effectiveFromIso)
      ? params.effectiveFromIso
      : todayIsoDate();
    const effectiveToIso = params.effectiveToIso && /^\d{4}-\d{2}-\d{2}$/.test(params.effectiveToIso)
      ? params.effectiveToIso
      : null;

    if (params.isPrimary) {
      db.prepare('UPDATE position_assignments SET is_primary = 0 WHERE business_id = ? AND user_id = ?').run(
        actor.businessId,
        userId
      );
    }

    db.prepare(
      `INSERT INTO position_assignments (
        id, business_id, user_id, employee_id, position_id, is_primary, active,
        effective_from_iso, effective_to_iso, assigned_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      userId,
      params.employeeId ?? null,
      positionId,
      params.isPrimary ? 1 : 0,
      effectiveFromIso,
      effectiveToIso,
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'انتساب سمت سازمانی',
      targetType: 'position_assignment',
      targetId: id,
      summary: `انتساب سمت «${posRow.title}» (${posRow.permission_role}) به «${userRow.name}»`,
    });

    return {
      id,
      businessId: actor.businessId,
      userId,
      userName: userRow.name,
      employeeId: params.employeeId ?? null,
      positionId,
      positionTitle: posRow.title,
      permissionRole: posRow.permission_role,
      approvalLimitRial: posRow.approval_limit_rial,
      isPrimary: Boolean(params.isPrimary),
      active: true,
      effectiveFromIso,
      effectiveToIso,
    };
  });
}

/**
 * Deactivates a position assignment AND revokes active sessions of the affected user
 * so stale permissions cannot persist after a critical access change (A2 / A3).
 */
export function revokePositionAssignmentTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  assignmentId: string
): { ok: true; revokedSessions: number } {
  assertOrgManager(db, actor);
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT id, user_id, position_id, active FROM position_assignments WHERE id = ? AND business_id = ?')
      .get(assignmentId, actor.businessId) as
      | { id: string; user_id: string; position_id: string; active: number }
      | undefined;
    if (!row) throw new HttpServiceError(404, 'حکم انتساب یافت نشد.');

    const pos = db
      .prepare('SELECT title, permission_role FROM org_positions WHERE id = ? AND business_id = ?')
      .get(row.position_id, actor.businessId) as { title: string; permission_role: string } | undefined;

    if (pos && (pos.permission_role === 'owner' || pos.permission_role === 'admin') && !isOwnerOrAdmin(db, actor)) {
      throw new HttpServiceError(403, 'مجوز لغو انتساب سمت عالی را ندارید.');
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE position_assignments SET active = 0, effective_to_iso = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?').run(
      todayIsoDate(),
      nowIso,
      assignmentId,
      actor.businessId
    );

    const revokedSessions = revokeAllUserSessions(db, row.user_id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'لغو انتساب سمت و ابطال نشست‌ها',
      targetType: 'position_assignment',
      targetId: assignmentId,
      summary: `لغو سمت «${pos?.title ?? row.position_id}» و ابطال ${revokedSessions} نشست فعال کاربر`,
    });

    return { ok: true, revokedSessions };
  });
}

function roleRank(role: string): number {
  switch (role) {
    case 'owner':
      return 100;
    case 'admin':
      return 90;
    case 'accountant':
    case 'hr':
      return 50;
    case 'buyer':
    case 'sales':
    case 'warehouse':
    case 'quality':
    case 'logistics':
    case 'support':
      return 30;
    default:
      return 0;
  }
}

export function createPermissionDelegationTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    toUserId: string;
    scopeRole: string;
    maxAmountRial?: number;
    reason: string;
    endsAtIso: string;
  }
): PermissionDelegationDto {
  // Defense in depth: delegation is an administrative capability, not a role-holder convenience.
  assertPermissionDelegationManager(db, actor);

  const toUserId = String(params.toUserId ?? '').trim();
  const reason = String(params.reason ?? '').trim();
  const scopeRole = String(params.scopeRole ?? '').trim();
  const endsAtIso = String(params.endsAtIso ?? '').trim();

  if (!toUserId || toUserId === actor.userId) {
    throw new HttpServiceError(400, 'گیرنده تفویض اختیار باید کاربر دیگری در سازمان باشد.');
  }
  if (!ALLOWED_PERMISSION_ROLES.has(scopeRole as PositionPermissionRole)) {
    throw new HttpServiceError(400, 'نقش تفویض اختیار نامعتبر است.');
  }
  if (reason.length < 3) {
    throw new HttpServiceError(400, 'ثبت دلیل تفویض اختیار الزامی است.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endsAtIso) || endsAtIso <= todayIsoDate()) {
    throw new HttpServiceError(400, 'تاریخ پایان تفویض اختیار باید در آینده باشد.');
  }

  const delegatorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (delegatorPolicy && !delegatorPolicy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است و مجاز به تفویض اختیار نیست.');
  }

  const isOwner = actor.role === 'owner';
  const delegatorRole = delegatorPolicy?.role ?? userRoleToRoleId(actor.role);

  // Security: cannot delegate owner/admin privileges unless actor is owner
  if ((scopeRole === 'owner' || scopeRole === 'admin') && !isOwner) {
    throw new HttpServiceError(403, 'تفویض اختیارات مالک یا مدیر سیستم فقط توسط مالک مجاز است.');
  }

  // Security: prevent privilege escalation — delegator MUST actually hold the scopeRole (or outrank it via admin/owner)
  if (!isOwner && delegatorRole !== 'admin') {
    const held = resolveEffectiveUserAuthorities(db, actor.businessId, actor.userId);
    const holdsRole =
      delegatorRole === scopeRole || held.activeRoles.includes(scopeRole);
    if (!holdsRole || roleRank(delegatorRole) < roleRank(scopeRole)) {
      throw new HttpServiceError(
        403,
        `امکان تفویض نقش «${scopeRole}» وجود ندارد زیرا خودتان دارای این اختیار نیستید.`
      );
    }
  }

  // Security: delegator cannot delegate a higher approval amount than their own effective ceiling
  const requestedAmount = Math.max(0, Math.trunc(Number(params.maxAmountRial) || 0));
  if (!isOwner) {
    const held = resolveEffectiveUserAuthorities(db, actor.businessId, actor.userId);
    const actorCeiling = Math.max(
      delegatorPolicy?.approvalLimitRial ?? 0,
      held.maxApprovalLimitRial
    );
    if (requestedAmount > actorCeiling) {
      throw new HttpServiceError(
        403,
        'سقف مبلغ تفویض‌شده نمی‌تواند از سقف تأیید مجاز خودتان بیشتر باشد.'
      );
    }
  }

  return runInTransaction(db, () => {
    // Re-check the issuer's current authority inside the transaction before writing.
    assertPermissionDelegationManager(db, actor);
    const targetUser = db
      .prepare('SELECT id, name FROM users WHERE id = ? AND business_id = ?')
      .get(toUserId, actor.businessId) as { id: string; name: string } | undefined;
    if (!targetUser) throw new HttpServiceError(404, 'کاربر گیرنده در این سازمان یافت نشد.');

    const targetPolicy = loadUserPolicyRow(db, actor.businessId, toUserId);
    if (targetPolicy && !targetPolicy.active) {
      throw new HttpServiceError(400, 'امکان تفویض اختیار به کاربر غیرفعال وجود ندارد.');
    }

    const today = todayIsoDate();
    const conflict = db
      .prepare(
        `SELECT id FROM permission_delegations
         WHERE business_id = ? AND from_user_id = ? AND to_user_id = ?
           AND scope_role = ? AND active = 1 AND ends_at_iso >= ?`
      )
      .get(actor.businessId, actor.userId, toUserId, scopeRole, today);
    if (conflict) {
      throw new HttpServiceError(409, 'تفویض اختیار فعال مشابه برای این کاربر و نقش قبلاً ثبت شده است.');
    }

    const id = genId('dlg');
    const nowIso = new Date().toISOString();
    const startsAtIso = today;

    db.prepare(
      `INSERT INTO permission_delegations (
        id, business_id, from_user_id, to_user_id, scope_role, max_amount_rial,
        reason, starts_at_iso, ends_at_iso, active, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(id, actor.businessId, actor.userId, toUserId, scopeRole, requestedAmount, reason, startsAtIso, endsAtIso, nowIso);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تفویض اختیار موقت',
      targetType: 'permission_delegation',
      targetId: id,
      summary: `تفویض نقش ${scopeRole} (سقف ${requestedAmount}) به «${targetUser.name}» از ${startsAtIso} تا ${endsAtIso}`,
      afterJson: JSON.stringify({ toUserId, scopeRole, maxAmountRial: requestedAmount, startsAtIso, endsAtIso, reason }),
    });

    return {
      id,
      businessId: actor.businessId,
      fromUserId: actor.userId,
      fromUserName: actor.name,
      toUserId,
      toUserName: targetUser.name,
      scopeRole,
      maxAmountRial: requestedAmount,
      reason,
      startsAtIso,
      endsAtIso,
      active: true,
    };
  });
}

/**
 * Revokes an active permission delegation immediately AND invalidates active sessions
 * of the delegatee so stale elevated permissions cannot persist (A3).
 */
export function revokePermissionDelegationTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  delegationId: string,
  reason?: string
): { ok: true; revokedSessions: number } {
  return runInTransaction(db, () => {
    const row = db
      .prepare(
        `SELECT id, from_user_id, to_user_id, scope_role, active
         FROM permission_delegations WHERE id = ? AND business_id = ?`
      )
      .get(delegationId, actor.businessId) as
      | { id: string; from_user_id: string; to_user_id: string; scope_role: string; active: number }
      | undefined;
    if (!row) throw new HttpServiceError(404, 'تفویض اختیار یافت نشد.');

    const canRevoke =
      row.from_user_id === actor.userId || isOwnerOrAdmin(db, actor);
    if (!canRevoke) {
      throw new HttpServiceError(403, 'فقط تفویض‌دهنده، مالک یا مدیر سیستم مجاز به لغو این تفویض اختیار است.');
    }

    db.prepare(
      'UPDATE permission_delegations SET active = 0 WHERE id = ? AND business_id = ?'
    ).run(delegationId, actor.businessId);

    const revokedSessions = revokeAllUserSessions(db, row.to_user_id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'لغو تفویض اختیار و ابطال نشست‌ها',
      targetType: 'permission_delegation',
      targetId: delegationId,
      summary: `لغو تفویض نقش ${row.scope_role} و ابطال ${revokedSessions} نشست فعال کاربر${reason ? ` (${reason})` : ''}`,
    });

    return { ok: true, revokedSessions };
  });
}

/**
 * Resolves a user's active effective positions & delegated authorities server-side.
 * Never trusts stale JWT claims, auto-promotes specialists to owner, or honors
 * delegations from deactivated users.
 */
export function resolveEffectiveUserAuthorities(
  db: DatabaseSync,
  businessId: string,
  userId: string
): {
  activeRoles: string[];
  maxApprovalLimitRial: number;
  positions: Array<{ id: string; title: string; permissionRole: string }>;
} {
  const today = todayIsoDate();
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.permission_role, p.approval_limit_rial
       FROM position_assignments pa
       JOIN org_positions p ON p.id = pa.position_id AND p.business_id = pa.business_id
       WHERE pa.business_id = ? AND pa.user_id = ? AND pa.active = 1 AND p.active = 1
         AND pa.effective_from_iso <= ?
         AND (pa.effective_to_iso IS NULL OR pa.effective_to_iso >= ?)`
    )
    .all(businessId, userId, today, today) as Array<{
    id: string;
    title: string;
    permission_role: string;
    approval_limit_rial: number;
  }>;

  const delegRows = db
    .prepare(
      `SELECT d.from_user_id, d.scope_role, d.max_amount_rial
       FROM permission_delegations d
       JOIN users fu ON fu.id = d.from_user_id AND fu.business_id = d.business_id
       WHERE d.business_id = ? AND d.to_user_id = ? AND d.active = 1
         AND d.starts_at_iso <= ? AND d.ends_at_iso >= ?`
    )
    .all(businessId, userId, today, today) as Array<{
    from_user_id: string;
    scope_role: string;
    max_amount_rial: number;
  }>;

  const roles = new Set<string>();
  let maxLimit = 0;
  for (const r of rows) {
    roles.add(r.permission_role);
    if (r.approval_limit_rial > maxLimit) maxLimit = r.approval_limit_rial;
  }
  for (const d of delegRows) {
    // Only honor delegation if the delegator account is still active
    const delegatorPolicy = loadUserPolicyRow(db, businessId, d.from_user_id);
    if (delegatorPolicy && !delegatorPolicy.active) continue;
    roles.add(d.scope_role);
    if (d.max_amount_rial > maxLimit) maxLimit = d.max_amount_rial;
  }

  return {
    activeRoles: Array.from(roles),
    maxApprovalLimitRial: maxLimit,
    positions: rows.map((r) => ({ id: r.id, title: r.title, permissionRole: r.permission_role })),
  };
}
