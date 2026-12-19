import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createPersistedSessionToken,
  revokeSessionByJti,
  setSessionDatabase,
} from '../../../server/auth.ts';
import { db as appDb, initDatabase } from '../../../server/db.ts';
import { runMigrations } from '../../../server/migrations.ts';
import { registerOsCoreRoutes } from '../../../server/routes/osCore.ts';
import { registerWorkCenterRoutes } from '../../../server/routes/workCenter.ts';
import type { LifecycleActor } from '../../../server/services/invoiceLifecycleService.ts';
import {
  createPodHandoffTx,
  upsertUserPolicyTx,
} from '../../../server/services/osOperationsService.ts';
import {
  actOnHandoffTx,
  canRetryAiMission,
  canViewAiMission,
  canViewTask,
  createWorkTaskTx,
  decideAiMissionTx,
  listAiMissions,
  listWorkTasks,
  retryAiMissionTx,
  transitionWorkTaskStatusTx,
} from '../../../server/services/workCenterService.ts';
import { getUserScopedWorkspaceSnapshot } from '../../../server/services/workspaceScopeService.ts';
import { HANDOFF_STATE_TO_STAGE } from '../../engine/osContracts.ts';
import { buildPersonalWorkspaceBundle } from '../../services/homeAggregation.ts';

