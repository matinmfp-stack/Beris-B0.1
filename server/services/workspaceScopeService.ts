import type { DatabaseSync } from 'node:sqlite';
import { isWarehouseAllowedFailClosed } from '../../src/engine/authorization.ts';
import type { RoleId, UserPolicy } from '../../src/engine/osContracts.ts';
import {
  ROLE_WORKSPACE_CONFIGS,
  hasPayrollAccess,
  userRoleToRoleId,
} from '../../src/engine/policies.ts';
import type {
  AuditLogEntry,
  JournalEntry,
  Party,
  Product,
  UserAccount,
  UserRole,
} from '../../src/engine/types.ts';
import type { WorkspaceSnapshot } from '../../src/types/workspace.ts';
import { getInternalBusinessSnapshot, loadUserPolicyRow } from '../db.ts';
import { resolveEffectiveAuthContext } from './authorizationService.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { listWorkTasks } from './workCenterService.ts';

const PAYROLL_TEXT_RE = /حقوق|دستمزد|payroll|فیش\s*حقوق|مساعده|بیمه\s*تامین/i;
const SENSITIVE_AUDIT_RE =
  /حقوق|دستمزد|payroll|فیش\s*حقوق|مالیات|tax|بکاپ|backup|پشتیبان|سیاست\s*دسترسی|user_policy|کد\s*ورود|رمز/i;

function isPayrollJournalEntry(entry: JournalEntry): boolean {
  if (PAYROLL_TEXT_RE.test(entry.description)) return true;
  if (entry.referenceId && entry.referenceId.startsWith('pr_')) return true;
  if (entry.lines.some((l) => l.accountCode === '6100' && /حقوق|دستمزد/.test(l.accountName))) {
    return true;
  }
  return false;
}

function sanitizeAuditLog(log: AuditLogEntry, includeRawDiff: boolean): AuditLogEntry {
  if (includeRawDiff) return log;
  return {
    id: log.id,
    businessId: log.businessId,
    userId: log.userId,
    userName: log.userName,
    userRole: log.userRole,
    actorType: log.actorType,
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    summary: log.summary,
    timestampIso: log.timestampIso,
    requestId: log.requestId,
  };
}

function sanitizePartyForWarehouse(party: Party): Party {
  return {
    ...party,
    creditLimitRial: 0,
    contractDiscountBps: 0,
    nationalOrEconomicId: '',
    followUpNote: undefined,
    notes: '',
  };
}

function sanitizeProductCost(product: Product): Product {
  return {
    ...product,
    costPriceRial: 0,
  };
}

function resolveUserAndPolicy(
  targetDb: DatabaseSync,
  actor: LifecycleActor
): { effectiveRoleId: RoleId; policy: UserPolicy | null; userRole: UserRole } {
  const userRow = targetDb
    .prepare('SELECT id, role FROM users WHERE id = ? AND business_id = ?')
    .get(actor.userId, actor.businessId) as { id: string; role: UserRole } | undefined;

  if (!userRow) {
    throw new HttpServiceError(403, 'کاربر عضو این کسب‌وکار نیست یا دسترسی آن لغو شده است.');
  }

  const policy = loadUserPolicyRow(targetDb, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }

  const effectiveRoleId: RoleId = policy?.role ?? userRoleToRoleId(userRow.role);
  return { effectiveRoleId, policy, userRole: userRow.role };
}

export function filterWorkPodsForActor<
  T extends {
    memberUserIds: string[];
    items: Array<{ createdByUserId: string; assignedToUserId?: string | null }>;
  },
>(workPods: readonly T[], userId: string, isAdmin: boolean): T[] {
  return workPods
    .filter((pod) =>
      isAdmin ||
      pod.memberUserIds.includes(userId) ||
      pod.items.some((item) => item.createdByUserId === userId || item.assignedToUserId === userId)
    )
    .map((pod) => {
      if (isAdmin || pod.memberUserIds.includes(userId)) return pod;
      return {
        ...pod,
        items: pod.items.filter(
          (item) => item.createdByUserId === userId || item.assignedToUserId === userId
        ),
      };
    });
}

export interface ScopedSnapshotOptions {
  includeWorkTasks?: boolean;
}

