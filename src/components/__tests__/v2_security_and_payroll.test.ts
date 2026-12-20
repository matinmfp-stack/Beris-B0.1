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
import { registerEnterpriseOpsRoutes } from '../../../server/routes/enterpriseOps.ts';
import { resolveEffectiveAuthContext } from '../../../server/services/authorizationService.ts';
import {
  createPayrollRunTx,
  transitionPayrollRunTx,
} from '../../../server/services/osOperationsService.ts';
import {
  buildEffectivePermissionContext,
  evaluateGranularPermission,
  isWarehouseAllowedFailClosed,
  ROLE_PERMISSION_TEMPLATES,
} from '../../engine/authorization.ts';
import {
  evaluateActionPolicy,
  roleIdToUserRole,
  userRoleToRoleId,
} from '../../engine/policies.ts';
import type { UserRole } from '../../engine/types.ts';
import {
  getPermissionsForRole,
  mapEffectiveAuthToNavPermissions,
} from '../../navigation/navigationRegistry.ts';

function setupPayrollMemDb() {
  const mem = new DatabaseSync(':memory:');
  runMigrations(mem);
  const now = new Date().toISOString();

  mem
    .prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES ('biz_v2', 'شرکت تست V2', 'general', 'مالک', '{}', 0, ?)`
    )
    .run(now);

  const insUser = mem.prepare(
    `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
     VALUES (?, 'biz_v2', ?, ?, 'hash', ?, ?)`
  );
  insUser.run('u_owner', 'مالک', 'owner@v2.local', 'owner', now);
  insUser.run('u_acc', 'حسابدار', 'acc@v2.local', 'accountant', now);
  insUser.run('u_hr', 'منابع انسانی', 'hr@v2.local', 'hr', now);
  insUser.run('u_wh_none', 'انباردار بدون انبار', 'wh@v2.local', 'warehouse', now);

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
    ) VALUES (?, 'biz_v2', ?, ?, 1, ?, ?, ?, '[]', 1, NULL, ?, ?)`
  );
  insPol.run('u_owner', 'مالک', 'admin', shift, 100_000_000_000, '[]', 1, now);
  insPol.run('u_acc', 'حسابدار', 'accountant', shift, 50_000_000_000, '[]', 1, now);
  insPol.run('u_hr', 'منابع انسانی', 'hr', shift, 0, '[]', 1, now);
  insPol.run('u_wh_none', 'انباردار بدون انبار', 'warehouse', shift, 0, '[]', 0, now);

  mem
    .prepare(
      `INSERT INTO employees (id, business_id, full_name, role_title, phone, base_salary_rial, advances_rial, hire_date_iso, status, created_at)
       VALUES ('emp_1', 'biz_v2', 'علی رضایی', 'کارشناس فنی', '09121112222', 100000000, 10000000, '2026-01-01', 'active', ?)`
    )
    .run(now);

  return mem;
}

