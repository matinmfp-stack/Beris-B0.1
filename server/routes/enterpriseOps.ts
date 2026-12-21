import type { Express } from 'express';
import { type AuthenticatedRequest, requireAuth } from '../auth.ts';
import { db } from '../db.ts';
import {
  requireAnyPermission,
  requirePermission,
  resolveEffectiveAuthContext,
} from '../services/authorizationService.ts';
import {
  createSalesOrderInvoiceDraftTx,
  HttpServiceError,
} from '../services/invoiceLifecycleService.ts';
import {
  assignPositionToUserTx,
  createDepartmentTx,
  createPermissionDelegationTx,
  createPositionTx,
  getOrganizationOverview,
  revokePermissionDelegationTx,
  revokePositionAssignmentTx,
} from '../services/organizationService.ts';
import {
  createPurchaseOrderTx,
  createPurchaseRequisitionTx,
  decidePurchaseRequisitionTx,
  getProcurementOverview,
  postGoodsReceiptTx,
  resolveQualityInspectionTx,
  runThreeWayMatchTx,
} from '../services/procurementService.ts';
import {
  createMixedSettlementTx,
  getSettlementOverview,
  reverseSettlementPaymentTx,
} from '../services/settlementService.ts';
import {
  createSalesOrderTx,
  dispatchDeliveryOrderTx,
  getSalesLogisticsOverview,
  reserveSalesOrderInventoryTx,
  updateDeliveryStatusTx,
} from '../services/salesLogisticsService.ts';
import {
  createBankAccountTx,
  getTreasuryOverview,
  importBankStatementsTx,
  reverseStatementMatchTx,
  runMultiSignalReconciliationTx,
} from '../services/treasuryService.ts';
import {
  addDocumentVersionTx,
  createDocumentTx,
  createQuarantineReturnTx,
  createSupportTicketTx,
  getDocumentsOverview,
  getSupportOverview,
  resolveSupportTicketTx,
} from '../services/supportDocsService.ts';
import { executeIdempotentMutation } from '../services/transaction.ts';
import {
  commitOnboardingImportTx,
  stageOnboardingImportTx,
} from '../services/dataImportService.ts';

function handleErr(
  res: { status: (code: number) => { json: (body: unknown) => void } },
  err: unknown,
  fallback: string
) {
  if (err instanceof HttpServiceError) {
    res.status(err.statusCode).json({ error: err.message, ...(err.details ?? {}) });
    return;
  }
  res.status(400).json({ error: err instanceof Error ? err.message : fallback });
}

function actorFrom(req: AuthenticatedRequest) {
  const s = req.session!;
  return { userId: s.userId, businessId: s.businessId, name: s.name, role: s.role };
}

