export type HistoricalDocumentKind =
  | 'party_list'
  | 'product_catalog'
  | 'bank_statement'
  | 'customer_ledger'
  | 'supplier_ledger'
  | 'sales_invoice'
  | 'purchase_invoice'
  | 'check'
  | 'mixed'
  | 'unknown';

export interface HistoricalDocumentRecord {
  rowIndex: number;
  pageNumber: number | null;
  recordType: 'party' | 'product' | 'bank_transaction' | 'ledger_entry' | 'invoice_line' | 'check' | 'unknown';
  name: string;
  description: string;
  phone: string;
  nationalOrEconomicId: string;
  partyType: 'customer' | 'supplier' | 'both' | 'unknown';
  sku: string;
  unit: string;
  quantity: number | null;
  unitPriceRaw: number | null;
  costPriceRaw: number | null;
  amountRaw: number | null;
  currency: 'rial' | 'toman' | 'unknown';
  unitPriceRial: number | null;
  costPriceRial: number | null;
  amountRial: number | null;
  direction: 'in' | 'out' | 'debit' | 'credit' | 'unknown';
  dateIso: string;
  referenceNumber: string;
  runningBalanceRaw: number | null;
  confidence: number;
  fieldConfidence: Record<string, number>;
  warnings: string[];
  /** Session-only user corrections; original AI confidence remains unchanged. */
  manuallyEditedFields?: string[];
}

export interface HistoricalDocumentAnalysis {
  providerName: string;
  documentKind: HistoricalDocumentKind;
  title: string;
  summary: string;
  overallConfidence: number;
  estimatedPageCount: number | null;
  currency: 'rial' | 'toman' | 'mixed' | 'unknown';
  partyName: string;
  documentNumber: string;
  documentDateIso: string;
  /** True when extraction reached its row cap or document completeness is uncertain. */
  mayBeTruncated?: boolean;
  records: HistoricalDocumentRecord[];
  warnings: string[];
}

