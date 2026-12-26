import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { jalaliMonthLength, jalaliToIsoDate, todayIsoDate } from '../../src/engine/jalali.ts';
import { normalizePersianText, toAsciiDigits } from '../../src/engine/persian.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

export type OnboardingImportKind = 'parties' | 'products' | 'bank_statements';
type ImportRowStatus = 'ready' | 'duplicate' | 'invalid' | 'imported' | 'imported_review_required';

interface NormalizedPartyRow {
  name: string;
  type: 'customer' | 'supplier' | 'both';
  phone: string;
  nationalOrEconomicId: string;
}

interface NormalizedProductRow {
  name: string;
  sku: string;
  unit: string;
  unitPriceRial: number;
  costPriceRial: number | null;
  openingStockQty: number;
}

interface NormalizedBankStatementRow {
  bankAccountId: string;
  txDateIso: string;
  direction: 'in' | 'out';
  amountRial: number;
  referenceNumber: string;
  counterpartyName: string;
  description: string;
}

type NormalizedImportRow = NormalizedPartyRow | NormalizedProductRow | NormalizedBankStatementRow;

export interface ImportRowProvenance {
  sourceLocator?: string;
  confidence?: Record<string, string | number | boolean | null>;
  warnings?: string[];
  errors?: string[];
}

function normalizeImportProvenance(
  value: unknown,
  sourceName: string,
  rowIndex: number
): { sourceLocator: string; confidenceJson: string | null; warnings: string[]; errors: string[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { sourceLocator: `${sourceName}#${rowIndex}`, confidenceJson: null, warnings: [], errors: [] };
  }
  const source = value as Record<string, unknown>;
  const sourceLocator = cleanText(source.sourceLocator, 500) || `${sourceName}#${rowIndex}`;
  const warnings = Array.isArray(source.warnings)
    ? [...new Set(source.warnings.filter((item): item is string => typeof item === 'string').map((item) => cleanText(item, 180)).filter(Boolean))].slice(0, 12)
    : [];
  const errors = Array.isArray(source.errors)
    ? [...new Set(source.errors.filter((item): item is string => typeof item === 'string').map((item) => cleanText(item, 180)).filter(Boolean))].slice(0, 12)
    : [];
  const confidence: Record<string, string | number | boolean | null> = {};
  if (source.confidence && typeof source.confidence === 'object' && !Array.isArray(source.confidence)) {
    for (const [key, item] of Object.entries(source.confidence as Record<string, unknown>).slice(0, 12)) {
      const cleanKey = cleanText(key, 60);
      if (!cleanKey) continue;
      if (item === null || typeof item === 'boolean') confidence[cleanKey] = item;
      else if (typeof item === 'number' && Number.isFinite(item)) confidence[cleanKey] = item;
      else if (typeof item === 'string') confidence[cleanKey] = cleanText(item, 100);
    }
  }
  return {
    sourceLocator,
    confidenceJson: Object.keys(confidence).length ? JSON.stringify(confidence) : null,
    warnings,
    errors,
  };
}

const MAX_IMPORT_ROWS = 5_000;

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanText(value: unknown, maxLength = 240): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function normalizePhone(value: unknown): string {
  return toAsciiDigits(String(value ?? '')).replace(/[^0-9+]/g, '').slice(0, 32);
}

function parseNonNegativeInteger(value: unknown, fieldFa: string): { value: number; error?: string } {
  if (value === undefined || value === null || String(value).trim() === '') {
    return { value: 0 };
  }
  const normalized = toAsciiDigits(String(value)).replace(/[\s,٬]/g, '');
  if (!/^\d+$/.test(normalized)) {
    return { value: 0, error: `فیلد «${fieldFa}» باید عدد صحیح غیرمنفی باشد.` };
  }
  const number = Number(normalized);
  if (!Number.isSafeInteger(number) || number < 0) {
    return { value: 0, error: `مقدار فیلد «${fieldFa}» خارج از محدوده امن است.` };
  }
  return { value: number };
}

