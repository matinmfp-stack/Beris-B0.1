import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import {
  assertPeriodNotLocked,
  computeInvoiceTotals,
  computeLiquiditySummary,
  computePartyBalances,
  computeProfitAndLoss,
  generateJournalForCheckReceipt,
  generateJournalForCheckStatusChange,
  generateJournalForExpense,
  generateJournalForSettlement,
  getCheckReminderStage,
  validateSayadId,
} from './src/engine/accounting.ts';
import { todayIsoDate } from './src/engine/jalali.ts';
import { formatToman } from './src/engine/money.ts';
import { persianMatch } from './src/engine/persian.ts';
import { normalizePersianTight } from './src/engine/persian.ts';
import { suggestPurchaseProductMatches } from './src/engine/purchaseMatching.ts';
import type {
  CheckRecord,
  CheckStatus,
  ExpenseRecord,
  InventoryValuationMethod,
  OcrReviewItem,
  UserRole,
} from './src/engine/types.ts';
import {
  AI_MODELS,
  clearAiRuntimeCooldown,
  getActiveFallbackCooldown,
  getDefaultAiStatus,
  isGeminiConfigured,
  recordAiFallback,
  recordAiOnlineSuccess,
} from './server/ai/config.ts';
import {
  computeDueIsoFromDays,
  getActiveAiProvider,
  runAiTaskWithFallback,
  transcribeAudioCommand,
} from './server/ai/provider.ts';
import { runBusinessAgent } from './server/ai/agent.ts';
import {
  type AuthenticatedRequest,
  assertProductionAuthConfig,
  isPasswordLoginAllowedForBusiness,
  createPersistedSessionToken,
  hashPassword,
  listActiveUserSessions,
  requireAuth,
  requireRole,
  revokeAllUserSessions,
  revokeSessionByJti,
  verifyPassword,
} from './server/auth.ts';
import {
  appendAuditLog,
  db,
  ensureDefaultPoliciesAndPods,
  getBusinessById,
  getInternalBusinessSnapshot,
  initDatabase,
  insertAuditLogRow,
  listAllBusinesses,
} from './server/db.ts';
import { getUserScopedWorkspaceSnapshot } from './server/services/workspaceScopeService.ts';
import {
  dispatchBusinessMessage,
  isSupportedMessagingChannel,
} from './server/messaging/providers.ts';
import { apiErrorHandler, apiNotFoundHandler } from './server/middleware/errorHandler.ts';
import {
  assertExpectedVersion,
  createRateLimiter,
  isProductionRuntime,
  validateBase64Audio,
  validateBase64Image,
  VersionConflictError,
} from './server/middleware/security.ts';
import { registerExtensionRoutes } from './server/routes/extensions.ts';
import { registerMasterDataRoutes, validateOptionalImageDataUrl } from './server/routes/masterData.ts';
import { registerOsCoreRoutes } from './server/routes/osCore.ts';
import { registerAiCommandCenterRoutes } from './server/routes/aiCommandCenter.ts';
import { registerWorkCenterRoutes } from './server/routes/workCenter.ts';
import { registerExperienceOsRoutes } from './server/routes/experienceOs.ts';
import { registerEnterpriseOpsRoutes } from './server/routes/enterpriseOps.ts';
import { registerSearchRoutes } from './server/routes/search.ts';
import { registerWorkbookIntelligenceRoutes } from './server/routes/workbookIntelligence.ts';
import {
  confirmDraftInvoiceTx,
  createInvoiceTx,
  HttpServiceError,
  resolveReviewItemTx,
  reverseConfirmedInvoiceTx,
} from './server/services/invoiceLifecycleService.ts';
import {
  listAiUserMemories,
  deleteAiUserMemory,
} from './server/services/aiUserMemoryService.ts';
import {
  appendAiAssistantMessage,
  createAiAssistantConversation,
  isAiAssistantConversationOwned,
  loadAiAssistantHistory,
  loadAiAssistantConversation,
  loadAiAssistantResponseForRequest,
  loadLatestAiAssistantConversation,
  listAiAssistantConversations,
} from './server/services/aiConversationService.ts';
import { attachRequestContext, getRequestContext } from './server/services/requestContext.ts';
import { executeIdempotentMutation, runInTransaction } from './server/services/transaction.ts';
import {
  commitOnboardingImportTx,
  getOnboardingImportBatchTx,
  listOnboardingImportBatches,
  stageOnboardingImportTx,
} from './server/services/dataImportService.ts';

assertProductionAuthConfig();
initDatabase();

const authLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 40,
  message: 'تعداد تلاش‌های ورود بیش از حد مجاز است. لطفاً چند دقیقه دیگر امتحان کنید.',
  db,
  bucketPrefix: 'auth',
});

const aiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: 'درخواست‌های هوش مصنوعی بیش از حد مجاز است. کمی صبر کنید.',
  db,
  bucketPrefix: 'ai',
});

const app = express();
// XLSX base64 uploads need room for the original file plus base64 expansion.
app.use(express.json({ limit: '16mb' }));
app.use(attachRequestContext);

// Silence direct /favicon.ico requests with 204
app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, unit: 'RIAL' });
});

// Public list of businesses for login/demo switcher (no sensitive data)
app.get('/api/auth/businesses', (_req, res) => {
  const list = listAllBusinesses().map((b) => ({
    id: b.id,
    name: b.name,
    tradeSegment: b.tradeSegment,
    demoUnlocked: b.demoUnlocked,
  }));
  res.json({ businesses: list });
});

// Demo-mode instant entry (blocked in production and only works if business.demo_unlocked === 1)
app.post('/api/auth/demo-enter', authLimiter, (req, res) => {
  if (isProductionRuntime()) {
    res.status(403).json({
      error: 'ورود فوری دمو در محیط عملیاتی غیرفعال است. لطفاً با نام کاربری و رمز عبور وارد شوید.',
    });
    return;
  }
  const { businessId = 'biz_bahar', role = 'owner' } = req.body ?? {};
  const biz = getBusinessById(String(businessId));
  if (!biz) {
    res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
    return;
  }
  if (!biz.demoUnlocked) {
    res.status(403).json({
      error: 'این کسب‌وکار دارای رمز اختصاصی است. لطفاً با نام کاربری و رمز عبور وارد شوید.',
    });
    return;
  }
  const userRow = db
    .prepare('SELECT * FROM users WHERE business_id = ? AND role = ? LIMIT 1')
    .get(biz.id, String(role)) as
    | { id: string; business_id: string; name: string; phone_or_email: string; role: UserRole }
    | undefined;

  const fallbackRow =
    userRow ??
    (db.prepare('SELECT * FROM users WHERE business_id = ? LIMIT 1').get(biz.id) as
      | { id: string; business_id: string; name: string; phone_or_email: string; role: UserRole }
      | undefined);

  if (!fallbackRow) {
    res.status(404).json({ error: 'کاربری برای این کسب‌وکار تعریف نشده است.' });
    return;
  }

  const ctx = getRequestContext();
  const { token } = createPersistedSessionToken(
    db,
    {
      userId: fallbackRow.id,
      businessId: fallbackRow.business_id,
      role: fallbackRow.role,
      name: fallbackRow.name,
    },
    {
      deviceLabel: req.header('user-agent'),
      ipAddress: ctx?.ipAddress || req.ip,
    }
  );

  res.json({
    token,
    user: {
      id: fallbackRow.id,
      businessId: fallbackRow.business_id,
      name: fallbackRow.name,
      phoneOrEmail: fallbackRow.phone_or_email,
      role: fallbackRow.role,
    },
  });
});

// Real password sign-in
app.post('/api/auth/login', authLimiter, (req, res) => {
  const { businessId, phoneOrEmail, password } = req.body ?? {};
  if (!businessId || !phoneOrEmail || !password) {
    res.status(400).json({ error: 'شماره تماس/ایمیل و رمز عبور الزامی است.' });
    return;
  }
  const user = db
    .prepare(
      `SELECT u.id, u.business_id, u.name, u.phone_or_email, u.password_hash, u.role,
              b.demo_unlocked
       FROM users AS u
       INNER JOIN businesses AS b ON b.id = u.business_id
       WHERE u.business_id = ? AND u.phone_or_email = ?`
    )
    .get(String(businessId), String(phoneOrEmail).trim()) as
    | {
        id: string;
        business_id: string;
        name: string;
        phone_or_email: string;
        password_hash: string;
        role: UserRole;
        demo_unlocked: number;
      }
    | undefined;

  if (
    !user ||
    !isPasswordLoginAllowedForBusiness({
      isProduction: isProductionRuntime(),
      demoUnlocked: user.demo_unlocked,
    }) ||
    !verifyPassword(String(password), user.password_hash)
  ) {
    res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
    return;
  }

  const ctx = getRequestContext();
  const { token } = createPersistedSessionToken(
    db,
    {
      userId: user.id,
      businessId: user.business_id,
      role: user.role,
      name: user.name,
    },
    {
      deviceLabel: req.header('user-agent'),
      ipAddress: ctx?.ipAddress || req.ip,
    }
  );

  appendAuditLog({
    businessId: user.business_id,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    action: 'ورود به سیستم',
    targetType: 'user',
    targetId: user.id,
    summary: `${user.name} با نقش ${user.role} وارد شد`,
  });

  res.json({
    token,
    user: {
      id: user.id,
      businessId: user.business_id,
      name: user.name,
      phoneOrEmail: user.phone_or_email,
      role: user.role,
    },
  });
});

