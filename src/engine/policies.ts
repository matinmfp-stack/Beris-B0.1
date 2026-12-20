import { jalaliDateLabel, todayIsoDate } from './jalali.ts';
import { applyBasisPoints, assertNonNegativeRial } from './money.ts';
import type {
  OcrDocumentDraft,
  OcrFieldExtraction,
  PayrollLine,
  PayrollRun,
  PodHandoffItem,
  RoleId,
  RoleWorkspaceConfig,
  ShiftWindow,
  SourceTrace as DocumentSourceTrace,
  UserPolicy,
  WorkPod,
} from './osContracts.ts';
import type { EmployeeRecord, OcrReviewItem, UserRole } from './types.ts';

export * from './osContracts.ts';

export const DEFAULT_POLICY_DISCLAIMER_FA =
  'برآورد مالیات و بیمه سهم کارمند بر اساس نرخ جاری محاسبه شده و پیش از پرداخت نهایی نیازمند تأیید حسابدار یا منبع رسمی است.';

export function userRoleToRoleId(role: UserRole): RoleId {
  switch (role) {
    case 'owner':
      return 'admin';
    case 'accountant':
      return 'accountant';
    case 'buyer':
      return 'buyer';
    case 'warehouse':
      return 'warehouse';
    case 'salesperson':
      return 'sales';
    case 'hr':
      return 'hr';
    case 'restricted':
    default:
      // Fail closed: unrecognized roles MUST NEVER escalate to admin!
      return 'restricted';
  }
}

export function roleIdToUserRole(roleId: RoleId): UserRole {
  switch (roleId) {
    case 'admin':
      return 'owner';
    case 'hr':
      // HR is a specialized function and must NEVER become owner!
      return 'hr';
    case 'medical_plugin':
      // Medical plugin is a module entitlement, NOT owner privilege!
      return 'salesperson';
    case 'accountant':
      return 'accountant';
    case 'buyer':
      return 'buyer';
    case 'warehouse':
      return 'warehouse';
    case 'sales':
      return 'salesperson';
    case 'restricted':
    default:
      return 'restricted';
  }
}

