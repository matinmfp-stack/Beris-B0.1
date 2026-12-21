import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildEffectivePermissionContext, evaluateGranularPermission } from '../../engine/authorization.ts';
import { evaluateSegregationOfDuties } from '../../engine/segregationOfDuties.ts';
import {
  WORKSPACE_REGISTRY,
  resolveAuthorizedWorkspaces,
} from '../../engine/workspaces.ts';
import {
  createPersistedSessionToken,
  revokeSessionByJti,
  setSessionDatabase,
} from '../../../server/auth.ts';
import { db as appDb, initDatabase } from '../../../server/db.ts';
import { runMigrations } from '../../../server/migrations.ts';
import { registerEnterpriseOpsRoutes } from '../../../server/routes/enterpriseOps.ts';
import {
  createPermissionDelegationTx,
  resolveEffectiveUserAuthorities,
  revokePermissionDelegationTx,
} from '../../../server/services/organizationService.ts';
import { filterWorkPodsForActor } from '../../../server/services/workspaceScopeService.ts';
import {
  canViewAiMission,
  canViewTask,
  listEnhancedHandoffs,
} from '../../../server/services/workCenterService.ts';
import {
  createSalesOrderTx,
  getSalesLogisticsOverview,
} from '../../../server/services/salesLogisticsService.ts';
import { resolveBusinessContext } from '../../../server/ai/commandCenter/contextResolver.ts';
import type { AiMission, WorkTask } from '../../types/workCenter.ts';

function makeTestDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return db;
}

function futureDateIso(days = 7): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

