import type { Express } from 'express';
import { createHash } from 'node:crypto';
import { appendAuditLog, db } from '../db.ts';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth.ts';
import { createRateLimiter } from '../middleware/security.ts';
import { toAsciiDigits } from '../../src/engine/persian.ts';
import { analyzeWorkbookWithAi, extractWorkbookRegionRows } from '../ai/workbookIntelligence.ts';
import { stageOnboardingImportTx } from '../services/dataImportService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';

function createWorkbookAnalysisLimiter() {
  return createRateLimiter({
    windowMs: 60_000,
    maxRequests: 4,
    message: 'تعداد تحلیل فایل‌های Excel بیش از حد مجاز است. کمی بعد دوباره امتحان کنید.',
    db,
    bucketPrefix: 'ai_workbook',
  });
}

function createWorkbookPreviewLimiter() {
  return createRateLimiter({
    windowMs: 60_000,
    maxRequests: 8,
    message: 'تعداد درخواست‌های پیش‌نمایش ردیف‌های Excel بیش از حد مجاز است.',
    db,
    bucketPrefix: 'ai_workbook_row_preview',
  });
}

function createWorkbookStageLimiter() {
  return createRateLimiter({
    windowMs: 60_000,
    maxRequests: 3,
    message: 'تعداد درخواست‌های آماده‌سازی ورود Workbook بیش از حد مجاز است.',
    db,
    bucketPrefix: 'ai_workbook_row_stage',
  });
}

function workbookAmountToRial(value: string, unit: 'rial' | 'toman'): string {
  const normalized = toAsciiDigits(value)
    .replace(/ریال|تومان/g, '')
    .replace(/[\\s,٬،]/g, '');
  if (!/^\\d+$/.test(normalized)) return value;
  const amount = Number(normalized);
  const rial = unit === 'toman' ? amount * 10 : amount;
  return Number.isSafeInteger(rial) ? String(rial) : value;
}

