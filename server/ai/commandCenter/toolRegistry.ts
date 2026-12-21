import type { DatabaseSync } from 'node:sqlite';
import {
  computeLiquiditySummary,
  computePartyBalances,
  computeProfitAndLoss,
} from '../../../src/engine/accounting.ts';
import { addDaysIso, jalaliDateLabel, todayIsoDate } from '../../../src/engine/jalali.ts';
import { formatToman } from '../../../src/engine/money.ts';
import { normalizePersianText, persianMatch, sanitizeUntrustedDocumentText, toPersianDigits } from '../../../src/engine/persian.ts';
import type { PodHandoffItem, UserPolicy } from '../../../src/engine/osContracts.ts';
import { appendAuditLog, db } from '../../db.ts';
import { createInvoiceTx, HttpServiceError } from '../../services/invoiceLifecycleService.ts';
import { createPodHandoffTx } from '../../services/osOperationsService.ts';
import {
  createWorkTaskTx,
  listWorkApprovals,
  upsertNotificationTx,
} from '../../services/workCenterService.ts';
import { getUserScopedWorkspaceSnapshot } from '../../services/workspaceScopeService.ts';
import type {
  CommandActor,
  ResolvedBusinessContext,
  ToolPermissionCheckResult,
  ToolSpec,
} from './types.ts';

const VALID_PRIORITIES = new Set(['critical', 'high', 'medium', 'low']);
const VALID_HANDOFF_KINDS = new Set<PodHandoffItem['kind']>([
  'purchase_invoice',
  'warehouse_receipt',
  'check_notice',
  'price_alert',
  'task',
]);

function isPrivileged(ctx: ResolvedBusinessContext): boolean {
  return ctx.effectiveRole === 'admin' || ctx.userRole === 'owner';
}

function canReadFinance(ctx: ResolvedBusinessContext): ToolPermissionCheckResult {
  if (!ctx.policyActive) {
    return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  }
  if (!ctx.activeShift) {
    return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  }
  if (
    isPrivileged(ctx) ||
    ctx.effectiveRole === 'accountant'
  ) {
    return { allowed: true, reasonFa: 'مجاز به مشاهده اطلاعات مالی.' };
  }
  return {
    allowed: false,
    reasonFa: 'نقش فعلی شما مجوز مشاهده گزارش مالی، چک‌ها یا مطالبات کل کسب‌وکار را ندارد.',
  };
}

function canReadInventory(ctx: ResolvedBusinessContext, input: Record<string, unknown>): ToolPermissionCheckResult {
  if (!ctx.policyActive) return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  if (!ctx.activeShift) return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  if (ctx.effectiveRole === 'hr' || ctx.effectiveRole === 'restricted') {
    return { allowed: false, reasonFa: 'نقش فعلی شما مجوز دسترسی به انبار را ندارد.' };
  }
  const hasFullWhAccess = isPrivileged(ctx) || ctx.effectiveRole === 'accountant';
  if (!hasFullWhAccess && ctx.allowedWarehouseIds.length === 0) {
    return { allowed: false, reasonFa: 'هیچ انباری به حساب کاربری شما تخصیص داده نشده است.' };
  }
  const requestedWh = typeof input.warehouseId === 'string' && input.warehouseId.trim() ? input.warehouseId.trim() : undefined;
  if (
    requestedWh &&
    !hasFullWhAccess &&
    !ctx.allowedWarehouseIds.includes(requestedWh)
  ) {
    return { allowed: false, reasonFa: 'دسترسی به انبار انتخاب‌شده در محدوده مجاز شما نیست.' };
  }
  return { allowed: true, reasonFa: 'مجاز به مشاهده موجودی در محدوده تعریف‌شده.' };
}

function canReadParties(ctx: ResolvedBusinessContext): ToolPermissionCheckResult {
  if (!ctx.policyActive) return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  if (!ctx.activeShift) return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  if (
    isPrivileged(ctx) ||
    ctx.effectiveRole === 'accountant' ||
    ctx.effectiveRole === 'sales'
  ) {
    return { allowed: true, reasonFa: 'مجاز به جستجوی طرف‌حساب‌ها.' };
  }
  return { allowed: false, reasonFa: 'نقش فعلی مجوز مشاهده اطلاعات مشتریان را ندارد.' };
}

function canCreateTask(ctx: ResolvedBusinessContext, input: Record<string, unknown>): ToolPermissionCheckResult {
  if (!ctx.policyActive) return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  if (!ctx.activeShift) return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  const requestedWh = typeof input.scopeWarehouseId === 'string' && input.scopeWarehouseId.trim() ? input.scopeWarehouseId.trim() : undefined;
  if (
    requestedWh &&
    !isPrivileged(ctx) &&
    ctx.effectiveRole !== 'accountant' &&
    (ctx.allowedWarehouseIds.length === 0 || !ctx.allowedWarehouseIds.includes(requestedWh))
  ) {
    return { allowed: false, reasonFa: 'ایجاد وظیفه برای انبار خارج از محدوده مجاز نیست.' };
  }
  const title = String(input.title ?? '');
  const desc = String(input.description ?? '');
  const isSensitivePayroll = Boolean(input.sensitive) && /(حقوق|دستمزد|پیرول|فیش)/.test(`${title} ${desc}`);
  if (isSensitivePayroll && !ctx.canAccessPayroll) {
    return { allowed: false, reasonFa: 'مجوز ایجاد وظیفه مرتبط با حقوق و دستمزد را ندارید.' };
  }
  return { allowed: true, reasonFa: 'مجاز به ایجاد وظیفه در مرکز کار.' };
}

function canCreateHandoff(ctx: ResolvedBusinessContext, input: Record<string, unknown>): ToolPermissionCheckResult {
  if (!ctx.policyActive) return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  if (!ctx.activeShift) return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  const podId = typeof input.podId === 'string' ? input.podId.trim() : '';
  if (!podId) {
    return { allowed: false, reasonFa: 'انتخاب غرفه همکاری (Work Pod) الزامی است.' };
  }
  if (!ctx.allowedPodIds.includes(podId)) {
    return { allowed: false, reasonFa: 'شما عضو این غرفه همکاری نیستید و مجوز ارسال تحویل کار به آن را ندارید.' };
  }
  return { allowed: true, reasonFa: 'عضویت در غرفه همکاری تأیید شد.' };
}