// Register a brand-new empty business + owner account
app.post('/api/auth/register-business', authLimiter, (req, res) => {
  const { businessName, tradeSegment, ownerName, phoneOrEmail, password } = req.body ?? {};
  if (!businessName || !ownerName || !phoneOrEmail || !password || String(password).length < 6) {
    res.status(400).json({ error: 'نام کسب‌وکار، نام مالک، موبایل/ایمیل و رمز حداقل ۶ کاراکتری لازم است.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const bizId = `biz_${Date.now()}`;
  const userId = `usr_${Date.now()}`;
  const settings = {
    enableMoadianPrep: false,
    defaultTaxRateBps: 0,
    lockedUntilIso: null,
    currencyDisplay: 'toman',
    inventoryValuationMethod: 'weighted_avg' as InventoryValuationMethod,
  };

  runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    ).run(
      bizId,
      String(businessName).trim(),
      String(tradeSegment || 'کسب‌وکار کوچک').trim(),
      String(ownerName).trim(),
      JSON.stringify(settings),
      nowIso
    );

    db.prepare(
      `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?, 'owner', ?)`
    ).run(userId, bizId, String(ownerName).trim(), String(phoneOrEmail).trim(), hashPassword(String(password)), nowIso);

    insertAuditLogRow(db, {
      businessId: bizId,
      userId,
      userName: String(ownerName).trim(),
      userRole: 'owner',
      action: 'ایجاد کسب‌وکار جدید',
      targetType: 'business',
      targetId: bizId,
      summary: `کسب‌وکار «${String(businessName).trim()}» ایجاد شد`,
    });

    ensureDefaultPoliciesAndPods(db, bizId);
  });

  const ctx = getRequestContext();
  const { token } = createPersistedSessionToken(
    db,
    {
      userId,
      businessId: bizId,
      role: 'owner',
      name: String(ownerName).trim(),
    },
    {
      deviceLabel: req.header('user-agent'),
      ipAddress: ctx?.ipAddress || req.ip,
    }
  );

  res.json({
    token,
    user: {
      id: userId,
      businessId: bizId,
      name: String(ownerName).trim(),
      phoneOrEmail: String(phoneOrEmail).trim(),
      role: 'owner' as UserRole,
    },
  });
});

// Session Management: Logout current, Logout all, List active sessions
app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  if (s.jti) {
    revokeSessionByJti(db, s.jti);
  }
  appendAuditLog({
    businessId: s.businessId,
    userId: s.userId,
    userName: s.name,
    userRole: s.role,
    action: 'خروج از سیستم',
    targetType: 'session',
    targetId: s.jti ?? s.userId,
    summary: `خروج ${s.name} و ابطال نشست فعلی`,
  });
  res.json({ ok: true });
});

app.post('/api/auth/logout-all', requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const revokedCount = revokeAllUserSessions(db, s.userId, s.businessId);
  appendAuditLog({
    businessId: s.businessId,
    userId: s.userId,
    userName: s.name,
    userRole: s.role,
    action: 'خروج از تمام دستگاه‌ها',
    targetType: 'user',
    targetId: s.userId,
    summary: `ابطال ${revokedCount} نشست فعال کاربر ${s.name}`,
  });
  res.json({ ok: true, revokedCount });
});

app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const sessions = listActiveUserSessions(db, s.userId, s.businessId);
  res.json({ sessions });
});

// Lock demo business with a real owner password
app.post('/api/auth/set-owner-password', requireAuth, requireRole(['owner']), (req: AuthenticatedRequest, res) => {
  const { newPassword } = req.body ?? {};
  if (!newPassword || String(newPassword).length < 6) {
    res.status(400).json({ error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.' });
    return;
  }
  const s = req.session!;
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND business_id = ?').run(
    hashPassword(String(newPassword)),
    s.userId,
    s.businessId
  );
  db.prepare('UPDATE businesses SET demo_unlocked = 0 WHERE id = ?').run(s.businessId);
  appendAuditLog({
    businessId: s.businessId,
    userId: s.userId,
    userName: s.name,
    userRole: s.role,
    action: 'تنظیم رمز اختصاصی مالک',
    targetType: 'business',
    targetId: s.businessId,
    summary: 'ورود سریع غیرفعال و رمز اختصاصی مالک فعال شد',
  });
  res.json({ ok: true });
});

// Workspace snapshot (STRICTLY user-scoped DTO)
app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  try {
    const snapshot = getUserScopedWorkspaceSnapshot(db, {
      userId: s.userId,
      businessId: s.businessId,
      name: s.name,
      role: s.role,
    });
    res.json(snapshot);
  } catch (err) {
    if (err instanceof HttpServiceError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'خطا در بارگذاری فضای کاری.' });
  }
});

// Create Party (Customer/Supplier)
app.post(
  '/api/parties',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson', 'buyer']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const {
      name,
      type = 'customer',
      phone = '',
      secondaryPhone = '',
      contactPerson = '',
      email = '',
      address = '',
      city = '',
      postalCode = '',
      nationalOrEconomicId = '',
      creditLimitRial = 0,
      paymentTermsDays = 30,
      organizationType = 'retail',
      customerGroup = '',
      pricingTier = 'standard',
      contractDiscountBps = 0,
      assignedSalespersonId = '',
      assignedSalespersonName = '',
      suppliedCategories = [],
      suppliedBrands = [],
      nextFollowUpIso = '',
      followUpNote = '',
      notes = '',
    } = body;
    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'نام مشتری یا تأمین‌کننده الزامی است.' });
      return;
    }
    const id = `pty_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = todayIsoDate();
    const nowIso = new Date().toISOString();
    const cleanSalesId = String(assignedSalespersonId || '').trim() || null;
    let cleanSalesName = String(assignedSalespersonName || '').trim() || null;
    if (cleanSalesId && !cleanSalesName) {
      const u = db
        .prepare('SELECT name FROM users WHERE id = ? AND business_id = ?')
        .get(cleanSalesId, s.businessId) as { name: string } | undefined;
      if (u) cleanSalesName = u.name;
    }

    const cleanCats = Array.isArray(suppliedCategories)
      ? suppliedCategories.map((x) => String(x).trim()).filter(Boolean)
      : [];
    const cleanBrands = Array.isArray(suppliedBrands)
      ? suppliedBrands.map((x) => String(x).trim()).filter(Boolean)
      : [];

    db.prepare(
      `INSERT INTO parties (
        id, business_id, name, type, phone, secondary_phone, contact_person, email, address, city, postal_code,
        national_or_economic_id, credit_limit_rial, payment_terms_days, organization_type, customer_group,
        pricing_tier, contract_discount_bps, assigned_salesperson_id, assigned_salesperson_name,
        supplied_categories_json, supplied_brands_json, next_follow_up_iso, follow_up_note, notes,
        version, updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      id,
      s.businessId,
      String(name).trim(),
      type === 'supplier' || type === 'both' ? type : 'customer',
      String(phone).trim(),
      String(secondaryPhone || '').trim() || null,
      String(contactPerson || '').trim() || null,
      String(email || '').trim() || null,
      String(address || '').trim() || null,
      String(city || '').trim() || null,
      String(postalCode || '').trim() || null,
      String(nationalOrEconomicId).trim(),
      Number.isSafeInteger(Number(creditLimitRial)) && Number(creditLimitRial) >= 0 ? Number(creditLimitRial) : 0,
      Math.max(0, Math.trunc(Number(paymentTermsDays) || 30)),
      String(organizationType || 'retail'),
      String(customerGroup || '').trim() || null,
      String(pricingTier || 'standard'),
      Math.max(0, Math.min(5000, Math.trunc(Number(contractDiscountBps) || 0))),
      cleanSalesId,
      cleanSalesName,
      JSON.stringify(cleanCats),
      JSON.stringify(cleanBrands),
      String(nextFollowUpIso || '').trim() || null,
      String(followUpNote || '').trim() || null,
      String(notes).trim(),
      nowIso,
      createdAt
    );
    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'ثبت طرف‌حساب جدید',
      targetType: 'party',
      targetId: id,
      summary: `ثبت «${String(name).trim()}»`,
    });
    res.json({ id });
  }
);

// Import recovery: list and inspect staged or completed batches in the caller's tenant.
app.get(
  '/api/onboarding/import/batches',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const actor = { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role };
    const requestedLimit = Number(req.query.limit ?? 30);
    res.json({ batches: listOnboardingImportBatches(db, actor, requestedLimit) });
  }
);

app.get(
  '/api/onboarding/import/batches/:batchId',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const actor = { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role };
    try {
      res.json(getOnboardingImportBatchTx(db, actor, String(req.params.batchId)));
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'خطا در بازیابی بسته ورود داده.' });
    }
  }
);

// Durable, auditable onboarding import: stage first, then commit after explicit user confirmation.
app.post(
  '/api/onboarding/import/prepare',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const result = executeIdempotentMutation(db, {
      businessId: s.businessId,
      idempotencyKey: idemKey,
      method: req.method,
      path: req.path,
      execute: () => ({
        statusCode: 201,
        body: stageOnboardingImportTx(db, {
          userId: s.userId,
          businessId: s.businessId,
          name: s.name,
          role: s.role,
        }, req.body ?? {}),
      }),
    });
    res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
  }
);

app.post(
  '/api/onboarding/import/:batchId/commit',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const result = executeIdempotentMutation(db, {
      businessId: s.businessId,
      idempotencyKey: idemKey,
      method: req.method,
      path: req.path,
      execute: () => ({
        statusCode: 200,
        body: commitOnboardingImportTx(db, {
          userId: s.userId,
          businessId: s.businessId,
          name: s.name,
          role: s.role,
        }, String(req.params.batchId)),
      }),
    });
    res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
  }
);

// Backward-compatible adapter for older onboarding clients. New clients use prepare + commit separately.
app.post(
  '/api/onboarding/import',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const actor = { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role };
    const result = runInTransaction(db, () => {
      const staged = stageOnboardingImportTx(db, actor, req.body ?? {});
      const committed = commitOnboardingImportTx(db, actor, staged.batchId);
      return { ...staged, ...committed };
    });
    res.status(201).json(result);
  }
);

// Create Invoice (Atomic + Idempotent + Deterministic COGS/Valuation/FEFO)
app.post(
  '/api/invoices',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson', 'buyer']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const {
      type = 'sale',
      partyId,
      issueDateIso = todayIsoDate(),
      dueDateIso,
      lines,
      invoiceDiscountRial = 0,
      taxRateBps,
      paidCashRial = 0,
      paidBankRial = 0,
      paidCheckRial = 0,
      notes = '',
      confirmNow = false,
      docKind = 'invoice',
      warehouseId,
    } = req.body ?? {};

    if (s.role === 'salesperson' && (type === 'purchase' || type === 'purchase_return')) {
      res.status(403).json({
        error: 'فروشنده مجوز ثبت فاکتور خرید یا برگشت از خرید را ندارد.',
      });
      return;
    }
    if (s.role === 'buyer' && (type === 'sale' || type === 'sale_return')) {
      res.status(403).json({
        error: 'کارشناس خرید فقط مجاز به ثبت اسناد خرید است.',
      });
      return;
    }

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: createInvoiceTx(db, {
            actor: { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            type,
            partyId: String(partyId ?? ''),
            issueDateIso: String(issueDateIso),
            dueDateIso: dueDateIso ? String(dueDateIso) : undefined,
            lines,
            invoiceDiscountRial,
            taxRateBps,
            paidCashRial,
            paidBankRial,
            paidCheckRial,
            notes,
            confirmNow,
            docKind,
            warehouseId: warehouseId ? String(warehouseId) : undefined,
          }),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message, ...(err.details ?? {}) });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در محاسبه فاکتور.' });
    }
  }
);

