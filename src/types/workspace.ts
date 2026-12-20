import type { EffectivePermissionContext } from '../engine/authorization.ts';
import type {
  PayrollRun,
  RoleWorkspaceConfig,
  UserPolicy,
  WorkPod,
} from '../engine/osContracts.ts';
import type {
  AiMemoryItem,
  AuditLogEntry,
  AutomationRule,
  Business,
  CheckRecord,
  EmployeeRecord,
  ExpenseRecord,
  FixedAssetRecord,
  InstitutionalContract,
  InteractionMessage,
  InventoryMovement,
  InvoiceRecord,
  JournalEntry,
  LoanObligation,
  OcrReviewItem,
  Party,
  PartyActivity,
  PaymentPromise,
  Product,
  ProductBatch,
  ProductSupplierLink,
  StockValuationLayer,
  UserAccount,
  Warehouse,
} from '../engine/types.ts';
import type { WorkTask } from './workCenter.ts';

export type NavSection = 'home' | 'business' | 'finance' | 'analytics' | 'assistant' | 'settings';

export type BusinessSubTab = 'sales' | 'purchases' | 'inventory' | 'parties' | 'review';
export type FinanceSubTab = 'checks' | 'receivables' | 'accountant' | 'hr_assets';
export type AnalyticsSubTab = 'overview' | 'reports' | 'simulator' | 'automations';

export interface WorkspaceSnapshot {
  business: Business & { demoUnlocked?: boolean };
  businesses: Array<Business & { demoUnlocked?: boolean }>;
  users: UserAccount[];
  parties: Party[];
  partyActivities?: PartyActivity[];
  products: Product[];
  productSuppliers?: ProductSupplierLink[];
  warehouses: Warehouse[];
  batches: ProductBatch[];
  stockValuationLayers?: StockValuationLayer[];
  inventoryMovements: InventoryMovement[];
  contracts: InstitutionalContract[];
  invoices: InvoiceRecord[];
  checks: CheckRecord[];
  expenses: ExpenseRecord[];
  journalEntries: JournalEntry[];
  reviewQueue: OcrReviewItem[];
  auditLogs: AuditLogEntry[];
  messages: InteractionMessage[];
  aiMemories: AiMemoryItem[];
  automations: AutomationRule[];
  paymentPromises: PaymentPromise[];
  employees: EmployeeRecord[];
  fixedAssets: FixedAssetRecord[];
  loans: LoanObligation[];
  userPolicies?: UserPolicy[];
  activeUserPolicy?: UserPolicy | null;
  roleWorkspaceConfig?: RoleWorkspaceConfig;
  workPods?: WorkPod[];
  workTasks?: WorkTask[];
  payrollRuns?: PayrollRun[];
  /** Authoritative server-generated effective permissions & data scopes (V2.0). */
  authContext?: EffectivePermissionContext;
}
