import type { Express } from 'express';
import { ROLE_WORKSPACE_CONFIGS, userRoleToRoleId } from '../../src/engine/policies.ts';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth.ts';
import { db, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError } from '../services/invoiceLifecycleService.ts';
import {
  addPodPinnedNoteTx,
  createPayrollRunTx,
  createPodHandoffTx,
  createWorkPodTx,
  handoffOcrReviewToPodTx,
  transitionPayrollRunTx,
  upsertUserPolicyTx,
  verifyOcrReviewFieldsTx,
} from '../services/osOperationsService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';

function handleRouteError(res: { status: (code: number) => { json: (body: unknown) => void } }, err: unknown, fallback: string) {
  if (err instanceof HttpServiceError) {
    res.status(err.statusCode).json({ error: err.message, ...(err.details ?? {}) });
    return;
  }
  res.status(400).json({ error: err instanceof Error ? err.message : fallback });
}

export function registerOsCoreRoutes(app: Express): void {
  // Active role workspace configuration + active user policy
  app.get('/api/os/workspace-config', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const policy = loadUserPolicyRow(db, s.businessId, s.userId);
    const effectiveRole = policy?.role ?? userRoleToRoleId(s.role);
    res.json({
      role: effectiveRole,
      workspaceConfig: ROLE_WORKSPACE_CONFIGS[effectiveRole],
      policy,
    });
  });

  // Update granular UserPolicy for a team member (Owner only)
  app.put(
    '/api/os/policies/:userId',
    requireAuth,
    requireRole(['owner']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      try {
        const result = upsertUserPolicyTx(
          db,
          { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
          String(req.params.userId),
          req.body ?? {}
        );
        res.json(result);
      } catch (err) {
        handleRouteError(res, err, 'خطا در ذخیره سیاست دسترسی کاربر.');
      }
    }
  );

  // Create a WorkPod
  app.post('/api/os/pods', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { nameFa, memberUserIds, allowedKinds, autoDraftForTargetRole } = req.body ?? {};
    try {
      const result = createWorkPodTx(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        {
          nameFa: String(nameFa ?? ''),
          memberUserIds: Array.isArray(memberUserIds) ? memberUserIds.map(String) : undefined,
          allowedKinds: Array.isArray(allowedKinds) ? allowedKinds : undefined,
          autoDraftForTargetRole:
            typeof autoDraftForTargetRole === 'boolean' ? autoDraftForTargetRole : undefined,
        }
      );
      res.status(201).json(result);
    } catch (err) {
      handleRouteError(res, err, 'خطا در ایجاد غرفه کاری.');
    }
  });

  // Create a PodHandoffItem inside a WorkPod
  app.post('/api/os/pods/:podId/handoffs', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
    const { kind, titleFa, assignedToUserId, amountRial, lowConfidenceFields, stage } = req.body ?? {};
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createPodHandoffTx(
            db,
            { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
            {
              podId: String(req.params.podId),
              kind,
              titleFa: String(titleFa ?? ''),
              assignedToUserId: typeof assignedToUserId === 'string' ? assignedToUserId : undefined,
              amountRial: typeof amountRial === 'number' ? amountRial : undefined,
              lowConfidenceFields: Array.isArray(lowConfidenceFields) ? lowConfidenceFields.map(String) : undefined,
              stage,
            }
          ),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleRouteError(res, err, 'خطا در ثبت ارجاع غرفه.');
    }
  });

  // Deprecated direct stage mutation endpoint (replaced by validated Work Center handoff commands)
  app.patch('/api/os/handoffs/:itemId/stage', requireAuth, (req: AuthenticatedRequest, res) => {
    res.status(410).json({
      error:
        'این مسیر تغییر مستقیم وضعیت تحویل کار منسوخ و غیرفعال شده است. لطفاً از دستورات رسمی مرکز کار (/api/work-center/handoffs/:id/:op) استفاده کنید.',
      code: 'ENDPOINT_DEPRECATED',
      replacement: '/api/work-center/handoffs/:id/:op',
    });
  });

  // Add a pinned note to a WorkPod
  app.post('/api/os/pods/:podId/notes', requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const { noteFa } = req.body ?? {};
    try {
      const result = addPodPinnedNoteTx(
        db,
        { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
        { podId: String(req.params.podId), noteFa: String(noteFa ?? '') }
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err, 'خطا در ثبت یادداشت غرفه.');
    }
  });

  // Persist explicit verification for OCR < 0.85 fields
  app.post(
    '/api/os/review-queue/:id/verify-fields',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const { fieldKeys } = req.body ?? {};
      if (!Array.isArray(fieldKeys) || fieldKeys.length === 0) {
        res.status(400).json({ error: 'حداقل یک فیلد برای تأیید دستی باید مشخص شود.' });
        return;
      }
      try {
        const result = verifyOcrReviewFieldsTx(
          db,
          { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
          { reviewId: String(req.params.id), fieldKeys: fieldKeys.map(String) }
        );
        res.json(result);
      } catch (err) {
        handleRouteError(res, err, 'خطا در ثبت تأیید فیلدها.');
      }
    }
  );

  // Handoff a verified OCR review item straight into a WorkPod
  app.post(
    '/api/os/review-queue/:id/handoff-to-pod',
    requireAuth,
    requireRole(['owner', 'accountant', 'buyer', 'warehouse', 'salesperson']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
      const { podId, targetWarehouseUserId } = req.body ?? {};
      if (!podId) {
        res.status(400).json({ error: 'شناسه غرفه همکاری الزامی است.' });
        return;
      }
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: handoffOcrReviewToPodTx(
              db,
              { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
              {
                reviewId: String(req.params.id),
                podId: String(podId),
                targetWarehouseUserId: targetWarehouseUserId ? String(targetWarehouseUserId) : undefined,
              }
            ),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleRouteError(res, err, 'خطا در ارجاع فاکتور OCR به غرفه همکاری.');
      }
    }
  );

  // Create a PayrollRun draft
  app.post(
    '/api/hr/payroll-runs',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
      const { periodJalali, adjustmentsByEmployee } = req.body ?? {};
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: createPayrollRunTx(
              db,
              { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
              { periodJalali: String(periodJalali ?? ''), adjustmentsByEmployee }
            ),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleRouteError(res, err, 'خطا در ایجاد لیست حقوق.');
      }
    }
  );

  // Transition PayrollRun lifecycle stage & post balanced JournalEntry on 'posted'
  app.post(
    '/api/hr/payroll-runs/:id/transition',
    requireAuth,
    requireRole(['owner', 'accountant']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || (req.body?.idempotencyKey as string | undefined);
      const { nextStatus } = req.body ?? {};
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 200,
            body: transitionPayrollRunTx(
              db,
              { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role },
              { runId: String(req.params.id), nextStatus }
            ),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleRouteError(res, err, 'خطا در تغییر وضعیت لیست حقوق.');
      }
    }
  );
}
