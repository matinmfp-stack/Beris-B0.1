import type { DatabaseSync } from 'node:sqlite';
import { ACCOUNT_NAMES, assertJournalBalanced } from '../../src/engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import type {
  LifecycleStage,
  PayrollLine,
  PayrollRun,
  PodHandoffItem,
  RoleId,
  SourceTrace as DocumentSourceTrace,
  UserPolicy,
  WorkPod,
} from '../../src/engine/osContracts.ts';
import {
  buildOcrDocumentDraft,
  buildPodHandoffFromOcr,
  computePayrollRun,
  type ComputePayrollRunInput,
  createDefaultUserPolicy,
  deriveDefaultHandoffStateFromStage,
  deriveStageFromHandoffState,
  evaluateActionPolicy,
  hasPayrollAccess,
  isWithinShiftWindow,
  roleIdToUserRole,
  userRoleToRoleId,
} from '../../src/engine/policies.ts';
import { evaluateSegregationOfDuties } from '../../src/engine/segregationOfDuties.ts';
import type {
  EmployeeRecord,
  JournalEntry,
  OcrReviewItem,
  UserRole,
} from '../../src/engine/types.ts';
import { revokeAllUserSessions } from '../auth.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

const VALID_ROLES = new Set<RoleId>([
  'admin',
  'accountant',
  'buyer',
  'warehouse',
  'sales',
  'hr',
  'medical_plugin',
]);

const VALID_STAGES = new Set<LifecycleStage>([
  'draft',
  'ocr_pending',
  'needs_review',
  'handed_off',
  'approved',
  'posted',
  'disputed',
  'reversed',
]);

const VALID_HANDOFF_KINDS = new Set<PodHandoffItem['kind']>([
  'purchase_invoice',
  'warehouse_receipt',
  'check_notice',
  'price_alert',
  'task',
]);

const PAYROLL_TRANSITIONS: Record<PayrollRun['status'], PayrollRun['status'][]> = {
  draft: ['accountant_review'],
  accountant_review: ['approved', 'draft'],
  approved: ['batch_paid'],
  batch_paid: ['posted'],
  posted: [],
};

