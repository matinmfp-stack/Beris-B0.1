import type { PurchaseProductMatchCandidate } from './purchaseMatching.ts';
export type UserRole = 'owner' | 'accountant' | 'warehouse' | 'salesperson' | 'buyer' | 'hr' | 'restricted';
export type AppLanguage = 'fa' | 'en';
export type EnabledModule = 'medical_supplies' | 'hr_payroll' | 'fixed_assets';
export type UiExperienceMode = 'simple' | 'pro';

export interface UserAccount {
  id: string;
  businessId: string;
  name: string;
  phoneOrEmail: string;
  role: UserRole;
  createdAt: string;
}

export type InventoryValuationMethod = 'weighted_avg' | 'fifo';

export interface BusinessSettings {
  enableMoadianPrep: boolean;
  defaultTaxRateBps: number; // e.g., 1000 = 10% VAT, 0 = exempt
  lockedUntilIso: string | null;
  currencyDisplay: 'toman' | 'rial';
  language?: AppLanguage;
  enabledModules?: EnabledModule[];
  uiMode?: UiExperienceMode;
  inventoryValuationMethod?: InventoryValuationMethod;
}

export interface StockValuationLayer {
  id: string;
  businessId: string;
  productId: string;
  warehouseId?: string;
  batchId?: string;
  sourceType: 'opening' | 'purchase' | 'sale_return' | 'adjustment';
  sourceId?: string;
  unitCostRial: number;
  initialQty: number;
  remainingQty: number;
  acquiredDateIso: string;
  createdAt: string;
}

export interface CostAllocationRecord {
  lineIndex: number;
  productId: string;
  layerId?: string;
  qty: number;
  unitCostRial: number;
  totalCostRial: number;
}

export interface Business {
  id: string;
  name: string;
  tradeSegment: string;
  ownerName: string;
  settings: BusinessSettings;
  createdAt: string;
}

export type PartyType = 'customer' | 'supplier' | 'both';
export type PartyOrganizationType = 'retail' | 'hospital' | 'clinic' | 'pharmacy' | 'distributor';
export type PricingTier = 'standard' | 'wholesale' | 'institutional' | 'vip';
export type CustomerGroup =
  | 'hospital'
  | 'clinic'
  | 'pharmacy'
  | 'doctor_office'
  | 'distributor'
  | 'wholesale'
  | 'retail';

export interface Party {
  id: string;
  businessId: string;
  name: string;
  type: PartyType;
  phone: string;
  secondaryPhone?: string;
  contactPerson?: string;
  email?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  nationalOrEconomicId?: string;
  creditLimitRial: number;
  paymentTermsDays?: number;
  organizationType?: PartyOrganizationType;
  customerGroup?: CustomerGroup;
  pricingTier?: PricingTier;
  contractDiscountBps?: number;
  assignedSalespersonId?: string;
  assignedSalespersonName?: string;
  suppliedCategories?: string[];
  suppliedBrands?: string[];
  lastContactIso?: string;
  nextFollowUpIso?: string;
  followUpNote?: string;
  notes?: string;
  version?: number;
  updatedAt?: string;
  createdAt: string;
}

export type PartyActivityType = 'call' | 'visit' | 'complaint' | 'return_note' | 'buyer_note' | 'follow_up';

export interface PartyActivity {
  id: string;
  businessId: string;
  partyId: string;
  activityType: PartyActivityType;
  title: string;
  notes?: string;
  dateIso: string;
  nextFollowUpIso?: string;
  createdBy: string;
  createdAt: string;
}

export interface ProductVariant {
  id: string;
  label: string;
  sku?: string;
  size?: string;
  color?: string;
  priceRial?: number;
}

export interface ProductTechnicalSpec {
  key: string;
  value: string;
}