export function registerWorkbookIntelligenceRoutes(app: Express): void {
  const limiter = createWorkbookAnalysisLimiter();
  const previewLimiter = createWorkbookPreviewLimiter();
  const stageLimiter = createWorkbookStageLimiter();

  app.post(
    '/api/ai/workbooks/analyze',
    requireAuth,
    requireRole(['owner', 'accountant']),
    limiter,
    async (req: AuthenticatedRequest, res) => {
      const session = req.session!;
      const { workbookDataUrl, sourceName, confirmExternalAnalysis } = req.body ?? {};
      if (confirmExternalAnalysis !== true) {
        res.status(400).json({ error: 'برای ارسال نمونه‌های ماسک‌شده ساختار فایل به سرویس هوش مصنوعی، تأیید صریح لازم است.' });
        return;
      }
      if (typeof workbookDataUrl !== 'string' || workbookDataUrl.length > 13_000_000) {
        res.status(413).json({ error: 'فایل Excel معتبر نیست یا از سقف حجم مجاز بیشتر است.' });
        return;
      }
      if (typeof sourceName !== 'string' || !/\.xlsx$/i.test(sourceName.trim())) {
        res.status(400).json({ error: 'فعلاً فقط فایل Excel با فرمت XLSX قابل تحلیل است.' });
        return;
      }
      const match = workbookDataUrl.match(/^data:application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'ساختار فایل ارسالی معتبر نیست؛ فایل XLSX را دوباره انتخاب کنید.' });
        return;
      }

      try {
        const buffer = Buffer.from(match[1], 'base64');
        if (buffer.length < 100 || buffer.length > 9 * 1024 * 1024) {
          res.status(413).json({ error: 'حجم فایل XLSX باید کمتر از ۹ مگابایت باشد.' });
          return;
        }
        if (buffer.readUInt32LE(0) !== 0x04034b50) {
          res.status(400).json({ error: 'فایل انتخاب‌شده یک Workbook استاندارد XLSX نیست.' });
          return;
        }

        const cleanName = sourceName.replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(0, 180);
        const sourceHash = createHash('sha256').update(buffer).digest('hex');
        const prior = db.prepare(
          "SELECT id, source_name, evidence_json, interpretation_json, provider_name, model_id, created_at_iso " +
          "FROM ai_workbook_analyses WHERE business_id = ? AND created_by_user_id = ? AND source_sha256 = ? LIMIT 1"
        ).get(session.businessId, session.userId, sourceHash) as
          | {
              id: string; source_name: string; evidence_json: string; interpretation_json: string;
              provider_name: string; model_id: string; created_at_iso: string;
            }
          | undefined;

        if (prior) {
          res.status(200).json({
            analysisId: prior.id,
            sourceName: prior.source_name,
            createdAtIso: prior.created_at_iso,
            evidence: JSON.parse(prior.evidence_json),
            interpretation: JSON.parse(prior.interpretation_json),
            providerName: prior.provider_name,
            modelId: prior.model_id,
            duplicateAnalysis: true,
          });
          return;
        }

        const analyzed = await analyzeWorkbookWithAi(buffer, cleanName);
        const analysisId = 'wba_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const createdAtIso = new Date().toISOString();
        const result = {
          analysisId,
          sourceName: cleanName,
          createdAtIso,
          evidence: analyzed.evidence,
          interpretation: analyzed.interpretation,
          providerName: analyzed.providerName,
          modelId: analyzed.modelId,
        };
        db.prepare(
          "INSERT OR IGNORE INTO ai_workbook_analyses (" +
          "id, business_id, created_by_user_id, source_name, source_sha256, " +
          "evidence_json, interpretation_json, provider_name, model_id, created_at_iso" +
          ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).run(
          analysisId, session.businessId, session.userId, cleanName, sourceHash,
          JSON.stringify(analyzed.evidence), JSON.stringify(analyzed.interpretation),
          analyzed.providerName, analyzed.modelId, createdAtIso
        );

                appendAuditLog({
          businessId: session.businessId,
          userId: session.userId,
          userName: session.name,
          userRole: session.role,
          action: 'تحلیل ساختار Workbook با هوش مصنوعی',
          targetType: 'ai_workbook_analysis',
          targetId: analysisId,
          summary: 'ساختار ' + cleanName + ' تحلیل شد؛ ' +
            analyzed.evidence.sheetCount + ' شیت و ' + analyzed.evidence.estimatedDataRows +
            ' ردیف شناسایی شد. فایل اصلی ذخیره نشد.',
        });
        res.status(prior ? 200 : 201).json({ ...result, duplicateAnalysis: Boolean(prior) });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'تحلیل Workbook ناموفق بود.',
        });
      }
    }
  );

  app.post(
    '/api/ai/workbooks/rows-preview',
    requireAuth,
    requireRole(['owner', 'accountant']),
    previewLimiter,
    (req: AuthenticatedRequest, res) => {
      const { workbookDataUrl, sourceName, sheetName, regionId, maxRows, expectedSha256 } = req.body ?? {};
      if (typeof workbookDataUrl !== 'string' || workbookDataUrl.length > 13_000_000) {
        res.status(413).json({ error: 'فایل Excel معتبر نیست یا از سقف حجم مجاز بیشتر است.' });
        return;
      }
      if (typeof sourceName !== 'string' || !/\.xlsx$/i.test(sourceName.trim())) {
        res.status(400).json({ error: 'فعلاً فقط فایل Excel با فرمت XLSX قابل تحلیل است.' });
        return;
      }
      if (typeof sheetName !== 'string' || !sheetName.trim() || typeof regionId !== 'string' || !regionId.trim()) {
        res.status(400).json({ error: 'شیت و ناحیه جدول برای پیش‌نمایش باید مشخص شوند.' });
        return;
      }
      if (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
        res.status(400).json({ error: 'برای تطبیق پیش‌نمایش با فایل تحلیل‌شده، شناسه معتبر فایل لازم است.' });
        return;
      }
      const match = workbookDataUrl.match(/^data:application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'ساختار فایل ارسالی معتبر نیست؛ فایل XLSX را دوباره انتخاب کنید.' });
        return;
      }

      try {
        const buffer = Buffer.from(match[1], 'base64');
        if (buffer.length < 100 || buffer.length > 9 * 1024 * 1024) {
          res.status(413).json({ error: 'حجم فایل XLSX باید کمتر از ۹ مگابایت باشد.' });
          return;
        }
        if (buffer.readUInt32LE(0) !== 0x04034b50) {
          res.status(400).json({ error: 'فایل انتخاب‌شده یک Workbook استاندارد XLSX نیست.' });
          return;
        }
        const cleanName = sourceName.replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(0, 180);
        const preview = extractWorkbookRegionRows(
          buffer,
          cleanName,
          sheetName.trim(),
          regionId.trim(),
          Number(maxRows ?? 25)
        );
        if (preview.source.sha256 !== expectedSha256.toLowerCase()) {
          res.status(409).json({ error: 'فایل انتخاب‌شده با نسخه‌ای که تحلیل شده یکسان نیست؛ فایل را دوباره تحلیل کنید.' });
          return;
        }
        const session = req.session!;
        appendAuditLog({
          businessId: session.businessId,
          userId: session.userId,
          userName: session.name,
          userRole: session.role,
          action: 'مشاهده پیش‌نمایش ردیف‌های Workbook',
          targetType: 'ai_workbook_row_preview',
          targetId: preview.source.sha256 + ':' + sheetName.trim() + ':' + regionId.trim(),
          summary: 'پیش‌نمایش ' + preview.returnedRows + ' ردیف از ' + preview.totalDataRows +
            ' ردیف فایل ' + cleanName + '، شیت ' + sheetName.trim() + '، ناحیه ' + regionId.trim(),
        });
        res.json(preview);
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'پیش‌نمایش ردیف‌های Excel ناموفق بود.',
        });
      }
    }
  );

  app.post(
    '/api/ai/workbooks/rows-stage',
    requireAuth,
    requireRole(['owner', 'accountant']),
    stageLimiter,
    (req: AuthenticatedRequest, res) => {
      const session = req.session!;
      const {
        workbookDataUrl, sourceName, sheetName, regionId, expectedSha256,
        kind, mapping, partyType, amountUnit, idempotencyKey,
      } = req.body ?? {};
      if (typeof workbookDataUrl !== 'string' || workbookDataUrl.length > 13_000_000) {
        res.status(413).json({ error: 'فایل Excel معتبر نیست یا از سقف حجم مجاز بیشتر است.' });
        return;
      }
      if (typeof sourceName !== 'string' || !/\\.xlsx$/i.test(sourceName.trim())) {
        res.status(400).json({ error: 'فعلاً فقط فایل Excel با فرمت XLSX قابل آماده‌سازی است.' });
        return;
      }
      if (typeof sheetName !== 'string' || !sheetName.trim() || typeof regionId !== 'string' || !regionId.trim()) {
        res.status(400).json({ error: 'شیت و ناحیه جدول برای ورود باید مشخص شوند.' });
        return;
      }
      if (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
        res.status(400).json({ error: 'شناسه فایل تحلیل‌شده برای تطبیق منبع معتبر نیست.' });
        return;
      }
      if (kind !== 'parties' && kind !== 'products') {
        res.status(400).json({ error: 'در این مرحله فقط ورود طرف‌حساب‌ها و کالاها پشتیبانی می‌شود.' });
        return;
      }
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
        res.status(400).json({ error: 'نگاشت ستون‌های فایل باید مشخص شود.' });
        return;
      }

      const map = mapping as Record<string, unknown>;
      const fieldNames = kind === 'parties'
        ? ['nameColumn', 'phoneColumn', 'nationalIdColumn']
        : ['nameColumn', 'skuColumn', 'unitColumn', 'unitPriceColumn', 'costPriceColumn', 'stockQtyColumn'];
      const selectedColumns: string[] = [];
      for (const field of fieldNames) {
        const value = map[field];
        if (value === undefined || value === null || value === '') continue;
        if (typeof value !== 'string' || !/^[A-Z]{1,3}$/.test(value)) {
          res.status(400).json({ error: 'یکی از ستون‌های انتخاب‌شده معتبر نیست.' });
          return;
        }
        selectedColumns.push(value);
      }
      if (typeof map.nameColumn !== 'string' || !/^[A-Z]{1,3}$/.test(map.nameColumn)) {
        res.status(400).json({ error: 'ستون نام الزامی است.' });
        return;
      }
      if (new Set(selectedColumns).size !== selectedColumns.length) {
        res.status(400).json({ error: 'هر ستون فقط یک‌بار می‌تواند به فیلد مقصد نگاشت شود.' });
        return;
      }
      if (kind === 'parties' && partyType !== 'customer' && partyType !== 'supplier' && partyType !== 'both') {
        res.status(400).json({ error: 'نوع طرف‌حساب باید مشخص باشد.' });
        return;
      }
      if (kind === 'products' && (
        typeof map.unitPriceColumn !== 'string' || !/^[A-Z]{1,3}$/.test(map.unitPriceColumn) ||
        (amountUnit !== 'rial' && amountUnit !== 'toman')
      )) {
        res.status(400).json({ error: 'ستون قیمت و واحد آن (ریال یا تومان) الزامی است.' });
        return;
      }

      const match = workbookDataUrl.match(/^data:application\\/vnd\\.openxmlformats-officedocument\\.spreadsheetml\\.sheet;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'ساختار فایل ارسالی معتبر نیست؛ فایل XLSX را دوباره انتخاب کنید.' });
        return;
      }

      try {
        const buffer = Buffer.from(match[1], 'base64');
        if (buffer.length < 100 || buffer.length > 9 * 1024 * 1024) {
          res.status(413).json({ error: 'حجم فایل XLSX باید کمتر از ۹ مگابایت باشد.' });
          return;
        }
        if (buffer.readUInt32LE(0) !== 0x04034b50) {
          res.status(400).json({ error: 'فایل انتخاب‌شده یک Workbook استاندارد XLSX نیست.' });
          return;
        }
        const cleanName = sourceName.replace(/[\\\\/\\u0000-\\u001f]/g, '_').trim().slice(0, 180);
        const extracted = extractWorkbookRegionRows(buffer, cleanName, sheetName.trim(), regionId.trim(), 5_000);
        if (extracted.source.sha256 !== expectedSha256.toLowerCase()) {
          res.status(409).json({ error: 'فایل انتخاب‌شده با نسخه تحلیل‌شده یکسان نیست؛ ابتدا فایل را دوباره تحلیل کنید.' });
          return;
        }
        if (extracted.truncated || extracted.totalDataRows > 5_000) {
          res.status(413).json({ error: 'این جدول بیش از ۵۰۰۰ ردیف دارد. برای جلوگیری از ورود ناقص، آن را به بخش‌های کوچک‌تر تقسیم کنید.' });
          return;
        }
        if (extracted.rows.length === 0) {
          res.status(400).json({ error: 'در ناحیه انتخاب‌شده ردیف داده‌ای برای آماده‌سازی پیدا نشد.' });
          return;
        }
        const availableColumns = new Set(extracted.source.columns.map((column) => column.column));
        if (selectedColumns.some((column) => !availableColumns.has(column))) {
          res.status(400).json({ error: 'یکی از ستون‌های انتخابی متعلق به این ناحیه جدول نیست.' });
          return;
        }

        const rows: Array<Record<string, unknown>> = [];
        const rowMetadata = [];
        for (const row of extracted.rows) {
          const cells = new Map(row.cells.map((cell) => [cell.column, cell]));
          const read = (column: unknown): string => typeof column === 'string' ? (cells.get(column)?.value ?? '').trim() : '';
          const sourceErrors: string[] = [];
          for (const column of selectedColumns) {
            const cell = cells.get(column);
            if (cell?.isError) sourceErrors.push('ستون ' + column + ' دارای خطای سلول است و باید دستی بررسی شود.');
            if (cell?.isFormula) sourceErrors.push('ستون ' + column + ' از فرمول می‌آید و برای جلوگیری از ورود مقدار cache، باید دستی بررسی شود.');
          }

          if (kind === 'parties') {
            rows.push({
              name: read(map.nameColumn),
              phone: read(map.phoneColumn),
              nationalOrEconomicId: read(map.nationalIdColumn),
              type: partyType,
            });
          } else {
            const price = read(map.unitPriceColumn);
            const cost = read(map.costPriceColumn);
            rows.push({
              name: read(map.nameColumn),
              sku: read(map.skuColumn),
              unit: read(map.unitColumn),
              unitPriceRial: workbookAmountToRial(price, amountUnit as 'rial' | 'toman'),
              costPriceRial: cost ? workbookAmountToRial(cost, amountUnit as 'rial' | 'toman') : '',
              stockQty: read(map.stockQtyColumn),
            });
          }

          rowMetadata.push({
            sourceLocator: row.sourceLocator,
            confidence: {
              mappingMethod: 'user-confirmed',
              mappingConfidence: 1,
              fileSha256: extracted.source.sha256,
              sheetName: extracted.source.sheetName,
              regionId: extracted.source.regionId,
              sourceRowNumber: row.sourceRowNumber,
            },
            warnings: row.warnings,
            errors: sourceErrors,
          });
        }

        const idempotency = req.header('Idempotency-Key') || (typeof idempotencyKey === 'string' ? idempotencyKey : undefined);
        const result = executeIdempotentMutation(db, {
          businessId: session.businessId,
          idempotencyKey: idempotency,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: (() => {
              const staged = stageOnboardingImportTx(db, {
                userId: session.userId,
                businessId: session.businessId,
                name: session.name,
                role: session.role,
              }, {
                kind,
                rows,
                rowMetadata,
                sourceName: cleanName,
                sourceFormat: 'xlsx-region',
              });
              return {
                ...staged,
                previewRows: staged.previewRows.slice(0, 50),
                previewRowsTruncated: staged.previewRows.length > 50,
              };
            })(),
          }),
        });
        res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'آماده‌سازی ورود از Workbook ناموفق بود.',
        });
      }
    }
  );

  app.get(
    '/api/ai/workbooks',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const session = req.session!;
      const rows = db.prepare(
        "SELECT id, source_name, source_sha256, evidence_json, interpretation_json, " +
        "provider_name, model_id, created_at_iso FROM ai_workbook_analyses " +
        "WHERE business_id = ? AND created_by_user_id = ? ORDER BY created_at_iso DESC LIMIT 20"
      ).all(session.businessId, session.userId) as Array<{
        id: string; source_name: string; source_sha256: string; evidence_json: string;
        interpretation_json: string; provider_name: string; model_id: string; created_at_iso: string;
      }>;
      res.json({
        documents: rows.map((row) => ({
          analysisId: row.id,
          sourceName: row.source_name,
          sourceSha256: row.source_sha256,
          evidence: JSON.parse(row.evidence_json),
          interpretation: JSON.parse(row.interpretation_json),
          providerName: row.provider_name,
          modelId: row.model_id,
          createdAtIso: row.created_at_iso,
        })),
      });
    }
  );
}