export const ROLE_WORKSPACES: Record<RoleId, RoleWorkspaceConfig> = {
  buyer: {
    role: 'buyer',
    titleFa: 'میز کار مسئول خرید',
    homeRoute: '/pods/buyer-warehouse',
    hiddenModules: ['payroll', 'journal_close', 'medical_records'],
    navItems: [
      { id: 'pod', labelFa: 'گروه خرید و انبار', route: '/pods/buyer-warehouse', primaryActionLabelFa: 'اسکن فاکتور خرید' },
      { id: 'po', labelFa: 'سفارش و مقایسه', route: '/purchasing', primaryActionLabelFa: 'سفارش جدید' },
      { id: 'vendors', labelFa: 'تامین‌کنندگان', route: '/parties/vendors', primaryActionLabelFa: 'ثبت تامین‌کننده' },
    ],
  },
  warehouse: {
    role: 'warehouse',
    titleFa: 'میز کار انباردار',
    homeRoute: '/warehouse/receipts',
    hiddenModules: ['payroll', 'sales_crm', 'tax_filing'],
    navItems: [
      { id: 'receipts', labelFa: 'رسیدهای ورودی', route: '/warehouse/receipts', primaryActionLabelFa: 'تایید رسید انبار' },
      { id: 'pod', labelFa: 'گروه خرید و انبار', route: '/pods/buyer-warehouse', primaryActionLabelFa: 'بررسی فاکتور ارسالی' },
      { id: 'count', labelFa: 'انبارگردانی و بارکد', route: '/warehouse/count', primaryActionLabelFa: 'اسکن بارکد' },
    ],
  },
  sales: {
    role: 'sales',
    titleFa: 'میز کار فروشنده',
    homeRoute: '/sales/quotes',
    hiddenModules: ['payroll', 'warehouse_count', 'journal_close'],
    navItems: [
      { id: 'quotes', labelFa: 'پیش‌فاکتور و فروش', route: '/sales/quotes', primaryActionLabelFa: 'فاکتور جدید' },
      { id: 'customers', labelFa: 'مشتریان من', route: '/parties/customers', primaryActionLabelFa: 'مشتری جدید' },
      { id: 'targets', labelFa: 'تارگت و پورسانت', route: '/sales/performance', primaryActionLabelFa: 'گزارش عملکرد' },
    ],
  },
  accountant: {
    role: 'accountant',
    titleFa: 'میز کار حسابدار',
    homeRoute: '/accounting/queue',
    hiddenModules: ['medical_records'],
    navItems: [
      { id: 'queue', labelFa: 'صف تایید اسناد', route: '/accounting/queue', primaryActionLabelFa: 'ثبت سند' },
      { id: 'reconcile', labelFa: 'مغایرت و چک', route: '/checks/reconcile', primaryActionLabelFa: 'مغایرت‌گیری' },
      { id: 'payroll', labelFa: 'تایید حقوق', route: '/hr/payroll', primaryActionLabelFa: 'بررسی فیش‌ها' },
    ],
  },
  hr: {
    role: 'hr',
    titleFa: 'میز کار منابع انسانی',
    homeRoute: '/hr/attendance',
    hiddenModules: ['sales_crm', 'warehouse_count'],
    navItems: [
      { id: 'attendance', labelFa: 'حضور و شیفت', route: '/hr/attendance', primaryActionLabelFa: 'ثبت تردد' },
      { id: 'payroll', labelFa: 'حقوق و مساعده', route: '/hr/payroll', primaryActionLabelFa: 'اجرای دوره حقوق' },
    ],
  },
  admin: {
    role: 'admin',
    titleFa: 'فرماندهی مدیر کل',
    homeRoute: '/director/exceptions',
    digestMode: 'executive_exceptions',
    hiddenModules: [],
    navItems: [
      { id: 'exceptions', labelFa: 'انحراف‌ها و تاییدها', route: '/director/exceptions', primaryActionLabelFa: 'تسک جدید' },
      { id: 'team', labelFa: 'عملکرد و شیفت تیم', route: '/director/team', primaryActionLabelFa: 'تخصیص وظیفه' },
      { id: 'pods', labelFa: 'اتاق‌های همکاری', route: '/pods', primaryActionLabelFa: 'مشاهده گروه‌ها' },
    ],
  },
  medical_plugin: {
    role: 'medical_plugin',
    titleFa: 'افزونه کلینیک و مصرفی',
    homeRoute: '/plugins/medical',
    hiddenModules: ['payroll', 'journal_close', 'user_admin'],
    navItems: [
      { id: 'consumables', labelFa: 'مصرفی و انقضا', route: '/plugins/medical', primaryActionLabelFa: 'ثبت مصرف' },
    ],
  },
  restricted: {
    role: 'restricted',
    titleFa: 'دسترسی محدود',
    homeRoute: '/work/my-desk',
    hiddenModules: ['payroll', 'sales_crm', 'warehouse_count', 'journal_close', 'user_admin', 'medical_records'],
    navItems: [
      { id: 'desk', labelFa: 'میز کار محدود', route: '/work/my-desk', primaryActionLabelFa: 'مشاهده وضعیت' },
    ],
  },
};

export const ROLE_WORKSPACE_CONFIGS = ROLE_WORKSPACES;

export const DEFAULT_SHIFT_WINDOW: ShiftWindow = {
  daysOfWeek: [0, 1, 2, 3, 4, 5], // Sat .. Thu
  startTime: '08:00',
  endTime: '20:00',
  timezone: 'Asia/Tehran',
};

export function hasPayrollAccess(roleId: RoleId, policy?: UserPolicy | null): boolean {
  if (policy && !policy.active) return false;
  if (roleId === 'admin' || roleId === 'hr') return true;
  if (roleId === 'accountant') return policy?.canAccessPayroll === true;
  return false;
}

