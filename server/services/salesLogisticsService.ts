import type { DatabaseSync } from 'node:sqlite';
import { isWarehouseAllowedFailClosed } from '../../src/engine/authorization.ts';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

export interface SalesOrderLine {
  productId: string;
  productName: string;
  qty: number;
  unitPriceRial: number;
  lineTotalRial: number;
  deliveredQty?: number;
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

function nextDocNumber(db: DatabaseSync, table: string, prefix: string, businessId: string): string {
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE business_id = ?`)
    .get(businessId) as { c: number };
  return `${prefix}-${1001 + Number(row.c ?? 0)}`;
}

export function getSalesLogisticsOverview(db: DatabaseSync, actor: LifecycleActor) {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (roleId === 'hr' || roleId === 'restricted') {
    throw new HttpServiceError(403, 'مجوز دسترسی به فروش و ارسال را ندارید.');
  }

  const isPrivileged = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant';
  const assignedPartyIds =
    !isPrivileged && (roleId === 'sales' || roleId === 'medical_plugin')
      ? new Set(
          (
            db
              .prepare('SELECT id FROM parties WHERE business_id = ? AND assigned_salesperson_id = ?')
              .all(actor.businessId, actor.userId) as Array<{ id: string }>
          ).map((p) => p.id)
        )
      : null;

  const allowWarehouse = (warehouseId: string) => {
    if (isPrivileged || assignedPartyIds !== null) return true;
    return isWarehouseAllowedFailClosed('explicit_only', policy?.allowedWarehouseIds ?? [], warehouseId);
  };

  const visibleOrderRows = (
    db
      .prepare('SELECT * FROM sales_orders WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).filter((r) => {
    const pid = String(r.party_id);
    const wid = String(r.warehouse_id);
    if (assignedPartyIds !== null && !assignedPartyIds.has(pid)) return false;
    return allowWarehouse(wid);
  });
  const visibleOrderIds = new Set(visibleOrderRows.map((row) => String(row.id)));
  const orders = visibleOrderRows.map((r) => ({
      id: String(r.id),
      number: String(r.number),
      partyId: String(r.party_id),
      partyName: String(r.party_name),
      warehouseId: String(r.warehouse_id),
      status: String(r.status),
      lines: safeParse<SalesOrderLine[]>(r.lines_json as string, []),
      totalAmountRial: Number(r.total_amount_rial ?? 0),
      expectedDeliveryIso: r.expected_delivery_iso ? String(r.expected_delivery_iso) : null,
      notes: String(r.notes ?? ''),
      createdAtIso: String(r.created_at_iso),
    }));

  const reservations = (
    db
      .prepare('SELECT * FROM inventory_reservations WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).filter((r) =>
    assignedPartyIds !== null
      ? visibleOrderIds.has(String(r.sales_order_id))
      : allowWarehouse(String(r.warehouse_id))
  ).map((r) => ({
    id: String(r.id),
    salesOrderId: String(r.sales_order_id),
    productId: String(r.product_id),
    warehouseId: String(r.warehouse_id),
    reservedQty: Number(r.reserved_qty ?? 0),
    releasedQty: Number(r.released_qty ?? 0),
    status: String(r.status),
  }));

  const deliveries = (
    db
      .prepare('SELECT * FROM delivery_orders WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).filter((r) => {
    if (assignedPartyIds !== null) {
      return assignedPartyIds.has(String(r.party_id)) &&
        (!r.sales_order_id || visibleOrderIds.has(String(r.sales_order_id)));
    }
    return allowWarehouse(String(r.warehouse_id));
  }).map((r) => ({
    id: String(r.id),
    number: String(r.number),
    salesOrderId: r.sales_order_id ? String(r.sales_order_id) : null,
    partyId: String(r.party_id),
    partyName: String(r.party_name),
    warehouseId: String(r.warehouse_id),
    driverName: String(r.driver_name ?? ''),
    vehicleInfo: String(r.vehicle_info ?? ''),
    routeLabel: String(r.route_label ?? ''),
    status: String(r.status),
    lines: safeParse<Array<{ productId: string; productName: string; qty: number }>>(r.lines_json as string, []),
    transportCostRial: Number(r.transport_cost_rial ?? 0),
    dispatchedAtIso: r.dispatched_at_iso ? String(r.dispatched_at_iso) : null,
    deliveredAtIso: r.delivered_at_iso ? String(r.delivered_at_iso) : null,
    proofOfDeliveryNote: String(r.proof_of_delivery_note ?? ''),
    failureReason: String(r.failure_reason ?? ''),
    createdAtIso: String(r.created_at_iso),
  }));

  return {
    orders,
    reservations,
    deliveries,
    permissions: {
      canCreateOrder: actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant' || roleId === 'sales',
      canDispatch: actor.role === 'owner' || roleId === 'admin' || roleId === 'warehouse' || roleId === 'sales',
    },
  };
}

/**
 * Creates a Sales Order (draft/confirmed).
 * Draft orders NEVER reserve or deduct inventory (A5).
 */
export function createSalesOrderTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    partyId: string;
    warehouseId: string;
    expectedDeliveryIso?: string;
    lines: Array<{ productId: string; qty: number; unitPriceRial?: number }>;
    notes?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ثبت سفارش فروش را ندارید.');
  }
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک قلم کالا برای سفارش فروش الزامی است.');
  }

  return runInTransaction(db, () => {
    const party = db
      .prepare('SELECT id, name, assigned_salesperson_id FROM parties WHERE id = ? AND business_id = ?')
      .get(String(params.partyId), actor.businessId) as
      | { id: string; name: string; assigned_salesperson_id: string | null }
      | undefined;
    if (!party) throw new HttpServiceError(404, 'مشتری یافت نشد.');

    if (
      actor.role !== 'owner' &&
      roleId !== 'admin' &&
      roleId !== 'accountant' &&
      party.assigned_salesperson_id !== actor.userId
    ) {
      throw new HttpServiceError(403, 'این مشتری به شما تخصیص داده نشده است و مجاز به ثبت سفارش برای آن نیستید.');
    }

    const wh = db
      .prepare('SELECT id FROM warehouses WHERE id = ? AND business_id = ?')
      .get(String(params.warehouseId), actor.businessId) as { id: string } | undefined;
    if (!wh) throw new HttpServiceError(404, 'انبار یافت نشد.');

    const resolvedLines: SalesOrderLine[] = params.lines.map((l) => {
      const prod = db
        .prepare('SELECT id, name, unit_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(String(l.productId), actor.businessId) as
        | { id: string; name: string; unit_price_rial: number }
        | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالا یافت نشد.');
      const qty = Math.trunc(Number(l.qty));
      const unitPriceRial =
        Number.isSafeInteger(Number(l.unitPriceRial)) && Number(l.unitPriceRial) >= 0
          ? Math.trunc(Number(l.unitPriceRial))
          : prod.unit_price_rial;
      if (qty <= 0) throw new HttpServiceError(400, `تعداد کالا برای «${prod.name}» باید مثبت باشد.`);
      return {
        productId: prod.id,
        productName: prod.name,
        qty,
        unitPriceRial,
        lineTotalRial: qty * unitPriceRial,
        deliveredQty: 0,
      };
    });

    const totalAmountRial = resolvedLines.reduce((s, l) => s + l.lineTotalRial, 0);
    const id = genId('so');
    const number = nextDocNumber(db, 'sales_orders', 'SO', actor.businessId);
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO sales_orders (
        id, business_id, number, party_id, party_name, warehouse_id, status,
        lines_json, total_amount_rial, expected_delivery_iso, notes,
        created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.businessId,
      number,
      party.id,
      party.name,
      wh.id,
      JSON.stringify(resolvedLines),
      totalAmountRial,
      params.expectedDeliveryIso ?? null,
      String(params.notes ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت سفارش فروش (SO)',
      targetType: 'sales_order',
      targetId: id,
      summary: `سفارش فروش ${number} برای «${party.name}» به مبلغ ${formatToman(totalAmountRial)} (پیش‌نویس بدون رزرو موجودی)`,
    });

    return { id, number, status: 'draft', totalAmountRial, lines: resolvedLines };
  });
}

/**
 * Explicitly reserves available inventory (stock_qty - reserved_qty) for a Sales Order.
 * Does NOT deduct physical stock_qty until actual delivery dispatch!
 */
export function reserveSalesOrderInventoryTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  salesOrderId: string
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'sales' && roleId !== 'warehouse') {
    throw new HttpServiceError(403, 'مجوز رزرو موجودی سفارش فروش را ندارید.');
  }

  return runInTransaction(db, () => {
    const so = db
      .prepare('SELECT * FROM sales_orders WHERE id = ? AND business_id = ?')
      .get(salesOrderId, actor.businessId) as
      | { id: string; number: string; status: string; warehouse_id: string; lines_json: string }
      | undefined;
    if (!so) throw new HttpServiceError(404, 'سفارش فروش یافت نشد.');
    if (so.status !== 'draft') {
      throw new HttpServiceError(400, 'رزرو فقط برای سفارش فروش در وضعیت پیش‌نویس مجاز است.');
    }

    const lines = safeParse<SalesOrderLine[]>(so.lines_json, []);
    const nowIso = new Date().toISOString();

    for (const l of lines) {
      const prod = db
        .prepare('SELECT id, name, stock_qty, reserved_qty FROM products WHERE id = ? AND business_id = ?')
        .get(l.productId, actor.businessId) as
        | { id: string; name: string; stock_qty: number; reserved_qty: number }
        | undefined;
      if (!prod) throw new HttpServiceError(404, 'کالا یافت نشد.');
      const available = Number(prod.stock_qty) - Number(prod.reserved_qty ?? 0);
      if (l.qty > available) {
        throw new HttpServiceError(
          400,
          `موجودی آزاد «${prod.name}» (${available}) برای رزرو ${l.qty} عدد کافی نیست.`
        );
      }

      db.prepare(
        `UPDATE products SET reserved_qty = COALESCE(reserved_qty, 0) + ? WHERE id = ? AND business_id = ?`
      ).run(l.qty, prod.id, actor.businessId);

      db.prepare(
        `INSERT INTO inventory_reservations (
          id, business_id, sales_order_id, product_id, warehouse_id,
          reserved_qty, released_qty, status, created_at_iso, updated_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, ?)`
      ).run(genId('res'), actor.businessId, so.id, prod.id, so.warehouse_id, l.qty, nowIso, nowIso);
    }

    db.prepare(`UPDATE sales_orders SET status = 'reserved', updated_at_iso = ? WHERE id = ? AND business_id = ?`).run(
      nowIso,
      so.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'رزرو موجودی سفارش فروش',
      targetType: 'sales_order',
      targetId: so.id,
      summary: `رزرو موجودی برای سفارش ${so.number} انجام شد (موجودی فیزیکی بدون تغییر)`,
    });

    return { ok: true, id: so.id, status: 'reserved' };
  });
}

/**
 * Dispatches a Delivery Order (supports partial fulfillment).
 * Authoritatively releases reservation (if active) and deducts physical stock_qty + logs inventory_movements.
 */
export function dispatchDeliveryOrderTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    salesOrderId: string;
    driverName?: string;
    vehicleInfo?: string;
    routeLabel?: string;
    transportCostRial?: number;
    lines: Array<{ productId: string; qty: number }>;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'warehouse' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ارسال حواله و تحویل کالا را ندارید.');
  }
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک قلم کالا برای ارسال الزامی است.');
  }

  return runInTransaction(db, () => {
    const so = db
      .prepare('SELECT * FROM sales_orders WHERE id = ? AND business_id = ?')
      .get(params.salesOrderId, actor.businessId) as
      | {
          id: string;
          number: string;
          status: string;
          party_id: string;
          party_name: string;
          warehouse_id: string;
          lines_json: string;
        }
      | undefined;
    if (!so) throw new HttpServiceError(404, 'سفارش فروش یافت نشد.');
    if (so.status === 'cancelled' || so.status === 'delivered') {
      throw new HttpServiceError(400, `سفارش فروش در وضعیت «${so.status}» قابل ارسال نیست.`);
    }

    const soLines = safeParse<SalesOrderLine[]>(so.lines_json, []);
    const nowIso = new Date().toISOString();
    const deliveryId = genId('dlv');
    const number = nextDocNumber(db, 'delivery_orders', 'DLV', actor.businessId);
    const dispatchedLines: Array<{ productId: string; productName: string; qty: number }> = [];

    for (const l of params.lines) {
      const qty = Math.trunc(Number(l.qty));
      if (qty <= 0) continue;
      const soLine = soLines.find((sl) => sl.productId === l.productId);
      if (!soLine) throw new HttpServiceError(400, 'کالای ارسالی در سفارش فروش وجود ندارد.');
      const remaining = soLine.qty - (soLine.deliveredQty ?? 0);
      if (qty > remaining) {
        throw new HttpServiceError(400, `مقدار ارسالی برای «${soLine.productName}» از مانده سفارش (${remaining}) بیشتر است.`);
      }

      const prod = db
        .prepare('SELECT stock_qty, reserved_qty, cost_price_rial FROM products WHERE id = ? AND business_id = ?')
        .get(l.productId, actor.businessId) as { stock_qty: number; reserved_qty: number; cost_price_rial: number };
      if (qty > prod.stock_qty) {
        throw new HttpServiceError(400, `موجودی فیزیکی «${soLine.productName}» کافی نیست.`);
      }

      // Release matching active reservation if present
      const resRow = db
        .prepare(
          `SELECT id, reserved_qty, released_qty FROM inventory_reservations
           WHERE business_id = ? AND sales_order_id = ? AND product_id = ? AND status = 'active' LIMIT 1`
        )
        .get(actor.businessId, so.id, l.productId) as
        | { id: string; reserved_qty: number; released_qty: number }
        | undefined;
      let releaseAmt = 0;
      if (resRow) {
        const openRes = resRow.reserved_qty - resRow.released_qty;
        releaseAmt = Math.min(openRes, qty);
        const nextReleased = resRow.released_qty + releaseAmt;
        const nextResStatus = nextReleased >= resRow.reserved_qty ? 'released' : 'active';
        db.prepare(
          `UPDATE inventory_reservations SET released_qty = ?, status = ?, updated_at_iso = ? WHERE id = ?`
        ).run(nextReleased, nextResStatus, nowIso, resRow.id);
      }

      db.prepare(
        `UPDATE products
         SET stock_qty = stock_qty - ?,
             reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?)
         WHERE id = ? AND business_id = ?`
      ).run(qty, releaseAmt, l.productId, actor.businessId);

      db.prepare(
        `INSERT INTO inventory_movements (
          id, business_id, product_id, warehouse_id, batch_id, movement_type,
          qty_delta, unit_cost_rial, reference_type, reference_id, notes, created_by, created_at
        ) VALUES (?, ?, ?, ?, NULL, 'delivery_dispatch', ?, ?, 'delivery_order', ?, ?, ?, ?)`
      ).run(
        genId('mov'),
        actor.businessId,
        l.productId,
        so.warehouse_id,
        -qty,
        prod.cost_price_rial,
        deliveryId,
        `ارسال حواله ${number} برای ${so.number}`,
        actor.userId,
        nowIso
      );

      soLine.deliveredQty = (soLine.deliveredQty ?? 0) + qty;
      dispatchedLines.push({ productId: l.productId, productName: soLine.productName, qty });
    }

    if (dispatchedLines.length === 0) {
      throw new HttpServiceError(400, 'هیچ قلمی برای ارسال مشخص نشده است.');
    }

    const allDelivered = soLines.every((sl) => (sl.deliveredQty ?? 0) >= sl.qty);
    const nextSoStatus = allDelivered ? 'delivered' : 'partially_delivered';

    db.prepare(
      `UPDATE sales_orders SET status = ?, lines_json = ?, updated_at_iso = ? WHERE id = ? AND business_id = ?`
    ).run(nextSoStatus, JSON.stringify(soLines), nowIso, so.id, actor.businessId);

    db.prepare(
      `INSERT INTO delivery_orders (
        id, business_id, number, sales_order_id, party_id, party_name, warehouse_id,
        driver_name, vehicle_info, route_label, status, lines_json, transport_cost_rial,
        dispatched_at_iso, created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_transit', ?, ?, ?, ?, ?, ?)`
    ).run(
      deliveryId,
      actor.businessId,
      number,
      so.id,
      so.party_id,
      so.party_name,
      so.warehouse_id,
      String(params.driverName ?? '').trim(),
      String(params.vehicleInfo ?? '').trim(),
      String(params.routeLabel ?? '').trim(),
      JSON.stringify(dispatchedLines),
      Math.max(0, Math.trunc(Number(params.transportCostRial) || 0)),
      nowIso,
      actor.userId,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ارسال حواله تحویل (Dispatch)',
      targetType: 'delivery_order',
      targetId: deliveryId,
      summary: `حواله ${number} برای سفارش ${so.number} ارسال شد (${allDelivered ? 'تحویل کامل' : 'تحویل جزئی'})`,
    });

    return { id: deliveryId, number, status: 'in_transit', salesOrderStatus: nextSoStatus, lines: dispatchedLines };
  });
}