function normalizeStatementDate(value: unknown): { value: string; error?: string } {
  const raw = toAsciiDigits(cleanText(value, 32)).trim();
  if (!raw) return { value: '', error: 'تاریخ تراکنش الزامی است.' };

  const slashOrDash = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!slashOrDash) return { value: '', error: 'تاریخ باید به‌صورت شمسی YYYY/MM/DD یا میلادی YYYY-MM-DD باشد.' };

  const year = Number(slashOrDash[1]);
  const month = Number(slashOrDash[2]);
  const day = Number(slashOrDash[3]);
  if (year < 1700) {
    if (month < 1 || month > 12 || day < 1 || day > jalaliMonthLength(year, month)) {
      return { value: '', error: 'تاریخ شمسی معتبر نیست.' };
    }
    return { value: jalaliToIsoDate(year, month, day) };
  }

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== iso
  ) {
    return { value: '', error: 'تاریخ میلادی معتبر نیست.' };
  }
  return { value: iso };
}

function statementDuplicateKey(row: NormalizedBankStatementRow): string {
  return [
    row.bankAccountId,
    row.txDateIso,
    row.direction,
    String(row.amountRial),
    row.referenceNumber.trim().toLowerCase(),
  ].join('|');
}

function assertImportPermission(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری غیرفعال اجازه ورود داده ندارد.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant') {
    throw new HttpServiceError(403, 'ورود گروهی اطلاعات فقط برای مالک، مدیر سیستم یا حسابدار مجاز است.');
  }
}

function normalizeImportRow(
  kind: OnboardingImportKind,
  rawValue: unknown,
  rowIndex: number,
  batchId: string
): { normalized: NormalizedImportRow | null; errors: string[]; warnings: string[]; displayName: string } {
  const raw = rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
    ? rawValue as Record<string, unknown>
    : {};
  const errors: string[] = [];
  const warnings: string[] = [];
  const name = cleanText(raw.name, 180);
  if (kind !== 'bank_statements' && name.length < 2) errors.push('نام باید حداقل دو نویسه داشته باشد.');

  if (kind === 'parties') {
    const typeValue = cleanText(raw.type, 20).toLowerCase();
    const type = typeValue === 'supplier' || typeValue === 'both' || typeValue === 'customer'
      ? typeValue
      : 'customer';
    const normalized: NormalizedPartyRow = {
      name,
      type,
      phone: normalizePhone(raw.phone),
      nationalOrEconomicId: toAsciiDigits(cleanText(raw.nationalOrEconomicId, 40)),
    };
    if (!normalized.phone) warnings.push('شماره تماس در منبع ارائه نشده است.');
    return { normalized: errors.length ? null : normalized, errors, warnings, displayName: name };
  }

  if (kind === 'bank_statements') {
    const date = normalizeStatementDate(raw.txDateIso ?? raw.date);
    if (date.error) errors.push(date.error);
    const directionRaw = normalizePersianText(cleanText(raw.direction, 40)).toLowerCase();
    const direction =
      directionRaw === 'in' || directionRaw.includes('واریز') || directionRaw === 'deposit'
        ? 'in'
        : directionRaw === 'out' || directionRaw.includes('برداشت') || directionRaw === 'withdrawal'
          ? 'out'
          : null;
    if (!direction) errors.push('جهت تراکنش باید واریز یا برداشت باشد.');
    const amount = parseNonNegativeInteger(raw.amountRial, 'مبلغ تراکنش');
    if (amount.error) errors.push(amount.error);
    if (amount.value <= 0) errors.push('مبلغ تراکنش باید بزرگ‌تر از صفر باشد.');
    const bankAccountId = cleanText(raw.bankAccountId, 100);
    if (!bankAccountId) errors.push('حساب بانکی مقصد برای تراکنش مشخص نشده است.');
    const normalized: NormalizedBankStatementRow = {
      bankAccountId,
      txDateIso: date.value,
      direction: direction ?? 'in',
      amountRial: amount.value,
      referenceNumber: cleanText(raw.referenceNumber, 120),
      counterpartyName: cleanText(raw.counterpartyName, 180),
      description: cleanText(raw.description, 500),
    };
    return {
      normalized: errors.length ? null : normalized,
      errors,
      warnings,
      displayName: normalized.counterpartyName || normalized.referenceNumber || `تراکنش ${rowIndex}`,
    };
  }

  const unitPrice = parseNonNegativeInteger(raw.unitPriceRial, 'قیمت فروش');
  const stockQty = parseNonNegativeInteger(raw.stockQty, 'موجودی اولیه');
  const costProvided = raw.costPriceRial !== undefined && raw.costPriceRial !== null && String(raw.costPriceRial).trim() !== '';
  const cost = costProvided
    ? parseNonNegativeInteger(raw.costPriceRial, 'بهای تمام‌شده')
    : { value: 0 };
  if (unitPrice.error) errors.push(unitPrice.error);
  if (stockQty.error) errors.push(stockQty.error);
  if (cost.error) errors.push(cost.error);

  const sku = cleanText(raw.sku, 80) || `IMP-${batchId.slice(-6).toUpperCase()}-${rowIndex.toString().padStart(4, '0')}`;
  if (!cleanText(raw.sku)) warnings.push('کد کالا به‌صورت خودکار از شناسه ورود ساخته شد.');
  if (!costProvided) warnings.push('بهای تمام‌شده در منبع موجود نبود و صفر ثبت می‌شود؛ پیش از فروش باید بررسی شود.');
  if (stockQty.value > 0) {
    warnings.push('موجودی اولیه ثبت نشد؛ باید از فرآیند افتتاحیه انبار با انبار و بهای معتبر عبور کند.');
  }

  const normalized: NormalizedProductRow = {
    name,
    sku,
    unit: cleanText(raw.unit, 40) || 'عدد',
    unitPriceRial: unitPrice.value,
    costPriceRial: costProvided ? cost.value : null,
    openingStockQty: stockQty.value,
  };
  return { normalized: errors.length ? null : normalized, errors, warnings, displayName: name };
}

