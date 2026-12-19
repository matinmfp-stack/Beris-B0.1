export type PrototypeRoleId =
  | 'owner'
  | 'accountant'
  | 'warehouse'
  | 'sales'
  | 'procurement';

export type PrototypeHubId =
  | 'home'
  | 'workspace'
  | 'work_center'
  | 'business_space'
  | 'intelligence'
  | 'ai_workforce'
  | 'system_admin';

export type WorkCenterTab = 'tasks' | 'approvals' | 'missions' | 'handoffs';

export type TaskStatus = 'urgent' | 'today' | 'pending' | 'overdue' | 'done';

export type PriorityLevel = 'high' | 'medium' | 'low';

export type ApprovalCategory =
  | 'purchase'
  | 'payment'
  | 'discount'
  | 'journal'
  | 'hr'
  | 'ai_action';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type AiMissionStatus =
  | 'running'
  | 'completed'
  | 'paused'
  | 'needs_approval'
  | 'error';

export type HandoffStatus = 'awaiting_acceptance' | 'accepted' | 'returned' | 'completed';

export type InvoiceStatus = 'paid' | 'partial' | 'unpaid' | 'overdue';

export type QuickCreateKind =
  | 'sale'
  | 'purchase'
  | 'expense'
  | 'receipt'
  | 'document'
  | 'task'
  | 'customer'
  | 'product';

export interface PrototypeBranch {
  id: string;
  name: string;
  city: string;
  code: string;
}

export interface RoleDefinition {
  id: PrototypeRoleId;
  titleFa: string;
  personName: string;
  email: string;
  avatarInitials: string;
  summaryFa: string;
  responsibilities: string[];
  primaryQuickCreates: QuickCreateKind[];
  shortcuts: Array<{
    id: string;
    label: string;
    hub: PrototypeHubId;
    tab?: WorkCenterTab;
  }>;
  visibleWorkspaceBlocks: Array<
    | 'my_work'
    | 'responsibilities'
    | 'handoffs'
    | 'approvals'
    | 'ai_missions'
    | 'performance'
    | 'schedule'
    | 'shortcuts'
  >;
}

export interface PrototypeCustomer {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  city: string;
  segment: 'wholesale' | 'retail' | 'corporate';
  branchId: string;
  creditLimitToman: number;
  balanceToman: number;
  lastOrderDate: string;
  notes: string;
}

export interface PrototypeProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  branchId: string;
  unit: string;
  onHand: number;
  reserved: number;
  inTransit: number;
  reorderPoint: number;
  avgDailySales: number;
  unitCostToman: number;
  salePriceToman: number;
  supplierName: string;
}

export interface PrototypeOrderLine {
  productId: string;
  productName: string;
  qty: number;
  unitPriceToman: number;
}

export interface PrototypeOrder {
  id: string;
  customerId: string;
  branchId: string;
  date: string;
  status: 'draft' | 'confirmed' | 'shipped' | 'invoiced';
  totalToman: number;
  lines: PrototypeOrderLine[];
}

export interface PrototypeInvoice {
  id: string;
  orderId: string | null;
  customerId: string;
  branchId: string;
  issueDate: string;
  dueDate: string;
  totalToman: number;
  paidToman: number;
  status: InvoiceStatus;
  notes: string;
}

export interface PrototypeExpense {
  id: string;
  title: string;
  category: string;
  amountToman: number;
  date: string;
  branchId: string;
  createdByRole: PrototypeRoleId;
  notes: string;
}

export interface PrototypeDocument {
  id: string;
  title: string;
  docType: 'invoice_scan' | 'receipt' | 'contract' | 'delivery_note' | 'journal';
  date: string;
  branchId: string;
  linkedEntityId?: string;
  summary: string;
}

export interface PrototypeApproval {
  id: string;
  category: ApprovalCategory;
  title: string;
  description: string;
  requestedBy: string;
  requestedRole: PrototypeRoleId;
  approverRoles: PrototypeRoleId[];
  amountToman?: number;
  priority: PriorityLevel;
  status: ApprovalStatus;
  createdAt: string;
  branchId: string;
  linkedEntityType?: 'invoice' | 'order' | 'product' | 'customer' | 'mission';
  linkedEntityId?: string;
  decisionNote?: string;
  decidedBy?: string;
  decidedAt?: string;
  impactSummary: string;
}

export interface PrototypeTask {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: PriorityLevel;
  dueLabel: string;
  ownerName: string;
  ownerRole: PrototypeRoleId;
  branchId: string;
  linkedEntityType?: 'customer' | 'invoice' | 'product' | 'order' | 'approval' | 'mission';
  linkedEntityId?: string;
  sourceLabel: string;
}

export interface AiMissionStep {
  id: string;
  title: string;
  status: 'done' | 'active' | 'waiting_approval' | 'pending' | 'error';
  detail: string;
  timestamp: string;
}