export function createDefaultUserPolicy(
  user: { id: string; name: string; role: UserRole },
  allWarehouseIds: string[] = ['wh_default']
): UserPolicy {
  const roleId = userRoleToRoleId(user.role);
  const warehouseList = allWarehouseIds.length > 0 ? allWarehouseIds : ['wh_default'];
  const allGroups = ['hospital', 'clinic', 'pharmacy', 'doctor_office', 'distributor', 'wholesale', 'retail'];

  switch (roleId) {
    case 'admin':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'admin',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '23:59', timezone: 'Asia/Tehran' },
        approvalLimitRial: 100_000_000_000,
        allowedWarehouseIds: warehouseList,
        allowedCustomerGroupIds: allGroups,
        canOverrideAfterHours: true,
        canAccessPayroll: true,
      };
    case 'accountant':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'accountant',
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 50_000_000_000,
        allowedWarehouseIds: warehouseList,
        allowedCustomerGroupIds: allGroups,
        canOverrideAfterHours: false,
        requiresSecondApproverAboveRial: 5_000_000_000,
        canAccessPayroll: false,
      };
    case 'hr':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'hr',
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 10_000_000_000,
        allowedWarehouseIds: [],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        canAccessPayroll: true,
      };
    case 'sales':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'sales',
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 2_000_000_000,
        allowedWarehouseIds: warehouseList,
        allowedCustomerGroupIds: allGroups,
        commissionRatePct: 2.5,
        monthlyTargetRial: 5_000_000_000,
        canOverrideAfterHours: false,
        requiresSecondApproverAboveRial: 1_000_000_000,
        canAccessPayroll: false,
      };
    case 'buyer':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'buyer',
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 3_000_000_000,
        allowedWarehouseIds: warehouseList,
        allowedCustomerGroupIds: allGroups,
        canOverrideAfterHours: false,
        requiresSecondApproverAboveRial: 1_500_000_000,
        canAccessPayroll: false,
      };
    case 'restricted':
      return {
        userId: user.id,
        fullName: user.name,
        role: 'restricted',
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 0,
        allowedWarehouseIds: [],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        canAccessPayroll: false,
      };
    case 'warehouse':
    default:
      return {
        userId: user.id,
        fullName: user.name,
        role: roleId,
        active: true,
        shift: { ...DEFAULT_SHIFT_WINDOW },
        approvalLimitRial: 1_000_000_000,
        allowedWarehouseIds: warehouseList,
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        canAccessPayroll: false,
      };
  }
}

const WEEKDAY_TO_SAT_INDEX: Record<string, number> = {
  Sat: 0,
  Sun: 1,
  Mon: 2,
  Tue: 3,
  Wed: 4,
  Thu: 5,
  Fri: 6,
};

function parseMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Math.max(0, Math.min(23, Number.parseInt(hStr || '0', 10) || 0));
  const m = Math.max(0, Math.min(59, Number.parseInt(mStr || '0', 10) || 0));
  return h * 60 + m;
}

export function isWithinShiftWindow(shift: ShiftWindow, nowDate: Date = new Date()): boolean {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: shift.timezone || 'Asia/Tehran',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(nowDate);
    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sat';
    const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '12';
    const minStr = parts.find((p) => p.type === 'minute')?.value ?? '00';

    const dayIdx = WEEKDAY_TO_SAT_INDEX[weekdayStr] ?? 0;
    if (!shift.daysOfWeek.includes(dayIdx)) {
      return false;
    }
    const currentMin = (Number.parseInt(hourStr, 10) % 24) * 60 + (Number.parseInt(minStr, 10) || 0);
    const startMin = parseMinutes(shift.startTime);
    const endMin = parseMinutes(shift.endTime);
    if (endMin >= startMin) {
      return currentMin >= startMin && currentMin <= endMin;
    }
    return currentMin >= startMin || currentMin <= endMin;
  } catch {
    return true;
  }
}