/**
 * User-Scoped Workspace DTO builder.
 * Always derives access strictly from verified server-side user membership, role,
 * effective UserPolicy, warehouse scope, and explicit sensitive permissions.
 */
export function getUserScopedWorkspaceSnapshot(
  targetDb: DatabaseSync,
  actor: LifecycleActor,
  options: ScopedSnapshotOptions = {}
): WorkspaceSnapshot {
  const { effectiveRoleId, policy } = resolveUserAndPolicy(targetDb, actor);
  const full = getInternalBusinessSnapshot(actor.businessId, {
    id: actor.userId,
    role: actor.role,
  });

  if (!full) {
    throw new HttpServiceError(404, 'کسب‌وکار یافت نشد.');
  }

  const authContext = resolveEffectiveAuthContext(targetDb, actor);

  const isAdmin = effectiveRoleId === 'admin';
  const isAccountant = effectiveRoleId === 'accountant';
  const isHr = effectiveRoleId === 'hr';
  const isWarehouse = effectiveRoleId === 'warehouse';
  const isSales = effectiveRoleId === 'sales';
  const isBuyer = effectiveRoleId === 'buyer';
  const isRestricted = effectiveRoleId === 'restricted';
  const payrollAllowed = hasPayrollAccess(effectiveRoleId, policy);

  // Strict fail-closed warehouse scoping:
  // - Non-privileged roles with EMPTY allowedWarehouseIds get ZERO warehouses (never unrestricted!)
  // - Records with missing/null warehouseId NEVER bypass warehouse restrictions!
  const allowedWarehouseIds = authContext.scopes.allowedWarehouseIds;
  const warehouseScope = authContext.scopes.warehouseScope;
  const hasWarehouseRestriction = warehouseScope !== 'all';
  const warehouseAllowed = (warehouseId?: string | null): boolean =>
    isWarehouseAllowedFailClosed(warehouseScope, allowedWarehouseIds, warehouseId);

  // 1. Tenant isolation: NEVER expose other businesses
  const businesses = [full.business];

  // 2. User Policies: Admin sees all; HR sees team metadata; others see ONLY their own policy
  const activeUserPolicy =
    policy ?? full.userPolicies?.find((p) => p.userId === actor.userId) ?? null;
  const userPolicies: UserPolicy[] = isAdmin
    ? full.userPolicies ?? []
    : isHr
      ? (full.userPolicies ?? []).map((p) => ({
          ...p,
          // HR doesn't need approval thresholds/warehouse financial overrides of admins
          approvalLimitRial: p.userId === actor.userId ? p.approvalLimitRial : 0,
        }))
      : activeUserPolicy
        ? [activeUserPolicy]
        : [];

  // 3. Users: strip contact info of other users for non-admin/accountant/hr roles
  const users: UserAccount[] = full.users.map((u) => {
    if (isAdmin || isAccountant || isHr || u.id === actor.userId) return u;
    return {
      ...u,
      phoneOrEmail: '',
    };
  });

  // 4. Payroll & Employees: explicit permission required for accountant
  const employees = payrollAllowed ? full.employees : [];
  const payrollRuns = payrollAllowed ? full.payrollRuns ?? [] : [];

  // 5. Parties, Activities, Contracts
  let parties: Party[] = [];
  if (isAdmin || isAccountant) {
    parties = full.parties;
  } else if (isSales) {
    parties = full.parties.filter(
      (p) =>
        (p.type === 'customer' || p.type === 'both') &&
        p.assignedSalespersonId === actor.userId
    );
  } else if (isBuyer) {
    parties = full.parties.filter((p) => p.type === 'supplier' || p.type === 'both');
  } else if (isWarehouse) {
    parties = full.parties
      .filter((p) => p.type === 'supplier' || p.type === 'both')
      .map(sanitizePartyForWarehouse);
  } else if (isHr || isRestricted) {
    parties = [];
  } else {
    // medical_plugin gets strictly assigned customers only
    parties = full.parties.filter(
      (p) =>
        (p.type === 'customer' || p.type === 'both') &&
        p.assignedSalespersonId === actor.userId
    );
  }
  const allowedPartyIds = new Set(parties.map((p) => p.id));

  const partyActivities =
    isAdmin || isAccountant
      ? full.partyActivities ?? []
      : isSales || isBuyer
        ? (full.partyActivities ?? []).filter((a) => allowedPartyIds.has(a.partyId))
        : [];

  const contracts =
    isAdmin || isAccountant
      ? full.contracts
      : isSales || isBuyer
        ? full.contracts.filter((c) => allowedPartyIds.has(c.partyId))
        : [];

  // 6. Warehouses, Batches, Inventory Movements, Valuation Layers
  const warehouses =
    isHr
      ? []
      : hasWarehouseRestriction
        ? full.warehouses.filter((w) => allowedWarehouseIds.includes(w.id))
        : full.warehouses;

  const batches =
    isHr
      ? []
      : hasWarehouseRestriction
        ? full.batches.filter((b) => warehouseAllowed(b.warehouseId))
        : full.batches;

  const inventoryMovements =
    isHr
      ? []
      : hasWarehouseRestriction
        ? full.inventoryMovements.filter((m) => warehouseAllowed(m.warehouseId))
        : full.inventoryMovements;

  const stockValuationLayers =
    isAdmin || isAccountant || isBuyer
      ? (full.stockValuationLayers ?? []).filter((l) => warehouseAllowed(l.warehouseId))
      : [];

  // 7. Products & Suppliers: hide cost prices from sales/warehouse
  const products: Product[] = isHr
    ? []
    : isSales || isWarehouse
      ? full.products.map(sanitizeProductCost)
      : full.products;

  const productSuppliers =
    isAdmin || isAccountant || isBuyer || isWarehouse
      ? full.productSuppliers ?? []
      : [];

  // 8. Invoices
  let invoices = full.invoices;
  if (isAdmin || isAccountant) {
    invoices = full.invoices;
  } else if (isSales) {
    invoices = full.invoices.filter(
      (inv) =>
        (inv.type === 'sale' || inv.type === 'sale_return') &&
        (inv.createdBy === actor.userId || allowedPartyIds.has(inv.partyId))
    );
  } else if (isBuyer) {
    invoices = full.invoices.filter(
      (inv) =>
        (inv.type === 'purchase' || inv.type === 'purchase_return') &&
        warehouseAllowed(inv.warehouseId)
    );
  } else if (isWarehouse) {
    invoices = full.invoices.filter(
      (inv) =>
        (inv.type === 'purchase' || inv.type === 'purchase_return') &&
        warehouseAllowed(inv.warehouseId)
    );
  } else if (isHr || isRestricted) {
    invoices = [];
  } else {
    invoices = full.invoices.filter(
      (inv) =>
        (inv.type === 'sale' || inv.type === 'sale_return') &&
        (inv.createdBy === actor.userId || allowedPartyIds.has(inv.partyId))
    );
  }

  // 9. Accounting, Expenses, Loans, Fixed Assets
  const journalEntries: JournalEntry[] = isAdmin
    ? full.journalEntries
    : isAccountant
      ? payrollAllowed
        ? full.journalEntries
        : full.journalEntries.filter((j) => !isPayrollJournalEntry(j))
      : [];

  const expenses = isAdmin || isAccountant ? full.expenses : [];
  const loans = isAdmin || isAccountant ? full.loans : [];
  const fixedAssets = isAdmin || isAccountant ? full.fixedAssets : [];

  // 10. Checks & Payment Promises
  const checks =
    isAdmin || isAccountant
      ? full.checks
      : isSales
        ? full.checks.filter((c) => allowedPartyIds.has(c.partyId))
        : [];

  const paymentPromises =
    isAdmin || isAccountant
      ? full.paymentPromises
      : isSales
        ? full.paymentPromises.filter((pp) => allowedPartyIds.has(pp.partyId))
        : [];

  // 11. Messages
  const messages =
    isAdmin || isAccountant
      ? full.messages
      : isSales || isBuyer
        ? full.messages.filter((m) => allowedPartyIds.has(m.partyId))
        : [];

  // 12. Review Queue (OCR)
  const reviewQueue =
    isAdmin || isAccountant
      ? full.reviewQueue
      : isBuyer || isWarehouse
        ? full.reviewQueue.filter(
            (r) =>
              r.kind !== 'check_photo' &&
              (r.invoiceType === 'purchase' || r.invoiceType === 'purchase_return')
          )
        : isSales
          ? full.reviewQueue.filter(
              (r) =>
                r.kind === 'check_photo' ||
                ((r.kind === 'command_draft' || r.kind === 'invoice_photo') &&
                  (r.invoiceType === 'sale' || r.invoiceType === 'sale_return'))
            )
          : [];

  // 13. Audit Logs
  let auditLogs: AuditLogEntry[] = [];
  if (isAdmin) {
    auditLogs = full.auditLogs;
  } else if (isAccountant) {
    auditLogs = full.auditLogs
      .filter((log) => {
        if (log.targetType === 'user_policy') return false;
        if (!payrollAllowed && (log.targetType === 'payroll_run' || PAYROLL_TEXT_RE.test(log.action + ' ' + log.summary))) {
          return false;
        }
        return true;
      })
      .map((log) => sanitizeAuditLog(log, false));
  } else if (isHr) {
    auditLogs = full.auditLogs
      .filter((log) => log.targetType === 'payroll_run' || log.userId === actor.userId)
      .map((log) => sanitizeAuditLog(log, false));
  } else if (isWarehouse) {
    auditLogs = full.auditLogs
      .filter(
        (log) =>
          (log.userId === actor.userId ||
            ['product', 'batch', 'inventory', 'pod_handoff', 'work_task'].includes(log.targetType)) &&
          !SENSITIVE_AUDIT_RE.test(log.action + ' ' + log.summary)
      )
      .map((log) => sanitizeAuditLog(log, false));
  } else {
    auditLogs = full.auditLogs
      .filter(
        (log) =>
          log.userId === actor.userId &&
          !SENSITIVE_AUDIT_RE.test(log.action + ' ' + log.summary)
      )
      .map((log) => sanitizeAuditLog(log, false));
  }

  // 14. AI Memories & Automations
  const aiMemories =
    isAdmin || isAccountant
      ? full.aiMemories
      : isWarehouse || isBuyer
        ? full.aiMemories.filter((m) => m.scope === 'inventory')
        : isSales
          ? full.aiMemories.filter((m) => m.scope === 'customer' || m.scope === 'pricing')
          : [];

  const automations =
    isAdmin || isAccountant
      ? full.automations
      : isWarehouse || isBuyer
        ? full.automations.filter(
            (a) => a.triggerType === 'expiry_watch' || a.triggerType === 'low_stock'
          )
        : isSales
          ? full.automations.filter(
              (a) => a.triggerType === 'overdue_check' || a.triggerType === 'low_stock'
            )
          : [];

  // 15. WorkPods & Handoffs
  const workPods = filterWorkPodsForActor(full.workPods ?? [], actor.userId, isAdmin);

  // 16. Canonical Work Tasks shared with Work Center
  const workTasks =
    options.includeWorkTasks === false ? undefined : listWorkTasks(targetDb, actor);

  return {
    business: full.business,
    businesses,
    users,
    parties,
    partyActivities,
    products,
    productSuppliers,
    warehouses,
    batches,
    stockValuationLayers,
    inventoryMovements,
    contracts,
    invoices,
    checks,
    expenses,
    journalEntries,
    reviewQueue,
    auditLogs,
    messages,
    aiMemories,
    automations,
    paymentPromises,
    employees,
    fixedAssets,
    loans,
    userPolicies,
    activeUserPolicy,
    roleWorkspaceConfig: (() => {
      const baseCfg = ROLE_WORKSPACE_CONFIGS[effectiveRoleId] ?? ROLE_WORKSPACE_CONFIGS.restricted;
      if (isAccountant && !payrollAllowed) {
        return {
          ...baseCfg,
          hiddenModules: [...new Set([...baseCfg.hiddenModules, 'payroll'])],
          navItems: baseCfg.navItems.filter((item) => item.id !== 'payroll'),
        };
      }
      return baseCfg;
    })(),
    workPods,
    workTasks,
    payrollRuns,
    authContext,
  };
}