describe('BERIS 3.0 — Workstream A: Delegation Hardening & SoD', () => {
  it('blocks privilege escalation, amount escalation, inactive targets, and honors revocation/deactivation', () => {
    const db = makeTestDb();
    const now = new Date().toISOString();
    const biz = 'biz_b3_org';

    db.prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES (?, 'سازمان بریس ۳', 'general', 'مالک', '{}', 0, ?)`
    ).run(biz, now);

    const insUser = db.prepare(
      `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, 'h', ?, ?)`
    );
    insUser.run('u_own', biz, 'مالک', 'o@b3.local', 'owner', now);
    insUser.run('u_acc', biz, 'حسابدار', 'a@b3.local', 'accountant', now);
    insUser.run('u_admin', biz, 'مدیر سیستم', 'admin@b3.local', 'accountant', now);
    insUser.run('u_wh', biz, 'انباردار', 'w@b3.local', 'warehouse', now);
    insUser.run('u_sales', biz, 'فروشنده', 's@b3.local', 'salesperson', now);
    insUser.run('u_inact', biz, 'غیرفعال', 'i@b3.local', 'salesperson', now);

    const shift = JSON.stringify({ daysOfWeek: [0, 1, 2, 3, 4, 5], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' });
    const insPol = db.prepare(
      `INSERT INTO user_policies (
        user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
        allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
        requires_second_approver_above_rial, can_access_payroll, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, NULL, 0, ?)`
    );
    insPol.run('u_acc', biz, 'حسابدار', 'accountant', 1, shift, 10_000_000, '[]', now);
    insPol.run('u_admin', biz, 'مدیر سیستم', 'admin', 1, shift, 10_000_000, '[]', now);
    insPol.run('u_wh', biz, 'انباردار', 'warehouse', 1, shift, 1_000_000, '["wh_1"]', now);
    insPol.run('u_inact', biz, 'غیرفعال', 'sales', 0, shift, 0, '[]', now);

    const whActor = { userId: 'u_wh', businessId: biz, name: 'انباردار', role: 'warehouse' as const };
    const accActor = { userId: 'u_acc', businessId: biz, name: 'حسابدار', role: 'accountant' as const };
    // Admin is an effective policy role, not a UserRole literal.
    const adminActor = { userId: 'u_admin', businessId: biz, name: 'مدیر سیستم', role: 'accountant' as const };
    const ownerActor = { userId: 'u_own', businessId: biz, name: 'مالک', role: 'owner' as const };

    // 1. Warehouse user CANNOT delegate 'accountant' role they don't hold
    expect(() =>
      createPermissionDelegationTx(db, whActor, {
        toUserId: 'u_sales',
        scopeRole: 'accountant',
        maxAmountRial: 500_000,
        reason: 'تلاش برای ارتقای سطح دسترسی',
        endsAtIso: futureDateIso(5),
      })
    ).toThrow(/فقط مالک یا مدیر سیستم/);

    // 2. A specialist cannot create delegations, even when the requested role is their own.
    expect(() =>
      createPermissionDelegationTx(db, accActor, {
        toUserId: 'u_sales',
        scopeRole: 'accountant',
        maxAmountRial: 5_000_000,
        reason: 'تفویض توسط حسابدار',
        endsAtIso: futureDateIso(5),
      })
    ).toThrow(/فقط مالک یا مدیر سیستم/);

    // 3. An administrator cannot exceed their own approval ceiling.
    expect(() =>
      createPermissionDelegationTx(db, adminActor, {
        toUserId: 'u_sales',
        scopeRole: 'accountant',
        maxAmountRial: 50_000_000,
        reason: 'سقف غیرمجاز',
        endsAtIso: futureDateIso(5),
      })
    ).toThrow(/سقف تأیید مجاز/);

    // 4. Cannot delegate to inactive user
    expect(() =>
      createPermissionDelegationTx(db, ownerActor, {
        toUserId: 'u_inact',
        scopeRole: 'sales',
        maxAmountRial: 500_000,
        reason: 'کاربر غیرفعال',
        endsAtIso: futureDateIso(5),
      })
    ).toThrow(/غیرفعال/);

    // A delegated admin grant is not allowed to become an onward-delegation capability.
    const adminGrant = createPermissionDelegationTx(db, ownerActor, {
      toUserId: 'u_sales',
      scopeRole: 'admin',
      maxAmountRial: 0,
      reason: 'دسترسی موقت مدیریتی',
      endsAtIso: futureDateIso(3),
    });
    expect(resolveEffectiveUserAuthorities(db, biz, 'u_sales').activeRoles).toContain('admin');
    const delegatedAdminActor = {
      userId: 'u_sales',
      businessId: biz,
      name: 'فروشنده',
      role: 'salesperson' as const,
    };
    expect(() =>
      createPermissionDelegationTx(db, delegatedAdminActor, {
        toUserId: 'u_wh',
        scopeRole: 'sales',
        maxAmountRial: 0,
        reason: 'تلاش برای تفویض زنجیره‌ای',
        endsAtIso: futureDateIso(2),
      })
    ).toThrow(/فقط مالک یا مدیر سیستم/);
    revokePermissionDelegationTx(db, ownerActor, adminGrant.id, 'پایان آزمون تفویض زنجیره‌ای');

    // 5. A real administrator may delegate within their own approval ceiling.
    const dlg = createPermissionDelegationTx(db, adminActor, {
      toUserId: 'u_sales',
      scopeRole: 'accountant',
      maxAmountRial: 5_000_000,
      reason: 'پوشش موقت وظایف حسابداری',
      endsAtIso: futureDateIso(3),
    });
    expect(dlg.active).toBe(true);
    expect(resolveEffectiveUserAuthorities(db, biz, 'u_sales').activeRoles).toContain('accountant');

    expect(() =>
      createPermissionDelegationTx(db, adminActor, {
        toUserId: 'u_sales',
        scopeRole: 'accountant',
        maxAmountRial: 5_000_000,
        reason: 'تکراری',
        endsAtIso: futureDateIso(4),
      })
    ).toThrow(/قبلاً ثبت شده/);

    // 5. Deactivating delegator immediately invalidates delegated authority
    db.prepare('UPDATE user_policies SET active = 0 WHERE user_id = ?').run('u_admin');
    expect(resolveEffectiveUserAuthorities(db, biz, 'u_sales').activeRoles).not.toContain('accountant');

    // Re-activate delegator, verify active again, then revoke cleanly
    db.prepare('UPDATE user_policies SET active = 1 WHERE user_id = ?').run('u_admin');
    expect(resolveEffectiveUserAuthorities(db, biz, 'u_sales').activeRoles).toContain('accountant');

    const rev = revokePermissionDelegationTx(db, ownerActor, dlg.id, 'پایان نیاز');
    expect(rev.ok).toBe(true);
    expect(resolveEffectiveUserAuthorities(db, biz, 'u_sales').activeRoles).not.toContain('accountant');

    db.close();
  });

  it('enforces Segregation of Duties across sensitive financial & operational actions', () => {
    const blockedPr = evaluateSegregationOfDuties({
      action: 'procurement.pr.approve',
      creatorUserId: 'u_buyer',
      actorUserId: 'u_buyer',
      actorRole: 'buyer',
    });
    expect(blockedPr.allowed).toBe(false);
    expect(blockedPr.conflictDetected).toBe(true);

    const blockedRecon = evaluateSegregationOfDuties({
      action: 'treasury.reconciliation.approve',
      creatorUserId: 'u_acc',
      actorUserId: 'u_acc',
      actorRole: 'accountant',
    });
    expect(blockedRecon.allowed).toBe(false);

    const allowedBelowThreshold = evaluateSegregationOfDuties({
      action: 'inventory.adjustment.approve',
      creatorUserId: 'u_wh',
      actorUserId: 'u_wh',
      actorRole: 'warehouse',
      amountRial: 1_000_000,
    });
    expect(allowedBelowThreshold.allowed).toBe(true);

    const blockedAboveThreshold = evaluateSegregationOfDuties({
      action: 'inventory.adjustment.approve',
      creatorUserId: 'u_wh',
      actorUserId: 'u_wh',
      actorRole: 'warehouse',
      amountRial: 25_000_000,
    });
    expect(blockedAboveThreshold.allowed).toBe(false);

    const ownerOverride = evaluateSegregationOfDuties({
      action: 'finance.payment.approve',
      creatorUserId: 'u_own',
      actorUserId: 'u_own',
      actorRole: 'owner',
      isOwner: true,
      amountRial: 90_000_000,
      exceptionJustification: 'تأیید اضطراری پرداخت تأمین‌کننده اصلی',
    });
    expect(ownerOverride.allowed).toBe(true);
    expect(ownerOverride.usedException).toBe(true);
  });
});

describe('BERIS 3.0 — Workstream B: 22 Workspaces, Work Center & AI Isolation', () => {
  it('defines all 22 distinct workspaces and authorizes strictly by server permissions', () => {
    expect(WORKSPACE_REGISTRY).toHaveLength(22);
    const ids = new Set(WORKSPACE_REGISTRY.map((w) => w.id));
    expect(ids.size).toBe(22);

    const restrictedCtx = buildEffectivePermissionContext({
      userId: 'u_r',
      businessId: 'biz_1',
      baseUserRole: 'restricted',
      effectiveRoleId: 'restricted',
      enabledModules: [],
    });
    expect(resolveAuthorizedWorkspaces(restrictedCtx)).toHaveLength(0);

    const warehouseCtx = buildEffectivePermissionContext({
      userId: 'u_w',
      businessId: 'biz_1',
      baseUserRole: 'warehouse',
      effectiveRoleId: 'warehouse',
      enabledModules: [],
    });
    const whWs = resolveAuthorizedWorkspaces(warehouseCtx).map((w) => w.id);
    expect(whWs).toContain('warehouse_operator');
    expect(whWs).not.toContain('owner_ceo');
    expect(whWs).not.toContain('finance_manager');
    expect(whWs).not.toContain('system_admin');
    expect(whWs).not.toContain('payroll_specialist');

    const ownerCtx = buildEffectivePermissionContext({
      userId: 'u_o',
      businessId: 'biz_1',
      baseUserRole: 'owner',
      effectiveRoleId: 'admin',
      enabledModules: [],
    });
    expect(resolveAuthorizedWorkspaces(ownerCtx)).toHaveLength(22);
  });

  it('scopes Work Pods by membership or direct participation, not accountant status', () => {
    const pod = {
      id: 'pod_private',
      nameFa: 'گروه خصوصی',
      memberUserIds: ['u_wh'],
      allowedKinds: [],
      autoDraftForTargetRole: false,
      pinnedNotes: [],
      items: [
        { id: 'handoff_1', createdByUserId: 'u_wh', assignedToUserId: 'u_sales' },
        { id: 'handoff_2', createdByUserId: 'u_wh', assignedToUserId: null },
      ],
    };
    expect(filterWorkPodsForActor([pod], 'u_acc', false)).toHaveLength(0);
    const directlyInvolved = filterWorkPodsForActor([pod], 'u_sales', false);
    expect(directlyInvolved).toHaveLength(1);
    expect(directlyInvolved[0].items.map((item) => item.id)).toEqual(['handoff_1']);
    expect(filterWorkPodsForActor([pod], 'u_wh', false)[0].items).toHaveLength(2);
    expect(filterWorkPodsForActor([pod], 'u_acc', true)).toHaveLength(1);
  });

  it('grants the buyer explicit scoped permissions for receipt, quality and matching actions', () => {
    const buyerCtx = buildEffectivePermissionContext({
      userId: 'u_b',
      businessId: 'biz_1',
      baseUserRole: 'buyer',
      effectiveRoleId: 'buyer',
      policy: {
        userId: 'u_b',
        fullName: 'خریدار',
        role: 'buyer',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '23:59', timezone: 'Asia/Tehran' },
        approvalLimitRial: 5_000_000,
        allowedWarehouseIds: ['wh_1'],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        canAccessPayroll: false,
      },
      enabledModules: [],
    });
    expect(evaluateGranularPermission(buyerCtx, 'inventory.receipt.confirm', { warehouseId: 'wh_1' }).allowed).toBe(true);
    expect(evaluateGranularPermission(buyerCtx, 'inventory.quality.resolve', { warehouseId: 'wh_1' }).allowed).toBe(true);
    expect(evaluateGranularPermission(buyerCtx, 'procurement.three_way_match.manage').allowed).toBe(true);
    expect(evaluateGranularPermission(buyerCtx, 'inventory.receipt.confirm', { warehouseId: 'wh_other' }).allowed).toBe(false);
    expect(evaluateGranularPermission(buyerCtx, 'inventory.receipt.confirm', {}).allowed).toBe(false);
  });

  it('fails closed for AI missions with explicit warehouse scopes', () => {
    const biz = 'biz_b3_wc';
    const actor = { userId: 'u_wh', businessId: biz, name: 'انباردار', role: 'warehouse' as const };
    const mission: AiMission = {
      id: 'm_wh_scope',
      businessId: biz,
      agentName: 'Inventory Agent',
      missionType: 'low_stock',
      title: 'هشدار کمبود موجودی',
      goal: 'بررسی موجودی انبار',
      initiatedByUserId: 'u_other',
      initiatedByName: 'مدیر',
      authorizedScope: { allowedWarehouseIds: ['wh_1'], sensitivity: 'normal' },
      inputRefs: [],
      plannedActions: [],
      executedSteps: [],
      status: 'queued',
      requiresApproval: false,
      outputRefs: [],
      retryCount: 0,
      aiUsage: { provider: 'test' },
      startedAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    };

    const emptyWarehousePolicy = {
      active: true,
      allowedWarehouseIds: [],
      canAccessPayroll: false,
    } as never;
    const matchingWarehousePolicy = {
      active: true,
      allowedWarehouseIds: ['wh_1'],
      canAccessPayroll: false,
    } as never;

    expect(canViewAiMission(mission, actor, 'warehouse', null)).toBe(false);
    expect(canViewAiMission(mission, actor, 'warehouse', emptyWarehousePolicy)).toBe(false);
    expect(canViewAiMission(mission, actor, 'warehouse', matchingWarehousePolicy)).toBe(true);
    expect(canViewAiMission(
      { ...mission, authorizedScope: { allowedWarehouseIds: [] } },
      actor,
      'warehouse',
      matchingWarehousePolicy
    )).toBe(false);
  });

  it('isolates unassigned tasks, private warehouse/HR tasks from accountant, and non-member pods from AI & Work Center', () => {
    const biz = 'biz_b3_wc';
    const baseTask: WorkTask = {
      id: 't1',
      businessId: biz,
      title: 'چیدمان قفسه جدید انبار',
      description: 'جابه‌جایی پالت‌ها',
      creatorId: 'u_wh1',
      creatorName: 'انباردار ۱',
      podId: 'pod_ops',
      priority: 'medium',
      sensitive: false,
      status: 'open',
      dependencyIds: [],
      attachmentRefs: [],
      comments: [],
      history: [],
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    };

    // Unrelated salesperson must NOT see unassigned task outside their pod
    expect(
      canViewTask(
        baseTask,
        { userId: 'u_sales', businessId: biz, name: 'فروشنده', role: 'salesperson' },
        'sales',
        null,
        new Set()
      )
    ).toBe(false);

    // Accountant must NOT see unrelated warehouse operational task
    expect(
      canViewTask(
        baseTask,
        { userId: 'u_acc', businessId: biz, name: 'حسابدار', role: 'accountant' },
        'accountant',
        null,
        new Set()
      )
    ).toBe(false);

    // Finance task IS visible to accountant
    const finTask: WorkTask = { ...baseTask, id: 't2', title: 'بررسی مغایرت بانکی', relatedEntityType: 'bank_statement' };
    expect(
      canViewTask(
        finTask,
        { userId: 'u_acc', businessId: biz, name: 'حسابدار', role: 'accountant' },
        'accountant',
        null,
        new Set()
      )
    ).toBe(true);

    // Pod member CAN see unassigned task in their own pod
    expect(
      canViewTask(
        baseTask,
        { userId: 'u_wh2', businessId: biz, name: 'انباردار ۲', role: 'warehouse' },
        'warehouse',
        null,
        new Set(['pod_ops'])
      )
    ).toBe(true);

    // Empty allowedWarehouseIds fails closed on warehouse-scoped tasks
    const whTask: WorkTask = { ...baseTask, id: 't3', scopeWarehouseId: 'wh_main' };
    expect(
      canViewTask(
        whTask,
        { userId: 'u_wh2', businessId: biz, name: 'انباردار ۲', role: 'warehouse' },
        'warehouse',
        {
          userId: 'u_wh2',
          fullName: 'انباردار ۲',
          role: 'warehouse',
          active: true,
          shift: { daysOfWeek: [0, 1, 2, 3, 4, 5], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' },
          approvalLimitRial: 0,
          allowedWarehouseIds: [],
          allowedCustomerGroupIds: [],
          canOverrideAfterHours: false,
        },
        new Set(['pod_ops'])
      )
    ).toBe(false);

    // Verify AI contextResolver & listEnhancedHandoffs hide non-member pods from accountant
    const db = makeTestDb();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at) VALUES (?, 'تست', 'general', 'مالک', '{}', 0, ?)`).run(biz, now);
    db.prepare(`INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at) VALUES (?, ?, 'حسابدار', 'acc@t.local', 'h', 'accountant', ?)`).run('u_acc', biz, now);
    db.prepare(`INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at) VALUES (?, ?, 'انباردار', 'wh@t.local', 'h', 'warehouse', ?)`).run('u_wh', biz, now);
    db.prepare(`INSERT INTO work_pods (id, business_id, name_fa, member_user_ids_json, allowed_kinds_json, auto_draft_for_target_role, pinned_notes_json, created_at, updated_at) VALUES ('pod_secret', ?, 'پاد خصوصی انبار', '["u_wh"]', '["receiving_check"]', 1, '[]', ?, ?)`).run(biz, now, now);
    db.prepare(`INSERT INTO pod_handoff_items (id, business_id, pod_id, kind, title_fa, stage, action_state, created_by_user_id, trace_json, low_confidence_fields_json, created_at_jalali, updated_at_jalali, created_at, updated_at) VALUES ('ho_1', ?, 'pod_secret', 'receiving_check', 'تحویل محرمانه انبار', 'needs_review', 'sent', 'u_wh', '{}', '[]', '1405/01/01', '1405/01/01', ?, ?)`).run(biz, now, now);

    const accActor = { userId: 'u_acc', businessId: biz, name: 'حسابدار', role: 'accountant' as const };
    const aiCtx = resolveBusinessContext(db, accActor);
    expect(aiCtx.ctx.allowedPodIds).not.toContain('pod_secret');
    expect(listEnhancedHandoffs(db, accActor)).toHaveLength(0);

    db.close();
  });

  it('restricts salesperson order listing and creation strictly to assigned customers', () => {
    const db = makeTestDb();
    const now = new Date().toISOString();
    const biz = 'biz_b3_sales';
    db.prepare(`INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at) VALUES (?, 'تست فروش', 'general', 'مالک', '{}', 0, ?)`).run(biz, now);
    db.prepare(`INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at) VALUES ('u_s1', ?, 'فروشنده ۱', 's1@t.local', 'h', 'salesperson', ?)`).run(biz, now);
    db.prepare(`INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at) VALUES ('u_s2', ?, 'فروشنده ۲', 's2@t.local', 'h', 'salesperson', ?)`).run(biz, now);
    db.prepare(`INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at) VALUES ('wh_1', ?, 'انبار اصلی', 'WH1', 'تهران', 1, ?)`).run(biz, now);
    db.prepare(`INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold) VALUES ('p_1', ?, 'SKU1', 'کالا ۱', 'عدد', 100000, 60000, 10, 2)`).run(biz);
    db.prepare(`INSERT INTO parties (id, business_id, type, name, phone, assigned_salesperson_id, created_at) VALUES ('pt_s1', ?, 'customer', 'مشتری ۱', '09120000001', 'u_s1', ?)`).run(biz, now);
    db.prepare(`INSERT INTO parties (id, business_id, type, name, phone, assigned_salesperson_id, created_at) VALUES ('pt_s2', ?, 'customer', 'مشتری ۲', '09120000002', 'u_s2', ?)`).run(biz, now);

    const s1 = { userId: 'u_s1', businessId: biz, name: 'فروشنده ۱', role: 'salesperson' as const };
    const s2 = { userId: 'u_s2', businessId: biz, name: 'فروشنده ۲', role: 'salesperson' as const };

    createSalesOrderTx(db, s2, { partyId: 'pt_s2', warehouseId: 'wh_1', lines: [{ productId: 'p_1', qty: 1 }] });

    // s1 cannot see s2's sales order
    expect(getSalesLogisticsOverview(db, s1).orders).toHaveLength(0);
    // s1 cannot create order for s2's customer
    expect(() =>
      createSalesOrderTx(db, s1, { partyId: 'pt_s2', warehouseId: 'wh_1', lines: [{ productId: 'p_1', qty: 1 }] })
    ).toThrow(/تخصیص داده نشده/);

    db.close();
  });
});