export function updateDeliveryStatusTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    deliveryId: string;
    status: 'delivered' | 'failed' | 'returned';
    proofOfDeliveryNote?: string;
    failureReason?: string;
  }
) {
  const roleId = getEffectiveRole(db, actor);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'warehouse' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ثبت نتیجه تحویل ندارید.');
  }

  return runInTransaction(db, () => {
    const dlv = db
      .prepare('SELECT id, number, status FROM delivery_orders WHERE id = ? AND business_id = ?')
      .get(params.deliveryId, actor.businessId) as { id: string; number: string; status: string } | undefined;
    if (!dlv) throw new HttpServiceError(404, 'حواله تحویل یافت نشد.');

    const nowIso = new Date().toISOString();
    const podNote = String(params.proofOfDeliveryNote ?? '').trim();
    const failureReason = String(params.failureReason ?? '').trim();
    if (params.status === 'failed' && failureReason.length < 2) {
      throw new HttpServiceError(400, 'برای ثبت عدم تحویل، ذکر دلیل الزامی است.');
    }

    db.prepare(
      `UPDATE delivery_orders
       SET status = ?, delivered_at_iso = ?, proof_of_delivery_note = ?, failure_reason = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    ).run(
      params.status,
      params.status === 'delivered' ? nowIso : null,
      podNote,
      failureReason,
      nowIso,
      dlv.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'به‌روزرسانی وضعیت تحویل',
      targetType: 'delivery_order',
      targetId: dlv.id,
      summary: `حواله ${dlv.number} -> ${params.status} (${todayIsoDate()})`,
    });

    return { ok: true, id: dlv.id, status: params.status };
  });
}
