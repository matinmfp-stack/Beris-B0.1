import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPersistedSessionToken,
  revokeSessionByJti,
  setSessionDatabase,
} from '../../../server/auth.ts';
import { db as appDb, initDatabase } from '../../../server/db.ts';
import { runMigrations } from '../../../server/migrations.ts';
import { registerExperienceOsRoutes } from '../../../server/routes/experienceOs.ts';
import {
  getDailyClosingBrief,
  getOnboardingProgress,
  getPodSlaClearingMetrics,
  performDailyClosingActionTx,
  updateOnboardingProgressTx,
} from '../../../server/services/experienceOsService.ts';
import type { LifecycleActor } from '../../../server/services/invoiceLifecycleService.ts';
import { createWorkTaskTx } from '../../../server/services/workCenterService.ts';
import { addDaysIso, todayIsoDate } from '../../engine/jalali.ts';

function seedBusinesses(target: DatabaseSync, prefix: string) {
  const bizA = `${prefix}_biz_a`;
  const bizB = `${prefix}_biz_b`;
  const uOwner = `${prefix}_u_owner`;
  const uAcc = `${prefix}_u_acc`;
  const uWh = `${prefix}_u_wh`;
  const uSales = `${prefix}_u_sales`;
  const uOther = `${prefix}_u_other`;
  const wh1 = `${prefix}_wh_1`;
  const podOps = `${prefix}_pod_ops`;
  const podFin = `${prefix}_pod_fin`;
  const now = new Date().toISOString();

  target
    .prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES
       (?, 'پخش آریا', 'medical', 'مالک آریا', '{"currencyDisplay":"toman","language":"fa"}', 0, ?),
       (?, 'شرکت دیگر', 'general', 'مالک ب', '{"currencyDisplay":"toman","language":"fa"}', 0, ?)`
    )
    .run(bizA, now, bizB, now);

  const insUser = target.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'hash', ?, ?)`
  );
  insUser.run(uOwner, bizA, 'مالک آریا', `${uOwner}@test.local`, 'owner', now);
  insUser.run(uAcc, bizA, 'حسابدار آریا', `${uAcc}@test.local`, 'accountant', now);
  insUser.run(uWh, bizA, 'انباردار آریا', `${uWh}@test.local`, 'warehouse', now);
  insUser.run(uSales, bizA, 'فروشنده آریا', `${uSales}@test.local`, 'salesperson', now);
  insUser.run(uOther, bizB, 'مالک ب', `${uOther}@test.local`, 'owner', now);

  target
    .prepare(
      `INSERT INTO warehouses (id, business_id, name, code, location, is_default, created_at)
       VALUES (?, ?, 'انبار مرکزی', 'WH1', 'تهران', 1, ?)`
    )
    .run(wh1, bizA, now);

  const shift = JSON.stringify({
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    timezone: 'Asia/Tehran',
  });
  const insPol = target.prepare(
    `INSERT INTO user_policies (
      user_id, business_id, full_name, role, active, shift_json, approval_limit_rial,
      allowed_warehouse_ids_json, allowed_customer_group_ids_json, can_override_after_hours,
      requires_second_approver_above_rial, can_access_payroll, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, '[]', 1, NULL, ?, ?)`
  );
  insPol.run(uOwner, bizA, 'مالک آریا', 'admin', shift, 100_000_000_000, JSON.stringify([wh1]), 1, now);
  insPol.run(uAcc, bizA, 'حسابدار آریا', 'accountant', shift, 50_000_000_000, JSON.stringify([wh1]), 0, now);
  insPol.run(uWh, bizA, 'انباردار آریا', 'warehouse', shift, 5_000_000, JSON.stringify([wh1]), 0, now);
  insPol.run(uSales, bizA, 'فروشنده آریا', 'sales', shift, 10_000_000, JSON.stringify([wh1]), 0, now);
  insPol.run(uOther, bizB, 'مالک ب', 'admin', shift, 100_000_000_000, '[]', 1, now);

  target
    .prepare(
      `INSERT INTO work_pods (id, business_id, name_fa, member_user_ids_json, allowed_kinds_json, auto_draft_for_target_role, pinned_notes_json, created_at, updated_at)
       VALUES
       (?, ?, 'خرید و انبار', ?, '["task","purchase_invoice"]', 1, '[]', ?, ?),
       (?, ?, 'فروش و مالی', ?, '["task","sale_invoice"]', 1, '[]', ?, ?)`
    )
    .run(podOps, bizA, JSON.stringify([uWh]), now, now, podFin, bizA, JSON.stringify([uSales, uAcc]), now, now);

  return {
    bizA,
    bizB,
    wh1,
    podOps,
    podFin,
    uOwner,
    uAcc,
    uWh,
    uSales,
    uOther,
    owner: { userId: uOwner, businessId: bizA, name: 'مالک آریا', role: 'owner' } as LifecycleActor,
    warehouse: { userId: uWh, businessId: bizA, name: 'انباردار آریا', role: 'warehouse' } as LifecycleActor,
    sales: { userId: uSales, businessId: bizA, name: 'فروشنده آریا', role: 'salesperson' } as LifecycleActor,
    otherOwner: { userId: uOther, businessId: bizB, name: 'مالک ب', role: 'owner' } as LifecycleActor,
  };
}