export function upsertUserPolicyTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  targetUserId: string,
  patch: Partial<UserPolicy>
): { policy: UserPolicy } {
  return runInTransaction(db, () => {
    const userRow = db
      .prepare('SELECT id, business_id, name, role FROM users WHERE id = ? AND business_id = ?')
      .get(targetUserId, actor.businessId) as
      | { id: string; business_id: string; name: string; role: UserRole }
      | undefined;

    if (!userRow) {
      throw new HttpServiceError(404, 'کاربر مورد نظر در این کسب‌وکار یافت نشد.');
    }

    const whIds = (
      db.prepare('SELECT id FROM warehouses WHERE business_id = ?').all(actor.businessId) as Array<{ id: string }>
    ).map((w) => w.id);

    const existing = loadUserPolicyRow(db, actor.businessId, targetUserId) ?? createDefaultUserPolicy(userRow, whIds);

    const nextRole: RoleId = patch.role && VALID_ROLES.has(patch.role) ? patch.role : existing.role;
    const nextShift = patch.shift
      ? {
          daysOfWeek: Array.isArray(patch.shift.daysOfWeek)
            ? patch.shift.daysOfWeek
                .map((d) => Math.trunc(Number(d)))
                .filter((d) => d >= 0 && d <= 6)
            : existing.shift.daysOfWeek,
          startTime:
            typeof patch.shift.startTime === 'string' && /^\d{2}:\d{2}$/.test(patch.shift.startTime)
              ? patch.shift.startTime
              : existing.shift.startTime,
          endTime:
            typeof patch.shift.endTime === 'string' && /^\d{2}:\d{2}$/.test(patch.shift.endTime)
              ? patch.shift.endTime
              : existing.shift.endTime,
          timezone: 'Asia/Tehran' as const,
        }
      : existing.shift;

    const approvalLimitRial =
      typeof patch.approvalLimitRial === 'number' &&
      Number.isSafeInteger(patch.approvalLimitRial) &&
      patch.approvalLimitRial >= 0
        ? patch.approvalLimitRial
        : existing.approvalLimitRial;

    const secondApproverRial =
      patch.requiresSecondApproverAboveRial === undefined
        ? existing.requiresSecondApproverAboveRial
        : patch.requiresSecondApproverAboveRial === null
          ? undefined
          : Math.max(0, Math.trunc(Number(patch.requiresSecondApproverAboveRial)));

    const commissionRatePct =
      patch.commissionRatePct === undefined
        ? existing.commissionRatePct
        : patch.commissionRatePct === null
          ? undefined
          : Math.max(0, Math.min(100, Number(patch.commissionRatePct)));

    const monthlyTargetRial =
      patch.monthlyTargetRial === undefined
        ? existing.monthlyTargetRial
        : patch.monthlyTargetRial === null
          ? undefined
          : Math.max(0, Math.trunc(Number(patch.monthlyTargetRial)));

    const nextPolicy: UserPolicy = {
      userId: userRow.id,
      fullName: typeof patch.fullName === 'string' && patch.fullName.trim() ? patch.fullName.trim() : userRow.name,
      role: nextRole,
      active: typeof patch.active === 'boolean' ? patch.active : existing.active,
      shift: nextShift,
      approvalLimitRial,
      allowedWarehouseIds: Array.isArray(patch.allowedWarehouseIds)
        ? patch.allowedWarehouseIds.map((x) => String(x)).filter(Boolean)
        : existing.allowedWarehouseIds,
      allowedCustomerGroupIds: Array.isArray(patch.allowedCustomerGroupIds)
        ? patch.allowedCustomerGroupIds.map((x) => String(x)).filter(Boolean)
        : existing.allowedCustomerGroupIds,
      commissionRatePct,
      monthlyTargetRial,
      canOverrideAfterHours:
        typeof patch.canOverrideAfterHours === 'boolean'
          ? patch.canOverrideAfterHours
          : existing.canOverrideAfterHours,
      requiresSecondApproverAboveRial: secondApproverRial,
      canAccessPayroll:
        nextRole === 'admin' || nextRole === 'hr'
          ? true
          : typeof patch.canAccessPayroll === 'boolean'
            ? patch.canAccessPayroll
            : existing.canAccessPayroll === true,
    };

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_policies (
        user_id, business_id, full_name, role, active, shift_json,
        approval_limit_rial, allowed_warehouse_ids_json, allowed_customer_group_ids_json,
        commission_rate_pct, monthly_target_rial, can_override_after_hours,
        requires_second_approver_above_rial, can_access_payroll, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, user_id) DO UPDATE SET
        full_name = excluded.full_name,
        role = excluded.role,
        active = excluded.active,
        shift_json = excluded.shift_json,
        approval_limit_rial = excluded.approval_limit_rial,
        allowed_warehouse_ids_json = excluded.allowed_warehouse_ids_json,
        allowed_customer_group_ids_json = excluded.allowed_customer_group_ids_json,
        commission_rate_pct = excluded.commission_rate_pct,
        monthly_target_rial = excluded.monthly_target_rial,
        can_override_after_hours = excluded.can_override_after_hours,
        requires_second_approver_above_rial = excluded.requires_second_approver_above_rial,
        can_access_payroll = excluded.can_access_payroll,
        updated_at = excluded.updated_at`
    ).run(
      nextPolicy.userId,
      actor.businessId,
      nextPolicy.fullName,
      nextPolicy.role,
      nextPolicy.active ? 1 : 0,
      JSON.stringify(nextPolicy.shift),
      nextPolicy.approvalLimitRial,
      JSON.stringify(nextPolicy.allowedWarehouseIds),
      JSON.stringify(nextPolicy.allowedCustomerGroupIds),
      nextPolicy.commissionRatePct ?? null,
      nextPolicy.monthlyTargetRial ?? null,
      nextPolicy.canOverrideAfterHours ? 1 : 0,
      nextPolicy.requiresSecondApproverAboveRial ?? null,
      nextPolicy.canAccessPayroll ? 1 : 0,
      nowIso
    );

    const mappedUserRole = roleIdToUserRole(nextPolicy.role);
    const roleChanged = mappedUserRole !== userRow.role || nextPolicy.role !== existing.role;
    const deactivated = existing.active && !nextPolicy.active;
    const payrollRevoked = existing.canAccessPayroll === true && !nextPolicy.canAccessPayroll;
    if (mappedUserRole !== userRow.role || nextPolicy.fullName !== userRow.name) {
      db.prepare('UPDATE users SET role = ?, name = ? WHERE id = ? AND business_id = ?').run(
        mappedUserRole,
        nextPolicy.fullName,
        userRow.id,
        actor.businessId
      );
    }
    if (roleChanged || deactivated || payrollRevoked) {
      revokeAllUserSessions(db, userRow.id, actor.businessId);
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'به‌روزرسانی سیاست دسترسی کاربر',
      targetType: 'user_policy',
      targetId: nextPolicy.userId,
      summary: `تنظیم سیاست «${nextPolicy.fullName}» (نقش: ${nextPolicy.role}، سقف: ${formatToman(nextPolicy.approvalLimitRial)})`,
      beforeJson: JSON.stringify(existing),
      afterJson: JSON.stringify(nextPolicy),
    });

    return { policy: nextPolicy };
  });
}

export function createWorkPodTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    nameFa: string;
    memberUserIds?: string[];
    allowedKinds?: PodHandoffItem['kind'][];
    autoDraftForTargetRole?: boolean;
  }
): { pod: WorkPod } {
  return runInTransaction(db, () => {
    const cleanName = String(params.nameFa || '').trim();
    if (cleanName.length < 2) {
      throw new HttpServiceError(400, 'نام غرفه کاری حداقل باید ۲ کاراکتر باشد.');
    }
    const memberUserIds =
      Array.isArray(params.memberUserIds) && params.memberUserIds.length > 0
        ? Array.from(new Set(params.memberUserIds.map(String).filter(Boolean)))
        : [actor.userId];
    const allowedKinds =
      Array.isArray(params.allowedKinds) && params.allowedKinds.length > 0
        ? params.allowedKinds.filter((k): k is PodHandoffItem['kind'] => VALID_HANDOFF_KINDS.has(k))
        : (['purchase_invoice', 'warehouse_receipt', 'check_notice', 'price_alert', 'task'] as PodHandoffItem['kind'][]);
    const autoDraft = params.autoDraftForTargetRole !== false;

    const id = `pod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO work_pods (
        id, business_id, name_fa, member_user_ids_json, allowed_kinds_json,
        auto_draft_for_target_role, pinned_notes_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)`
    ).run(
      id,
      actor.businessId,
      cleanName.slice(0, 80),
      JSON.stringify(memberUserIds),
      JSON.stringify(allowedKinds),
      autoDraft ? 1 : 0,
      nowIso,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد غرفه همکاری',
      targetType: 'work_pod',
      targetId: id,
      summary: `غرفه «${cleanName}» ساخته شد`,
    });

    return {
      pod: {
        id,
        nameFa: cleanName,
        memberUserIds,
        allowedKinds,
        autoDraftForTargetRole: autoDraft,
        pinnedNotes: [],
        items: [],
      },
    };
  });
}

export function createPodHandoffTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    podId: string;
    kind: PodHandoffItem['kind'];
    titleFa: string;
    assignedToUserId?: string;
    amountRial?: number;
    lowConfidenceFields?: string[];
    stage?: LifecycleStage;
    sourceId?: string;
    sourceType?: DocumentSourceTrace['sourceType'];
  }
): { item: PodHandoffItem } {
  return runInTransaction(db, () => {
    const pod = db
      .prepare('SELECT id, name_fa, member_user_ids_json FROM work_pods WHERE id = ? AND business_id = ?')
      .get(params.podId, actor.businessId) as
      | { id: string; name_fa: string; member_user_ids_json: string }
      | undefined;
    if (!pod) {
      throw new HttpServiceError(404, 'غرفه کاری یافت نشد.');
    }

    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    if (actorPolicy && !actorPolicy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }
    const actorRoleId = actorPolicy?.role ?? userRoleToRoleId(actor.role);
    const members = JSON.parse(pod.member_user_ids_json) as string[];
    if (actorRoleId !== 'admin' && actorRoleId !== 'accountant' && !members.includes(actor.userId)) {
      throw new HttpServiceError(403, 'شما عضو این غرفه همکاری نیستید.');
    }

    const titleFa = String(params.titleFa || '').trim();
    if (titleFa.length < 2) {
      throw new HttpServiceError(400, 'عنوان ارجاع بین‌نقشی الزامی است.');
    }
    if (!VALID_HANDOFF_KINDS.has(params.kind)) {
      throw new HttpServiceError(400, 'نوع ارجاع معتبر نیست.');
    }

    const assignedToUserId =
      typeof params.assignedToUserId === 'string' && params.assignedToUserId.trim()
        ? params.assignedToUserId.trim()
        : undefined;
    if (assignedToUserId) {
      const targetUser = db
        .prepare('SELECT id FROM users WHERE id = ? AND business_id = ?')
        .get(assignedToUserId, actor.businessId);
      if (!targetUser) {
        throw new HttpServiceError(400, 'کاربر مقصد در این کسب‌وکار یافت نشد.');
      }
    }

    const requestedStage: LifecycleStage =
      params.stage && VALID_STAGES.has(params.stage) ? params.stage : 'handed_off';
    const canonicalState = deriveDefaultHandoffStateFromStage(requestedStage);
    const stage: LifecycleStage = deriveStageFromHandoffState(canonicalState);
    const amountRial =
      typeof params.amountRial === 'number' && Number.isSafeInteger(params.amountRial) && params.amountRial >= 0
        ? params.amountRial
        : undefined;
    const lowConfidenceFields = Array.isArray(params.lowConfidenceFields)
      ? params.lowConfidenceFields.map(String).filter(Boolean)
      : [];

    const id = `hoff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const todayJalali = jalaliDateLabel(todayIsoDate());
    const trace: DocumentSourceTrace = {
      sourceType: params.sourceType ?? 'pod_handoff',
      sourceId: params.sourceId ?? id,
      confidence: 1,
      extractedAtJalali: todayJalali,
      editedByUserId: actor.userId,
    };

    const initialHistory = [
      {
        atIso: nowIso,
        actorId: actor.userId,
        actorName: actor.name,
        action: 'ایجاد تحویل کار',
        toState: canonicalState,
      },
    ];

    db.prepare(
      `INSERT INTO pod_handoff_items (
        id, pod_id, business_id, kind, title_fa, stage, action_state, status_history_json,
        created_by_user_id, assigned_to_user_id,
        amount_rial, trace_json, low_confidence_fields_json, created_at_jalali, updated_at_jalali, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      pod.id,
      actor.businessId,
      params.kind,
      titleFa.slice(0, 140),
      stage,
      canonicalState,
      JSON.stringify(initialHistory),
      actor.userId,
      assignedToUserId ?? null,
      amountRial ?? null,
      JSON.stringify(trace),
      JSON.stringify(lowConfidenceFields),
      todayJalali,
      todayJalali,
      nowIso,
      nowIso
    );

    db.prepare('UPDATE work_pods SET updated_at = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      pod.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ارجاع کار در غرفه همکاری',
      targetType: 'pod_handoff',
      targetId: id,
      summary: `ارجاع «${titleFa}» در «${pod.name_fa}»`,
    });

    return {
      item: {
        id,
        podId: pod.id,
        kind: params.kind,
        titleFa,
        stage,
        createdByUserId: actor.userId,
        assignedToUserId,
        amountRial,
        trace,
        lowConfidenceFields,
        createdAtJalali: todayJalali,
        updatedAtJalali: todayJalali,
      },
    };
  });
}

const HANDOFF_STAGE_TRANSITIONS: Record<LifecycleStage, LifecycleStage[]> = {
  draft: ['ocr_pending', 'needs_review', 'handed_off', 'reversed'],
  ocr_pending: ['needs_review', 'handed_off', 'reversed'],
  needs_review: ['handed_off', 'approved', 'disputed', 'reversed'],
  handed_off: ['approved', 'needs_review', 'disputed', 'reversed'],
  approved: ['posted', 'needs_review', 'disputed'],
  posted: [],
  disputed: ['needs_review', 'handed_off', 'reversed'],
  reversed: [],
};

/**
 * Legacy internal helper retained strictly for controlled server-side transitions.
 * Public route PATCH /api/os/handoffs/:itemId/stage is deprecated (410 Gone);
 * use actOnHandoffTx via POST /api/work-center/handoffs/:id/:op instead.
 */
export function transitionHandoffStageTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { itemId: string; nextStage: LifecycleStage }
): { item: PodHandoffItem } {
  return runInTransaction(db, () => {
    if (!VALID_STAGES.has(params.nextStage)) {
      throw new HttpServiceError(400, 'وضعیت چرخه کار معتبر نیست.');
    }

    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    if (actorPolicy && !actorPolicy.active) {
      throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
    }
    const actorRoleId = actorPolicy?.role ?? userRoleToRoleId(actor.role);

    const row = db
      .prepare('SELECT * FROM pod_handoff_items WHERE id = ? AND business_id = ?')
      .get(params.itemId, actor.businessId) as
      | {
          id: string;
          pod_id: string;
          kind: PodHandoffItem['kind'];
          title_fa: string;
          stage: LifecycleStage;
          action_state?: string;
          created_by_user_id: string;
          assigned_to_user_id: string | null;
          amount_rial: number | null;
          trace_json: string;
          low_confidence_fields_json: string;
          created_at_jalali: string;
        }
      | undefined;

    if (!row) {
      throw new HttpServiceError(404, 'مورد ارجاع یافت نشد.');
    }

    const podRow = db
      .prepare('SELECT member_user_ids_json FROM work_pods WHERE id = ? AND business_id = ?')
      .get(row.pod_id, actor.businessId) as { member_user_ids_json: string } | undefined;
    const members: string[] = podRow ? JSON.parse(podRow.member_user_ids_json) : [];
    const isAuthorizedMember =
      actorRoleId === 'admin' ||
      actorRoleId === 'accountant' ||
      row.created_by_user_id === actor.userId ||
      row.assigned_to_user_id === actor.userId ||
      members.includes(actor.userId);
    if (!isAuthorizedMember) {
      throw new HttpServiceError(403, 'شما مجاز به تغییر وضعیت این ارجاع نیستید.');
    }

    const allowedNext = HANDOFF_STAGE_TRANSITIONS[row.stage] ?? [];
    if (params.nextStage !== row.stage && !allowedNext.includes(params.nextStage)) {
      throw new HttpServiceError(
        409,
        `تغییر وضعیت ارجاع از «${row.stage}» به «${params.nextStage}» مجاز نیست.`
      );
    }

    if ((params.nextStage === 'approved' || params.nextStage === 'posted') && actorPolicy) {
      const evalCheck = evaluateActionPolicy({
        policy: actorPolicy,
        amountRial: row.amount_rial ?? 0,
        isWithinShift: isWithinShiftWindow(actorPolicy.shift),
        action: 'approve_posting',
      });
      if (!evalCheck.allowed) {
        throw new HttpServiceError(403, evalCheck.reasonFa || 'خارج از سقف تأیید مجاز.');
      }
    }

    const nextCanonicalState = deriveDefaultHandoffStateFromStage(params.nextStage);
    const derivedStage = deriveStageFromHandoffState(nextCanonicalState);
    const nowIso = new Date().toISOString();
    const updatedJalali = jalaliDateLabel(todayIsoDate());
    db.prepare(
      'UPDATE pod_handoff_items SET stage = ?, action_state = ?, updated_at_jalali = ?, updated_at = ? WHERE id = ? AND business_id = ?'
    ).run(derivedStage, nextCanonicalState, updatedJalali, nowIso, row.id, actor.businessId);
    db.prepare('UPDATE work_pods SET updated_at = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      row.pod_id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تغییر وضعیت ارجاع غرفه',
      targetType: 'pod_handoff',
      targetId: row.id,
      summary: `تغییر وضعیت «${row.title_fa}» از ${row.stage} به ${derivedStage}`,
      beforeJson: JSON.stringify({ stage: row.stage, actionState: row.action_state }),
      afterJson: JSON.stringify({ stage: derivedStage, actionState: nextCanonicalState }),
    });

    return {
      item: {
        id: row.id,
        podId: row.pod_id,
        kind: row.kind,
        titleFa: row.title_fa,
        stage: derivedStage,
        createdByUserId: row.created_by_user_id,
        assignedToUserId: row.assigned_to_user_id ?? undefined,
        amountRial: row.amount_rial ?? undefined,
        trace: JSON.parse(row.trace_json) as DocumentSourceTrace,
        lowConfidenceFields: JSON.parse(row.low_confidence_fields_json) as string[],
        createdAtJalali: row.created_at_jalali,
        updatedAtJalali: updatedJalali,
      },
    };
  });
}

export function addPodPinnedNoteTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { podId: string; noteFa: string }
): { pinnedNotes: string[] } {
  return runInTransaction(db, () => {
    const clean = String(params.noteFa || '').trim();
    if (clean.length < 2) {
      throw new HttpServiceError(400, 'متن یادداشت سنجاق‌شده الزامی است.');
    }
    const row = db
      .prepare('SELECT id, name_fa, pinned_notes_json FROM work_pods WHERE id = ? AND business_id = ?')
      .get(params.podId, actor.businessId) as
      | { id: string; name_fa: string; pinned_notes_json: string }
      | undefined;
    if (!row) {
      throw new HttpServiceError(404, 'غرفه کاری یافت نشد.');
    }

    const notes = JSON.parse(row.pinned_notes_json) as string[];
    const nextNotes = [clean.slice(0, 200), ...notes].slice(0, 12);
    const nowIso = new Date().toISOString();

    db.prepare('UPDATE work_pods SET pinned_notes_json = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
      JSON.stringify(nextNotes),
      nowIso,
      row.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'سنجاق یادداشت در غرفه',
      targetType: 'work_pod',
      targetId: row.id,
      summary: `یادداشت جدید در «${row.name_fa}» ثبت شد`,
    });

    return { pinnedNotes: nextNotes };
  });
}

export function verifyOcrReviewFieldsTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { reviewId: string; fieldKeys: string[] }
): { reviewItem: OcrReviewItem } {
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT data_json, status, verified_fields_json FROM review_queue WHERE id = ? AND business_id = ?')
      .get(params.reviewId, actor.businessId) as
      | { data_json: string; status: OcrReviewItem['status']; verified_fields_json?: string | null }
      | undefined;
    if (!row) {
      throw new HttpServiceError(404, 'آیتم صف بررسی یافت نشد.');
    }

    const item = JSON.parse(row.data_json) as OcrReviewItem;
    const existingKeys = new Set<string>(item.verifiedFields ?? []);
    if (row.verified_fields_json) {
      try {
        const parsed = JSON.parse(row.verified_fields_json);
        if (Array.isArray(parsed)) parsed.forEach((k) => existingKeys.add(String(k)));
      } catch {
        // ignore
      }
    }
    for (const k of params.fieldKeys) {
      if (String(k).trim()) existingKeys.add(String(k).trim());
    }

    const nextKeys = [...existingKeys];
    item.verifiedFields = nextKeys;
    item.status = row.status;

    db.prepare('UPDATE review_queue SET verified_fields_json = ?, data_json = ? WHERE id = ? AND business_id = ?').run(
      JSON.stringify(nextKeys),
      JSON.stringify(item),
      item.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تأیید دستی فیلد OCR',
      targetType: 'review_queue',
      targetId: item.id,
      summary: `تأیید دستی فیلدهای ${nextKeys.join('، ')} برای «${item.title}»`,
    });

    return { reviewItem: item };
  });
}

export function handoffOcrReviewToPodTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { reviewId: string; podId: string; targetWarehouseUserId?: string }
): { item: PodHandoffItem } {
  return runInTransaction(db, () => {
    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    if (actorPolicy) {
      const check = evaluateActionPolicy({
        policy: actorPolicy,
        isWithinShift: isWithinShiftWindow(actorPolicy.shift),
        action: 'handoff_to_pod',
      });
      if (!check.allowed) {
        throw new HttpServiceError(403, check.reasonFa || 'مجوز ارجاع به غرفه همکاری وجود ندارد.');
      }
    }

    const revRow = db
      .prepare('SELECT data_json, status, verified_fields_json FROM review_queue WHERE id = ? AND business_id = ?')
      .get(params.reviewId, actor.businessId) as
      | { data_json: string; status: OcrReviewItem['status']; verified_fields_json?: string | null }
      | undefined;
    if (!revRow) {
      throw new HttpServiceError(404, 'آیتم صف بررسی یافت نشد.');
    }

    const podRow = db
      .prepare('SELECT * FROM work_pods WHERE id = ? AND business_id = ?')
      .get(params.podId, actor.businessId) as
      | {
          id: string;
          name_fa: string;
          member_user_ids_json: string;
          allowed_kinds_json: string;
          auto_draft_for_target_role: number;
          pinned_notes_json: string;
        }
      | undefined;
    if (!podRow) {
      throw new HttpServiceError(404, 'غرفه کاری یافت نشد.');
    }

    const memberUserIds = JSON.parse(podRow.member_user_ids_json) as string[];
    let targetUserId = String(params.targetWarehouseUserId || '').trim();
    if (!targetUserId) {
      const fallbackMember = memberUserIds.find((uid) => uid !== actor.userId) ?? memberUserIds[0] ?? actor.userId;
      targetUserId = fallbackMember;
    }

    const targetUser = db
      .prepare('SELECT id FROM users WHERE id = ? AND business_id = ?')
      .get(targetUserId, actor.businessId) as { id: string } | undefined;
    if (!targetUser) {
      throw new HttpServiceError(400, 'همکار مقصد در این کسب‌وکار یافت نشد.');
    }

    const reviewItem = JSON.parse(revRow.data_json) as OcrReviewItem;
    const verifiedKeys = new Set<string>(reviewItem.verifiedFields ?? []);
    if (revRow.verified_fields_json) {
      try {
        const parsed = JSON.parse(revRow.verified_fields_json);
        if (Array.isArray(parsed)) parsed.forEach((k) => verifiedKeys.add(String(k)));
      } catch {
        // ignore
      }
    }

    const pod: WorkPod = {
      id: podRow.id,
      nameFa: podRow.name_fa,
      memberUserIds,
      allowedKinds: JSON.parse(podRow.allowed_kinds_json) as PodHandoffItem['kind'][],
      autoDraftForTargetRole: podRow.auto_draft_for_target_role === 1,
      pinnedNotes: JSON.parse(podRow.pinned_notes_json) as string[],
      items: [],
    };

    const draft = buildOcrDocumentDraft(reviewItem, [...verifiedKeys]);
    const nowJalali = jalaliDateLabel(todayIsoDate());
    const built = buildPodHandoffFromOcr({
      pod,
      draft,
      buyerUserId: actor.userId,
      targetWarehouseUserId: targetUser.id,
      nowJalali,
    });

    if (!built.ok || !built.item) {
      throw new HttpServiceError(400, built.errorFa || 'برخی فیلدهای OCR نیاز به بررسی دستی دارند.');
    }

    const nowIso = new Date().toISOString();
    const itemId = `hoff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const canonicalState = deriveDefaultHandoffStateFromStage(built.item.stage);
    const derivedStage = deriveStageFromHandoffState(canonicalState);
    const item: PodHandoffItem = { ...built.item, id: itemId, stage: derivedStage };

    db.prepare(
      `INSERT INTO pod_handoff_items (
        id, pod_id, business_id, kind, title_fa, stage, action_state, created_by_user_id, assigned_to_user_id,
        amount_rial, trace_json, low_confidence_fields_json, created_at_jalali, updated_at_jalali, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      item.id,
      item.podId,
      actor.businessId,
      item.kind,
      item.titleFa.slice(0, 140),
      item.stage,
      canonicalState,
      item.createdByUserId,
      item.assignedToUserId ?? null,
      item.amountRial ?? null,
      JSON.stringify(item.trace),
      JSON.stringify(item.lowConfidenceFields),
      item.createdAtJalali,
      item.updatedAtJalali,
      nowIso,
      nowIso
    );

    db.prepare('UPDATE work_pods SET updated_at = ? WHERE id = ? AND business_id = ?').run(
      nowIso,
      pod.id,
      actor.businessId
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ارجاع فاکتور OCR به غرفه همکاری',
      targetType: 'pod_handoff',
      targetId: item.id,
      summary: `ارجاع «${item.titleFa}» به «${pod.nameFa}»`,
    });

    return { item };
  });
}

export function createPayrollRunTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    periodJalali: string;
    adjustmentsByEmployee?: ComputePayrollRunInput['adjustmentsByEmployee'];
  }
): { payrollRun: PayrollRun } {
  return runInTransaction(db, () => {
    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    const actorRoleId = actorPolicy?.role ?? userRoleToRoleId(actor.role);
    if (!hasPayrollAccess(actorRoleId, actorPolicy)) {
      throw new HttpServiceError(403, 'دسترسی به ایجاد لیست حقوق و دستمزد مجاز نیست.');
    }

    const periodJalali = String(params.periodJalali || '').trim();
    if (periodJalali.length < 4) {
      throw new HttpServiceError(400, 'دوره شمسی لیست حقوق (مثلاً ۱۴۰۵/۱۰) الزامی است.');
    }

    const employees = (
      db
        .prepare('SELECT * FROM employees WHERE business_id = ? ORDER BY created_at DESC')
        .all(actor.businessId) as Array<{
        id: string;
        business_id: string;
        full_name: string;
        role_title: string;
        phone: string;
        base_salary_rial: number;
        advances_rial: number;
        hire_date_iso: string;
        status: 'active' | 'inactive';
        created_at: string;
      }>
    ).map(
      (r): EmployeeRecord => ({
        id: r.id,
        businessId: r.business_id,
        fullName: r.full_name,
        roleTitle: r.role_title,
        phone: r.phone,
        baseSalaryRial: r.base_salary_rial,
        advancesRial: r.advances_rial,
        hireDateIso: r.hire_date_iso,
        status: r.status,
        createdAt: r.created_at,
      })
    );

    if (employees.filter((e) => e.status === 'active').length === 0) {
      throw new HttpServiceError(400, 'هیچ پرسنل فعالی برای محاسبه حقوق ثبت نشده است.');
    }

    const id = `pr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const run = computePayrollRun({
      id,
      periodJalali,
      employees,
      adjustmentsByEmployee: params.adjustmentsByEmployee,
    });
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO payroll_runs (
        id, business_id, period_jalali, status, policy_disclaimer_fa, lines_json, journal_entry_id, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      run.id,
      actor.businessId,
      run.periodJalali,
      run.status,
      run.policyDisclaimerFa,
      JSON.stringify(run.lines),
      actor.userId,
      nowIso,
      nowIso
    );

    const totalNet = run.lines.reduce((s, l) => s + l.netPayableRial, 0);
    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد پیش‌نویس حقوق و دستمزد',
      targetType: 'payroll_run',
      targetId: run.id,
      summary: `لیست حقوق ${run.periodJalali} برای ${run.lines.length} نفر به جمع خالص ${formatToman(totalNet)}`,
    });

    return { payrollRun: run };
  });
}

