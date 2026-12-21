import type { DatabaseSync } from 'node:sqlite';
import { addDaysIso, todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import { isWarehouseAllowedFailClosed } from '../../src/engine/authorization.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function nextDocNumber(db: DatabaseSync, table: string, prefix: string, businessId: string): string {
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE business_id = ?`)
    .get(businessId) as { c: number };
  return `${prefix}-${1001 + Number(row.c ?? 0)}`;
}

function getEffectiveRole(db: DatabaseSync, actor: LifecycleActor): string {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  return policy?.role ?? userRoleToRoleId(actor.role);
}

// ── B9: Support Tickets & Quarantine Customer Returns ──
export function getSupportOverview(db: DatabaseSync, actor: LifecycleActor) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'دسترسی به میز پشتیبانی برای نقش فعلی فعال نیست.');
  }
  const assignedPartyIds = roleId === 'sales'
    ? new Set(
        (db.prepare(
          'SELECT id FROM parties WHERE business_id = ? AND assigned_salesperson_id = ?'
        ).all(actor.businessId, actor.userId) as Array<{ id: string }>).map((row) => row.id)
      )
    : null;

  const tickets = (
    db
      .prepare('SELECT * FROM support_tickets WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).filter((row) =>
    assignedPartyIds === null || (row.party_id !== null && assignedPartyIds.has(String(row.party_id)))
  ).map((t) => ({
    id: String(t.id),
    number: String(t.number),
    partyId: t.party_id ? String(t.party_id) : null,
    partyName: String(t.party_name ?? ''),
    category: String(t.category),
    priority: String(t.priority),
    status: String(t.status),
    subject: String(t.subject),
    description: String(t.description ?? ''),
    slaDueIso: t.sla_due_iso ? String(t.sla_due_iso) : null,
    resolutionNote: String(t.resolution_note ?? ''),
    createdAtIso: String(t.created_at_iso),
  }));

  const returns = (
    db
      .prepare('SELECT * FROM customer_returns WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).filter((row) => assignedPartyIds === null || assignedPartyIds.has(String(row.party_id)))
  .map((r) => ({
    id: String(r.id),
    number: String(r.number),
    originalInvoiceId: r.original_invoice_id ? String(r.original_invoice_id) : null,
    partyId: String(r.party_id),
    partyName: String(r.party_name),
    warehouseId: String(r.warehouse_id),
    reason: String(r.reason),
    status: String(r.status),
    totalReturnRial: Number(r.total_return_rial ?? 0),
    lines: safeParse<Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }>>(
      r.lines_json as string,
      []
    ),
    createdAtIso: String(r.created_at_iso),
  }));

  return { tickets, returns };
}

export function createSupportTicketTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    partyId?: string | null;
    category?: 'complaint' | 'warranty' | 'return_request' | 'inquiry';
    priority?: 'critical' | 'high' | 'medium' | 'low';
    subject: string;
    description?: string;
    relatedEntityType?: string | null;
    relatedEntityId?: string | null;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ثبت تیکت پشتیبانی را ندارید.');
  }
  const subject = String(params.subject ?? '').trim();
  if (subject.length < 3) throw new HttpServiceError(400, 'موضوع تیکت پشتیبانی الزامی است.');

  return runInTransaction(db, () => {
    let partyName = '';
    if (params.partyId) {
      const p = db
        .prepare('SELECT id, name, assigned_salesperson_id FROM parties WHERE id = ? AND business_id = ?')
        .get(params.partyId, actor.businessId) as
        | { id: string; name: string; assigned_salesperson_id: string | null }
        | undefined;
      if (!p) throw new HttpServiceError(404, 'مشتری یافت نشد.');
      if (roleId === 'sales' && p.assigned_salesperson_id !== actor.userId) {
        throw new HttpServiceError(403, 'این مشتری به شما تخصیص داده نشده است.');
      }
      partyName = p.name;
    }

    const id = genId('tkt');
    const number = nextDocNumber(db, 'support_tickets', 'TKT', actor.businessId);
    const nowIso = new Date().toISOString();
    const priority = params.priority ?? 'medium';
    const slaDays = priority === 'critical' ? 1 : priority === 'high' ? 2 : 5;
    const slaDueIso = addDaysIso(todayIsoDate(), slaDays);

    db.prepare(
      `INSERT INTO support_tickets (
        id, business_id, number, party_id, party_name, category, priority, status,
        subject, description, related_entity_type, related_entity_id, sla_due_iso,
        created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      params.partyId ?? null,
      partyName,
      params.category ?? 'complaint',
      priority,
      subject,
      String(params.description ?? '').trim(),
      params.relatedEntityType ?? null,
      params.relatedEntityId ?? null,
      slaDueIso,
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت تیکت پشتیبانی',
      targetType: 'support_ticket',
      targetId: id,
      summary: `تیکت ${number}: «${subject}» (SLA: ${slaDueIso})`,
    });

    return { id, number, status: 'open', slaDueIso };
  });
}