function cleanupBusinesses(target: DatabaseSync, bizIds: string[]) {
  const tables = [
    'daily_closing_logs',
    'business_onboarding_state',
    'pod_handoff_items',
    'work_tasks',
    'work_pods',
    'user_policies',
    'warehouses',
    'audit_logs',
    'user_sessions',
    'users',
  ];
  for (const bizId of bizIds) {
    for (const tbl of tables) {
      try {
        target.prepare(`DELETE FROM ${tbl} WHERE business_id = ?`).run(bizId);
      } catch {
        // Ignore if table not present
      }
    }
    target.prepare('DELETE FROM businesses WHERE id = ?').run(bizId);
  }
}

describe('Phase 2D Experience OS Service Tests', () => {
  const prefix = `exp_svc_${Date.now()}`;
  let seeded: ReturnType<typeof seedBusinesses>;

  beforeAll(() => {
    initDatabase();
    seeded = seedBusinesses(appDb, prefix);
  });

  afterAll(() => {
    cleanupBusinesses(appDb, [seeded.bizA, seeded.bizB]);
  });

  it('auto-detects onboarding progress, enforces RBAC, persists updates, and logs audit', () => {
    const initial = getOnboardingProgress(appDb, seeded.owner);
    expect(initial.totalCount).toBe(6);
    expect(initial.canEdit).toBe(true);
    expect(initial.steps.find((s) => s.id === 'business_profile')?.completed).toBe(true);
    expect(initial.steps.find((s) => s.id === 'warehouses')?.completed).toBe(true);
    expect(initial.steps.find((s) => s.id === 'initial_data')?.completed).toBe(false);
    expect(initial.steps.find((s) => s.id === 'preferences')?.completed).toBe(false);

    const whView = getOnboardingProgress(appDb, seeded.warehouse);
    expect(whView.canEdit).toBe(false);
    expect(() =>
      updateOnboardingProgressTx(appDb, seeded.warehouse, { markCompleted: 'preferences' })
    ).toThrowError(/مجاز/);

    const updated = updateOnboardingProgressTx(appDb, seeded.owner, {
      markCompleted: 'preferences',
      markSkipped: 'initial_data',
      dismissed: true,
    });
    expect(updated.dismissed).toBe(true);
    expect(updated.steps.find((s) => s.id === 'preferences')?.completed).toBe(true);
    expect(updated.steps.find((s) => s.id === 'initial_data')?.skipped).toBe(true);
    expect(updated.isComplete).toBe(true);

    const otherInitial = getOnboardingProgress(appDb, seeded.otherOwner);
    expect(otherInitial.dismissed).toBe(false);
    expect(otherInitial.steps.find((s) => s.id === 'preferences')?.completed).toBe(false);

    const auditCount = appDb
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE business_id = ? AND target_type = 'onboarding'")
      .get(seeded.bizA) as { c: number };
    expect(auditCount.c).toBe(1);
  });

  it('scopes daily closing financials by role and tracks real tasks, deferrals, completions, and closing log', () => {
    const today = todayIsoDate();
    const yesterday = addDaysIso(today, -1);
    const tomorrow = addDaysIso(today, 1);

    const { task: task1 } = createWorkTaskTx(appDb, seeded.owner, {
      title: 'شمارش انبار مرکزی',
      assigneeId: seeded.uWh,
      priority: 'high',
      dueDateIso: yesterday,
    });
    const { task: task2 } = createWorkTaskTx(appDb, seeded.owner, {
      title: 'بازبینی گزارش فروش',
      assigneeId: seeded.uOwner,
      priority: 'medium',
      dueDateIso: today,
    });

    const ownerBrief = getDailyClosingBrief(appDb, seeded.owner, today);
    expect(ownerBrief.dataScope).toBe('full');
    expect(ownerBrief.metrics.salesTodayRial).toBe(0);
    expect(ownerBrief.metrics.totalLiquidRial).toBe(0);
    expect(ownerBrief.metrics.tasksOverdueCount).toBe(1);
    expect(ownerBrief.metrics.tasksOpenCount).toBe(2);
    expect(ownerBrief.tomorrowPriorities.some((p) => p.titleFa === 'شمارش انبار مرکزی')).toBe(true);

    const whBrief = getDailyClosingBrief(appDb, seeded.warehouse, today);
    expect(whBrief.dataScope).toBe('warehouse');
    expect(whBrief.metrics.salesTodayRial).toBeNull();
    expect(whBrief.metrics.purchasesTodayRial).toBeNull();
    expect(whBrief.metrics.totalLiquidRial).toBeNull();
    expect(whBrief.metrics.confirmedInvoicesToday).toBeNull();

    const deferred = performDailyClosingActionTx(appDb, seeded.warehouse, {
      action: 'defer_task_tomorrow',
      dateIso: today,
      taskId: task1.id,
    });
    expect(deferred.brief.metrics.tasksOverdueCount).toBe(0);
    const row1 = appDb.prepare('SELECT due_date_iso FROM work_tasks WHERE id = ?').get(task1.id) as {
      due_date_iso: string;
    };
    expect(row1.due_date_iso).toBe(tomorrow);

    expect(() =>
      performDailyClosingActionTx(appDb, seeded.otherOwner, {
        action: 'defer_task_tomorrow',
        dateIso: today,
        taskId: task1.id,
      })
    ).toThrowError(/یافت نشد/);

    const completed = performDailyClosingActionTx(appDb, seeded.owner, {
      action: 'complete_task',
      dateIso: today,
      taskId: task2.id,
    });
    expect(completed.brief.metrics.tasksCompletedToday).toBe(1);

    const saved = performDailyClosingActionTx(appDb, seeded.owner, {
      action: 'save_closing',
      dateIso: today,
      noteText: 'فردا صبح چک‌های معوق پیگیری شود.',
    });
    expect(saved.brief.savedLog?.noteText).toBe('فردا صبح چک‌های معوق پیگیری شود.');

    const audits = appDb
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE business_id = ? AND target_type IN ('work_task', 'daily_closing')")
      .get(seeded.bizA) as { c: number };
    expect(audits.c).toBeGreaterThanOrEqual(3);
  });

  it('computes Work-Pod SLA clearing analytics with membership scoping and real cycle hours', () => {
    const mem = new DatabaseSync(':memory:');
    runMigrations(mem);
    const s = seedBusinesses(mem, 'sla_mem');
    const yesterday = addDaysIso(todayIsoDate(), -2);
    const createdAt = new Date(Date.now() - 4 * 3_600_000).toISOString();
    const completedAt = new Date().toISOString();

    const ins = mem.prepare(
      `INSERT INTO pod_handoff_items (
        id, pod_id, business_id, kind, title_fa, stage, action_state, priority,
        due_date_iso, created_by_user_id, trace_json, low_confidence_fields_json,
        status_history_json, created_at_jalali, updated_at_jalali, created_at, updated_at, completed_at_iso
      ) VALUES (?, ?, ?, 'task', ?, ?, ?, 'medium', ?, ?, '{}', '[]', '[]', '۱۴۰۵/۰۹/۲۹', '۱۴۰۵/۰۹/۲۹', ?, ?, ?)`
    );
    ins.run('h1', s.podOps, s.bizA, 'تحویل ۱', 'in_review', 'in_review', yesterday, s.uOwner, createdAt, createdAt, null);
    ins.run('h2', s.podOps, s.bizA, 'تحویل ۲', 'in_review', 'waiting', yesterday, s.uOwner, createdAt, createdAt, null);
    ins.run('h3', s.podOps, s.bizA, 'تحویل ۳', 'posted', 'completed', yesterday, s.uOwner, createdAt, completedAt, completedAt);
    ins.run('h4', s.podFin, s.bizA, 'فاکتور فروش', 'awaiting_approval', 'sent', addDaysIso(todayIsoDate(), 2), s.uOwner, createdAt, createdAt, null);

    const ownerMetrics = getPodSlaClearingMetrics(mem, s.owner);
    expect(ownerMetrics.pods).toHaveLength(2);
    expect(ownerMetrics.totalOpen).toBe(3);
    expect(ownerMetrics.totalOverdue).toBe(2);
    expect(ownerMetrics.totalCompleted).toBe(1);

    const opsPod = ownerMetrics.pods.find((p) => p.podId === s.podOps)!;
    expect(opsPod.status).toBe('congested');
    expect(opsPod.topBottleneckStage).toBe('in_review');
    expect(opsPod.avgCycleHours).toBeGreaterThanOrEqual(3.8);
    expect(opsPod.avgCycleHours).toBeLessThanOrEqual(4.2);

    const whMetrics = getPodSlaClearingMetrics(mem, s.warehouse);
    expect(whMetrics.pods.map((p) => p.podId)).toEqual([s.podOps]);

    const salesMetrics = getPodSlaClearingMetrics(mem, s.sales);
    expect(salesMetrics.pods.map((p) => p.podId)).toEqual([s.podFin]);
  });
});