// Confirm a Draft Invoice (Atomic + Idempotent + FEFO + COGS + Movements)
app.post(
  '/api/invoices/:id/confirm',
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
          body: confirmDraftInvoiceTx(db, {
            actor: { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            invoiceId: String(req.params.id),
          }),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message, ...(err.details ?? {}) });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تأیید فاکتور.' });
    }
  }
);

// Undo / Reverse a confirmed invoice (Atomic + Idempotent + Reverses Journal, FEFO Batches, Valuation Layers)
app.post(
  '/api/invoices/:id/reverse',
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
          body: reverseConfirmedInvoiceTx(db, {
            actor: { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            invoiceId: String(req.params.id),
            reason: req.body?.reason,
          }),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در برگردان فاکتور.' });
    }
  }
);

// Delete draft invoice (only drafts can be discarded; confirmed documents are reversed)
app.delete(
  '/api/invoices/:id',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const row = db
      .prepare('SELECT status, number FROM invoices WHERE id = ? AND business_id = ?')
      .get(String(req.params.id), s.businessId) as { status: string; number: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'فاکتور یافت نشد.' });
      return;
    }
    if (row.status !== 'draft') {
      res.status(400).json({ error: 'اسناد ثبت‌قطعی را نمی‌توان حذف کرد؛ از گزینه «برگردان» استفاده کنید.' });
      return;
    }
    db.prepare('DELETE FROM invoices WHERE id = ? AND business_id = ?').run(String(req.params.id), s.businessId);
    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'لغو پیش‌نویس',
      targetType: 'invoice',
      targetId: String(req.params.id),
      summary: `لغو پیش‌نویس ${row.number}`,
    });
    res.json({ ok: true });
  }
);

// Create Check (Atomic + Idempotent)
app.post(
  '/api/checks',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const biz = getBusinessById(s.businessId)!;
    const {
      direction = 'receivable',
      partyId,
      sayadId = '',
      serialNumber,
      bankName,
      amountRial,
      issueDateIso = todayIsoDate(),
      dueDateIso,
      notes = '',
    } = req.body ?? {};
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);

    const sayadCheck = validateSayadId(String(sayadId));
    if (!sayadCheck.valid) {
      res.status(400).json({ error: sayadCheck.message });
      return;
    }

    const amt = Number(amountRial);
    if (!Number.isSafeInteger(amt) || amt <= 0) {
      res.status(400).json({ error: 'مبلغ چک باید عدد صحیح مثبت (ریال) باشد.' });
      return;
    }

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          const party = db
            .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
            .get(String(partyId), s.businessId) as { id: string; name: string } | undefined;
          if (!party) {
            throw new HttpServiceError(400, 'طرف‌حساب چک یافت نشد.');
          }
          assertPeriodNotLocked(String(issueDateIso), biz.settings.lockedUntilIso);
          const nowIso = new Date().toISOString();
          const check: CheckRecord = {
            id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            businessId: s.businessId,
            direction: direction === 'payable' ? 'payable' : 'receivable',
            partyId: party.id,
            partyName: party.name,
            sayadId: sayadCheck.normalized,
            serialNumber: String(serialNumber || '۰۰۰۰۰۱').trim(),
            bankName: String(bankName || 'بانک ملت').trim(),
            amountRial: amt,
            issueDateIso: String(issueDateIso),
            dueDateIso: String(dueDateIso || issueDateIso),
            status: 'in_flow',
            notes: String(notes),
            createdAt: nowIso,
            updatedAt: nowIso,
          };

          db.prepare(
            `INSERT INTO checks (id, business_id, direction, party_id, party_name, sayad_id, serial_number, bank_name, amount_rial, issue_date_iso, due_date_iso, status, endorsed_to_party_id, endorsed_to_party_name, invoice_id, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`
          ).run(
            check.id,
            check.businessId,
            check.direction,
            check.partyId,
            check.partyName,
            check.sayadId,
            check.serialNumber,
            check.bankName,
            check.amountRial,
            check.issueDateIso,
            check.dueDateIso,
            check.status,
            check.notes ?? '',
            check.createdAt,
            check.updatedAt
          );

          const journal = generateJournalForCheckReceipt(check, s.userId, nowIso);
          db.prepare(
            `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
          ).run(
            journal.id,
            journal.businessId,
            journal.dateIso,
            journal.referenceType,
            journal.referenceId,
            journal.description,
            JSON.stringify(journal.lines),
            journal.createdBy,
            journal.createdAt
          );

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: 'ثبت چک جدید',
            targetType: 'check',
            targetId: check.id,
            summary: `چک ${check.serialNumber} به مبلغ ${formatToman(check.amountRial)} (${check.partyName})`,
            afterJson: JSON.stringify(check),
          });

          return { statusCode: 200, body: { check } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت چک.' });
    }
  }
);

// Update Check Status (Atomic + Idempotent + Deterministic Journal)
app.post(
  '/api/checks/:id/status',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const biz = getBusinessById(s.businessId)!;
    const { nextStatus, endorsedToPartyId, expectedVersion } = req.body ?? {};
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          const row = db
            .prepare('SELECT * FROM checks WHERE id = ? AND business_id = ?')
            .get(String(req.params.id), s.businessId) as
            | {
                id: string;
                business_id: string;
                direction: CheckRecord['direction'];
                party_id: string;
                party_name: string;
                sayad_id: string;
                serial_number: string;
                bank_name: string;
                amount_rial: number;
                issue_date_iso: string;
                due_date_iso: string;
                status: CheckStatus;
                notes: string;
                version?: number;
                created_at: string;
                updated_at: string;
              }
            | undefined;

          if (!row) {
            throw new HttpServiceError(404, 'چک یافت نشد.');
          }

          const actionDateIso = todayIsoDate();
          assertExpectedVersion(expectedVersion, row.version ?? 1, row);
          assertPeriodNotLocked(actionDateIso, biz.settings.lockedUntilIso);
          let endorsedName: string | undefined;
          if (nextStatus === 'endorsed' && endorsedToPartyId) {
            const ep = db
              .prepare('SELECT name FROM parties WHERE id = ? AND business_id = ?')
              .get(String(endorsedToPartyId), s.businessId) as { name: string } | undefined;
            endorsedName = ep?.name;
          }

          const check: CheckRecord = {
            id: row.id,
            businessId: row.business_id,
            direction: row.direction,
            partyId: row.party_id,
            partyName: row.party_name,
            sayadId: row.sayad_id,
            serialNumber: row.serial_number,
            bankName: row.bank_name,
            amountRial: row.amount_rial,
            issueDateIso: row.issue_date_iso,
            dueDateIso: row.due_date_iso,
            status: row.status,
            endorsedToPartyId: endorsedToPartyId ? String(endorsedToPartyId) : undefined,
            endorsedToPartyName: endorsedName,
            notes: row.notes,
            version: row.version ?? 1,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };

          const nowIso = new Date().toISOString();
          const journal = generateJournalForCheckStatusChange(
            check,
            row.status,
            nextStatus as CheckStatus,
            actionDateIso,
            s.userId,
            nowIso
          );

          db.prepare(
            `UPDATE checks SET status = ?, endorsed_to_party_id = ?, endorsed_to_party_name = ?, version = COALESCE(version, 1) + 1, updated_at = ? WHERE id = ? AND business_id = ?`
          ).run(
            String(nextStatus),
            endorsedToPartyId ? String(endorsedToPartyId) : null,
            endorsedName ?? null,
            nowIso,
            check.id,
            s.businessId
          );

          if (journal) {
            db.prepare(
              `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
            ).run(
              journal.id,
              journal.businessId,
              journal.dateIso,
              journal.referenceType,
              journal.referenceId,
              journal.description,
              JSON.stringify(journal.lines),
              journal.createdBy,
              journal.createdAt
            );
          }

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: 'تغییر وضعیت چک',
            targetType: 'check',
            targetId: check.id,
            summary: `وضعیت چک ${check.serialNumber} از ${row.status} به ${nextStatus} تغییر یافت`,
            beforeJson: JSON.stringify({ status: row.status, version: row.version ?? 1 }),
            afterJson: JSON.stringify({ status: nextStatus, endorsedToPartyId: endorsedToPartyId ?? null }),
          });

          return { statusCode: 200, body: { ok: true, status: nextStatus } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (err instanceof VersionConflictError) {
        res.status(409).json({
          error: err.message,
          conflict: true,
          serverVersion: err.serverVersion,
          serverRecord: err.serverRecord,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'تغییر وضعیت چک ممکن نیست.' });
    }
  }
);

