import type { DatabaseSync } from 'node:sqlite';
import { isWarehouseAllowedFailClosed } from '../../src/engine/authorization.ts';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { evaluateSegregationOfDuties } from '../../src/engine/segregationOfDuties.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

export interface ProcurementLineItem {
  productId: string;
  productName: string;
  qty: number;
  unitPriceRial: number;
  lineTotalRial: number;
}

export interface GrnLineItem {
  productId: string;
  productName: string;
  orderedQty: number;
  acceptedQty: number;
  quarantinedQty: number;
  damagedQty: number;
  unitCostRial: number;
}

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

function getEffectiveRole(db: DatabaseSync, actor: LifecycleActor): string {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  return policy?.role ?? userRoleToRoleId(actor.role);
}

function assertProcurementRead(db: DatabaseSync, actor: LifecycleActor): string {
  const roleId = getEffectiveRole(db, actor);
  if (!['admin', 'accountant', 'buyer', 'warehouse'].includes(roleId)) {
    throw new HttpServiceError(403, 'نقش فعلی مجوز مشاهده اطلاعات تدارکات را ندارد.');
  }
  return roleId;
}

function assertCanCreateRequisition(db: DatabaseSync, actor: LifecycleActor): void {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant' && roleId !== 'buyer') {
    throw new HttpServiceError(403, 'مجوز ثبت درخواست خرید را ندارید.');
  }
}

function assertCanApproveProcurement(db: DatabaseSync, actor: LifecycleActor): string {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant') {
    throw new HttpServiceError(403, 'فقط مالک، مدیر سیستم یا حسابدار مجاز به تأیید درخواست/سفارش خرید است.');
  }
  return roleId;
}