function canCreatePurchaseDraft(ctx: ResolvedBusinessContext): ToolPermissionCheckResult {
  if (!ctx.policyActive) return { allowed: false, reasonFa: 'حساب کاربری غیرفعال است.' };
  if (!ctx.activeShift) return { allowed: false, reasonFa: 'خارج از ساعات مجاز شیفت کاری.' };
  if (isPrivileged(ctx) || ctx.effectiveRole === 'accountant' || ctx.effectiveRole === 'warehouse') {
    return { allowed: true, reasonFa: 'مجاز به آماده‌سازی پیش‌نویس سفارش خرید (بدون ثبت قطعی).' };
  }
  return { allowed: false, reasonFa: 'نقش فعلی شما مجوز ایجاد پیش‌نویس درخواست خرید را ندارد.' };
}

function sanitizeIso(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const s = val.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
}

function buildTools(database: DatabaseSync): ToolSpec[] {
  return [
    // =========================================================
    // LEVEL 0 — READ ONLY TOOLS
    // =========================================================
    {
      id: 'search_customers',
      nameFa: 'جستجوی مشتریان و طرف‌حساب‌ها',
      descriptionFa: 'جستجوی امن در فهرست مشتریان و تأمین‌کنندگان در محدوده مجاز کاربر.',
      operation: 'read',
      requiredPermission: 'parties:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: {
        required: [],
        properties: {
          query: { type: 'string', maxLength: 100 },
        },
      },
      outputSchemaSummary: '{ count, items: [{ id, name, type, phone, netReceivableRial, netReceivableFormatted }] }',
      scopeResolver: (ctx) => canReadParties(ctx),
      validate: (input) => ({
        ok: true,
        clean: { query: sanitizeUntrustedDocumentText(String(input.query ?? '')).slice(0, 100) },
      }),
      execute: (ctx, actor, clean) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const q = String(clean.query ?? '').trim();
        const balances = computePartyBalances(
          snapshot.parties,
          snapshot.invoices,
          snapshot.checks,
          snapshot.journalEntries,
          todayIsoDate()
        );
        const balMap = new Map(balances.map((b) => [b.partyId, b]));
        const items = snapshot.parties
          .filter((p) => !q || persianMatch(p.name, q) || persianMatch(p.phone || '', q))
          .slice(0, 15)
          .map((p) => {
            const b = balMap.get(p.id);
            return {
              id: p.id,
              name: p.name,
              type: p.type,
              phone: p.phone,
              netReceivableRial: b?.netReceivableRial ?? 0,
              netReceivableFormatted: formatToman(b?.netReceivableRial ?? 0),
              maxOverdueDays: b?.maxOverdueDays ?? 0,
            };
          });
        return {
          summaryFa:
            items.length > 0
              ? `${toPersianDigits(items.length)} طرف‌حساب مطابق جستجو پیدا شد.`
              : 'هیچ طرف‌حسابی با این مشخصات پیدا نشد.',
          output: { count: items.length, items, businessId: ctx.businessId },
        };
      },
    },
    {
      id: 'search_products',
      nameFa: 'جستجوی کالاها',
      descriptionFa: 'جستجوی کالاها، قیمت فروش و موجودی در انبارهای مجاز.',
      operation: 'read',
      requiredPermission: 'inventory:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: {
        required: [],
        properties: {
          query: { type: 'string', maxLength: 100 },
          warehouseId: { type: 'string', maxLength: 60 },
        },
      },
      outputSchemaSummary: '{ count, items: [{ id, sku, name, stockQty, reorderPoint, unit, unitPriceFormatted }] }',
      scopeResolver: canReadInventory,
      validate: (input) => ({
        ok: true,
        clean: {
          query: sanitizeUntrustedDocumentText(String(input.query ?? '')).slice(0, 100),
          warehouseId: typeof input.warehouseId === 'string' ? input.warehouseId.trim().slice(0, 60) : undefined,
        },
      }),
      execute: (_ctx, actor, clean) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const q = String(clean.query ?? '').trim();
        const items = snapshot.products
          .filter((p) => !q || persianMatch(p.name, q) || persianMatch(p.sku, q))
          .slice(0, 15)
          .map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            stockQty: p.stockQty,
            reorderPoint: p.reorderPoint ?? p.minStockThreshold,
            unit: p.unit,
            unitPriceRial: p.unitPriceRial,
            unitPriceFormatted: formatToman(p.unitPriceRial),
          }));
        return {
          summaryFa:
            items.length > 0
              ? `${toPersianDigits(items.length)} کالا در فهرست مجاز یافت شد.`
              : 'کالایی با این عنوان پیدا نشد.',
          output: { count: items.length, items },
        };
      },
    },
    {
      id: 'get_inventory_status',
      nameFa: 'گزارش کالاهای کم‌موجود و نقطه سفارش',
      descriptionFa: 'نمایش کالاهایی که موجودی آن‌ها به نقطه سفارش رسیده یا کمتر است.',
      operation: 'read',
      requiredPermission: 'inventory:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: {
        required: [],
        properties: { warehouseId: { type: 'string', maxLength: 60 } },
      },
      outputSchemaSummary: '{ lowStockCount, totalProducts, items: [{ id, name, stockQty, reorderPoint, suggestedOrderQty }] }',
      scopeResolver: canReadInventory,
      validate: (input) => ({
        ok: true,
        clean: {
          warehouseId: typeof input.warehouseId === 'string' ? input.warehouseId.trim().slice(0, 60) : undefined,
        },
      }),
      execute: (_ctx, actor) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const low = snapshot.products
          .filter((p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold))
          .slice(0, 20)
          .map((p) => {
            const rp = p.reorderPoint ?? p.minStockThreshold;
            return {
              id: p.id,
              name: p.name,
              stockQty: p.stockQty,
              reorderPoint: rp,
              unit: p.unit,
              suggestedOrderQty: Math.max(1, rp * 2 - p.stockQty),
            };
          });
        return {
          summaryFa:
            low.length > 0
              ? `${toPersianDigits(low.length)} کالا در نقطه سفارش یا کم‌موجود قرار دارد.`
              : 'موجودی تمام کالاهای مجاز بالای نقطه سفارش است.',
          output: {
            lowStockCount: low.length,
            totalProducts: snapshot.products.length,
            items: low,
          },
        };
      },
    },
    {
      id: 'get_unpaid_invoices',
      nameFa: 'فاکتورهای پرداخت‌نشده و معوق',
      descriptionFa: 'فهرست فاکتورهای تأییدشده که هنوز کامل تسویه نشده‌اند.',
      operation: 'read',
      requiredPermission: 'invoices:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: {
        required: [],
        properties: {
          partyId: { type: 'string', maxLength: 60 },
        },
      },
      outputSchemaSummary: '{ count, totalRemainingRial, totalRemainingFormatted, items: [...] }',
      scopeResolver: (ctx) => canReadFinance(ctx),
      validate: (input) => ({
        ok: true,
        clean: { partyId: typeof input.partyId === 'string' ? input.partyId.trim().slice(0, 60) : undefined },
      }),
      execute: (_ctx, actor, clean) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const today = todayIsoDate();
        const partyId = clean.partyId ? String(clean.partyId) : undefined;
        const items = snapshot.invoices
          .filter((inv) => inv.status === 'confirmed' && inv.docKind === 'invoice')
          .filter((inv) => !partyId || inv.partyId === partyId)
          .map((inv) => {
            const paid = inv.paidCashRial + inv.paidBankRial + inv.paidCheckRial;
            const remaining = Math.max(0, inv.grandTotalRial - paid);
            return { inv, remaining };
          })
          .filter((x) => x.remaining > 0)
          .slice(0, 20)
          .map(({ inv, remaining }) => ({
            id: inv.id,
            number: inv.number,
            type: inv.type,
            partyName: inv.partyName,
            dueDateIso: inv.dueDateIso,
            dueDateJalali: jalaliDateLabel(inv.dueDateIso),
            isOverdue: inv.dueDateIso < today,
            remainingRial: remaining,
            remainingFormatted: formatToman(remaining),
          }));

        const totalRemainingRial = items.reduce((acc, i) => acc + i.remainingRial, 0);
        return {
          summaryFa:
            items.length > 0
              ? `${toPersianDigits(items.length)} فاکتور باز به مبلغ کل ${formatToman(totalRemainingRial)} شناسایی شد.`
              : 'فاکتور پرداخت‌نشده‌ای در محدوده مجاز شما وجود ندارد.',
          output: {
            count: items.length,
            totalRemainingRial,
            totalRemainingFormatted: formatToman(totalRemainingRial),
            items,
          },
        };
      },
    },
    {
      id: 'get_checks_due',
      nameFa: 'چک‌های سررسیددار',
      descriptionFa: 'نمایش چک‌های در جریان در بازه زمانی انتخاب‌شده (پیش‌فرض ۷ روز آینده).',
      operation: 'read',
      requiredPermission: 'checks:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: {
        required: [],
        properties: {
          rangeStartIso: { type: 'string', maxLength: 10 },
          rangeEndIso: { type: 'string', maxLength: 10 },
        },
      },
      outputSchemaSummary: '{ count, totalAmountFormatted, items: [...] }',
      scopeResolver: (ctx) => canReadFinance(ctx),
      validate: (input) => {
        const start = sanitizeIso(input.rangeStartIso) ?? todayIsoDate();
        const end = sanitizeIso(input.rangeEndIso) ?? addDaysIso(start, 7);
        return { ok: true, clean: { rangeStartIso: start, rangeEndIso: end } };
      },
      execute: (_ctx, actor, clean) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const start = String(clean.rangeStartIso);
        const end = String(clean.rangeEndIso);
        const items = snapshot.checks
          .filter((c) => c.status === 'in_flow' && c.dueDateIso >= start && c.dueDateIso <= end)
          .sort((a, b) => a.dueDateIso.localeCompare(b.dueDateIso))
          .slice(0, 20)
          .map((c) => ({
            id: c.id,
            serialNumber: c.serialNumber,
            direction: c.direction,
            partyName: c.partyName,
            bankName: c.bankName,
            dueDateIso: c.dueDateIso,
            dueDateJalali: jalaliDateLabel(c.dueDateIso),
            amountRial: c.amountRial,
            amountFormatted: formatToman(c.amountRial),
          }));
        const totalRial = items.reduce((acc, i) => acc + i.amountRial, 0);
        return {
          summaryFa:
            items.length > 0
              ? `${toPersianDigits(items.length)} چک در بازه ${jalaliDateLabel(start)} تا ${jalaliDateLabel(end)} به مبلغ کل ${formatToman(totalRial)} سررسید دارد.`
              : `در بازه ${jalaliDateLabel(start)} تا ${jalaliDateLabel(end)} چکی سررسید نمی‌شود.`,
          output: {
            count: items.length,
            rangeStartJalali: jalaliDateLabel(start),
            rangeEndJalali: jalaliDateLabel(end),
            totalAmountRial: totalRial,
            totalAmountFormatted: formatToman(totalRial),
            items,
          },
        };
      },
    },
    {
      id: 'get_receivables_summary',
      nameFa: 'خلاصه مطالبات و بدهکاران',
      descriptionFa: 'محاسبه قطعی مانده مطالبات از مشتریان با موتور حسابداری.',
      operation: 'read',
      requiredPermission: 'finance:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: { required: [], properties: { partyId: { type: 'string', maxLength: 60 } } },
      outputSchemaSummary: '{ totalReceivablesFormatted, debtorCount, topDebtors: [...] }',
      scopeResolver: (ctx) => canReadFinance(ctx),
      validate: (input) => ({
        ok: true,
        clean: { partyId: typeof input.partyId === 'string' ? input.partyId.trim().slice(0, 60) : undefined },
      }),
      execute: (_ctx, actor, clean) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const balances = computePartyBalances(
          snapshot.parties,
          snapshot.invoices,
          snapshot.checks,
          snapshot.journalEntries,
          todayIsoDate()
        );
        const partyId = clean.partyId ? String(clean.partyId) : undefined;
        const debtors = balances
          .filter((b) => (!partyId || b.partyId === partyId) && b.netReceivableRial > 0)
          .sort((a, b) => b.netReceivableRial - a.netReceivableRial);
        const total = debtors.reduce((acc, b) => acc + b.netReceivableRial, 0);
        return {
          summaryFa:
            debtors.length > 0
              ? `جمع مطالبات باز ${formatToman(total)} از ${toPersianDigits(debtors.length)} طرف‌حساب است.`
              : 'در حال حاضر مطالبه بازی ثبت نشده است.',
          output: {
            totalReceivablesRial: total,
            totalReceivablesFormatted: formatToman(total),
            debtorCount: debtors.length,
            topDebtors: debtors.slice(0, 10).map((d) => ({
              partyId: d.partyId,
              partyName: d.partyName,
              netReceivableRial: d.netReceivableRial,
              netReceivableFormatted: formatToman(d.netReceivableRial),
              maxOverdueDays: d.maxOverdueDays,
            })),
          },
        };
      },
    },
    {
      id: 'get_pending_approvals',
      nameFa: 'موارد منتظر تأیید در مرکز کار',
      descriptionFa: 'لیست درخواست‌های تأیید مجاز برای نقش کاربر فعلی.',
      operation: 'read',
      requiredPermission: 'approvals:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 4000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: { required: [], properties: {} },
      outputSchemaSummary: '{ count, items: [...] }',
      scopeResolver: (ctx) =>
        ctx.policyActive && ctx.activeShift
          ? { allowed: true, reasonFa: 'مجاز به خواندن تأییدهای مرتبط با نقش.' }
          : { allowed: false, reasonFa: 'حساب غیرفعال یا خارج از شیفت است.' },
      validate: () => ({ ok: true, clean: {} }),
      execute: (_ctx, actor) => {
        const approvals = listWorkApprovals(database, {
          userId: actor.userId,
          businessId: actor.businessId,
          name: actor.name,
          role: actor.role,
        });
        const pending = approvals.slice(0, 20);
        return {
          summaryFa:
            pending.length > 0
              ? `${toPersianDigits(pending.length)} مورد منتظر تأیید در صف شما وجود دارد.`
              : 'هیچ مورد منتظر تأییدی در صف شما نیست.',
          output: {
            count: pending.length,
            items: pending.map((a) => ({
              id: a.id,
              domainKind: a.domainKind,
              title: a.title,
              priority: a.priority,
              amountFormatted: typeof a.amountRial === 'number' ? formatToman(a.amountRial) : undefined,
              canApprove: a.canApprove,
            })),
          },
        };
      },
    },
    {
      id: 'get_business_summary',
      nameFa: 'خلاصه وضعیت کسب‌وکار',
      descriptionFa: 'دریافت خلاصه نقدینگی، سود عملیاتی و هشدارهای مجاز.',
      operation: 'read',
      requiredPermission: 'finance:read',
      riskLevel: 0,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'read_safe',
      timeoutMs: 5000,
      retryPolicy: { maxRetries: 1, retryable: true },
      auditRequirements: ['read_log'],
      inputSchema: { required: [], properties: {} },
      outputSchemaSummary: '{ cashAndBankFormatted, operatingProfitFormatted, receivables7dFormatted, payables7dFormatted, lowStockCount }',
      scopeResolver: (ctx) => canReadFinance(ctx),
      validate: () => ({ ok: true, clean: {} }),
      execute: (_ctx, actor) => {
        const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
        const today = todayIsoDate();
        const liq = computeLiquiditySummary(
          snapshot.journalEntries,
          snapshot.invoices,
          snapshot.checks,
          today
        );
        const pnl = computeProfitAndLoss(snapshot.journalEntries);
        const lowStockCount = snapshot.products.filter(
          (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
        ).length;
        return {
          summaryFa: `نقد و بانک: ${formatToman(liq.totalLiquidRial)} · سود عملیاتی: ${formatToman(pnl.operatingProfitRial)} · دریافتنی ۷ روز آینده: ${formatToman(liq.receivablesDue7DaysRial)} · پرداختنی ۷ روز آینده: ${formatToman(liq.payablesDue7DaysRial)}.`,
          output: {
            cashAndBankFormatted: formatToman(liq.totalLiquidRial),
            operatingProfitFormatted: formatToman(pnl.operatingProfitRial),
            receivables7dFormatted: formatToman(liq.receivablesDue7DaysRial),
            payables7dFormatted: formatToman(liq.payablesDue7DaysRial),
            lowStockCount,
          },
        };
      },
    },

    // =========================================================
    // LEVEL 1 — DRAFT PREPARATION TOOLS (Non-mutating preview)
    // =========================================================
    {
      id: 'create_task_draft',
      nameFa: 'آماده‌سازی پیش‌نویس وظیفه',
      descriptionFa: 'ساخت پیش‌نویس وظیفه جدید برای پیش‌نمایش و تأیید صریح کاربر.',
      operation: 'draft',
      requiredPermission: 'tasks:create',
      riskLevel: 1,
      approvalPolicy: 'auto',
      idempotencyPolicy: 'not_required',
      timeoutMs: 2000,
      retryPolicy: { maxRetries: 0, retryable: false },
      auditRequirements: ['plan_log'],
      inputSchema: {
        required: ['title'],
        properties: {
          title: { type: 'string', maxLength: 140 },
          description: { type: 'string', maxLength: 1000 },
          assigneeId: { type: 'string', maxLength: 60 },
          priority: { type: 'string', maxLength: 20 },
          dueDateIso: { type: 'string', maxLength: 10 },
          scopeWarehouseId: { type: 'string', maxLength: 60 },
          sensitive: { type: 'boolean' },
        },
      },
      outputSchemaSummary: '{ draftPayload }',
      scopeResolver: canCreateTask,
      validate: (input) => {
        const title = sanitizeUntrustedDocumentText(String(input.title ?? '')).trim().slice(0, 140);
        if (title.length < 2) return { ok: false, errorFa: 'عنوان وظیفه حداقل باید ۲ کاراکتر باشد.', clean: {} };
        const priority = VALID_PRIORITIES.has(String(input.priority)) ? String(input.priority) : 'medium';
        return {
          ok: true,
          clean: {
            title,
            description: sanitizeUntrustedDocumentText(String(input.description ?? '')).trim().slice(0, 1000),
            assigneeId: typeof input.assigneeId === 'string' ? input.assigneeId.trim().slice(0, 60) : undefined,
            priority,
            dueDateIso: sanitizeIso(input.dueDateIso),
            scopeWarehouseId: typeof input.scopeWarehouseId === 'string' ? input.scopeWarehouseId.trim().slice(0, 60) : undefined,
            sensitive: Boolean(input.sensitive),
          },
        };
      },
      execute: (_ctx, _actor, clean) => ({
        summaryFa: `پیش‌نویس وظیفه «${clean.title}» آماده تأیید است.`,
        output: { draftPayload: clean },
      }),
    },

    // =========================================================
    // LEVEL 3 — CONTROLLED MUTATION TOOLS (EXPLICIT APPROVAL REQUIRED)
    // =========================================================
    {
      id: 'submit_work_task',
      nameFa: 'ثبت واقعی وظیفه در مرکز کار',
      descriptionFa: 'ایجاد وظیفه قطعی از طریق سرویس رسمی createWorkTaskTx پس از تأیید صریح کاربر.',
      operation: 'execute',
      requiredPermission: 'tasks:create',
      riskLevel: 3,
      approvalPolicy: 'explicit_user_confirmation',
      idempotencyPolicy: 'required_per_mission',
      timeoutMs: 6000,
      retryPolicy: { maxRetries: 0, retryable: false },
      auditRequirements: ['audit_log', 'mission_step'],
      inputSchema: {
        required: ['title'],
        properties: {
          title: { type: 'string', maxLength: 140 },
          description: { type: 'string', maxLength: 1000 },
          assigneeId: { type: 'string', maxLength: 60 },
          podId: { type: 'string', maxLength: 60 },
          priority: { type: 'string', maxLength: 20 },
          dueDateIso: { type: 'string', maxLength: 10 },
          scopeWarehouseId: { type: 'string', maxLength: 60 },
          sensitive: { type: 'boolean' },
        },
      },
      outputSchemaSummary: '{ taskId, title, status, assigneeName }',
      scopeResolver: canCreateTask,
      validate: (input) => {
        const title = sanitizeUntrustedDocumentText(String(input.title ?? '')).trim().slice(0, 140);
        if (title.length < 2) return { ok: false, errorFa: 'عنوان وظیفه حداقل باید ۲ کاراکتر باشد.', clean: {} };
        const priority = VALID_PRIORITIES.has(String(input.priority)) ? String(input.priority) : 'medium';
        return {
          ok: true,
          clean: {
            title,
            description: sanitizeUntrustedDocumentText(String(input.description ?? '')).trim().slice(0, 1000),
            assigneeId: typeof input.assigneeId === 'string' && input.assigneeId.trim() ? input.assigneeId.trim().slice(0, 60) : undefined,
            podId: typeof input.podId === 'string' && input.podId.trim() ? input.podId.trim().slice(0, 60) : undefined,
            priority,
            dueDateIso: sanitizeIso(input.dueDateIso),
            scopeWarehouseId: typeof input.scopeWarehouseId === 'string' && input.scopeWarehouseId.trim() ? input.scopeWarehouseId.trim().slice(0, 60) : undefined,
            sensitive: Boolean(input.sensitive),
          },
        };
      },
      execute: (_ctx, actor, clean) => {
        const res = createWorkTaskTx(
          database,
          { userId: actor.userId, businessId: actor.businessId, name: actor.name, role: actor.role },
          {
            title: String(clean.title),
            description: String(clean.description ?? ''),
            assigneeId: clean.assigneeId ? String(clean.assigneeId) : undefined,
            podId: clean.podId ? String(clean.podId) : undefined,
            priority: clean.priority as 'critical' | 'high' | 'medium' | 'low',
            dueDateIso: clean.dueDateIso ? String(clean.dueDateIso) : undefined,
            scopeWarehouseId: clean.scopeWarehouseId ? String(clean.scopeWarehouseId) : undefined,
            sensitive: Boolean(clean.sensitive),
          }
        );
        return {
          summaryFa: `وظیفه «${res.task.title}» با شناسه ${res.task.id} در مرکز کار ثبت شد.`,
          output: {
            taskId: res.task.id,
            title: res.task.title,
            status: res.task.status,
            assigneeId: res.task.assigneeId,
            assigneeName: res.task.assigneeName,
            dueDateIso: res.task.dueDateIso,
          },
          outputRef: { type: 'work_task', id: res.task.id, label: res.task.title },
          verify: () => {
            const row = database
              .prepare('SELECT id, status FROM work_tasks WHERE id = ? AND business_id = ?')
              .get(res.task.id, actor.businessId) as { id: string; status: string } | undefined;
            return row
              ? { verified: true, noteFa: `در جدول اصلی وظایف تأیید شد (وضعیت: ${row.status}).` }
              : { verified: false, noteFa: 'وظیفه پس از ثبت در پایگاه داده یافت نشد.' };
          },
        };
      },
    },

    {
      id: 'submit_pod_handoff',
      nameFa: 'ثبت واقعی تحویل کار (Handoff)',
      descriptionFa: 'ارسال تحویل کار به غرفه همکاری مجاز از طریق سرویس رسمی createPodHandoffTx پس از تأیید صریح.',
      operation: 'execute',
      requiredPermission: 'handoffs:create',
      riskLevel: 3,
      approvalPolicy: 'explicit_user_confirmation',
      idempotencyPolicy: 'required_per_mission',
      timeoutMs: 6000,
      retryPolicy: { maxRetries: 0, retryable: false },
      auditRequirements: ['audit_log', 'mission_step'],
      inputSchema: {
        required: ['podId', 'titleFa'],
        properties: {
          podId: { type: 'string', maxLength: 60 },
          kind: { type: 'string', maxLength: 30 },
          titleFa: { type: 'string', maxLength: 140 },
          assignedToUserId: { type: 'string', maxLength: 60 },
          amountRial: { type: 'number' },
          priority: { type: 'string', maxLength: 20 },
          dueDateIso: { type: 'string', maxLength: 10 },
          contextNote: { type: 'string', maxLength: 500 },
        },
      },
      outputSchemaSummary: '{ handoffId, titleFa, stage, actionState }',
      scopeResolver: canCreateHandoff,
      validate: (input) => {
        const podId = String(input.podId ?? '').trim().slice(0, 60);
        const titleFa = sanitizeUntrustedDocumentText(String(input.titleFa ?? '')).trim().slice(0, 140);
        if (!podId) return { ok: false, errorFa: 'انتخاب غرفه همکاری الزامی است.', clean: {} };
        if (titleFa.length < 2) return { ok: false, errorFa: 'عنوان تحویل کار حداقل باید ۲ کاراکتر باشد.', clean: {} };
        const kind = VALID_HANDOFF_KINDS.has(String(input.kind) as PodHandoffItem['kind'])
          ? (String(input.kind) as PodHandoffItem['kind'])
          : 'task';
        const priority = VALID_PRIORITIES.has(String(input.priority)) ? String(input.priority) : 'medium';
        const rawAmount = typeof input.amountRial === 'number' && Number.isSafeInteger(input.amountRial) && input.amountRial >= 0
          ? input.amountRial
          : undefined;
        return {
          ok: true,
          clean: {
            podId,
            kind,
            titleFa,
            assignedToUserId: typeof input.assignedToUserId === 'string' && input.assignedToUserId.trim()
              ? input.assignedToUserId.trim().slice(0, 60)
              : undefined,
            amountRial: rawAmount,
            priority,
            dueDateIso: sanitizeIso(input.dueDateIso),
            contextNote: sanitizeUntrustedDocumentText(String(input.contextNote ?? '')).trim().slice(0, 500),
          },
        };
      },
      execute: (_ctx, actor, clean) => {
        const created = createPodHandoffTx(
          database,
          { userId: actor.userId, businessId: actor.businessId, name: actor.name, role: actor.role },
          {
            podId: String(clean.podId),
            kind: clean.kind as PodHandoffItem['kind'],
            titleFa: String(clean.titleFa),
            assignedToUserId: clean.assignedToUserId ? String(clean.assignedToUserId) : undefined,
            amountRial: typeof clean.amountRial === 'number' ? clean.amountRial : undefined,
          }
        );

        const nowIso = new Date().toISOString();
        const initialHistory = [
          {
            atIso: nowIso,
            actorId: actor.userId,
            actorName: actor.name,
            action: 'ارسال تحویل کار (از مرکز فرمان AI)',
            toState: 'sent',
            reason: clean.contextNote ? String(clean.contextNote) : undefined,
          },
        ];
        database
          .prepare(
            `UPDATE pod_handoff_items
             SET action_state = 'sent', priority = ?, due_date_iso = ?, context_note = ?, status_history_json = ?
             WHERE id = ? AND business_id = ?`
          )
          .run(
            String(clean.priority || 'medium'),
            clean.dueDateIso ? String(clean.dueDateIso) : null,
            clean.contextNote ? String(clean.contextNote) : null,
            JSON.stringify(initialHistory),
            created.item.id,
            actor.businessId
          );

        if (created.item.assignedToUserId && created.item.assignedToUserId !== actor.userId) {
          upsertNotificationTx(database, {
            businessId: actor.businessId,
            userId: created.item.assignedToUserId,
            category: 'handoff',
            severity: clean.priority === 'critical' ? 'critical' : 'info',
            title: 'تحویل کار جدید دریافت شد',
            body: `${actor.name}: «${created.item.titleFa}»`,
            entityType: 'pod_handoff',
            entityId: created.item.id,
            dedupeKey: `handoff_created:${created.item.id}:${created.item.assignedToUserId}`,
          });
        }

        return {
          summaryFa: `تحویل کار «${created.item.titleFa}» با شناسه ${created.item.id} ثبت و برای غرفه ارسال شد.`,
          output: {
            handoffId: created.item.id,
            titleFa: created.item.titleFa,
            podId: clean.podId,
            stage: created.item.stage,
            actionState: 'sent',
          },
          outputRef: { type: 'pod_handoff', id: created.item.id, label: created.item.titleFa },
          verify: () => {
            const row = database
              .prepare('SELECT id, stage, action_state FROM pod_handoff_items WHERE id = ? AND business_id = ?')
              .get(created.item.id, actor.businessId) as { id: string; stage: string; action_state: string } | undefined;
            return row
              ? { verified: true, noteFa: `در صف تحویل کار تأیید شد (${row.stage} / ${row.action_state}).` }
              : { verified: false, noteFa: 'تحویل کار پس از ثبت در پایگاه داده یافت نشد.' };
          },
        };
      },
    },

    {
      id: 'submit_purchase_order_draft',
      nameFa: 'ایجاد پیش‌نویس سفارش خرید (فقط پیش‌نویس)',
      descriptionFa: 'ایجاد پیش‌نویس سفارش خرید (docKind=order, status=draft) با محاسبه قطعی موتور حسابداری. هرگز سند قطعی یا اثر مالی ثبت نمی‌کند.',
      operation: 'draft',
      requiredPermission: 'purchases:draft',
      riskLevel: 3,
      approvalPolicy: 'explicit_user_confirmation',
      idempotencyPolicy: 'required_per_mission',
      timeoutMs: 6000,
      retryPolicy: { maxRetries: 0, retryable: false },
      auditRequirements: ['audit_log', 'mission_step'],
      inputSchema: {
        required: ['partyId', 'lines'],
        properties: {
          partyId: { type: 'string', maxLength: 60 },
          dueDateIso: { type: 'string', maxLength: 10 },
          notes: { type: 'string', maxLength: 500 },
          lines: { type: 'array' },
        },
      },
      outputSchemaSummary: '{ invoiceId, number, docKind: "order", status: "draft", grandTotalFormatted }',
      scopeResolver: (ctx) => canCreatePurchaseDraft(ctx),
      validate: (input) => {
        const partyId = String(input.partyId ?? '').trim().slice(0, 60);
        if (!partyId) return { ok: false, errorFa: 'انتخاب تأمین‌کننده الزامی است.', clean: {} };
        const rawLines = Array.isArray(input.lines) ? input.lines : [];
        const cleanLines = rawLines
          .slice(0, 20)
          .map((l) => {
            const rec = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
            const qty = Number(rec.qty);
            const unitPriceRial = Number(rec.unitPriceRial);
            if (!Number.isSafeInteger(qty) || qty <= 0) return null;
            if (!Number.isSafeInteger(unitPriceRial) || unitPriceRial < 0) return null;
            return {
              productId: typeof rec.productId === 'string' ? rec.productId : undefined,
              description: sanitizeUntrustedDocumentText(String(rec.description ?? 'کالا')).slice(0, 120),
              qty,
              unit: sanitizeUntrustedDocumentText(String(rec.unit ?? 'عدد')).slice(0, 30),
              unitPriceRial,
            };
          })
          .filter(Boolean);
        if (cleanLines.length === 0) {
          return { ok: false, errorFa: 'حداقل یک قلم کالای معتبر با تعداد صحیح مثبت برای پیش‌نویس خرید لازم است.', clean: {} };
        }
        return {
          ok: true,
          clean: {
            partyId,
            dueDateIso: sanitizeIso(input.dueDateIso) ?? addDaysIso(todayIsoDate(), 7),
            notes: sanitizeUntrustedDocumentText(String(input.notes ?? 'پیش‌نویس ایجاد شده از مرکز فرمان هوش مصنوعی (ثبت‌نشده)')).slice(0, 500),
            lines: cleanLines,
          },
        };
      },
      execute: (_ctx, actor, clean) => {
        // Hard safety guard: docKind is ALWAYS 'order' and confirmNow is ALWAYS false!
        const res = createInvoiceTx(database, {
          actor: { userId: actor.userId, businessId: actor.businessId, name: actor.name, role: actor.role },
          type: 'purchase',
          docKind: 'order',
          confirmNow: false,
          partyId: String(clean.partyId),
          issueDateIso: todayIsoDate(),
          dueDateIso: String(clean.dueDateIso),
          notes: String(clean.notes ?? ''),
          lines: clean.lines as Array<{
            productId?: string;
            description: string;
            qty: number;
            unit: string;
            unitPriceRial: number;
          }>,
        });
        return {
          summaryFa: `پیش‌نویس سفارش خرید شماره ${res.invoice.number} با مبلغ برآوردی ${formatToman(res.invoice.grandTotalRial)} (وضعیت: پیش‌نویس بدون اثر مالی) ذخیره شد.`,
          output: {
            invoiceId: res.invoice.id,
            number: res.invoice.number,
            docKind: res.invoice.docKind,
            status: res.invoice.status,
            grandTotalRial: res.invoice.grandTotalRial,
            grandTotalFormatted: formatToman(res.invoice.grandTotalRial),
          },
          outputRef: { type: 'purchase_order_draft', id: res.invoice.id, label: `پیش‌نویس خرید ${res.invoice.number}` },
          verify: () => {
            const row = database
              .prepare('SELECT id, doc_kind, status FROM invoices WHERE id = ? AND business_id = ?')
              .get(res.invoice.id, actor.businessId) as { id: string; doc_kind: string; status: string } | undefined;
            if (!row) return { verified: false, noteFa: 'پیش‌نویس در پایگاه داده یافت نشد.' };
            if (row.status !== 'draft' || row.doc_kind !== 'order') {
              return { verified: false, noteFa: 'وضعیت پیش‌نویس با سیاست ایمنی (order/draft) مطابقت ندارد!' };
            }
            return { verified: true, noteFa: 'به‌صورت پیش‌نویس سفارش خرید (بدون اثر مالی قطعی) تأیید شد.' };
          },
        };
      },
    },
  ];
}