// Create Expense (Atomic + Idempotent)
app.post(
  '/api/expenses',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const biz = getBusinessById(s.businessId)!;
    const { title, category = 'عمومی', amountRial, paymentSource = 'cash', dateIso = todayIsoDate(), notes = '' } =
      req.body ?? {};
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const amt = Number(amountRial);
    if (!title || !Number.isSafeInteger(amt) || amt <= 0) {
      res.status(400).json({ error: 'عنوان و مبلغ صحیح (ریال) برای هزینه الزامی است.' });
      return;
    }
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          assertPeriodNotLocked(String(dateIso), biz.settings.lockedUntilIso);
          const nowIso = new Date().toISOString();
          const expense: ExpenseRecord = {
            id: `exp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            businessId: s.businessId,
            title: String(title).trim(),
            category: String(category).trim(),
            amountRial: amt,
            paymentSource: paymentSource === 'bank' ? 'bank' : 'cash',
            dateIso: String(dateIso),
            status: 'confirmed',
            notes: String(notes),
            createdAt: nowIso,
          };
          db.prepare(
            `INSERT INTO expenses (id, business_id, title, category, amount_rial, payment_source, date_iso, status, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            expense.id,
            expense.businessId,
            expense.title,
            expense.category,
            expense.amountRial,
            expense.paymentSource,
            expense.dateIso,
            expense.status,
            expense.notes ?? '',
            expense.createdAt
          );
          const journal = generateJournalForExpense(expense, s.userId, nowIso);
          db.prepare(
            `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
          ).run(
            journal.id,
            journal.businessId,
            journal.dateIso,
            journal.referenceType,
            journal.referenceId,
            journal.description,
            JSON.stringify(journal.lines),
            journal.createdBy,
            journal.createdAt
          );

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: 'ثبت هزینه',
            targetType: 'expense',
            targetId: expense.id,
            summary: `هزینه «${expense.title}» به مبلغ ${formatToman(expense.amountRial)}`,
            afterJson: JSON.stringify(expense),
          });
          return { statusCode: 200, body: { expense } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت هزینه.' });
    }
  }
);

// Log & dispatch reminder / message (SMS, Bale, Eitaa — zero WhatsApp)
app.post(
  '/api/messages',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  async (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { partyId, channel = 'sms', tone = 'رسمی', body } = req.body ?? {};
    if (!partyId || !body || String(body).trim().length < 2) {
      res.status(400).json({ error: 'گیرنده و متن پیام الزامی است.' });
      return;
    }
    if (!isSupportedMessagingChannel(channel)) {
      res.status(400).json({ error: 'فقط کانال‌های پیامک (sms)، بله (bale) یا ایتا (eitaa) پشتیبانی می‌شوند.' });
      return;
    }

    const party = db
      .prepare('SELECT id, name, phone FROM parties WHERE id = ? AND business_id = ?')
      .get(String(partyId), s.businessId) as { id: string; name: string; phone: string } | undefined;
    if (!party) {
      res.status(404).json({ error: 'طرف‌حساب انتخاب‌شده یافت نشد.' });
      return;
    }

    const delivery = await dispatchBusinessMessage({
      channel,
      recipientPhone: party.phone ?? '',
      partyName: party.name,
      body: String(body).trim(),
    });

    const id = `msg_${Date.now()}`;
    const createdAt = todayIsoDate();
    db.prepare(
      `INSERT INTO messages (id, business_id, party_id, channel, tone, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, s.businessId, party.id, channel, String(tone), String(body).trim(), createdAt);

    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'ارسال یادآوری',
      targetType: 'message',
      targetId: id,
      summary: `ارسال پیام (${delivery.providerName} - ${tone} · کد ${delivery.externalMessageId})`,
    });

    res.json({ id, createdAt, delivery });
  }
);

// Settle Cash / Bank Payment with Customer or Supplier (Atomic + Idempotent + Deterministic Journal)
app.post(
  '/api/settlements',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const biz = getBusinessById(s.businessId);
    if (!biz) {
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }

    const { partyId, direction = 'receive', channel = 'bank', amountRial, dateIso = todayIsoDate(), notes = '' } =
      req.body ?? {};
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);

    const amt = Number(amountRial);
    if (!Number.isSafeInteger(amt) || amt <= 0) {
      res.status(400).json({ error: 'مبلغ دریافت یا پرداخت باید عدد صحیح مثبت (ریال) باشد.' });
      return;
    }

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          const party = db
            .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
            .get(String(partyId), s.businessId) as { id: string; name: string } | undefined;
          if (!party) {
            throw new HttpServiceError(400, 'طرف‌حساب انتخاب‌شده یافت نشد.');
          }
          assertPeriodNotLocked(String(dateIso), biz.settings.lockedUntilIso);
          const nowIso = new Date().toISOString();
          const settlementId = `stl_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
          const journal = generateJournalForSettlement(
            {
              id: settlementId,
              businessId: s.businessId,
              direction: direction === 'pay' ? 'pay' : 'receive',
              partyId: party.id,
              partyName: party.name,
              amountRial: amt,
              channel: channel === 'cash' ? 'cash' : 'bank',
              dateIso: String(dateIso),
              notes: String(notes),
            },
            s.userId,
            nowIso
          );

          db.prepare(
            `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
          ).run(
            journal.id,
            journal.businessId,
            journal.dateIso,
            journal.referenceType,
            journal.referenceId,
            journal.description,
            JSON.stringify(journal.lines),
            journal.createdBy,
            journal.createdAt
          );

          insertAuditLogRow(db, {
            businessId: s.businessId,
            userId: s.userId,
            userName: s.name,
            userRole: s.role,
            action: direction === 'pay' ? 'ثبت پرداخت وجه به تأمین‌کننده' : 'ثبت دریافت وجه از مشتری',
            targetType: 'party',
            targetId: party.id,
            summary: `${direction === 'pay' ? 'پرداخت به' : 'دریافت از'} ${party.name} به مبلغ ${formatToman(amt)} (${
              channel === 'cash' ? 'صندوق' : 'بانک'
            })`,
            afterJson: JSON.stringify({ settlementId, partyId: party.id, direction, amountRial: amt, channel }),
          });

          return { statusCode: 200, body: { ok: true, journal } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ثبت تسویه حساب.' });
    }
  }
);

// Create New Product in Inventory / Catalog
app.post(
  '/api/products',
  requireAuth,
  requireRole(['owner', 'accountant', 'warehouse', 'buyer']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const {
      sku = '',
      barcode = '',
      name,
      unit = 'عدد',
      purchaseUnit = '',
      saleUnit = '',
      unitsPerBox,
      boxesPerCarton,
      packagingType = '',
      unitPriceRial = 0,
      wholesalePriceRial,
      institutionalPriceRial,
      vipPriceRial,
      costPriceRial = 0,
      stockQty = 0,
      minStockThreshold = 5,
      safetyStock,
      reorderPoint,
      leadTimeDays = 3,
      brand = '',
      model = '',
      sizeSpec = '',
      colorSpec = '',
      category = '',
      subCategory = '',
      technicalSpecs = [],
      storageCondition = '',
      storageLocation = '',
      imageDataUrl,
      variants = [],
      similarProductIds = [],
      substituteProductIds = [],
      trackBatches = false,
    } = body;

    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'نام کالا الزامی است.' });
      return;
    }

    const salePrice = Number(unitPriceRial);
    const costPrice = Number(costPriceRial);
    const qty = Number(stockQty);
    const minThr = Number(minStockThreshold);

    if (
      !Number.isSafeInteger(salePrice) ||
      salePrice < 0 ||
      !Number.isSafeInteger(costPrice) ||
      costPrice < 0 ||
      !Number.isSafeInteger(qty) ||
      qty < 0 ||
      !Number.isSafeInteger(minThr) ||
      minThr < 0
    ) {
      res.status(400).json({ error: 'قیمت و تعداد کالا باید عدد صحیح نامنفی باشد.' });
      return;
    }

    let validatedImage: string | null | undefined;
    try {
      validatedImage = validateOptionalImageDataUrl(imageDataUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تصویر کالا نامعتبر است.' });
      return;
    }

    const optInt = (v: unknown): number | null => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    };

    const countRow = db
      .prepare('SELECT COUNT(*) as c FROM products WHERE business_id = ?')
      .get(s.businessId) as { c: number };

    const id = `prd_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const finalSku = String(sku).trim() || `K-${101 + countRow.c}`;
    const nowIso = new Date().toISOString();

    const cleanSpecs = Array.isArray(technicalSpecs)
      ? technicalSpecs
          .map((t) => {
            const o = (t ?? {}) as Record<string, unknown>;
            return { key: String(o.key ?? '').trim(), value: String(o.value ?? '').trim() };
          })
          .filter((t) => t.key && t.value)
      : [];

    const cleanVariants = Array.isArray(variants)
      ? variants
          .map((v, idx) => {
            const o = (v ?? {}) as Record<string, unknown>;
            return {
              id: String(o.id || `var_${idx + 1}`),
              label: String(o.label ?? '').trim(),
              sku: o.sku ? String(o.sku).trim() : undefined,
              size: o.size ? String(o.size).trim() : undefined,
              color: o.color ? String(o.color).trim() : undefined,
            };
          })
          .filter((v) => v.label)
      : [];

    const cleanSim = Array.isArray(similarProductIds) ? similarProductIds.map((x) => String(x)).filter(Boolean) : [];
    const cleanSub = Array.isArray(substituteProductIds)
      ? substituteProductIds.map((x) => String(x)).filter(Boolean)
      : [];

    runInTransaction(db, () => {
      db.prepare(
        `INSERT INTO products (
          id, business_id, sku, barcode, name, unit, purchase_unit, sale_unit, units_per_box, boxes_per_carton, packaging_type,
          unit_price_rial, wholesale_price_rial, institutional_price_rial, vip_price_rial, cost_price_rial,
          stock_qty, min_stock_threshold, safety_stock, reorder_point, lead_time_days,
          brand, model, size_spec, color_spec, category, sub_category, technical_specs_json,
          storage_condition, storage_location, image_data_url, variants_json,
          similar_product_ids_json, substitute_product_ids_json, track_batches, version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(
        id,
        s.businessId,
        finalSku,
        String(barcode).trim() || null,
        String(name).trim(),
        String(unit).trim() || 'عدد',
        String(purchaseUnit).trim() || null,
        String(saleUnit).trim() || null,
        optInt(unitsPerBox),
        optInt(boxesPerCarton),
        String(packagingType).trim() || null,
        salePrice,
        optInt(wholesalePriceRial),
        optInt(institutionalPriceRial),
        optInt(vipPriceRial),
        costPrice,
        qty,
        minThr,
        optInt(safetyStock),
        optInt(reorderPoint) ?? minThr,
        optInt(leadTimeDays) ?? 3,
        String(brand).trim() || null,
        String(model).trim() || null,
        String(sizeSpec).trim() || null,
        String(colorSpec).trim() || null,
        String(category).trim() || null,
        String(subCategory).trim() || null,
        cleanSpecs.length > 0 ? JSON.stringify(cleanSpecs) : null,
        String(storageCondition).trim() || null,
        String(storageLocation).trim() || null,
        validatedImage ?? null,
        cleanVariants.length > 0 ? JSON.stringify(cleanVariants) : null,
        cleanSim.length > 0 ? JSON.stringify(cleanSim) : null,
        cleanSub.length > 0 ? JSON.stringify(cleanSub) : null,
        trackBatches ? 1 : 0,
        nowIso
      );

      if (qty > 0) {
        db.prepare(
          `INSERT INTO stock_valuation_layers (
            id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
            unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
          ) VALUES (?, ?, ?, NULL, NULL, 'opening', ?, ?, ?, ?, ?, ?)`
        ).run(`svl_open_${id}`, s.businessId, id, id, costPrice, qty, qty, todayIsoDate(), nowIso);
      }

      insertAuditLogRow(db, {
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'تعریف کالای جدید در کاتالوگ',
        targetType: 'product',
        targetId: id,
        summary: `کالای «${String(name).trim()}» با موجودی اولیه ${qty} ${String(unit).trim() || 'عدد'} ثبت شد`,
      });
    });

    res.json({ id, sku: finalSku });
  }
);

