import type { Express } from 'express';
import { type AuthenticatedRequest, requireAuth } from '../auth.ts';
import { db } from '../db.ts';
import {
  getDailyClosingBrief,
  getOnboardingProgress,
  getPodSlaClearingMetrics,
  type OnboardingStepId,
  performDailyClosingActionTx,
  updateOnboardingProgressTx,
} from '../services/experienceOsService.ts';
import { HttpServiceError } from '../services/invoiceLifecycleService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';

function handleErr(
  res: { status: (code: number) => { json: (body: unknown) => void } },
  err: unknown,
  fallback: string
): void {
  if (err instanceof HttpServiceError) {
    res.status(err.statusCode).json({ error: err.message, ...(err.details ?? {}) });
    return;
  }
  res.status(400).json({ error: err instanceof Error ? err.message : fallback });
}

const VALID_STEPS = new Set<OnboardingStepId>([
  'business_profile',
  'activity_type',
  'warehouses',
  'team_roles',
  'initial_data',
  'preferences',
]);

export function registerExperienceOsRoutes(app: Express): void {
  // Guided 10-minute Onboarding progress
  app.get('/api/experience/onboarding', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const progress = getOnboardingProgress(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json(progress);
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت وضعیت راه‌اندازی اولیه.');
    }
  });

  app.put('/api/experience/onboarding', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const markCompleted =
      typeof body.markCompleted === 'string' && VALID_STEPS.has(body.markCompleted as OnboardingStepId)
        ? (body.markCompleted as OnboardingStepId)
        : undefined;
    const markSkipped =
      typeof body.markSkipped === 'string' && VALID_STEPS.has(body.markSkipped as OnboardingStepId)
        ? (body.markSkipped as OnboardingStepId)
        : undefined;
    const resetStep =
      typeof body.resetStep === 'string' && VALID_STEPS.has(body.resetStep as OnboardingStepId)
        ? (body.resetStep as OnboardingStepId)
        : undefined;
    const activeStepId =
      body.activeStepId === null
        ? null
        : typeof body.activeStepId === 'string' && VALID_STEPS.has(body.activeStepId as OnboardingStepId)
          ? (body.activeStepId as OnboardingStepId)
          : undefined;
    const dismissed = typeof body.dismissed === 'boolean' ? body.dismissed : undefined;

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: updateOnboardingProgressTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            { markCompleted, markSkipped, resetStep, activeStepId, dismissed }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ذخیره وضعیت راه‌اندازی اولیه.');
    }
  });

  // Moment 7: Daily Closing Brief (role-scoped, deterministic)
  app.get('/api/experience/daily-closing', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const dateIso = typeof req.query.date === 'string' ? req.query.date : undefined;
    try {
      const brief = getDailyClosingBrief(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        dateIso
      );
      res.json(brief);
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت جمع‌بندی پایان روز کاری.');
    }
  });

  app.post('/api/experience/daily-closing/action', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = body.action;
    if (
      action !== 'complete_task' &&
      action !== 'defer_task_tomorrow' &&
      action !== 'save_closing'
    ) {
      res.status(400).json({ error: 'عملیات جمع‌بندی پایان روز نامعتبر است.' });
      return;
    }

    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: performDailyClosingActionTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              action,
              dateIso: typeof body.dateIso === 'string' ? body.dateIso : undefined,
              taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
              noteText: typeof body.noteText === 'string' ? body.noteText : undefined,
              keptRiskIds: Array.isArray(body.keptRiskIds) ? body.keptRiskIds.map(String) : undefined,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت اقدام جمع‌بندی پایان روز.');
    }
  });

  // Innovation #3: Internal Work-Pod SLA Clearing Analytics
  app.get('/api/experience/pod-sla', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const metrics = getPodSlaClearingMetrics(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json(metrics);
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت وضعیت SLA اتاق‌های همکاری.');
    }
  });
}
