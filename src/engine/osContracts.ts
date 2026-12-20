export type RoleId =
  | 'admin'
  | 'accountant'
  | 'buyer'
  | 'warehouse'
  | 'sales'
  | 'hr'
  | 'medical_plugin'
  | 'restricted';

export type LifecycleStage =
  | 'draft'
  | 'ocr_pending'
  | 'needs_review'
  | 'handed_off'
  | 'approved'
  | 'posted'
  | 'disputed'
  | 'reversed';

export type HandoffCanonicalState =
  | 'draft'
  | 'sent'
  | 'received'
  | 'accepted'
  | 'in_progress'
  | 'completed'
  | 'rejected'
  | 'reassigned'
  | 'returned'
  | 'cancelled';

export type HandoffOperation =
  | 'accept'
  | 'reject'
  | 'reassign'
  | 'return'
  | 'start'
  | 'complete'
  | 'cancel';

/**
 * Single source of truth: LifecycleStage is deterministically derived from canonical action_state.
 */
export const HANDOFF_STATE_TO_STAGE: Record<HandoffCanonicalState, LifecycleStage> = {
  draft: 'draft',
  sent: 'handed_off',
  received: 'handed_off',
  accepted: 'approved',
  in_progress: 'handed_off',
  completed: 'posted',
  rejected: 'disputed',
  reassigned: 'handed_off',
  returned: 'needs_review',
  cancelled: 'reversed',
};

/**
 * Strict allowed transitions for official handoff commands.
 * Prevents skipping acceptance/processing (e.g. sent -> completed, rejected -> completed).
 */
export const HANDOFF_OPERATION_TRANSITIONS: Record<
  HandoffOperation,
  { allowedFrom: readonly HandoffCanonicalState[]; nextState: HandoffCanonicalState; requiresReason: boolean }
> = {
  accept: {
    allowedFrom: ['draft', 'sent', 'received', 'reassigned', 'returned'],
    nextState: 'accepted',
    requiresReason: false,
  },
  start: {
    allowedFrom: ['accepted', 'reassigned'],
    nextState: 'in_progress',
    requiresReason: false,
  },
  complete: {
    allowedFrom: ['accepted', 'in_progress'],
    nextState: 'completed',
    requiresReason: false,
  },
  reject: {
    allowedFrom: ['draft', 'sent', 'received', 'accepted', 'in_progress', 'reassigned', 'returned'],
    nextState: 'rejected',
    requiresReason: true,
  },
  return: {
    allowedFrom: ['sent', 'received', 'accepted', 'in_progress', 'reassigned', 'rejected'],
    nextState: 'returned',
    requiresReason: true,
  },
  reassign: {
    allowedFrom: ['draft', 'sent', 'received', 'accepted', 'in_progress', 'reassigned', 'returned', 'rejected'],
    nextState: 'reassigned',
    requiresReason: true,
  },
  cancel: {
    allowedFrom: ['draft', 'sent', 'received', 'returned', 'rejected'],
    nextState: 'cancelled',
    requiresReason: true,
  },
};

export function deriveStageFromHandoffState(state: HandoffCanonicalState): LifecycleStage {
  return HANDOFF_STATE_TO_STAGE[state];
}

export function deriveDefaultHandoffStateFromStage(stage: LifecycleStage): HandoffCanonicalState {
  switch (stage) {
    case 'draft':
    case 'ocr_pending':
      return 'draft';
    case 'needs_review':
      return 'returned';
    case 'handed_off':
      return 'sent';
    case 'approved':
      return 'accepted';
    case 'posted':
      return 'completed';
    case 'disputed':
      return 'rejected';
    case 'reversed':
      return 'cancelled';
  }
}

export interface SourceTrace {
  sourceType: 'photo' | 'voice' | 'excel' | 'manual' | 'api' | 'pod_handoff';
  sourceId: string;
  fileName?: string;
  pageOrRow?: string;
  confidence?: number; // 0..1
  extractedAtJalali: string;
  editedByUserId?: string;
}

export interface ShiftWindow {
  daysOfWeek: number[]; // 0=Sat .. 6=Fri
  startTime: string; // "08:30"
  endTime: string; // "17:00"
  timezone: 'Asia/Tehran';
}

export interface UserPolicy {
  userId: string;
  fullName: string;
  role: RoleId;
  active: boolean;
  shift: ShiftWindow;
  approvalLimitRial: number;
  allowedWarehouseIds: string[];
  allowedCustomerGroupIds: string[];
  commissionRatePct?: number; // مخصوص فروشنده با شرایط فردی
  monthlyTargetRial?: number;
  canOverrideAfterHours: boolean;
  requiresSecondApproverAboveRial?: number;
  /** مجوز صریح دسترسی به اطلاعات حقوق و دستمزد (برای حسابدار پیش‌فرض false است) */
  canAccessPayroll?: boolean;
}

export interface WorkspaceNavItem {
  id: string;
  labelFa: string;
  route: string;
  primaryActionLabelFa: string;
  shortcut?: string;
}

export interface RoleWorkspaceConfig {
  role: RoleId;
  titleFa: string;
  homeRoute: string;
  navItems: WorkspaceNavItem[];
  hiddenModules: string[];
  /** مدیر فقط خلاصه و انحراف می‌بیند تا غرق نشود */
  digestMode?: 'executive_exceptions' | 'standard';
}

export interface PodHandoffItem {
  id: string;
  podId: string;
  kind: 'purchase_invoice' | 'warehouse_receipt' | 'check_notice' | 'price_alert' | 'task';
  titleFa: string;
  stage: LifecycleStage;
  createdByUserId: string;
  assignedToUserId?: string;
  amountRial?: number;
  trace: SourceTrace;
  lowConfidenceFields: string[];
  createdAtJalali: string;
  updatedAtJalali: string;
}

export interface WorkPod {
  id: string;
  nameFa: string; // مثل: "تامین ↔ انبار"
  memberUserIds: string[];
  allowedKinds: PodHandoffItem['kind'][];
  autoDraftForTargetRole: boolean; // پیش‌نویس، نه ثبت نهایی
  pinnedNotes: string[];
  items: PodHandoffItem[];
}

export interface OcrFieldExtraction<T extends string | number> {
  value: T;
  confidence: number;
  bbox?: [number, number, number, number];
  verified: boolean;
}

export interface OcrDocumentDraft {
  draftId: string;
  docType: 'purchase_invoice' | 'sayad_check' | 'bank_receipt';
  trace: SourceTrace;
  vendorOrPartyName: OcrFieldExtraction<string>;
  issueDateJalali: OcrFieldExtraction<string>;
  totalAmountRial: OcrFieldExtraction<number>;
  referenceCode?: OcrFieldExtraction<string>;
  requiresManualLock: boolean; // true اگر هر فیلد < 0.85 باشد
}

export interface PayrollLine {
  employeeId: string;
  employeeName: string;
  baseSalaryRial: number;
  overtimePayRial: number;
  commissionRial: number;
  advanceDeductionRial: number;
  loanDeductionRial: number;
  taxAndInsuranceEstimateRial: number; // نیازمند تایید مشاور/منبع رسمی
  netPayableRial: number;
  costCenterId: string;
}

export interface PayrollRun {
  id: string;
  periodJalali: string; // مثل "1405-09"
  status: 'draft' | 'accountant_review' | 'approved' | 'batch_paid' | 'posted';
  policyDisclaimerFa: string;
  lines: PayrollLine[];
  journalEntryId?: string;
}
