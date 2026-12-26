import type { DatabaseSync } from 'node:sqlite';
import { normalizePersianText, sanitizeUntrustedDocumentText } from '../../src/engine/persian.ts';

interface StoredHistoricalDocument {
  id: string;
  source_name: string;
  document_kind: string;
  overall_confidence: number;
  analysis_json: string;
  created_at_iso: string;
}

interface HistoricalRecord {
  rowIndex?: unknown;
  pageNumber?: unknown;
  recordType?: unknown;
  name?: unknown;
  description?: unknown;
  partyType?: unknown;
  sku?: unknown;
  unit?: unknown;
  quantity?: unknown;
  unitPriceRaw?: unknown;
  costPriceRaw?: unknown;
  amountRaw?: unknown;
  currency?: unknown;
  unitPriceRial?: unknown;
  costPriceRial?: unknown;
  amountRial?: unknown;
  direction?: unknown;
  dateIso?: unknown;
  referenceNumber?: unknown;
  runningBalanceRaw?: unknown;
  confidence?: unknown;
  warnings?: unknown;
}

interface HistoricalAnalysis {
  title?: unknown;
  summary?: unknown;
  partyName?: unknown;
  documentNumber?: unknown;
  records?: unknown;
}

const MAX_ARCHIVE_DOCUMENTS_TO_SEARCH = 50;
const MAX_MATCHED_RECORDS_PER_DOCUMENT = 8;

export interface HistoricalArchiveSearchInput {
  businessId: string;
  userId: string;
  role: string;
  query: string;
  maxDocuments?: number;
}

function safeText(value: unknown, maxLength = 180): string {
  if (typeof value !== 'string') return '';
  return sanitizeUntrustedDocumentText(value).trim().slice(0, maxLength);
}

function safeInteger(value: unknown): number | null {
  const number = typeof value === 'number' ? value : Number.NaN;
  return Number.isSafeInteger(number) ? number : null;
}

function matchesQuery(query: string, values: unknown[]): boolean {
  const normalizedQuery = normalizePersianText(query);
  const tokens = normalizedQuery.split(/\s+/).filter((token) => token.length >= 2);
  const haystack = values
    .map((value) => typeof value === 'string' || typeof value === 'number' ? normalizePersianText(String(value)) : '')
    .filter(Boolean);
  if (haystack.some((value) => value.includes(normalizedQuery))) return true;
  return tokens.length > 0 && tokens.every((token) => haystack.some((value) => value.includes(token)));
}

function mapRecord(record: HistoricalRecord) {
  const confidence = typeof record.confidence === 'number' && Number.isFinite(record.confidence)
    ? Math.max(0, Math.min(1, record.confidence))
    : null;
  const warnings = Array.isArray(record.warnings)
    ? record.warnings.filter((item): item is string => typeof item === 'string').slice(0, 3).map((item) => safeText(item, 180))
    : [];
  return {
    rowIndex: safeInteger(record.rowIndex),
    pageNumber: safeInteger(record.pageNumber),
    recordType: safeText(record.recordType, 40) || 'unknown',
    name: safeText(record.name),
    description: safeText(record.description, 240),
    partyType: safeText(record.partyType, 24),
    sku: safeText(record.sku, 80),
    unit: safeText(record.unit, 40),
    quantity: safeInteger(record.quantity),
    unitPriceRaw: safeInteger(record.unitPriceRaw),
    costPriceRaw: safeInteger(record.costPriceRaw),
    amountRaw: safeInteger(record.amountRaw),
    currency: safeText(record.currency, 16) || 'unknown',
    unitPriceRial: safeInteger(record.unitPriceRial),
    costPriceRial: safeInteger(record.costPriceRial),
    amountRial: safeInteger(record.amountRial),
    direction: safeText(record.direction, 16),
    dateIso: safeText(record.dateIso, 32),
    referenceNumber: safeText(record.referenceNumber, 100),
    runningBalanceRaw: safeInteger(record.runningBalanceRaw),
    confidence,
    warnings,
  };
}

