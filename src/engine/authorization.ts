import type { RoleId, UserPolicy } from './osContracts.ts';
import type { EnabledModule, UserRole } from './types.ts';

/**
 * Granular Resource + Action permission codes (canonical V2.0 authorization model).
 * Never use a single generic permission to represent an entire business module.
 */
export type GranularPermission =
  // Finance & Accounting
  | 'finance.journal.read'
  | 'finance.journal.create'
  | 'finance.journal.submit'
  | 'finance.journal.approve'
  | 'finance.journal.post'
  | 'finance.journal.reverse'
  | 'finance.bank_account.read'
  | 'finance.bank_reconciliation.manage'
  | 'finance.settlement.read'
  | 'finance.settlement.create'
  | 'finance.settlement.allocate'
  | 'finance.settlement.reverse'
  | 'finance.check.read'
  | 'finance.check.manage'
  | 'finance.expense.manage'
  | 'finance.reports.read'
  | 'finance.period.lock'
  | 'finance.payroll.approve'
  | 'finance.payroll.post'
  // Sales & CRM
  | 'sales.customer.read'
  | 'sales.customer.manage'
  | 'sales.quote.create'
  | 'sales.order.manage'
  | 'sales.discount.approve'
  | 'sales.invoice.create'
  | 'sales.invoice.confirm'
  | 'sales.return.create'
  // Procurement & Suppliers
  | 'procurement.supplier.read'
  | 'procurement.request.create'
  | 'procurement.request.approve'
  | 'procurement.purchase_order.create'
  | 'procurement.purchase_order.approve'
  | 'procurement.three_way_match.manage'
  // Inventory & Warehouse
  | 'inventory.item.read'
  | 'inventory.cost.read'
  | 'inventory.receipt.confirm'
  | 'inventory.movement.create'
  | 'inventory.transfer.create'
  | 'inventory.adjustment.create'
  | 'inventory.adjustment.approve'
  | 'inventory.quality.resolve'
  // Human Resources
  | 'hr.employee.read'
  | 'hr.employee.manage'
  | 'hr.payroll.read'
  | 'hr.payroll.prepare'
  // Support & Documents
  | 'support.ticket.manage'
  | 'documents.internal.read'
  | 'documents.internal.manage'
  | 'documents.restricted.read'
  | 'documents.restricted.manage'
  // Work Center & Approvals
  | 'work.task.read'
  | 'work.task.create'
  | 'work.approval.view'
  // System & Governance
  | 'system.users.manage'
  | 'system.permissions.manage'
  | 'system.org.manage'
  | 'system.settings.manage'
  | 'system.audit.read'
  // Module Entitlements (NOT security roles!)
  | 'module.medical.use';

export type ScopeKind =
  | 'business'
  | 'warehouse'
  | 'assigned_customers'
  | 'department'
  | 'own'
  | 'none';

export interface EffectivePermissionContext {
  userId: string;
  businessId: string;
  baseUserRole: UserRole;
  effectiveRoleId: RoleId;
  activeRoles: RoleId[];
  active: boolean;
  isOwnerOrAdmin: boolean;
  permissions: GranularPermission[];
  scopes: {
    warehouseScope: 'all' | 'explicit_only' | 'none';
    allowedWarehouseIds: string[];
    customerScope: 'all' | 'assigned_only' | 'none';
    allowedCustomerGroupIds: string[];
    payrollAllowed: boolean;
    costPriceAllowed: boolean;
  };
  limits: {
    approvalLimitRial: number;
    requiresSecondApproverAboveRial: number | null;
    canOverrideAfterHours: boolean;
  };
  moduleEntitlements: EnabledModule[];
  resolvedAtIso: string;
}