export function evaluateActionPolicy(params: {
  policy: UserPolicy;
  amountRial?: number;
  warehouseId?: string;
  isWithinShift: boolean;
  action: 'create_draft' | 'handoff_to_pod' | 'approve_posting';
}): { allowed: boolean; reasonFa?: string; requiresEscalation?: boolean } {
  const { policy, amountRial = 0, warehouseId, isWithinShift, action } = params;

  if (!policy.active) {
    return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  }
  if (!isWithinShift && !policy.canOverrideAfterHours) {
    return { allowed: false, reasonFa: 'خارج از ساعت شیفت مجاز است؛ نیاز به تایید مدیر دارید.' };
  }
  const requiresWarehouseScope =
    policy.role !== 'admin' && policy.role !== 'accountant' && policy.role !== 'hr';
  if (requiresWarehouseScope) {
    if (policy.allowedWarehouseIds.length === 0) {
      return { allowed: false, reasonFa: 'هیچ انباری به این کاربر تخصیص داده نشده است.' };
    }
    if (!warehouseId || !policy.allowedWarehouseIds.includes(warehouseId)) {
      return { allowed: false, reasonFa: 'این انبار نامشخص است یا در محدوده دسترسی فردی شما نیست.' };
    }
  } else if (warehouseId && policy.allowedWarehouseIds.length > 0 && !policy.allowedWarehouseIds.includes(warehouseId)) {
    return { allowed: false, reasonFa: 'این انبار در محدوده دسترسی فردی شما نیست.' };
  }
  if (action === 'approve_posting' && amountRial > policy.approvalLimitRial) {
    return {
      allowed: false,
      requiresEscalation: true,
      reasonFa: 'مبلغ از سقف تایید فردی بیشتر است و به صف مدیر/حسابدار ارجاع می‌شود.',
    };
  }
  return { allowed: true };
}

export interface PolicyEvaluationInput {
  policy: UserPolicy;
  amountRial?: number;
  warehouseId?: string;
  customerGroupId?: string;
  action?: 'create_draft' | 'handoff_to_pod' | 'approve_posting';
  nowDate?: Date;
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  requiresSecondApprover: boolean;
  requiresEscalation?: boolean;
  reasonFa?: string;
}

export function evaluateUserPolicyAction(input: PolicyEvaluationInput): PolicyEvaluationResult {
  const { policy, amountRial, warehouseId, customerGroupId, action = 'approve_posting', nowDate } = input;
  const withinShift = isWithinShiftWindow(policy.shift, nowDate);
  const core = evaluateActionPolicy({
    policy,
    amountRial,
    warehouseId,
    isWithinShift: withinShift,
    action,
  });

  if (!core.allowed) {
    return {
      allowed: false,
      requiresSecondApprover: Boolean(core.requiresEscalation),
      requiresEscalation: core.requiresEscalation,
      reasonFa: core.reasonFa,
    };
  }

  if (
    customerGroupId &&
    policy.role !== 'admin' &&
    policy.role !== 'accountant' &&
    (policy.allowedCustomerGroupIds.length === 0 ||
      !policy.allowedCustomerGroupIds.includes(customerGroupId))
  ) {
    return {
      allowed: false,
      requiresSecondApprover: false,
      reasonFa: 'دسترسی به این گروه مشتری در سیاست کاربری شما مجاز نیست.',
    };
  }

  const requiresSecondApprover =
    typeof amountRial === 'number' &&
    typeof policy.requiresSecondApproverAboveRial === 'number' &&
    policy.requiresSecondApproverAboveRial > 0 &&
    amountRial > policy.requiresSecondApproverAboveRial;

  return {
    allowed: true,
    requiresSecondApprover,
  };
}