describe('Phase 2D Experience OS HTTP Endpoints', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let ownerJti = '';
  const createdBizId = `biz_exp_http_${Date.now()}`;
  const createdUserId = `u_exp_http_${Date.now()}`;

  beforeAll(async () => {
    initDatabase();
    setSessionDatabase(appDb);
    const now = new Date().toISOString();

    appDb
      .prepare(
        `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
         VALUES (?, 'کسب‌وکار تست تجربه', 'general', 'مالک تست', '{"currencyDisplay":"toman","language":"fa"}', 0, ?)`
      )
      .run(createdBizId, now);
    appDb
      .prepare(
        `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
         VALUES (?, ?, 'مالک تست', ?, 'hash', 'owner', ?)`
      )
      .run(createdUserId, createdBizId, `${createdUserId}@test.local`, now);

    const issued = createPersistedSessionToken(
      appDb,
      {
        userId: createdUserId,
        businessId: createdBizId,
        name: 'مالک تست',
        role: 'owner',
      },
      { deviceLabel: 'vitest' }
    );
    ownerToken = issued.token;
    ownerJti = issued.jti;

    const app = express();
    app.use(express.json());
    registerExperienceOsRoutes(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (ownerJti) {
      revokeSessionByJti(appDb, ownerJti);
    }
    cleanupBusinesses(appDb, [createdBizId]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('requires authentication on all /api/experience/* endpoints', async () => {
    for (const path of [
      '/api/experience/onboarding',
      '/api/experience/daily-closing',
      '/api/experience/pod-sla',
    ]) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(401);
    }
  });

  it('returns 200 JSON for authenticated owner on onboarding, daily-closing, and pod-sla', async () => {
    const headers = { Authorization: `Bearer ${ownerToken}` };

    const obRes = await fetch(`${baseUrl}/api/experience/onboarding`, { headers });
    expect(obRes.status).toBe(200);
    const ob = (await obRes.json()) as { totalCount: number; canEdit: boolean };
    expect(ob.totalCount).toBe(6);
    expect(ob.canEdit).toBe(true);

    const dcRes = await fetch(`${baseUrl}/api/experience/daily-closing`, { headers });
    expect(dcRes.status).toBe(200);
    const dc = (await dcRes.json()) as { dataScope: string; metrics: { openRisksCount: number } };
    expect(dc.dataScope).toBe('full');
    expect(typeof dc.metrics.openRisksCount).toBe('number');

    const slaRes = await fetch(`${baseUrl}/api/experience/pod-sla`, { headers });
    expect(slaRes.status).toBe(200);
    const sla = (await slaRes.json()) as { pods: unknown[] };
    expect(Array.isArray(sla.pods)).toBe(true);
  });
});