export function transitionPayrollRunTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { runId: string; nextStatus: PayrollRun['status'] }
): { payrollRun: PayrollRun; journalEntry?: JournalEntry } {
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT * FROM payroll_runs WHERE id = ? AND business_id = ?')
      .get(params.runId, actor.businessId) as
      | {
          id: string;
          business_id: string;
          period_jalali: string;
          status: PayrollRun['status'];
          policy_disclaimer_fa: string;
          lines_json: string;
          journal_entry_id: string | null;
          created_by?: string | null;
        }
      | undefined;

    if (!row) {
      throw new HttpServiceError(404, 'لیست حقوق یافت نشد.');
    }

    const allowedNext = PAYROLL_TRANSITIONS[row.status] ?? [];
    if (!allowedNext.includes(params.nextStatus)) {
      throw new HttpServiceError(
        400,
        `تغییر وضعیت از «${row.status}» به «${params.nextStatus}» مجاز نیست.`
      );
    }

    const actorPolicy = loadUserPolicyRow(db, actor.businessId, actor.userId);
    const actorRoleId = actorPolicy?.role ?? userRoleToRoleId(actor.role);
    if (!hasPayrollAccess(actorRoleId, actorPolicy)) {
      throw new HttpServiceError(403, 'دسترسی به عملیات حقوق و دستمزد مجاز نیست.');
    }

    if ((params.nextStatus === 'approved' || params.nextStatus === 'posted') && actor.role !== 'owner' && actor.role !== 'accountant') {
      throw new HttpServiceError(403, 'تأیید و ثبت حسابداری حقوق فقط برای مدیر یا حسابدار مجاز است.');
    }

    // Maker-checker control via canonical Segregation of Duties engine
    if (params.nextStatus === 'approved') {
      const sod = evaluateSegregationOfDuties({
        action: 'payroll.approve',
        creatorUserId: row.created_by,
        actorUserId: actor.userId,
        actorRole: actor.role,
        isOwner: actor.role === 'owner',
      });
      if (!sod.allowed) {
        throw new HttpServiceError(403, sod.reasonFa ?? 'طبق کنترل تفکیک وظایف، تهیه‌کننده لیست حقوق مجاز به تأیید نهایی لیست خودش نیست.');
      }
    }

    const lines = JSON.parse(row.lines_json) as PayrollLine[];
    const nowIso = new Date().toISOString();
    let journalEntryId = row.journal_entry_id ?? undefined;
    let createdJournal: JournalEntry | undefined;

    if (params.nextStatus === 'posted') {
      const totalGross = lines.reduce(
        (s, l) => s + l.baseSalaryRial + l.overtimePayRial + l.commissionRial,
        0
      );
      const totalTaxAndInsurance = lines.reduce((s, l) => s + l.taxAndInsuranceEstimateRial, 0);
      const totalAdvanceAndLoan = lines.reduce(
        (s, l) => s + l.advanceDeductionRial + l.loanDeductionRial,
        0
      );
      const totalNet = lines.reduce((s, l) => s + l.netPayableRial, 0);

      if (totalGross <= 0 || totalNet <= 0) {
        throw new HttpServiceError(400, 'جمع حقوق ناخالص و خالص پرداختی باید بزرگ‌تر از صفر باشد.');
      }

      // Build balanced double-entry payroll lines (Gross Expense vs Liabilities + Deductions + Net Bank)
      const effectiveCredits = totalNet + totalTaxAndInsurance + totalAdvanceAndLoan;
      const journalLines: JournalEntry['lines'] = [
        {
          accountCode: '6100',
          accountName: `${ACCOUNT_NAMES['6100']} (حقوق ناخالص)`,
          debitRial: Math.max(totalGross, effectiveCredits),
          creditRial: 0,
        },
        {
          accountCode: '1020',
          accountName: `${ACCOUNT_NAMES['1020']} (خالص پرداختی حقوق)`,
          debitRial: 0,
          creditRial: totalNet,
        },
      ];
      if (totalTaxAndInsurance > 0) {
        journalLines.push({
          accountCode: '2100',
          accountName: `${ACCOUNT_NAMES['2100']} (بدهی مالیات و بیمه سهم کارمند)`,
          debitRial: 0,
          creditRial: totalTaxAndInsurance,
        });
      }
      if (totalAdvanceAndLoan > 0) {
        journalLines.push({
          accountCode: '1100',
          accountName: `${ACCOUNT_NAMES['1100']} (کسر مساعده و وام پرسنل)`,
          debitRial: 0,
          creditRial: totalAdvanceAndLoan,
        });
      }
      // If rounding/clamping left a residual gap between gross and credit total, record it as payroll payable
      const residualCredit = totalGross - effectiveCredits;
      if (residualCredit > 0) {
        journalLines.push({
          accountCode: '2100',
          accountName: `${ACCOUNT_NAMES['2100']} (سایر تعهدات حقوق)`,
          debitRial: 0,
          creditRial: residualCredit,
        });
      }

      const jId = `jrn_pr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      const journal: JournalEntry = {
        id: jId,
        businessId: actor.businessId,
        dateIso: todayIsoDate(),
        referenceType: 'expense',
        referenceId: row.id,
        description: `ثبت سند کامل حقوق و دستمزد ${row.period_jalali} (ناخالص ${formatToman(totalGross)} / خالص ${formatToman(totalNet)} / کسورات و تعهدات ${formatToman(totalTaxAndInsurance + totalAdvanceAndLoan)})`,
        lines: journalLines,
        createdBy: actor.userId,
        createdAt: nowIso,
      };
      assertJournalBalanced(journal.lines);

      db.prepare(
        `INSERT INTO journal_entries (
          id, business_id, date_iso, reference_type, reference_id, description,
          lines_json, created_by, created_at, is_reversal, reverses_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
      ).run(
        journal.id,
        journal.businessId,
        journal.dateIso,
        journal.referenceType,
        journal.referenceId,
        journal.description,
        JSON.stringify(journal.lines),
        journal.createdBy,
        journal.createdAt
      );
      journalEntryId = journal.id;
      createdJournal = journal;
    }

    db.prepare(
      'UPDATE payroll_runs SET status = ?, journal_entry_id = ?, updated_at = ? WHERE id = ? AND business_id = ?'
    ).run(params.nextStatus, journalEntryId ?? null, nowIso, row.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'به‌روزرسانی وضعیت حقوق و دستمزد',
      targetType: 'payroll_run',
      targetId: row.id,
      summary: `وضعیت لیست حقوق ${row.period_jalali} به «${params.nextStatus}» تغییر یافت`,
      beforeJson: JSON.stringify({ status: row.status }),
      afterJson: JSON.stringify({ status: params.nextStatus, journalEntryId }),
    });

    return {
      payrollRun: {
        id: row.id,
        periodJalali: row.period_jalali,
        status: params.nextStatus,
        policyDisclaimerFa: row.policy_disclaimer_fa,
        lines,
        journalEntryId,
      },
      journalEntry: createdJournal,
    };
  });
}