export interface Product {
  id: string;
  businessId: string;
  sku: string;
  barcode?: string;
  name: string;
  unit: string;
  purchaseUnit?: string;
  saleUnit?: string;
  unitsPerBox?: number;
  boxesPerCarton?: number;
  packagingType?: string;
  unitPriceRial: number;
  wholesalePriceRial?: number;
  institutionalPriceRial?: number;
  vipPriceRial?: number;
  costPriceRial: number;
  stockQty: number;
  minStockThreshold: number;
  safetyStock?: number;
  reorderPoint?: number;
  leadTimeDays?: number;
  brand?: string;
  model?: string;
  sizeSpec?: string;
  colorSpec?: string;
  category?: string;
  subCategory?: string;
  technicalSpecs?: ProductTechnicalSpec[];
  storageCondition?: string;
  storageLocation?: string;
  imageDataUrl?: string;
  variants?: ProductVariant[];
  similarProductIds?: string[];
  substituteProductIds?: string[];
  trackBatches?: boolean;
  version?: number;
  updatedAt?: string;
}

export interface ProductSupplierLink {
  id: string;
  businessId: string;
  productId: string;
  supplierId: string;
  supplierName: string;
  supplierSku?: string;
  lastQuotedPriceRial: number;
  minOrderQty: number;
  leadTimeDays: number;
  paymentTermsDays: number;
  isPrimary: boolean;
  lastQuotedDateIso: string;
  notes?: string;
  updatedAt: string;
}

export interface Warehouse {
  id: string;
  businessId: string;
  name: string;
  code: string;
  location: string;
  isDefault: boolean;
  createdAt: string;
}

export type BatchRecallStatus = 'active' | 'recalled' | 'quarantined';

export interface ProductBatch {
  id: string;
  businessId: string;
  productId: string;
  warehouseId: string;
  lotNumber: string;
  mfgDateIso: string;
  expiryDateIso: string;
  qtyOnHand: number;
  costPriceRial: number;
  supplierId?: string;
  recallStatus: BatchRecallStatus;
  recallNotes?: string;
  createdAt: string;
}

export type InventoryMovementType =
  | 'purchase_receipt'
  | 'sale_deduction'
  | 'transfer_in'
  | 'transfer_out'
  | 'reservation'
  | 'release'
  | 'return'
  | 'damage'
  | 'adjustment'
  | 'stocktake';

