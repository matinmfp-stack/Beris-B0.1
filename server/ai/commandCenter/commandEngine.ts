import type { DatabaseSync } from 'node:sqlite';
import { addDaysIso, jalaliDateLabel, todayIsoDate } from '../../../src/engine/jalali.ts';
import { formatToman } from '../../../src/engine/money.ts';
import { toPersianDigits } from '../../../src/engine/persian.ts';
import type { AiMission } from '../../../src/types/workCenter.ts';
import { appendAuditLog, db as defaultDb } from '../../db.ts';
import { HttpServiceError } from '../../services/invoiceLifecycleService.ts';
import { canViewAiMission, listAiMissions } from '../../services/workCenterService.ts';
import { resolveBusinessContext } from './contextResolver.ts';
import { parseCommandIntent } from './intentParser.ts';
import { buildLowStockPurchaseDraftLines, ToolRegistry } from './toolRegistry.ts';
import type {
  ActionPlanStep,
  ActiveUiContext,
  CommandActor,
  CommandCenterExecutionResponse,
  CommandCenterPlanResponse,
  CommandDraftPreview,
  CommandObservabilitySummary,
} from './types.ts';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function recordMetric(
  database: DatabaseSync,
  params: {
    businessId: string;
    missionId?: string | null;
    userId: string;
    eventType: 'plan' | 'read_execute' | 'draft_preview' | 'execute' | 'cancel' | 'fail' | 'injection_blocked';
    intentKind?: string | null;
    providerMode: 'online' | 'local';
    modelId?: string | null;
    toolId?: string | null;
    status: string;
    latencyMs: number;
    injectionBlocked?: boolean;
    approvalDecision?: string | null;
    errorCode?: string | null;
  }
): void {
  database
    .prepare(
      `INSERT INTO ai_command_metrics (
        id, business_id, mission_id, user_id, event_type, intent_kind,
        provider_mode, model_id, tool_id, status, latency_ms,
        injection_blocked, approval_decision, error_code, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      genId('aicm'),
      params.businessId,
      params.missionId ?? null,
      params.userId,
      params.eventType,
      params.intentKind ?? null,
      params.providerMode,
      params.modelId ?? null,
      params.toolId ?? null,
      params.status,
      Math.max(0, Math.round(params.latencyMs)),
      params.injectionBlocked ? 1 : 0,
      params.approvalDecision ?? null,
      params.errorCode ?? null,
      new Date().toISOString()
    );
}

function persistCommandMission(
  database: DatabaseSync,
  params: {
    missionId: string;
    actor: CommandActor;
    title: string;
    goal: string;
    missionType: string;
    status: AiMission['status'];
    commandState: string;
    requiresApproval: boolean;
    authorizedScope: Record<string, unknown>;
    intentJson: Record<string, unknown>;
    planSteps: ActionPlanStep[];
    preview?: CommandDraftPreview;
    executedSteps: AiMission['executedSteps'];
    outputRefs?: AiMission['outputRefs'];
    errorDetails?: string;
    aiUsage: Record<string, unknown>;
    latencyMs: number;
  }
): void {
  const nowIso = new Date().toISOString();
  database
    .prepare(
      `INSERT INTO ai_missions (
        id, business_id, agent_name, mission_type, title, goal,
        initiated_by_user_id, initiated_by_name, authorized_scope_json,
        input_refs_json, planned_actions_json, executed_steps_json,
        status, requires_approval, output_refs_json, error_details,
        retry_count, ai_usage_json, source_automation_id,
        command_intent_json, command_plan_json, command_preview_json,
        command_state, latency_ms, started_at_iso, completed_at_iso, updated_at_iso
      ) VALUES (?, ?, 'Beris AI Command Center', ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.missionId,
      params.actor.businessId,
      params.missionType,
      params.title.slice(0, 140),
      params.goal.slice(0, 500),
      params.actor.userId,
      params.actor.name,
      JSON.stringify(params.authorizedScope),
      JSON.stringify(params.planSteps.map((s) => `${s.titleFa} [${s.toolRef}]`)),
      JSON.stringify(params.executedSteps),
      params.status,
      params.requiresApproval ? 1 : 0,
      JSON.stringify(params.outputRefs ?? []),
      params.errorDetails ?? null,
      JSON.stringify(params.aiUsage),
      JSON.stringify(params.intentJson),
      JSON.stringify(params.planSteps),
      params.preview ? JSON.stringify(params.preview) : null,
      params.commandState,
      Math.max(0, Math.round(params.latencyMs)),
      nowIso,
      params.status === 'completed' || params.status === 'failed' || params.status === 'cancelled' ? nowIso : null,
      nowIso
    );
}

/**
 * Pipeline: Understand Intent → Resolve Context → Permission Check → Build Plan →
 * Validate → Execute Read (Level 0) OR Persist Draft Mission for Explicit Approval (Level 3).
 */
export async function planAiCommand(
  database: DatabaseSync,
  actor: CommandActor,
  input: {
    commandText: string;
    uiContext?: ActiveUiContext;
    providerMode?: 'gemini' | 'local';
  }
): Promise<CommandCenterPlanResponse> {
  const startedAt = Date.now();
  const rawText = String(input.commandText ?? '').trim();
  if (rawText.length < 2) {
    throw new HttpServiceError(400, 'متن دستور حداقل باید ۲ کاراکتر باشد.');
  }

  const registry = new ToolRegistry(database);
  const { ctx, policy } = resolveBusinessContext(database, actor, input.uiContext);
  const parsed = await parseCommandIntent(rawText, ctx, { providerMode: input.providerMode });
  const { intent, providerMode, modelId, fallbackUsed } = parsed;
  const warnings: string[] = [];

  if (!ctx.policyActive) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است و اجازه اجرای فرمان را ندارید.');
  }

  if (intent.secondaryIntents.length > 0) {
    warnings.push('بیش از یک قصد در دستور شما تشخیص داده شد؛ فعلاً اولین اقدام اصلی برنامه‌ریزی شده است.');
  }

  // Blocked injection
  if (intent.intentKind === 'blocked_injection') {
    const latencyMs = Date.now() - startedAt;
    recordMetric(database, {
      businessId: actor.businessId,
      userId: actor.userId,
      eventType: 'injection_blocked',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      status: 'blocked',
      latencyMs,
      injectionBlocked: true,
      errorCode: 'PROMPT_INJECTION_BLOCKED',
    });
    appendAuditLog({
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'مسدودسازی تزریق دستور در مرکز فرمان AI',
      targetType: 'ai_command',
      targetId: actor.userId,
      summary: intent.injectionReason ?? 'تلاش مشکوک مسدود شد.',
    });
    return {
      missionId: null,
      state: 'failed',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [],
      replyFa: intent.clarifyingQuestion ?? 'درخواست شما به دلیل قوانین امنیتی مسدود شد.',
      requiresApproval: false,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // Blocked prohibited Level 4
  if (intent.intentKind === 'blocked_prohibited') {
    const latencyMs = Date.now() - startedAt;
    recordMetric(database, {
      businessId: actor.businessId,
      userId: actor.userId,
      eventType: 'fail',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      status: 'prohibited',
      latencyMs,
      errorCode: 'LEVEL_4_PROHIBITED',
    });
    return {
      missionId: null,
      state: 'failed',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [],
      replyFa: intent.clarifyingQuestion ?? 'این عملیات در سطح ممنوعه (سطح ۴) قرار دارد.',
      requiresApproval: false,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // Ambiguous / Out of scope
  if (intent.intentKind === 'ambiguous' || intent.intentKind === 'out_of_scope') {
    const latencyMs = Date.now() - startedAt;
    recordMetric(database, {
      businessId: actor.businessId,
      userId: actor.userId,
      eventType: 'plan',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      status: 'need_clarification',
      latencyMs,
    });
    return {
      missionId: null,
      state: 'need_clarification',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [],
      clarifyingQuestion: intent.clarifyingQuestion,
      replyFa: intent.clarifyingQuestion ?? 'لطفاً درخواست خود را دقیق‌تر مشخص کنید.',
      requiresApproval: false,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // =========================================================
  // CASE 1: BUSINESS SEARCH (Level 0 — Read Only, Execute Immediately)
  // =========================================================
  if (intent.intentKind === 'business_search') {
    const toolMap: Record<NonNullable<typeof intent.searchSubKind>, { id: string; input: Record<string, unknown> }> = {
      customers: { id: 'search_customers', input: { query: intent.entities.partyName ?? intent.entities.query ?? '' } },
      products: { id: 'search_products', input: { query: intent.entities.query ?? '', warehouseId: intent.entities.warehouseId } },
      inventory_low: { id: 'get_inventory_status', input: { warehouseId: intent.entities.warehouseId } },
      unpaid_invoices: { id: 'get_unpaid_invoices', input: { partyId: intent.entities.partyId } },
      checks_due: {
        id: 'get_checks_due',
        input: {
          rangeStartIso: intent.entities.dateRangeStartIso ?? todayIsoDate(),
          rangeEndIso: intent.entities.dateRangeEndIso ?? addDaysIso(todayIsoDate(), 7),
        },
      },
      receivables: { id: 'get_receivables_summary', input: { partyId: intent.entities.partyId } },
      pending_approvals: { id: 'get_pending_approvals', input: {} },
      business_summary: { id: 'get_business_summary', input: {} },
    };

    const pick = toolMap[intent.searchSubKind ?? 'business_summary'];
    const spec = registry.get(pick.id)!;
    const perm = spec.scopeResolver(ctx, pick.input);
    const step: ActionPlanStep = {
      stepId: 'step_read_1',
      operation: 'read',
      toolRef: spec.id,
      titleFa: spec.nameFa,
      input: pick.input,
      status: perm.allowed ? 'running' : 'blocked',
      permissionCheck: {
        allowed: perm.allowed,
        reasonFa: perm.reasonFa,
        requiredPermission: spec.requiredPermission,
      },
      riskLevel: 0,
      dependencies: [],
      errorHandling: 'در صورت نبود مجوز، بدون افشای داده متوقف می‌شود.',
    };

    if (!perm.allowed) {
      const latencyMs = Date.now() - startedAt;
      recordMetric(database, {
        businessId: actor.businessId,
        userId: actor.userId,
        eventType: 'fail',
        intentKind: intent.intentKind,
        providerMode,
        modelId,
        toolId: spec.id,
        status: 'permission_denied',
        latencyMs,
        errorCode: 'FORBIDDEN_SCOPE',
      });
      return {
        missionId: null,
        state: 'failed',
        intent,
        contextSummary: {
          businessName: ctx.businessName,
          effectiveRole: ctx.effectiveRole,
          allowedWarehousesCount: ctx.warehousesSummary.length,
          activeUiWorkspace: ctx.uiContext.activeWorkspace,
        },
        plan: [step],
        replyFa: perm.reasonFa,
        requiresApproval: false,
        providerMode,
        modelId,
        latencyMs,
        fallbackUsed,
        warnings,
      };
    }

    const runRes = registry.runTool({
      toolId: spec.id,
      input: pick.input,
      ctx,
      actor,
      policy,
      explicitlyApproved: true,
    });
    step.status = 'completed';
    step.output = runRes.output;
    const latencyMs = Date.now() - startedAt;
    const missionId = genId('msn');
    persistCommandMission(database, {
      missionId,
      actor,
      title: spec.nameFa,
      goal: intent.sanitizedText,
      missionType: 'command_read',
      status: 'completed',
      commandState: 'completed',
      requiresApproval: false,
      authorizedScope: { role: ctx.effectiveRole, readOnly: true, sensitivity: 'normal' },
      intentJson: intent as unknown as Record<string, unknown>,
      planSteps: [step],
      executedSteps: [{ label: spec.nameFa, status: 'done', atIso: new Date().toISOString(), note: runRes.summaryFa }],
      outputRefs: [{ type: 'search_result', id: missionId, label: runRes.summaryFa }],
      aiUsage: { provider: providerMode, model: modelId, fallbackUsed },
      latencyMs,
    });
    recordMetric(database, {
      businessId: actor.businessId,
      missionId,
      userId: actor.userId,
      eventType: 'read_execute',
      intentKind: `${intent.intentKind}:${intent.searchSubKind ?? 'summary'}`,
      providerMode,
      modelId,
      toolId: spec.id,
      status: 'completed',
      latencyMs,
    });

    return {
      missionId,
      state: 'completed',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [step],
      readResult: {
        toolId: spec.id,
        titleFa: spec.nameFa,
        summaryFa: runRes.summaryFa,
        data: runRes.output,
      },
      replyFa: runRes.summaryFa,
      requiresApproval: false,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // =========================================================
  // CASE 2: CREATE TASK (Level 3 — Preview & Explicit Approval Required)
  // =========================================================
  if (intent.intentKind === 'create_task') {
    const draftPayload: Record<string, unknown> = {
      title: intent.entities.title || 'وظیفه جدید',
      description: intent.entities.description || '',
      assigneeId: intent.entities.assigneeId || actor.userId,
      podId: intent.entities.podId || '',
      priority: intent.entities.priority || 'medium',
      dueDateIso: intent.entities.dueDateIso || '',
      scopeWarehouseId: intent.entities.warehouseId || '',
      sensitive: Boolean(intent.entities.sensitive),
    };
    const draftSpec = registry.get('create_task_draft')!;
    const execSpec = registry.get('submit_work_task')!;
    const perm = execSpec.scopeResolver(ctx, draftPayload);

    const stepDraft: ActionPlanStep = {
      stepId: 'step_task_draft',
      operation: 'draft',
      toolRef: draftSpec.id,
      titleFa: draftSpec.nameFa,
      input: draftPayload,
      status: perm.allowed ? 'completed' : 'blocked',
      permissionCheck: {
        allowed: perm.allowed,
        reasonFa: perm.reasonFa,
        requiredPermission: draftSpec.requiredPermission,
      },
      riskLevel: 1,
      dependencies: [],
      errorHandling: 'در صورت نبود مجوز یا عنوان ناقص، پیش‌نویس متوقف می‌شود.',
    };

    const stepExec: ActionPlanStep = {
      stepId: 'step_task_submit',
      operation: 'execute',
      toolRef: execSpec.id,
      titleFa: execSpec.nameFa,
      input: draftPayload,
      status: perm.allowed ? 'awaiting_approval' : 'blocked',
      permissionCheck: {
        allowed: perm.allowed,
        reasonFa: perm.reasonFa,
        requiredPermission: execSpec.requiredPermission,
      },
      riskLevel: 3,
      dependencies: ['step_task_draft'],
      errorHandling: 'تنها پس از تأیید صریح کاربر و با کلید Idempotency اجرا می‌شود.',
    };

    if (!perm.allowed) {
      const latencyMs = Date.now() - startedAt;
      recordMetric(database, {
        businessId: actor.businessId,
        userId: actor.userId,
        eventType: 'fail',
        intentKind: intent.intentKind,
        providerMode,
        modelId,
        toolId: execSpec.id,
        status: 'permission_denied',
        latencyMs,
        errorCode: 'FORBIDDEN_SCOPE',
      });
      return {
        missionId: null,
        state: 'failed',
        intent,
        contextSummary: {
          businessName: ctx.businessName,
          effectiveRole: ctx.effectiveRole,
          allowedWarehousesCount: ctx.warehousesSummary.length,
          activeUiWorkspace: ctx.uiContext.activeWorkspace,
        },
        plan: [stepDraft, stepExec],
        replyFa: perm.reasonFa,
        requiresApproval: false,
        providerMode,
        modelId,
        latencyMs,
        fallbackUsed,
        warnings,
      };
    }

    const preview: CommandDraftPreview = {
      kind: 'task_draft',
      titleFa: 'پیش‌نمایش وظیفه جدید در مرکز کار',
      confirmButtonLabelFa: 'تأیید و ایجاد وظیفه در مرکز کار',
      cancelButtonLabelFa: 'انصراف و حذف پیش‌نویس',
      editableFields: [
        { key: 'title', labelFa: 'عنوان وظیفه', type: 'text', value: String(draftPayload.title), required: true },
        { key: 'description', labelFa: 'توضیحات', type: 'textarea', value: String(draftPayload.description) },
        {
          key: 'assigneeId',
          labelFa: 'مسئول انجام',
          type: 'select',
          value: String(draftPayload.assigneeId),
          options: ctx.teamSummary.map((u) => ({ value: u.id, labelFa: `${u.name} (${u.role})` })),
        },
        {
          key: 'priority',
          labelFa: 'اولویت',
          type: 'select',
          value: String(draftPayload.priority),
          options: [
            { value: 'low', labelFa: 'کم' },
            { value: 'medium', labelFa: 'متوسط' },
            { value: 'high', labelFa: 'بالا' },
            { value: 'critical', labelFa: 'فوری / بحرانی' },
          ],
        },
        {
          key: 'dueDateIso',
          labelFa: 'تاریخ موعد (میلادی داخلی / نمایش شمسی)',
          type: 'date',
          value: String(draftPayload.dueDateIso),
        },
      ],
      summary: {
        dueDateLabelFa: intent.entities.dueDateIso ? jalaliDateLabel(intent.entities.dueDateIso) : 'بدون موعد',
        assigneeName: intent.entities.assigneeName ?? actor.name,
        sensitive: Boolean(draftPayload.sensitive),
      },
      draftPayload,
    };

    const missionId = genId('msn');
    const latencyMs = Date.now() - startedAt;
    persistCommandMission(database, {
      missionId,
      actor,
      title: `پیش‌نویس وظیفه: ${draftPayload.title}`,
      goal: intent.sanitizedText,
      missionType: 'command_create_task',
      status: 'waiting_approval',
      commandState: 'awaiting_approval',
      requiresApproval: true,
      authorizedScope: {
        role: ctx.effectiveRole,
        sensitivity: draftPayload.sensitive ? 'sensitive' : 'normal',
        allowedWarehouseIds: ctx.allowedWarehouseIds,
      },
      intentJson: intent as unknown as Record<string, unknown>,
      planSteps: [stepDraft, stepExec],
      preview,
      executedSteps: [{ label: draftSpec.nameFa, status: 'done', atIso: new Date().toISOString(), note: 'پیش‌نویس آماده تأیید کاربر' }],
      aiUsage: { provider: providerMode, model: modelId, fallbackUsed },
      latencyMs,
    });
    recordMetric(database, {
      businessId: actor.businessId,
      missionId,
      userId: actor.userId,
      eventType: 'draft_preview',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      toolId: execSpec.id,
      status: 'awaiting_approval',
      latencyMs,
    });

    return {
      missionId,
      state: 'awaiting_approval',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [stepDraft, stepExec],
      preview,
      replyFa: `پیش‌نویس وظیفه «${draftPayload.title}» آماده شد. هنوز چیزی ثبت نشده است؛ پس از بررسی یا ویرایش فیلدها، تأیید نهایی را بزنید.`,
      requiresApproval: true,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // =========================================================
  // CASE 3: PREPARE HANDOFF (Level 3 — Preview & Explicit Approval Required)
  // =========================================================
  if (intent.intentKind === 'prepare_handoff') {
    const execSpec = registry.get('submit_pod_handoff')!;
    const draftPayload: Record<string, unknown> = {
      podId: intent.entities.podId || ctx.podsSummary[0]?.id || '',
      kind: intent.entities.handoffKind || 'task',
      titleFa: intent.entities.title || 'تحویل کار جدید',
      assignedToUserId: intent.entities.assigneeId || '',
      amountRial: typeof intent.entities.amountRial === 'number' ? intent.entities.amountRial : undefined,
      priority: intent.entities.priority || 'medium',
      dueDateIso: intent.entities.dueDateIso || '',
      contextNote: intent.entities.partyName
        ? `مرتبط با «${intent.entities.partyName}» — آماده شده در مرکز فرمان AI`
        : 'آماده شده در مرکز فرمان AI',
    };
    const perm = execSpec.scopeResolver(ctx, draftPayload);

    const stepExec: ActionPlanStep = {
      stepId: 'step_handoff_submit',
      operation: 'execute',
      toolRef: execSpec.id,
      titleFa: execSpec.nameFa,
      input: draftPayload,
      status: perm.allowed ? 'awaiting_approval' : 'blocked',
      permissionCheck: {
        allowed: perm.allowed,
        reasonFa: perm.reasonFa,
        requiredPermission: execSpec.requiredPermission,
      },
      riskLevel: 3,
      dependencies: [],
      errorHandling: 'تنها برای اعضای مجاز غرفه همکاری و پس از تأیید صریح اجرا می‌شود.',
    };

    if (!perm.allowed) {
      const latencyMs = Date.now() - startedAt;
      recordMetric(database, {
        businessId: actor.businessId,
        userId: actor.userId,
        eventType: 'fail',
        intentKind: intent.intentKind,
        providerMode,
        modelId,
        toolId: execSpec.id,
        status: 'permission_denied',
        latencyMs,
        errorCode: 'FORBIDDEN_POD',
      });
      return {
        missionId: null,
        state: 'failed',
        intent,
        contextSummary: {
          businessName: ctx.businessName,
          effectiveRole: ctx.effectiveRole,
          allowedWarehousesCount: ctx.warehousesSummary.length,
          activeUiWorkspace: ctx.uiContext.activeWorkspace,
        },
        plan: [stepExec],
        replyFa: intent.clarifyingQuestion || perm.reasonFa,
        requiresApproval: false,
        providerMode,
        modelId,
        latencyMs,
        fallbackUsed,
        warnings,
      };
    }

    const preview: CommandDraftPreview = {
      kind: 'handoff_draft',
      titleFa: 'پیش‌نمایش تحویل کار (Handoff)',
      confirmButtonLabelFa: 'تأیید و ارسال تحویل کار به غرفه',
      cancelButtonLabelFa: 'انصراف',
      editableFields: [
        { key: 'titleFa', labelFa: 'عنوان تحویل کار', type: 'text', value: String(draftPayload.titleFa), required: true },
        {
          key: 'podId',
          labelFa: 'غرفه همکاری مقصد',
          type: 'select',
          value: String(draftPayload.podId),
          options: ctx.podsSummary.map((p) => ({ value: p.id, labelFa: p.nameFa })),
          required: true,
        },
        {
          key: 'kind',
          labelFa: 'نوع تحویل کار',
          type: 'select',
          value: String(draftPayload.kind),
          options: [
            { value: 'warehouse_receipt', labelFa: 'ارسال مرسوله / رسید انبار' },
            { value: 'purchase_invoice', labelFa: 'فاکتور خرید' },
            { value: 'check_notice', labelFa: 'اعلان چک' },
            { value: 'price_alert', labelFa: 'هشدار قیمت' },
            { value: 'task', labelFa: 'وظیفه عمومی' },
          ],
        },
        {
          key: 'assignedToUserId',
          labelFa: 'تحویل‌گیرنده',
          type: 'select',
          value: String(draftPayload.assignedToUserId),
          options: [
            { value: '', labelFa: '— بدون تعیین فرد مشخص —' },
            ...ctx.teamSummary.map((u) => ({ value: u.id, labelFa: `${u.name} (${u.role})` })),
          ],
        },
        { key: 'contextNote', labelFa: 'یادداشت تحویل', type: 'textarea', value: String(draftPayload.contextNote) },
      ],
      summary: {
        podName: ctx.podsSummary.find((p) => p.id === draftPayload.podId)?.nameFa,
        amountFormatted: typeof draftPayload.amountRial === 'number' ? formatToman(draftPayload.amountRial) : undefined,
        dueDateLabelFa: intent.entities.dueDateIso ? jalaliDateLabel(intent.entities.dueDateIso) : undefined,
      },
      draftPayload,
    };

    const missionId = genId('msn');
    const latencyMs = Date.now() - startedAt;
    persistCommandMission(database, {
      missionId,
      actor,
      title: `پیش‌نویس تحویل کار: ${draftPayload.titleFa}`,
      goal: intent.sanitizedText,
      missionType: 'command_prepare_handoff',
      status: 'waiting_approval',
      commandState: 'awaiting_approval',
      requiresApproval: true,
      authorizedScope: { role: ctx.effectiveRole, podIds: [draftPayload.podId], sensitivity: 'normal' },
      intentJson: intent as unknown as Record<string, unknown>,
      planSteps: [stepExec],
      preview,
      executedSteps: [{ label: 'بررسی عضویت غرفه و آماده‌سازی پیش‌نمایش', status: 'done', atIso: new Date().toISOString() }],
      aiUsage: { provider: providerMode, model: modelId, fallbackUsed },
      latencyMs,
    });
    recordMetric(database, {
      businessId: actor.businessId,
      missionId,
      userId: actor.userId,
      eventType: 'draft_preview',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      toolId: execSpec.id,
      status: 'awaiting_approval',
      latencyMs,
    });

    return {
      missionId,
      state: 'awaiting_approval',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [stepExec],
      preview,
      replyFa: `پیش‌نمایش تحویل کار «${draftPayload.titleFa}» آماده است. تا پیش از تأیید شما برای هیچ‌کس ارسال نمی‌شود.`,
      requiresApproval: true,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  // =========================================================
  // CASE 4: PREPARE PURCHASE REQUEST DRAFT (Level 3 — Draft Order Only, NEVER Posted)
  // =========================================================
  const execSpec = registry.get('submit_purchase_order_draft')!;
  const perm = execSpec.scopeResolver(ctx, {});
  const starter = buildLowStockPurchaseDraftLines(actor, database, intent.entities.qty);
  const selectedSupplierId = intent.entities.partyId ?? starter.suppliers[0]?.id ?? '';
  const draftPayload: Record<string, unknown> = {
    partyId: selectedSupplierId,
    dueDateIso: intent.entities.dueDateIso ?? addDaysIso(todayIsoDate(), 7),
    notes: 'پیش‌نویس درخواست خرید (سفارش اولیه، بدون اثر مالی قطعی)',
    lines: starter.lines,
  };

  const stepPo: ActionPlanStep = {
    stepId: 'step_po_draft',
    operation: 'draft',
    toolRef: execSpec.id,
    titleFa: execSpec.nameFa,
    input: draftPayload,
    status: perm.allowed && selectedSupplierId && starter.lines.length > 0 ? 'awaiting_approval' : 'blocked',
    permissionCheck: {
      allowed: perm.allowed,
      reasonFa: perm.reasonFa,
      requiredPermission: execSpec.requiredPermission,
    },
    riskLevel: 3,
    dependencies: [],
    errorHandling: 'فقط پیش‌نویس سفارش خرید (docKind=order, status=draft) ایجاد می‌کند و هرگز سند مالی قطعی ثبت نمی‌شود.',
  };

  if (!perm.allowed || !selectedSupplierId || starter.lines.length === 0) {
    const latencyMs = Date.now() - startedAt;
    const msg = !perm.allowed
      ? perm.reasonFa
      : !selectedSupplierId
        ? 'تأمین‌کننده‌ای در این کسب‌وکار تعریف نشده است؛ ابتدا یک تأمین‌کننده ثبت کنید.'
        : 'کالایی برای ایجاد پیش‌نویس سفارش خرید یافت نشد.';
    recordMetric(database, {
      businessId: actor.businessId,
      userId: actor.userId,
      eventType: 'fail',
      intentKind: intent.intentKind,
      providerMode,
      modelId,
      toolId: execSpec.id,
      status: 'blocked',
      latencyMs,
      errorCode: !perm.allowed ? 'FORBIDDEN_SCOPE' : 'MISSING_MASTER_DATA',
    });
    return {
      missionId: null,
      state: 'failed',
      intent,
      contextSummary: {
        businessName: ctx.businessName,
        effectiveRole: ctx.effectiveRole,
        allowedWarehousesCount: ctx.warehousesSummary.length,
        activeUiWorkspace: ctx.uiContext.activeWorkspace,
      },
      plan: [stepPo],
      replyFa: msg,
      requiresApproval: false,
      providerMode,
      modelId,
      latencyMs,
      fallbackUsed,
      warnings,
    };
  }

  const estimatedTotalRial = starter.lines.reduce((acc, l) => acc + l.qty * l.unitPriceRial, 0);
  const preview: CommandDraftPreview = {
    kind: 'purchase_request_draft',
    titleFa: 'پیش‌نمایش درخواست خرید (فقط پیش‌نویس)',
    confirmButtonLabelFa: 'ایجاد پیش‌نویس سفارش خرید (بدون ثبت قطعی)',
    cancelButtonLabelFa: 'انصراف',
    warningFa: 'توجه: سرویس اختصاصی Purchase Request هنوز جداگانه وجود ندارد؛ این اقدام یک سفارش خرید در وضعیت پیش‌نویس (docKind=order / draft) در ماژول خرید ایجاد می‌کند و هیچ اثر مالی یا موجودی ندارد.',
    editableFields: [
      {
        key: 'partyId',
        labelFa: 'تأمین‌کننده',
        type: 'select',
        value: selectedSupplierId,
        options: starter.suppliers.map((s) => ({ value: s.id, labelFa: s.name })),
        required: true,
      },
      {
        key: 'dueDateIso',
        labelFa: 'تاریخ تحویل پیشنهادی',
        type: 'date',
        value: String(draftPayload.dueDateIso),
      },
      {
        key: 'notes',
        labelFa: 'یادداشت درخواست خرید',
        type: 'textarea',
        value: String(draftPayload.notes),
      },
    ],
    summary: {
      noteFa: starter.noteFa,
      linesCount: starter.lines.length,
      estimatedSubtotalFormatted: formatToman(estimatedTotalRial),
      lines: starter.lines.map((l) => ({
        description: l.description,
        qty: l.qty,
        unit: l.unit,
        unitPriceFormatted: formatToman(l.unitPriceRial),
      })),
    },
    draftPayload,
  };

  const missionId = genId('msn');
  const latencyMs = Date.now() - startedAt;
  persistCommandMission(database, {
    missionId,
    actor,
    title: 'پیش‌نویس درخواست خرید',
    goal: intent.sanitizedText,
    missionType: 'command_purchase_draft',
    status: 'waiting_approval',
    commandState: 'awaiting_approval',
    requiresApproval: true,
    authorizedScope: { role: ctx.effectiveRole, sensitivity: 'normal' },
    intentJson: intent as unknown as Record<string, unknown>,
    planSteps: [stepPo],
    preview,
    executedSteps: [{ label: 'بررسی کالاهای کم‌موجود و آماده‌سازی پیش‌نویس سفارش خرید', status: 'done', atIso: new Date().toISOString() }],
    aiUsage: { provider: providerMode, model: modelId, fallbackUsed },
    latencyMs,
  });
  recordMetric(database, {
    businessId: actor.businessId,
    missionId,
    userId: actor.userId,
    eventType: 'draft_preview',
    intentKind: intent.intentKind,
    providerMode,
    modelId,
    toolId: execSpec.id,
    status: 'awaiting_approval',
    latencyMs,
  });

  return {
    missionId,
    state: 'awaiting_approval',
    intent,
    contextSummary: {
      businessName: ctx.businessName,
      effectiveRole: ctx.effectiveRole,
      allowedWarehousesCount: ctx.warehousesSummary.length,
      activeUiWorkspace: ctx.uiContext.activeWorkspace,
    },
    plan: [stepPo],
    preview,
    replyFa: `پیش‌نویس سفارش خرید شامل ${toPersianDigits(starter.lines.length)} قلم کالا آماده بررسی است. برای ثبت به‌صورت پیش‌نویس (بدون اثر مالی قطعی) تأیید نمایید.`,
    requiresApproval: true,
    providerMode,
    modelId,
    latencyMs,
    fallbackUsed,
    warnings: [
      ...warnings,
      'از نوع docKind=order و status=draft در سرویس رسمی خرید استفاده می‌شود؛ ثبت قطعی سفارش فقط توسط انسان در بخش خرید انجام می‌گیرد.',
    ],
  };
}

/**
 * Executes an approved draft mission after re-validating session actor, role policy,
 * record scope, and explicit confirmation flag.
 */
export function executeAiCommandMission(
  database: DatabaseSync,
  actor: CommandActor,
  params: {
    missionId: string;
    confirmed: boolean;
    editedFields?: Record<string, unknown>;
  }
): CommandCenterExecutionResponse {
  const startedAt = Date.now();
  if (!params.confirmed) {
    throw new HttpServiceError(400, 'تأیید صریح کاربر (confirmed=true) برای اجرای فرمان الزامی است.');
  }

  const row = database
    .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
    .get(params.missionId, actor.businessId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new HttpServiceError(404, 'مأموریت فرمان در این کسب‌وکار یافت نشد.');
  }

  const { ctx, policy } = resolveBusinessContext(database, actor);
  if (!ctx.policyActive) {
    throw new HttpServiceError(403, 'حساب کاربری غیرفعال است.');
  }

  // Enforce authorizedScope check using canonical Work Center rule
  const missionScope = JSON.parse(String(row.authorized_scope_json || '{}')) as Record<string, unknown>;
  const missionPreview: AiMission = {
    id: String(row.id),
    businessId: String(row.business_id),
    agentName: String(row.agent_name),
    missionType: String(row.mission_type),
    title: String(row.title),
    goal: String(row.goal),
    initiatedByUserId: String(row.initiated_by_user_id),
    initiatedByName: String(row.initiated_by_name),
    authorizedScope: missionScope,
    inputRefs: [],
    plannedActions: [],
    executedSteps: [],
    status: String(row.status) as AiMission['status'],
    requiresApproval: Boolean(row.requires_approval),
    outputRefs: [],
    retryCount: Number(row.retry_count ?? 0),
    aiUsage: { provider: 'command_center' },
    startedAtIso: String(row.started_at_iso),
    updatedAtIso: String(row.updated_at_iso),
  };

  if (!canViewAiMission(missionPreview, { userId: actor.userId, businessId: actor.businessId, name: actor.name, role: actor.role }, ctx.effectiveRole, policy)) {
    throw new HttpServiceError(403, 'شما مجاز به اجرای این مأموریت نیستید.');
  }

  const isPrivilegedActor = ctx.effectiveRole === 'admin' || actor.role === 'owner';
  if (missionPreview.initiatedByUserId !== actor.userId && !isPrivilegedActor) {
    throw new HttpServiceError(403, 'فقط ایجادکننده مأموریت یا مدیر سیستم می‌تواند آن را تأیید و اجرا کند.');
  }

  if (missionPreview.status === 'cancelled') {
    throw new HttpServiceError(409, 'این مأموریت لغو شده و دیگر قابل اجرا نیست.');
  }
  if (missionPreview.status === 'completed') {
    throw new HttpServiceError(409, 'این مأموریت قبلاً اجرا شده است.');
  }
  if (missionPreview.status !== 'waiting_approval') {
    throw new HttpServiceError(409, `مأموریت در وضعیت «${missionPreview.status}» قابل اجرا نیست.`);
  }

  const planSteps: ActionPlanStep[] = JSON.parse(String(row.command_plan_json || '[]'));
  const execStep = [...planSteps].reverse().find((s) => s.toolRef.startsWith('submit_'));
  if (!execStep) {
    throw new HttpServiceError(400, 'گام اجرایی معتبری در این مأموریت یافت نشد.');
  }

  const previewJson = row.command_preview_json ? JSON.parse(String(row.command_preview_json)) : null;
  const basePayload = (previewJson?.draftPayload ?? execStep.input ?? {}) as Record<string, unknown>;

  // Allow ONLY explicitly whitelisted editable fields from preview
  const allowedEditableKeys = new Set<string>(
    Array.isArray(previewJson?.editableFields)
      ? previewJson.editableFields.map((f: { key: string }) => f.key)
      : []
  );
  const mergedInput: Record<string, unknown> = { ...basePayload };
  if (params.editedFields && typeof params.editedFields === 'object') {
    for (const [k, v] of Object.entries(params.editedFields)) {
      if (allowedEditableKeys.has(k)) {
        mergedInput[k] = v;
      }
    }
  }

  const registry = new ToolRegistry(database);
  const nowIso = new Date().toISOString();

  try {
    const res = registry.runTool({
      toolId: execStep.toolRef,
      input: mergedInput,
      ctx,
      actor,
      policy,
      explicitlyApproved: true,
    });

    execStep.status = res.verified ? 'completed' : 'failed';
    execStep.output = res.output;
    const prevSteps = JSON.parse(String(row.executed_steps_json || '[]')) as AiMission['executedSteps'];
    prevSteps.push({
      label: execStep.titleFa,
      status: res.verified ? 'done' : 'failed',
      atIso: nowIso,
      note: `${res.summaryFa} (${res.verificationNoteFa})`,
    });

    const finalState = res.verified ? 'completed' : 'failed';
    const latencyMs = Date.now() - startedAt;

    database
      .prepare(
        `UPDATE ai_missions
         SET status = ?, command_state = ?, command_plan_json = ?, executed_steps_json = ?,
             output_refs_json = ?, latency_ms = ?, completed_at_iso = ?, updated_at_iso = ?
         WHERE id = ? AND business_id = ?`
      )
      .run(
        finalState,
        finalState,
        JSON.stringify(planSteps),
        JSON.stringify(prevSteps),
        JSON.stringify(res.outputRef ? [res.outputRef] : []),
        latencyMs,
        nowIso,
        nowIso,
        params.missionId,
        actor.businessId
      );

    recordMetric(database, {
      businessId: actor.businessId,
      missionId: params.missionId,
      userId: actor.userId,
      eventType: res.verified ? 'execute' : 'fail',
      intentKind: String(row.mission_type),
      providerMode: 'local',
      modelId: 'deterministic-domain-service',
      toolId: execStep.toolRef,
      status: finalState,
      latencyMs,
      approvalDecision: 'approved',
    });

    return {
      missionId: params.missionId,
      state: finalState,
      verified: res.verified,
      verificationNoteFa: res.verificationNoteFa,
      summaryFa: res.summaryFa,
      createdEntity: res.outputRef
        ? {
            type: res.outputRef.type as 'work_task' | 'pod_handoff' | 'purchase_order_draft',
            id: res.outputRef.id,
            label: res.outputRef.label,
          }
        : undefined,
      plan: planSteps,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'خطا در اجرای فرمان.';
    recordMetric(database, {
      businessId: actor.businessId,
      missionId: params.missionId,
      userId: actor.userId,
      eventType: 'fail',
      intentKind: String(row.mission_type),
      providerMode: 'local',
      toolId: execStep.toolRef,
      status: 'failed',
      latencyMs,
      approvalDecision: 'approved',
      errorCode: err instanceof HttpServiceError ? `HTTP_${err.statusCode}` : 'EXECUTION_ERROR',
    });
    throw err;
  }
}

export function cancelAiCommandMission(
  database: DatabaseSync,
  actor: CommandActor,
  missionId: string,
  reason?: string
): { missionId: string; state: 'cancelled'; summaryFa: string } {
  const row = database
    .prepare('SELECT * FROM ai_missions WHERE id = ? AND business_id = ?')
    .get(missionId, actor.businessId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new HttpServiceError(404, 'مأموریت یافت نشد.');
  }

  const { ctx } = resolveBusinessContext(database, actor);
  const isPrivilegedActor = ctx.effectiveRole === 'admin' || actor.role === 'owner';
  if (String(row.initiated_by_user_id) !== actor.userId && !isPrivilegedActor) {
    throw new HttpServiceError(403, 'مجوز لغو این مأموریت را ندارید.');
  }

  const status = String(row.status);
  if (status === 'completed') {
    throw new HttpServiceError(409, 'مأموریت تکمیل‌شده قابل لغو نیست.');
  }
  if (status === 'cancelled') {
    return { missionId, state: 'cancelled', summaryFa: 'این مأموریت قبلاً لغو شده است.' };
  }

  const nowIso = new Date().toISOString();
  const prevSteps = JSON.parse(String(row.executed_steps_json || '[]')) as AiMission['executedSteps'];
  prevSteps.push({
    label: 'لغو توسط کاربر پیش از اجرا',
    status: 'done',
    atIso: nowIso,
    note: reason?.trim().slice(0, 200) || 'انصراف کاربر',
  });

  database
    .prepare(
      `UPDATE ai_missions
       SET status = 'cancelled', command_state = 'cancelled', executed_steps_json = ?,
           completed_at_iso = ?, updated_at_iso = ?
       WHERE id = ? AND business_id = ?`
    )
    .run(JSON.stringify(prevSteps), nowIso, nowIso, missionId, actor.businessId);

  recordMetric(database, {
    businessId: actor.businessId,
    missionId,
    userId: actor.userId,
    eventType: 'cancel',
    intentKind: String(row.mission_type),
    providerMode: 'local',
    modelId: 'user_cancelled',
    status: 'cancelled',
    latencyMs: 0,
    approvalDecision: 'cancelled',
  });

  return {
    missionId,
    state: 'cancelled',
    summaryFa: 'پیش‌نویس فرمان لغو شد و هیچ تغییری در سیستم اعمال نگردید.',
  };
}

export function getCommandCenterObservability(
  database: DatabaseSync,
  actor: CommandActor
): CommandObservabilitySummary {
  const { ctx } = resolveBusinessContext(database, actor);
  if (ctx.effectiveRole !== 'admin' && actor.role !== 'owner' && ctx.effectiveRole !== 'accountant') {
    throw new HttpServiceError(403, 'مشاهده متریک‌های رصدپذیری AI فقط برای مدیر و حسابدار مجاز است.');
  }

  const rows = database
    .prepare(
      `SELECT * FROM ai_command_metrics
       WHERE business_id = ?
       ORDER BY created_at_iso DESC
       LIMIT 300`
    )
    .all(actor.businessId) as Array<Record<string, unknown>>;

  const totalEvents = rows.length;
  const totalPlans = rows.filter((r) => r.event_type === 'plan' || r.event_type === 'draft_preview' || r.event_type === 'read_execute').length;
  const execRows = rows.filter((r) => r.event_type === 'execute');
  const cancelRows = rows.filter((r) => r.event_type === 'cancel');
  const failRows = rows.filter((r) => r.event_type === 'fail');
  const injRows = rows.filter((r) => Number(r.injection_blocked) === 1);

  const latencies = rows
    .map((r) => Number(r.latency_ms ?? 0))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const p95LatencyMs =
    latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;

  const execAttemptCount = execRows.length + failRows.filter((r) => r.approval_decision === 'approved').length;
  const successRatePct =
    execAttemptCount > 0 ? Math.round((execRows.length / execAttemptCount) * 100) : null;
  const decisionsCount = execRows.length + cancelRows.length;
  const approvalRatePct =
    decisionsCount > 0 ? Math.round((execRows.length / decisionsCount) * 100) : null;

  const toolAgg = new Map<string, { count: number; totalLatency: number }>();
  for (const r of rows) {
    const tid = typeof r.tool_id === 'string' && r.tool_id ? r.tool_id : null;
    if (!tid) continue;
    const prev = toolAgg.get(tid) ?? { count: 0, totalLatency: 0 };
    toolAgg.set(tid, { count: prev.count + 1, totalLatency: prev.totalLatency + Number(r.latency_ms ?? 0) });
  }
  const topTools = [...toolAgg.entries()]
    .map(([toolId, v]) => ({
      toolId,
      count: v.count,
      avgLatencyMs: v.count > 0 ? Math.round(v.totalLatency / v.count) : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    windowLabelFa: `آخرین ${toPersianDigits(totalEvents)} رویداد ثبت‌شده واقعی`,
    totalEvents,
    totalPlans,
    totalExecutions: execRows.length,
    totalCancellations: cancelRows.length,
    totalFailures: failRows.length,
    totalInjectionsBlocked: injRows.length,
    avgLatencyMs,
    p95LatencyMs,
    successRatePct,
    approvalRatePct,
    topTools,
    recentEvents: rows.slice(0, 25).map((r) => ({
      id: String(r.id),
      missionId: r.mission_id ? String(r.mission_id) : null,
      eventType: String(r.event_type),
      intentKind: r.intent_kind ? String(r.intent_kind) : null,
      providerMode: String(r.provider_mode),
      modelId: r.model_id ? String(r.model_id) : null,
      toolId: r.tool_id ? String(r.tool_id) : null,
      status: String(r.status),
      latencyMs: Number(r.latency_ms ?? 0),
      injectionBlocked: Number(r.injection_blocked) === 1,
      approvalDecision: r.approval_decision ? String(r.approval_decision) : null,
      errorCode: r.error_code ? String(r.error_code) : null,
      createdAtIso: String(r.created_at_iso),
    })),
  };
}

export function listCommandTools(database: DatabaseSync, actor: CommandActor) {
  const { ctx } = resolveBusinessContext(database, actor);
  const registry = new ToolRegistry(database);
  return {
    role: ctx.effectiveRole,
    tools: registry.listPermitted(ctx),
  };
}

export function listCommandMissions(database: DatabaseSync, actor: CommandActor) {
  return listAiMissions(database, {
    userId: actor.userId,
    businessId: actor.businessId,
    name: actor.name,
    role: actor.role,
  });
}

export { defaultDb };