const ALL_GRANULAR_PERMISSIONS: readonly GranularPermission[] = [
  'finance.journal.read',
  'finance.journal.create',
  'finance.journal.submit',
  'finance.journal.approve',
  'finance.journal.post',
  'finance.journal.reverse',
  'finance.bank_account.read',
  'finance.bank_reconciliation.manage',
  'finance.settlement.read',
  'finance.settlement.create',
  'finance.settlement.allocate',
  'finance.settlement.reverse',
  'finance.check.read',
  'finance.check.manage',
  'finance.expense.manage',
  'finance.reports.read',
  'finance.period.lock',
  'finance.payroll.approve',
  'finance.payroll.post',
  'sales.customer.read',
  'sales.customer.manage',
  'sales.quote.create',
  'sales.order.manage',
  'sales.discount.approve',
  'sales.invoice.create',
  'sales.invoice.confirm',
  'sales.return.create',
  'procurement.supplier.read',
  'procurement.request.create',
  'procurement.request.approve',
  'procurement.purchase_order.create',
  'procurement.purchase_order.approve',
  'procurement.three_way_match.manage',
  'inventory.item.read',
  'inventory.cost.read',
  'inventory.receipt.confirm',
  'inventory.movement.create',
  'inventory.transfer.create',
  'inventory.adjustment.create',
  'inventory.adjustment.approve',
  'inventory.quality.resolve',
  'hr.employee.read',
  'hr.employee.manage',
  'hr.payroll.read',
  'hr.payroll.prepare',
  'support.ticket.manage',
  'documents.internal.read',
  'documents.internal.manage',
  'documents.restricted.read',
  'documents.restricted.manage',
  'work.task.read',
  'work.task.create',
  'work.approval.view',
  'system.users.manage',
  'system.permissions.manage',
  'system.org.manage',
  'system.settings.manage',
  'system.audit.read',
  'module.medical.use',
];

/**
 * Strict least-privilege permission templates by RoleId.
 * - `accountant`: NO user management, NO permission admin, NO HR/payroll by default,
 *   NO unrestricted sales/warehouse operations.
 * - `hr`: NO owner/admin, NO bank/journal access, NO sales/warehouse access.
 * - `medical_plugin`: module entitlement + scoped sales/inventory read ONLY (NEVER owner!).
 * - `restricted`: fail-closed minimal permissions for unrecognized/unassigned roles.
 */
export const ROLE_PERMISSION_TEMPLATES: Record<RoleId, readonly GranularPermission[]> = {
  admin: ALL_GRANULAR_PERMISSIONS,

  accountant: [
    'finance.journal.read',
    'finance.journal.create',
    'finance.journal.submit',
    'finance.journal.approve',
    'finance.journal.post',
    'finance.journal.reverse',
    'finance.bank_account.read',
    'finance.bank_reconciliation.manage',
    'finance.settlement.read',
    'finance.settlement.create',
    'finance.settlement.allocate',
    'finance.settlement.reverse',
    'finance.check.read',
    'finance.check.manage',
    'finance.expense.manage',
    'finance.reports.read',
    'finance.period.lock',
    'procurement.request.create',
    'procurement.request.approve',
    // Read-only context needed to verify financial source docs
    'sales.customer.read',
    'procurement.supplier.read',
    'procurement.three_way_match.manage',
    'inventory.item.read',
    'inventory.cost.read',
    'documents.internal.read',
    'documents.internal.manage',
    'documents.restricted.read',
    'work.task.read',
    'work.task.create',
    'work.approval.view',
  ],

  sales: [
    'sales.customer.read',
    'sales.customer.manage',
    'sales.quote.create',
    'sales.order.manage',
    'sales.invoice.create',
    'sales.return.create',
    'inventory.item.read',
    'finance.check.read',
    'finance.settlement.read',
    'support.ticket.manage',
    'documents.internal.read',
    'work.task.read',
    'work.task.create',
    'work.approval.view',
  ],

  buyer: [
    'procurement.supplier.read',
    'procurement.request.create',
    'procurement.purchase_order.create',
    'procurement.three_way_match.manage',
    'inventory.item.read',
    'inventory.receipt.confirm',
    'inventory.quality.resolve',
    'inventory.cost.read',
    'documents.internal.read',
    'documents.internal.manage',
    'work.task.read',
    'work.task.create',
    'work.approval.view',
  ],

  warehouse: [
    'procurement.supplier.read',
    'inventory.item.read',
    'inventory.receipt.confirm',
    'inventory.movement.create',
    'inventory.transfer.create',
    'inventory.adjustment.create',
    'inventory.quality.resolve',
    'documents.internal.read',
    'work.task.read',
    'work.task.create',
    'work.approval.view',
  ],

  hr: [
    'hr.employee.read',
    'hr.employee.manage',
    'hr.payroll.read',
    'hr.payroll.prepare',
    'documents.internal.read',
    'documents.internal.manage',
    'work.task.read',
    'work.task.create',
    'work.approval.view',
  ],

  medical_plugin: [
    'module.medical.use',
    'sales.customer.read',
    'inventory.item.read',
    'documents.internal.read',
    'work.task.read',
    'work.task.create',
  ],

  restricted: [
    'work.task.read',
  ],
};