export interface PrototypeAiMission {
  id: string;
  title: string;
  objective: string;
  status: AiMissionStatus;
  assignedRole: PrototypeRoleId;
  startedAt: string;
  branchId: string;
  linkedEntityIds: string[];
  dataSources: string[];
  steps: AiMissionStep[];
  outputSummary: string;
}

export interface HandoffHistoryEntry {
  id: string;
  actor: string;
  action: string;
  note: string;
  timestamp: string;
}

export interface PrototypeHandoff {
  id: string;
  senderName: string;
  senderRole: PrototypeRoleId;
  receiverName: string;
  receiverRole: PrototypeRoleId;
  ownerName: string;
  subject: string;
  summary: string;
  priority: PriorityLevel;
  deadlineLabel: string;
  status: HandoffStatus;
  branchId: string;
  linkedDocIds: string[];
  linkedEntityType?: 'customer' | 'invoice' | 'product' | 'order' | 'task';
  linkedEntityId?: string;
  history: HandoffHistoryEntry[];
}

export interface PrototypeAlert {
  id: string;
  subject: string;
  reason: string;
  supportingData: string;
  impact: string;
  suggestedActionLabel: string;
  severity: 'high' | 'medium' | 'info';
  targetRoles: PrototypeRoleId[];
  linkedEntityType: 'invoice' | 'product' | 'approval' | 'mission' | 'handoff';
  linkedEntityId: string;
  actionType: 'open_entity' | 'prepare_po_draft';
}

export interface PrototypeActivity {
  id: string;
  actor: string;
  action: string;
  targetLabel: string;
  timestamp: string;
  branchId: string;
  linkedEntityType?: 'customer' | 'invoice' | 'product' | 'task' | 'approval' | 'mission' | 'handoff';
  linkedEntityId?: string;
}

export interface PrototypeScheduleItem {
  id: string;
  timeLabel: string;
  title: string;
  withLabel: string;
  roles: PrototypeRoleId[];
  branchId: string;
}

export interface PrototypeNotification {
  id: string;
  title: string;
  detail: string;
  timestamp: string;
  read: boolean;
  linkedEntityType?: 'invoice' | 'approval' | 'handoff' | 'mission' | 'product';
  linkedEntityId?: string;
}

export interface PurchaseOrderDraftLine {
  productId: string;
  sku: string;
  productName: string;
  availableQty: number;
  daysOfCover: number;
  reorderPoint: number;
  suggestedQty: number;
  unitCostToman: number;
  supplierName: string;
}

export interface PurchaseOrderDraft {
  id: string;
  title: string;
  reason: string;
  createdAt: string;
  lines: PurchaseOrderDraftLine[];
  notes: string;
  submittedApprovalId?: string;
}

export type KpiId = 'cash' | 'receivables' | 'low_stock' | 'pending_approvals';

export type ContextSelection =
  | { kind: 'customer'; id: string }
  | { kind: 'invoice'; id: string }
  | { kind: 'product'; id: string }
  | { kind: 'order'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'approval'; id: string }
  | { kind: 'mission'; id: string }
  | { kind: 'handoff'; id: string }
  | { kind: 'kpi'; id: KpiId }
  | { kind: 'po_draft'; draftId: string }
  | { kind: 'ai_query'; prompt: string; answer: string; sources: string[]; linkedIds?: Array<{ type: 'invoice' | 'product' | 'customer'; id: string; label: string }> };

export interface PrototypeToast {
  id: string;
  message: string;
  tone: 'success' | 'info' | 'warning';
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  sources?: string[];
  clarifyingQuestion?: string;
  actionButton?: {
    label: string;
    kind: 'prepare_po_draft' | 'open_unpaid_invoices' | 'open_approvals';
  };
}

export interface PrototypeState {
  activeHub: PrototypeHubId;
  activeWorkTab: WorkCenterTab;
  activeRole: PrototypeRoleId;
  activeBranchId: string; // 'all' or branch id
  isOnline: boolean;
  isDark: boolean;
  sidebarCollapsed: boolean;
  commandBarOpen: boolean;
  quickCreateOpen: boolean;
  quickCreateKind: QuickCreateKind;
  aiDrawerOpen: boolean;
  contextStack: ContextSelection[];
  contextExpanded: boolean;
  baseCashToman: number;
  customers: PrototypeCustomer[];
  products: PrototypeProduct[];
  orders: PrototypeOrder[];
  invoices: PrototypeInvoice[];
  expenses: PrototypeExpense[];
  documents: PrototypeDocument[];
  approvals: PrototypeApproval[];
  tasks: PrototypeTask[];
  missions: PrototypeAiMission[];
  handoffs: PrototypeHandoff[];
  alerts: PrototypeAlert[];
  activities: PrototypeActivity[];
  schedules: PrototypeScheduleItem[];
  notifications: PrototypeNotification[];
  poDrafts: PurchaseOrderDraft[];
  aiMessages: AiMessage[];
  toast: PrototypeToast | null;
}