/**
 * Search only the current user's historical document analyses in the active business.
 * Returned values are extracted document evidence, not authoritative accounting records.
 */
export function searchHistoricalDocumentArchive(
  database: DatabaseSync,
  input: HistoricalArchiveSearchInput
) {
  if (input.role !== 'owner' && input.role !== 'accountant') {
    return { unavailable: true, reason: 'آرشیو اسناد تاریخی فقط برای مالک یا حسابدار مجاز است.' };
  }

  const query = safeText(input.query, 100);
  if (query.length < 2) {
    return { error: 'برای جست‌وجوی آرشیو، عبارت حداقل دو نویسه‌ای وارد کنید.' };
  }

  const maxDocuments = Number.isSafeInteger(input.maxDocuments)
    ? Math.max(1, Math.min(8, Number(input.maxDocuments)))
    : 5;

  const rows = database.prepare(
    `SELECT id, source_name, document_kind, overall_confidence, analysis_json, created_at_iso
     FROM ai_historical_document_intakes
     WHERE business_id = ? AND created_by_user_id = ?
     ORDER BY created_at_iso DESC
     LIMIT ${MAX_ARCHIVE_DOCUMENTS_TO_SEARCH}`
  ).all(input.businessId, input.userId) as unknown as StoredHistoricalDocument[];

  const documents = [];
  let matchedRecordCount = 0;

  for (const row of rows) {
    let analysis: HistoricalAnalysis;
    try {
      const parsed: unknown = JSON.parse(row.analysis_json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      analysis = parsed as HistoricalAnalysis;
    } catch {
      continue;
    }

    const rawRecords = Array.isArray(analysis.records) ? analysis.records : [];
    const matchingRecords = rawRecords
      .filter((value): value is HistoricalRecord => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
      .filter((record) => matchesQuery(query, [
        record.name,
        record.description,
        record.sku,
        record.referenceNumber,
        record.dateIso,
        record.recordType,
        record.quantity,
        record.unitPriceRaw,
        record.costPriceRaw,
        record.amountRaw,
        record.unitPriceRial,
        record.costPriceRial,
        record.amountRial,
        record.runningBalanceRaw,
      ]))
      .slice(0, MAX_MATCHED_RECORDS_PER_DOCUMENT)
      .map(mapRecord);

    const documentMatches = matchesQuery(query, [
      row.source_name,
      row.document_kind,
      analysis.title,
      analysis.summary,
      analysis.partyName,
      analysis.documentNumber,
    ]);

    if (!documentMatches && matchingRecords.length === 0) continue;

    matchedRecordCount += matchingRecords.length;
    documents.push({
      intakeId: row.id,
      sourceName: safeText(row.source_name),
      documentKind: safeText(row.document_kind, 40),
      title: safeText(analysis.title),
      summary: safeText(analysis.summary, 360),
      partyName: safeText(analysis.partyName),
      documentNumber: safeText(analysis.documentNumber, 100),
      createdAtIso: safeText(row.created_at_iso, 40),
      extractionConfidence: typeof row.overall_confidence === 'number' && Number.isFinite(row.overall_confidence)
        ? Math.max(0, Math.min(1, row.overall_confidence))
        : null,
      matchedRecords: matchingRecords,
      // Documents are archived OCR/transcriptions; they are not posted or verified ledger entries.
      evidenceType: 'historical_document_extraction',
    });
    if (documents.length >= maxDocuments) break;
  }

  return {
    query,
    searchedDocumentCount: rows.length,
    searchedDocumentLimit: MAX_ARCHIVE_DOCUMENTS_TO_SEARCH,
    documentCount: documents.length,
    matchedRecordCount,
    documents,
    warning: 'این نتایج استخراج‌شده از اسناد آرشیوی هستند، نه دفتر قطعی حسابداری. پیش از هر تصمیم مالی، اصل سند و سوابق ثبت‌شده را بررسی کنید.',
  };
}
