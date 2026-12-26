import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../../../server/migrations.ts';
import type { LifecycleActor } from '../../../server/services/invoiceLifecycleService.ts';
import {
  commitOnboardingImportTx,
  getOnboardingImportBatchTx,
  listOnboardingImportBatches,
  stageOnboardingImportTx,
} from '../../../server/services/dataImportService.ts';

function setupImportDb() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES ('biz_import_a', 'شرکت آلفا', 'general', 'مالک آلفا', '{}', 0, ?),
            ('biz_import_b', 'شرکت بتا', 'general', 'مالک بتا', '{}', 0, ?)`
  ).run(now, now);

  const insertUser = db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'hash', ?, ?)`
  );
  insertUser.run('u_import_owner', 'biz_import_a', 'مالک آلفا', 'owner@import-a.local', 'owner', now);
  insertUser.run('u_import_other', 'biz_import_b', 'مالک بتا', 'owner@import-b.local', 'owner', now);
  insertUser.run('u_import_accountant', 'biz_import_a', 'حسابدار آلفا', 'acc@import-a.local', 'accountant', now);

  const shift = JSON.stringify({
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    timezone: 'Asia/Tehran',
  });
  const insertPolicy = db.prepare(
    `INSERT INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
      allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
      requires_second_approver_above_rial, can_access_payroll, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, 1000000000, '[]', '[]', 0, NULL, 0, ?)`
  );
  insertPolicy.run('u_import_owner', 'biz_import_a', 'مالک آلفا', 'admin', shift, now);
  insertPolicy.run('u_import_other', 'biz_import_b', 'مالک بتا', 'admin', shift, now);
  insertPolicy.run('u_import_accountant', 'biz_import_a', 'حسابدار آلفا', 'accountant', shift, now);

  db.prepare(
    `INSERT INTO parties (id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, notes, created_at)
     VALUES ('pty_existing', 'biz_import_a', 'مشتری موجود', 'customer', '09120000001', '', 0, '', ?)`
  ).run(now);
  db.prepare(
    `INSERT INTO bank_accounts (id, business_id, label, account_type, bank_name, iban_or_number, opening_balance_rial, active, created_at_iso)
     VALUES ('bank_import_a', 'biz_import_a', 'حساب آلفا', 'bank', 'ملت', '', 0, 1, ?),
            ('bank_import_b', 'biz_import_b', 'حساب بتا', 'bank', 'ملی', '', 0, 1, ?)`
  ).run(now, now);

  const owner: LifecycleActor = {
    userId: 'u_import_owner',
    businessId: 'biz_import_a',
    name: 'مالک آلفا',
    role: 'owner',
  };
  const accountant: LifecycleActor = {
    userId: 'u_import_accountant',
    businessId: 'biz_import_a',
    name: 'حسابدار آلفا',
    role: 'accountant',
  };
  const otherOwner: LifecycleActor = {
    userId: 'u_import_other',
    businessId: 'biz_import_b',
    name: 'مالک بتا',
    role: 'owner',
  };

  return { db, owner, accountant, otherOwner };
}