/**
 * Fail startup when a tool registration weakens the Command Center authority contract.
 * This prevents a future tool from silently bypassing approval, idempotency or audit.
 */
export function assertToolRegistryIntegrity(tools: readonly ToolSpec[]): void {
  const seen = new Set<string>();
  for (const tool of tools) {
    if (!tool.id.trim() || seen.has(tool.id)) {
      throw new Error(`Duplicate or empty AI tool id: ${tool.id || '(empty)'}`);
    }
    seen.add(tool.id);

    if (!tool.requiredPermission.trim() || typeof tool.scopeResolver !== 'function') {
      throw new Error(`AI tool ${tool.id} must define a permission and scope resolver.`);
    }

    if (tool.riskLevel === 4) {
      if (tool.approvalPolicy !== 'forbidden') {
        throw new Error(`Level 4 AI tool ${tool.id} must be forbidden.`);
      }
      continue;
    }
    if (tool.approvalPolicy === 'forbidden') {
      throw new Error(`AI tool ${tool.id} is marked forbidden but is not Level 4.`);
    }

    if (tool.operation === 'read') {
      if (tool.riskLevel !== 0 || tool.approvalPolicy !== 'auto' || tool.idempotencyPolicy !== 'read_safe') {
        throw new Error(`Read-only AI tool ${tool.id} must be Level 0, auto-approved and read-safe.`);
      }
      continue;
    }

    if (tool.riskLevel >= 3) {
      if (
        tool.approvalPolicy !== 'explicit_user_confirmation' ||
        tool.idempotencyPolicy !== 'required_per_mission' ||
        !tool.auditRequirements.includes('audit_log') ||
        !tool.auditRequirements.includes('mission_step')
      ) {
        throw new Error(
          `Level 3 AI tool ${tool.id} must require explicit user confirmation, per-mission idempotency and audit logging.`
        );
      }
    }

    if (tool.operation === 'execute' || tool.operation === 'approve' || tool.operation === 'reverse') {
      if (tool.riskLevel < 3) {
        throw new Error(`Mutating AI tool ${tool.id} must be Level 3 or Level 4.`);
      }
    }
  }
}