export function resolveSupportTicketTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { ticketId: string; status: 'resolved' | 'closed' | 'in_progress'; resolutionNote?: string }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز تغییر وضعیت تیکت پشتیبانی را ندارید.');
  }
  return runInTransaction(db, () => {
    const t = db
      .prepare('SELECT id, number, party_id FROM support_tickets WHERE id = ? AND business_id = ?')
      .get(params.ticketId, actor.businessId) as
      | { id: string; number: string; party_id: string | null }
      | undefined;
    if (!t) throw new HttpServiceError(404, 'تیکت یافت نشد.');
    if (roleId === 'sales' && t.party_id) {
      const party = db.prepare(
        'SELECT assigned_salesperson_id FROM parties WHERE id = ? AND business_id = ?'
      ).get(t.party_id, actor.businessId) as { assigned_salesperson_id: string | null } | undefined;
      if (party?.assigned_salesperson_id !== actor.userId) {
        throw new HttpServiceError(403, 'این تیکت متعلق به مشتری تخصیص‌یافته به شما نیست.');
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE support_tickets SET status = ?, resolution_note = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?`
    ).run(params.status, String(params.resolutionNote ?? '').trim(), nowIso, t.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'به‌روزرسانی تیکت پشتیبانی',
      targetType: 'support_ticket',
      targetId: t.id,
      summary: `${t.number} -> ${params.status}`,
    });

    return { ok: true, id: t.id, status: params.status };
  });
}

/**
 * Registers a Customer Return (A8 / B9 — Scenario 4).
 * CRITICAL INTEGRITY: Returned stock ALWAYS enters quarantined_qty + creates a pending
 * quality_inspections record instead of silently becoming available stock!
 */
export function createQuarantineReturnTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    originalInvoiceId?: string | null;
    partyId: string;
    warehouseId: string;
    reason: string;
    lines: Array<{ productId: string; qty: number; unitPriceRial?: number }>;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ثبت مرجوعی مشتری را ندارید.');
  }
  const reason = String(params.reason ?? '').trim();
  if (reason.length < 3) throw new HttpServiceError(400, 'ثبت دلیل مرجوعی کالا الزامی است.');
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک قلم کالا برای مرجوعی الزامی است.');
  }

  return runInTransaction(db, () => {
    const party = db
      .prepare('SELECT id, name, assigned_salesperson_id FROM parties WHERE id = ? AND business_id = ?')
      .get(params.partyId, actor.businessId) as
      | { id: string; name: string; assigned_salesperson_id: string | null }
      | undefined;
    if (!party) throw new HttpServiceError(404, 'مشتری یافت نشد.');
    if (roleId === 'sales' && party.assigned_salesperson_id !== actor.userId) {
      throw new HttpServiceError(403, 'این مشتری به شما تخصیص داده نشده است.');
    }

    const wh = db
      .prepare('SELECT id FROM warehouses WHERE id = ? AND business_id = ?')
      .get(params.warehouseId, actor.businessId) as { id: string } | undefined;
    if (!wh) throw new HttpServiceError(404, 'انبار یافت نشد.');
    if (roleId !== 'admin' && actor.role !== 'owner') {
      const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
      if (!isWarehouseAllowedFailClosed('explicit_only', policy?.allowedWarehouseIds ?? [], wh.id)) {
        throw new HttpServiceError(403, 'انبار مقصد خارج از محدوده دسترسی شماست.');
      }
    }

    const id = genId('ret');
    const number = nextDocNumber(db, 'customer_returns', 'RET', actor.businessId);
    const nowIso = new Date().toISOString();
    const resolvedLines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }> = [];
    let totalReturnRial = 0;

    for (const l of params.lines) {
      const prod = db
        .prepare('SELECT id, name, unit_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(l.productId, actor.businessId) as { id: string; name: string; unit_price_rial: number } | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالا یافت نشد.');
      const qty = Math.trunc(Number(l.qty));
      if (qty <= 0) throw new HttpServiceError(400, 'تعداد مرجوعی باید مثبت باشد.');
      const unitPriceRial = Number.isSafeInteger(Number(l.unitPriceRial))
        ? Math.max(0, Math.trunc(Number(l.unitPriceRial)))
        : prod.unit_price_rial;
      totalReturnRial += qty * unitPriceRial;

      // Put returned stock into QUARANTINE (NOT available stock_qty!)
      db.prepare(
        `UPDATE products SET quarantined_qty = COALESCE(quarantined_qty, 0) + ? WHERE id = ? AND business_id = ?`
      ).run(qty, prod.id, actor.businessId);

      db.prepare(
        `INSERT INTO quality_inspections (
          id, business_id, source_type, source_id, product_id, product_name,
          warehouse_id, quarantined_qty, accepted_qty, damaged_qty, status,
          notes, created_at_iso, updated_at_iso
        ) VALUES (?, ?, 'sale_return', ?, ?, ?, ?, ?, 0, 0, 'pending', ?, ?, ?)`
      ).run(
        genId('qc'),
        actor.businessId,
        id,
        prod.id,
        prod.name,
        wh.id,
        qty,
        `قرنطینه مرجوعی مشتری ${number}: ${reason}`,
        nowIso,
        nowIso
      );

      resolvedLines.push({ productId: prod.id, productName: prod.name, qty, unitPriceRial });
    }

    db.prepare(
      `INSERT INTO customer_returns (
        id, business_id, number, original_invoice_id, party_id, party_name,
        warehouse_id, reason, status, lines_json, total_return_rial,
        created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'quarantined', ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      params.originalInvoiceId ?? null,
      party.id,
      party.name,
      wh.id,
      reason,
      JSON.stringify(resolvedLines),
      totalReturnRial,
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت مرجوعی در قرنطینه',
      targetType: 'customer_return',
      targetId: id,
      summary: `مرجوعی ${number} از «${party.name}» به مبلغ ${formatToman(totalReturnRial)} وارد قرنطینه کنترل کیفیت شد`,
    });

    return { id, number, status: 'quarantined', totalReturnRial, lines: resolvedLines };
  });
}

