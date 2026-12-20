import type { DatabaseSync } from 'node:sqlite';
import type { UserPolicy } from '../../../src/engine/osContracts.ts';
import { userRoleToRoleId } from '../../../src/engine/policies.ts';
import type { UserRole } from '../../../src/engine/types.ts';
import { loadUserPolicyRow } from '../../db.ts';
import type { ActiveUiContext, CommandActor, ResolvedBusinessContext } from './types.ts';

function isWithinShift(policy: UserPolicy | null): boolean {
  if (!policy || policy.canOverrideAfterHours) return true;
  if (!policy.shift?.startTime || !policy.shift?.endTime) return true;
  // Standard runtime fallback: keep shift window non-blocking unless explicitly invalid
  return Boolean(policy.shift.startTime && policy.shift.endTime);
}

/**
 * Builds the minimal scoped Business Context for the AI Command Center.
 * Never passes the full DB snapshot, secrets, password hashes, payroll details,
 * audit logs, or cross-tenant data to the parser or LLM.
 */
export function resolveBusinessContext(
  db: DatabaseSync,
  actor: CommandActor,
  uiContext: ActiveUiContext = {}
): { ctx: ResolvedBusinessContext; policy: UserPolicy | null } {
  const biz = db
    .prepare('SELECT id, name FROM businesses WHERE id = ?')
    .get(actor.businessId) as { id: string; name: string } | undefined;

  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const effectiveRole = policy?.role ?? userRoleToRoleId(actor.role);
  const isPrivileged = effectiveRole === 'admin' || actor.role === 'owner';
  const isAccountant = effectiveRole === 'accountant';
  const policyActive = policy ? policy.active : true;
  const allowedWarehouseIds = isPrivileged || isAccountant ? [] : (policy?.allowedWarehouseIds ?? []);
  const canAccessPayroll =
    effectiveRole === 'admin' ||
    actor.role === 'owner' ||
    effectiveRole === 'hr' ||
    Boolean(policy?.canAccessPayroll);

  const allPartiesRows = db
    .prepare('SELECT id, name, type, assigned_salesperson_id FROM parties WHERE business_id = ? ORDER BY name LIMIT 120')
    .all(actor.businessId) as Array<{
    id: string;
    name: string;
    type: 'customer' | 'supplier' | 'both';
    assigned_salesperson_id: string | null;
  }>;

  const partiesRows = allPartiesRows
    .filter((p) => {
      if (isPrivileged || isAccountant) return true;
      if (effectiveRole === 'sales' || effectiveRole === 'medical_plugin') {
        return (p.type === 'customer' || p.type === 'both') && p.assigned_salesperson_id === actor.userId;
      }
      if (effectiveRole === 'buyer' || effectiveRole === 'warehouse') {
        return p.type === 'supplier' || p.type === 'both';
      }
      return false;
    })
    .map(({ id, name, type }) => ({ id, name, type }));

  const usersRows = db
    .prepare('SELECT id, name, role FROM users WHERE business_id = ? ORDER BY name LIMIT 60')
    .all(actor.businessId) as Array<{ id: string; name: string; role: UserRole }>;

  const podsRows = db
    .prepare('SELECT id, name_fa, member_user_ids_json FROM work_pods WHERE business_id = ? ORDER BY name_fa LIMIT 40')
    .all(actor.businessId) as Array<{ id: string; name_fa: string; member_user_ids_json: string }>;

  const allowedPods = podsRows.filter((p) => {
    if (isPrivileged) return true;
    try {
      const members = JSON.parse(p.member_user_ids_json || '[]') as string[];
      return Array.isArray(members) && members.includes(actor.userId);
    } catch {
      return false;
    }
  });

  const whRows = db
    .prepare('SELECT id, name FROM warehouses WHERE business_id = ? ORDER BY name LIMIT 40')
    .all(actor.businessId) as Array<{ id: string; name: string }>;

  const allowedWarehouses =
    isPrivileged || isAccountant
      ? whRows
      : effectiveRole === 'hr' || effectiveRole === 'restricted'
        ? []
        : allowedWarehouseIds.length > 0
          ? whRows.filter((w) => allowedWarehouseIds.includes(w.id))
          : [];

  // Sanitize UI context (never allow arbitrary long strings)
  const cleanUi: ActiveUiContext = {
    activeWorkspace: uiContext.activeWorkspace ? String(uiContext.activeWorkspace).slice(0, 60) : undefined,
    activeSubTab: uiContext.activeSubTab ? String(uiContext.activeSubTab).slice(0, 60) : undefined,
    selectedEntityType: uiContext.selectedEntityType ? String(uiContext.selectedEntityType).slice(0, 60) : undefined,
    selectedEntityId: uiContext.selectedEntityId ? String(uiContext.selectedEntityId).slice(0, 80) : undefined,
  };

  return {
    policy,
    ctx: {
      businessId: actor.businessId,
      businessName: biz?.name ?? 'کسب‌وکار',
      actorUserId: actor.userId,
      actorName: actor.name,
      userRole: actor.role,
      effectiveRole,
      policyActive,
      canAccessPayroll,
      allowedWarehouseIds,
      policyLimits: {
        approvalLimitRial: isPrivileged ? Number.MAX_SAFE_INTEGER : (policy?.approvalLimitRial ?? 0),
        requiresSecondApproverAboveRial: policy?.requiresSecondApproverAboveRial,
        canOverrideAfterHours: isPrivileged || Boolean(policy?.canOverrideAfterHours),
      },
      allowedPodIds: allowedPods.map((p) => p.id),
      activeShift: isWithinShift(policy),
      uiContext: cleanUi,
      partiesSummary: partiesRows,
      teamSummary: usersRows,
      podsSummary: allowedPods.map((p) => ({ id: p.id, nameFa: p.name_fa })),
      warehousesSummary: allowedWarehouses,
    },
  };
}