export function buildPodHandoffFromOcr(params: {
  pod: WorkPod;
  draft: OcrDocumentDraft;
  buyerUserId: string;
  targetWarehouseUserId: string;
  nowJalali: string;
}): { ok: boolean; errorFa?: string; item?: PodHandoffItem } {
  const { pod, draft, buyerUserId, targetWarehouseUserId, nowJalali } = params;

  const lowConfidenceFields: string[] = [];
  if (draft.vendorOrPartyName.confidence < 0.85 && !draft.vendorOrPartyName.verified) {
    lowConfidenceFields.push('vendorOrPartyName');
  }
  if (draft.issueDateJalali.confidence < 0.85 && !draft.issueDateJalali.verified) {
    lowConfidenceFields.push('issueDateJalali');
  }
  if (draft.totalAmountRial.confidence < 0.85 && !draft.totalAmountRial.verified) {
    lowConfidenceFields.push('totalAmountRial');
  }

  if (lowConfidenceFields.length > 0) {
    return {
      ok: false,
      errorFa: 'برخی فیلدهای OCR اطمینان پایین دارند؛ ابتدا در حالت بازبینی تایید کنید.',
    };
  }

  const item: PodHandoffItem = {
    id: `handoff_${Date.now()}`,
    podId: pod.id,
    kind: 'purchase_invoice',
    titleFa: `فاکتور خرید ${draft.vendorOrPartyName.value} (${draft.totalAmountRial.value.toLocaleString('fa-IR')} ریال)`,
    stage: 'handed_off',
    createdByUserId: buyerUserId,
    assignedToUserId: targetWarehouseUserId,
    amountRial: draft.totalAmountRial.value,
    trace: draft.trace,
    lowConfidenceFields: [],
    createdAtJalali: nowJalali,
    updatedAtJalali: nowJalali,
  };

  return { ok: true, item };
}

export function buildOcrDocumentDraft(
  item: OcrReviewItem,
  verifiedKeys: string[] = item.verifiedFields ?? []
): OcrDocumentDraft {
  const verifiedSet = new Set(verifiedKeys);
  const partyMeta = item.fields.find((f) => f.key === 'partyName');
  const dateMeta = item.fields.find((f) => f.key === 'issueDateIso');
  const totalMeta = item.fields.find((f) => f.key === 'grandTotalRial' || f.key === 'totalAmountRial');
  const refMeta = item.fields.find((f) => f.key === 'sayadId' || f.key === 'referenceCode');

  const lineMinConfidence =
    item.lines.length > 0 ? Math.min(...item.lines.map((l) => l.confidence)) : 1;

  const partyConf = partyMeta?.confidence ?? 0.9;
  const dateConf = dateMeta?.confidence ?? 0.9;
  const totalConf = Math.min(totalMeta?.confidence ?? 0.9, lineMinConfidence);

  const toBbox = (box?: { x: number; y: number; w: number; h: number }): [number, number, number, number] | undefined =>
    box ? [box.x, box.y, box.w, box.h] : undefined;

  const vendorOrPartyName: OcrFieldExtraction<string> = {
    value: item.partyName,
    confidence: partyConf,
    bbox: toBbox(partyMeta?.box),
    verified: partyConf >= 0.85 || verifiedSet.has('partyName'),
  };

  const issueDateJalali: OcrFieldExtraction<string> = {
    value: jalaliDateLabel(item.issueDateIso || todayIsoDate()),
    confidence: dateConf,
    bbox: toBbox(dateMeta?.box),
    verified: dateConf >= 0.85 || verifiedSet.has('issueDateIso'),
  };

  const computedSumRial =
    item.computedCheck?.grandTotalRial ??
    item.extractedTotalRial ??
    item.lines.reduce((s, l) => s + Math.round(l.qty * l.unitPriceRial), 0);

  const totalAmountRial: OcrFieldExtraction<number> = {
    value: computedSumRial,
    confidence: totalConf,
    bbox: toBbox(totalMeta?.box),
    verified: totalConf >= 0.85 || verifiedSet.has('totalAmountRial') || verifiedSet.has('lines'),
  };

  const referenceCode: OcrFieldExtraction<string> | undefined = refMeta
    ? {
        value: String(refMeta.value),
        confidence: refMeta.confidence,
        bbox: toBbox(refMeta.box),
        verified: refMeta.confidence >= 0.85 || verifiedSet.has(refMeta.key),
      }
    : undefined;

  const requiresManualLock =
    [vendorOrPartyName.confidence, issueDateJalali.confidence, totalAmountRial.confidence, referenceCode?.confidence ?? 1].some(
      (c) => c < 0.85
    ) &&
    (!vendorOrPartyName.verified ||
      !issueDateJalali.verified ||
      !totalAmountRial.verified ||
      (referenceCode ? !referenceCode.verified : false));

  const trace: DocumentSourceTrace = {
    sourceType: item.kind === 'command_draft' ? 'manual' : 'photo',
    sourceId: item.id,
    fileName: item.title,
    confidence: Math.min(vendorOrPartyName.confidence, issueDateJalali.confidence, totalAmountRial.confidence),
    extractedAtJalali: jalaliDateLabel(item.createdAt.slice(0, 10)),
  };

  return {
    draftId: item.id,
    docType: item.kind === 'check_photo' ? 'sayad_check' : 'purchase_invoice',
    trace,
    vendorOrPartyName,
    issueDateJalali,
    totalAmountRial,
    referenceCode,
    requiresManualLock,
  };
}