export interface BuildEffectiveAuthParams {
  userId: string;
  businessId: string;
  baseUserRole: UserRole;
  effectiveRoleId: RoleId;
  extraRoles?: RoleId[];
  policy?: UserPolicy | null;
  enabledModules?: EnabledModule[];
  maxApprovalLimitRial?: number;
}

/**
 * Builds the canonical, serializable EffectivePermissionContext shared between server
 * enforcement and client rendering. Unknown roles always fail closed.
 */
export function buildEffectivePermissionContext(
  params: BuildEffectiveAuthParams
): EffectivePermissionContext {
  const {
    userId,
    businessId,
    baseUserRole,
    effectiveRoleId,
    extraRoles = [],
    policy,
    enabledModules = [],
    maxApprovalLimitRial,
  } = params;

  const active = policy ? Boolean(policy.active) : true;
  const activeRolesSet = new Set<RoleId>([effectiveRoleId, ...extraRoles]);
  const activeRoles = [...activeRolesSet];
  const isOwnerOrAdmin = active && (effectiveRoleId === 'admin' || baseUserRole === 'owner');

  const permSet = new Set<GranularPermission>();
  if (active) {
    if (isOwnerOrAdmin) {
      for (const p of ALL_GRANULAR_PERMISSIONS) {
        if (p === 'module.medical.use' && !enabledModules.includes('medical_supplies')) {
          continue;
        }
        permSet.add(p);
      }
    } else {
      for (const r of activeRoles) {
        const tmpl = ROLE_PERMISSION_TEMPLATES[r] ?? ROLE_PERMISSION_TEMPLATES.restricted;
        for (const p of tmpl) {
          if (p === 'module.medical.use' && !enabledModules.includes('medical_supplies')) {
            continue;
          }
          permSet.add(p);
        }
      }
    }

    // Explicit payroll grant for accountant (never implicit!)
    if (activeRoles.includes('accountant') && policy?.canAccessPayroll === true) {
      permSet.add('hr.employee.read');
      permSet.add('hr.payroll.read');
      permSet.add('finance.payroll.approve');
      permSet.add('finance.payroll.post');
    }
  }

  // Strict fail-closed scopes:
  // Non-privileged roles with EMPTY allowedWarehouseIds get 'explicit_only' with []
  // -> ZERO warehouse access until explicitly assigned (never silently unrestricted!).
  const allowedWarehouseIds = isOwnerOrAdmin
    ? []
    : Array.isArray(policy?.allowedWarehouseIds)
      ? policy.allowedWarehouseIds.filter(Boolean)
      : [];

  const warehouseScope: EffectivePermissionContext['scopes']['warehouseScope'] = !active
    ? 'none'
    : isOwnerOrAdmin || activeRoles.includes('accountant')
      ? 'all'
      : activeRoles.includes('hr')
        ? 'none'
        : 'explicit_only';

  const allowedCustomerGroupIds = isOwnerOrAdmin
    ? []
    : Array.isArray(policy?.allowedCustomerGroupIds)
      ? policy.allowedCustomerGroupIds.filter(Boolean)
      : [];

  const customerScope: EffectivePermissionContext['scopes']['customerScope'] = !active
    ? 'none'
    : isOwnerOrAdmin || activeRoles.includes('accountant')
      ? 'all'
      : activeRoles.includes('sales') || activeRoles.includes('medical_plugin')
        ? 'assigned_only'
        : 'none';

  const payrollAllowed =
    active &&
    (isOwnerOrAdmin ||
      activeRoles.includes('hr') ||
      (activeRoles.includes('accountant') && policy?.canAccessPayroll === true));

  const costPriceAllowed =
    active &&
    (isOwnerOrAdmin || activeRoles.includes('accountant') || activeRoles.includes('buyer'));

  const resolvedLimit = isOwnerOrAdmin
    ? Number.MAX_SAFE_INTEGER
    : Math.max(policy?.approvalLimitRial ?? 0, maxApprovalLimitRial ?? 0);

  return {
    userId,
    businessId,
    baseUserRole,
    effectiveRoleId: active ? effectiveRoleId : 'restricted',
    activeRoles: active ? activeRoles : ['restricted'],
    active,
    isOwnerOrAdmin,
    permissions: [...permSet],
    scopes: {
      warehouseScope,
      allowedWarehouseIds,
      customerScope,
      allowedCustomerGroupIds,
      payrollAllowed,
      costPriceAllowed,
    },
    limits: {
      approvalLimitRial: active ? resolvedLimit : 0,
      requiresSecondApproverAboveRial: policy?.requiresSecondApproverAboveRial ?? null,
      canOverrideAfterHours: isOwnerOrAdmin || Boolean(policy?.canOverrideAfterHours),
    },
    moduleEntitlements: enabledModules,
    resolvedAtIso: new Date().toISOString(),
  };
}