export interface InventoryMovement {
  id: string;
  businessId: string;
  productId: string;
  warehouseId: string;
  batchId?: string;
  movementType: InventoryMovementType;
  qtyDelta: number;
  unitCostRial: number;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface InstitutionalContract {
  id: string;
  businessId: string;
  partyId: string;
  partyName: string;
  title: string;
  discountBps: number;
  paymentTermsDays: number;
  startDateIso: string;
  endDateIso: string;
  status: 'active' | 'expired' | 'draft';
  notes?: string;
  createdAt: string;
}

export type InvoiceType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return';
export type DocKind = 'invoice' | 'quote' | 'proforma' | 'order';
export type InvoiceStatus = 'draft' | 'confirmed' | 'reversed';
export type PaymentType = 'cash' | 'bank' | 'credit' | 'check' | 'mixed';

export interface InvoiceLineInput {
  productId?: string;
  description: string;
  qty: number; // integer
  unit: string;
  unitPriceRial: number; // integer Rial
  discountRial?: number; // integer Rial
  variantLabel?: string;
  preferredBatchId?: string;
}

export interface ComputedInvoiceLine extends InvoiceLineInput {
  discountRial: number;
  grossRial: number;
  netRial: number;
}

export interface SourceTrace {
  label: string;
  formula: string;
  documentIds: string[];
  details: string[];
  actorName?: string;
  timestampIso?: string;
  lineRef?: string;
}

export interface InvoiceInput {
  type: InvoiceType;
  docKind?: DocKind;
  partyId: string;
  issueDateIso: string;
  dueDateIso: string;
  lines: InvoiceLineInput[];
  invoiceDiscountRial?: number;
  taxRateBps?: number; // 0 to 10000
  paidCashRial?: number;
  paidBankRial?: number;
  paidCheckRial?: number;
  warehouseId?: string;
  notes?: string;
}

export interface ComputedInvoice {
  lines: ComputedInvoiceLine[];
  grossTotalRial: number;
  lineDiscountTotalRial: number;
  invoiceDiscountRial: number;
  taxableBaseRial: number;
  taxRateBps: number;
  taxTotalRial: number;
  grandTotalRial: number;
  paidCashRial: number;
  paidBankRial: number;
  paidCheckRial: number;
  paidTotalRial: number;
  remainingCreditRial: number;
  paymentType: PaymentType;
  trace: SourceTrace;
}

export interface BatchAllocationRecord {
  lineIndex: number;
  productId: string;
  batchId: string;
  lotNumber: string;
  expiryDateIso: string;
  qty: number;
}

export interface InvoiceRecord extends ComputedInvoice {
  id: string;
  businessId: string;
  number: string;
  type: InvoiceType;
  docKind?: DocKind;
  convertedFromId?: string;
  salesOrderId?: string;
  warehouseId?: string;
  batchAllocations?: BatchAllocationRecord[];
  costAllocations?: CostAllocationRecord[];
  cogsTotalRial?: number;
  valuationMethod?: InventoryValuationMethod;
  /** OCR purchase bill: GRN owns stock quantity and valuation layers. */
  inventoryReceiptManaged?: boolean;
  status: InvoiceStatus;
  partyId: string;
  partyName: string;
  issueDateIso: string;
  dueDateIso: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  confirmedAt?: string;
  reversedByEntryId?: string;
  moadianStatus?: MoadianPrepResult;
  version?: number;
  updatedAt?: string;
}

export type CheckDirection = 'receivable' | 'payable';
export type CheckStatus = 'in_flow' | 'deposited' | 'cleared' | 'bounced' | 'endorsed';

export interface CheckRecord {
  id: string;
  businessId: string;
  direction: CheckDirection;
  partyId: string;
  partyName: string;
  sayadId: string; // 16 digits
  serialNumber: string;
  bankName: string;
  amountRial: number;
  issueDateIso: string;
  dueDateIso: string;
  status: CheckStatus;
  endorsedToPartyId?: string;
  endorsedToPartyName?: string;
  invoiceId?: string;
  notes?: string;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseRecord {
  id: string;
  businessId: string;
  title: string;
  category: string;
  amountRial: number;
  paymentSource: 'cash' | 'bank';
  dateIso: string;
  status: 'draft' | 'confirmed' | 'reversed';
  notes?: string;
  createdAt: string;
}

export type AccountCode =
  | '1010' // صندوق (نقد)
  | '1020' // بانک
  | '1100' // حساب‌های دریافتنی
  | '1120' // اسناد دریافتنی (چک‌ها)
  | '1200' // موجودی کالا
  | '1310' // مالیات ارزش افزوده خرید (قابل تهاتر)
  | '2100' // حساب‌های پرداختنی
  | '2120' // اسناد پرداختنی (چک‌های صادرشده)
  | '2200' // مالیات بر ارزش افزوده فروش
  | '4100' // درآمد فروش
  | '4110' // تخفیفات و برگشت از فروش
  | '5100' // بهای خرید کالا (دوره‌ای/قدیمی)
  | '5200' // بهای تمام‌شده کالای فروش‌رفته (COGS)
  | '6100'; // هزینه‌های عملیاتی

export interface JournalLine {
  accountCode: AccountCode;
  accountName: string;
  partyId?: string;
  debitRial: number;
  creditRial: number;
}

export interface JournalEntry {
  id: string;
  businessId: string;
  dateIso: string;
  referenceType: 'invoice' | 'check' | 'expense' | 'reversal' | 'opening';
  referenceId: string;
  description: string;
  lines: JournalLine[];
  createdBy: string;
  createdAt: string;
  isReversal?: boolean;
  reversesEntryId?: string;
}

export interface AccountBalanceRow {
  accountCode: AccountCode;
  accountName: string;
  debitTotalRial: number;
  creditTotalRial: number;
  netBalanceRial: number; // debit - credit
}

export interface AgingBuckets {
  currentRial: number; // not yet overdue
  days1To30Rial: number;
  days31To60Rial: number;
  days61To90Rial: number;
  over90DaysRial: number;
}

export interface PartyBalanceSummary {
  partyId: string;
  partyName: string;
  partyType: PartyType;
  netReceivableRial: number; // positive = customer owes business; negative = business owes supplier
  openChecksCount: number;
  bouncedChecksCount: number;
  maxOverdueDays: number;
  aging: AgingBuckets;
  riskScore: number; // 0 (safe) to 100 (high risk)
  riskLevel: 'کم' | 'متوسط' | 'بالا';
  trace: SourceTrace;
}

export interface LiquiditySummary {
  cashBalanceRial: number;
  bankBalanceRial: number;
  totalLiquidRial: number;
  receivablesDue7DaysRial: number;
  payablesDue7DaysRial: number;
  checksDue7DaysRial: number;
  traces: {
    cash: SourceTrace;
    bank: SourceTrace;
    receivables7d: SourceTrace;
    payables7d: SourceTrace;
  };
}

export interface ReviewField<T = string | number> {
  key: string;
  label: string;
  value: T;
  confidence: number; // 0 to 1
  needsReview: boolean;
  box?: { x: number; y: number; w: number; h: number }; // normalized 0-100 highlight area
}

export interface OcrReviewItem {
  id: string;
  businessId: string;
  kind: 'invoice_photo' | 'check_photo' | 'command_draft';
  title: string;
  imageDataUrl?: string;
  invoiceType: InvoiceType;
  partyName: string;
  partyId?: string;
  issueDateIso: string;
  dueDateIso: string;
  lines: Array<{
    description: string;
    qty: number;
    unit: string;
    unitPriceRial: number;
    confidence: number;
    /** Set only by an explicit human selection in the review UI. */
    productId?: string;
    productMatchCandidates?: PurchaseProductMatchCandidate[];
  }>;
  extractedTotalRial?: number; // raw printed total on paper for mismatch comparison ONLY
  computedCheck?: ComputedInvoice;
  fields: ReviewField[];
  status: 'pending' | 'approved' | 'rejected';
  verifiedFields?: string[];
  createdAt: string;
  providerName: string;
}

export interface AuditLogEntry {
  id: string;
  businessId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  actorType?: 'human' | 'ai' | 'system';
  beforeJson?: unknown;
  afterJson?: unknown;
  requestId?: string;
  ipAddress?: string;
  timestampIso: string;
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  businessId: string;
  deviceLabel?: string;
  ipAddress?: string;
  revokedAt?: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface InteractionMessage {
  id: string;
  businessId: string;
  partyId: string;
  channel: 'sms' | 'bale' | 'eitaa';
  tone: 'ملایم' | 'رسمی' | 'قاطع';
  body: string;
  createdAt: string;
}

export interface MoadianPrepResult {
  ready: boolean;
  issues: string[];
}

export interface SettlementInput {
  id: string;
  businessId: string;
  direction: 'receive' | 'pay'; // receive from customer, or pay to supplier
  partyId: string;
  partyName: string;
  amountRial: number;
  channel: 'cash' | 'bank';
  dateIso: string;
  notes?: string;
}

export type CashFlowScenario =
  | 'baseline'
  | 'exclude_risky_checks'
  | 'collect_overdue_50'
  | 'exclude_specific_check';

export interface CashFlowBucket {
  label: string;
  inflowRial: number;
  outflowRial: number;
  projectedBalanceRial: number;
}

export interface CashFlowForecast {
  horizonDays: 30 | 60 | 90;
  scenario: CashFlowScenario;
  startingLiquidRial: number;
  totalInflowRial: number;
  totalOutflowRial: number;
  endingProjectedRial: number;
  lowestProjectedRial: number;
  buckets: CashFlowBucket[];
  trace: SourceTrace;
}

export interface ProfitAndLossSummary {
  salesRevenueRial: number;
  salesReturnsRial: number;
  netSalesRial: number;
  cogsRial?: number;
  purchasesRial: number;
  grossProfitRial?: number;
  expensesRial: number;
  operatingProfitRial: number;
  trace: SourceTrace;
}

export interface BalanceSheetSummary {
  asOfDateIso: string;
  assets: {
    cashRial: number;
    bankRial: number;
    accountsReceivableRial: number;
    notesReceivableRial: number;
    inventoryCostRial: number;
    inputVatCreditRial?: number;
    totalAssetsRial: number;
  };
  liabilities: {
    accountsPayableRial: number;
    notesPayableRial: number;
    vatPayableRial: number;
    totalLiabilitiesRial: number;
  };
  equity: {
    retainedOperatingEarningsRial: number;
    openingAndCapitalImbalanceRial: number;
    totalEquityRial: number;
  };
  balanced: boolean;
  trace: SourceTrace;
}

export interface CashFlowStatementSummary {
  operatingCashInRial: number;
  operatingCashOutRial: number;
  netOperatingCashFlowRial: number;
  endingCashAndBankRial: number;
  trace: SourceTrace;
}

export interface AiMemoryItem {
  id: string;
  businessId: string;
  scope: 'business' | 'pricing' | 'inventory' | 'customer' | 'policy';
  title: string;
  content: string;
  source: 'user' | 'assistant';
  createdBy: string;
  updatedAt: string;
}

export interface AutomationRule {
  id: string;
  businessId: string;
  title: string;
  promptText: string;
  triggerType: 'daily_briefing' | 'overdue_check' | 'expiry_watch' | 'low_stock';
  actionSummary: string;
  enabled: boolean;
  lastRunAt?: string;
  lastResultSummary?: string;
  createdAt: string;
}

export interface AnomalyAlert {
  id: string;
  severity: 'high' | 'medium' | 'info';
  category: 'expense' | 'supplier_price' | 'overdue' | 'check' | 'expiry' | 'stock' | 'discount';
  title: string;
  description: string;
  evidence: string;
  targetSection: 'home' | 'business' | 'finance' | 'analytics' | 'assistant';
  targetSubTab?: string;
}

export interface PaymentPromise {
  id: string;
  businessId: string;
  partyId: string;
  partyName: string;
  checkId?: string;
  promisedDateIso: string;
  amountRial: number;
  status: 'open' | 'kept' | 'broken';
  notes?: string;
  createdAt: string;
}

export interface EmployeeRecord {
  id: string;
  businessId: string;
  fullName: string;
  roleTitle: string;
  phone: string;
  baseSalaryRial: number;
  advancesRial: number;
  hireDateIso: string;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface FixedAssetRecord {
  id: string;
  businessId: string;
  assetCode: string;
  name: string;
  category: string;
  purchaseDateIso: string;
  purchaseCostRial: number;
  usefulLifeMonths: number;
  salvageValueRial: number;
  status: 'active' | 'disposed';
  createdAt: string;
}

export interface LoanObligation {
  id: string;
  businessId: string;
  lenderName: string;
  principalRial: number;
  monthlyInstallmentRial: number;
  remainingInstallments: number;
  nextDueDateIso: string;
  notes?: string;
  createdAt: string;
}

export interface DuplicatePartyMatch {
  primaryPartyId: string;
  primaryPartyName: string;
  duplicatePartyId: string;
  duplicatePartyName: string;
  reason: string;
}

export interface AbcInventoryItem {
  productId: string;
  productName: string;
  revenueRial: number;
  stockValueRial: number;
  revenueSharePct: number;
  cumulativeSharePct: number;
  abcClass: 'A' | 'B' | 'C';
}

export interface SupplierPriceDelta {
  productId: string;
  productName: string;
  latestSupplierName: string;
  previousUnitCostRial: number;
  latestUnitCostRial: number;
  deltaRial: number;
  deltaPct: number;
  latestDateIso: string;
}

export interface ThreeWayMatchIssue {
  invoiceId: string;
  invoiceNumber: string;
  partyName: string;
  issueType: 'price_variance' | 'duplicate_suspected' | 'order_mismatch';
  description: string;
  varianceRial: number;
}

export interface CheckBounceImpactReport {
  targetCheckId?: string;
  targetCheckSerial?: string;
  partyName?: string;
  dueDateIso: string;
  checkAmountRial: number;
  currentLiquidRial: number;
  projected7dLiquidBeforeRial: number;
  projected7dLiquidIfBouncedRial: number;
  shortfallRiskRial: number;
  summaryFa: string;
  trace: SourceTrace;
}