export class ToolRegistry {
  private readonly database: DatabaseSync;
  private readonly toolsMap: Map<string, ToolSpec>;

  constructor(database: DatabaseSync) {
    this.database = database;
    const registeredTools = buildTools(database);
    assertToolRegistryIntegrity(registeredTools);
    this.toolsMap = new Map(registeredTools.map((tool) => [tool.id, tool]));
  }

  get(toolId: string): ToolSpec | undefined {
    return this.toolsMap.get(toolId);
  }

  listAll(): ToolSpec[] {
    return [...this.toolsMap.values()];
  }

  listPermitted(ctx: ResolvedBusinessContext): Array<{
    id: string;
    nameFa: string;
    descriptionFa: string;
    operation: ToolSpec['operation'];
    requiredPermission: string;
    riskLevel: ToolSpec['riskLevel'];
    approvalPolicy: ToolSpec['approvalPolicy'];
    allowed: boolean;
    reasonFa: string;
  }> {
    return this.listAll().map((tool) => {
      const check = tool.scopeResolver(ctx, {});
      return {
        id: tool.id,
        nameFa: tool.nameFa,
        descriptionFa: tool.descriptionFa,
        operation: tool.operation,
        requiredPermission: tool.requiredPermission,
        riskLevel: tool.riskLevel,
        approvalPolicy: tool.approvalPolicy,
        allowed: check.allowed,
        reasonFa: check.reasonFa,
      };
    });
  }

