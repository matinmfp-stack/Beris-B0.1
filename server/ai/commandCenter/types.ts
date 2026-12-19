import type { PodHandoffItem, RoleId, UserPolicy } from '../../../src/engine/osContracts.ts';
import type { UserRole } from '../../../src/engine/types.ts';

export type CommandCenterState =
  | 'idle'
  | 'understanding'
  | 'need_clarification'
  | 'planning'
  | 'preview'
  | 'awaiting_approval'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'failed';

/**
 * Authority / Risk levels:
 * 0 = Read Only (instant, scoped)
 * 1 = Draft (previewable, safe draft creation only)
 * 2 = Low Risk Execution (internal non-financial metadata)
 * 3 = Approval Required (controlled domain mutation via explicit user confirmation)
 * 4 = Prohibited (direct SQL, ledger posting, payroll mutation, unapproved stock changes)
 */
export type AuthorityLevel = 0 | 1 | 2 | 3 | 4;

export type ToolOperationVerb = 'read' | 'draft' | 'execute' | 'approve' | 'reverse';

export type CommandIntentKind =
  | 'business_search'
  | 'create_task'
  | 'prepare_handoff'
  | 'prepare_purchase_request'
  | 'out_of_scope'
  | 'ambiguous'
  | 'blocked_injection'
  | 'blocked_prohibited';

export interface ActiveUiContext {
  activeWorkspace?: string;
  activeSubTab?: string;
  selectedEntityType?: string;
  selectedEntityId?: string;
}

export interface CommandActor {
  userId: string;
  businessId: string;
  name: string;
  role: UserRole;
  sessionJti?: string;
}

export interface ResolvedBusinessContext {
  businessId: string;
  businessName: string;
  actorUserId: string;
  actorName: string;
  userRole: UserRole;
  effectiveRole: RoleId;
  policyActive: boolean;
  canAccessPayroll: boolean;
  allowedWarehouseIds: string[];
  policyLimits: {
    approvalLimitRial: number;
    requiresSecondApproverAboveRial?: number;
    canOverrideAfterHours: boolean;
  };
  allowedPodIds: string[];
  activeShift: boolean;
  uiContext: ActiveUiContext;
  partiesSummary: Array<{ id: string; name: string; type: 'customer' | 'supplier' | 'both' }>;
  teamSummary: Array<{ id: string; name: string; role: UserRole }>;
  podsSummary: Array<{ id: string; nameFa: string }>;
  warehousesSummary: Array<{ id: string; name: string }>;
}

export interface ParsedCommandIntent {
  rawText: string;
  sanitizedText: string;
  intentKind: CommandIntentKind;
  searchSubKind?:
    | 'customers'
    | 'products'
    | 'inventory_low'
    | 'unpaid_invoices'
    | 'checks_due'
    | 'receivables'
    | 'pending_approvals'
    | 'business_summary';
  secondaryIntents: CommandIntentKind[];
  entities: {
    query?: string;
    partyId?: string;
    partyName?: string;
    productQuery?: string;
    assigneeId?: string;
    assigneeName?: string;
    podId?: string;
    podName?: string;
    warehouseId?: string;
    amountRial?: number;
    dueDateIso?: string;
    dueDateLabelFa?: string;
    dateRangeStartIso?: string;
    dateRangeEndIso?: string;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    title?: string;
    description?: string;
    handoffKind?: PodHandoffItem['kind'];
    sensitive?: boolean;
    qty?: number;
  };
  confidence: number;
  clarifyingQuestion?: string;
  injectionDetected: boolean;
  injectionReason?: string;
  parserSource: 'deterministic_persian' | 'gemini_with_deterministic_validation';
  modelId?: string;
}

export interface ActionPlanStep {
  stepId: string;
  operation: ToolOperationVerb;
  toolRef: string;
  titleFa: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  status: 'pending' | 'validated' | 'awaiting_approval' | 'running' | 'completed' | 'failed' | 'blocked' | 'skipped';
  permissionCheck: {
    allowed: boolean;
    reasonFa: string;
    requiredPermission: string;
  };
  riskLevel: AuthorityLevel;
  dependencies: string[];
  errorHandling: string;
}