export interface ComputePayrollRunInput {
  id: string;
  periodJalali: string;
  employees: EmployeeRecord[];
  adjustmentsByEmployee?: Record<
    string,
    {
      overtimePayRial?: number;
      commissionRial?: number;
      advanceDeductionRial?: number;
      loanDeductionRial?: number;
      applyInsuranceEstimate?: boolean;
      costCenterId?: string;
    }
  >;
}

export function computePayrollRun(input: ComputePayrollRunInput): PayrollRun {
  const activeEmployees = input.employees.filter((e) => e.status === 'active');
  const lines: PayrollLine[] = activeEmployees.map((emp) => {
    const adj = input.adjustmentsByEmployee?.[emp.id] ?? {};
    const baseSalaryRial = assertNonNegativeRial(emp.baseSalaryRial, 'حقوق پایه');
    const overtimePayRial = assertNonNegativeRial(adj.overtimePayRial ?? 0, 'اضافه‌کار');
    const commissionRial = assertNonNegativeRial(adj.commissionRial ?? 0, 'پورسانت');
    const advanceDeductionRial = assertNonNegativeRial(
      adj.advanceDeductionRial ?? emp.advancesRial ?? 0,
      'کسر مساعده'
    );
    const loanDeductionRial = assertNonNegativeRial(adj.loanDeductionRial ?? 0, 'کسر وام');
    const applyIns = adj.applyInsuranceEstimate !== false;
    // Standard 7% employee social security estimate (explicitly flagged in policyDisclaimerFa)
    const taxAndInsuranceEstimateRial = applyIns ? applyBasisPoints(baseSalaryRial, 700) : 0;

    const gross = baseSalaryRial + overtimePayRial + commissionRial;
    const totalDeductions = advanceDeductionRial + loanDeductionRial + taxAndInsuranceEstimateRial;
    const netPayableRial = Math.max(0, gross - totalDeductions);

    return {
      employeeId: emp.id,
      employeeName: emp.fullName,
      baseSalaryRial,
      overtimePayRial,
      commissionRial,
      advanceDeductionRial,
      loanDeductionRial,
      taxAndInsuranceEstimateRial,
      netPayableRial,
      costCenterId: adj.costCenterId || 'cc_main',
    };
  });

  return {
    id: input.id,
    periodJalali: input.periodJalali,
    status: 'draft',
    policyDisclaimerFa: DEFAULT_POLICY_DISCLAIMER_FA,
    lines,
  };
}

export interface ParsedNaturalPolicyCommand {
  userId: string;
  fullName: string;
  patch: Partial<UserPolicy>;
  summaryFa: string;
}

function normalizeFaDigitsAndText(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/,/g, '')
    .trim();
}

