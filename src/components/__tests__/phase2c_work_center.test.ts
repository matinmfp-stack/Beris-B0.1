import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../server/migrations.ts';
import type { LifecycleActor } from '../../../server/services/invoiceLifecycleService.ts';
import {
  actOnHandoffTx,
  computeSlaInfo,
  createWorkTaskTx,
  decideAiMissionTx,
  decideApprovalTx,
  getWorkCenterInbox,
  listAiMissions,
  listNotifications,
  listWorkActivity,
  listWorkApprovals,
  listWorkTasks,
  markAllNotificationsReadTx,
  markNotificationReadTx,
  transitionWorkTaskStatusTx,
  upsertNotificationTx,
} from '../../../server/services/workCenterService.ts';

function setupTestDb() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
     VALUES ('biz_1', 'Beris Test Med', 'medical', 'Ali Owner', '{}', 1, ?)`
  ).run(now);

  const insertUser = db.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, 'biz_1', ?, ?, 'hash', ?, ?)`
  );
  insertUser.run('u_owner', 'Ali Owner', '09120000001', 'owner', now);
  insertUser.run('u_acc', 'Sara Accountant', '09120000002', 'accountant', now);
  insertUser.run('u_wh', 'Reza Warehouse', '09120000003', 'warehouse', now);
  insertUser.run('u_sales', 'Mina Sales', '09120000004', 'salesperson', now);
  insertUser.run('u_outsider', 'Outsider User', '09120000005', 'warehouse', now);

  db.prepare(
    `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
     VALUES ('wh_main', 'biz_1', 'انبار مرکزی', 'WH-MAIN', 'تهران', 1, ?), ('wh_vip', 'biz_1', 'انبار VIP', 'WH-VIP', 'تهران', 0, ?)`
  ).run(now, now);

  const shiftAlways = JSON.stringify({
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    timezone: 'Asia/Tehran',
  });
  const insertPolicy = db.prepare(
    `INSERT INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
      allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
      requires_second_approver_above_rial, updated_at
    ) VALUES (?, 'biz_1', ?, ?, 1, ?, ?, ?, '[]', ?, ?, ?)`
  );
  insertPolicy.run('u_owner', 'Ali Owner', 'admin', shiftAlways, 100_000_000_000, '["wh_main","wh_vip"]', 1, null, now);
  insertPolicy.run('u_acc', 'Sara Accountant', 'accountant', shiftAlways, 50_000_000, '["wh_main","wh_vip"]', 1, 40_000_000, now);
  insertPolicy.run('u_wh', 'Reza Warehouse', 'warehouse', shiftAlways, 5_000_000, '["wh_main"]', 0, null, now);
  insertPolicy.run('u_sales', 'Mina Sales', 'sales', shiftAlways, 10_000_000, '["wh_main"]', 0, null, now);
  insertPolicy.run('u_outsider', 'Outsider User', 'warehouse', shiftAlways, 5_000_000, '["wh_vip"]', 0, null, now);

  db.prepare(
    `INSERT INTO work_pods (
      id, business_id, name_fa, member_user_ids_json, allowed_kinds_json,
      auto_draft_for_target_role, pinned_notes_json, created_at, updated_at
    ) VALUES ('pod_1', 'biz_1', 'تأمین ↔ انبار', '["u_owner","u_wh"]', '["purchase_invoice","task"]', 1, '[]', ?, ?)`
  ).run(now, now);

  const owner: LifecycleActor = { userId: 'u_owner', businessId: 'biz_1', name: 'Ali Owner', role: 'owner' };
  const accountant: LifecycleActor = { userId: 'u_acc', businessId: 'biz_1', name: 'Sara Accountant', role: 'accountant' };
  const warehouse: LifecycleActor = { userId: 'u_wh', businessId: 'biz_1', name: 'Reza Warehouse', role: 'warehouse' };
  const sales: LifecycleActor = { userId: 'u_sales', businessId: 'biz_1', name: 'Mina Sales', role: 'salesperson' };
  const outsider: LifecycleActor = { userId: 'u_outsider', businessId: 'biz_1', name: 'Outsider User', role: 'warehouse' };

  return { db, now, owner, accountant, warehouse, sales, outsider };
}