// ── B10: Unified Versioned Document Center ──
export function getDocumentsOverview(db: DatabaseSync, actor: LifecycleActor) {
  const roleId = getEffectiveRole(db, actor);
  if (!['admin', 'accountant', 'sales', 'buyer', 'warehouse', 'hr', 'medical_plugin'].includes(roleId)) {
    throw new HttpServiceError(403, 'مجوز مشاهده اسناد داخلی را ندارید.');
  }
  const isPrivileged = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant';

  const rows = db
    .prepare('SELECT * FROM enterprise_documents WHERE business_id = ? ORDER BY updated_at_iso DESC LIMIT 120')
    .all(actor.businessId) as Array<Record<string, unknown>>;

  const visible = isPrivileged
    ? rows
    : rows.filter((d) => String(d.access_scope) !== 'restricted' || String(d.owner_user_id) === actor.userId);

  const today = todayIsoDate();
  const docs = visible.map((d) => {
    const expiresAtIso = d.expires_at_iso ? String(d.expires_at_iso) : null;
    return {
      id: String(d.id),
      title: String(d.title),
      category: String(d.category),
      accessScope: String(d.access_scope),
      linkedEntityType: d.linked_entity_type ? String(d.linked_entity_type) : null,
      linkedEntityId: d.linked_entity_id ? String(d.linked_entity_id) : null,
      expiresAtIso,
      isExpiringSoon: Boolean(expiresAtIso && expiresAtIso >= today && expiresAtIso <= addDaysIso(today, 30)),
      status: String(d.status),
      currentVersion: Number(d.current_version ?? 1),
      versionHistory: safeParse<Array<{ version: number; note: string; atIso: string; byName: string }>>(
        d.version_history_json as string,
        []
      ),
      referenceUrlOrCode: String(d.reference_url_or_code ?? ''),
      summary: String(d.summary ?? ''),
      updatedAtIso: String(d.updated_at_iso),
    };
  });

  return { documents: docs };
}