/**
 * Deterministic Persian governance parser: converts commands like
 * «سقف تایید سارا را ۵ میلیون تومان کن» or «شیفت فروشنده را ۸ تا ۱۶ کن»
 * into an explicit UserPolicy patch preview ready for owner confirmation.
 */
export function parseNaturalPolicyCommand(
  rawText: string,
  policies: UserPolicy[],
  warehouses: Array<{ id: string; name: string }> = []
): ParsedNaturalPolicyCommand | null {
  const norm = normalizeFaDigitsAndText(rawText);
  if (norm.length < 6 || policies.length === 0) return null;

  const isPolicyIntent =
    /(سقف|شیفت|پورسانت|تارگت|هدف|غیرفعال|فعال|خارج از شیفت|محدود|انبار|دسترسی|تایید)/.test(norm);
  if (!isPolicyIntent) return null;

  const roleKeywords: Array<{ kw: RegExp; role: UserPolicy['role'] }> = [
    { kw: /(مدیر|مالک)/, role: 'admin' },
    { kw: /حسابدار/, role: 'accountant' },
    { kw: /(مسئول خرید|خریدار|تامین)/, role: 'buyer' },
    { kw: /انباردار/, role: 'warehouse' },
    { kw: /فروشنده/, role: 'sales' },
    { kw: /منابع انسانی/, role: 'hr' },
  ];

  let target = policies.find((p) => {
    const cleanName = normalizeFaDigitsAndText(p.fullName);
    const firstName = cleanName.split(/\s+/)[0] || '';
    return (cleanName && norm.includes(cleanName)) || (firstName.length >= 2 && norm.includes(firstName));
  });

  if (!target) {
    const matchedRole = roleKeywords.find((rk) => rk.kw.test(norm));
    if (matchedRole) {
      target = policies.find((p) => p.role === matchedRole.role);
    }
  }
  if (!target) return null;

  const patch: Partial<UserPolicy> = {};
  const summaries: string[] = [];

  // Approval limit in Toman / Rial
  if (/سقف/.test(norm)) {
    const numMatch = norm.match(/(\d+(?:\.\d+)?)\s*(میلیارد|میلیون|هزار)?\s*(تومان|ریال)?/);
    if (numMatch) {
      let val = Number.parseFloat(numMatch[1]);
      const unit = numMatch[2] || '';
      const currency = numMatch[3] || 'تومان';
      if (unit === 'میلیارد') val *= 1_000_000_000;
      else if (unit === 'میلیون') val *= 1_000_000;
      else if (unit === 'هزار') val *= 1_000;
      const rial = Math.max(0, Math.round(currency === 'ریال' ? val : val * 10));
      patch.approvalLimitRial = rial;
      summaries.push(`سقف تأیید: ${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`);
    }
  }

  // Shift window e.g. "شیفت فروشنده را 8 تا 16 کن"
  if (/شیفت/.test(norm)) {
    const rangeMatch = norm.match(/(\d{1,2})(?::(\d{2}))?\s*(?:تا|-|الی)\s*(\d{1,2})(?::(\d{2}))?/);
    if (rangeMatch) {
      const sH = String(Math.min(23, Number.parseInt(rangeMatch[1], 10))).padStart(2, '0');
      const sM = String(Math.min(59, Number.parseInt(rangeMatch[2] || '0', 10))).padStart(2, '0');
      const eH = String(Math.min(23, Number.parseInt(rangeMatch[3], 10))).padStart(2, '0');
      const eM = String(Math.min(59, Number.parseInt(rangeMatch[4] || '0', 10))).padStart(2, '0');
      patch.shift = {
        ...target.shift,
        startTime: `${sH}:${sM}`,
        endTime: `${eH}:${eM}`,
        timezone: 'Asia/Tehran',
      };
      summaries.push(`شیفت: ${sH}:${sM} تا ${eH}:${eM} تهران`);
    }
  }

  // Commission percentage
  if (/پورسانت/.test(norm)) {
    const commMatch = norm.match(/پورسانت[^\d]*(\d+(?:\.\d+)?)/) || norm.match(/(\d+(?:\.\d+)?)\s*(?:درصد|%)/);
    if (commMatch) {
      const pct = Math.max(0, Math.min(100, Number.parseFloat(commMatch[1])));
      patch.commissionRatePct = pct;
      summaries.push(`پورسانت: ${pct}٪`);
    }
  }

  // Monthly sales target
  if (/(تارگت|هدف)/.test(norm)) {
    const tMatch = norm.match(/(\d+(?:\.\d+)?)\s*(میلیارد|میلیون|هزار)?\s*(تومان|ریال)?/);
    if (tMatch) {
      let val = Number.parseFloat(tMatch[1]);
      if (tMatch[2] === 'میلیارد') val *= 1_000_000_000;
      else if (tMatch[2] === 'میلیون') val *= 1_000_000;
      else if (tMatch[2] === 'هزار') val *= 1_000;
      const rial = Math.max(0, Math.round(tMatch[3] === 'ریال' ? val : val * 10));
      patch.monthlyTargetRial = rial;
      summaries.push(`هدف ماهانه: ${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`);
    }
  }

  // After hours override toggle
  if (/خارج از شیفت/.test(norm)) {
    if (/(ببند|غیرفعال|نباشد|ممنوع|قطع)/.test(norm)) {
      patch.canOverrideAfterHours = false;
      summaries.push('ثبت خارج از شیفت: ممنوع');
    } else if (/(باز|فعال|مجاز|آزاد)/.test(norm)) {
      patch.canOverrideAfterHours = true;
      summaries.push('ثبت خارج از شیفت: مجاز');
    }
  } else if (/غیرفعال/.test(norm)) {
    patch.active = false;
    summaries.push('حساب کاربری: غیرفعال');
  } else if (/فعال/.test(norm) && !/خارج از شیفت/.test(norm)) {
    patch.active = true;
    summaries.push('حساب کاربری: فعال');
  }

  // Warehouse scoping
  if (/انبار/.test(norm) && warehouses.length > 0) {
    const matchedWh = warehouses.find((w) => norm.includes(normalizeFaDigitsAndText(w.name)));
    if (matchedWh) {
      patch.allowedWarehouseIds = [matchedWh.id];
      summaries.push(`محدود به انبار: ${matchedWh.name}`);
    }
  }

  if (Object.keys(patch).length === 0) return null;

  return {
    userId: target.userId,
    fullName: target.fullName,
    patch,
    summaryFa: `به‌روزرسانی سیاست «${target.fullName}» — ${summaries.join(' · ')}`,
  };
}