describe('Phase 2C: Work Center Backend Service, Lifecycle, Security & Aggregation', () => {
  let ctx: ReturnType<typeof setupTestDb>;

  beforeEach(() => {
    ctx = setupTestDb();
  });

  it('supports task lifecycle (create -> accept -> in_progress -> complete), blocks invalid transitions & cross-scope access', () => {
    const { db, owner, warehouse, outsider } = ctx;
    const { task } = createWorkTaskTx(db, owner, {
      title: 'شمارش قفسه A',
      description: 'بررسی تعداد سرنگ‌ها',
      assigneeId: warehouse.userId,
      scopeWarehouseId: 'wh_main',
      priority: 'high',
      dueDateIso: '2026-12-20',
    });

    expect(task.status).toBe('open');
    expect(task.history).toHaveLength(1);

    // Assignee sees it and notification is deduplicated
    expect(listWorkTasks(db, warehouse).some((t) => t.id === task.id)).toBe(true);
    expect(listNotifications(db, warehouse).length).toBe(1);

    // Cross-warehouse outsider cannot access or mutate it
    expect(listWorkTasks(db, outsider).some((t) => t.id === task.id)).toBe(false);
    expect(() =>
      transitionWorkTaskStatusTx(db, outsider, { taskId: task.id, nextStatus: 'accepted' })
    ).toThrow(/محدوده مجاز/);

    // Invalid direct jump open -> completed is rejected
    expect(() =>
      transitionWorkTaskStatusTx(db, warehouse, { taskId: task.id, nextStatus: 'completed' })
    ).toThrow(/مجاز نیست/);

    // Assignee cannot cancel a task created by owner
    expect(() =>
      transitionWorkTaskStatusTx(db, warehouse, { taskId: task.id, nextStatus: 'cancelled' })
    ).toThrow(/مجوز انجام/);

    // Owner cancel requires reason
    expect(() =>
      transitionWorkTaskStatusTx(db, owner, { taskId: task.id, nextStatus: 'cancelled' })
    ).toThrow(/دلیل/);

    // Valid transitions
    const t2 = transitionWorkTaskStatusTx(db, warehouse, { taskId: task.id, nextStatus: 'accepted' });
    const t3 = transitionWorkTaskStatusTx(db, warehouse, { taskId: t2.task.id, nextStatus: 'in_progress' });
    const t4 = transitionWorkTaskStatusTx(db, warehouse, { taskId: t3.task.id, nextStatus: 'completed' });
    expect(t4.task.status).toBe('completed');
    expect(t4.task.completedAtIso).toBeTruthy();
    expect(t4.task.history.length).toBe(4);

    // Completing task NEVER creates journal entries or mutates invoices
    const jCount = (db.prepare('SELECT COUNT(*) as c FROM journal_entries').get() as { c: number }).c;
    expect(jCount).toBe(0);
  });

  it('enforces approval permissions, self-approval separation, mandatory reject reason, and conflict on double-action', () => {
    const { db, now, owner, accountant, warehouse, sales } = ctx;

    // Seed a high-value draft invoice created by accountant (80M Rial > accountant 50M limit & 40M second-approver)
    const invPayload = {
      id: 'inv_d1',
      businessId: 'biz_1',
      number: 'P-1001',
      type: 'purchase',
      docKind: 'invoice',
      status: 'draft',
      partyId: 'p_1',
      partyName: 'تأمین‌کننده تست',
      issueDateIso: '2026-12-19',
      dueDateIso: '2026-12-25',
      warehouseId: 'wh_main',
      lines: [],
      grandTotalRial: 80_000_000,
      createdBy: accountant.userId,
      createdAt: now,
    };
    db.prepare(
      `INSERT INTO invoices (
        id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso,
        data_json, created_by, created_at
      ) VALUES ('inv_d1', 'biz_1', 'P-1001', 'purchase', 'draft', 'p_1', 'تأمین‌کننده تست', '2026-12-19', '2026-12-25', ?, ?, ?)`
    ).run(JSON.stringify(invPayload), accountant.userId, now);

    // Seed a payroll run (must NOT leak to warehouse or sales!)
    db.prepare(
      `INSERT INTO payroll_runs (
        id, business_id, period_jalali, status, policy_disclaimer_fa, lines_json, journal_entry_id, created_by, created_at, updated_at
      ) VALUES ('pr_1', 'biz_1', '۱۴۰۵/۰۹', 'accountant_review', 'test', '[{"netPayableRial":20000000}]', NULL, ?, ?, ?)`
    ).run(accountant.userId, now, now);

    // Warehouse & Sales do not see payroll run
    expect(listWorkApprovals(db, warehouse).some((a) => a.domainKind === 'payroll_run')).toBe(false);
    expect(listWorkApprovals(db, sales).some((a) => a.domainKind === 'payroll_run')).toBe(false);
    expect(listWorkApprovals(db, owner).some((a) => a.domainKind === 'payroll_run')).toBe(true);

    // Warehouse blocked from approving financial draft
    expect(() =>
      decideApprovalTx(db, warehouse, {
        domainKind: 'draft_invoice',
        entityId: 'inv_d1',
        decision: 'approve',
      })
    ).toThrow(/مجاز به تأیید/);

    // Accountant WITHOUT explicit canAccessPayroll does not see payroll run and cannot approve
    expect(listWorkApprovals(db, accountant).some((a) => a.domainKind === 'payroll_run')).toBe(false);
    expect(() =>
      decideApprovalTx(db, accountant, {
        domainKind: 'payroll_run',
        entityId: 'pr_1',
        decision: 'approve',
      })
    ).toThrow(/مجوز حقوق/);

    // Grant explicit payroll permission to accountant to verify SoD self-approval check
    db.prepare(
      "UPDATE user_policies SET can_access_payroll = 1 WHERE business_id = 'biz_1' AND user_id = 'u_acc'"
    ).run();
    expect(listWorkApprovals(db, accountant).some((a) => a.domainKind === 'payroll_run')).toBe(true);

    // Accountant self-approval on high-value payroll blocked by SoD
    expect(() =>
      decideApprovalTx(db, accountant, {
        domainKind: 'payroll_run',
        entityId: 'pr_1',
        decision: 'approve',
      })
    ).toThrow(/تفکیک وظایف/);

    // Reject requires reason
    expect(() =>
      decideApprovalTx(db, owner, {
        domainKind: 'draft_invoice',
        entityId: 'inv_d1',
        decision: 'reject',
        reason: '',
      })
    ).toThrow(/دلیل/);

    // Reject with reason logs audit and succeeds
    const rej = decideApprovalTx(db, owner, {
      domainKind: 'draft_invoice',
      entityId: 'inv_d1',
      decision: 'reject',
      reason: 'اختلاف قیمت واحد با پیش‌فاکتور',
    });
    expect(rej.ok).toBe(true);

    // Payroll transitioned by owner succeeds
    const prApprove = decideApprovalTx(db, owner, {
      domainKind: 'payroll_run',
      entityId: 'pr_1',
      decision: 'approve',
    });
    expect(prApprove.newStage).toBe('approved');

    // Already confirmed invoice returns conflict (409)
    db.prepare("UPDATE invoices SET status = 'confirmed' WHERE id = 'inv_d1'").run();
    expect(() =>
      decideApprovalTx(db, owner, {
        domainKind: 'draft_invoice',
        entityId: 'inv_d1',
        decision: 'approve',
      })
    ).toThrow(/قبلاً/);
  });

  it('executes full handoff lifecycle (accept, reject with reason, reassign with reason, complete) and blocks unauthorized user', () => {
    const { db, now, owner, warehouse, sales, outsider } = ctx;
    db.prepare(
      `INSERT INTO pod_handoff_items (
        id, pod_id, business_id, kind, title_fa, stage, created_by_user_id, assigned_to_user_id,
        amount_rial, trace_json, low_confidence_fields_json, created_at_jalali, updated_at_jalali, created_at, updated_at,
        action_state, status_history_json
      ) VALUES ('h_1', 'pod_1', 'biz_1', 'task', 'تطبیق محموله ۳۲', 'handed_off', ?, ?, 15000000, '{}', '[]', '۱۴۰۵/۰۹/۲۸', '۱۴۰۵/۰۹/۲۸', ?, ?, 'sent', '[]')`
    ).run(owner.userId, warehouse.userId, now, now);

    // Non-member outsider blocked
    expect(() =>
      actOnHandoffTx(db, outsider, { itemId: 'h_1', operation: 'accept' })
    ).toThrow(/مجاز به اقدام/);

    // Reject without reason blocked
    expect(() =>
      actOnHandoffTx(db, warehouse, { itemId: 'h_1', operation: 'reject' })
    ).toThrow(/دلیل/);

    // Direct sent -> completed jump blocked by strict transition matrix
    expect(() =>
      actOnHandoffTx(db, owner, { itemId: 'h_1', operation: 'complete' })
    ).toThrow(/مجاز نیست/);

    // Accept
    const accepted = actOnHandoffTx(db, warehouse, { itemId: 'h_1', operation: 'accept' });
    expect(accepted.handoff.actionState).toBe('accepted');

    // Reassign to sales with reason
    const reassigned = actOnHandoffTx(db, owner, {
      itemId: 'h_1',
      operation: 'reassign',
      targetUserId: sales.userId,
      reason: 'نیاز به تأیید مشتری',
    });
    expect(reassigned.handoff.actionState).toBe('reassigned');
    expect(reassigned.handoff.assignedToUserId).toBe(sales.userId);

    // Reject with reason
    const rejected = actOnHandoffTx(db, sales, {
      itemId: 'h_1',
      operation: 'reject',
      reason: 'مغایرت تعداد',
    });
    expect(rejected.handoff.actionState).toBe('rejected');
    expect(rejected.handoff.stage).toBe('disputed');

    // Direct rejected -> completed jump blocked
    expect(() =>
      actOnHandoffTx(db, owner, { itemId: 'h_1', operation: 'complete' })
    ).toThrow(/مجاز نیست/);

    // Valid recovery path: rejected -> return -> accept -> complete
    const returned = actOnHandoffTx(db, owner, {
      itemId: 'h_1',
      operation: 'return',
      reason: 'اصلاح و بازبینی مجدد',
    });
    expect(returned.handoff.actionState).toBe('returned');
    expect(returned.handoff.stage).toBe('needs_review');

    const reAccepted = actOnHandoffTx(db, owner, { itemId: 'h_1', operation: 'accept' });
    expect(reAccepted.handoff.actionState).toBe('accepted');

    const completed = actOnHandoffTx(db, owner, { itemId: 'h_1', operation: 'complete' });
    expect(completed.handoff.actionState).toBe('completed');
    expect(completed.handoff.stage).toBe('posted');
    expect(completed.handoff.history.length).toBe(6);
  });

  it('scopes AI missions, supports approval gate decision, and blocks non-privileged decisions', () => {
    const { db, now, owner, warehouse } = ctx;
    db.prepare(
      `INSERT INTO ai_missions (
        id, business_id, agent_name, mission_type, title, goal,
        initiated_by_user_id, initiated_by_name, authorized_scope_json,
        input_refs_json, planned_actions_json, executed_steps_json,
        status, requires_approval, output_refs_json, error_details,
        retry_count, ai_usage_json, started_at_iso, updated_at_iso
      ) VALUES
      ('m_fin', 'biz_1', 'Beris Agent', 'overdue_check', 'پایش چک معوق', 'بررسی چک‌ها', 'u_owner', 'Ali', '{}', '[]', '[]', '[]', 'waiting_approval', 1, '[]', NULL, 0, '{}', ?, ?),
      ('m_exp', 'biz_1', 'Beris Agent', 'expiry_watch', 'پایش انقضا', 'بررسی بچ‌ها', 'u_owner', 'Ali', '{}', '[]', '[]', '[]', 'failed', 0, '[]', 'timeout', 0, '{}', ?, ?)`
    ).run(now, now, now, now);

    // Warehouse sees only expiry_watch mission, not overdue_check
    const whMissions = listAiMissions(db, warehouse);
    expect(whMissions.map((m) => m.id)).toEqual(['m_exp']);

    // Warehouse blocked from approving sensitive mission
    expect(() =>
      decideAiMissionTx(db, warehouse, { missionId: 'm_fin', decision: 'approve' })
    ).toThrow(/فقط برای مدیر/);

    // Owner approves sensitive mission
    const decided = decideAiMissionTx(db, owner, { missionId: 'm_fin', decision: 'approve' });
    expect(decided.mission.status).toBe('completed');
  });

  it('aggregates unified inbox with partial-failure resilience, pagination, deduplicated notifications, and shift-aware SLA', () => {
    const { db, now, owner, warehouse } = ctx;

    createWorkTaskTx(db, owner, { title: 'کار اول', priority: 'critical', assigneeId: owner.userId, dueDateIso: '2026-12-01' });
    createWorkTaskTx(db, owner, { title: 'کار دوم', priority: 'low', assigneeId: owner.userId });
    createWorkTaskTx(db, owner, { title: 'گزارش مالیاتی محرمانه', priority: 'high', sensitive: true });

    // Deduplicated notifications are NOT treated as tasks/needsAction
    const n1 = upsertNotificationTx(db, {
      businessId: 'biz_1',
      userId: owner.userId,
      category: 'risk',
      severity: 'warning',
      title: 'اطلاع‌رسانی تستی',
      body: 'فقط برای اطلاع',
      dedupeKey: 'same_key',
    });
    const n2 = upsertNotificationTx(db, {
      businessId: 'biz_1',
      userId: owner.userId,
      category: 'risk',
      severity: 'warning',
      title: 'اطلاع‌رسانی تکراری',
      body: 'نباید تکرار شود',
      dedupeKey: 'same_key',
    });
    expect(n1.created).toBe(true);
    expect(n2.created).toBe(false);

    // Partial failure on 'ai_mission' must NOT crash inbox
    const inbox = getWorkCenterInbox(db, owner, {
      page: 1,
      pageSize: 5,
      failSourceForTest: 'ai_mission',
    });
    expect(inbox.sourceErrors.length).toBe(1);
    expect(inbox.sourceErrors[0].source).toBe('ai_mission');
    expect(inbox.counts.tasks).toBe(3);
    expect(inbox.counts.notificationsUnread).toBe(1);
    // Notification does not inflate needsAction count (only the 3 open tasks count)
    expect(inbox.counts.needsAction).toBe(3);
    expect(inbox.items.every((i) => i.kind !== 'notification')).toBe(true);

    // Warehouse does not see sensitive audit/task items
    const whActivity = listWorkActivity(db, warehouse, 50);
    expect(whActivity.every((e) => !/مالیات|حقوق|payroll/i.test(e.description))).toBe(true);

    // Mark all notifications read
    expect(markAllNotificationsReadTx(db, owner)).toBe(1);

    // Shift-aware SLA pauses off-hours overdue when user cannot override after hours
    const slaPaused = computeSlaInfo({
      dueDateIso: '2026-12-01',
      createdAtIso: now,
      isCompleted: false,
      policy: {
        userId: 'u_wh',
        fullName: 'Reza',
        role: 'warehouse',
        active: true,
        shift: { daysOfWeek: [0], startTime: '08:00', endTime: '08:05', timezone: 'Asia/Tehran' },
        approvalLimitRial: 1_000_000,
        allowedWarehouseIds: ['wh_main'],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
      },
      nowDate: new Date('2026-12-19T23:00:00Z'),
    });
    expect(slaPaused.status).toBe('off_hours_paused');
  });

  it('isolates notification deduplication and read receipts per recipient, including broadcasts', () => {
    const { db, owner, accountant } = ctx;
    const makeNotification = (actor: LifecycleActor, userId: string | null, title: string) =>
      upsertNotificationTx(db, {
        businessId: 'biz_1',
        userId,
        category: 'system',
        severity: 'info',
        title,
        body: 'پیام تست',
        dedupeKey: 'same-logical-event',
      });

    const ownerNotice = makeNotification(owner, owner.userId, 'ویژه مدیر');
    const accountantNotice = makeNotification(accountant, accountant.userId, 'ویژه حسابدار');
    const duplicateOwnerNotice = makeNotification(owner, owner.userId, 'نسخه تکراری مدیر');
    expect(ownerNotice.created).toBe(true);
    expect(accountantNotice.created).toBe(true);
    expect(ownerNotice.id).not.toBe(accountantNotice.id);
    expect(duplicateOwnerNotice.id).toBe(ownerNotice.id);
    expect(listNotifications(db, owner).some((n) => n.id === accountantNotice.id)).toBe(false);
    expect(listNotifications(db, accountant).some((n) => n.id === ownerNotice.id)).toBe(false);

    expect(() => markNotificationReadTx(db, accountant, ownerNotice.id)).toThrow(/اعلان یافت نشد/);

    const broadcast = upsertNotificationTx(db, {
      businessId: 'biz_1',
      userId: null,
      category: 'system',
      severity: 'warning',
      title: 'اطلاعیه عمومی',
      body: 'برای همه اعضا',
      dedupeKey: 'global-maintenance',
    });
    expect(listNotifications(db, owner).find((n) => n.id === broadcast.id)?.isRead).toBe(false);
    expect(listNotifications(db, accountant).find((n) => n.id === broadcast.id)?.isRead).toBe(false);

    markNotificationReadTx(db, owner, broadcast.id);
    expect(listNotifications(db, owner).find((n) => n.id === broadcast.id)?.isRead).toBe(true);
    expect(listNotifications(db, accountant).find((n) => n.id === broadcast.id)?.isRead).toBe(false);

    expect(markAllNotificationsReadTx(db, accountant)).toBe(2);
    expect(listNotifications(db, accountant).every((n) => n.isRead)).toBe(true);
    expect(listNotifications(db, owner).find((n) => n.id === broadcast.id)?.isRead).toBe(true);
    expect(listNotifications(db, owner).find((n) => n.id === ownerNotice.id)?.isRead).toBe(false);
  });
});
