import type { Express } from 'express';
import type {
  ApprovalDomainKind,
  InboxItemKind,
  InboxViewFilter,
  WorkPriority,
  WorkTaskStatus,
} from '../../src/types/workCenter.ts';
import { type AuthenticatedRequest, requireAuth } from '../auth.ts';
import { db } from '../db.ts';
import { HttpServiceError } from '../services/invoiceLifecycleService.ts';
import { createPodHandoffTx } from '../services/osOperationsService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';
import {
  actOnHandoffTx,
  createWorkTaskTx,
  decideAiMissionTx,
  decideApprovalTx,
  getWorkCenterInbox,
  listAiMissions,
  listEnhancedHandoffs,
  listNotifications,
  listWorkActivity,
  listWorkApprovals,
  listWorkTasks,
  markAllNotificationsReadTx,
  markNotificationReadTx,
  retryAiMissionTx,
  transitionWorkTaskStatusTx,
  upsertNotificationTx,
} from '../services/workCenterService.ts';

function sendRouteError(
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

const VALID_VIEWS = new Set<InboxViewFilter>([
  'all',
  'needs_action',
  'priority',
  'due_today',
  'overdue',
  'waiting',
  'completed',
]);

const VALID_KINDS = new Set<InboxItemKind | 'all'>([
  'all',
  'task',
  'approval',
  'handoff',
  'ai_mission',
  'notification',
  'activity',
]);

const VALID_PRIORITIES = new Set<WorkPriority | 'all'>(['all', 'critical', 'high', 'medium', 'low']);

export function registerWorkCenterRoutes(app: Express): void {
  // Unified Work Center Read Model (Aggregated Inbox)
  app.get('/api/work-center/inbox', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const viewRaw = String(req.query.view || 'all') as InboxViewFilter;
    const kindRaw = String(req.query.kind || 'all') as InboxItemKind | 'all';
    const priorityRaw = String(req.query.priority || 'all') as WorkPriority | 'all';
    const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
    const page = Number.parseInt(String(req.query.page || '1'), 10) || 1;
    const pageSize = Number.parseInt(String(req.query.pageSize || '25'), 10) || 25;

    try {
      const payload = getWorkCenterInbox(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        {
          view: VALID_VIEWS.has(viewRaw) ? viewRaw : 'all',
          kind: VALID_KINDS.has(kindRaw) ? kindRaw : 'all',
          priority: VALID_PRIORITIES.has(priorityRaw) ? priorityRaw : 'all',
          search,
          page,
          pageSize,
        }
      );
      res.json(payload);
    } catch (err) {
      sendRouteError(res, err, 'خطا در بارگذاری صندوق یکپارچه مرکز کار.');
    }
  });

  // Tasks
  app.get('/api/work-center/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const tasks = listWorkTasks(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json({ tasks });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن وظایف.');
    }
  });

  app.post('/api/work-center/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createWorkTaskTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            req.body ?? {}
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در ایجاد وظیفه.');
    }
  });

  app.patch('/api/work-center/tasks/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { nextStatus, reason, assigneeId, dueDateIso } = req.body ?? {};
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: transitionWorkTaskStatusTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              taskId: String(req.params.id),
              nextStatus: String(nextStatus ?? '') as WorkTaskStatus,
              reason: typeof reason === 'string' ? reason : undefined,
              assigneeId: typeof assigneeId === 'string' ? assigneeId : undefined,
              dueDateIso: typeof dueDateIso === 'string' ? dueDateIso : undefined,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در تغییر وضعیت وظیفه.');
    }
  });

  // Approvals (delegates mutations to canonical domain services)
  app.get('/api/work-center/approvals', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const approvals = listWorkApprovals(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json({ approvals });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن درخواست‌های تأیید.');
    }
  });

  app.post('/api/work-center/approvals/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { domainKind, entityId, decision, reason } = req.body ?? {};
    if (!domainKind || !entityId || !['approve', 'reject', 'request_changes'].includes(String(decision))) {
      res.status(400).json({ error: 'اطلاعات تصمیم تأیید ناقص یا نامعتبر است.' });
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
          body: decideApprovalTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              domainKind: String(domainKind) as ApprovalDomainKind,
              entityId: String(entityId),
              decision: String(decision) as 'approve' | 'reject' | 'request_changes',
              reason: typeof reason === 'string' ? reason : undefined,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در ثبت تصمیم تأیید.');
    }
  });

  // Handoffs
  app.get('/api/work-center/handoffs', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const handoffs = listEnhancedHandoffs(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json({ handoffs });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن تحویل‌های کار.');
    }
  });

  app.post('/api/work-center/handoffs', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { podId, kind, titleFa, assignedToUserId, amountRial, contextNote, priority, dueDateIso } = req.body ?? {};
    if (!podId) {
      res.status(400).json({ error: 'انتخاب غرفه کاری (Work Pod) الزامی است.' });
      return;
    }
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          const created = createPodHandoffTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              podId: String(podId),
              kind: kind || 'task',
              titleFa: String(titleFa ?? ''),
              assignedToUserId: typeof assignedToUserId === 'string' && assignedToUserId ? assignedToUserId : undefined,
              amountRial: typeof amountRial === 'number' && Number.isSafeInteger(amountRial) ? amountRial : undefined,
            }
          );
          const cleanPriority = VALID_PRIORITIES.has(priority) && priority !== 'all' ? priority : 'medium';
          const cleanDue = typeof dueDateIso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dueDateIso) ? dueDateIso.slice(0, 10) : null;
          const cleanNote = typeof contextNote === 'string' ? contextNote.trim().slice(0, 500) : null;
          const nowIso = new Date().toISOString();
          const initialHistory = [
            {
              atIso: nowIso,
              actorId: s.userId,
              actorName: s.name,
              action: 'ارسال تحویل کار',
              toState: 'sent',
              reason: cleanNote || undefined,
            },
          ];
          db.prepare(
            `UPDATE pod_handoff_items
             SET action_state = 'sent', priority = ?, due_date_iso = ?, context_note = ?, status_history_json = ?
             WHERE id = ? AND business_id = ?`
          ).run(cleanPriority, cleanDue, cleanNote, JSON.stringify(initialHistory), created.item.id, s.businessId);
          if (created.item.assignedToUserId && created.item.assignedToUserId !== s.userId) {
            upsertNotificationTx(db, {
              businessId: s.businessId,
              userId: created.item.assignedToUserId,
              category: 'handoff',
              severity: cleanPriority === 'critical' ? 'critical' : 'info',
              title: 'تحویل کار جدید دریافت شد',
              body: `${s.name}: «${created.item.titleFa}»`,
              entityType: 'pod_handoff',
              entityId: created.item.id,
              dedupeKey: `handoff_created:${created.item.id}:${created.item.assignedToUserId}`,
            });
          }
          return { statusCode: 201, body: created };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در ثبت تحویل کار جدید.');
    }
  });

  for (const op of ['accept', 'reject', 'reassign', 'return', 'start', 'complete', 'cancel'] as const) {
    app.post(`/api/work-center/handoffs/:id/${op}`, requireAuth, (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
      const { reason, targetUserId } = req.body ?? {};
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 200,
            body: actOnHandoffTx(
              db,
              { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
              {
                itemId: String(req.params.id),
                operation: op,
                reason: typeof reason === 'string' ? reason : undefined,
                targetUserId: typeof targetUserId === 'string' ? targetUserId : undefined,
              }
            ),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        sendRouteError(res, err, 'خطا در انجام عملیات تحویل کار.');
      }
    });
  }

  // AI Missions
  app.get('/api/work-center/missions', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const missions = listAiMissions(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json({ missions });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن مأموریت‌های AI.');
    }
  });

  app.post('/api/work-center/missions/:id/retry', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 200,
          body: retryAiMissionTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            String(req.params.id)
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در اجرای مجدد مأموریت.');
    }
  });

  app.post('/api/work-center/missions/:id/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { decision, reason } = req.body ?? {};
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'تصمیم معتبر نیست.' });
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
          body: decideAiMissionTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              missionId: String(req.params.id),
              decision,
              reason: typeof reason === 'string' ? reason : undefined,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در ثبت تصمیم روی مأموریت AI.');
    }
  });

  // Activity
  app.get('/api/work-center/activity', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const limit = Number.parseInt(String(req.query.limit || '80'), 10) || 80;
    try {
      const events = listWorkActivity(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        limit
      );
      res.json({ events });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن تاریخچه فعالیت.');
    }
  });

  // Notifications
  app.get('/api/work-center/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    try {
      const notifications = listNotifications(db, {
        userId: s.userId,
        businessId: s.businessId,
        name: s.name,
        role: s.role,
      });
      res.json({ notifications });
    } catch (err) {
      sendRouteError(res, err, 'خطا در خواندن اعلان‌ها.');
    }
  });

  app.post('/api/work-center/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          markNotificationReadTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            String(req.params.id)
          );
          return { statusCode: 200, body: { ok: true } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در علامت‌گذاری اعلان.');
    }
  });

  app.post('/api/work-center/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => {
          const updated = markAllNotificationsReadTx(db, {
            userId: s.userId,
            businessId: s.businessId,
            name: s.name,
            role: s.role,
          });
          return { statusCode: 200, body: { ok: true, updated } };
        },
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      sendRouteError(res, err, 'خطا در علامت‌گذاری همه اعلان‌ها.');
    }
  });
}