export function createDocumentTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    title: string;
    category?: string;
    accessScope?: 'internal' | 'restricted';
    linkedEntityType?: string | null;
    linkedEntityId?: string | null;
    expiresAtIso?: string | null;
    referenceUrlOrCode?: string;
    summary?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  const requestedScope = params.accessScope === 'restricted' ? 'restricted' : 'internal';
  const canManageInternal = ['admin', 'accountant', 'buyer', 'hr'].includes(roleId) || actor.role === 'owner';
  const canManageRestricted = ['admin', 'accountant'].includes(roleId) || actor.role === 'owner';
  if (requestedScope === 'restricted' ? !canManageRestricted : !canManageInternal) {
    throw new HttpServiceError(403, 'مجوز ثبت سند با این سطح محرمانگی را ندارید.');
  }
  const title = String(params.title ?? '').trim();
  if (title.length < 2) throw new HttpServiceError(400, 'عنوان سند الزامی است.');

  return runInTransaction(db, () => {
    const id = genId('doc');
    const nowIso = new Date().toISOString();
    const versionHistory = [{ version: 1, note: 'نسخه اولیه ثبت شد', atIso: nowIso, byName: actor.name }];

    db.prepare(
      `INSERT INTO enterprise_documents (
        id, business_id, title, category, access_scope, linked_entity_type, linked_entity_id,
        expires_at_iso, status, current_version, version_history_json, reference_url_or_code,
        summary, owner_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      title,
      String(params.category ?? 'contract'),
      requestedScope,
      params.linkedEntityType ?? null,
      params.linkedEntityId ?? null,
      params.expiresAtIso ?? null,
      JSON.stringify(versionHistory),
      String(params.referenceUrlOrCode ?? '').trim(),
      String(params.summary ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت سند در مرکز اسناد',
      targetType: 'enterprise_document',
      targetId: id,
      summary: `ثبت سند «${title}» (نسخه ۱)`,
    });

    return { id, title, currentVersion: 1, status: 'active' };
  });
}

export function addDocumentVersionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { documentId: string; note: string; referenceUrlOrCode?: string }
) {
  const note = String(params.note ?? '').trim();
  if (note.length < 2) throw new HttpServiceError(400, 'توضیح تغییرات نسخه جدید الزامی است.');

  const roleId = getEffectiveRole(db, actor);
  const isPrivileged = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant';
  const canManageInternal = ['admin', 'accountant', 'buyer', 'hr'].includes(roleId) || actor.role === 'owner';

  return runInTransaction(db, () => {
    const doc = db
      .prepare(
        'SELECT id, title, access_scope, owner_user_id, current_version, version_history_json FROM enterprise_documents WHERE id = ? AND business_id = ?'
      )
      .get(params.documentId, actor.businessId) as
      | {
          id: string;
          title: string;
          access_scope: string;
          owner_user_id: string;
          current_version: number;
          version_history_json: string;
        }
      | undefined;
    if (!doc) throw new HttpServiceError(404, 'سند یافت نشد.');
    if (doc.access_scope === 'restricted' && !isPrivileged) {
      throw new HttpServiceError(403, 'دسترسی به ثبت نسخه سند محرمانه فقط برای مالک، مدیر سیستم یا حسابدار مجاز است.');
    }
    if (doc.access_scope !== 'restricted' && !canManageInternal) {
      throw new HttpServiceError(403, 'مجوز ثبت نسخه جدید برای اسناد داخلی را ندارید.');
    }

    const nextVer = Number(doc.current_version) + 1;
    const nowIso = new Date().toISOString();
    const history = safeParse<Array<{ version: number; note: string; atIso: string; byName: string }>>(
      doc.version_history_json,
      []
    );
    history.push({ version: nextVer, note, atIso: nowIso, byName: actor.name });

    db.prepare(
      `UPDATE enterprise_documents
       SET current_version = ?, version_history_json = ?, reference_url_or_code = COALESCE(NULLIF(?, ''), reference_url_or_code), updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(nextVer, JSON.stringify(history), String(params.referenceUrlOrCode ?? '').trim(), nowIso, doc.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت نسخه جدید سند',
      targetType: 'enterprise_document',
      targetId: doc.id,
      summary: `«${doc.title}» به نسخه ${nextVer} ارتقا یافت: ${note}`,
    });

    return { ok: true, id: doc.id, currentVersion: nextVer };
  });
}