export function stageOnboardingImportTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    kind: OnboardingImportKind;
    rows: unknown[];
    sourceName?: string;
    sourceFormat?: string;
    rowMetadata?: ImportRowProvenance[];
  }
) {
  assertImportPermission(db, actor);
  if (params.kind !== 'parties' && params.kind !== 'products' && params.kind !== 'bank_statements') {
    throw new HttpServiceError(400, 'نوع داده برای ورود گروهی معتبر نیست.');
  }
  if (!Array.isArray(params.rows) || params.rows.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک ردیف برای ورود داده الزامی است.');
  }
  if (params.rows.length > MAX_IMPORT_ROWS) {
    throw new HttpServiceError(413, `حداکثر ${MAX_IMPORT_ROWS.toLocaleString('en-US')} ردیف در هر بسته ورود مجاز است.`);
  }
  if (params.rowMetadata !== undefined && (
    !Array.isArray(params.rowMetadata) || params.rowMetadata.length !== params.rows.length
  )) {
    throw new HttpServiceError(400, 'تعداد اطلاعات منبع هر ردیف باید دقیقاً با تعداد ردیف‌های ورود برابر باشد.');
  }

  return runInTransaction(db, () => {
    const batchId = genId('imp');
    const nowIso = new Date().toISOString();
    const sourceName = cleanText(params.sourceName, 180) || 'onboarding-import';
    const sourceFormat = cleanText(params.sourceFormat, 40) || 'normalized-json';
    const provenanceRows = params.rows.map((_, index) =>
      normalizeImportProvenance(params.rowMetadata?.[index], sourceName, index + 1)
    );
    const sourceHash = createHash('sha256')
      .update(JSON.stringify({ kind: params.kind, rows: params.rows, rowMetadata: provenanceRows }))
      .digest('hex');

    const existingParties = params.kind === 'parties'
      ? (db.prepare('SELECT id, name, phone FROM parties WHERE business_id = ?').all(actor.businessId) as Array<{id:string;name:string;phone:string}>)
      : [];
    const existingProducts = params.kind === 'products'
      ? (db.prepare('SELECT id, name, sku FROM products WHERE business_id = ?').all(actor.businessId) as Array<{id:string;name:string;sku:string}>)
      : [];
    const existingStatements = params.kind === 'bank_statements'
      ? (db.prepare(
          'SELECT id, bank_account_id, tx_date_iso, direction, amount_rial, reference_number FROM bank_statements WHERE business_id = ?'
        ).all(actor.businessId) as Array<{
          id: string; bank_account_id: string; tx_date_iso: string; direction: 'in' | 'out';
          amount_rial: number; reference_number: string;
        }>)
      : [];

    const partyNames = new Map<string, string>();
    const partyPhones = new Map<string, string>();
    for (const party of existingParties) {
      partyNames.set(normalizePersianText(party.name), party.id);
      const phone = normalizePhone(party.phone);
      if (phone) partyPhones.set(phone, party.id);
    }

    const productNames = new Map<string, string>();
    const productSkus = new Map<string, string>();
    for (const product of existingProducts) {
      productNames.set(normalizePersianText(product.name), product.id);
      const sku = cleanText(product.sku).toLowerCase();
      if (sku) productSkus.set(sku, product.id);
    }
    const seenNames = new Set<string>();
    const seenSecondary = new Set<string>();
    const existingStatementKeys = new Map<string, string>();
    for (const row of existingStatements) {
      const key = statementDuplicateKey({
        bankAccountId: row.bank_account_id,
        txDateIso: row.tx_date_iso,
        direction: row.direction,
        amountRial: Number(row.amount_rial),
        referenceNumber: row.reference_number ?? '',
        counterpartyName: '',
        description: '',
      });
      existingStatementKeys.set(key, row.id);
    }
    const seenStatementKeys = new Set<string>();

    const batchInsert = db.prepare(
      `INSERT INTO data_import_batches (
        id, business_id, created_by_user_id, source_name, source_format, source_hash,
        entity_kind, status, total_rows, ready_rows, duplicate_rows, invalid_rows,
        imported_rows, review_required_rows, schema_version, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'staged', ?, 0, 0, 0, 0, 0, 1, ?, ?)`
    );
    batchInsert.run(
      batchId, actor.businessId, actor.userId, sourceName, sourceFormat, sourceHash,
      params.kind, params.rows.length, nowIso, nowIso
    );

    const rowInsert = db.prepare(
      `INSERT INTO data_import_rows (
        id, business_id, batch_id, row_index, source_locator, raw_json, normalized_json,
        status, warnings_json, errors_json, matched_entity_id, target_entity_id,
        confidence_json, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    );

    let readyRows = 0;
    let duplicateRows = 0;
    let invalidRows = 0;
    const previewRows: Array<{
      rowIndex: number;
      name: string;
      status: ImportRowStatus;
      warnings: string[];
      errors: string[];
      sourceLocator: string;
      confidence: Record<string, string | number | boolean | null> | null;
    }> = [];

    params.rows.forEach((raw, index) => {
      const rowIndex = index + 1;
      const result = normalizeImportRow(params.kind, raw, rowIndex, batchId);
      const normalized = result.normalized;
      const provenance = provenanceRows[index];
      result.warnings.push(...provenance.warnings.filter((warning) => !result.warnings.includes(warning)));
      result.errors.push(...provenance.errors.filter((error) => !result.errors.includes(error)));
      let matchedEntityId: string | null = null;
      let status: ImportRowStatus = result.errors.length ? 'invalid' : 'ready';

      if (status === 'ready' && normalized && params.kind === 'parties') {
        const party = normalized as NormalizedPartyRow;
        const normalizedName = normalizePersianText(party.name);
        const duplicateId = partyNames.get(normalizedName) ?? (party.phone ? partyPhones.get(party.phone) : undefined);
        const duplicateInBatch = seenNames.has(normalizedName) || Boolean(party.phone && seenSecondary.has(party.phone));
        if (duplicateId || duplicateInBatch) {
          status = 'duplicate';
          matchedEntityId = duplicateId ?? null;
          result.warnings.push('طرف‌حساب مشابه در سوابق سازمان یا همین فایل وجود دارد.');
        } else {
          seenNames.add(normalizedName);
          if (party.phone) seenSecondary.add(party.phone);
        }
      } else if (status === 'ready' && normalized && params.kind === 'products') {
        const product = normalized as NormalizedProductRow;
        const normalizedName = normalizePersianText(product.name);
        const normalizedSku = product.sku.toLowerCase();
        const duplicateId = productNames.get(normalizedName) ?? productSkus.get(normalizedSku);
        const duplicateInBatch = seenNames.has(normalizedName) || seenSecondary.has(normalizedSku);
        if (duplicateId || duplicateInBatch) {
          status = 'duplicate';
          matchedEntityId = duplicateId ?? null;
          result.warnings.push('کالا با نام یا کد مشابه در سازمان یا همین فایل وجود دارد.');
        } else {
          seenNames.add(normalizedName);
          seenSecondary.add(normalizedSku);
        }
      } else if (status === 'ready' && normalized && params.kind === 'bank_statements') {
        const statement = normalized as NormalizedBankStatementRow;
        const account = db.prepare(
          'SELECT id FROM bank_accounts WHERE id = ? AND business_id = ? AND active = 1'
        ).get(statement.bankAccountId, actor.businessId) as { id: string } | undefined;
        if (!account) {
          status = 'invalid';
          result.errors.push('حساب بانکی در این سازمان یافت نشد یا غیرفعال است.');
        } else {
          const key = statementDuplicateKey(statement);
          const existingId = existingStatementKeys.get(key);
          if (existingId || seenStatementKeys.has(key)) {
            status = 'duplicate';
            matchedEntityId = existingId ?? null;
            result.warnings.push('این تراکنش قبلاً در صورت‌حساب همین حساب بانکی ثبت شده است.');
          } else {
            seenStatementKeys.add(key);
          }
        }
      }

      if (status === 'ready') readyRows++;
      if (status === 'duplicate') duplicateRows++;
      if (status === 'invalid') invalidRows++;

      rowInsert.run(
        genId('impr'),
        actor.businessId,
        batchId,
        rowIndex,
        provenance.sourceLocator,
        JSON.stringify(raw ?? null),
        JSON.stringify(normalized),
        status,
        JSON.stringify(result.warnings),
        JSON.stringify(result.errors),
        matchedEntityId,
        provenance.confidenceJson,
        nowIso,
        nowIso
      );
      previewRows.push({
        rowIndex,
        name: result.displayName,
        status,
        warnings: result.warnings,
        errors: result.errors,
        sourceLocator: provenance.sourceLocator,
        confidence: provenance.confidenceJson ? JSON.parse(provenance.confidenceJson) as Record<string, string | number | boolean | null> : null,
      });
    });

    db.prepare(
      `UPDATE data_import_batches SET ready_rows = ?, duplicate_rows = ?, invalid_rows = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(readyRows, duplicateRows, invalidRows, nowIso, batchId, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تهیه پیش‌نمایش ورود داده',
      targetType: 'data_import_batch',
      targetId: batchId,
      summary: `پیش‌نمایش ${params.kind}: ${readyRows} آماده، ${duplicateRows} تکراری، ${invalidRows} نامعتبر`,
      afterJson: { sourceName, sourceFormat, sourceHash, totalRows: params.rows.length },
    });

    return {
      batchId,
      kind: params.kind,
      status: 'staged' as const,
      totalRows: params.rows.length,
      readyRows,
      duplicateRows,
      invalidRows,
      previewRows,
    };
  });
}