// Adjust Inventory Stock (In / Out / Count Set)
app.post(
  '/api/products/:id/adjust',
  requireAuth,
  requireRole(['owner', 'accountant', 'warehouse']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { mode = 'in', qty, reason = 'اصلاح دستی موجودی' } = req.body ?? {};
    const q = Number(qty);
    if (!Number.isSafeInteger(q) || q < 0) {
      res.status(400).json({ error: 'تعداد باید عدد صحیح نامنفی باشد.' });
      return;
    }

    try {
      const nextStock = runInTransaction(db, () => {
        const product = db
          .prepare('SELECT id, name, unit, stock_qty, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
          .get(String(req.params.id), s.businessId) as
          | { id: string; name: string; unit: string; stock_qty: number; cost_price_rial: number }
          | undefined;

        if (!product) {
          throw new HttpServiceError(404, 'کالای انتخاب‌شده یافت نشد.');
        }

        const updatedStock =
          mode === 'set' ? q : mode === 'out' ? Math.max(0, product.stock_qty - q) : product.stock_qty + q;
        const delta = updatedStock - product.stock_qty;
        const nowIso = new Date().toISOString();

        db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          updatedStock,
          nowIso,
          product.id,
          s.businessId
        );

        if (delta > 0) {
          db.prepare(
            `INSERT INTO stock_valuation_layers (
              id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
              unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
            ) VALUES (?, ?, ?, NULL, NULL, 'adjustment', ?, ?, ?, ?, ?, ?)`
          ).run(
            `svl_adj_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            s.businessId,
            product.id,
            product.id,
            Math.max(0, product.cost_price_rial),
            delta,
            delta,
            todayIsoDate(),
            nowIso
          );
        } else if (delta < 0) {
          let toDeduct = Math.abs(delta);
          const layers = db
            .prepare(
              'SELECT id, remaining_qty FROM stock_valuation_layers WHERE business_id = ? AND product_id = ? AND remaining_qty > 0 ORDER BY acquired_date_iso ASC, created_at ASC'
            )
            .all(s.businessId, product.id) as Array<{ id: string; remaining_qty: number }>;
          for (const l of layers) {
            if (toDeduct <= 0) break;
            const take = Math.min(toDeduct, l.remaining_qty);
            db.prepare('UPDATE stock_valuation_layers SET remaining_qty = remaining_qty - ? WHERE id = ?').run(
              take,
              l.id
            );
            toDeduct -= take;
          }
        }

        const defaultWh = db
          .prepare('SELECT id FROM warehouses WHERE business_id = ? ORDER BY is_default DESC LIMIT 1')
          .get(s.businessId) as { id: string } | undefined;

        if (delta !== 0) {
          db.prepare(
            `INSERT INTO inventory_movements (id, business_id, product_id, warehouse_id, batch_id, movement_type, qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at)
             VALUES (?, ?, ?, ?, NULL, 'adjustment', ?, ?, 'manual_adjust', ?, ?, ?, ?)`
          ).run(
            `mov_adj_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            s.businessId,
            product.id,
            defaultWh?.id ?? 'wh_default',
            delta,
            product.cost_price_rial,
            product.id,
            String(reason).trim(),
            s.userId,
            nowIso
          );
        }

        const modeLabel = mode === 'set' ? 'شمارش و تعدیل موجودی' : mode === 'out' ? 'خروج کالا از انبار' : 'ورود کالا به انبار';
        insertAuditLogRow(db, {
          businessId: s.businessId,
          userId: s.userId,
          userName: s.name,
          userRole: s.role,
          action: modeLabel,
          targetType: 'product',
          targetId: product.id,
          summary: `${product.name}: از ${product.stock_qty} به ${updatedStock} ${product.unit} (${String(reason).trim()})`,
          beforeJson: JSON.stringify({ stockQty: product.stock_qty }),
          afterJson: JSON.stringify({ stockQty: updatedStock }),
        });

        return updatedStock;
      });

      res.json({ ok: true, stockQty: nextStock });
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تعدیل موجودی.' });
    }
  }
);

// Current AI Runtime Status (explicit online vs local fallback telemetry)
app.get('/api/ai/status', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.query.refresh === '1') {
    clearAiRuntimeCooldown();
  }
  const modeParam = req.query.providerMode === 'local' ? 'local' : undefined;
  res.json({ aiStatus: getDefaultAiStatus(modeParam) });
});

// AI Command Parser (never computes numbers; understands full scoped business context!)
app.post('/api/ai/command', requireAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const { text, providerMode } = req.body ?? {};
  if (!text || String(text).trim().length < 2) {
    res.status(400).json({ error: 'متن دستور را وارد کنید.' });
    return;
  }

  let scopedParties: Array<{ id: string; name: string; type: string }> = [];
  let scopedProducts: Array<{ id: string; name: string; unit: string; unitPriceRial: number; stockQty?: number }> = [];
  let businessSummary: {
    businessName: string;
    tradeSegment: string;
    activeRole: string;
    warehouses: string[];
    cashAndBankTomanText: string;
    receivables7dText: string;
    payables7dText: string;
    operatingProfitText: string;
    bouncedChecksCount: number;
    dueSoonChecksCount: number;
    lowStockNames: string[];
    overdueCustomers: Array<{ name: string; balanceText: string; overdueDays: number }>;
    pendingReviewsCount: number;
  } | undefined;

  try {
    const snapshot = getUserScopedWorkspaceSnapshot(
      db,
      { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
      { includeWorkTasks: false }
    );
    scopedParties = snapshot.parties.map((p) => ({ id: p.id, name: p.name, type: p.type }));
    scopedProducts = snapshot.products.map((p) => ({
      id: p.id,
      name: p.name,
      unit: p.unit,
      unitPriceRial: p.unitPriceRial,
      stockQty: p.stockQty,
    }));

    const today = todayIsoDate();
    const liquidity = computeLiquiditySummary(
      snapshot.journalEntries,
      snapshot.invoices,
      snapshot.checks,
      today
    );
    const pnl = computeProfitAndLoss(snapshot.journalEntries);
    const partyBalances = computePartyBalances(
      snapshot.parties,
      snapshot.invoices,
      snapshot.checks,
      snapshot.journalEntries,
      today
    );
    businessSummary = {
      businessName: snapshot.business.name,
      tradeSegment: snapshot.business.tradeSegment,
      activeRole: s.role,
      warehouses: snapshot.warehouses.map((w) => w.name),
      cashAndBankTomanText: formatToman(liquidity.totalLiquidRial),
      receivables7dText: formatToman(liquidity.receivablesDue7DaysRial),
      payables7dText: formatToman(liquidity.payablesDue7DaysRial),
      operatingProfitText: formatToman(pnl.operatingProfitRial),
      bouncedChecksCount: snapshot.checks.filter((c) => c.status === 'bounced').length,
      dueSoonChecksCount: snapshot.checks.filter(
        (c) =>
          (c.status === 'in_flow' || c.status === 'deposited') &&
          getCheckReminderStage(c.dueDateIso, today) !== null
      ).length,
      lowStockNames: snapshot.products
        .filter((p) => p.stockQty <= p.minStockThreshold)
        .slice(0, 8)
        .map((p) => p.name),
      overdueCustomers: partyBalances
        .filter((p) => p.netReceivableRial > 0)
        .sort((a, b) => b.netReceivableRial - a.netReceivableRial)
        .slice(0, 5)
        .map((p) => ({
          name: p.partyName,
          balanceText: formatToman(p.netReceivableRial),
          overdueDays: p.maxOverdueDays,
        })),
      pendingReviewsCount: snapshot.reviewQueue.filter((r) => r.status === 'pending').length,
    };
  } catch {
    const rawParties = db
      .prepare('SELECT id, name, type FROM parties WHERE business_id = ?')
      .all(s.businessId) as Array<{ id: string; name: string; type: string }>;
    const rawProducts = db
      .prepare('SELECT id, name, unit, unit_price_rial FROM products WHERE business_id = ?')
      .all(s.businessId) as Array<{ id: string; name: string; unit: string; unit_price_rial: number }>;
    scopedParties = rawParties;
    scopedProducts = rawProducts.map((p) => ({
      id: p.id,
      name: p.name,
      unit: p.unit,
      unitPriceRial: p.unit_price_rial,
    }));
  }

  try {
    const preferred = providerMode === 'local' ? 'local' : 'gemini';
    const { result: parsed, aiStatus } = await runAiTaskWithFallback(preferred, (provider) =>
      provider.parseCommand(String(text), {
        parties: scopedParties,
        products: scopedProducts,
        businessSummary,
      })
    );

    // If AI returned a sale or purchase draft with valid party and lines, run deterministic engine for ALL numbers!
    if (
      (parsed.action === 'create_sale_draft' || parsed.action === 'create_purchase_draft') &&
      parsed.partyId &&
      parsed.lines &&
      parsed.lines.length > 0 &&
      parsed.lines.every((l) => typeof l.unitPriceRial === 'number' && l.unitPriceRial > 0)
    ) {
      const issueDateIso = todayIsoDate();
      const dueDateIso = computeDueIsoFromDays(issueDateIso, parsed.dueDays);
      const computed = computeInvoiceTotals({
        type: parsed.action === 'create_purchase_draft' ? 'purchase' : 'sale',
        partyId: parsed.partyId,
        issueDateIso,
        dueDateIso,
        lines: parsed.lines.map((l) => ({
          productId: l.productId,
          description: l.description,
          qty: l.qty,
          unit: l.unit,
          unitPriceRial: l.unitPriceRial!,
        })),
      });
      res.json({
        parsed,
        aiStatus,
        draftPreview: {
          type: parsed.action === 'create_purchase_draft' ? 'purchase' : 'sale',
          partyId: parsed.partyId,
          partyName: parsed.partyName,
          issueDateIso,
          dueDateIso,
          paymentMode: parsed.paymentMode ?? 'credit',
          computed,
        },
      });
      return;
    }

    res.json({ parsed, aiStatus, draftPreview: null });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در تحلیل دستور هوشمند.',
    });
  }
});