  /**
   * Executes a single tool with strict 3-layer enforcement:
   * 1) Unknown/prohibited tool rejection
   * 2) Input schema validation & sanitization
   * 3) Permission & record-scope authorization check
   */
  runTool(params: {
    toolId: string;
    input: Record<string, unknown>;
    ctx: ResolvedBusinessContext;
    actor: CommandActor;
    policy: UserPolicy | null;
    explicitlyApproved: boolean;
  }): {
    summaryFa: string;
    output: Record<string, unknown>;
    outputRef?: { type: string; id: string; label: string };
    verified: boolean;
    verificationNoteFa: string;
  } {
    const tool = this.toolsMap.get(params.toolId);
    if (!tool) {
      throw new HttpServiceError(400, `ابزار درخواستی «${params.toolId}» در رجیستری مجاز تعریف نشده است.`);
    }
    if (tool.riskLevel === 4 || tool.approvalPolicy === 'forbidden') {
      throw new HttpServiceError(403, `ابزار «${tool.nameFa}» در سطح ممنوعه (سطح ۴) قرار دارد.`);
    }
    if (tool.approvalPolicy === 'explicit_user_confirmation' && !params.explicitlyApproved) {
      throw new HttpServiceError(403, `اجرای «${tool.nameFa}» نیازمند تأیید صریح کاربر پیش از اجراست.`);
    }

    // Validate & sanitize input first
    const validation = tool.validate(params.input);
    if (!validation.ok) {
      throw new HttpServiceError(400, validation.errorFa || 'ورودی ابزار نامعتبر است.');
    }

    // Re-check scope & permission against sanitized input
    const perm = tool.scopeResolver(params.ctx, validation.clean);
    if (!perm.allowed) {
      throw new HttpServiceError(403, perm.reasonFa);
    }

    const result = tool.execute(params.ctx, params.actor, validation.clean, params.policy);
    const verification = result.verify ? result.verify() : { verified: true, noteFa: 'خواندن داده از منبع مجاز انجام شد.' };

    if (tool.auditRequirements.includes('audit_log')) {
      appendAuditLog({
        businessId: params.actor.businessId,
        userId: params.actor.userId,
        userName: params.actor.name,
        userRole: params.actor.role,
        action: `اجرای فرمان AI: ${tool.nameFa}`,
        targetType: result.outputRef?.type ?? 'ai_command',
        targetId: result.outputRef?.id ?? tool.id,
        summary: result.summaryFa,
      });
    }

    return {
      summaryFa: result.summaryFa,
      output: result.output,
      outputRef: result.outputRef,
      verified: verification.verified,
      verificationNoteFa: verification.noteFa,
    };
  }
}