export interface ApprovalFatigueResult {
  triggered: boolean;
  countInWindow: number;
  reasonFa?: string;
}

/**
 * Approval Fatigue guardrail: warns the user to pause and double-check when confirming
 * 3 or more high-risk documents within a short 3-minute window.
 */
export function checkApprovalFatigue(params: {
  recentTimestampsMs: number[];
  nowMs?: number;
  windowMs?: number;
  maxBeforeWarn?: number;
  isHighRisk?: boolean;
}): ApprovalFatigueResult {
  const {
    recentTimestampsMs,
    nowMs = Date.now(),
    windowMs = 180_000,
    maxBeforeWarn = 3,
    isHighRisk = true,
  } = params;

  const countInWindow = recentTimestampsMs.filter((ts) => nowMs - ts <= windowMs && ts <= nowMs).length;
  if (isHighRisk && countInWindow >= maxBeforeWarn) {
    return {
      triggered: true,
      countInWindow,
      reasonFa: `شما در ۳ دقیقه گذشته ${countInWindow.toLocaleString('fa-IR')} سند پرریسک را پشت‌سرهم تأیید کرده‌اید. برای جلوگیری از خطای تأیید سریع (Approval Fatigue)، لطفاً مبالغ و طرف‌حساب این سند را یک بار دیگر بررسی کنید.`,
    };
  }
  return { triggered: false, countInWindow };
}