// AI Voice -> Transcribe (Gemini 3.5 Transcribe) -> Structured Draft Preview (deterministic numbers only)
app.post('/api/ai/transcribe-command', requireAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const { audioDataUrl, transcript: providedTranscript, providerMode, lang } = req.body ?? {};
  const transcribeOnly = req.body?.transcribeOnly === true;
  const cleanLang: 'fa' | 'en' = lang === 'en' ? 'en' : 'fa';

  let transcript = typeof providedTranscript === 'string' ? providedTranscript.trim() : '';

  if (!transcript) {
    if (!audioDataUrl || typeof audioDataUrl !== 'string' || !audioDataUrl.startsWith('data:audio/')) {
      res.status(400).json({ error: 'فایل صوتی معتبر ارسال نشده است.' });
      return;
    }
    const match = audioDataUrl.match(/^data:(audio\/[^;]+)(?:;[^,]+)*;base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'فرمت فایل صوتی پشتیبانی نمی‌شود.' });
      return;
    }

    let mimeType: string;
    let base64Data: string;
    try {
      const validated = validateBase64Audio(match[2], match[1]);
      mimeType = validated.mimeType;
      base64Data = validated.cleanBase64;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فایل صوتی نامعتبر است.' });
      return;
    }

    if (providerMode === 'local' || !isGeminiConfigured()) {
      res.status(503).json({
        error: 'تبدیل گفتار سرور نیازمند اتصال آنلاین هوش مصنوعی است؛ می‌توانید از تشخیص گفتار مرورگر یا تایپ دستور استفاده کنید.',
        aiStatus: getDefaultAiStatus('local'),
      });
      return;
    }

    try {
      transcript = await transcribeAudioCommand(base64Data, mimeType, cleanLang);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('صدایی در فایل ارسالی تشخیص داده نشد')) {
        res.status(400).json({ error: msg });
        return;
      }
      const aiStatus = recordAiFallback(AI_MODELS.transcribe, err, 30_000);
      res.status(503).json({
        error: aiStatus.reason || 'تبدیل صدا موقتاً در دسترس نیست. لطفاً دستور را تایپ کنید.',
        aiStatus,
      });
      return;
    }
  }

  // Voice in the conversational assistant needs transcription only. Running the old
  // command parser here would call a second model before the actual agent answers.
  if (transcribeOnly) {
    res.json({ transcript });
    return;
  }

  const parties = db
    .prepare('SELECT id, name, type FROM parties WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; type: string }>;
  const products = db
    .prepare('SELECT id, name, unit, unit_price_rial, sku FROM products WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; unit: string; unit_price_rial: number; sku?: string | null }>;

  try {
    const preferred = providerMode === 'local' ? 'local' : 'gemini';
    const { result: parsed, aiStatus } = await runAiTaskWithFallback(preferred, (provider) =>
      provider.parseCommand(transcript, {
        parties,
        products: products.map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          unitPriceRial: p.unit_price_rial,
        })),
      })
    );

    if (
      (parsed.action === 'create_sale_draft' || parsed.action === 'create_purchase_draft') &&
      parsed.partyId &&
      parsed.lines &&
      parsed.lines.length > 0 &&
      parsed.lines.every((l) => typeof l.unitPriceRial === 'number' && l.unitPriceRial > 0)
    ) {
      const issueDateIso = todayIsoDate();
      const dueDateIso = computeDueIsoFromDays(issueDateIso, parsed.dueDays);
      const computed = computeInvoiceTotals({
        type: parsed.action === 'create_purchase_draft' ? 'purchase' : 'sale',
        partyId: parsed.partyId,
        issueDateIso,
        dueDateIso,
        lines: parsed.lines.map((l) => ({
          productId: l.productId,
          description: l.description,
          qty: l.qty,
          unit: l.unit,
          unitPriceRial: l.unitPriceRial!,
        })),
      });
      res.json({
        transcript,
        parsed,
        aiStatus,
        draftPreview: {
          type: parsed.action === 'create_purchase_draft' ? 'purchase' : 'sale',
          partyId: parsed.partyId,
          partyName: parsed.partyName,
          issueDateIso,
          dueDateIso,
          paymentMode: parsed.paymentMode ?? 'credit',
          computed,
        },
      });
      return;
    }

    res.json({ transcript, parsed, aiStatus, draftPreview: null });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در تحلیل دستور صوتی.',
    });
  }
});

// Historical document intelligence: classify and extract archival files without posting financial data.
app.post(
  '/api/ai/historical-documents/analyze',
  requireAuth,
  requireRole(['owner', 'accountant']),
  aiRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    const session = req.session!;
    const { fileDataUrl, sourceName, providerMode } = req.body ?? {};
    if (providerMode === 'local' || !isGeminiConfigured()) {
      res.status(503).json({
        error: 'تشخیص اسناد قدیمی به مدل چندرسانه‌ای آنلاین نیاز دارد. کلید Gemini سرور را تنظیم کنید.',
        aiStatus: getDefaultAiStatus('local'),
      });
      return;
    }
    if (typeof fileDataUrl !== 'string') {
      res.status(400).json({ error: 'فایل PDF یا تصویر برای تحلیل ارسال نشده است.' });
      return;
    }

    let mimeType = '';
    let base64Data = '';
    if (fileDataUrl.startsWith('data:application/pdf;base64,')) {
      const clean = fileDataUrl.slice('data:application/pdf;base64,'.length).trim();
      if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) {
        res.status(400).json({ error: 'ساختار فایل PDF نامعتبر است.' });
        return;
      }
      const approxBytes = Math.floor((clean.length * 3) / 4);
      if (approxBytes <= 0 || approxBytes > 6 * 1024 * 1024) {
        res.status(413).json({ error: 'حجم هر فایل PDF باید حداکثر ۶ مگابایت باشد.' });
        return;
      }
      mimeType = 'application/pdf';
      base64Data = clean;
    } else {
      const match = fileDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({ error: 'فرمت فایل پشتیبانی نمی‌شود؛ PDF، JPG، PNG یا WebP انتخاب کنید.' });
        return;
      }
      try {
        const validated = validateBase64Image(match[2], match[1]);
        mimeType = validated.mimeType;
        base64Data = validated.cleanBase64;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تصویر نامعتبر است.' });
        return;
      }
    }

    const cleanSourceName =
      typeof sourceName === 'string' && sourceName.trim().length > 0
        ? sourceName.replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(0, 180)
        : 'historical-document';
    const cooldown = getActiveFallbackCooldown();
    if (cooldown) {
      res.status(503).json({
        error: `${cooldown.reason}. تحلیل سند آرشیوی فعلاً در دسترس نیست؛ فایل اصلی شما ذخیره نشده است.`,
        aiStatus: cooldown,
      });
      return;
    }

    try {
      const provider = getActiveAiProvider('gemini');
      const analysis = await provider.analyzeHistoricalDocument(base64Data, mimeType, cleanSourceName);
      const aiStatus = recordAiOnlineSuccess(AI_MODELS.fastMultimodal);
      const intakeId = `hdi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const sourceHash = createHash('sha256').update(Buffer.from(base64Data, 'base64')).digest('hex');
      const createdAtIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO ai_historical_document_intakes (
          id, business_id, created_by_user_id, source_name, source_mime_type,
          source_sha256, document_kind, overall_confidence, analysis_json, created_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        intakeId,
        session.businessId,
        session.userId,
        cleanSourceName,
        mimeType,
        sourceHash,
        analysis.documentKind,
        analysis.overallConfidence,
        JSON.stringify(analysis),
        createdAtIso
      );

      appendAuditLog({
        businessId: session.businessId,
        userId: session.userId,
        userName: session.name,
        userRole: session.role,
        action: 'تحلیل سند آرشیوی با هوش مصنوعی',
        targetType: 'ai_historical_document',
        targetId: intakeId,
        summary: `سند «${cleanSourceName}» به‌عنوان «${analysis.documentKind}» تحلیل شد؛ ${analysis.records.length} ردیف استخراج شد. فایل اصلی ذخیره نشد.`,
      });

      res.status(201).json({ intakeId, sourceName: cleanSourceName, createdAtIso, analysis, aiStatus });
    } catch (err) {
      const aiStatus = recordAiFallback(AI_MODELS.fastMultimodal, err);
      res.status(503).json({
        error: err instanceof Error ? err.message : 'تحلیل سند آرشیوی ناموفق بود.',
        aiStatus,
      });
    }
  }
);

app.get(
  '/api/ai/historical-documents',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const session = req.session!;
    const rows = db.prepare(
      `SELECT id, source_name, document_kind, overall_confidence, created_at_iso, analysis_json
       FROM ai_historical_document_intakes
       WHERE business_id = ? AND created_by_user_id = ?
       ORDER BY created_at_iso DESC LIMIT 30`
    ).all(session.businessId, session.userId) as Array<{
      id: string;
      source_name: string;
      document_kind: string;
      overall_confidence: number;
      created_at_iso: string;
      analysis_json: string;
    }>;
    res.json({
      documents: rows.map((row) => ({
        intakeId: row.id,
        sourceName: row.source_name,
        documentKind: row.document_kind,
        overallConfidence: row.overall_confidence,
        createdAtIso: row.created_at_iso,
        analysis: JSON.parse(row.analysis_json),
      })),
    });
  }
);

// AI Photo / PDF -> Invoice OCR (isolated behind provider interface, inserts into Review Queue, NEVER auto-saves!)
app.post('/api/ai/ocr-invoice', requireAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const { imageDataUrl, title = 'سند فاکتور جدید', providerMode } = req.body ?? {};
  const isImageData =
    typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:image/');
  const isPdfData =
    typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:application/pdf;base64,');
  if (!imageDataUrl || typeof imageDataUrl !== 'string' || (!isImageData && !isPdfData)) {
    res.status(400).json({ error: 'فایل معتبر تصویر (JPG/PNG/WebP) یا PDF ارسال نشده است.' });
    return;
  }

  let mimeType: string;
  let base64Data: string;
  if (isPdfData) {
    const cleanPdfBase64 = imageDataUrl.slice('data:application/pdf;base64,'.length).trim();
    if (!cleanPdfBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanPdfBase64)) {
      res.status(400).json({ error: 'ساختار فایل PDF نامعتبر است.' });
      return;
    }
    const approxBytes = Math.floor((cleanPdfBase64.length * 3) / 4);
    if (approxBytes <= 0 || approxBytes > 6 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم فایل PDF باید کمتر از ۶ مگابایت باشد.' });
      return;
    }
    if (providerMode === 'local') {
      res.status(503).json({
        error:
          'استخراج خودکار فایل PDF نیازمند سرویس آنلاین هوش مصنوعی (پیکربندی کلید API سرور) است و در حالت آفلاین انجام نمی‌شود.',
        aiStatus: getDefaultAiStatus('local'),
      });
      return;
    }
    mimeType = 'application/pdf';
    base64Data = cleanPdfBase64;
  } else {
    const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'فرمت تصویر پشتیبانی نمی‌شود.' });
      return;
    }
    try {
      const validated = validateBase64Image(match[2], match[1]);
      mimeType = validated.mimeType;
      base64Data = validated.cleanBase64;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تصویر نامعتبر است.' });
      return;
    }
  }

  const parties = db
    .prepare('SELECT id, name, type FROM parties WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; type: string }>;
  const products = db
    .prepare('SELECT id, name, unit, unit_price_rial, sku FROM products WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; unit: string; unit_price_rial: number; sku?: string | null }>;

  try {
    const cooldown = providerMode === 'local' ? null : getActiveFallbackCooldown();
    if (cooldown) {
      res.status(503).json({
        error: `${cooldown.reason}. تصویر در این حالت بدون هوش مصنوعی آنلاین قابل استخراج خودکار نیست؛ چند لحظه دیگر دوباره امتحان کنید یا فاکتور را دستی ثبت کنید.`,
        aiStatus: cooldown,
      });
      return;
    }
    const provider = getActiveAiProvider(providerMode === 'local' ? 'local' : undefined);
    const extracted = await provider.extractInvoiceFromImage(base64Data, mimeType, {
      parties,
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        unit: p.unit,
        unitPriceRial: p.unit_price_rial,
      })),
    });
    const onlineStatus = recordAiOnlineSuccess(AI_MODELS.fastMultimodal);

    const expectedPartyType =
      extracted.invoiceType === 'purchase' || extracted.invoiceType === 'purchase_return'
        ? 'supplier'
        : 'customer';
    const normalizedPartyName = normalizePersianTight(String(extracted.partyName ?? ''));
    const matchingPartyCandidates = normalizedPartyName
      ? parties.filter(
          (p) =>
            (p.type === expectedPartyType || p.type === 'both') &&
            normalizePersianTight(p.name) === normalizedPartyName
        )
      : [];
    const matchedParty = matchingPartyCandidates.length === 1 ? matchingPartyCandidates[0] : undefined;
    const reviewedLines = extracted.lines.map((line) => ({
      ...line,
      ...(extracted.invoiceType === 'purchase'
        ? {
            productMatchCandidates: suggestPurchaseProductMatches(
              line.description,
              products.map((product) => ({ id: product.id, name: product.name, sku: product.sku }))
            ),
          }
        : {}),
    }));
    const computedCheck =
      extracted.lines.length > 0
        ? computeInvoiceTotals({
            type: extracted.invoiceType,
            partyId: matchedParty?.id ?? 'unknown',
            issueDateIso: extracted.issueDateIso,
            dueDateIso: extracted.issueDateIso,
            lines: extracted.lines.map((l) => ({
              description: l.description,
              qty: l.qty,
              unit: l.unit,
              unitPriceRial: l.unitPriceRial,
            })),
          })
        : undefined;

    const reviewItem: OcrReviewItem = {
      id: `rev_${Date.now()}`,
      businessId: s.businessId,
      kind: 'invoice_photo',
      title: String(title),
      imageDataUrl,
      invoiceType: extracted.invoiceType,
      partyName: extracted.partyName,
      partyId: matchedParty?.id,
      issueDateIso: extracted.issueDateIso,
      dueDateIso: extracted.issueDateIso,
      lines: reviewedLines,
      extractedTotalRial: extracted.extractedPrintedTotalRial,
      computedCheck,
      fields: extracted.fields,
      status: 'pending',
      createdAt: new Date().toISOString(),
      providerName: extracted.providerName,
    };

    db.prepare(
      `INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      reviewItem.id,
      reviewItem.businessId,
      reviewItem.kind,
      reviewItem.title,
      reviewItem.imageDataUrl ?? null,
      JSON.stringify(reviewItem),
      reviewItem.createdAt,
      reviewItem.providerName
    );

    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'ارسال تصویر به صف بررسی',
      targetType: 'review_queue',
      targetId: reviewItem.id,
      summary: `استخراج تصویر «${reviewItem.title}» در صف تأیید قرار گرفت`,
    });

    res.json({ reviewItem, aiStatus: onlineStatus });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const aiStatus =
      providerMode === 'local' || rawMsg.includes('آفلاین')
        ? getDefaultAiStatus('local')
        : recordAiFallback(AI_MODELS.fastMultimodal, err);
    const friendly = rawMsg.includes('آفلاین')
      ? rawMsg
      : aiStatus.reason || 'سرویس آنلاین استخراج تصویر موقتاً در دسترس نیست. چند ثانیه دیگر دوباره امتحان کنید یا فاکتور را دستی ثبت کنید.';
    res.status(503).json({
      error: friendly,
      aiStatus,
    });
  }
});