describe('V2.0 Security & Centralized Authorization Architecture', () => {
  it('never escalates HR, medical_plugin, or unknown roles to owner/admin', () => {
    expect(roleIdToUserRole('hr')).toBe('hr');
    expect(roleIdToUserRole('hr')).not.toBe('owner');

    expect(roleIdToUserRole('medical_plugin')).toBe('salesperson');
    expect(roleIdToUserRole('medical_plugin')).not.toBe('owner');

    expect(roleIdToUserRole('restricted')).toBe('restricted');
    expect(userRoleToRoleId('unknown_future_role' as UserRole)).toBe('restricted');
    expect(userRoleToRoleId('unknown_future_role' as UserRole)).not.toBe('admin');
  });

  it('enforces least privilege on accountant, hr, medical_plugin, and restricted templates', () => {
    expect(ROLE_PERMISSION_TEMPLATES.accountant).not.toContain('system.users.manage');
    expect(ROLE_PERMISSION_TEMPLATES.accountant).not.toContain('system.permissions.manage');
    expect(ROLE_PERMISSION_TEMPLATES.accountant).not.toContain('hr.payroll.read');
    expect(ROLE_PERMISSION_TEMPLATES.accountant).not.toContain('hr.payroll.prepare');

    const accNav = getPermissionsForRole('accountant');
    expect(accNav.has('view_policies')).toBe(false);
    expect(accNav.has('view_hr_assets')).toBe(false);
    expect(accNav.has('create_sale')).toBe(false);
    expect(accNav.has('view_accounting')).toBe(true);

    const medNav = getPermissionsForRole('medical_plugin');
    expect(medNav.has('view_accounting')).toBe(false);
    expect(medNav.has('view_policies')).toBe(false);

    const hrNav = getPermissionsForRole('hr');
    expect(hrNav.has('view_policies')).toBe(false);
    expect(hrNav.has('view_hr_assets')).toBe(true);
  });

  it('fails closed when warehouse scope is empty or record warehouseId is missing/null', () => {
    expect(isWarehouseAllowedFailClosed('explicit_only', [], 'wh_1')).toBe(false);
    expect(isWarehouseAllowedFailClosed('explicit_only', ['wh_1'], null)).toBe(false);
    expect(isWarehouseAllowedFailClosed('explicit_only', ['wh_1'], '')).toBe(false);
    expect(isWarehouseAllowedFailClosed('explicit_only', ['wh_1'], 'wh_2')).toBe(false);
    expect(isWarehouseAllowedFailClosed('explicit_only', ['wh_1'], 'wh_1')).toBe(true);
    expect(isWarehouseAllowedFailClosed('none', ['wh_1'], 'wh_1')).toBe(false);

    const whCtx = buildEffectivePermissionContext({
      userId: 'u_wh',
      businessId: 'biz_v2',
      baseUserRole: 'warehouse',
      effectiveRoleId: 'warehouse',
      policy: {
        userId: 'u_wh',
        fullName: 'انباردار',
        role: 'warehouse',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '23:59', timezone: 'Asia/Tehran' },
        approvalLimitRial: 0,
        allowedWarehouseIds: [],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        canAccessPayroll: false,
      },
    });
    expect(evaluateGranularPermission(whCtx, 'inventory.item.read', { warehouseId: 'wh_1' }).allowed).toBe(false);
    expect(evaluateGranularPermission(whCtx, 'finance.journal.read').allowed).toBe(false);

    const polRes = evaluateActionPolicy({
      policy: {
        userId: 'u_wh',
        fullName: 'انباردار',
        role: 'warehouse',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '23:59', timezone: 'Asia/Tehran' },
        approvalLimitRial: 1000,
        allowedWarehouseIds: [],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: true,
      },
      warehouseId: 'wh_1',
      isWithinShift: true,
      action: 'create_draft',
    });
    expect(polRes.allowed).toBe(false);
  });

  it('treats medical_plugin as a module entitlement gated by enabledModules', () => {
    const withoutEntitlement = buildEffectivePermissionContext({
      userId: 'u_med',
      businessId: 'biz_v2',
      baseUserRole: 'salesperson',
      effectiveRoleId: 'medical_plugin',
      enabledModules: [],
    });
    expect(withoutEntitlement.permissions).not.toContain('module.medical.use');
    expect(withoutEntitlement.isOwnerOrAdmin).toBe(false);

    const withEntitlement = buildEffectivePermissionContext({
      userId: 'u_med',
      businessId: 'biz_v2',
      baseUserRole: 'salesperson',
      effectiveRoleId: 'medical_plugin',
      enabledModules: ['medical_supplies'],
    });
    expect(withEntitlement.permissions).toContain('module.medical.use');
    expect(withEntitlement.isOwnerOrAdmin).toBe(false);

    const nav = mapEffectiveAuthToNavPermissions(withEntitlement);
    expect(nav.has('view_policies')).toBe(false);
    expect(nav.has('view_accounting')).toBe(false);
  });

  it('posts balanced payroll journal separating gross, tax/insurance liability, advance recovery, and net bank payable + maker-checker', () => {
    const mem = setupPayrollMemDb();
    const accActor = { userId: 'u_acc', businessId: 'biz_v2', name: 'حسابدار', role: 'accountant' as const };
    const hrActor = { userId: 'u_hr', businessId: 'biz_v2', name: 'منابع انسانی', role: 'hr' as const };

    // Accountant prepares a payroll run
    const { payrollRun } = createPayrollRunTx(mem, accActor, {
      periodJalali: '1405/09',
      adjustmentsByEmployee: {
        emp_1: { overtimePayRial: 20_000_000, applyInsuranceEstimate: true },
      },
    });
    transitionPayrollRunTx(mem, hrActor, { runId: payrollRun.id, nextStatus: 'accountant_review' });

    // Maker-checker: accountant CANNOT self-approve the payroll run they created!
    expect(() =>
      transitionPayrollRunTx(mem, accActor, { runId: payrollRun.id, nextStatus: 'approved' })
    ).toThrowError(/تفکیک وظایف/);

    // Owner approves and accountant posts
    const ownerActor = { userId: 'u_owner', businessId: 'biz_v2', name: 'مالک', role: 'owner' as const };
    transitionPayrollRunTx(mem, ownerActor, { runId: payrollRun.id, nextStatus: 'approved' });
    transitionPayrollRunTx(mem, accActor, { runId: payrollRun.id, nextStatus: 'batch_paid' });
    const posted = transitionPayrollRunTx(mem, accActor, { runId: payrollRun.id, nextStatus: 'posted' });

    const lines = posted.journalEntry!.lines;
    const totalDebit = lines.reduce((s, l) => s + l.debitRial, 0);
    const totalCredit = lines.reduce((s, l) => s + l.creditRial, 0);
    expect(totalDebit).toBe(totalCredit);
    expect(totalDebit).toBe(120_000_000); // 100M base + 20M overtime gross

    // Must contain separate lines for tax/insurance liability (2100), advance recovery (1100), and net bank (1020)
    expect(lines.some((l) => l.accountCode === '2100' && l.creditRial === 7_000_000)).toBe(true);
    expect(lines.some((l) => l.accountCode === '1100' && l.creditRial === 10_000_000)).toBe(true);
    expect(lines.some((l) => l.accountCode === '1020' && l.creditRial === 103_000_000)).toBe(true);

    // Effective server context for warehouse user with empty allowedWarehouseIds stays strictly denied
    const whCtx = resolveEffectiveAuthContext(mem, {
      userId: 'u_wh_none',
      businessId: 'biz_v2',
      role: 'warehouse',
    });
    expect(whCtx.scopes.warehouseScope).toBe('explicit_only');
    expect(whCtx.scopes.allowedWarehouseIds).toEqual([]);
  });
});