function canManageAllImportBatches(db: DatabaseSync, actor: LifecycleActor): boolean {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  return actor.role === 'owner' || roleId === 'admin';
}

function assertCanReadImportBatch(
  db: DatabaseSync,
  actor: LifecycleActor,
  createdByUserId: string
): void {
  if (createdByUserId !== actor.userId && !canManageAllImportBatches(db, actor)) {
    throw new HttpServiceError(403, 'فقط ایجادکننده بسته یا مدیر سازمان اجازه مشاهده جزئیات این ورود را دارد.');
  }
}

export function listOnboardingImportBatches(
  db: DatabaseSync,
  actor: LifecycleActor,
  limit = 30
) {
  assertImportPermission(db, actor);
  const canReadAll = canManageAllImportBatches(db, actor);
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit) || 30));
  const rows = canReadAll
    ? db.prepare(
        `SELECT id, created_by_user_id, source_name, source_format, entity_kind, status,
                total_rows, ready_rows, duplicate_rows, invalid_rows, imported_rows,
                review_required_rows, created_at_iso, updated_at_iso, committed_at_iso
         FROM data_import_batches
         WHERE business_id = ?
         ORDER BY created_at_iso DESC
         LIMIT ?`
      ).all(actor.businessId, safeLimit)
    : db.prepare(
        `SELECT id, created_by_user_id, source_name, source_format, entity_kind, status,
                total_rows, ready_rows, duplicate_rows, invalid_rows, imported_rows,
                review_required_rows, created_at_iso, updated_at_iso, committed_at_iso
         FROM data_import_batches
         WHERE business_id = ? AND created_by_user_id = ?
         ORDER BY created_at_iso DESC
         LIMIT ?`
      ).all(actor.businessId, actor.userId, safeLimit);

  return (rows as Array<Record<string, unknown>>).map((row) => ({
    batchId: String(row.id),
    createdByUserId: String(row.created_by_user_id),
    sourceName: String(row.source_name ?? ''),
    sourceFormat: String(row.source_format ?? ''),
    kind: String(row.entity_kind) as OnboardingImportKind,
    status: String(row.status),
    totalRows: Number(row.total_rows),
    readyRows: Number(row.ready_rows),
    duplicateRows: Number(row.duplicate_rows),
    invalidRows: Number(row.invalid_rows),
    importedRows: Number(row.imported_rows),
    reviewRequiredRows: Number(row.review_required_rows),
    createdAtIso: String(row.created_at_iso),
    updatedAtIso: String(row.updated_at_iso),
    committedAtIso: row.committed_at_iso ? String(row.committed_at_iso) : null,
  }));
}

