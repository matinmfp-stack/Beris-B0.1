import crypto from 'node:crypto';
import type { Express } from 'express';
import {
  ACCOUNT_NAMES,
  assertJournalBalanced,
  assertPeriodNotLocked,
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
} from '../../src/engine/accounting.ts';
import {
  findExpiringBatches,
  traceBatchRecallImpact,
} from '../../src/engine/inventory.ts';
import { addDaysIso, todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman, roundHalfUp } from '../../src/engine/money.ts';
import { toPersianDigits } from '../../src/engine/persian.ts';
import type {
  AccountCode,
  AiMemoryItem,
  AppLanguage,
  AutomationRule,
  EmployeeRecord,
  FixedAssetRecord,
  InstitutionalContract,
  InvoiceRecord,
  JournalEntry,
  JournalLine,
  LoanObligation,
  PaymentPromise,
  ProductBatch,
  Warehouse,
} from '../../src/engine/types.ts';
import {
  generateMorningBriefing,
  runBusinessAgent,
  scanBusinessAnomalies,
} from '../ai/agent.ts';
import { isGeminiConfigured } from '../ai/config.ts';
import { synthesizeBriefAudio } from '../ai/provider.ts';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth.ts';
import { appendAuditLog, db, getBusinessById, getInternalBusinessSnapshot, insertAuditLogRow } from '../db.ts';
import { createRateLimiter } from '../middleware/security.ts';
import { convertDocumentToInvoiceTx, HttpServiceError } from '../services/invoiceLifecycleService.ts';
import { executeIdempotentMutation, runInTransaction } from '../services/transaction.ts';
import { recordAutomationMissionTx } from '../services/workCenterService.ts';
import { getUserScopedWorkspaceSnapshot } from '../services/workspaceScopeService.ts';

const aiAgentLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: 'تعداد درخواست‌های دستیار هوشمند زیاد است. لطفاً کمی صبر کنید.',
  db,
  bucketPrefix: 'ai_agent',
});