describe('V2.0 Centralized Authorization HTTP Enforcement', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let ownerJti = '';
  let whToken = '';
  let whJti = '';
  const bizId = `biz_v2_http_${Date.now()}`;
  const ownerId = `u_v2_own_${Date.now()}`;
  const whId = `u_v2_wh_${Date.now()}`;

  beforeAll(async () => {
    initDatabase();
    setSessionDatabase(appDb);
    const now = new Date().toISOString();
    appDb
      .prepare(
        `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
         VALUES (?, 'شرکت HTTP V2', 'general', 'مالک', '{}', 0, ?)`
      )
      .run(bizId, now);
    const insU = appDb.prepare(
      `INSERT INTO users (id, business_id, name, phone_or_email, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, 'hash', ?, ?)`
    );
    insU.run(ownerId, bizId, 'مالک', `${ownerId}@t.local`, 'owner', now);
    insU.run(whId, bizId, 'انباردار', `${whId}@t.local`, 'warehouse', now);

    const oSes = createPersistedSessionToken(appDb, { userId: ownerId, businessId: bizId, name: 'مالک', role: 'owner' });
    ownerToken = oSes.token;
    ownerJti = oSes.jti;

    const wSes = createPersistedSessionToken(appDb, { userId: whId, businessId: bizId, name: 'انباردار', role: 'warehouse' });
    whToken = wSes.token;
    whJti = wSes.jti;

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
    if (ownerJti) revokeSessionByJti(appDb, ownerJti);
    if (whJti) revokeSessionByJti(appDb, whJti);
    appDb.prepare('DELETE FROM user_sessions WHERE business_id = ?').run(bizId);
    appDb.prepare('DELETE FROM users WHERE business_id = ?').run(bizId);
    appDb.prepare('DELETE FROM businesses WHERE id = ?').run(bizId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces 401 unauth, returns server effective permissions, and blocks warehouse user from treasury & org admin with 403', async () => {
    expect((await fetch(`${baseUrl}/api/auth/effective-permissions`)).status).toBe(401);

    const ownRes = await fetch(`${baseUrl}/api/auth/effective-permissions`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(ownRes.status).toBe(200);
    const ownCtx = (await ownRes.json()) as { isOwnerOrAdmin: boolean; permissions: string[] };
    expect(ownCtx.isOwnerOrAdmin).toBe(true);
    expect(ownCtx.permissions).toContain('system.permissions.manage');

    const whTreasury = await fetch(`${baseUrl}/api/enterprise/treasury`, {
      headers: { Authorization: `Bearer ${whToken}` },
    });
    expect(whTreasury.status).toBe(403);

    const whOrg = await fetch(`${baseUrl}/api/enterprise/org/departments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'واحد جعلی', code: 'FAKE' }),
    });
    expect(whOrg.status).toBe(403);
  });
});