export interface CommandDraftPreview {
  kind: 'task_draft' | 'handoff_draft' | 'purchase_request_draft';
  titleFa: string;
  confirmButtonLabelFa: string;
  cancelButtonLabelFa: string;
  warningFa?: string;
  editableFields: Array<{
    key: string;
    labelFa: string;
    type: 'text' | 'textarea' | 'select' | 'date' | 'number';
    value: string | number;
    required?: boolean;
    options?: Array<{ value: string; labelFa: string }>;
  }>;
  summary: Record<string, unknown>;
  draftPayload: Record<string, unknown>;
}

export interface ToolPermissionCheckResult {
  allowed: boolean;
  reasonFa: string;
}

export interface ToolSpec {
  id: string;
  nameFa: string;
  descriptionFa: string;
  operation: ToolOperationVerb;
  requiredPermission: string;
  riskLevel: AuthorityLevel;
  approvalPolicy: 'auto' | 'explicit_user_confirmation' | 'forbidden';
  idempotencyPolicy: 'not_required' | 'required_per_mission' | 'read_safe';
  timeoutMs: number;
  retryPolicy: { maxRetries: number; retryable: boolean };
  auditRequirements: string[];
  inputSchema: {
    required: string[];
    properties: Record<string, { type: 'string' | 'number' | 'boolean' | 'array' | 'object'; maxLength?: number }>;
  };
  outputSchemaSummary: string;
  scopeResolver: (ctx: ResolvedBusinessContext, input: Record<string, unknown>) => ToolPermissionCheckResult;
  validate: (input: Record<string, unknown>) => { ok: boolean; errorFa?: string; clean: Record<string, unknown> };
  execute: (
    ctx: ResolvedBusinessContext,
    actor: CommandActor,
    cleanInput: Record<string, unknown>,
    policy: UserPolicy | null
  ) => {
    summaryFa: string;
    output: Record<string, unknown>;
    outputRef?: { type: string; id: string; label: string };
    verify?: () => { verified: boolean; noteFa: string };
  };
}

export interface CommandCenterPlanResponse {
  missionId: string | null;
  state: CommandCenterState;
  intent: ParsedCommandIntent;
  contextSummary: {
    businessName: string;
    effectiveRole: RoleId;
    allowedWarehousesCount: number;
    activeUiWorkspace?: string;
  };
  plan: ActionPlanStep[];
  preview?: CommandDraftPreview;
  readResult?: {
    toolId: string;
    titleFa: string;
    summaryFa: string;
    data: Record<string, unknown>;
  };
  clarifyingQuestion?: string;
  replyFa: string;
  requiresApproval: boolean;
  providerMode: 'online' | 'local';
  modelId: string;
  latencyMs: number;
  fallbackUsed: boolean;
  warnings: string[];
}

export interface CommandCenterExecutionResponse {
  missionId: string;
  state: CommandCenterState;
  verified: boolean;
  verificationNoteFa: string;
  summaryFa: string;
  createdEntity?: {
    type: 'work_task' | 'pod_handoff' | 'purchase_order_draft';
    id: string;
    label: string;
  };
  plan: ActionPlanStep[];
  latencyMs: number;
}

export interface CommandObservabilitySummary {
  windowLabelFa: string;
  totalEvents: number;
  totalPlans: number;
  totalExecutions: number;
  totalCancellations: number;
  totalFailures: number;
  totalInjectionsBlocked: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  successRatePct: number | null;
  approvalRatePct: number | null;
  topTools: Array<{ toolId: string; count: number; avgLatencyMs: number }>;
  recentEvents: Array<{
    id: string;
    missionId: string | null;
    eventType: string;
    intentKind: string | null;
    providerMode: string;
    modelId: string | null;
    toolId: string | null;
    status: string;
    latencyMs: number;
    injectionBlocked: boolean;
    approvalDecision: string | null;
    errorCode: string | null;
    createdAtIso: string;
  }>;
}