export function registerExtensionRoutes(app: Express): void {
  // 1. Morning Executive Briefing & Proactive Anomalies (role-scoped, never leaks cash/profit to warehouse)
  app.get('/api/ai/briefing', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    let snapshot;
    try {
      snapshot = getUserScopedWorkspaceSnapshot(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        { includeWorkTasks: false }
      );
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }
    const lang: AppLanguage = req.query.lang === 'en' ? 'en' : snapshot.business.settings.language ?? 'fa';
    const rawBriefing = generateMorningBriefing(snapshot, todayIsoDate(), lang);
    const effectiveRole = snapshot.activeUserPolicy?.role ?? s.role;
    const isWarehouseOnly = effectiveRole === 'warehouse' || s.role === 'warehouse';
    const isSalesOnly = effectiveRole === 'sales' || s.role === 'salesperson';
    const canSeeFullFinancials = !isWarehouseOnly && !isSalesOnly;

    const filteredBullets = isWarehouseOnly
      ? [
          lang === 'en'
            ? `${rawBriefing.metrics.pendingReviewsCount} scanned documents awaiting review, ${rawBriefing.metrics.lowStockCount} items below reorder point, ${rawBriefing.metrics.expiringBatchesCount} expiring batches.`
            : `${toPersianDigits(rawBriefing.metrics.pendingReviewsCount)} مورد در صف تأیید عکس، ${toPersianDigits(rawBriefing.metrics.lowStockCount)} قلم نیاز به سفارش و ${toPersianDigits(rawBriefing.metrics.expiringBatchesCount)} بچ نزدیک انقضا.`,
        ]
      : isSalesOnly
        ? rawBriefing.summaryBullets.filter((b) => !/سود عملیاتی|Operating profit/i.test(b))
        : rawBriefing.summaryBullets;

    const filteredAnomalies = isWarehouseOnly
      ? rawBriefing.anomalies.filter((a) => a.category === 'stock' || a.category === 'expiry')
      : rawBriefing.anomalies;

    const filteredPriorityActions = isWarehouseOnly
      ? rawBriefing.priorityActions.filter(
          (a) => a.targetSubTab === 'inventory' || a.targetSubTab === 'review'
        )
      : rawBriefing.priorityActions;

    res.json({
      briefing: {
        ...rawBriefing,
        summaryBullets: filteredBullets,
        anomalies: filteredAnomalies,
        priorityActions: filteredPriorityActions,
        metrics: {
          ...rawBriefing.metrics,
          totalLiquidRial: canSeeFullFinancials ? rawBriefing.metrics.totalLiquidRial : null,
          operatingProfitRial: canSeeFullFinancials ? rawBriefing.metrics.operatingProfitRial : null,
          receivables7dRial: isWarehouseOnly ? null : rawBriefing.metrics.receivables7dRial,
          payables7dRial: canSeeFullFinancials ? rawBriefing.metrics.payables7dRial : null,
        },
        generatedAtIso: new Date().toISOString(),
        dataScope: isWarehouseOnly ? 'warehouse' : isSalesOnly ? 'sales' : 'full',
        source: 'deterministic_engine',
      },
    });
  });

  // 2. Multi-Tool Conversational AI Agent
  app.post('/api/ai/agent', requireAuth, aiAgentLimiter, async (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { question, history, providerMode, lang } = req.body ?? {};
    if (!question || String(question).trim().length < 2) {
      res.status(400).json({ error: 'سؤال یا دستور خود را بنویسید.' });
      return;
    }

    let snapshot;
    try {
      snapshot = getUserScopedWorkspaceSnapshot(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        { includeWorkTasks: false }
      );
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }

    const result = await runBusinessAgent({
      question: String(question),
      history: Array.isArray(history) ? history : [],
      snapshot,
      session: { userId: s.userId, role: s.role },
      providerMode: providerMode === 'local' ? 'local' : undefined,
      lang: lang === 'en' ? 'en' : snapshot.business.settings.language ?? 'fa',
    });

    res.json({ agent: result });
  });

  // 3. Editable Tenant-Isolated Business Memory
  app.post(
    '/api/ai/memories',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { title, content, scope = 'business' } = req.body ?? {};
      if (!title || !content) {
        res.status(400).json({ error: 'عنوان و محتوای یادداشت حافظه الزامی است.' });
        return;
      }

      const validScopes = new Set(['business', 'pricing', 'inventory', 'customer', 'policy']);
      const cleanScope: AiMemoryItem['scope'] = validScopes.has(String(scope))
        ? (String(scope) as AiMemoryItem['scope'])
        : 'business';

      const memory: AiMemoryItem = {
        id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        businessId: s.businessId,
        scope: cleanScope,
        title: String(title).trim().slice(0, 80),
        content: String(content).trim().slice(0, 600),
        source: 'user',
        createdBy: s.userId,
        updatedAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO ai_memories (id, business_id, scope, title, content, source, created_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        memory.id,
        memory.businessId,
        memory.scope,
        memory.title,
        memory.content,
        memory.source,
        memory.createdBy,
        memory.updatedAt
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت حافظه کسب‌وکار',
        targetType: 'ai_memory',
        targetId: memory.id,
        summary: `افزودن حافظه: ${memory.title}`,
      });

      res.json({ memory });
    }
  );

  app.delete(
    '/api/ai/memories/:id',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      db.prepare('DELETE FROM ai_memories WHERE id = ? AND business_id = ?').run(String(req.params.id), s.businessId);
      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'حذف حافظه کسب‌وکار',
        targetType: 'ai_memory',
        targetId: String(req.params.id),
        summary: 'حذف یک قانون از حافظه دستیار',
      });
      res.json({ ok: true });
    }
  );

  // 4. Natural Language Automations
  app.post(
    '/api/automations',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { promptText, title } = req.body ?? {};
      if (!promptText || String(promptText).trim().length < 4) {
        res.status(400).json({ error: 'توضیح قانون اتوماسیون را وارد کنید.' });
        return;
      }

      const txt = String(promptText).trim();
      const lower = txt.toLowerCase();
      let triggerType: AutomationRule['triggerType'] = 'daily_briefing';
      let actionSummary = 'تولید گزارش خلاصه مدیریتی و شناسایی اولویت‌ها';
      if (txt.includes('معوق') || txt.includes('بده') || lower.includes('overdue')) {
        triggerType = 'overdue_check';
        actionSummary = 'شناسایی مشتریان با تأخیر سررسید و آماده‌سازی لیست پیگیری';
      } else if (txt.includes('انقضا') || txt.includes('بچ') || lower.includes('expir')) {
        triggerType = 'expiry_watch';
        actionSummary = 'بررسی لات‌های نزدیک به انقضا و پیشنهاد خروج FEFO';
      } else if (txt.includes('موجودی') || txt.includes('انبار') || lower.includes('stock')) {
        triggerType = 'low_stock';
        actionSummary = 'بررسی کالاهای زیر نقطه سفارش و پیشنهاد خرید';
      }

      const rule: AutomationRule = {
        id: `auto_${Date.now()}`,
        businessId: s.businessId,
        title: String(title || txt.slice(0, 46)).trim(),
        promptText: txt,
        triggerType,
        actionSummary,
        enabled: true,
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO automations (id, business_id, title, prompt_text, trigger_type, action_summary, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(rule.id, rule.businessId, rule.title, rule.promptText, rule.triggerType, rule.actionSummary, rule.createdAt);

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ساخت اتوماسیون هوشمند',
        targetType: 'automation',
        targetId: rule.id,
        summary: `اتوماسیون «${rule.title}» فعال شد`,
      });

      res.json({ automation: rule });
    }
  );

  app.post('/api/automations/:id/run', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const row = db
      .prepare('SELECT * FROM automations WHERE id = ? AND business_id = ?')
      .get(String(req.params.id), s.businessId) as
      | { id: string; trigger_type: AutomationRule['triggerType']; title: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'اتوماسیون یافت نشد.' });
      return;
    }

    let snapshot;
    try {
      snapshot = getUserScopedWorkspaceSnapshot(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        { includeWorkTasks: false }
      );
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }
    const today = todayIsoDate();
    let resultSummary = '';

    if (row.trigger_type === 'expiry_watch') {
      const expiring = findExpiringBatches(snapshot.batches, snapshot.products, snapshot.warehouses, today, 60);
      resultSummary =
        expiring.length === 0
          ? 'هیچ بچی در ۶۰ روز آینده منقضی نمی‌شود.'
          : `${expiring.length} بچ نیازمند توجه (اولویت اول: ${expiring[0].productName} - ${expiring[0].batch.lotNumber}).`;
    } else if (row.trigger_type === 'low_stock') {
      const low = snapshot.products.filter((p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold));
      resultSummary =
        low.length === 0 ? 'موجودی تمام کالاها کافی است.' : `${low.length} قلم زیر نقطه سفارش: ${low.map((p) => p.name).slice(0, 3).join('، ')}.`;
    } else {
      const anomalies = scanBusinessAnomalies(snapshot, today);
      resultSummary =
        anomalies.length === 0
          ? 'همه شاخص‌ها در وضعیت عادی هستند.'
          : `${anomalies.length} مورد شناسایی شد (${anomalies[0].title}).`;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE automations SET last_run_at = ?, last_result_summary = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      resultSummary,
      row.id,
      s.businessId
    );
    try {
      recordAutomationMissionTx(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        row.id,
        resultSummary,
        'completed'
      );
    } catch {
      // Non-blocking mission log
    }

    res.json({ ok: true, lastRunAt: nowIso, lastResultSummary: resultSummary });
  });

  app.post('/api/automations/:id/toggle', requireAuth, requireRole(['owner', 'accountant']), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const row = db
      .prepare('SELECT enabled FROM automations WHERE id = ? AND business_id = ?')
      .get(String(req.params.id), s.businessId) as { enabled: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'اتوماسیون یافت نشد.' });
      return;
    }
    const next = row.enabled === 1 ? 0 : 1;
    db.prepare('UPDATE automations SET enabled = ? WHERE id = ? AND business_id = ?').run(
      next,
      String(req.params.id),
      s.businessId
    );
    res.json({ ok: true, enabled: next === 1 });
  });

  // 5. Warehouses, Batch/FEFO, Transfers & Recall Traceability
  app.post(
    '/api/warehouses',
    requireAuth,
    requireRole(['owner', 'warehouse', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { name, code, location = '' } = req.body ?? {};
      if (!name) {
        res.status(400).json({ error: 'نام انبار الزامی است.' });
        return;
      }
      const wh: Warehouse = {
        id: `wh_${Date.now()}`,
        businessId: s.businessId,
        name: String(name).trim(),
        code: String(code || `WH-${Math.floor(10 + Math.random() * 89)}`).trim(),
        location: String(location).trim(),
        isDefault: false,
        createdAt: new Date().toISOString(),
      };
      db.prepare(
        `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      ).run(wh.id, wh.businessId, wh.name, wh.code, wh.location, wh.createdAt);
      res.json({ warehouse: wh });
    }
  );

  app.post(
    '/api/inventory/batches',
    requireAuth,
    requireRole(['owner', 'warehouse', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { productId, warehouseId, lotNumber, mfgDateIso, expiryDateIso, qty, costPriceRial, supplierId } =
        req.body ?? {};
      const qtyInt = Number(qty);
      if (!productId || !warehouseId || !lotNumber || !expiryDateIso || !Number.isSafeInteger(qtyInt) || qtyInt <= 0) {
        res.status(400).json({ error: 'اطلاعات بچ (کالا، انبار، شماره لات، تاریخ انقضا و تعداد صحیح) کامل نیست.' });
        return;
      }

      try {
        const batch = runInTransaction(db, () => {
          const prod = db
            .prepare('SELECT id, name, stock_qty, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
            .get(String(productId), s.businessId) as
            | { id: string; name: string; stock_qty: number; cost_price_rial: number }
            | undefined;
          if (!prod) {
            throw new HttpServiceError(404, 'کالا یافت نشد.');
          }

          const nowIso = new Date().toISOString();
          const unitCost =
            Number.isSafeInteger(Number(costPriceRial)) && Number(costPriceRial) >= 0
              ? Number(costPriceRial)
              : prod.cost_price_rial;
          const batchObj: ProductBatch = {
            id: `bat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            businessId: s.businessId,
            productId: prod.id,
            warehouseId: String(warehouseId),
            lotNumber: String(lotNumber).trim(),
            mfgDateIso: String(mfgDateIso || todayIsoDate()),
            expiryDateIso: String(expiryDateIso),
            qtyOnHand: qtyInt,
            costPriceRial: unitCost,
            supplierId: supplierId ? String(supplierId) : undefined,
            recallStatus: 'active',
            createdAt: nowIso,
          };

          db.prepare(
            `INSERT INTO product_batches (id, business_id, product_id, warehouse_id, lot_number, mfg_date_iso, expiry_date_iso, qty_on_hand, cost_price_rial, supplier_id, recall_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
          ).run(
            batchObj.id,
            batchObj.businessId,
            batchObj.productId,
            batchObj.warehouseId,
            batchObj.lotNumber,
            batchObj.mfgDateIso,
            batchObj.expiryDateIso,
            batchObj.qtyOnHand,
            batchObj.costPriceRial,
            batchObj.supplierId ?? null,
            batchObj.createdAt
          );

          db.prepare(
            `INSERT INTO stock_valuation_layers (
              id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
              unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
            ) VALUES (?, ?, ?, ?, ?, 'purchase', ?, ?, ?, ?, ?, ?)`
          ).run(
            `svl_bat_${batchObj.id}`,
            s.businessId,
            prod.id,
            batchObj.warehouseId,
            batchObj.id,
            batchObj.id,
            unitCost,
            qtyInt,
            qtyInt,
            todayIsoDate(),
            nowIso
          );

          const layerStats = db
            .prepare(
              'SELECT COALESCE(SUM(remaining_qty), 0) as qty, COALESCE(SUM(remaining_qty * unit_cost_rial), 0) as val FROM stock_valuation_layers WHERE business_id = ? AND product_id = ? AND remaining_qty > 0'
            )
            .get(s.businessId, prod.id) as { qty: number; val: number };
          const nextCostPrice = layerStats.qty > 0 ? roundHalfUp(layerStats.val, layerStats.qty) : unitCost;

          db.prepare(
            'UPDATE products SET stock_qty = stock_qty + ?, cost_price_rial = ?, track_batches = 1, updated_at = ? WHERE id = ? AND business_id = ?'
          ).run(qtyInt, nextCostPrice, nowIso, prod.id, s.businessId);

          db.prepare(
            `INSERT INTO inventory_movements (id, business_id, product_id, warehouse_id, batch_id, movement_type, qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, 'purchase_receipt', ?, ?, 'batch_receipt', ?, ?, ?, ?)`
          ).run(
            `mov_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            s.businessId,
            prod.id,
            batchObj.warehouseId,
            batchObj.id,
            qtyInt,
            unitCost,
            batchObj.id,
            `ثبت رسید بچ ${batchObj.lotNumber}`,
            s.userId,
            nowIso
          );

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: 'ورود بچ کالا به انبار',
            targetType: 'batch',
            targetId: batchObj.id,
            summary: `ورود ${qtyInt} واحد ${prod.name} (لات ${batchObj.lotNumber})`,
            afterJson: JSON.stringify(batchObj),
          });

          return batchObj;
        });

        res.json({ batch });
      } catch (err) {
        if (err instanceof HttpServiceError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت بچ کالا.' });
      }
    }
  );

  app.post(
    '/api/inventory/transfer',
    requireAuth,
    requireRole(['owner', 'warehouse', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { productId, fromWarehouseId, toWarehouseId, qty, notes = '' } = req.body ?? {};
      const qtyInt = Number(qty);
      if (!productId || !fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId || !Number.isSafeInteger(qtyInt) || qtyInt <= 0) {
        res.status(400).json({ error: 'انبار مبدأ، مقصد، کالا و تعداد معتبر لازم است.' });
        return;
      }

      try {
        const result = runInTransaction(db, () => {
          const prod = db
            .prepare('SELECT id, name, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
            .get(String(productId), s.businessId) as { id: string; name: string; cost_price_rial: number } | undefined;
          if (!prod) {
            throw new HttpServiceError(404, 'کالا یافت نشد.');
          }

          const nowIso = new Date().toISOString();
          const refId = `trf_${Date.now()}`;
          const insertMov = db.prepare(
            `INSERT INTO inventory_movements (id, business_id, product_id, warehouse_id, batch_id, movement_type, qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at)
             VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 'transfer', ?, ?, ?, ?)`
          );
          insertMov.run(
            `mov_out_${Date.now()}`,
            s.businessId,
            prod.id,
            String(fromWarehouseId),
            'transfer_out',
            -qtyInt,
            prod.cost_price_rial,
            refId,
            `انتقال خروجی: ${notes}`,
            s.userId,
            nowIso
          );
          insertMov.run(
            `mov_in_${Date.now() + 1}`,
            s.businessId,
            prod.id,
            String(toWarehouseId),
            'transfer_in',
            qtyInt,
            prod.cost_price_rial,
            refId,
            `انتقال ورودی: ${notes}`,
            s.userId,
            nowIso
          );

          const srcBatches = db
            .prepare(
              "SELECT * FROM product_batches WHERE business_id = ? AND product_id = ? AND warehouse_id = ? AND recall_status = 'active' AND qty_on_hand > 0 ORDER BY expiry_date_iso ASC"
            )
            .all(s.businessId, prod.id, String(fromWarehouseId)) as Array<{
            id: string;
            qty_on_hand: number;
          }>;
          let rem = qtyInt;
          for (const b of srcBatches) {
            if (rem <= 0) break;
            const move = Math.min(rem, b.qty_on_hand);
            if (move === b.qty_on_hand) {
              db.prepare('UPDATE product_batches SET warehouse_id = ? WHERE id = ?').run(String(toWarehouseId), b.id);
            } else {
              db.prepare('UPDATE product_batches SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(move, b.id);
            }
            rem -= move;
          }

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: 'انتقال بین انبارها',
            targetType: 'product',
            targetId: prod.id,
            summary: `انتقال ${qtyInt} عدد ${prod.name}`,
          });

          return { ok: true, referenceId: refId };
        });

        res.json(result);
      } catch (err) {
        if (err instanceof HttpServiceError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در انتقال بین انبارها.' });
      }
    }
  );

  app.post(
    '/api/inventory/batches/:id/recall',
    requireAuth,
    requireRole(['owner', 'warehouse', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { status = 'recalled', reason = 'فراخوان کیفی / قرنطینه' } = req.body ?? {};
      const nextStatus = status === 'active' || status === 'quarantined' ? status : 'recalled';

      db.prepare('UPDATE product_batches SET recall_status = ?, recall_notes = ? WHERE id = ? AND business_id = ?').run(
        nextStatus,
        String(reason),
        String(req.params.id),
        s.businessId
      );

      const snapshot = getInternalBusinessSnapshot(s.businessId)!;
      const batch = snapshot.batches.find((b) => b.id === String(req.params.id));
      if (!batch) {
        res.status(404).json({ error: 'بچ یافت نشد.' });
        return;
      }
      const trace = traceBatchRecallImpact(batch, snapshot.products, snapshot.invoices);

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'فراخوان / قرنطینه بچ',
        targetType: 'batch',
        targetId: batch.id,
        summary: `تغییر وضعیت لات ${batch.lotNumber} به ${nextStatus} (${trace.affectedInvoices.length} فاکتور متأثر)`,
      });

      res.json({ batch, trace });
    }
  );

  // 6. Institutional Contracts (Medical Hospitals / Clinics / Enterprise Buyers)
  app.post(
    '/api/contracts',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { partyId, title, discountBps = 0, paymentTermsDays = 30, startDateIso, endDateIso, notes = '' } = req.body ?? {};
      const party = db
        .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
        .get(String(partyId), s.businessId) as { id: string; name: string } | undefined;
      if (!party || !title) {
        res.status(400).json({ error: 'طرف‌حساب و عنوان قرارداد الزامی است.' });
        return;
      }

      const contract: InstitutionalContract = {
        id: `ctr_${Date.now()}`,
        businessId: s.businessId,
        partyId: party.id,
        partyName: party.name,
        title: String(title).trim(),
        discountBps: Math.max(0, Math.min(5000, Number(discountBps) || 0)),
        paymentTermsDays: Math.max(0, Number(paymentTermsDays) || 30),
        startDateIso: String(startDateIso || todayIsoDate()),
        endDateIso: String(endDateIso || todayIsoDate()),
        status: 'active',
        notes: String(notes),
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO institutional_contracts (id, business_id, party_id, party_name, title, discount_bps, payment_terms_days, start_date_iso, end_date_iso, status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(
        contract.id,
        contract.businessId,
        contract.partyId,
        contract.partyName,
        contract.title,
        contract.discountBps,
        contract.paymentTermsDays,
        contract.startDateIso,
        contract.endDateIso,
        contract.notes ?? '',
        contract.createdAt
      );

      db.prepare(
        'UPDATE parties SET pricing_tier = ?, contract_discount_bps = ? WHERE id = ? AND business_id = ?'
      ).run('institutional', contract.discountBps, party.id, s.businessId);

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت قرارداد سازمانی',
        targetType: 'contract',
        targetId: contract.id,
        summary: `قرارداد «${contract.title}» با ${party.name}`,
      });

      res.json({ contract });
    }
  );

  // 7. Convert Quotation / Proforma / Order to Confirmed Invoice (Atomic + Idempotent + FEFO + COGS)
  app.post(
    '/api/invoices/:id/convert',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 200,
            body: convertDocumentToInvoiceTx(db, {
              actor: { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
              sourceInvoiceId: String(req.params.id),
            }),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        if (err instanceof HttpServiceError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تبدیل پیش‌فاکتور.' });
      }
    }
  );

  // 8. Manual Balanced Double-Entry Journal Entry (Accountant / Owner Pro Mode)
  app.post(
    '/api/journal/manual',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const biz = getBusinessById(s.businessId);
      if (!biz) {
        res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
        return;
      }

      const { dateIso = todayIsoDate(), description, lines } = req.body ?? {};
      if (!description || String(description).trim().length < 3) {
        res.status(400).json({ error: 'شرح سند حسابداری الزامی است.' });
        return;
      }
      if (!Array.isArray(lines) || lines.length < 2) {
        res.status(400).json({ error: 'سند حسابداری باید حداقل دو ردیف بدهکار و بستانکار داشته باشد.' });
        return;
      }

      try {
        assertPeriodNotLocked(String(dateIso), biz.settings.lockedUntilIso);
        const cleanLines: JournalLine[] = lines.map((l: Record<string, unknown>) => {
          const code = String(l.accountCode) as AccountCode;
          if (!ACCOUNT_NAMES[code]) {
            throw new Error(`کد حساب نامعتبر است: ${code}`);
          }
          const debitRial = Number(l.debitRial) || 0;
          const creditRial = Number(l.creditRial) || 0;
          if (!Number.isSafeInteger(debitRial) || !Number.isSafeInteger(creditRial) || debitRial < 0 || creditRial < 0) {
            throw new Error('مبالغ بدهکار و بستانکار باید عدد صحیح نامنفی (ریال) باشند.');
          }
          if ((debitRial > 0 && creditRial > 0) || (debitRial === 0 && creditRial === 0)) {
            throw new Error('هر ردیف سند باید فقط بدهکار یا فقط بستانکار غیرصفر باشد.');
          }
          return {
            accountCode: code,
            accountName: ACCOUNT_NAMES[code],
            partyId: l.partyId ? String(l.partyId) : undefined,
            debitRial,
            creditRial,
          };
        });

        assertJournalBalanced(cleanLines);

        const nowIso = new Date().toISOString();
        const entry: JournalEntry = {
          id: `jrn_man_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          businessId: s.businessId,
          dateIso: String(dateIso),
          referenceType: 'opening',
          referenceId: `manual_${Date.now()}`,
          description: String(description).trim(),
          lines: cleanLines,
          createdBy: s.userId,
          createdAt: nowIso,
        };

        db.prepare(
          `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
        ).run(
          entry.id,
          entry.businessId,
          entry.dateIso,
          entry.referenceType,
          entry.referenceId,
          entry.description,
          JSON.stringify(entry.lines),
          entry.createdBy,
          entry.createdAt
        );

        const totalDebit = cleanLines.reduce((acc, l) => acc + l.debitRial, 0);
        appendAuditLog({
          businessId: s.businessId,
          userId: s.userId,
          userName: s.name,
          userRole: s.role,
          action: 'ثبت سند دستی تراز',
          targetType: 'journal',
          targetId: entry.id,
          summary: `سند دستی «${entry.description}» به مبلغ ${formatToman(totalDebit)}`,
        });

        res.json({ entry });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت سند حسابداری.' });
      }
    }
  );

  // 9. Payment Promises Tracking
  app.post(
    '/api/checks/promises',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { partyId, checkId, promisedDateIso = todayIsoDate(), amountRial, notes = '' } = req.body ?? {};
      const party = db
        .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
        .get(String(partyId), s.businessId) as { id: string; name: string } | undefined;
      if (!party) {
        res.status(400).json({ error: 'طرف‌حساب انتخاب‌شده یافت نشد.' });
        return;
      }
      const amt = Number(amountRial);
      if (!Number.isSafeInteger(amt) || amt <= 0) {
        res.status(400).json({ error: 'مبلغ قول پرداخت باید عدد صحیح مثبت (ریال) باشد.' });
        return;
      }

      const promise: PaymentPromise = {
        id: `prm_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: s.businessId,
        partyId: party.id,
        partyName: party.name,
        checkId: checkId ? String(checkId) : undefined,
        promisedDateIso: String(promisedDateIso),
        amountRial: amt,
        status: 'open',
        notes: String(notes).trim(),
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO payment_promises (id, business_id, party_id, party_name, check_id, promised_date_iso, amount_rial, status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      ).run(
        promise.id,
        promise.businessId,
        promise.partyId,
        promise.partyName,
        promise.checkId ?? null,
        promise.promisedDateIso,
        promise.amountRial,
        promise.notes ?? '',
        promise.createdAt
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت قول پرداخت',
        targetType: 'promise',
        targetId: promise.id,
        summary: `قول پرداخت ${party.name} به مبلغ ${formatToman(amt)} تا ${promise.promisedDateIso}`,
      });

      res.json({ promise });
    }
  );

  app.post(
    '/api/checks/promises/:id/status',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { status } = req.body ?? {};
      const nextStatus: PaymentPromise['status'] =
        status === 'kept' ? 'kept' : status === 'broken' ? 'broken' : 'open';
      const existing = db
        .prepare('SELECT id, party_name FROM payment_promises WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as { id: string; party_name: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'قول پرداخت یافت نشد.' });
        return;
      }

      db.prepare('UPDATE payment_promises SET status = ? WHERE id = ? AND business_id = ?').run(
        nextStatus,
        existing.id,
        s.businessId
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'به‌روزرسانی قول پرداخت',
        targetType: 'promise',
        targetId: existing.id,
        summary: `تغییر وضعیت قول پرداخت ${existing.party_name} به ${nextStatus}`,
      });

      res.json({ ok: true, status: nextStatus });
    }
  );

  // 10. Mobile Stocktake / Cycle Count
  app.post(
    '/api/inventory/stocktake',
    requireAuth,
    requireRole(['owner', 'warehouse', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { warehouseId, counts, notes = 'انبارگردانی دوره‌ای' } = req.body ?? {};
      if (!Array.isArray(counts) || counts.length === 0) {
        res.status(400).json({ error: 'حداقل یک ردیف شمارش ارسال کنید.' });
        return;
      }

      const snapshot = getInternalBusinessSnapshot(s.businessId);
      if (!snapshot) {
        res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
        return;
      }
      const targetWhId =
        warehouseId && snapshot.warehouses.some((w) => w.id === String(warehouseId))
          ? String(warehouseId)
          : snapshot.warehouses.find((w) => w.isDefault)?.id ?? snapshot.warehouses[0]?.id ?? 'wh_default';

      const nowIso = new Date().toISOString();
      const updatedItems: Array<{ productId: string; name: string; oldQty: number; countedQty: number; delta: number }> = [];

      try {
        runInTransaction(db, () => {
          for (const row of counts) {
            const productId = String(row.productId || '');
            const countedQty = Number(row.countedQty);
            if (!productId || !Number.isSafeInteger(countedQty) || countedQty < 0) {
              throw new Error('تعداد شمارش‌شده باید عدد صحیح نامنفی باشد.');
            }
            const prod = db
              .prepare('SELECT id, name, stock_qty, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
              .get(productId, s.businessId) as
              | { id: string; name: string; stock_qty: number; cost_price_rial: number }
              | undefined;
            if (!prod) continue;

            const delta = countedQty - prod.stock_qty;
            if (delta !== 0) {
              db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
                countedQty,
                nowIso,
                prod.id,
                s.businessId
              );
              db.prepare(
                `INSERT INTO inventory_movements (id, business_id, product_id, warehouse_id, batch_id, movement_type, qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at)
                 VALUES (?, ?, ?, ?, NULL, 'stocktake', ?, ?, 'stocktake', ?, ?, ?, ?)`
              ).run(
                `mov_stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                s.businessId,
                prod.id,
                targetWhId,
                delta,
                prod.cost_price_rial,
                `stk_${Date.now()}`,
                `${String(notes).trim()} (از ${prod.stock_qty} به ${countedQty})`,
                s.userId,
                nowIso
              );
            }
            updatedItems.push({
              productId: prod.id,
              name: prod.name,
              oldQty: prod.stock_qty,
              countedQty,
              delta,
            });
          }
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت انبارگردانی.' });
        return;
      }

      const changedCount = updatedItems.filter((i) => i.delta !== 0).length;
      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت انبارگردانی (شمارش دوره‌ای)',
        targetType: 'inventory',
        targetId: targetWhId,
        summary: `شمارش ${updatedItems.length} کالا (${changedCount} مورد مغایرت اصلاح شد)`,
      });

      res.json({ ok: true, updatedItems });
    }
  );

  // 11. Controlled Duplicate Party Merge (Atomic SQLite Transaction)
  app.post(
    '/api/parties/merge',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { primaryPartyId, duplicatePartyId } = req.body ?? {};
      if (!primaryPartyId || !duplicatePartyId || primaryPartyId === duplicatePartyId) {
        res.status(400).json({ error: 'دو طرف‌حساب متفاوت برای ادغام انتخاب کنید.' });
        return;
      }

      const primary = db
        .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
        .get(String(primaryPartyId), s.businessId) as { id: string; name: string } | undefined;
      const duplicate = db
        .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
        .get(String(duplicatePartyId), s.businessId) as { id: string; name: string } | undefined;

      if (!primary || !duplicate) {
        res.status(404).json({ error: 'یکی از طرف‌حساب‌ها یافت نشد.' });
        return;
      }

      const nowIso = new Date().toISOString();
      try {
        runInTransaction(db, () => {
          const invRows = db
            .prepare('SELECT id, data_json FROM invoices WHERE business_id = ? AND party_id = ?')
            .all(s.businessId, duplicate.id) as Array<{ id: string; data_json: string }>;
          for (const r of invRows) {
            const inv = JSON.parse(r.data_json) as InvoiceRecord;
            inv.partyId = primary.id;
            inv.partyName = primary.name;
            inv.updatedAt = nowIso;
            db.prepare('UPDATE invoices SET party_id = ?, party_name = ?, data_json = ?, updated_at = ? WHERE id = ?').run(
              primary.id,
              primary.name,
              JSON.stringify(inv),
              nowIso,
              r.id
            );
          }

          db.prepare('UPDATE checks SET party_id = ?, party_name = ?, updated_at = ? WHERE business_id = ? AND party_id = ?').run(
            primary.id,
            primary.name,
            nowIso,
            s.businessId,
            duplicate.id
          );
          db.prepare(
            'UPDATE checks SET endorsed_to_party_id = ?, endorsed_to_party_name = ?, updated_at = ? WHERE business_id = ? AND endorsed_to_party_id = ?'
          ).run(primary.id, primary.name, nowIso, s.businessId, duplicate.id);

          db.prepare('UPDATE messages SET party_id = ? WHERE business_id = ? AND party_id = ?').run(
            primary.id,
            s.businessId,
            duplicate.id
          );
          db.prepare('UPDATE institutional_contracts SET party_id = ?, party_name = ? WHERE business_id = ? AND party_id = ?').run(
            primary.id,
            primary.name,
            s.businessId,
            duplicate.id
          );
          db.prepare('UPDATE payment_promises SET party_id = ?, party_name = ? WHERE business_id = ? AND party_id = ?').run(
            primary.id,
            primary.name,
            s.businessId,
            duplicate.id
          );

          const jRows = db
            .prepare('SELECT id, lines_json FROM journal_entries WHERE business_id = ?')
            .all(s.businessId) as Array<{ id: string; lines_json: string }>;
          for (const j of jRows) {
            const lines = JSON.parse(j.lines_json) as JournalLine[];
            let changed = false;
            for (const line of lines) {
              if (line.partyId === duplicate.id) {
                line.partyId = primary.id;
                changed = true;
              }
            }
            if (changed) {
              db.prepare('UPDATE journal_entries SET lines_json = ? WHERE id = ?').run(JSON.stringify(lines), j.id);
            }
          }

          db.prepare('DELETE FROM parties WHERE id = ? AND business_id = ?').run(duplicate.id, s.businessId);
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'خطا در ادغام طرف‌حساب.' });
        return;
      }

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ادغام طرف‌حساب تکراری',
        targetType: 'party',
        targetId: primary.id,
        summary: `ادغام «${duplicate.name}» در پرونده «${primary.name}» با انتقال کامل فاکتورها، چک‌ها و اسناد`,
      });

      res.json({ ok: true, primaryPartyId: primary.id });
    }
  );

  // 12. HR & Payroll (Optional Module)
  app.post(
    '/api/hr/employees',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { fullName, roleTitle = 'کارمند', phone = '', baseSalaryRial, advancesRial = 0, hireDateIso = todayIsoDate() } =
        req.body ?? {};
      if (!fullName || String(fullName).trim().length < 2) {
        res.status(400).json({ error: 'نام و نام خانوادگی همکار الزامی است.' });
        return;
      }
      const salary = Number(baseSalaryRial);
      const advances = Number(advancesRial) || 0;
      if (!Number.isSafeInteger(salary) || salary < 0 || !Number.isSafeInteger(advances) || advances < 0) {
        res.status(400).json({ error: 'مبلغ حقوق و مساعده باید عدد صحیح نامنفی (ریال) باشد.' });
        return;
      }

      const emp: EmployeeRecord = {
        id: `emp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: s.businessId,
        fullName: String(fullName).trim(),
        roleTitle: String(roleTitle).trim(),
        phone: String(phone).trim(),
        baseSalaryRial: salary,
        advancesRial: advances,
        hireDateIso: String(hireDateIso),
        status: 'active',
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO employees (id, business_id, full_name, role_title, phone, base_salary_rial, advances_rial, hire_date_iso, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      ).run(
        emp.id,
        emp.businessId,
        emp.fullName,
        emp.roleTitle,
        emp.phone,
        emp.baseSalaryRial,
        emp.advancesRial,
        emp.hireDateIso,
        emp.createdAt
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت پرونده همکار',
        targetType: 'employee',
        targetId: emp.id,
        summary: `افزودن ${emp.fullName} (${emp.roleTitle}) با حقوق پایه ${formatToman(emp.baseSalaryRial)}`,
      });

      res.json({ employee: emp });
    }
  );

  app.post(
    '/api/hr/payslip-preview',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { employeeId, overtimeRial = 0, bonusRial = 0, deductionRial = 0, applyInsurance7Pct = true } =
        req.body ?? {};

      const emp = db
        .prepare('SELECT * FROM employees WHERE id = ? AND business_id = ?')
        .get(String(employeeId), s.businessId) as
        | {
            id: string;
            full_name: string;
            role_title: string;
            base_salary_rial: number;
            advances_rial: number;
          }
        | undefined;
      if (!emp) {
        res.status(404).json({ error: 'پرونده همکار یافت نشد.' });
        return;
      }

      const overtime = Math.max(0, Math.round(Number(overtimeRial) || 0));
      const bonus = Math.max(0, Math.round(Number(bonusRial) || 0));
      const deduction = Math.max(0, Math.round(Number(deductionRial) || 0));
      const grossRial = emp.base_salary_rial + overtime + bonus;
      const insuranceEmployeeRial = applyInsurance7Pct ? Math.round(emp.base_salary_rial * 0.07) : 0;
      const totalDeductionsRial = insuranceEmployeeRial + emp.advances_rial + deduction;
      const netPayableRial = Math.max(0, grossRial - totalDeductionsRial);

      res.json({
        preview: {
          employeeId: emp.id,
          fullName: emp.full_name,
          roleTitle: emp.role_title,
          baseSalaryRial: emp.base_salary_rial,
          overtimeRial: overtime,
          bonusRial: bonus,
          grossRial,
          insuranceEmployeeRial,
          advancesRial: emp.advances_rial,
          otherDeductionRial: deduction,
          netPayableRial,
          disclaimerFa:
            'این پیش‌نویس بر اساس فرمول پایه محاسبه شده و پیش از پرداخت نهایی باید با ضوابط بیمه تأمین اجتماعی و مالیات حقوق بررسی شود.',
        },
      });
    }
  );

  // 13. Fixed Assets & Loan Obligations
  app.post(
    '/api/assets',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const {
        assetCode,
        name,
        category = 'تجهیزات',
        purchaseDateIso = todayIsoDate(),
        purchaseCostRial,
        usefulLifeMonths = 60,
        salvageValueRial = 0,
      } = req.body ?? {};
      if (!name || String(name).trim().length < 2) {
        res.status(400).json({ error: 'نام دارایی ثابت الزامی است.' });
        return;
      }
      const cost = Number(purchaseCostRial);
      const life = Number(usefulLifeMonths);
      const salvage = Number(salvageValueRial) || 0;
      if (!Number.isSafeInteger(cost) || cost <= 0 || !Number.isSafeInteger(life) || life <= 0 || salvage < 0 || salvage > cost) {
        res.status(400).json({ error: 'بهای تمام‌شده، عمر مفید (ماه) و ارزش اسقاط معتبر وارد کنید.' });
        return;
      }

      const countRow = db
        .prepare('SELECT COUNT(*) as c FROM fixed_assets WHERE business_id = ?')
        .get(s.businessId) as { c: number };

      const asset: FixedAssetRecord = {
        id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: s.businessId,
        assetCode: String(assetCode || `AST-${101 + countRow.c}`).trim(),
        name: String(name).trim(),
        category: String(category).trim(),
        purchaseDateIso: String(purchaseDateIso),
        purchaseCostRial: cost,
        usefulLifeMonths: life,
        salvageValueRial: salvage,
        status: 'active',
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO fixed_assets (id, business_id, asset_code, name, category, purchase_date_iso, purchase_cost_rial, useful_life_months, salvage_value_rial, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      ).run(
        asset.id,
        asset.businessId,
        asset.assetCode,
        asset.name,
        asset.category,
        asset.purchaseDateIso,
        asset.purchaseCostRial,
        asset.usefulLifeMonths,
        asset.salvageValueRial,
        asset.createdAt
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت دارایی ثابت',
        targetType: 'fixed_asset',
        targetId: asset.id,
        summary: `ثبت دارایی «${asset.name}» (${asset.assetCode}) به مبلغ ${formatToman(asset.purchaseCostRial)}`,
      });

      res.json({ asset });
    }
  );

  app.post(
    '/api/loans',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const {
        lenderName,
        principalRial,
        monthlyInstallmentRial,
        remainingInstallments,
        nextDueDateIso = todayIsoDate(),
        notes = '',
      } = req.body ?? {};
      if (!lenderName || String(lenderName).trim().length < 2) {
        res.status(400).json({ error: 'نام بانک یا وام‌دهنده الزامی است.' });
        return;
      }
      const principal = Number(principalRial);
      const installment = Number(monthlyInstallmentRial);
      const rem = Number(remainingInstallments);
      if (
        !Number.isSafeInteger(principal) ||
        principal <= 0 ||
        !Number.isSafeInteger(installment) ||
        installment <= 0 ||
        !Number.isSafeInteger(rem) ||
        rem <= 0
      ) {
        res.status(400).json({ error: 'اصل وام، مبلغ قسط و تعداد اقساط باقی‌مانده باید عدد صحیح مثبت باشند.' });
        return;
      }

      const loan: LoanObligation = {
        id: `lon_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        businessId: s.businessId,
        lenderName: String(lenderName).trim(),
        principalRial: principal,
        monthlyInstallmentRial: installment,
        remainingInstallments: rem,
        nextDueDateIso: String(nextDueDateIso),
        notes: String(notes).trim(),
        createdAt: new Date().toISOString(),
      };

      db.prepare(
        `INSERT INTO loans_obligations (id, business_id, lender_name, principal_rial, monthly_installment_rial, remaining_installments, next_due_date_iso, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        loan.id,
        loan.businessId,
        loan.lenderName,
        loan.principalRial,
        loan.monthlyInstallmentRial,
        loan.remainingInstallments,
        loan.nextDueDateIso,
        loan.notes ?? '',
        loan.createdAt
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت تسهیلات و قسط',
        targetType: 'loan',
        targetId: loan.id,
        summary: `ثبت تسهیلات «${loan.lenderName}» (${loan.remainingInstallments} قسط ${formatToman(loan.monthlyInstallmentRial)})`,
      });

      res.json({ loan });
    }
  );

  // 14. Audio Morning Briefing TTS (Gemini 3.8 Flash Lite TTS with graceful fallback signal)
  app.post('/api/ai/tts', requireAuth, aiAgentLimiter, async (req: AuthenticatedRequest, res) => {
    const { text, lang } = req.body ?? {};
    if (!text || String(text).trim().length < 2) {
      res.status(400).json({ error: 'متنی برای خواندن ارسال نشده است.' });
      return;
    }
    if (!isGeminiConfigured()) {
      res.json({ fallbackToBrowser: true, reason: 'کلید Gemini در دسترس نیست' });
      return;
    }
    try {
      const audioBase64 = await synthesizeBriefAudio(String(text), lang === 'en' ? 'en' : 'fa');
      if (!audioBase64) {
        res.json({ fallbackToBrowser: true });
        return;
      }
      res.json({
        audioDataUrl: `data:audio/wav;base64,${audioBase64}`,
        provider: 'gemini-3.8-flash-lite-tts',
      });
    } catch {
      res.json({ fallbackToBrowser: true });
    }
  });

  // 15. Read-Only External Accountant Share Links (Create, List, Revoke, Public View)
  const sharePublicLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    message: 'تعداد درخواست‌های لینک گزارش حسابدار بیش از حد مجاز است.',
    db,
    bucketPrefix: 'share_public',
  });

  app.get(
    '/api/accountant/shares',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const rows = db
        .prepare(
          'SELECT id, token, label, expires_at, revoked, created_at FROM accountant_shares WHERE business_id = ? ORDER BY created_at DESC'
        )
        .all(s.businessId) as Array<{
        id: string;
        token: string;
        label: string;
        expires_at: string;
        revoked: number;
        created_at: string;
      }>;
      res.json({
        shares: rows.map((r) => ({
          id: r.id,
          token: r.token,
          label: r.label,
          expiresAt: r.expires_at,
          revoked: r.revoked === 1,
          createdAt: r.created_at,
        })),
      });
    }
  );

  app.post(
    '/api/accountant/shares',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { label = 'لینک گزارش برای حسابدار رسمی', expiresInDays = 30 } = req.body ?? {};
      const days = Math.max(1, Math.min(90, Number(expiresInDays) || 30));
      const expiresAt = addDaysIso(todayIsoDate(), days);
      const id = `shr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      const token = crypto.randomBytes(24).toString('hex');
      const createdAt = new Date().toISOString();

      db.prepare(
        `INSERT INTO accountant_shares (id, token, business_id, label, expires_at, revoked, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(id, token, s.businessId, String(label).trim().slice(0, 80) || 'گزارش حسابدار', expiresAt, s.userId, createdAt);

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ایجاد لینک اشتراک حسابدار',
        targetType: 'accountant_share',
        targetId: id,
        summary: `ایجاد لینک فقط‌خواندنی برای حسابدار (${String(label).trim()}) تا ${expiresAt}`,
      });

      res.json({
        share: {
          id,
          token,
          label: String(label).trim(),
          expiresAt,
          revoked: false,
          createdAt,
        },
      });
    }
  );

  app.delete(
    '/api/accountant/shares/:id',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const existing = db
        .prepare('SELECT id, label FROM accountant_shares WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as { id: string; label: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'لینک اشتراک یافت نشد.' });
        return;
      }
      db.prepare('UPDATE accountant_shares SET revoked = 1 WHERE id = ? AND business_id = ?').run(
        existing.id,
        s.businessId
      );
      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'لغو لینک اشتراک حسابدار',
        targetType: 'accountant_share',
        targetId: existing.id,
        summary: `لغو دسترسی لینک «${existing.label}»`,
      });
      res.json({ ok: true });
    }
  );

  // Public Read-Only Shared Financial Report (no user credentials or private PII exposed)
  app.get('/api/accountant/shared/:token', sharePublicLimiter, (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 16) {
      res.status(404).json({ error: 'لینک گزارش نامعتبر است.' });
      return;
    }
    const share = db
      .prepare('SELECT * FROM accountant_shares WHERE token = ?')
      .get(token) as
      | {
          id: string;
          business_id: string;
          label: string;
          expires_at: string;
          revoked: number;
          created_at: string;
        }
      | undefined;

    if (!share) {
      res.status(404).json({ error: 'لینک گزارش یافت نشد.' });
      return;
    }
    if (share.revoked === 1) {
      res.status(410).json({ error: 'این لینک توسط مالک کسب‌وکار لغو شده است.' });
      return;
    }
    if (share.expires_at < todayIsoDate()) {
      res.status(410).json({ error: 'مهلت اعتبار این لینک به پایان رسیده است.' });
      return;
    }

    const snapshot = getInternalBusinessSnapshot(share.business_id);
    if (!snapshot) {
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }

    const today = todayIsoDate();
    const trialBalance = computeTrialBalance(snapshot.journalEntries);
    const pnlSummary = computeProfitAndLoss(snapshot.journalEntries);
    const bs = computeBalanceSheet(snapshot.journalEntries, snapshot.products, today);
    const balanceSheetSummary = {
      totalAssetsRial: bs.assets.totalAssetsRial,
      totalLiabilitiesRial: bs.liabilities.totalLiabilitiesRial,
      totalEquityRial: bs.equity.totalEquityRial,
      balanced: bs.balanced,
    };

    res.json({
      businessName: snapshot.business.name,
      tradeSegment: snapshot.business.tradeSegment,
      shareLabel: share.label,
      expiresAt: share.expires_at,
      generatedAt: today,
      trialBalance,
      pnlSummary,
      balanceSheetSummary,
      journals: snapshot.journalEntries.map((j: JournalEntry) => ({
        id: j.id,
        dateIso: j.dateIso,
        description: j.description,
        isReversal: Boolean(j.isReversal),
        lines: j.lines.map((l: JournalLine) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debitRial: l.debitRial,
          creditRial: l.creditRial,
        })),
      })),
    });
  });
}