export function getOnboardingImportBatchTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  batchId: string
) {
  assertImportPermission(db, actor);
  const batch = db.prepare(
    'SELECT * FROM data_import_batches WHERE id = ? AND business_id = ?'
  ).get(batchId, actor.businessId) as {
    id: string;
    business_id: string;
    created_by_user_id: string;
    source_name: string;
    source_format: string;
    source_hash: string;
    entity_kind: OnboardingImportKind;
    status: string;
    total_rows: number;
    ready_rows: number;
    duplicate_rows: number;
    invalid_rows: number;
    imported_rows: number;
    review_required_rows: number;
    created_at_iso: string;
    updated_at_iso: string;
    committed_at_iso: string | null;
  } | undefined;

  if (!batch) throw new HttpServiceError(404, 'بسته ورود داده در این سازمان یافت نشد.');
  assertCanReadImportBatch(db, actor, batch.created_by_user_id);

  const rows = db.prepare(
    `SELECT row_index, source_locator, raw_json, normalized_json, status,
            warnings_json, errors_json, matched_entity_id, target_entity_id,
            confidence_json, created_at_iso, updated_at_iso
     FROM data_import_rows
     WHERE business_id = ? AND batch_id = ?
     ORDER BY row_index ASC`
  ).all(actor.businessId, batchId) as Array<{
    row_index: number;
    source_locator: string;
    raw_json: string;
    normalized_json: string;
    status: ImportRowStatus;
    warnings_json: string;
    errors_json: string;
    matched_entity_id: string | null;
    target_entity_id: string | null;
    confidence_json: string | null;
    created_at_iso: string;
    updated_at_iso: string;
  }>;

  return {
    batchId: batch.id,
    kind: batch.entity_kind,
    status: batch.status,
    sourceName: batch.source_name,
    sourceFormat: batch.source_format,
    sourceHash: batch.source_hash,
    totalRows: batch.total_rows,
    readyRows: batch.ready_rows,
    duplicateRows: batch.duplicate_rows,
    invalidRows: batch.invalid_rows,
    importedRows: batch.imported_rows,
    reviewRequiredRows: batch.review_required_rows,
    createdAtIso: batch.created_at_iso,
    updatedAtIso: batch.updated_at_iso,
    committedAtIso: batch.committed_at_iso,
    previewRows: rows.map((row) => {
      const parsedNormalized = row.normalized_json ? JSON.parse(row.normalized_json) as unknown : null;
      const normalized =
        parsedNormalized && typeof parsedNormalized === 'object' && !Array.isArray(parsedNormalized)
          ? parsedNormalized as Record<string, unknown>
          : {};
      return {
        rowIndex: row.row_index,
        name: String(normalized.name ?? ''),
        status: row.status,
        warnings: JSON.parse(row.warnings_json) as string[],
        errors: JSON.parse(row.errors_json) as string[],
        sourceLocator: row.source_locator,
        raw: JSON.parse(row.raw_json) as unknown,
        normalized,
        matchedEntityId: row.matched_entity_id,
        targetEntityId: row.target_entity_id,
        confidence: row.confidence_json ? JSON.parse(row.confidence_json) as Record<string, unknown> : null,
      };
    }),
  };
}

