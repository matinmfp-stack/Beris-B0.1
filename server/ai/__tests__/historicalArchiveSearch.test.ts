import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { searchHistoricalDocumentArchive } from '../historicalArchiveSearch.ts';

describe('historical document archive search', () => {
  let database: DatabaseSync | null = null;

  afterEach(() => {
    database?.close();
    database = null;
  });

  function setup() {
    database = new DatabaseSync(':memory:');
    database.exec(`
      CREATE TABLE ai_historical_document_intakes (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        document_kind TEXT NOT NULL,
        overall_confidence REAL NOT NULL,
        analysis_json TEXT NOT NULL,
        created_at_iso TEXT NOT NULL
      );
    `);
    return database;
  }

  function insertDocument(
    db: DatabaseSync,
    input: {
      id: string;
      businessId?: string;
      userId?: string;
      sourceName?: string;
      analysis?: unknown;
      rawAnalysisJson?: string;
    }
  ) {
    db.prepare(`
      INSERT INTO ai_historical_document_intakes (
        id, business_id, created_by_user_id, source_name, document_kind,
        overall_confidence, analysis_json, created_at_iso
      ) VALUES (?, ?, ?, ?, 'product_catalog', 0.92, ?, ?)
    `).run(
      input.id,
      input.businessId ?? 'biz_1',
      input.userId ?? 'user_1',
      input.sourceName ?? 'inventory-archive.pdf',
      input.rawAnalysisJson ?? JSON.stringify(input.analysis ?? {
        title: 'دفتر خرید قدیمی',
        summary: 'سوابق خرید و انبار',
        partyName: 'تأمین‌کننده نمونه',
        records: [{
          rowIndex: 4,
          pageNumber: 2,
          recordType: 'product',
          name: 'سرنگ ۵ سی‌سی',
          description: 'خرید سرنگ لوئرلاک',
          sku: 'SYR-5',
          quantity: 20,
          unitPriceRaw: 12500,
          currency: 'toman',
          unitPriceRial: 125000,
          dateIso: '1404/06/12',
          referenceNumber: 'PO-ARCH-17',
          confidence: 0.91,
          warnings: ['نمونه نیازمند تطبیق با اصل سند است.'],
          phone: '09120000000',
          nationalOrEconomicId: '1234567890',
        }],
      }),
      '2026-12-20T10:00:00.000Z'
    );
  }

  it('returns matching extracted evidence and source provenance without contact identifiers', () => {
    const db = setup();
    insertDocument(db, { id: 'intake_1' });

    const result = searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'owner',
      query: 'سرنگ',
    });

    expect(result).toMatchObject({
      searchedDocumentCount: 1,
      searchedDocumentLimit: 50,
      documentCount: 1,
      matchedRecordCount: 1,
      documents: [{
        intakeId: 'intake_1',
        sourceName: 'inventory-archive.pdf',
        documentKind: 'product_catalog',
        matchedRecords: [{
          name: 'سرنگ ۵ سی‌سی',
          sku: 'SYR-5',
          unitPriceRial: 125000,
          referenceNumber: 'PO-ARCH-17',
          confidence: 0.91,
        }],
        evidenceType: 'historical_document_extraction',
      }],
    });
    if (!('documents' in result) || !Array.isArray(result.documents)) throw new Error('Expected an authorized archive result.');
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('09120000000');
    expect(serialized).not.toContain('1234567890');
    expect(result.warning).toContain('دفتر قطعی حسابداری نیست');
  });

  it('isolates archived documents by both business and uploading user', () => {
    const db = setup();
    insertDocument(db, { id: 'mine' });
    insertDocument(db, { id: 'other_user', userId: 'user_2' });
    insertDocument(db, { id: 'other_business', businessId: 'biz_2' });

    const result = searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'accountant',
      query: 'سرنگ',
    });

    if (!('documents' in result) || !Array.isArray(result.documents)) throw new Error('Expected an authorized archive result.');
    expect(result.documentCount).toBe(1);
    expect(result.documents[0].intakeId).toBe('mine');
  });

  it('denies roles that cannot access the historical document intake endpoint', () => {
    const db = setup();
    insertDocument(db, { id: 'intake_1' });

    expect(searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'salesperson',
      query: 'سرنگ',
    })).toMatchObject({ unavailable: true });
  });

  it('requires a useful query and ignores malformed archived analysis JSON', () => {
    const db = setup();
    insertDocument(db, { id: 'broken', rawAnalysisJson: '{not-json' });

    expect(searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'owner',
      query: 'x',
    })).toMatchObject({ error: expect.any(String) });

    const result = searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'owner',
      query: 'سرنگ',
    });
    if (!('documents' in result) || !Array.isArray(result.documents)) throw new Error('Expected an authorized archive result.');
    expect(result.documentCount).toBe(0);
    expect(result.documents).toEqual([]);
  });

  it('caps returned documents even when the archive contains many matches', () => {
    const db = setup();
    for (let index = 0; index < 12; index++) {
      insertDocument(db, { id: 'intake_' + index });
    }

    const result = searchHistoricalDocumentArchive(db, {
      businessId: 'biz_1',
      userId: 'user_1',
      role: 'owner',
      query: 'سرنگ',
      maxDocuments: 99,
    });

    if (!('documents' in result) || !Array.isArray(result.documents)) throw new Error('Expected an authorized archive result.');
    expect(result.searchedDocumentCount).toBe(12);
    expect(result.searchedDocumentLimit).toBe(50);
    expect(result.documentCount).toBe(8);
    expect(result.matchedRecordCount).toBe(8);
  });
});
