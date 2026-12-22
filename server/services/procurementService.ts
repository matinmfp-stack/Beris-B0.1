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
          source_type: string;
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

    if (qc.source_type === 'grn') {
      const pendingInspections = db.prepare(
        "SELECT COUNT(*) AS count FROM quality_inspections WHERE business_id = ? AND source_type = 'grn' AND source_id = ? AND status = 'pending'"
      ).get(actor.businessId, qc.source_id) as { count: number };
      if (Number(pendingInspections.count) === 0) {
        db.prepare(
          "UPDATE goods_receipt_notes SET status = 'posted', updated_at_iso = ? WHERE id = ? AND business_id = ?"
        ).run(nowIso, qc.source_id, actor.businessId);
      }
    }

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

  if (!params.poId || !params.grnId || !params.invoiceId) {
    throw new HttpServiceError(400, 'سفارش خرید، رسید کالا و فاکتور تأمین‌کننده را انتخاب کنید.');
  }
  const rawTolerance = params.toleranceBps === undefined ? 100 : Number(params.toleranceBps);
  if (!Number.isSafeInteger(rawTolerance) || rawTolerance < 0 || rawTolerance > 2000) {
    throw new HttpServiceError(400, 'دامنه مجاز تلورانس قیمت از صفر تا ۲۰ درصد است.');
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT id, status FROM three_way_match_records WHERE business_id = ? AND invoice_id = ?')
      .get(actor.businessId, params.invoiceId) as { id: string; status: string } | undefined;

    const po = db
      .prepare('SELECT * FROM purchase_orders WHERE id = ? AND business_id = ?')
      .get(params.poId, actor.businessId) as
      | {
          id: string;
          number: string;
          supplier_id: string;
          warehouse_id: string;
          status: string;
          lines_json: string;
          total_amount_rial: number;
          updated_at_iso: string;
        }
      | undefined;
    if (!po) throw new HttpServiceError(404, 'سفارش خرید (PO) یافت نشد.');
    if (po.status === 'cancelled') throw new HttpServiceError(409, 'سفارش خرید لغوشده قابل تطبیق نیست.');

    const grn = db
      .prepare('SELECT * FROM goods_receipt_notes WHERE id = ? AND business_id = ?')
      .get(params.grnId, actor.businessId) as
      | {
          id: string;
          number: string;
          po_id: string | null;
          supplier_id: string;
          warehouse_id: string;
          status: string;
          lines_json: string;
          total_received_value_rial: number;
          updated_at_iso: string;
        }
      | undefined;
    if (!grn) throw new HttpServiceError(404, 'رسید کالا (GRN) یافت نشد.');
    if (grn.po_id !== po.id) {
      throw new HttpServiceError(400, 'این رسید کالا متعلق به سفارش خرید انتخاب‌شده نیست.');
    }
    if (grn.supplier_id !== po.supplier_id) {
      throw new HttpServiceError(400, 'تأمین‌کننده رسید با تأمین‌کننده سفارش خرید یکسان نیست.');
    }
    if (grn.warehouse_id !== po.warehouse_id) {
      throw new HttpServiceError(400, 'انبار رسید با انبار مقصد سفارش خرید یکسان نیست.');
    }

    const pendingQc = db.prepare(
      "SELECT COUNT(*) AS count FROM quality_inspections WHERE business_id = ? AND source_type = 'grn' AND source_id = ? AND status = 'pending'"
    ).get(actor.businessId, grn.id) as { count: number };
    if (Number(pendingQc.count) > 0 || grn.status === 'qc_pending') {
      throw new HttpServiceError(409, 'تا تعیین تکلیف تمام اقلام قرنطینه، تطبیق سه‌طرفه ممکن نیست.');
    }

    const inv = db
      .prepare('SELECT id, number, type, status, party_id, data_json FROM invoices WHERE id = ? AND business_id = ?')
      .get(params.invoiceId, actor.businessId) as
      | { id: string; number: string; type: string; status: string; party_id: string; data_json: string }
      | undefined;
    if (!inv || inv.type !== 'purchase') {
      throw new HttpServiceError(404, 'فاکتور خرید معتبر یافت نشد.');
    }
    if (inv.status === 'reversed') {
      throw new HttpServiceError(409, 'فاکتور برگردان‌شده قابل تطبیق نیست.');
    }
    if (inv.party_id !== po.supplier_id) {
      throw new HttpServiceError(400, 'تأمین‌کننده فاکتور با تأمین‌کننده سفارش خرید یکسان نیست.');
    }

    const invData = safeParse<{
      lines?: Array<{ productId?: string; qty: number; unitPriceRial: number; description?: string; productName?: string }>;
      subtotalRial?: number;
      grandTotalRial?: number;
    }>(inv.data_json, {});
    const poLines = safeParse<ProcurementLineItem[]>(po.lines_json, []);
    const grnLines = safeParse<GrnLineItem[]>(grn.lines_json, []);
    const invLines = Array.isArray(invData.lines) ? invData.lines : [];
    if (poLines.length === 0 || grnLines.length === 0 || invLines.length === 0) {
      throw new HttpServiceError(409, 'برای تطبیق، هر سه سند باید حداقل یک ردیف معتبر داشته باشند.');
    }

    const assertQty = (value: unknown, label: string): number => {
      const n = Number(value);
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new HttpServiceError(409, `مقدار تعداد در ${label} معتبر نیست.`);
      }
      return n;
    };
    const assertMoney = (value: unknown, label: string): number => {
      const n = Number(value);
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new HttpServiceError(409, `مبلغ واحد در ${label} معتبر نیست.`);
      }
      return n;
    };

    const poByProduct = new Map<string, { qty: number; value: number; name: string }>();
    const grnByProduct = new Map<string, { physicalQty: number; acceptedQty: number; quarantinedQty: number; damagedQty: number; value: number; name: string }>();
    const invoiceByProduct = new Map<string, { qty: number; value: number; name: string }>();

    for (const line of poLines) {
      if (!line.productId) throw new HttpServiceError(409, 'سفارش خرید دارای شناسه کالای نامعتبر است.');
      const qty = assertQty(line.qty, 'سفارش خرید');
      const price = assertMoney(line.unitPriceRial, 'سفارش خرید');
      if (qty <= 0) throw new HttpServiceError(409, 'تعداد سفارش باید مثبت باشد.');
      const current = poByProduct.get(line.productId) ?? { qty: 0, value: 0, name: line.productName || line.productId };
      current.qty += qty;
      current.value += qty * price;
      if (!Number.isSafeInteger(current.qty) || !Number.isSafeInteger(current.value)) {
        throw new HttpServiceError(409, 'مقادیر سفارش از محدوده مجاز بیشتر است.');
      }
      poByProduct.set(line.productId, current);
    }

    for (const line of grnLines) {
      if (!line.productId) throw new HttpServiceError(409, 'رسید کالا دارای شناسه کالای نامعتبر است.');
      const acceptedQty = assertQty(line.acceptedQty, 'رسید کالا');
      const quarantinedQty = assertQty(line.quarantinedQty, 'رسید کالا');
      const damagedQty = assertQty(line.damagedQty, 'رسید کالا');
      const unitCostRial = assertMoney(line.unitCostRial, 'رسید کالا');
      const physicalQty = acceptedQty + quarantinedQty + damagedQty;
      if (!Number.isSafeInteger(physicalQty)) throw new HttpServiceError(409, 'تعداد دریافتی از محدوده مجاز بیشتر است.');
      const current = grnByProduct.get(line.productId) ?? {
        physicalQty: 0, acceptedQty: 0, quarantinedQty: 0, damagedQty: 0, value: 0,
        name: line.productName || line.productId,
      };
      current.physicalQty += physicalQty;
      current.acceptedQty += acceptedQty;
      current.quarantinedQty += quarantinedQty;
      current.damagedQty += damagedQty;
      current.value += physicalQty * unitCostRial;
      if (![current.physicalQty, current.acceptedQty, current.quarantinedQty, current.damagedQty, current.value].every(Number.isSafeInteger)) {
        throw new HttpServiceError(409, 'مقادیر رسید از محدوده مجاز بیشتر است.');
      }
      grnByProduct.set(line.productId, current);
    }

    for (const line of invLines) {
      const productId = String(line.productId ?? '').trim();
      if (!productId) throw new HttpServiceError(409, 'هر ردیف فاکتور خرید باید به کالای کاتالوگ متصل باشد.');
      const qty = assertQty(line.qty, 'فاکتور تأمین‌کننده');
      const unitPriceRial = assertMoney(line.unitPriceRial, 'فاکتور تأمین‌کننده');
      if (qty <= 0) throw new HttpServiceError(409, 'تعداد ردیف فاکتور باید مثبت باشد.');
      const current = invoiceByProduct.get(productId) ?? { qty: 0, value: 0, name: line.productName || line.description || productId };
      current.qty += qty;
      current.value += qty * unitPriceRial;
      if (!Number.isSafeInteger(current.qty) || !Number.isSafeInteger(current.value)) {
        throw new HttpServiceError(409, 'مقادیر فاکتور از محدوده مجاز بیشتر است.');
      }
      invoiceByProduct.set(productId, current);
    }

    const discrepancies: Array<{
      productId: string;
      kind: string;
      detailFa: string;
      poVal: number;
      grnVal: number;
      invVal: number;
    }> = [];
    const productIds = new Set([
      ...poByProduct.keys(),
      ...grnByProduct.keys(),
      ...invoiceByProduct.keys(),
    ]);

    const addDiscrepancy = (
      productId: string,
      kind: string,
      detailFa: string,
      poVal: number,
      grnVal: number,
      invVal: number
    ) => discrepancies.push({ productId, kind, detailFa, poVal, grnVal, invVal });

    for (const productId of productIds) {
      const poLine = poByProduct.get(productId);
      const grnLine = grnByProduct.get(productId);
      const invoiceLine = invoiceByProduct.get(productId);
      const poQty = poLine?.qty ?? 0;
      const grnQty = grnLine?.physicalQty ?? 0;
      const invoiceQty = invoiceLine?.qty ?? 0;
      const productName = invoiceLine?.name ?? grnLine?.name ?? poLine?.name ?? productId;

      if (!poLine && (grnLine || invoiceLine)) {
        addDiscrepancy(
          productId,
          'item_not_ordered',
          `کالای «${productName}» در سفارش خرید ${po.number} وجود ندارد.`,
          0,
          grnQty,
          invoiceQty
        );
      }
      if (grnQty > poQty) {
        addDiscrepancy(
          productId,
          'receipt_over_order',
          `مقدار فیزیکی دریافتی «${productName}» از مقدار سفارش بیشتر است: سفارش ${poQty}، رسید ${grnQty}.`,
          poQty,
          grnQty,
          invoiceQty
        );
      }
      if (invoiceQty !== grnQty) {
        addDiscrepancy(
          productId,
          'qty_mismatch',
          `اختلاف تعداد برای «${productName}»: سفارش ${poQty}، دریافت فیزیکی ${grnQty}، فاکتور ${invoiceQty}.`,
          poQty,
          grnQty,
          invoiceQty
        );
      }

      if (poLine && invoiceLine && poQty > 0 && invoiceQty > 0) {
        const poPrice = Math.round(poLine.value / poQty);
        const invoicePrice = Math.round(invoiceLine.value / invoiceQty);
        const diffBps = Math.round((Math.abs(invoicePrice - poPrice) / poPrice) * 10000);
        if (diffBps > rawTolerance) {
          addDiscrepancy(
            productId,
            'price_mismatch',
            `اختلاف قیمت واحد «${productName}»: سفارش ${formatToman(poPrice)}، فاکتور ${formatToman(invoicePrice)}؛ اختلاف ${(diffBps / 100).toFixed(1)}٪.`,
            poPrice,
            grnLine ? Math.round(grnLine.value / Math.max(1, grnQty)) : 0,
            invoicePrice
          );
        }
      }

      if (grnLine && invoiceLine && grnQty > 0 && invoiceQty > 0) {
        const grnUnitCost = Math.round(grnLine.value / grnQty);
        const invoicePrice = Math.round(invoiceLine.value / invoiceQty);
        const poUnitCost = poLine && poQty > 0 ? Math.round(poLine.value / poQty) : 0;
        const diffBps = grnUnitCost > 0
          ? Math.round((Math.abs(invoicePrice - grnUnitCost) / grnUnitCost) * 10000)
          : invoicePrice === 0 ? 0 : 20001;
        const sameVarianceAlreadyReportedAgainstPo =
          poUnitCost > 0 &&
          grnUnitCost === poUnitCost &&
          Math.round((Math.abs(invoicePrice - poUnitCost) / poUnitCost) * 10000) > rawTolerance;
        if (diffBps > rawTolerance && !sameVarianceAlreadyReportedAgainstPo) {
          addDiscrepancy(
            productId,
            'receipt_invoice_price_mismatch',
            `بهای ثبت‌شده در رسید و فاکتور برای «${productName}» اختلاف دارد: رسید ${formatToman(grnUnitCost)}، فاکتور ${formatToman(invoicePrice)}.`,
            poUnitCost,
            grnUnitCost,
            invoicePrice
          );
        }
      }
    }

    const status = discrepancies.length === 0 ? 'matched' : 'discrepancy';
    const id = existing?.id ?? genId('3wm');
    const nowIso = new Date().toISOString();
    const summary = {
      poNumber: po.number,
      grnNumber: grn.number,
      invoiceNumber: inv.number,
      poTotalRial: po.total_amount_rial,
      grnValueRial: grn.total_received_value_rial,
      invoiceSubtotalRial: Number(invData.subtotalRial ?? invData.grandTotalRial ?? 0),
      discrepancyCount: discrepancies.length,
      invoiceFingerprint: JSON.stringify(
        [...invoiceByProduct.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([productId, line]) => [productId, line.qty, line.value])
      ),
      invoicePartyId: inv.party_id,
      poUpdatedAtIso: po.updated_at_iso,
      grnUpdatedAtIso: grn.updated_at_iso,
      orderRemainingQty: [...poByProduct.entries()].reduce(
        (sum, [productId, line]) => sum + Math.max(0, line.qty - (grnByProduct.get(productId)?.physicalQty ?? 0)),
        0
      ),
    };

    if (existing) {
      db.prepare(
        `UPDATE three_way_match_records
         SET po_id = ?, grn_id = ?, status = ?, tolerance_bps = ?,
             discrepancy_json = ?, summary_json = ?, matched_by_user_id = ?, created_at_iso = ?
         WHERE id = ? AND business_id = ? AND invoice_id = ?`
      ).run(
        po.id,
        grn.id,
        status,
        rawTolerance,
        JSON.stringify(discrepancies),
        JSON.stringify(summary),
        actor.userId,
        nowIso,
        existing.id,
        actor.businessId,
        inv.id
      );
    } else {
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
        rawTolerance,
        JSON.stringify(discrepancies),
        JSON.stringify(summary),
        actor.userId,
        nowIso
      );
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: existing ? 'بازبینی مجدد کنترل سه‌طرفه تدارکات' : 'کنترل سه‌طرفه تدارکات (3-Way Match)',
      targetType: 'three_way_match',
      targetId: id,
      summary: `${po.number} / ${grn.number} / ${inv.number} -> ${status === 'matched' ? 'مطابق' : `${discrepancies.length} مغایرت`}`,
    });

    return { id, status, toleranceBps: rawTolerance, discrepancies, summary };
  });
}
