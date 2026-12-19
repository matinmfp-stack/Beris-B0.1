import type { LifecycleStage, PodHandoffItem, RoleId } from '../engine/osContracts.ts';
import type { UserRole } from '../engine/types.ts';

export type WorkTaskStatus =
  | 'open'
  | 'accepted'
  | 'in_progress'
  | 'blocked'
  | 'waiting'
  | 'completed'
  | 'cancelled';

export type WorkPriority = 'critical' | 'high' | 'medium' | 'low';

export type HandoffActionState =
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

export type AiMissionStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type InboxItemKind =
  | 'task'
  | 'approval'
  | 'handoff'
  | 'ai_mission'
  | 'notification'
  | 'activity';

export type InboxViewFilter =
  | 'all'
  | 'needs_action'
  | 'priority'
  | 'due_today'
  | 'overdue'
  | 'waiting'
  | 'completed';

export type ApprovalDomainKind =
  | 'draft_invoice'
  | 'ocr_review'
  | 'pod_handoff'
  | 'payroll_run';

export interface HistoryEvent {
  atIso: string;
  actorId: string;
  actorName: string;
  action: string;
  fromState?: string;
  toState?: string;
  reason?: string;
}

export interface WorkTask {
  id: string;
  businessId: string;
  title: string;
  description: string;
  creatorId: string;
  creatorName: string;
  assigneeId?: string;
  assigneeName?: string;
  podId?: string;
  podName?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  relatedDocLabel?: string;
  scopeWarehouseId?: string;
  priority: WorkPriority;
  sensitive: boolean;
  dueDateIso?: string;
  slaDueIso?: string;
  status: WorkTaskStatus;
  estimatedHours?: number;
  completedAtIso?: string;
  dependencyIds: string[];
  attachmentRefs: string[];
  comments: Array<{ id: string; actorId: string; actorName: string; body: string; createdAtIso: string }>;
  history: HistoryEvent[];
  createdAtIso: string;
  updatedAtIso: string;
}

export interface WorkNotification {
  id: string;
  businessId: string;
  userId?: string;
  category: 'system' | 'approval' | 'task' | 'handoff' | 'risk' | 'ai';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  dedupeKey: string;
  isRead: boolean;
  createdAtIso: string;
  readAtIso?: string;
}

export interface AiMission {
  id: string;
  businessId: string;
  agentName: string;
  missionType: string;
  title: string;
  goal: string;
  initiatedByUserId: string;
  initiatedByName: string;
  authorizedScope: Record<string, unknown>;
  inputRefs: Array<{ type: string; id: string; label: string }>;
  plannedActions: string[];
  executedSteps: Array<{ label: string; status: 'done' | 'failed' | 'pending'; atIso?: string; note?: string }>;
  status: AiMissionStatus;
  requiresApproval: boolean;
  outputRefs: Array<{ type: string; id: string; label: string }>;
  errorDetails?: string;
  retryCount: number;
  aiUsage: { tokens?: number; provider: string };
  sourceAutomationId?: string;
  startedAtIso: string;
  completedAtIso?: string;
  updatedAtIso: string;
}

export interface EnhancedPodHandoff extends PodHandoffItem {
  podName: string;
  creatorName: string;
  assigneeName?: string;
  actionState: HandoffActionState;
  priority: WorkPriority;
  dueDateIso?: string;
  reasonText?: string;
  contextNote?: string;
  relatedTaskId?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  history: HistoryEvent[];
  acceptedAtIso?: string;
  completedAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface WorkApprovalItem {
  id: string; // e.g. draft_invoice:inv_1
  domainKind: ApprovalDomainKind;
  entityId: string;
  title: string;
  subtitle: string;
  requesterId: string;
  requesterName: string;
  whyAssignedFa: string;
  amountRial?: number;
  impactSummaryFa: string;
  policyCompatible: boolean;
  policyNoteFa: string;
  hasDiscrepancy: boolean;
  onApproveEffectFa: string;
  onRejectEffectFa: string;
  canApprove: boolean;
  blockedReasonFa?: string;
  isSelfApprovalBlocked: boolean;
  requiresSecondApprover: boolean;
  documentStage: LifecycleStage | 'pending' | 'accountant_review' | 'draft' | 'approved' | 'posted';
  scopeWarehouseId?: string;
  createdAtIso: string;
  dueDateIso?: string;
  priority: WorkPriority;
}

export interface WorkActivityEvent {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  actorType: 'human' | 'ai' | 'system';
  eventType: string;
  entityType: string;
  entityId: string;
  description: string;
  scope: string;
  timestampIso: string;
  sourceRef: string;
}

export interface SlaInfo {
  dueDateIso?: string;
  status: 'on_track' | 'due_today' | 'overdue' | 'off_hours_paused' | 'completed' | 'none';
  labelFa: string;
  remainingHours?: number;
  overdueHours?: number;
  waitingHours?: number;
  isEstimate: boolean;
  timezone: 'Asia/Tehran';
}

export interface WorkCenterInboxItem {
  id: string;
  kind: InboxItemKind;
  sourceModule: string;
  sourceRecordId: string;
  title: string;
  shortDescription: string;
  currentOwnerName: string;
  senderName: string;
  priority: WorkPriority;
  priorityScore: number;
  priorityReasonFa: string;
  dueDateIso?: string;
  createdAtIso: string;
  statusLabelFa: string;
  statusKey: string;
  needsAction: boolean;
  allowedActions: string[];
  sensitivity: 'normal' | 'high' | 'restricted';
  orgScope: string;
  sla: SlaInfo;
  task?: WorkTask;
  approval?: WorkApprovalItem;
  handoff?: EnhancedPodHandoff;
  mission?: AiMission;
  notification?: WorkNotification;
  activity?: WorkActivityEvent;
}

export interface WorkloadEntry {
  userId: string;
  userName: string;
  role: RoleId | string;
  activeTasks: number;
  openHandoffs: number;
  pendingApprovals: number;
  overdueCount: number;
}

export interface WorkCenterCounts {
  all: number;
  needsAction: number;
  priority: number;
  dueToday: number;
  overdue: number;
  waiting: number;
  completed: number;
  tasks: number;
  approvals: number;
  handoffs: number;
  missions: number;
  activity: number;
  notificationsUnread: number;
}

export interface WorkCenterInboxResponse {
  items: WorkCenterInboxItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: WorkCenterCounts;
  sourceErrors: Array<{ source: string; message: string }>;
  workPods: Array<{ id: string; nameFa: string; memberUserIds: string[]; openHandoffsCount: number }>;
  users: Array<{ id: string; name: string; role: UserRole }>;
  warehouses: Array<{ id: string; name: string }>;
  workload: WorkloadEntry[];
  generatedAtIso: string;
  roleId: RoleId;
  withinShift: boolean;
  shiftLabel: string;
}