export function commitOnboardingImportTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  batchId: string
) {
  assertImportPermission(db, actor);
  return runInTransaction(db, () => {
    const batch = db.prepare(
      'SELECT * FROM data_import_batches WHERE id = ? AND business_id = ?'
    ).get(batchId, actor.businessId) as {
      id: string;
      business_id: string;
      created_by_user_id: string;
      entity_kind: OnboardingImportKind;
      status: string;
      duplicate_rows: number;
      invalid_rows: number;
      imported_rows: number;
      review_required_rows: number;
    } | undefined;

    if (!batch) throw new HttpServiceError(404, 'بسته ورود داده در این سازمان یافت نشد.');
    const roleId = loadUserPolicyRow(db, actor.businessId, actor.userId)?.role ?? userRoleToRoleId(actor.role);
    if (batch.created_by_user_id !== actor.userId && actor.role !== 'owner' && roleId !== 'admin') {
      throw new HttpServiceError(403, 'فقط ایجادکننده بسته یا مدیر سازمان می‌تواند آن را ثبت قطعی کند.');
    }
    if (batch.status === 'committed') {
      return {
        batchId,
        status: 'committed' as const,
        importedCount: batch.imported_rows,
        duplicatesSkipped: batch.duplicate_rows,
        invalidSkipped: batch.invalid_rows,
        reviewRequiredCount: batch.review_required_rows,
        reviewRows: [],
        replayed: true,
      };
    }
    if (batch.status !== 'staged') {
      throw new HttpServiceError(409, 'وضعیت بسته ورود اجازه ثبت قطعی نمی‌دهد.');
    }

    const rows = db.prepare(
      `SELECT id, row_index, normalized_json FROM data_import_rows
       WHERE business_id = ? AND batch_id = ? AND status = 'ready' ORDER BY row_index ASC`
    ).all(actor.businessId, batchId) as Array<{id:string;row_index:number;normalized_json:string}>;

    const nowIso = new Date().toISOString();
    const insertParty = db.prepare(
      `INSERT INTO parties (
        id, business_id, name, type, phone, national_or_economic_id, credit_limit_rial, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const insertProduct = db.prepare(
      `INSERT INTO products (
        id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 5)`
    );
    const insertBankStatement = db.prepare(
      `INSERT INTO bank_statements (
        id, business_id, bank_account_id, tx_date_iso, direction, amount_rial,
        reference_number, counterparty_name, description, status, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?)`
    );
    const updateRow = db.prepare(
      'UPDATE data_import_rows SET status = ?, target_entity_id = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?'
    );

    let importedCount = 0;
    let reviewRequiredCount = 0;
    const reviewRows: Array<{rowIndex:number;name:string;openingStockQty:number;reason:string[]}> = [];

    for (const row of rows) {
      const normalized = JSON.parse(row.normalized_json) as NormalizedImportRow;
      let targetId = '';
      let rowStatus: ImportRowStatus = 'imported';
      if (batch.entity_kind === 'parties') {
        const party = normalized as NormalizedPartyRow;
        targetId = genId('pty');
        insertParty.run(
          targetId, actor.businessId, party.name, party.type, party.phone,
          party.nationalOrEconomicId, 'ورود از بسته داده تاییدشده', todayIsoDate()
        );
      } else if (batch.entity_kind === 'products') {
        const product = normalized as NormalizedProductRow;
        targetId = genId('prd');
        insertProduct.run(
          targetId, actor.businessId, product.sku, product.name, product.unit,
          product.unitPriceRial, product.costPriceRial ?? 0
        );
        if (product.openingStockQty > 0 || product.costPriceRial === null) {
          rowStatus = 'imported_review_required';
          reviewRequiredCount++;
          const reasons: string[] = [];
          if (product.openingStockQty > 0) reasons.push('ثبت موجودی اولیه از مسیر افتتاحیه انبار انجام نشده است.');
          if (product.costPriceRial === null) reasons.push('بهای تمام‌شده ارائه نشده و صفر ذخیره شده است.');
          reviewRows.push({ rowIndex: row.row_index, name: product.name, openingStockQty: product.openingStockQty, reason: reasons });
        }
      } else {
        const statement = normalized as NormalizedBankStatementRow;
        targetId = genId('bst');
        insertBankStatement.run(
          targetId, actor.businessId, statement.bankAccountId, statement.txDateIso,
          statement.direction, statement.amountRial, statement.referenceNumber,
          statement.counterpartyName, statement.description, nowIso
        );
      }
      updateRow.run(rowStatus, targetId, nowIso, row.id, actor.businessId);
      importedCount++;
    }

    db.prepare(
      `UPDATE data_import_batches SET
        status = 'committed', imported_rows = ?, review_required_rows = ?,
        committed_by_user_id = ?, committed_at_iso = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ? AND status = 'staged'`
    ).run(importedCount, reviewRequiredCount, actor.userId, nowIso, nowIso, batchId, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت قطعی بسته ورود داده',
      targetType: 'data_import_batch',
      targetId: batchId,
      summary: `ثبت ${importedCount} ردیف از ${batch.entity_kind}; ${reviewRequiredCount} مورد نیازمند بررسی تکمیلی`,
      afterJson: { importedCount, reviewRequiredCount },
    });

    return {
      batchId,
      status: 'committed' as const,
      importedCount,
      duplicatesSkipped: batch.duplicate_rows,
      invalidSkipped: batch.invalid_rows,
      reviewRequiredCount,
      reviewRows,
      replayed: false,
    };
  });
}