describe('Universal Import Staging — provenance, validation, approval and tenant isolation', () => {
  it('stages parties with raw provenance and separates ready, duplicate and invalid rows', () => {
    const { db, owner, accountant } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'parties',
        sourceName: 'customers-jalali.csv',
        sourceFormat: 'csv',
        rows: [
          { name: 'مشتری جدید', phone: '۰۹۱۲۱۱۱۱۱۱۱', type: 'customer' },
          { name: 'مشتری موجود', phone: '09120000001', type: 'customer' },
          { name: 'مشتری جدید', phone: '09121111111', type: 'customer' },
          { name: '', phone: '', type: 'customer' },
        ],
      });

      expect(staged.totalRows).toBe(4);
      expect(staged.readyRows).toBe(1);
      expect(staged.duplicateRows).toBe(2);
      expect(staged.invalidRows).toBe(1);
      expect(staged.previewRows.map((row) => row.status)).toEqual([
        'ready',
        'duplicate',
        'duplicate',
        'invalid',
      ]);

      const source = db.prepare(
        'SELECT source_name, source_format, source_hash, status FROM data_import_batches WHERE id = ? AND business_id = ?'
      ).get(staged.batchId, owner.businessId) as {
        source_name: string;
        source_format: string;
        source_hash: string;
        status: string;
      };
      expect(source.source_name).toBe('customers-jalali.csv');
      expect(source.source_format).toBe('csv');
      expect(source.source_hash).toMatch(/^[a-f0-9]{64}$/);
      expect(source.status).toBe('staged');

      const rawRow = db.prepare(
        'SELECT source_locator, raw_json, normalized_json, status FROM data_import_rows WHERE batch_id = ? AND row_index = 1'
      ).get(staged.batchId) as {
        source_locator: string;
        raw_json: string;
        normalized_json: string;
        status: string;
      };
      expect(rawRow.source_locator).toBe('customers-jalali.csv#1');
      expect(JSON.parse(rawRow.raw_json).phone).toBe('۰۹۱۲۱۱۱۱۱۱۱');
      expect(JSON.parse(rawRow.normalized_json).phone).toBe('09121111111');
      expect(rawRow.status).toBe('ready');

      const history = getOnboardingImportBatchTx(db, owner, staged.batchId);
      expect(history.status).toBe('staged');
      expect(history.previewRows).toHaveLength(4);
      expect(history.previewRows[0].raw).toMatchObject({ name: 'مشتری جدید' });
      expect(() => getOnboardingImportBatchTx(db, accountant, staged.batchId)).toThrow(/اجازه مشاهده جزئیات/);
      expect(listOnboardingImportBatches(db, owner)).toHaveLength(1);
      expect(listOnboardingImportBatches(db, accountant)).toHaveLength(0);

      const committed = commitOnboardingImportTx(db, owner, staged.batchId);
      expect(committed.importedCount).toBe(1);
      expect(committed.duplicatesSkipped).toBe(2);
      expect(committed.invalidSkipped).toBe(1);
      expect(committed.replayed).toBe(false);

      const replay = commitOnboardingImportTx(db, owner, staged.batchId);
      expect(replay.importedCount).toBe(1);
      expect(replay.replayed).toBe(true);
      const count = db.prepare(
        "SELECT COUNT(*) AS count FROM parties WHERE business_id = 'biz_import_a'"
      ).get() as { count: number };
      expect(count.count).toBe(2);
    } finally {
      db.close();
    }
  });

  it('marks staged rows invalid when source provenance reports formula or cell errors', () => {
    const { db, owner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'parties',
        sourceName: 'inventory-control.xlsx',
        sourceFormat: 'xlsx-region',
        rows: [{ name: 'تأمین‌کننده فرمولی', phone: '', type: 'supplier' }],
        rowMetadata: [{
          sourceLocator: 'inventory-control.xlsx::Suppliers!12',
          confidence: { mappingMethod: 'user-confirmed', mappingConfidence: 1 },
          errors: ['سلول نام از فرمول خوانده شده و باید دستی بررسی شود.'],
        }],
      });

      expect(staged.readyRows).toBe(0);
      expect(staged.invalidRows).toBe(1);
      expect(staged.previewRows[0]).toMatchObject({
        sourceLocator: 'inventory-control.xlsx::Suppliers!12',
        status: 'invalid',
        errors: ['سلول نام از فرمول خوانده شده و باید دستی بررسی شود.'],
      });
      const persisted = db.prepare(
        'SELECT status, errors_json FROM data_import_rows WHERE batch_id = ? AND row_index = 1'
      ).get(staged.batchId) as { status: string; errors_json: string };
      expect(persisted.status).toBe('invalid');
      expect(JSON.parse(persisted.errors_json)).toContain('سلول نام از فرمول خوانده شده و باید دستی بررسی شود.');
    } finally {
      db.close();
    }
  });

  it('rejects mismatched per-row provenance instead of silently shifting source references', () => {
    const { db, owner } = setupImportDb();
    try {
      expect(() => stageOnboardingImportTx(db, owner, {
        kind: 'parties',
        sourceName: 'inventory-control.xlsx',
        sourceFormat: 'xlsx-region',
        rows: [
          { name: 'تأمین‌کننده الف', phone: '', type: 'supplier' },
          { name: 'تأمین‌کننده ب', phone: '', type: 'supplier' },
        ],
        rowMetadata: [{
          sourceLocator: 'inventory-control.xlsx::Suppliers!8',
          confidence: { mapping: 'manual', overall: 1 },
        }],
      })).toThrow(/تعداد اطلاعات منبع هر ردیف/);
    } finally {
      db.close();
    }
  });

  it('preserves workbook row locators, confidence metadata and source warnings through staging', () => {
    const { db, owner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'parties',
        sourceName: 'inventory-control.xlsx',
        sourceFormat: 'xlsx-region',
        rows: [
          { name: 'تأمین‌کننده الف', phone: '09121112222', type: 'supplier' },
          { name: 'تأمین‌کننده ب', phone: '09123334444', type: 'supplier' },
        ],
        rowMetadata: [
          {
            sourceLocator: 'inventory-control.xlsx::Suppliers!8',
            confidence: { mapping: 'manual', overall: 1, fileSha256: 'a'.repeat(64) },
            warnings: ['نام ستون با تأیید کاربر نگاشت شد.'],
          },
          {
            sourceLocator: 'inventory-control.xlsx::Suppliers!9',
            confidence: { mapping: 'manual', overall: 0.82 },
            warnings: ['شماره تماس از سلول متنی استخراج شده است.'],
          },
        ],
      });

      expect(staged.readyRows).toBe(2);
      expect(staged.previewRows[0]).toMatchObject({
        sourceLocator: 'inventory-control.xlsx::Suppliers!8',
        confidence: { mapping: 'manual', overall: 1, fileSha256: 'a'.repeat(64) },
      });
      expect(staged.previewRows[0].warnings).toContain('نام ستون با تأیید کاربر نگاشت شد.');

      const persisted = db.prepare(
        'SELECT source_locator, confidence_json, warnings_json FROM data_import_rows WHERE batch_id = ? AND row_index = 2'
      ).get(staged.batchId) as { source_locator: string; confidence_json: string; warnings_json: string };
      expect(persisted.source_locator).toBe('inventory-control.xlsx::Suppliers!9');
      expect(JSON.parse(persisted.confidence_json)).toMatchObject({ mapping: 'manual', overall: 0.82 });
      expect(JSON.parse(persisted.warnings_json)).toContain('شماره تماس از سلول متنی استخراج شده است.');

      const detail = getOnboardingImportBatchTx(db, owner, staged.batchId);
      expect(detail.previewRows[0]).toMatchObject({
        sourceLocator: 'inventory-control.xlsx::Suppliers!8',
        confidence: { mapping: 'manual', overall: 1 },
      });
    } finally {
      db.close();
    }
  });

  it('never posts opening stock during catalogue import and flags missing cost/stock for review', () => {
    const { db, owner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'products',
        sourceName: 'inventory-opening.csv',
        sourceFormat: 'csv',
        rows: [
          {
            name: 'کالای دارای موجودی اولیه',
            sku: 'SKU-OPEN-01',
            unit: 'عدد',
            unitPriceRial: '450000',
            costPriceRial: '300000',
            stockQty: '۲۵',
          },
          {
            name: 'کالای بدون بهای خرید',
            sku: 'SKU-NOCOST-02',
            unit: 'بسته',
            unitPriceRial: 250000,
            stockQty: 0,
          },
        ],
      });
      expect(staged.readyRows).toBe(2);
      expect(staged.invalidRows).toBe(0);

      const result = commitOnboardingImportTx(db, owner, staged.batchId);
      expect(result.importedCount).toBe(2);
      expect(result.reviewRequiredCount).toBe(2);

      const products = db.prepare(
        'SELECT sku, cost_price_rial, stock_qty FROM products WHERE business_id = ? ORDER BY sku'
      ).all(owner.businessId) as Array<{ sku: string; cost_price_rial: number; stock_qty: number }>;
      expect(products).toEqual([
        { sku: 'SKU-NOCOST-02', cost_price_rial: 0, stock_qty: 0 },
        { sku: 'SKU-OPEN-01', cost_price_rial: 300000, stock_qty: 0 },
      ]);

      const rows = db.prepare(
        'SELECT row_index, status, normalized_json FROM data_import_rows WHERE batch_id = ? ORDER BY row_index'
      ).all(staged.batchId) as Array<{ row_index: number; status: string; normalized_json: string }>;
      expect(rows.map((row) => row.status)).toEqual([
        'imported_review_required',
        'imported_review_required',
      ]);
      expect(JSON.parse(rows[0].normalized_json).openingStockQty).toBe(25);
      expect(JSON.parse(rows[1].normalized_json).costPriceRial).toBeNull();
      const reviewRows = result.reviewRows ?? [];
      expect(reviewRows[0]?.reason).toContain('ثبت موجودی اولیه از مسیر افتتاحیه انبار انجام نشده است.');
      expect(reviewRows[1]?.reason).toContain('بهای تمام‌شده ارائه نشده و صفر ذخیره شده است.');
    } finally {
      db.close();
    }
  });

  it('enforces tenant ownership when another business tries to commit a staged batch', () => {
    const { db, owner, otherOwner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'parties',
        rows: [{ name: 'طرف حساب محرمانه', phone: '09123334455', type: 'supplier' }],
      });

      expect(() => commitOnboardingImportTx(db, otherOwner, staged.batchId)).toThrow(/در این سازمان یافت نشد/);
      const committed = db.prepare(
        'SELECT status FROM data_import_batches WHERE id = ? AND business_id = ?'
      ).get(staged.batchId, owner.businessId) as { status: string };
      expect(committed.status).toBe('staged');
    } finally {
      db.close();
    }
  });

  it('stages bank statements with Jalali date conversion, strict validation and duplicate detection', () => {
    const { db, owner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'bank_statements',
        sourceName: 'bank-movement.csv',
        sourceFormat: 'csv',
        rows: [
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '۱۴۰۳/۰۱/۱۵',
            direction: 'واریز',
            amountRial: '۱۰۰۰',
            referenceNumber: 'REF-001',
            counterpartyName: 'مشتری نمونه',
          },
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '1403/01/15',
            direction: 'in',
            amountRial: 1000,
            referenceNumber: 'REF-001',
            counterpartyName: 'مشتری نمونه',
          },
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '1403/13/01',
            direction: 'maybe',
            amountRial: 0,
            referenceNumber: 'BAD-002',
          },
          {
            bankAccountId: 'bank_import_b',
            txDateIso: '1403/01/16',
            direction: 'out',
            amountRial: 500,
            referenceNumber: 'FOREIGN-003',
          },
        ],
      });
      expect(staged.readyRows).toBe(1);
      expect(staged.duplicateRows).toBe(1);
      expect(staged.invalidRows).toBe(2);
      expect(staged.previewRows.map((row) => row.status)).toEqual(['ready', 'duplicate', 'invalid', 'invalid']);

      const result = commitOnboardingImportTx(db, owner, staged.batchId);
      expect(result.importedCount).toBe(1);
      expect(result.duplicatesSkipped).toBe(1);
      expect(result.invalidSkipped).toBe(2);

      const statement = db.prepare(
        'SELECT bank_account_id, tx_date_iso, direction, amount_rial, reference_number, status FROM bank_statements WHERE business_id = ?'
      ).get(owner.businessId) as {
        bank_account_id: string;
        tx_date_iso: string;
        direction: string;
        amount_rial: number;
        reference_number: string;
        status: string;
      };
      expect(statement).toEqual({
        bank_account_id: 'bank_import_a',
        tx_date_iso: '2024-04-03',
        direction: 'in',
        amount_rial: 1000,
        reference_number: 'REF-001',
        status: 'unmatched',
      });
    } finally {
      db.close();
    }
  });

  it('stages bank statements with Jalali date conversion, strict validation and duplicate detection', () => {
    const { db, owner } = setupImportDb();
    try {
      const staged = stageOnboardingImportTx(db, owner, {
        kind: 'bank_statements',
        sourceName: 'bank-movement.csv',
        sourceFormat: 'csv',
        rows: [
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '۱۴۰۳/۰۱/۱۵',
            direction: 'واریز',
            amountRial: '۱۰۰۰',
            referenceNumber: 'REF-001',
            counterpartyName: 'مشتری نمونه',
          },
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '1403/01/15',
            direction: 'in',
            amountRial: 1000,
            referenceNumber: 'REF-001',
            counterpartyName: 'مشتری نمونه',
          },
          {
            bankAccountId: 'bank_import_a',
            txDateIso: '1403/13/01',
            direction: 'maybe',
            amountRial: 0,
            referenceNumber: 'BAD-002',
          },
          {
            bankAccountId: 'bank_import_b',
            txDateIso: '1403/01/16',
            direction: 'out',
            amountRial: 500,
            referenceNumber: 'FOREIGN-003',
          },
        ],
      });

      expect(staged.readyRows).toBe(1);
      expect(staged.duplicateRows).toBe(1);
      expect(staged.invalidRows).toBe(2);
      expect(staged.previewRows.map((row) => row.status)).toEqual(['ready', 'duplicate', 'invalid', 'invalid']);

      const committed = commitOnboardingImportTx(db, owner, staged.batchId);
      expect(committed.importedCount).toBe(1);
      expect(committed.duplicatesSkipped).toBe(1);
      expect(committed.invalidSkipped).toBe(2);

      const statement = db.prepare(
        'SELECT bank_account_id, tx_date_iso, direction, amount_rial, reference_number, status FROM bank_statements WHERE business_id = ?'
      ).get(owner.businessId) as {
        bank_account_id: string;
        tx_date_iso: string;
        direction: string;
        amount_rial: number;
        reference_number: string;
        status: string;
      };
      expect(statement).toEqual({
        bank_account_id: 'bank_import_a',
        tx_date_iso: '2024-04-03',
        direction: 'in',
        amount_rial: 1000,
        reference_number: 'REF-001',
        status: 'unmatched',
      });
    } finally {
      db.close();
    }
  });

  it('rejects inactive accounts and oversized staging batches', () => {
    const { db, accountant } = setupImportDb();
    try {
      db.prepare(
        "UPDATE user_policies SET active = 0 WHERE user_id = 'u_import_accountant' AND business_id = 'biz_import_a'"
      ).run();
      expect(() => stageOnboardingImportTx(db, accountant, {
        kind: 'parties',
        rows: [{ name: 'مشتری غیرفعال' }],
      })).toThrow(/غیرفعال/);

      db.prepare(
        "UPDATE user_policies SET active = 1 WHERE user_id = 'u_import_accountant' AND business_id = 'biz_import_a'"
      ).run();
      const tooManyRows = Array.from({ length: 5001 }, (_, index) => ({ name: `طرف حساب ${index}` }));
      expect(() => stageOnboardingImportTx(db, accountant, {
        kind: 'parties',
        rows: tooManyRows,
      })).toThrow(/حداکثر/);
    } finally {
      db.close();
    }
  });
});