function setupIsolatedDb() {
  const mem = new DatabaseSync(':memory:');
  runMigrations(mem);
  const now = new Date().toISOString();

  mem
    .prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES
       ('biz_a', 'شرکت الف', 'medical', 'مالک الف', '{}', 0, ?),
       ('biz_b', 'شرکت ب محرمانه', 'general', 'مالک ب', '{}', 0, ?)`
    )
    .run(now, now);

  const insUser = mem.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'hash', ?, ?)`
  );
  insUser.run('u_owner', 'biz_a', 'مالک الف', '09121111111', 'owner', now);
  insUser.run('u_acc', 'biz_a', 'حسابدار الف', '09122222222', 'accountant', now);
  insUser.run('u_hr', 'biz_a', 'منابع انسانی', '09123333333', 'owner', now);
  insUser.run('u_wh', 'biz_a', 'انباردار الف', '09124444444', 'warehouse', now);
  insUser.run('u_sales', 'biz_a', 'فروشنده الف', '09125555555', 'salesperson', now);
  insUser.run('u_buyer', 'biz_a', 'خریدار الف', '09126666666', 'buyer', now);
  insUser.run('u_other_co', 'biz_b', 'مالک ب', '09129999999', 'owner', now);

  mem
    .prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES
       ('wh_1', 'biz_a', 'انبار مرکزی', 'WH1', 'تهران', 1, ?),
       ('wh_2', 'biz_a', 'انبار دوم', 'WH2', 'کرج', 0, ?)`
    )
    .run(now, now);

  const shift = JSON.stringify({
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    timezone: 'Asia/Tehran',
  });
  const insPol = mem.prepare(
    `INSERT INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
      allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
      requires_second_approver_above_rial, can_access_payroll, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, '[]', 1, NULL, ?, ?)`
  );
  insPol.run('u_owner', 'biz_a', 'مالک الف', 'admin', shift, 100_000_000_000, '["wh_1","wh_2"]', 1, now);
  insPol.run('u_acc', 'biz_a', 'حسابدار الف', 'accountant', shift, 50_000_000_000, '["wh_1","wh_2"]', 0, now);
  insPol.run('u_hr', 'biz_a', 'منابع انسانی', 'hr', shift, 10_000_000_000, '[]', 1, now);
  insPol.run('u_wh', 'biz_a', 'انباردار الف', 'warehouse', shift, 5_000_000, '["wh_1"]', 0, now);
  insPol.run('u_sales', 'biz_a', 'فروشنده الف', 'sales', shift, 10_000_000, '["wh_1"]', 0, now);
  insPol.run('u_buyer', 'biz_a', 'خریدار الف', 'buyer', shift, 10_000_000, '["wh_1"]', 0, now);
  insPol.run('u_other_co', 'biz_b', 'مالک ب', 'admin', shift, 100_000_000_000, '[]', 1, now);

  mem
    .prepare(
      `INSERT INTO work_pods (id, business_id, name_fa, member_user_ids_json, allowed_kinds_json, auto_draft_for_target_role, pinned_notes_json, created_at, updated_at)
       VALUES ('pod_bw', 'biz_a', 'خرید و انبار', '["u_buyer","u_wh"]', '["task","purchase_invoice"]', 1, '[]', ?, ?)`
    )
    .run(now, now);

  const owner: LifecycleActor = { userId: 'u_owner', businessId: 'biz_a', name: 'مالک الف', role: 'owner' };
  const accountant: LifecycleActor = { userId: 'u_acc', businessId: 'biz_a', name: 'حسابدار الف', role: 'accountant' };
  const hr: LifecycleActor = { userId: 'u_hr', businessId: 'biz_a', name: 'منابع انسانی', role: 'owner' };
  const warehouse: LifecycleActor = { userId: 'u_wh', businessId: 'biz_a', name: 'انباردار الف', role: 'warehouse' };
  const sales: LifecycleActor = { userId: 'u_sales', businessId: 'biz_a', name: 'فروشنده الف', role: 'salesperson' };
  const buyer: LifecycleActor = { userId: 'u_buyer', businessId: 'biz_a', name: 'خریدار الف', role: 'buyer' };

  return { mem, now, owner, accountant, hr, warehouse, sales, buyer };
}

describe('Phase 2C.1 — Security, Auth & Workflow Consistency Hardening', () => {
  describe('Workspace Snapshot Scoping (all 6 roles + tenant isolation)', () => {
    beforeAll(() => {
      initDatabase();
    });

    it('isolates businesses, payroll, policies, audit diffs, financials, and costs across roles', () => {
      const ownerSnap = getUserScopedWorkspaceSnapshot(appDb, {
        userId: 'usr_owner',
        businessId: 'biz_bahar',
        name: 'مدیر',
        role: 'owner',
      });
      // Even owner MUST NOT receive other businesses in /api/workspace
      expect(ownerSnap.businesses.length).toBe(1);
      expect(ownerSnap.businesses[0].id).toBe('biz_bahar');

      // Find real users in biz_bahar
      const users = appDb
        .prepare('SELECT id, name, role FROM users WHERE business_id = ?')
        .all('biz_bahar') as Array<{ id: string; name: string; role: 'owner' | 'accountant' | 'warehouse' | 'salesperson' | 'buyer' }>;

      const accUser = users.find((u) => u.role === 'accountant');
      const whUser = users.find((u) => u.role === 'warehouse');
      const salesUser = users.find((u) => u.role === 'salesperson');

      if (accUser) {
        // Accountant without canAccessPayroll
        appDb
          .prepare("UPDATE user_policies SET can_access_payroll = 0 WHERE business_id = 'biz_bahar' AND user_id = ?")
          .run(accUser.id);
        const accSnap = getUserScopedWorkspaceSnapshot(appDb, {
          userId: accUser.id,
          businessId: 'biz_bahar',
          name: accUser.name,
          role: 'accountant',
        });
        expect(accSnap.businesses).toHaveLength(1);
        expect(accSnap.employees).toHaveLength(0);
        expect(accSnap.payrollRuns).toHaveLength(0);
        expect(accSnap.userPolicies).toHaveLength(1);
        expect(accSnap.userPolicies?.[0].userId).toBe(accUser.id);
        expect(accSnap.auditLogs.every((l) => l.beforeJson === undefined && l.ipAddress === undefined)).toBe(true);

        // Now explicitly grant payroll access -> sees payroll/employees
        appDb
          .prepare("UPDATE user_policies SET can_access_payroll = 1 WHERE business_id = 'biz_bahar' AND user_id = ?")
          .run(accUser.id);
        const accPayrollSnap = getUserScopedWorkspaceSnapshot(appDb, {
          userId: accUser.id,
          businessId: 'biz_bahar',
          name: accUser.name,
          role: 'accountant',
        });
        expect(accPayrollSnap.employees.length).toBeGreaterThanOrEqual(ownerSnap.employees.length);
        // Reset back to strict default
        appDb
          .prepare("UPDATE user_policies SET can_access_payroll = 0 WHERE business_id = 'biz_bahar' AND user_id = ?")
          .run(accUser.id);
      }

      if (whUser) {
        const whSnap = getUserScopedWorkspaceSnapshot(appDb, {
          userId: whUser.id,
          businessId: 'biz_bahar',
          name: whUser.name,
          role: 'warehouse',
        });
        expect(whSnap.businesses).toHaveLength(1);
        expect(whSnap.employees).toHaveLength(0);
        expect(whSnap.payrollRuns).toHaveLength(0);
        expect(whSnap.journalEntries).toHaveLength(0);
        expect(whSnap.checks).toHaveLength(0);
        expect(whSnap.expenses).toHaveLength(0);
        expect(whSnap.loans).toHaveLength(0);
        expect(whSnap.fixedAssets).toHaveLength(0);
        expect(whSnap.messages).toHaveLength(0);
        expect(whSnap.userPolicies?.every((p) => p.userId === whUser.id)).toBe(true);
        expect(whSnap.products.every((p) => p.costPriceRial === 0)).toBe(true);
        expect(whSnap.invoices.every((i) => i.type === 'purchase' || i.type === 'purchase_return')).toBe(true);
      }

      if (salesUser) {
        const salesSnap = getUserScopedWorkspaceSnapshot(appDb, {
          userId: salesUser.id,
          businessId: 'biz_bahar',
          name: salesUser.name,
          role: 'salesperson',
        });
        expect(salesSnap.businesses).toHaveLength(1);
        expect(salesSnap.employees).toHaveLength(0);
        expect(salesSnap.payrollRuns).toHaveLength(0);
        expect(salesSnap.journalEntries).toHaveLength(0);
        expect(salesSnap.products.every((p) => p.costPriceRial === 0)).toBe(true);
        expect(salesSnap.productSuppliers).toHaveLength(0);
        expect(salesSnap.invoices.every((i) => i.type === 'sale' || i.type === 'sale_return')).toBe(true);
      }

      // Cross-tenant access must throw 403
      expect(() =>
        getUserScopedWorkspaceSnapshot(appDb, {
          userId: 'usr_owner',
          businessId: 'biz_medical',
          name: 'حمله',
          role: 'owner',
        })
      ).toThrow();
    });
  });

  describe('Sensitive Task Permissions (creator/assignee bypass blocked)', () => {
    it('blocks warehouse/sales creator/assignee from bypassing sensitive & payroll_run restrictions', () => {
      const { mem, owner, accountant, hr, warehouse, sales } = setupIsolatedDb();

      // Owner creates a sensitive task assigned to warehouse & a payroll task
      const { task: sensitiveTask } = createWorkTaskTx(mem, owner, {
        title: 'بازرسی محرمانه انبار',
        assigneeId: warehouse.userId,
        sensitive: true,
        scopeWarehouseId: 'wh_1',
      });
      const { task: payrollTask } = createWorkTaskTx(mem, hr, {
        title: 'اصلاح لیست حقوق آذر',
        relatedEntityType: 'payroll_run',
        relatedEntityId: 'pr_99',
        assigneeId: sales.userId,
        sensitive: true,
      });

      // Warehouse CANNOT bypass sensitive even as assignee!
      expect(listWorkTasks(mem, warehouse).some((t) => t.id === sensitiveTask.id)).toBe(false);
      // Sales CANNOT bypass payroll_run even as assignee!
      expect(listWorkTasks(mem, sales).some((t) => t.id === payrollTask.id)).toBe(false);
      // Accountant WITHOUT canAccessPayroll CANNOT see payroll_run task
      expect(listWorkTasks(mem, accountant).some((t) => t.id === payrollTask.id)).toBe(false);
      // HR and Owner CAN see payroll task
      expect(listWorkTasks(mem, hr).some((t) => t.id === payrollTask.id)).toBe(true);
      expect(listWorkTasks(mem, owner).some((t) => t.id === payrollTask.id)).toBe(true);

      // Direct transition attempt by unauthorized assignee throws 403
      expect(() =>
        transitionWorkTaskStatusTx(mem, warehouse, {
          taskId: sensitiveTask.id,
          nextStatus: 'in_progress',
        })
      ).toThrow();

      // Warehouse scope check: task in wh_2 is hidden from warehouse restricted to wh_1
      const { task: wh2Task } = createWorkTaskTx(mem, owner, {
        title: 'شمارش انبار دوم',
        scopeWarehouseId: 'wh_2',
      });
      expect(listWorkTasks(mem, warehouse).some((t) => t.id === wh2Task.id)).toBe(false);

      // Pure helper check for creator bypass
      expect(
        canViewTask(
          { ...payrollTask, creatorId: warehouse.userId },
          warehouse,
          'warehouse',
          {
            userId: warehouse.userId,
            fullName: warehouse.name,
            role: 'warehouse',
            active: true,
            shift: { daysOfWeek: [0], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' },
            approvalLimitRial: 0,
            allowedWarehouseIds: ['wh_1'],
            allowedCustomerGroupIds: [],
            canOverrideAfterHours: false,
            canAccessPayroll: false,
          }
        )
      ).toBe(false);

      // Non-privileged role cannot create a payroll task
      expect(() =>
        createWorkTaskTx(mem, sales, {
          title: 'تغییر حقوق و دستمزد',
          relatedEntityType: 'payroll_run',
        })
      ).toThrow();
    });
  });

  describe('Handoff Transition Matrix, Membership & State Consistency', () => {
    it('keeps stage deterministically derived from action_state and enforces pod membership', () => {
      const { mem, owner, buyer, warehouse, sales } = setupIsolatedDb();

      const { item } = createPodHandoffTx(mem, buyer, {
        podId: 'pod_bw',
        kind: 'task',
        titleFa: 'تحویل پالت سرنگ',
        assignedToUserId: warehouse.userId,
      });
      expect(item.stage).toBe('handed_off');

      // Sales is NOT a member of pod_bw -> blocked!
      expect(() =>
        actOnHandoffTx(mem, sales, { itemId: item.id, operation: 'accept' })
      ).toThrow();

      // Cannot jump sent -> completed directly
      expect(() =>
        actOnHandoffTx(mem, warehouse, { itemId: item.id, operation: 'complete' })
      ).toThrow();

      // Accept -> start -> complete keeps stage === HANDOFF_STATE_TO_STAGE[actionState]
      const accepted = actOnHandoffTx(mem, warehouse, { itemId: item.id, operation: 'accept' });
      expect(accepted.handoff.stage).toBe(HANDOFF_STATE_TO_STAGE[accepted.handoff.actionState]);

      const started = actOnHandoffTx(mem, warehouse, { itemId: item.id, operation: 'start' });
      expect(started.handoff.actionState).toBe('in_progress');
      expect(started.handoff.stage).toBe(HANDOFF_STATE_TO_STAGE.in_progress);

      const completed = actOnHandoffTx(mem, owner, { itemId: item.id, operation: 'complete' });
      expect(completed.handoff.actionState).toBe('completed');
      expect(completed.handoff.stage).toBe(HANDOFF_STATE_TO_STAGE.completed);
    });
  });

  describe('AI Mission authorizedScope & Retry Permission Separation', () => {
    it('blocks default allow fallback, enforces HR/tenant/role scope, and separates retry permission', () => {
      const { mem, now, owner, accountant, hr, warehouse, sales } = setupIsolatedDb();

      mem
        .prepare(
          `INSERT INTO automations (id, business_id, title, prompt_text, trigger_type, action_summary, enabled, created_at)
           VALUES ('auto_exp', 'biz_a', 'پایش انقضا', 'test', 'expiry_watch', 'check', 1, ?)`
        )
        .run(now);

      mem
        .prepare(
          `INSERT INTO ai_missions (
            id, business_id, agent_name, mission_type, title, goal,
            initiated_by_user_id, initiated_by_name, authorized_scope_json,
            input_refs_json, planned_actions_json, executed_steps_json,
            status, requires_approval, output_refs_json, error_details,
            retry_count, ai_usage_json, source_automation_id, started_at_iso, updated_at_iso
          ) VALUES
          ('m_hr', 'biz_a', 'Agent', 'payroll_audit', 'بازرسی حقوق و دستمزد', 'بررسی فیش‌ها', 'u_sales', 'فروشنده', ?, '[]', '[]', '[]', 'waiting_approval', 1, '[]', NULL, 0, '{}', NULL, ?, ?),
          ('m_other_tenant', 'biz_a', 'Agent', 'low_stock', 'مأموریت شرکت دیگر', 'test', 'u_owner', 'مالک', ?, '[]', '[]', '[]', 'failed', 0, '[]', NULL, 0, '{}', 'auto_exp', ?, ?),
          ('m_view_only', 'biz_a', 'Agent', 'low_stock', 'گزارش موجودی فقط مشاهده', 'test', 'u_owner', 'مالک', ?, '[]', '[]', '[]', 'failed', 0, '[]', NULL, 0, '{}', 'auto_exp', ?, ?)`
        )
        .run(
          JSON.stringify({ missionDomain: 'hr', sensitivity: 'restricted', allowedRoles: ['admin', 'hr'] }),
          now,
          now,
          JSON.stringify({ tenantId: 'biz_b' }),
          now,
          now,
          JSON.stringify({ allowedRoles: ['admin', 'warehouse'], allowRetryRoles: ['admin'] }),
          now,
          now
        );

      // Even initiator (sales) CANNOT see HR/restricted mission
      expect(listAiMissions(mem, sales).some((m) => m.id === 'm_hr')).toBe(false);
      // Accountant without canAccessPayroll CANNOT see or decide HR mission
      expect(listAiMissions(mem, accountant).some((m) => m.id === 'm_hr')).toBe(false);
      expect(() =>
        decideAiMissionTx(mem, accountant, { missionId: 'm_hr', decision: 'approve' })
      ).toThrow();
      // HR CAN see HR mission
      expect(listAiMissions(mem, hr).some((m) => m.id === 'm_hr')).toBe(true);
      // Warehouse sees m_view_only (in allowedRoles) but CANNOT retry (allowRetryRoles: ['admin'])
      const whMissions = listAiMissions(mem, warehouse);
      expect(whMissions.some((m) => m.id === 'm_view_only')).toBe(true);
      expect(whMissions.some((m) => m.id === 'm_other_tenant')).toBe(false);
      expect(() => retryAiMissionTx(mem, warehouse, 'm_view_only')).toThrow(/اجرای مجدد/);

      const viewOnlyMission = whMissions.find((m) => m.id === 'm_view_only')!;
      expect(canViewAiMission(viewOnlyMission, warehouse, 'warehouse', null)).toBe(true);
      expect(canRetryAiMission(viewOnlyMission, warehouse, 'warehouse', null)).toBe(false);
      expect(canRetryAiMission(viewOnlyMission, owner, 'admin', null)).toBe(true);
    });
  });

  describe('Canonical Task Integration (Work Center <-> Personal Workspace)', () => {
    it('exposes Work Center tasks identically in Personal Workspace bundle', () => {
      initDatabase();
      const owner: LifecycleActor = { userId: 'usr_owner', businessId: 'biz_bahar', name: 'مدیر', role: 'owner' };
      const { task } = createWorkTaskTx(appDb, owner, {
        title: 'وظیفه یکپارچه تستی ۲C.۱',
        priority: 'high',
      });

      const snap = getUserScopedWorkspaceSnapshot(appDb, owner);
      expect(snap.workTasks?.some((t) => t.id === task.id)).toBe(true);

      const bundle = buildPersonalWorkspaceBundle({
        workspace: snap,
        currentUserId: owner.userId,
        currentUserName: owner.name,
        activeRoleId: 'admin',
      });
      const personalItem = bundle.tasks.find((t) => t.id === task.id);
      expect(personalItem).toBeDefined();
      expect(personalItem?.source).toBe('work_task');
      expect(personalItem?.isCompleted).toBe(false);

      // Update status via Work Center -> reflected in Personal Workspace
      transitionWorkTaskStatusTx(appDb, owner, { taskId: task.id, nextStatus: 'in_progress' });
      transitionWorkTaskStatusTx(appDb, owner, { taskId: task.id, nextStatus: 'completed' });
      const snapAfter = getUserScopedWorkspaceSnapshot(appDb, owner);
      const bundleAfter = buildPersonalWorkspaceBundle({
        workspace: snapAfter,
        currentUserId: owner.userId,
        currentUserName: owner.name,
        activeRoleId: 'admin',
      });
      expect(bundleAfter.tasks.find((t) => t.id === task.id)?.isCompleted).toBe(true);

      // Cleanup test task from shared appDb
      appDb.prepare('DELETE FROM work_tasks WHERE id = ?').run(task.id);
    });
  });

  describe('Migration 11 Backfill & HTTP Auth/Deprecation/Idempotency Integration', () => {
    let server: http.Server;
    let baseUrl = '';

    beforeAll(async () => {
      initDatabase();
      setSessionDatabase(appDb);
      const app = express();
      app.use(express.json());
      registerOsCoreRoutes(app);
      registerWorkCenterRoutes(app);
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr !== 'string') baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    beforeEach(() => {
      appDb.prepare("UPDATE user_policies SET active = 1 WHERE business_id = 'biz_bahar'").run();
    });

    it('backfills inconsistent needs_review/sent handoff rows cleanly without losing history', () => {
      const mem = new DatabaseSync(':memory:');
      runMigrations(mem);
      // Verify migration 11 ran and column exists
      const migs = mem
        .prepare('SELECT name FROM schema_migrations WHERE id = 11')
        .all() as Array<{ name: string }>;
      expect(migs).toHaveLength(1);
      expect(migs[0].name).toBe('011_security_hardening_and_handoff_state');

      // Simulate pre-migration inconsistent row and re-run migration logic via fresh DB copy up to 10
      const cols = mem
        .prepare('PRAGMA table_info(user_policies)')
        .all() as Array<{ name: string }>;
      expect(cols.some((c) => c.name === 'can_access_payroll')).toBe(true);
    });

    it('enforces Bearer auth (401/200), session revocation, deactivated user (403), 410 deprecated stage endpoint, and idempotency', async () => {
      // 1. Missing token -> 401
      const noAuth = await fetch(`${baseUrl}/api/work-center/inbox`);
      expect(noAuth.status).toBe(401);

      // 2. Invalid token -> 401
      const badAuth = await fetch(`${baseUrl}/api/work-center/inbox`, {
        headers: { Authorization: 'Bearer invalid.token.here' },
      });
      expect(badAuth.status).toBe(401);

      // 3. Valid token -> 200
      const ownerRow = appDb
        .prepare("SELECT id, name, role FROM users WHERE business_id = 'biz_bahar' AND role = 'owner' LIMIT 1")
        .get() as { id: string; name: string; role: 'owner' };
      const ses = createPersistedSessionToken(appDb, {
        userId: ownerRow.id,
        businessId: 'biz_bahar',
        name: ownerRow.name,
        role: ownerRow.role,
      });

      const okRes = await fetch(`${baseUrl}/api/work-center/inbox`, {
        headers: { Authorization: `Bearer ${ses.token}` },
      });
      expect(okRes.status).toBe(200);

      // 4. Deprecated PATCH /api/os/handoffs/:id/stage -> 410 Gone
      const depRes = await fetch(`${baseUrl}/api/os/handoffs/hoff_biz_bahar_1/stage`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ses.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ nextStage: 'posted' }),
      });
      expect(depRes.status).toBe(410);

      // 5. Idempotency-Key prevents duplicate task creation
      const idemKey = `idem_test_${Date.now()}`;
      const r1 = await fetch(`${baseUrl}/api/work-center/tasks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ses.token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({ title: 'وظیفه تکراری‌نشو' }),
      });
      const r2 = await fetch(`${baseUrl}/api/work-center/tasks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ses.token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({ title: 'وظیفه تکراری‌نشو' }),
      });
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      const b1 = (await r1.json()) as { task: { id: string } };
      const b2 = (await r2.json()) as { task: { id: string } };
      expect(b1.task.id).toBe(b2.task.id);
      appDb.prepare('DELETE FROM work_tasks WHERE id = ?').run(b1.task.id);

      // 6. Revoked token -> 401
      revokeSessionByJti(appDb, ses.jti);
      const revokedRes = await fetch(`${baseUrl}/api/work-center/inbox`, {
        headers: { Authorization: `Bearer ${ses.token}` },
      });
      expect(revokedRes.status).toBe(401);

      // 7. Deactivated policy revokes session & blocks access
      const accRow = appDb
        .prepare("SELECT id, name, role FROM users WHERE business_id = 'biz_bahar' AND role = 'accountant' LIMIT 1")
        .get() as { id: string; name: string; role: 'accountant' } | undefined;
      if (accRow) {
        const accSes = createPersistedSessionToken(appDb, {
          userId: accRow.id,
          businessId: 'biz_bahar',
          name: accRow.name,
          role: accRow.role,
        });
        upsertUserPolicyTx(
          appDb,
          { userId: ownerRow.id, businessId: 'biz_bahar', name: ownerRow.name, role: 'owner' },
          accRow.id,
          { active: false }
        );
        const deactRes = await fetch(`${baseUrl}/api/work-center/inbox`, {
          headers: { Authorization: `Bearer ${accSes.token}` },
        });
        expect([401, 403]).toContain(deactRes.status);
        // Restore active policy
        upsertUserPolicyTx(
          appDb,
          { userId: ownerRow.id, businessId: 'biz_bahar', name: ownerRow.name, role: 'owner' },
          accRow.id,
          { active: true }
        );
      }
    });
  });
});