export function buildLowStockPurchaseDraftLines(
  actor: CommandActor,
  database: DatabaseSync,
  requestedQtyOverride?: number
): {
  suppliers: Array<{ id: string; name: string }>;
  lines: Array<{
    productId: string;
    description: string;
    qty: number;
    unit: string;
    unitPriceRial: number;
  }>;
  noteFa: string;
} {
  const snapshot = getUserScopedWorkspaceSnapshot(database, actor);
  const suppliers = snapshot.parties
    .filter((p) => p.type === 'supplier' || p.type === 'both')
    .slice(0, 25)
    .map((s) => ({ id: s.id, name: s.name }));

  const low = snapshot.products
    .filter((p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold))
    .slice(0, 5);

  const lines = low.map((p) => {
    const rp = p.reorderPoint ?? p.minStockThreshold;
    const suggested = Math.max(1, rp * 2 - p.stockQty);
    return {
      productId: p.id,
      description: p.name,
      qty: requestedQtyOverride && requestedQtyOverride > 0 ? requestedQtyOverride : suggested,
      unit: p.unit,
      unitPriceRial: p.costPriceRial > 0 ? p.costPriceRial : p.unitPriceRial,
    };
  });

  // Fallback to first product only as editable starter hint if nothing is low
  if (lines.length === 0 && snapshot.products.length > 0) {
    const p = snapshot.products[0];
    lines.push({
      productId: p.id,
      description: p.name,
      qty: requestedQtyOverride && requestedQtyOverride > 0 ? requestedQtyOverride : 1,
      unit: p.unit,
      unitPriceRial: p.costPriceRial > 0 ? p.costPriceRial : p.unitPriceRial,
    });
  }

  return {
    suppliers,
    lines,
    noteFa:
      low.length > 0
        ? `مقادیر بر اساس نقطه سفارش قطعی ${toPersianDigits(low.length)} کالای کم‌موجود پیشنهاد شده است.`
        : 'هیچ کالایی زیر نقطه سفارش نبود؛ یک ردیف نمونه قابل ویرایش درج شد.',
  };
}

export { db as defaultDb };
export { normalizePersianText };