export function registerEnterpriseOpsRoutes(app: Express): void {
  // ── V2.0 Centralized Effective Permissions Endpoint ──
  app.get('/api/auth/effective-permissions', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(resolveEffectiveAuthContext(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در محاسبه دسترسی‌های مؤثر.');
    }
  });

  // ── A2 / C1: Organization, Positions, Multi-Assignments & Delegations ──
  app.get('/api/enterprise/org', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(getOrganizationOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت ساختار سازمانی.');
    }
  });

  app.post('/api/enterprise/org/departments', requireAuth, requirePermission('system.org.manage'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createDepartmentTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ایجاد واحد سازمانی.');
    }
  });

  app.post('/api/enterprise/org/positions', requireAuth, requirePermission('system.permissions.manage'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createPositionTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ایجاد سمت سازمانی.');
    }
  });

  app.post('/api/enterprise/org/assignments', requireAuth, requirePermission('system.permissions.manage'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: assignPositionToUserTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در انتساب سمت.');
    }
  });

  app.post(
    '/api/enterprise/org/assignments/:id/revoke',
    requireAuth,
    requirePermission('system.permissions.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(revokePositionAssignmentTx(db, actorFrom(req), String(req.params.id)));
      } catch (err) {
        handleErr(res, err, 'خطا در لغو انتساب سمت.');
      }
    }
  );

  app.post(
    '/api/enterprise/org/delegations',
    requireAuth,
    requirePermission('system.permissions.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.status(201).json(createPermissionDelegationTx(db, actorFrom(req), req.body ?? {}));
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت تفویض اختیار.');
      }
    }
  );

  app.post(
    '/api/enterprise/org/delegations/:id/revoke',
    requireAuth,
    requirePermission('system.permissions.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          revokePermissionDelegationTx(
            db,
            actorFrom(req),
            String(req.params.id),
            typeof req.body?.reason === 'string' ? req.body.reason : undefined
          )
        );
      } catch (err) {
        handleErr(res, err, 'خطا در لغو تفویض اختیار.');
      }
    }
  );

  // ── A4 / B1: Procurement Lifecycle (PR -> PO -> GRN -> QC -> 3-Way Match) ──
  app.get('/api/enterprise/procurement', requireAuth, requirePermission('procurement.supplier.read'), (req: AuthenticatedRequest, res) => {
    try {
      res.json(getProcurementOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت اطلاعات تدارکات.');
    }
  });

  app.post(
    '/api/enterprise/procurement/requisitions',
    requireAuth,
    requirePermission('procurement.request.create'),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: createPurchaseRequisitionTx(db, actorFrom(req), req.body ?? {}),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت درخواست خرید.');
      }
    }
  );

  app.post(
    '/api/enterprise/procurement/requisitions/:id/decision',
    requireAuth,
    requirePermission('procurement.request.approve'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          decidePurchaseRequisitionTx(db, actorFrom(req), {
            prId: String(req.params.id),
            decision: req.body?.decision === 'reject' ? 'reject' : 'approve',
            reason: req.body?.reason,
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در تصمیم‌گیری روی درخواست خرید.');
      }
    }
  );

  app.post('/api/enterprise/procurement/orders', requireAuth, requirePermission('procurement.purchase_order.create'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createPurchaseOrderTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در صدور سفارش خرید.');
    }
  });

  app.post(
    '/api/enterprise/procurement/grns',
    requireAuth,
    requirePermission('inventory.receipt.confirm', {
      getTarget: (req) => ({ warehouseId: String(req.body?.warehouseId ?? '') || null }),
    }),
    (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: postGoodsReceiptTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت رسید کالا (GRN).');
    }
  });

  app.post(
    '/api/enterprise/procurement/inspections/:id/resolve',
    requireAuth,
    requirePermission('inventory.quality.resolve', {
      getTarget: (req) => {
        const row = db.prepare(
          'SELECT warehouse_id FROM quality_inspections WHERE id = ? AND business_id = ?'
        ).get(String(req.params.id), req.session!.businessId) as { warehouse_id: string } | undefined;
        return { warehouseId: row?.warehouse_id ?? null };
      },
    }),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          resolveQualityInspectionTx(db, actorFrom(req), {
            inspectionId: String(req.params.id),
            acceptedQty: Number(req.body?.acceptedQty ?? 0),
            damagedQty: Number(req.body?.damagedQty ?? 0),
            notes: req.body?.notes,
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت نتیجه کنترل کیفیت.');
      }
    }
  );

  app.post(
    '/api/enterprise/procurement/three-way-match',
    requireAuth,
    requirePermission('procurement.three_way_match.manage'),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
      try {
        const result = executeIdempotentMutation(db, {
          businessId: s.businessId,
          idempotencyKey: idemKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: runThreeWayMatchTx(db, actorFrom(req), req.body ?? {}),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleErr(res, err, 'خطا در اجرای کنترل سه‌طرفه.');
      }
    }
  );

  // ── A6 / A7: Independent Financial Settlements & Multi-Invoice Allocations ──
  app.get('/api/enterprise/settlements', requireAuth, requirePermission('finance.settlement.read'), (req: AuthenticatedRequest, res) => {
    try {
      res.json(getSettlementOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت لیست تسویه‌ها.');
    }
  });

  app.post('/api/enterprise/settlements', requireAuth, requirePermission('finance.settlement.create'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createMixedSettlementTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت سند تسویه ترکیبی.');
    }
  });

  app.post(
    '/api/enterprise/settlements/:id/reverse',
    requireAuth,
    requirePermission('finance.settlement.reverse'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          reverseSettlementPaymentTx(db, actorFrom(req), {
            paymentId: String(req.params.id),
            reason: String(req.body?.reason ?? ''),
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در برگردان سند تسویه.');
      }
    }
  );

  // ── A5 / B2 / B4: Sales Orders, Reservations & Logistics ──
  app.get(
    '/api/enterprise/sales-logistics',
    requireAuth,
    requireAnyPermission(['sales.customer.read', 'inventory.movement.create'], {
      getTarget: (req) => {
        const ctx = resolveEffectiveAuthContext(db, actorFrom(req));
        return { warehouseId: ctx.scopes.allowedWarehouseIds[0] ?? null };
      },
    }),
    (req: AuthenticatedRequest, res) => {
    try {
      res.json(getSalesLogisticsOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت سفارش‌های فروش و ارسال.');
    }
  });

  app.post('/api/enterprise/sales-orders', requireAuth, requirePermission('sales.order.manage'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createSalesOrderTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت سفارش فروش.');
    }
  });

  app.post(
    '/api/enterprise/sales-orders/:id/invoice-draft',
    requireAuth,
    requirePermission('sales.order.manage'),
    (req: AuthenticatedRequest, res) => {
      const session = req.session!;
      const idempotencyKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
      try {
        const result = executeIdempotentMutation(db, {
          businessId: session.businessId,
          idempotencyKey,
          method: req.method,
          path: req.path,
          execute: () => ({
            statusCode: 201,
            body: createSalesOrderInvoiceDraftTx(db, actorFrom(req), String(req.params.id)),
          }),
        });
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        handleErr(res, err, 'خطا در ایجاد پیش‌نویس فاکتور از سفارش فروش.');
      }
    }
  );

  app.post(
    '/api/enterprise/sales-orders/:id/reserve',
    requireAuth,
    requireAnyPermission(['sales.order.manage', 'inventory.movement.create'], {
      getTarget: (req) => {
        const row = db.prepare(
          'SELECT warehouse_id FROM sales_orders WHERE id = ? AND business_id = ?'
        ).get(String(req.params.id), req.session!.businessId) as { warehouse_id: string } | undefined;
        return { warehouseId: row?.warehouse_id ?? null };
      },
    }),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(reserveSalesOrderInventoryTx(db, actorFrom(req), String(req.params.id)));
      } catch (err) {
        handleErr(res, err, 'خطا در رزرو موجودی.');
      }
    }
  );

  app.post(
    '/api/enterprise/deliveries',
    requireAuth,
    requireAnyPermission(['sales.order.manage', 'inventory.movement.create'], {
      getTarget: (req) => {
        const row = db.prepare(
          'SELECT warehouse_id FROM sales_orders WHERE id = ? AND business_id = ?'
        ).get(String(req.body?.salesOrderId ?? ''), req.session!.businessId) as { warehouse_id: string } | undefined;
        return { warehouseId: row?.warehouse_id ?? null };
      },
    }),
    (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: dispatchDeliveryOrderTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ارسال حواله تحویل.');
    }
  });

  app.post(
    '/api/enterprise/deliveries/:id/status',
    requireAuth,
    requireAnyPermission(['sales.order.manage', 'inventory.movement.create'], {
      getTarget: (req) => {
        const row = db.prepare(
          'SELECT warehouse_id FROM delivery_orders WHERE id = ? AND business_id = ?'
        ).get(String(req.params.id), req.session!.businessId) as { warehouse_id: string } | undefined;
        return { warehouseId: row?.warehouse_id ?? null };
      },
    }),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          updateDeliveryStatusTx(db, actorFrom(req), {
            deliveryId: String(req.params.id),
            status: req.body?.status === 'failed' || req.body?.status === 'returned' ? req.body.status : 'delivered',
            proofOfDeliveryNote: req.body?.proofOfDeliveryNote,
            failureReason: req.body?.failureReason,
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت وضعیت تحویل.');
      }
    }
  );

  // ── B5: Treasury & Multi-Signal Bank Statement Reconciliation ──
  app.get('/api/enterprise/treasury', requireAuth, requirePermission('finance.bank_account.read'), (req: AuthenticatedRequest, res) => {
    try {
      res.json(getTreasuryOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت اطلاعات خزانه‌داری.');
    }
  });

  app.post('/api/enterprise/treasury/accounts', requireAuth, requirePermission('finance.bank_reconciliation.manage'), (req: AuthenticatedRequest, res) => {
    try {
      res.status(201).json(createBankAccountTx(db, actorFrom(req), req.body ?? {}));
    } catch (err) {
      handleErr(res, err, 'خطا در ایجاد حساب بانکی.');
    }
  });

  app.post(
    '/api/enterprise/treasury/statements/prepare',
    requireAuth,
    requirePermission('finance.bank_reconciliation.manage'),
    (req: AuthenticatedRequest, res) => {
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
            body: stageOnboardingImportTx(db, actorFrom(req), {
              kind: 'bank_statements',
              rows: req.body?.rows ?? [],
              sourceName: req.body?.sourceName,
              sourceFormat: req.body?.sourceFormat ?? 'csv',
            }),
          }),
        });
        res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
      } catch (err) {
        handleErr(res, err, 'خطا در آماده‌سازی صورت‌حساب بانکی.');
      }
    }
  );

  app.post(
    '/api/enterprise/treasury/statements/batches/:batchId/commit',
    requireAuth,
    requirePermission('finance.bank_reconciliation.manage'),
    (req: AuthenticatedRequest, res) => {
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
            body: commitOnboardingImportTx(db, actorFrom(req), String(req.params.batchId)),
          }),
        });
        res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت قطعی صورت‌حساب بانکی.');
      }
    }
  );

  app.post(
    '/api/enterprise/treasury/statements/import',
    requireAuth,
    requirePermission('finance.bank_reconciliation.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.status(201).json(importBankStatementsTx(db, actorFrom(req), req.body ?? {}));
      } catch (err) {
        handleErr(res, err, 'خطا در ورود صورت‌حساب بانکی.');
      }
    }
  );

  app.post(
    '/api/enterprise/treasury/reconcile',
    requireAuth,
    requirePermission('finance.bank_reconciliation.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(runMultiSignalReconciliationTx(db, actorFrom(req), req.body ?? {}));
      } catch (err) {
        handleErr(res, err, 'خطا در تطبیق بانکی.');
      }
    }
  );

  app.post(
    '/api/enterprise/treasury/statements/:id/reverse',
    requireAuth,
    requirePermission('finance.bank_reconciliation.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(reverseStatementMatchTx(db, actorFrom(req), String(req.params.id)));
      } catch (err) {
        handleErr(res, err, 'خطا در لغو تطبیق بانکی.');
      }
    }
  );

  // ── B9: Customer Support Tickets & Quarantine Returns ──
  app.get('/api/enterprise/support', requireAuth, requirePermission('support.ticket.manage'), (req: AuthenticatedRequest, res) => {
    try {
      res.json(getSupportOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت تیکت‌ها و مرجوعی‌ها.');
    }
  });

  app.post('/api/enterprise/support/tickets', requireAuth, requirePermission('support.ticket.manage'), (req: AuthenticatedRequest, res) => {
    try {
      res.status(201).json(createSupportTicketTx(db, actorFrom(req), req.body ?? {}));
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت تیکت پشتیبانی.');
    }
  });

  app.post(
    '/api/enterprise/support/tickets/:id/status',
    requireAuth,
    requirePermission('support.ticket.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          resolveSupportTicketTx(db, actorFrom(req), {
            ticketId: String(req.params.id),
            status:
              req.body?.status === 'closed' || req.body?.status === 'in_progress'
                ? req.body.status
                : 'resolved',
            resolutionNote: req.body?.resolutionNote,
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در به‌روزرسانی تیکت.');
      }
    }
  );

  app.post('/api/enterprise/support/returns', requireAuth, requirePermission('sales.return.create'), (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    const idemKey = req.header('Idempotency-Key') || req.body?.idempotencyKey;
    try {
      const result = executeIdempotentMutation(db, {
        businessId: s.businessId,
        idempotencyKey: idemKey,
        method: req.method,
        path: req.path,
        execute: () => ({
          statusCode: 201,
          body: createQuarantineReturnTx(db, actorFrom(req), req.body ?? {}),
        }),
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت مرجوعی قرنطینه.');
    }
  });

  // ── B10: Unified Versioned Document Center ──
  app.get('/api/enterprise/documents', requireAuth, requirePermission('documents.internal.read'), (req: AuthenticatedRequest, res) => {
    try {
      res.json(getDocumentsOverview(db, actorFrom(req)));
    } catch (err) {
      handleErr(res, err, 'خطا در دریافت مرکز اسناد.');
    }
  });

  app.post('/api/enterprise/documents', requireAuth, requirePermission('documents.internal.manage'), (req: AuthenticatedRequest, res) => {
    try {
      res.status(201).json(createDocumentTx(db, actorFrom(req), req.body ?? {}));
    } catch (err) {
      handleErr(res, err, 'خطا در ثبت سند.');
    }
  });

  app.post(
    '/api/enterprise/documents/:id/version',
    requireAuth,
    requirePermission('documents.internal.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        res.json(
          addDocumentVersionTx(db, actorFrom(req), {
            documentId: String(req.params.id),
            note: String(req.body?.note ?? ''),
            referenceUrlOrCode: req.body?.referenceUrlOrCode,
          })
        );
      } catch (err) {
        handleErr(res, err, 'خطا در ثبت نسخه جدید سند.');
      }
    }
  );
}
