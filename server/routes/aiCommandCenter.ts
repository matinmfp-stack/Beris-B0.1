import type { Express } from 'express';
import {
  cancelAiCommandMission,
  executeAiCommandMission,
  getCommandCenterObservability,
  listCommandMissions,
  listCommandTools,
  planAiCommand,
} from '../ai/commandCenter/commandEngine.ts';
import { type AuthenticatedRequest, requireAuth } from '../auth.ts';
import { db } from '../db.ts';
import { createRateLimiter } from '../middleware/security.ts';
import { HttpServiceError } from '../services/invoiceLifecycleService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';

function handleRouteError(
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

export function registerAiCommandCenterRoutes(app: Express): void {
  const commandLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    message: 'تعداد درخواست‌های مرکز فرمان هوشمند بیش از حد مجاز است. کمی صبر کنید.',
    db,
    bucketPrefix: 'ai_cmd',
  });

  // Plan (or execute read-only Level 0 search)
  app.post('/api/ai/command/plan', requireAuth, commandLimiter, async (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { commandText, uiContext, providerMode } = req.body ?? {};
    if (typeof commandText !== 'string' || commandText.trim().length < 2) {
      res.status(400).json({ error: 'لطفاً متن دستور عملیاتی را وارد کنید.' });
      return;
    }
    try {
      const result = await planAiCommand(
        db,
        {
          userId: s.userId,
          businessId: s.businessId,
          name: s.name,
          role: s.role,
          sessionJti: s.jti,
        },
        {
          commandText: commandText.slice(0, 1200),
          uiContext: uiContext && typeof uiContext === 'object' ? uiContext : undefined,
          providerMode: providerMode === 'local' ? 'local' : providerMode === 'gemini' ? 'gemini' : undefined,
        }
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err, 'خطا در برنامه‌ریزی فرمان هوشمند.');
    }
  });

  // Explicit user confirmation & execution (with Idempotency-Key + fresh policy/scope check)
  app.post('/api/ai/command/missions/:id/execute', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { confirmed, editedFields } = req.body ?? {};
    if (confirmed !== true) {
      res.status(400).json({ error: 'تأیید صریح کاربر (confirmed: true) برای اجرای فرمان الزامی است.' });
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
          body: executeAiCommandMission(
            db,
            {
              userId: s.userId,
              businessId: s.businessId,
              name: s.name,
              role: s.role,
              sessionJti: s.jti,
            },
            {
              missionId: String(req.params.id),
              confirmed: true,
              editedFields: editedFields && typeof editedFields === 'object' ? editedFields : undefined,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleRouteError(res, err, 'خطا در اجرای فرمان تأییدشده.');
    }
  });

  // Cancel unexecuted mission
  app.post('/api/ai/command/missions/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { reason } = req.body ?? {};
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: cancelAiCommandMission(
            db,
            {
              userId: s.userId,
              businessId: s.businessId,
              name: s.name,
              role: s.role,
              sessionJti: s.jti,
            },
            String(req.params.id),
            typeof reason === 'string' ? reason : undefined
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleRouteError(res, err, 'خطا در لغو مأموریت.');
    }
  });

  // List registered tools with permission status for current user
  app.get('/api/ai/command/tools', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const payload = listCommandTools(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
        sessionJti: s.jti,
      });
      res.json(payload);
    } catch (err) {
      handleRouteError(res, err, 'خطا در خواندن رجیستری ابزارها.');
    }
  });

  // Scoped mission history (delegates to canonical listAiMissions)
  app.get('/api/ai/command/missions', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const missions = listCommandMissions(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
        sessionJti: s.jti,
      });
      res.json({ missions });
    } catch (err) {
      handleRouteError(res, err, 'خطا در خواندن تاریخچه مأموریت‌ها.');
    }
  });

  // Real observability metrics (Owner / Admin / Accountant only)
  app.get('/api/ai/command/metrics', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const metrics = getCommandCenterObservability(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
        sessionJti: s.jti,
      });
      res.json({ metrics });
    } catch (err) {
      handleRouteError(res, err, 'خطا در خواندن متریک‌های مرکز فرمان.');
    }
  });
}