// AI Photo -> Check OCR (returns structured draft for user verification, NEVER auto-saves!)
app.post('/api/ai/ocr-check', requireAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const { imageDataUrl, providerMode } = req.body ?? {};
  if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
    res.status(400).json({ error: 'تصویر معتبر چک ارسال نشده است.' });
    return;
  }
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    res.status(400).json({ error: 'فرمت تصویر پشتیبانی نمی‌شود.' });
    return;
  }
  let mimeType: string;
  let base64Data: string;
  try {
    const validated = validateBase64Image(match[2], match[1]);
    mimeType = validated.mimeType;
    base64Data = validated.cleanBase64;
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تصویر نامعتبر است.' });
    return;
  }

  const parties = db
    .prepare('SELECT id, name, type FROM parties WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; type: string }>;
  const products = db
    .prepare('SELECT id, name, unit, unit_price_rial FROM products WHERE business_id = ?')
    .all(s.businessId) as Array<{ id: string; name: string; unit: string; unit_price_rial: number }>;

  try {
    const cooldown = providerMode === 'local' ? null : getActiveFallbackCooldown();
    if (cooldown) {
      res.status(503).json({
        error: `${cooldown.reason}. لطفاً چند لحظه دیگر تلاش کنید یا مشخصات چک را دستی وارد کنید.`,
        aiStatus: cooldown,
      });
      return;
    }
    const provider = getActiveAiProvider(providerMode === 'local' ? 'local' : undefined);
    const extracted = await provider.extractCheckFromImage(base64Data, mimeType, {
      parties,
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        unit: p.unit,
        unitPriceRial: p.unit_price_rial,
      })),
    });
    const onlineStatus = recordAiOnlineSuccess(AI_MODELS.fastMultimodal);

    const matchedParty =
      parties.find((p) => persianMatch(p.name, extracted.partyName)) ??
      parties.find((p) => p.type === 'customer') ??
      parties[0];

    res.json({
      extracted: {
        ...extracted,
        partyId: matchedParty?.id ?? '',
      },
      aiStatus: onlineStatus,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const aiStatus =
      providerMode === 'local' || rawMsg.includes('آفلاین')
        ? getDefaultAiStatus('local')
        : recordAiFallback(AI_MODELS.fastMultimodal, err);
    const friendly = rawMsg.includes('آفلاین')
      ? rawMsg
      : aiStatus.reason || 'خواندن آنلاین تصویر چک موقتاً در دسترس نیست. لطفاً چند لحظه دیگر تلاش کنید یا مشخصات چک را دستی وارد کنید.';
    res.status(503).json({
      error: friendly,
      aiStatus,
    });
  }
});

// AI conversation APIs are strictly scoped to the authenticated business and user.
app.get('/api/ai/advisor/conversations', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const requestedLimit = Number(req.query.limit);
  const limit = Number.isFinite(requestedLimit) ? requestedLimit : 20;
  const conversations = listAiAssistantConversations(
    db,
    { businessId: s.businessId, userId: s.userId },
    limit
  );
  res.json({ conversations });
});

app.get('/api/ai/advisor/conversations/:id', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const conversationId = String(req.params.id ?? '').slice(0, 100);
  const conversation = loadAiAssistantConversation(
    db,
    { businessId: s.businessId, userId: s.userId },
    conversationId,
    80
  );
  if (!conversation) {
    res.status(404).json({ error: 'گفتگو در حساب فعلی پیدا نشد.' });
    return;
  }
  res.json({ conversation });
});

app.get('/api/ai/advisor/conversation/latest', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const conversation = loadLatestAiAssistantConversation(db, { businessId: s.businessId, userId: s.userId }, 50);
  res.json({ conversation });
});

app.post('/api/ai/advisor/conversation', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const owner = { businessId: s.businessId, userId: s.userId };
  const conversationId = createAiAssistantConversation(db, owner);
  res.status(201).json({ conversationId });
});

// Personal assistant memory is visible and removable only by its owner within this business.
app.get('/api/ai/advisor/memories', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  res.json({
    memories: listAiUserMemories(db, { businessId: s.businessId, userId: s.userId }, 50),
    maxMemories: 100,
  });
});

app.delete('/api/ai/advisor/memories/:id', requireAuth, aiRateLimiter, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  const memoryId = String(req.params.id ?? '').slice(0, 100);
  const deleted = deleteAiUserMemory(db, { businessId: s.businessId, userId: s.userId }, memoryId);
  if (!deleted) {
    res.status(404).json({ error: 'این حافظه در حساب فعلی پیدا نشد.' });
    return;
  }
  appendAuditLog({
    businessId: s.businessId,
    userId: s.userId,
    userName: s.name ?? 'کاربر',
    userRole: s.role,
    action: 'حذف حافظه شخصی دستیار',
    targetType: 'ai_user_memory',
    targetId: memoryId,
    summary: 'یک مورد از حافظه شخصی دستیار حذف شد.',
  });
  res.json({ deleted: true });
});