function nextDocNumber(db: DatabaseSync, table: string, prefix: string, businessId: string): string {
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE business_id = ?`)
    .get(businessId) as { c: number };
  return `${prefix}-${1001 + Number(row.c ?? 0)}`;
}

export function getProcurementOverview(db: DatabaseSync, actor: LifecycleActor) {
  const roleId = assertProcurementRead(db, actor);
  const canApprove = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant';
  const canReceive = actor.role === 'owner' || roleId === 'admin' || roleId === 'warehouse' || roleId === 'buyer';
  const canMatch = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant' || roleId === 'buyer';

  const requisitions = (
    db
      .prepare('SELECT * FROM purchase_requisitions WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    number: String(r.number),
    requestedByUserId: String(r.requested_by_user_id),
    requestedByName: String(r.requested_by_name),
    neededByIso: r.needed_by_iso ? String(r.needed_by_iso) : null,
    status: String(r.status),
    lines: safeParse<ProcurementLineItem[]>(r.lines_json as string, []),
    estimatedTotalRial: Number(r.estimated_total_rial ?? 0),
    notes: String(r.notes ?? ''),
    convertedPoId: r.converted_po_id ? String(r.converted_po_id) : null,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
    createdAtIso: String(r.created_at_iso),
  }));

  const orders = (
    db
      .prepare('SELECT * FROM purchase_orders WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    number: String(r.number),
    requisitionId: r.requisition_id ? String(r.requisition_id) : null,
    supplierId: String(r.supplier_id),
    supplierName: String(r.supplier_name),
    warehouseId: String(r.warehouse_id),
    status: String(r.status),
    lines: safeParse<ProcurementLineItem[]>(r.lines_json as string, []),
    totalAmountRial: Number(r.total_amount_rial ?? 0),
    expectedDateIso: r.expected_date_iso ? String(r.expected_date_iso) : null,
    notes: String(r.notes ?? ''),
    createdAtIso: String(r.created_at_iso),
  }));

  const grns = (
    db
      .prepare('SELECT * FROM goods_receipt_notes WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    number: String(r.number),
    poId: r.po_id ? String(r.po_id) : null,
    supplierId: String(r.supplier_id),
    supplierName: String(r.supplier_name),
    warehouseId: String(r.warehouse_id),
    receivedDateIso: String(r.received_date_iso),
    status: String(r.status),
    lines: safeParse<GrnLineItem[]>(r.lines_json as string, []),
    totalReceivedValueRial: Number(r.total_received_value_rial ?? 0),
    notes: String(r.notes ?? ''),
    createdAtIso: String(r.created_at_iso),
  }));

  const inspections = (
    db
      .prepare('SELECT * FROM quality_inspections WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    sourceType: String(r.source_type),
    sourceId: String(r.source_id),
    productId: String(r.product_id),
    productName: String(r.product_name),
    warehouseId: String(r.warehouse_id),
    quarantinedQty: Number(r.quarantined_qty ?? 0),
    acceptedQty: Number(r.accepted_qty ?? 0),
    damagedQty: Number(r.damaged_qty ?? 0),
    status: String(r.status),
    notes: String(r.notes ?? ''),
    createdAtIso: String(r.created_at_iso),
  }));

  const matches = (
    db
      .prepare('SELECT * FROM three_way_match_records WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    poId: String(r.po_id),
    grnId: String(r.grn_id),
    invoiceId: String(r.invoice_id),
    status: String(r.status),
    toleranceBps: Number(r.tolerance_bps ?? 100),
    discrepancies: safeParse<Array<Record<string, unknown>>>(r.discrepancy_json as string, []),
    summary: safeParse<Record<string, unknown>>(r.summary_json as string, {}),
    createdAtIso: String(r.created_at_iso),
  }));

  return {
    requisitions,
    orders,
    grns,
    inspections,
    matches,
    permissions: { canApprove, canReceive, canMatch },
  };
}

export function createPurchaseRequisitionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    neededByIso?: string;
    departmentId?: string | null;
    lines: Array<{ productId: string; qty: number; unitPriceRial: number }>;
    notes?: string;
  }
) {
  assertCanCreateRequisition(db, actor);
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک قلم کالا برای درخواست خرید الزامی است.');
  }

  return runInTransaction(db, () => {
    const resolvedLines: ProcurementLineItem[] = params.lines.map((l) => {
      const prod = db
        .prepare('SELECT id, name, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(String(l.productId), actor.businessId) as
        | { id: string; name: string; cost_price_rial: number }
        | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالای انتخاب‌شده یافت نشد.');
      const qty = Math.trunc(Number(l.qty));
      const unitPriceRial = Number.isSafeInteger(Number(l.unitPriceRial)) && Number(l.unitPriceRial) >= 0
        ? Math.trunc(Number(l.unitPriceRial))
        : prod.cost_price_rial;
      if (!Number.isSafeInteger(qty) || qty <= 0) {
        throw new HttpServiceError(400, `تعداد کالا برای «${prod.name}» باید مثبت باشد.`);
      }
      return {
        productId: prod.id,
        productName: prod.name,
        qty,
        unitPriceRial,
        lineTotalRial: qty * unitPriceRial,
      };
    });

    const estimatedTotalRial = resolvedLines.reduce((s, l) => s + l.lineTotalRial, 0);
    const id = genId('pr');
    const number = nextDocNumber(db, 'purchase_requisitions', 'PR', actor.businessId);
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO purchase_requisitions (
        id, business_id, number, requested_by_user_id, requested_by_name,
        department_id, needed_by_iso, status, lines_json, estimated_total_rial,
        notes, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      actor.userId,
      actor.name,
      params.departmentId ?? null,
      params.neededByIso ?? null,
      JSON.stringify(resolvedLines),
      estimatedTotalRial,
      String(params.notes ?? '').trim(),
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت درخواست خرید (PR)',
      targetType: 'purchase_requisition',
      targetId: id,
      summary: `درخواست خرید ${number} به مبلغ برآوردی ${formatToman(estimatedTotalRial)}`,
    });

    return { id, number, status: 'pending_approval', estimatedTotalRial, lines: resolvedLines };
  });
}

export function decidePurchaseRequisitionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { prId: string; decision: 'approve' | 'reject'; reason?: string }
) {
  assertCanApproveProcurement(db, actor);
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM purchase_requisitions WHERE id = ? AND business_id = ?')
      .get(params.prId, actor.businessId) as
      | { id: string; number: string; status: string; requested_by_user_id: string }
      | undefined;
    if (!row) throw new HttpServiceError(404, 'درخواست خرید یافت نشد.');
    if (row.status !== 'pending_approval' && row.status !== 'draft') {
      throw new HttpServiceError(400, `درخواست خرید در وضعیت «${row.status}» قابل تغییر نیست.`);
    }

    // Segregation of duties: non-owner cannot self-approve their own requisition
    if (params.decision === 'approve') {
      const sod = evaluateSegregationOfDuties({
        action: 'procurement.pr.approve',
        creatorUserId: row.requested_by_user_id,
        actorUserId: actor.userId,
        actorRole: actor.role,
        isOwner: actor.role === 'owner',
      });
      if (!sod.allowed) {
        throw new HttpServiceError(403, sod.reasonFa ?? 'تأیید درخواست خرید خودتان طبق اصل تفکیک وظایف مجاز نیست.');
      }
    }

    const nextStatus = params.decision === 'approve' ? 'approved' : 'rejected';
    const reason = String(params.reason ?? '').trim();
    if (params.decision === 'reject' && reason.length < 2) {
      throw new HttpServiceError(400, 'برای رد درخواست خرید، ثبت دلیل الزامی است.');
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE purchase_requisitions
       SET status = ?, approved_by_user_id = ?, approved_at_iso = ?, rejection_reason = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(nextStatus, actor.userId, nowIso, params.decision === 'reject' ? reason : null, nowIso, row.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: params.decision === 'approve' ? 'تأیید درخواست خرید' : 'رد درخواست خرید',
      targetType: 'purchase_requisition',
      targetId: row.id,
      summary: `${row.number} -> ${nextStatus}${reason ? ` (${reason})` : ''}`,
    });

    return { ok: true, id: row.id, status: nextStatus };
  });
}

/**
 * Creates a Purchase Order (PO).
 * CRITICAL INTEGRITY RULE (A4): A Purchase Order NEVER increases physical or available inventory!
 */
export function createPurchaseOrderTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    requisitionId?: string | null;
    supplierId: string;
    warehouseId: string;
    expectedDateIso?: string;
    lines: Array<{ productId: string; qty: number; unitPriceRial: number }>;
    notes?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'buyer') {
    throw new HttpServiceError(403, 'مجوز صدور سفارش خرید (PO) ندارید.');
  }

  return runInTransaction(db, () => {
    const supplier = db
      .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
      .get(String(params.supplierId), actor.businessId) as { id: string; name: string } | undefined;
    if (!supplier) throw new HttpServiceError(404, 'تأمین‌کننده یافت نشد.');

    const warehouse = db
      .prepare('SELECT id FROM warehouses WHERE id = ? AND business_id = ?')
      .get(String(params.warehouseId), actor.businessId) as { id: string } | undefined;
    if (!warehouse) throw new HttpServiceError(404, 'انبار مقصد یافت نشد.');

    if (params.requisitionId) {
      const pr = db
        .prepare('SELECT id, status, converted_po_id FROM purchase_requisitions WHERE id = ? AND business_id = ?')
        .get(params.requisitionId, actor.businessId) as
        | { id: string; status: string; converted_po_id: string | null }
        | undefined;
      if (!pr) throw new HttpServiceError(404, 'درخواست خرید مرجع یافت نشد.');
      if (pr.status !== 'approved') {
        throw new HttpServiceError(400, 'فقط درخواست خرید تأییدشده قابل تبدیل به سفارش خرید است.');
      }
      if (pr.converted_po_id) {
        throw new HttpServiceError(409, 'این درخواست خرید قبلاً به سفارش خرید تبدیل شده است.');
      }
    }

    if (!Array.isArray(params.lines) || params.lines.length === 0) {
      throw new HttpServiceError(400, 'حداقل یک قلم کالا برای سفارش خرید الزامی است.');
    }

    const resolvedLines: ProcurementLineItem[] = params.lines.map((l) => {
      const prod = db
        .prepare('SELECT id, name FROM products WHERE id = ? AND business_id = ?')
        .get(String(l.productId), actor.businessId) as { id: string; name: string } | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالای سفارش یافت نشد.');
      const qty = Math.trunc(Number(l.qty));
      const unitPriceRial = Math.trunc(Number(l.unitPriceRial));
      if (qty <= 0 || unitPriceRial < 0) {
        throw new HttpServiceError(400, 'تعداد و قیمت واحد سفارش باید معتبر باشد.');
      }
      return {
        productId: prod.id,
        productName: prod.name,
        qty,
        unitPriceRial,
        lineTotalRial: qty * unitPriceRial,
      };
    });

    const totalAmountRial = resolvedLines.reduce((s, l) => s + l.lineTotalRial, 0);
    const id = genId('po');
    const number = nextDocNumber(db, 'purchase_orders', 'PO', actor.businessId);
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO purchase_orders (
        id, business_id, number, requisition_id, supplier_id, supplier_name, warehouse_id,
        status, lines_json, total_amount_rial, expected_date_iso, notes,
        created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ordered', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      params.requisitionId ?? null,
      supplier.id,
      supplier.name,
      warehouse.id,
      JSON.stringify(resolvedLines),
      totalAmountRial,
      params.expectedDateIso ?? null,
      String(params.notes ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso
    );

    if (params.requisitionId) {
      db.prepare(
        `UPDATE purchase_requisitions SET status = 'converted', converted_po_id = ?, updated_at_iso = ?
         WHERE id = ? AND business_id = ?`
      ).run(id, nowIso, params.requisitionId, actor.businessId);
    }

    // NOTE: ZERO stock movement or product qty mutation happens here!
    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'صدور سفارش خرید (PO)',
      targetType: 'purchase_order',
      targetId: id,
      summary: `سفارش خرید ${number} برای «${supplier.name}» به مبلغ ${formatToman(totalAmountRial)} (بدون تغییر موجودی انبار)`,
    });

    return { id, number, status: 'ordered', totalAmountRial, lines: resolvedLines };
  });
}

/**
 * Posts a Goods Receipt Note (GRN).
 * AUTHORITATIVE INVENTORY EVENT (A4 / A8):
 * - acceptedQty increments products.stock_qty + inserts inventory_movements & stock_valuation_layers
 * - quarantinedQty increments products.quarantined_qty + creates a pending quality_inspections record
 * - damagedQty increments products.damaged_qty
 */
export function postGoodsReceiptTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    poId?: string | null;
    supplierId: string;
    warehouseId: string;
    receivedDateIso?: string;
    lines: Array<{
      productId: string;
      orderedQty?: number;
      acceptedQty: number;
      quarantinedQty?: number;
      damagedQty?: number;
      unitCostRial: number;
    }>;
    notes?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'warehouse' && roleId !== 'buyer') {
    throw new HttpServiceError(403, 'فقط انباردار، خریدار یا مدیر سیستم مجاز به ثبت رسید کالا (GRN) است.');
  }

  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک قلم برای رسید کالا الزامی است.');
  }

  const poId = typeof params.poId === 'string' ? params.poId.trim() : '';
  const hasPurchaseOrder = poId.length > 0;

  return runInTransaction(db, () => {
    const supplier = db
      .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
      .get(String(params.supplierId ?? ''), actor.businessId) as { id: string; name: string } | undefined;
    if (!supplier) throw new HttpServiceError(404, 'تأمین‌کننده یافت نشد.');

    const warehouse = db
      .prepare('SELECT id FROM warehouses WHERE id = ? AND business_id = ?')
      .get(String(params.warehouseId ?? ''), actor.businessId) as { id: string } | undefined;
    if (!warehouse) throw new HttpServiceError(404, 'انبار یافت نشد.');

    const parseNonNegativeInteger = (
      value: unknown,
      fallback: number,
      fieldLabel: string,
      productName: string
    ): number => {
      if (value === undefined || value === null || value === '') return fallback;
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        throw new HttpServiceError(400, `مقدار «${fieldLabel}» برای «${productName}» باید عدد صحیح و نامنفی باشد.`);
      }
      return parsed;
    };

    const purchaseOrder = hasPurchaseOrder
      ? db
          .prepare('SELECT id, status, supplier_id, warehouse_id, lines_json FROM purchase_orders WHERE id = ? AND business_id = ?')
          .get(poId, actor.businessId) as
            | { id: string; status: string; supplier_id: string; warehouse_id: string; lines_json: string }
            | undefined
      : undefined;

    if (hasPurchaseOrder && !purchaseOrder) {
      throw new HttpServiceError(404, 'سفارش خرید مرجع یافت نشد.');
    }
    if (purchaseOrder?.status === 'cancelled') {
      throw new HttpServiceError(400, 'امکان ثبت رسید کالا برای سفارش لغوشده وجود ندارد.');
    }
    if (purchaseOrder?.status === 'received') {
      throw new HttpServiceError(409, 'این سفارش خرید قبلاً به‌طور کامل دریافت شده است.');
    }
    if (purchaseOrder && purchaseOrder.supplier_id !== supplier.id) {
      throw new HttpServiceError(400, 'تأمین‌کننده رسید با تأمین‌کننده سفارش خرید یکسان نیست.');
    }
    if (purchaseOrder && purchaseOrder.warehouse_id !== warehouse.id) {
      throw new HttpServiceError(400, 'انبار رسید با انبار مقصد سفارش خرید یکسان نیست.');
    }

    const orderedByProduct = new Map<string, number>();
    if (purchaseOrder) {
      const purchaseOrderLines = safeParse<ProcurementLineItem[]>(purchaseOrder.lines_json, []);
      for (const line of purchaseOrderLines) {
        const qty = Number(line.qty);
        if (!line.productId || !Number.isSafeInteger(qty) || qty <= 0) {
          throw new HttpServiceError(409, 'اقلام سفارش خرید مرجع معتبر نیستند؛ ابتدا اطلاعات سفارش را اصلاح کنید.');
        }
        orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + qty);
      }
      if (orderedByProduct.size === 0) {
        throw new HttpServiceError(409, 'سفارش خرید مرجع فاقد اقلام معتبر است.');
      }
    }

    const submittedProductIds = params.lines.map((line) => String(line.productId ?? '').trim());
    if (submittedProductIds.some((id) => !id) || new Set(submittedProductIds).size !== submittedProductIds.length) {
      throw new HttpServiceError(400, 'هر کالا باید فقط یک‌بار در رسید کالا درج شود.');
    }

    const previouslyReceivedByProduct = new Map<string, number>();
    if (purchaseOrder) {
      const priorReceipts = db
        .prepare('SELECT lines_json FROM goods_receipt_notes WHERE business_id = ? AND po_id = ?')
        .all(actor.businessId, purchaseOrder.id) as Array<{ lines_json: string }>;
      for (const priorReceipt of priorReceipts) {
        for (const line of safeParse<GrnLineItem[]>(priorReceipt.lines_json, [])) {
          const physicalQty =
            Number(line.acceptedQty ?? 0) +
            Number(line.quarantinedQty ?? 0) +
            Number(line.damagedQty ?? 0);
          if (Number.isSafeInteger(physicalQty) && physicalQty > 0) {
            previouslyReceivedByProduct.set(
              line.productId,
              (previouslyReceivedByProduct.get(line.productId) ?? 0) + physicalQty
            );
          }
        }
      }
    }

    const id = genId('grn');
    const number = nextDocNumber(db, 'goods_receipt_notes', 'GRN', actor.businessId);
    const nowIso = new Date().toISOString();
    const receivedDateIso = params.receivedDateIso && /^\d{4}-\d{2}-\d{2}$/.test(params.receivedDateIso)
      ? params.receivedDateIso
      : todayIsoDate();

    const resolvedLines: GrnLineItem[] = [];
    let hasQuarantine = false;
    let totalReceivedValueRial = 0;

    for (const line of params.lines) {
      const productId = String(line.productId ?? '').trim();
      const prod = db
        .prepare('SELECT id, name, stock_qty, quarantined_qty, damaged_qty, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(productId, actor.businessId) as
        | { id: string; name: string; stock_qty: number; quarantined_qty: number; damaged_qty: number; cost_price_rial: number }
        | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالا یافت نشد.');

      const acceptedQty = parseNonNegativeInteger(line.acceptedQty, 0, 'مقدار سالم', prod.name);
      const quarantinedQty = parseNonNegativeInteger(line.quarantinedQty, 0, 'مقدار قرنطینه', prod.name);
      const damagedQty = parseNonNegativeInteger(line.damagedQty, 0, 'مقدار آسیب‌دیده', prod.name);
      const physicalQty = acceptedQty + quarantinedQty + damagedQty;
      if (!Number.isSafeInteger(physicalQty) || physicalQty <= 0) {
        throw new HttpServiceError(400, `مجموع مقدار دریافتی برای «${prod.name}» باید عدد صحیح و مثبت باشد.`);
      }

      const orderedQty = purchaseOrder
        ? orderedByProduct.get(prod.id)
        : parseNonNegativeInteger(line.orderedQty, physicalQty, 'تعداد سفارش', prod.name);
      if (purchaseOrder && orderedQty === undefined) {
        throw new HttpServiceError(400, `کالای «${prod.name}» در سفارش خرید مرجع وجود ندارد.`);
      }
      if (orderedQty === undefined || orderedQty <= 0 || physicalQty > orderedQty) {
        throw new HttpServiceError(400, `مقدار دریافتی «${prod.name}» از مقدار سفارش بیشتر است.`);
      }

      const unitCostRial = parseNonNegativeInteger(
        line.unitCostRial,
        Number(prod.cost_price_rial ?? 0),
        'بهای واحد',
        prod.name
      );
      const lineValue = acceptedQty * unitCostRial;
      if (!Number.isSafeInteger(lineValue) || !Number.isSafeInteger(totalReceivedValueRial + lineValue)) {
        throw new HttpServiceError(400, `ارزش رسید برای «${prod.name}» از محدوده مجاز بیشتر است.`);
      }

      if (purchaseOrder) {
        const alreadyReceived = previouslyReceivedByProduct.get(prod.id) ?? 0;
        if (alreadyReceived + physicalQty > orderedQty) {
          throw new HttpServiceError(
            409,
            `مقدار تجمعی دریافت «${prod.name}» از سفارش بیشتر می‌شود. مانده قابل دریافت: ${Math.max(0, orderedQty - alreadyReceived)}.`
          );
        }
      }

      resolvedLines.push({
        productId: prod.id,
        productName: prod.name,
        orderedQty,
        acceptedQty,
        quarantinedQty,
        damagedQty,
        unitCostRial,
      });
      totalReceivedValueRial += lineValue;

      db.prepare(
        `UPDATE products
         SET stock_qty = stock_qty + ?,
             quarantined_qty = COALESCE(quarantined_qty, 0) + ?,
             damaged_qty = COALESCE(damaged_qty, 0) + ?
         WHERE id = ? AND business_id = ?`
      ).run(acceptedQty, quarantinedQty, damagedQty, prod.id, actor.businessId);

      if (acceptedQty > 0) {
        db.prepare(
          `INSERT INTO inventory_movements (
            id, business_id, product_id, warehouse_id, batch_id, movement_type,
            qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'grn_receipt', ?, ?, 'goods_receipt_note', ?, ?, ?, ?)`
        ).run(
          genId('mov'),
          actor.businessId,
          prod.id,
          warehouse.id,
          acceptedQty,
          unitCostRial,
          id,
          `رسید کالا ${number}`,
          actor.userId,
          nowIso
        );

        db.prepare(
          `INSERT INTO stock_valuation_layers (
            id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
            unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'purchase', ?, ?, ?, ?, ?, ?)`
        ).run(
          genId('svl'),
          actor.businessId,
          prod.id,
          warehouse.id,
          id,
          unitCostRial,
          acceptedQty,
          acceptedQty,
          receivedDateIso,
          nowIso
        );
      }

      if (quarantinedQty > 0) {
        hasQuarantine = true;
        db.prepare(
          `INSERT INTO quality_inspections (
            id, business_id, source_type, source_id, product_id, product_name,
            warehouse_id, quarantined_qty, accepted_qty, damaged_qty, status,
            notes, created_at_iso, updated_at_iso
          ) VALUES (?, ?, 'grn', ?, ?, ?, ?, ?, 0, 0, 'pending', ?, ?, ?)`
        ).run(
          genId('qc'),
          actor.businessId,
          id,
          prod.id,
          prod.name,
          warehouse.id,
          quarantinedQty,
          `در انتظار کنترل کیفیت از رسید ${number}`,
          nowIso,
          nowIso
        );
      }
    }

    const grnStatus = hasQuarantine ? 'qc_pending' : 'posted';
    db.prepare(
      `INSERT INTO goods_receipt_notes (
        id, business_id, number, po_id, supplier_id, supplier_name, warehouse_id,
        received_date_iso, status, lines_json, total_received_value_rial, notes,
        received_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      purchaseOrder?.id ?? null,
      supplier.id,
      supplier.name,
      warehouse.id,
      receivedDateIso,
      grnStatus,
      JSON.stringify(resolvedLines),
      totalReceivedValueRial,
      String(params.notes ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso
    );

    if (purchaseOrder) {
      const allGrns = db
        .prepare('SELECT lines_json FROM goods_receipt_notes WHERE business_id = ? AND po_id = ?')
        .all(actor.businessId, purchaseOrder.id) as Array<{ lines_json: string }>;
      const receivedByProduct = new Map<string, number>();
      for (const grn of allGrns) {
        for (const grnLine of safeParse<GrnLineItem[]>(grn.lines_json, [])) {
          const physicalQty =
            Number(grnLine.acceptedQty ?? 0) +
            Number(grnLine.quarantinedQty ?? 0) +
            Number(grnLine.damagedQty ?? 0);
          if (Number.isSafeInteger(physicalQty) && physicalQty > 0) {
            receivedByProduct.set(
              grnLine.productId,
              (receivedByProduct.get(grnLine.productId) ?? 0) + physicalQty
            );
          }
        }
      }

      const fullyReceived = [...orderedByProduct.entries()].every(
        ([productId, orderedQty]) => (receivedByProduct.get(productId) ?? 0) >= orderedQty
      );
      db.prepare('UPDATE purchase_orders SET status = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?').run(
        fullyReceived ? 'received' : 'partially_received',
        nowIso,
        purchaseOrder.id,
        actor.businessId
      );
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت رسید کالا (GRN)',
      targetType: 'goods_receipt_note',
      targetId: id,
      summary: `رسید ${number} از «${supplier.name}» ثبت شد (${hasQuarantine ? 'بخشی در قرنطینه کنترل کیفیت' : 'موجود شد'})`,
    });

    return { id, number, status: grnStatus, totalReceivedValueRial, lines: resolvedLines };
  });
}