describe('BERIS 3.0 — HTTP Security Enforcement', () => {
  let server: http.Server;
  let baseUrl = '';
  let whToken = '';
  let whJti = '';
  const bizId = `biz_b3_http_${Date.now()}`;
  const whId = `u_b3_wh_${Date.now()}`;

  beforeAll(async () => {
    initDatabase();
    setSessionDatabase(appDb);
    const now = new Date().toISOString();
    appDb.prepare(`INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at) VALUES (?, 'شرکت HTTP B3', 'general', 'مالک', '{}', 0, ?)`).run(bizId, now);
    appDb.prepare(`INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at) VALUES (?, ?, 'انباردار', ?, 'h', 'warehouse', ?)`).run(whId, bizId, `${whId}@b3.local`, now);
    const s = createPersistedSessionToken(appDb, { userId: whId, businessId: bizId, name: 'انباردار', role: 'warehouse' });
    whToken = s.token;
    whJti = s.jti;

    const app = express();
    app.use(express.json());
    registerEnterpriseOpsRoutes(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (whJti) revokeSessionByJti(appDb, whJti);
    appDb.prepare('DELETE FROM user_sessions WHERE business_id = ?').run(bizId);
    appDb.prepare('DELETE FROM users WHERE business_id = ?').run(bizId);
    appDb.prepare('DELETE FROM businesses WHERE id = ?').run(bizId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('requires auth on delegation revoke and blocks warehouse user from org assignments & treasury reconciliation', async () => {
    expect((await fetch(`${baseUrl}/api/enterprise/org/delegations/dlg_x/revoke`, { method: 'POST' })).status).toBe(401);

    const assignRes = await fetch(`${baseUrl}/api/enterprise/org/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: whId, positionId: 'pos_x' }),
    });
    expect(assignRes.status).toBe(403);

    const reconRes = await fetch(`${baseUrl}/api/enterprise/treasury/reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(reconRes.status).toBe(403);
  });
});