// AI Business Advisor / Copilot (uses ONLY deterministic numbers computed on server)
app.post('/api/ai/advisor', requireAuth, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  const requestStartedAt = performance.now();
  const s = req.session!;
  const { question, providerMode, lang } = req.body ?? {};
  if (typeof question !== 'string' || question.trim().length < 2) {
    res.status(400).json({ error: 'سؤال یا درخواست خود را بنویسید.' });
    return;
  }

  let snapshot;
  try {
    snapshot = getUserScopedWorkspaceSnapshot(
      db,
      { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
      { includeWorkTasks: true }
    );
  } catch (err) {
    if (err instanceof HttpServiceError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
    return;
  }

  const owner = { businessId: s.businessId, userId: s.userId };
  const suppliedConversationId = typeof req.body?.conversationId === 'string'
    ? req.body.conversationId.trim().slice(0, 100)
    : '';
  const conversationId = suppliedConversationId || createAiAssistantConversation(db, owner);
  if (suppliedConversationId && !isAiAssistantConversationOwned(db, owner, conversationId)) {
    res.status(404).json({ error: 'گفتگوی دستیار در حساب فعلی پیدا نشد.' });
    return;
  }

  const requestId = typeof req.body?.requestId === 'string' && req.body.requestId.trim()
    ? req.body.requestId.trim().slice(0, 100)
    : randomUUID();
  const savedResponse = loadAiAssistantResponseForRequest(db, owner, conversationId, requestId);
  if (savedResponse) {
    res.json({
      conversationId,
      answer: {
        providerName: savedResponse.providerName,
        reply: savedResponse.content,
        suggestedActions: savedResponse.suggestedActions,
      },
      toolsUsed: Array.isArray(savedResponse.responseMetadata?.toolsUsed)
        ? savedResponse.responseMetadata.toolsUsed.filter((item): item is string => typeof item === 'string').slice(0, 20)
        : [],
      preparedDraft: savedResponse.responseMetadata?.preparedDraft ?? undefined,
      memorySaved: savedResponse.responseMetadata?.memorySaved ?? undefined,
      aiStatus: savedResponse.responseMetadata?.aiStatus ?? undefined,
      executionMetrics: savedResponse.responseMetadata?.executionMetrics ?? undefined,
      processingMs: typeof savedResponse.responseMetadata?.processingMs === 'number'
        ? savedResponse.responseMetadata.processingMs
        : Math.max(0, Math.round(performance.now() - requestStartedAt)),
      replayed: true,
    });
    return;
  }

  const history = loadAiAssistantHistory(db, owner, conversationId, 8);
  const savedUserMessage = appendAiAssistantMessage(db, {
    ...owner,
    conversationId,
    role: 'user',
    requestId,
    content: question.slice(0, 1200),
  });
  if (!savedUserMessage) {
    res.status(409).json({ error: 'این پیام قبلاً دریافت شده و هنوز پاسخ آن آماده نشده است.' });
    return;
  }

  try {
    const rawUi = req.body?.uiContext && typeof req.body.uiContext === 'object'
      ? req.body.uiContext as Record<string, unknown>
      : {};
    const result = await runBusinessAgent({
      question: question.slice(0, 1200),
      history,
      snapshot,
      session: { userId: s.userId, role: s.role, name: s.name },
      providerMode: providerMode === 'local' ? 'local' : 'gemini',
      lang: lang === 'en' ? 'en' : snapshot.business.settings.language ?? 'fa',
      uiContext: {
        activeWorkspace: typeof rawUi.activeWorkspace === 'string' ? rawUi.activeWorkspace.slice(0, 60) : undefined,
        activeSubTab: typeof rawUi.activeSubTab === 'string' ? rawUi.activeSubTab.slice(0, 60) : undefined,
        selectedEntityType: typeof rawUi.selectedEntityType === 'string' ? rawUi.selectedEntityType.slice(0, 40) : undefined,
        selectedEntityId: typeof rawUi.selectedEntityId === 'string' ? rawUi.selectedEntityId.slice(0, 80) : undefined,
      },
    });
    const processingMs = Math.max(0, Math.round(performance.now() - requestStartedAt));
    const assistantSaved = appendAiAssistantMessage(db, {
      ...owner,
      conversationId,
      role: 'assistant',
      requestId,
      content: result.reply,
      providerName: result.providerName,
      suggestedActions: result.suggestedActions,
      responseMetadata: {
        toolsUsed: result.toolsUsed,
        preparedDraft: result.preparedDraft ?? null,
        memorySaved: result.memorySaved ?? null,
        aiStatus: result.aiStatus ?? null,
        executionMetrics: result.executionMetrics ?? null,
        processingMs,
      },
    });
    if (!assistantSaved) {
      const replay = loadAiAssistantResponseForRequest(db, owner, conversationId, requestId);
      if (replay) {
        res.json({
          conversationId,
          answer: { providerName: replay.providerName, reply: replay.content, suggestedActions: replay.suggestedActions },
          toolsUsed: Array.isArray(replay.responseMetadata?.toolsUsed)
            ? replay.responseMetadata.toolsUsed.filter((item): item is string => typeof item === 'string').slice(0, 20)
            : result.toolsUsed,
          preparedDraft: replay.responseMetadata?.preparedDraft ?? undefined,
          memorySaved: replay.responseMetadata?.memorySaved ?? undefined,
          aiStatus: replay.responseMetadata?.aiStatus ?? result.aiStatus,
          executionMetrics: replay.responseMetadata?.executionMetrics ?? result.executionMetrics,
          processingMs: typeof replay.responseMetadata?.processingMs === 'number'
            ? replay.responseMetadata.processingMs
            : Math.max(0, Math.round(performance.now() - requestStartedAt)),
          replayed: true,
        });
        return;
      }
      throw new Error('پاسخ دستیار ذخیره نشد؛ لطفاً دوباره تلاش کنید.');
    }

    res.json({
      conversationId,
      answer: {
        providerName: result.providerName,
        reply: result.reply,
        suggestedActions: result.suggestedActions,
      },
      aiStatus: result.aiStatus,
      toolsUsed: result.toolsUsed,
      preparedDraft: result.preparedDraft,
      memorySaved: result.memorySaved,
      executionMetrics: result.executionMetrics,
      processingMs,
    });
  } catch (err) {
    appendAiAssistantMessage(db, {
      ...owner,
      conversationId,
      role: 'assistant',
      requestId,
      content: 'این پیام دریافت شد، اما پاسخ کامل نشد. می‌توانید درخواست را دوباره ارسال کنید.',
      providerName: 'Beris System',
    });
    res.status(500).json({
      error: err instanceof Error ? err.message : 'خطا در اجرای عامل هوشمند.',
      conversationId,
    });
  }
});

// Approve or Reject Review Queue Item -> Atomic Idempotent Invoice, Inventory Valuation & Journal creation
app.post(
  '/api/review-queue/:id/resolve',
  requireAuth,
  requireRole(['owner', 'accountant', 'salesperson']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { decision, editedLines, editedPartyId, editedIssueDateIso, verifiedFieldKeys } = req.body ?? {};
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: resolveReviewItemTx(db, {
            actor: { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            reviewId: String(req.params.id),
            decision,
            editedLines,
            editedPartyId,
            editedIssueDateIso,
            verifiedFieldKeys: Array.isArray(verifiedFieldKeys) ? verifiedFieldKeys.map(String) : undefined,
          }),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تأیید آیتم.' });
    }
  }
);

// Update Business Settings (including Period Lock, Inventory Valuation Method, and Moadian prep toggle)
app.post(
  '/api/settings',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const biz = getBusinessById(s.businessId);
    if (!biz) {
      res.status(404).json({ error: 'کسب‌وکار یافت نشد.' });
      return;
    }
    const {
      enableMoadianPrep,
      defaultTaxRateBps,
      lockedUntilIso,
      language,
      currencyDisplay,
      enabledModules,
      uiMode,
      inventoryValuationMethod,
    } = req.body ?? {};
    const validModules = new Set(['medical_supplies', 'hr_payroll', 'fixed_assets']);
    const updatedSettings = {
      ...biz.settings,
      enableMoadianPrep:
        typeof enableMoadianPrep === 'boolean' ? enableMoadianPrep : biz.settings.enableMoadianPrep,
      defaultTaxRateBps:
        typeof defaultTaxRateBps === 'number' && Number.isSafeInteger(defaultTaxRateBps)
          ? defaultTaxRateBps
          : biz.settings.defaultTaxRateBps,
      lockedUntilIso:
        lockedUntilIso === null || typeof lockedUntilIso === 'string'
          ? lockedUntilIso
          : biz.settings.lockedUntilIso,
      language: language === 'en' || language === 'fa' ? language : biz.settings.language ?? 'fa',
      currencyDisplay:
        currencyDisplay === 'rial' || currencyDisplay === 'toman'
          ? currencyDisplay
          : biz.settings.currencyDisplay ?? 'toman',
      enabledModules: Array.isArray(enabledModules)
        ? enabledModules.filter((m) => validModules.has(String(m)))
        : biz.settings.enabledModules ?? [],
      uiMode: uiMode === 'simple' || uiMode === 'pro' ? uiMode : biz.settings.uiMode ?? 'pro',
      inventoryValuationMethod:
        inventoryValuationMethod === 'fifo' || inventoryValuationMethod === 'weighted_avg'
          ? inventoryValuationMethod
          : biz.settings.inventoryValuationMethod ?? 'weighted_avg',
    };

    db.prepare('UPDATE businesses SET settings_json = ? WHERE id = ?').run(
      JSON.stringify(updatedSettings),
      s.businessId
    );

    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'به‌روزرسانی تنظیمات و قفل دوره',
      targetType: 'business',
      targetId: s.businessId,
      summary: `قفل دوره: ${updatedSettings.lockedUntilIso ?? 'باز'} · ارزش‌گذاری انبار: ${
        updatedSettings.inventoryValuationMethod === 'fifo' ? 'FIFO' : 'میانگین موزون'
      } · مودیان: ${updatedSettings.enableMoadianPrep ? 'روشن' : 'خاموش'}`,
      beforeJson: JSON.stringify(biz.settings),
      afterJson: JSON.stringify(updatedSettings),
    });

    res.json({ settings: updatedSettings });
  }
);

// Full JSON Backup download for current business (scoped by role & explicit payroll permission)
app.get(
  '/api/backup/export',
  requireAuth,
  requireRole(['owner', 'accountant']),
  (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    let snapshot;
    try {
      snapshot = getUserScopedWorkspaceSnapshot(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'خطا در تهیه نسخه پشتیبان.' });
      return;
    }
    appendAuditLog({
      businessId: s.businessId,
      userId: s.userId,
      userName: s.name,
      userRole: s.role,
      action: 'دریافت فایل پشتیبان',
      targetType: 'backup',
      targetId: s.businessId,
      summary:
        s.role === 'owner'
          ? 'دانلود نسخه پشتیبان کامل کسب‌وکار'
          : 'دانلود نسخه پشتیبان مطابق سطح دسترسی کاربر',
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="backup-${s.businessId}-${todayIsoDate()}.json"`);
    res.send(JSON.stringify(snapshot, null, 2));
  }
);

registerExtensionRoutes(app);
registerMasterDataRoutes(app);
registerOsCoreRoutes(app);
registerWorkCenterRoutes(app);
registerAiCommandCenterRoutes(app);
registerExperienceOsRoutes(app);
registerEnterpriseOpsRoutes(app);
registerSearchRoutes(app);
registerWorkbookIntelligenceRoutes(app);
app.use(apiNotFoundHandler);

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(apiErrorHandler);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