export interface ScopeCheckTarget {
  warehouseId?: string | null;
  customerGroupId?: string | null;
  assignedSalespersonId?: string | null;
  amountRial?: number;
}

/**
 * Authoritative permission + fail-closed scope evaluation.
 */
export function evaluateGranularPermission(
  ctx: EffectivePermissionContext,
  permission: GranularPermission,
  target: ScopeCheckTarget = {}
): { allowed: boolean; reasonFa?: string } {
  if (!ctx.active) {
    return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  }
  if (!ctx.permissions.includes(permission)) {
    return { allowed: false, reasonFa: `مجوز انجام عملیات (${permission}) وجود ندارد.` };
  }

  // Warehouse scope enforcement (fail-closed!)
  if (
    permission.startsWith('inventory.') &&
    ctx.scopes.warehouseScope !== 'all'
  ) {
    if (ctx.scopes.warehouseScope === 'none' || ctx.scopes.allowedWarehouseIds.length === 0) {
      return {
        allowed: false,
        reasonFa: 'هیچ انباری به حساب کاربری شما تخصیص داده نشده است (سیاست امنیتی Fail-Closed).',
      };
    }
    if (!target.warehouseId || !ctx.scopes.allowedWarehouseIds.includes(target.warehouseId)) {
      return {
        allowed: false,
        reasonFa: 'انبار این رکورد مشخص نیست یا در محدوده دسترسی شما قرار ندارد.',
      };
    }
  }

  // Customer scope enforcement for sales users
  if (
    permission === 'sales.customer.read' &&
    ctx.scopes.customerScope === 'assigned_only'
  ) {
    if (
      target.assignedSalespersonId &&
      target.assignedSalespersonId !== ctx.userId
    ) {
      return {
        allowed: false,
        reasonFa: 'این مشتری به کارشناس فروش دیگری تخصیص داده شده است.',
      };
    }
    if (
      target.customerGroupId &&
      ctx.scopes.allowedCustomerGroupIds.length > 0 &&
      !ctx.scopes.allowedCustomerGroupIds.includes(target.customerGroupId)
    ) {
      return {
        allowed: false,
        reasonFa: 'این گروه مشتری در محدوده مجاز شما نیست.',
      };
    }
  }

  // Approval amount limit check
  if (
    permission.endsWith('.approve') &&
    typeof target.amountRial === 'number' &&
    target.amountRial > ctx.limits.approvalLimitRial
  ) {
    return {
      allowed: false,
      reasonFa: 'مبلغ از سقف تأیید مجاز شما بیشتر است و نیازمند ارجاع به سطح بالاتر است.',
    };
  }

  return { allowed: true };
}

/**
 * Helper: checks whether a warehouse record is visible under a user's scope (strict fail-closed).
 */
export function isWarehouseAllowedFailClosed(
  warehouseScope: EffectivePermissionContext['scopes']['warehouseScope'],
  allowedWarehouseIds: readonly string[],
  recordWarehouseId?: string | null
): boolean {
  if (warehouseScope === 'all') return true;
  if (warehouseScope === 'none') return false;
  if (allowedWarehouseIds.length === 0) return false;
  if (!recordWarehouseId || !recordWarehouseId.trim()) return false;
  return allowedWarehouseIds.includes(recordWarehouseId);
}
