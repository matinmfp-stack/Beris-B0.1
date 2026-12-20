import type { Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { formatToman } from '../../src/engine/money.ts';
import { normalizePersianText, persianMatch, toAsciiDigits } from '../../src/engine/persian.ts';
import type { ShellPillarId } from '../../src/navigation/navigationRegistry.ts';
import { type AuthenticatedRequest, requireAuth } from '../auth.ts';
import { db } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from '../services/invoiceLifecycleService.ts';
import { getUserScopedWorkspaceSnapshot } from '../services/workspaceScopeService.ts';

export type SearchCategory =
  | 'customers'
  | 'suppliers'
  | 'products'
  | 'invoices'
  | 'orders'
  | 'documents'
  | 'tasks'
  | 'payments'
  | 'checks'
  | 'employees'
  | 'activities';

export interface SearchResultItem {
  id: string;
  recordId: string;
  category: SearchCategory;
  categoryLabelFa: string;
  categoryLabelEn: string;
  title: string;
  subtitle: string;
  meta?: string;
  pillar: ShellPillarId;
  subTarget?: string;
}

export interface SearchResponsePayload {
  query: string;
  total: number;
  truncated: boolean;
  countsByCategory: Partial<Record<SearchCategory, number>>;
  results: SearchResultItem[];
  groups: Array<{
    category: SearchCategory;
    labelFa: string;
    labelEn: string;
    count: number;
    items: SearchResultItem[];
  }>;
}

const CATEGORY_META: Record<SearchCategory, { labelFa: string; labelEn: string }> = {
  customers: { labelFa: 'مشتریان', labelEn: 'Customers' },
  suppliers: { labelFa: 'تأمین‌کنندگان', labelEn: 'Suppliers' },
  products: { labelFa: 'کالاها و محصولات', labelEn: 'Products' },
  invoices: { labelFa: 'فاکتورها', labelEn: 'Invoices' },
  orders: { labelFa: 'سفارش‌ها و پیش‌فاکتورها', labelEn: 'Orders & Quotes' },
  documents: { labelFa: 'اسناد و صف OCR', labelEn: 'Documents & OCR' },
  tasks: { labelFa: 'وظایف و تحویل‌ها', labelEn: 'Tasks & Handoffs' },
  payments: { labelFa: 'پرداخت‌ها و هزینه‌ها', labelEn: 'Payments & Expenses' },
  checks: { labelFa: 'چک‌های صیادی', labelEn: 'Sayad Checks' },
  employees: { labelFa: 'کارکنان', labelEn: 'Employees' },
  activities: { labelFa: 'سوابق و فعالیت‌ها', labelEn: 'Activities & Logs' },
};

const CATEGORY_ORDER: SearchCategory[] = [
  'customers',
  'suppliers',
  'products',
  'invoices',
  'orders',
  'checks',
  'payments',
  'documents',
  'tasks',
  'employees',
  'activities',
];

function catLabels(category: SearchCategory) {
  return {
    categoryLabelFa: CATEGORY_META[category].labelFa,
    categoryLabelEn: CATEGORY_META[category].labelEn,
  };
}

function matchAny(fields: Array<string | number | undefined | null>, query: string): boolean {
  const normQ = normalizePersianText(query);
  if (!normQ) return true;
  const asciiQ = toAsciiDigits(query).toLowerCase().trim();
  for (const raw of fields) {
    if (raw === undefined || raw === null) continue;
    const str = String(raw);
    if (!str) continue;
    if (persianMatch(str, query)) return true;
    if (asciiQ && toAsciiDigits(str).toLowerCase().includes(asciiQ)) return true;
  }
  return false;
}

/**
 * Pure server-side scoped global search executor.
 * Reuses getUserScopedWorkspaceSnapshot so NO unauthorized financial, payroll,
 * HR, or audit record can ever leak through search.
 */
export function executeScopedGlobalSearch(
  database: DatabaseSync,
  actor: LifecycleActor,
  options: {
    query: string;
    category?: SearchCategory;
    limit?: number;
  }
): SearchResponsePayload {
  const query = String(options.query ?? '').trim();
  const limit = Math.min(Math.max(Number(options.limit) || 40, 1), 100);
  const categoryFilter = options.category;

  const snapshot = getUserScopedWorkspaceSnapshot(database, actor, {
    includeWorkTasks: true,
  });

  const auth = snapshot.authContext;
  const hasPerm = (code: string) =>
    Boolean(auth?.isOwnerOrAdmin || auth?.permissions.includes(code as never));

  const results: SearchResultItem[] = [];
  const shouldInclude = (cat: SearchCategory) => !categoryFilter || categoryFilter === cat;

  // 1. Customers & Suppliers (already warehouse/role sanitized by snapshot)
  if (shouldInclude('customers') || shouldInclude('suppliers')) {
    for (const p of snapshot.parties) {
      const isCust = p.type === 'customer' || p.type === 'both';
      const isSup = p.type === 'supplier' || p.type === 'both';
      const matched = matchAny([p.name, p.phone, p.address, p.notes, p.nationalOrEconomicId], query);
      if (!matched) continue;

      if (isCust && shouldInclude('customers')) {
        results.push({
          id: `cust_${p.id}`,
          recordId: p.id,
          category: 'customers',
          ...catLabels('customers'),
          title: p.name,
          subtitle: p.phone || p.address || 'مشتری ثبت‌شده',
          meta: p.type === 'both' ? 'مشتری و تأمین‌کننده' : 'مشتری',
          pillar: 'business_space',
          subTarget: 'parties',
        });
      }
      if (isSup && shouldInclude('suppliers')) {
        results.push({
          id: `sup_${p.id}`,
          recordId: p.id,
          category: 'suppliers',
          ...catLabels('suppliers'),
          title: p.name,
          subtitle: p.phone || p.address || 'تأمین‌کننده ثبت‌شده',
          meta: p.type === 'both' ? 'تأمین‌کننده و مشتری' : 'تأمین‌کننده',
          pillar: 'business_space',
          subTarget: 'parties',
        });
      }
    }
  }

  // 2. Products (cost sanitized by snapshot when unauthorized)
  if (shouldInclude('products')) {
    for (const prod of snapshot.products) {
      if (!matchAny([prod.name, prod.sku, prod.barcode, prod.category, prod.unit], query)) continue;
      results.push({
        id: `prod_${prod.id}`,
        recordId: prod.id,
        category: 'products',
        ...catLabels('products'),
        title: prod.name,
        subtitle: `کد: ${prod.sku || '—'} · موجودی: ${prod.stockQty} ${prod.unit}`,
        meta: prod.unitPriceRial > 0 ? formatToman(prod.unitPriceRial) : undefined,
        pillar: 'business_space',
        subTarget: 'inventory',
      });
    }
  }

  // 3. Invoices & Orders (already scoped by role & warehouse)
  if (shouldInclude('invoices') || shouldInclude('orders')) {
    for (const inv of snapshot.invoices) {
      const isOrder =
        inv.status === 'draft' || inv.docKind === 'order' || inv.docKind === 'proforma';
      const cat: SearchCategory = isOrder ? 'orders' : 'invoices';
      if (!shouldInclude(cat)) continue;

      const lineNames = inv.lines.map((l) => l.description).join(' ');
      if (!matchAny([inv.number, inv.partyName, inv.issueDateIso, inv.notes, lineNames], query)) {
        continue;
      }

      results.push({
        id: `inv_${inv.id}`,
        recordId: inv.id,
        category: cat,
        ...catLabels(cat),
        title: `${inv.number} · ${inv.partyName}`,
        subtitle: `${inv.type === 'sale' ? 'فروش' : 'خرید'} · ${inv.issueDateIso}`,
        meta: inv.grandTotalRial > 0 ? formatToman(inv.grandTotalRial) : undefined,
        pillar: 'business_space',
        subTarget: inv.type === 'purchase' ? 'purchases' : 'sales',
      });
    }
  }

  // 4. Documents / OCR Review Queue
  if (shouldInclude('documents')) {
    for (const rev of snapshot.reviewQueue) {
      if (!matchAny([rev.title, rev.partyName, rev.providerName, rev.status], query)) continue;
      results.push({
        id: `doc_${rev.id}`,
        recordId: rev.id,
        category: 'documents',
        ...catLabels('documents'),
        title: rev.title,
        subtitle: `${rev.partyName || 'نامشخص'} · ${
          rev.status === 'pending' ? 'در انتظار بررسی' : rev.status === 'approved' ? 'تأییدشده' : 'ردشده'
        }`,
        meta: 'صف OCR',
        pillar: 'work_center',
        subTarget: 'ocr',
      });
    }
  }

  // 5. Work Tasks & Pod Handoffs
  if (shouldInclude('tasks')) {
    const workTasks = snapshot.workTasks ?? [];
    for (const t of workTasks) {
      if (!matchAny([t.title, t.description, t.assigneeName, t.relatedDocLabel, t.status], query)) {
        continue;
      }
      results.push({
        id: `task_${t.id}`,
        recordId: t.id,
        category: 'tasks',
        ...catLabels('tasks'),
        title: t.title,
        subtitle: `${t.assigneeName || 'تخصیص‌نیافته'} · ${t.dueDateIso || 'بدون سررسید'}`,
        meta: t.priority === 'critical' ? 'بحرانی' : t.priority === 'high' ? 'فوری' : undefined,
        pillar: 'work_center',
        subTarget: 'inbox',
      });
    }

    for (const pod of snapshot.workPods ?? []) {
      for (const item of pod.items) {
        if (!matchAny([item.titleFa, pod.nameFa, item.stage, item.kind], query)) continue;
        results.push({
          id: `handoff_${item.id}`,
          recordId: item.id,
          category: 'tasks',
          ...catLabels('tasks'),
          title: item.titleFa,
          subtitle: `اتاق همکاری: ${pod.nameFa}`,
          meta: item.stage,
          pillar: 'work_center',
          subTarget: 'pods',
        });
      }
    }
  }

  // 6. Payments / Expenses / Payment Promises (finance gated by snapshot)
  if (shouldInclude('payments') && (snapshot.expenses.length > 0 || snapshot.paymentPromises.length > 0)) {
    for (const exp of snapshot.expenses) {
      if (!matchAny([exp.title, exp.category, exp.dateIso, exp.paymentSource, exp.notes], query)) continue;
      results.push({
        id: `exp_${exp.id}`,
        recordId: exp.id,
        category: 'payments',
        ...catLabels('payments'),
        title: exp.title,
        subtitle: `${exp.category} · ${exp.dateIso}`,
        meta: formatToman(exp.amountRial),
        pillar: 'business_space',
        subTarget: 'purchases',
      });
    }
    for (const pp of snapshot.paymentPromises) {
      if (!matchAny([pp.partyName, pp.notes, pp.promisedDateIso, pp.status], query)) continue;
      results.push({
        id: `pp_${pp.id}`,
        recordId: pp.id,
        category: 'payments',
        ...catLabels('payments'),
        title: `وعده پرداخت · ${pp.partyName}`,
        subtitle: `${pp.promisedDateIso}${pp.notes ? ` · ${pp.notes}` : ''}`,
        meta: formatToman(pp.amountRial),
        pillar: 'business_space',
        subTarget: 'receivables',
      });
    }
  }

  // 7. Checks (finance gated by snapshot)
  if (shouldInclude('checks') && snapshot.checks.length > 0) {
    for (const chk of snapshot.checks) {
      if (!matchAny([chk.partyName, chk.sayadId, chk.serialNumber, chk.bankName, chk.dueDateIso], query)) {
        continue;
      }
      results.push({
        id: `chk_${chk.id}`,
        recordId: chk.id,
        category: 'checks',
        ...catLabels('checks'),
        title: `چک ${chk.serialNumber || chk.sayadId} · ${chk.partyName}`,
        subtitle: `${chk.bankName} · سررسید: ${chk.dueDateIso}`,
        meta: formatToman(chk.amountRial),
        pillar: 'business_space',
        subTarget: 'checks',
      });
    }
  }

  // 8. Employees (STRICTLY HR / Payroll / Admin gated — never expose to unauthorized roles)
  if (
    shouldInclude('employees') &&
    (auth?.isOwnerOrAdmin || auth?.scopes.payrollAllowed || hasPerm('hr.employee.read'))
  ) {
    for (const emp of snapshot.employees) {
      if (!matchAny([emp.fullName, emp.roleTitle, emp.phone, emp.hireDateIso], query)) continue;
      results.push({
        id: `emp_${emp.id}`,
        recordId: emp.id,
        category: 'employees',
        ...catLabels('employees'),
        title: emp.fullName,
        subtitle: emp.roleTitle || emp.phone || 'پرسنل',
        pillar: 'business_space',
        subTarget: 'hr_assets',
      });
    }
  }

  // 9. Activities / Audit Logs (already role-filtered by snapshot)
  if (shouldInclude('activities') && snapshot.auditLogs.length > 0) {
    for (const log of snapshot.auditLogs) {
      if (!matchAny([log.action, log.summary, log.userName, log.targetType], query)) continue;
      results.push({
        id: `act_${log.id}`,
        recordId: log.id,
        category: 'activities',
        ...catLabels('activities'),
        title: log.action,
        subtitle: `${log.summary} · ${log.userName}`,
        meta: log.timestampIso.slice(0, 10),
        pillar: 'work_center',
        subTarget: 'inbox',
      });
    }
  }

  const countsByCategory: Partial<Record<SearchCategory, number>> = {};
  for (const item of results) {
    countsByCategory[item.category] = (countsByCategory[item.category] ?? 0) + 1;
  }

  const truncated = results.length > limit;
  const sliced = results.slice(0, limit);

  const groupMap = new Map<SearchCategory, SearchResultItem[]>();
  for (const item of sliced) {
    const arr = groupMap.get(item.category) ?? [];
    arr.push(item);
    groupMap.set(item.category, arr);
  }

  const groups = CATEGORY_ORDER.filter((cat) => groupMap.has(cat)).map((cat) => ({
    category: cat,
    labelFa: CATEGORY_META[cat].labelFa,
    labelEn: CATEGORY_META[cat].labelEn,
    count: countsByCategory[cat] ?? 0,
    items: groupMap.get(cat)!,
  }));

  return {
    query,
    total: results.length,
    truncated,
    countsByCategory,
    results: sliced,
    groups,
  };
}

export function registerSearchRoutes(app: Express): void {
  app.get('/api/search', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const query = String(req.query.q ?? '').trim();
    const rawCat = String(req.query.category ?? '').trim() as SearchCategory;
    const category = rawCat && rawCat in CATEGORY_META ? rawCat : undefined;
    const limit = Number(req.query.limit ?? 36);

    try {
      const payload = executeScopedGlobalSearch(
        db,
        {
          businessId: s.businessId,
          userId: s.userId,
          name: s.name,
          role: s.role,
        },
        { query, category, limit }
      );
      res.json(payload);
    } catch (err) {
      if (err instanceof HttpServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'خطا در جست‌وجوی اطلاعات مجاز.' });
    }
  });
}