/**
 * Resolves a pending Quality Inspection item (releases quarantined qty to available stock or marks damaged).
 */
export function resolveQualityInspectionTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    inspectionId: string;
    acceptedQty: number;
    damagedQty: number;
    notes?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'warehouse' && roleId !== 'buyer') {
    throw new HttpServiceError(403, 'مجوز ثبت نتیجه کنترل کیفیت را ندارید.');
  }

  return runInTransaction(db, () => {
    const qc = db
      .prepare('SELECT * FROM quality_inspections WHERE id = ? AND business_id = ?')
      .get(params.inspectionId, actor.businessId) as
      | {
          id: string;
          product_id: string;
          product_name: string;
          warehouse_id: string;
          quarantined_qty: number;
          status: string;
          source_id: string;
        }
      | undefined;
    if (!qc) throw new HttpServiceError(404, 'رکورد کنترل کیفیت یافت نشد.');
    if (qc.status !== 'pending') {
      throw new HttpServiceError(400, 'این رکورد کنترل کیفیت قبلاً تعیین تکلیف شده است.');
    }

    const acceptedQty = Math.max(0, Math.trunc(Number(params.acceptedQty) || 0));
    const damagedQty = Math.max(0, Math.trunc(Number(params.damagedQty) || 0));
    if (acceptedQty + damagedQty !== qc.quarantined_qty) {
      throw new HttpServiceError(
        400,
        `مجموع تعداد تأییدشده و ضایعات باید دقیقاً برابر مقدار قرنطینه (${qc.quarantined_qty}) باشد.`
      );
    }

    const nowIso = new Date().toISOString();
    const nextStatus = damagedQty === 0 ? 'passed' : acceptedQty === 0 ? 'rejected' : 'partial';

    db.prepare(
      `UPDATE products
       SET quarantined_qty = MAX(0, COALESCE(quarantined_qty, 0) - ?),
           stock_qty = stock_qty + ?,
           damaged_qty = COALESCE(damaged_qty, 0) + ?
       WHERE id = ? AND business_id = ?`
    ).run(qc.quarantined_qty, acceptedQty, damagedQty, qc.product_id, actor.businessId);

    if (acceptedQty > 0) {
      const prod = db
        .prepare('SELECT cost_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(qc.product_id, actor.businessId) as { cost_price_rial: number };
      db.prepare(
        `INSERT INTO inventory_movements (
          id, business_id, product_id, warehouse_id, batch_id, movement_type,
          qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at
        ) VALUES (?, ?, ?, ?, NULL, 'qc_release', ?, ?, 'quality_inspection', ?, ?, ?, ?)`
      ).run(
        genId('mov'),
        actor.businessId,
        qc.product_id,
        qc.warehouse_id,
        acceptedQty,
        prod.cost_price_rial,
        qc.id,
        `آزادسازی از قرنطینه کنترل کیفیت`,
        actor.userId,
        nowIso
      );
    }

    db.prepare(
      `UPDATE quality_inspections
       SET accepted_qty = ?, damaged_qty = ?, status = ?, notes = ?,
           inspector_user_id = ?, inspected_at_iso = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      acceptedQty,
      damagedQty,
      nextStatus,
      String(params.notes ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso,
      qc.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت نتیجه کنترل کیفیت',
      targetType: 'quality_inspection',
      targetId: qc.id,
      summary: `کنترل کیفیت «${qc.product_name}»: ${acceptedQty} آزاد شد، ${damagedQty} ضایعات`,
    });

    return { ok: true, id: qc.id, status: nextStatus, acceptedQty, damagedQty };
  });
}

/**
 * Deterministic Three-Way Match (PO vs GRN vs Supplier Invoice).
 * Enforces UNIQUE(business_id, invoice_id) so an invoice can never be matched twice.
 */
export function runThreeWayMatchTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { poId: string; grnId: string; invoiceId: string; toleranceBps?: number }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant' && roleId !== 'buyer') {
    throw new HttpServiceError(403, 'مجوز اجرای کنترل سه‌طرفه (PO/GRN/فاکتور) ندارید.');
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM three_way_match_records WHERE business_id = ? AND invoice_id = ?')
      .get(actor.businessId, params.invoiceId);
    if (existing) {
      throw new HttpServiceError(409, 'برای این فاکتور تأمین‌کننده قبلاً کنترل سه‌طرفه ثبت شده است.');
    }

    const po = db
      .prepare('SELECT * FROM purchase_orders WHERE id = ? AND business_id = ?')
      .get(params.poId, actor.businessId) as
      | { id: string; number: string; lines_json: string; total_amount_rial: number }
      | undefined;
    if (!po) throw new HttpServiceError(404, 'سفارش خرید (PO) یافت نشد.');

    const grn = db
      .prepare('SELECT * FROM goods_receipt_notes WHERE id = ? AND business_id = ?')
      .get(params.grnId, actor.businessId) as
      | { id: string; number: string; po_id: string | null; lines_json: string; total_received_value_rial: number }
      | undefined;
    if (!grn) throw new HttpServiceError(404, 'رسید کالا (GRN) یافت نشد.');

    const inv = db
      .prepare('SELECT id, number, type, data_json FROM invoices WHERE id = ? AND business_id = ?')
      .get(params.invoiceId, actor.businessId) as
      | { id: string; number: string; type: string; data_json: string }
      | undefined;
    if (!inv || inv.type !== 'purchase') {
      throw new HttpServiceError(404, 'فاکتور خرید معتبر یافت نشد.');
    }

    const invData = safeParse<{
      lines?: Array<{ productId: string; qty: number; unitPriceRial: number; productName?: string }>;
      subtotalRial?: number;
      grandTotalRial?: number;
    }>(inv.data_json, {});

    const toleranceBps = Math.max(0, Math.min(2000, Math.trunc(Number(params.toleranceBps ?? 100))));
    const poLines = safeParse<ProcurementLineItem[]>(po.lines_json, []);
    const grnLines = safeParse<GrnLineItem[]>(grn.lines_json, []);
    const invLines = Array.isArray(invData.lines) ? invData.lines : [];

    const discrepancies: Array<{ productId: string; kind: string; detailFa: string; poVal: number; grnVal: number; invVal: number }> = [];

    for (const il of invLines) {
      const poLine = poLines.find((p) => p.productId === il.productId);
      const grnLine = grnLines.find((g) => g.productId === il.productId);
      const poQty = poLine?.qty ?? 0;
      const grnQty = (grnLine?.acceptedQty ?? 0);
      const invQty = Number(il.qty ?? 0);

      if (invQty !== grnQty) {
        discrepancies.push({
          productId: il.productId,
          kind: 'qty_mismatch',
          detailFa: `اختلاف تعداد برای «${il.productName ?? il.productId}»: سفارش ${poQty}، رسید سالم ${grnQty}، فاکتور ${invQty}`,
          poVal: poQty,
          grnVal: grnQty,
          invVal: invQty,
        });
      }

      const poPrice = poLine?.unitPriceRial ?? 0;
      const invPrice = Number(il.unitPriceRial ?? 0);
      if (poPrice > 0) {
        const diffBps = Math.round((Math.abs(invPrice - poPrice) / poPrice) * 10000);
        if (diffBps > toleranceBps) {
          discrepancies.push({
            productId: il.productId,
            kind: 'price_mismatch',
            detailFa: `اختلاف قیمت واحد برای «${il.productName ?? il.productId}»: سفارش ${formatToman(poPrice)}، فاکتور ${formatToman(invPrice)} (${(diffBps / 100).toFixed(1)}٪)`,
            poVal: poPrice,
            grnVal: grnLine?.unitCostRial ?? 0,
            invVal: invPrice,
          });
        }
      }
    }

    const status = discrepancies.length === 0 ? 'matched' : 'discrepancy';
    const id = genId('3wm');
    const nowIso = new Date().toISOString();
    const summary = {
      poNumber: po.number,
      grnNumber: grn.number,
      invoiceNumber: inv.number,
      poTotalRial: po.total_amount_rial,
      grnValueRial: grn.total_received_value_rial,
      invoiceSubtotalRial: Number(invData.subtotalRial ?? invData.grandTotalRial ?? 0),
      discrepancyCount: discrepancies.length,
    };

    db.prepare(
      `INSERT INTO three_way_match_records (
        id, business_id, po_id, grn_id, invoice_id, status, tolerance_bps,
        discrepancy_json, summary_json, matched_by_user_id, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      po.id,
      grn.id,
      inv.id,
      status,
      toleranceBps,
      JSON.stringify(discrepancies),
      JSON.stringify(summary),
      actor.userId,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'کنترل سه‌طرفه تدارکات (3-Way Match)',
      targetType: 'three_way_match',
      targetId: id,
      summary: `${po.number} / ${grn.number} / ${inv.number} -> ${status === 'matched' ? 'مطابق' : `${discrepancies.length} مغایرت`}`,
    });

    return { id, status, toleranceBps, discrepancies, summary };
  });
}
