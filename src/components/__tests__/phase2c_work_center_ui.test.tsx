// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkCenterInboxResponse } from '../../types/workCenter.ts';
import { WorkCenterView } from '../workcenter/WorkCenterView.tsx';

function makeFixture(overrides: Partial<WorkCenterInboxResponse> = {}): WorkCenterInboxResponse {
  return {
    items: [
      {
        id: 'task:tsk_1',
        kind: 'task',
        sourceModule: 'TaskService',
        sourceRecordId: 'tsk_1',
        title: 'تطبیق موجودی سرنگ‌ها',
        shortDescription: 'بررسی قفسه اصلی انبار',
        currentOwnerName: 'رضا انباردار',
        senderName: 'علی مدیر',
        priority: 'high',
        priorityScore: 95,
        priorityReasonFa: 'اولویت بالا · گذشته از موعد SLA',
        dueDateIso: '2026-12-10',
        createdAtIso: '2026-12-08T08:00:00Z',
        statusLabelFa: 'باز',
        statusKey: 'open',
        needsAction: true,
        allowedActions: ['accepted', 'in_progress', 'blocked', 'cancelled'],
        sensitivity: 'normal',
        orgScope: 'انبار مرکزی',
        sla: {
          dueDateIso: '2026-12-10',
          status: 'overdue',
          labelFa: '۱۲ ساعت تأخیر',
          overdueHours: 12,
          isEstimate: false,
          timezone: 'Asia/Tehran',
        },
        task: {
          id: 'tsk_1',
          businessId: 'biz_1',
          title: 'تطبیق موجودی سرنگ‌ها',
          description: 'تعداد واقعی با سیستم تطبیق داده شود.',
          creatorId: 'u_owner',
          creatorName: 'علی مدیر',
          assigneeId: 'u_wh',
          assigneeName: 'رضا انباردار',
          priority: 'high',
          sensitive: false,
          dueDateIso: '2026-12-10',
          status: 'open',
          dependencyIds: [],
          attachmentRefs: [],
          comments: [],
          history: [],
          createdAtIso: '2026-12-08T08:00:00Z',
          updatedAtIso: '2026-12-08T08:00:00Z',
        },
      },
      {
        id: 'approval:draft_invoice:inv_1',
        kind: 'approval',
        sourceModule: 'draft_invoice',
        sourceRecordId: 'inv_1',
        title: 'تأیید فاکتور P-202 · تأمین‌کننده دارو',
        shortDescription: 'پیش‌نویس خرید',
        currentOwnerName: 'علی مدیر',
        senderName: 'سارا حسابدار',
        priority: 'high',
        priorityScore: 105,
        priorityReasonFa: 'اثر مالی بالا',
        dueDateIso: '2026-12-20',
        createdAtIso: '2026-12-18T08:00:00Z',
        statusLabelFa: 'در انتظار تأیید',
        statusKey: 'draft',
        needsAction: true,
        allowedActions: ['approve', 'reject', 'request_changes'],
        sensitivity: 'high',
        orgScope: 'انبار مرکزی',
        sla: {
          dueDateIso: '2026-12-20',
          status: 'on_track',
          labelFa: '۲۴ ساعت مانده',
          remainingHours: 24,
          isEstimate: false,
          timezone: 'Asia/Tehran',
        },
        approval: {
          id: 'draft_invoice:inv_1',
          domainKind: 'draft_invoice',
          entityId: 'inv_1',
          title: 'تأیید فاکتور P-202 · تأمین‌کننده دارو',
          subtitle: 'پیش‌نویس خرید',
          requesterId: 'u_acc',
          requesterName: 'سارا حسابدار',
          whyAssignedFa: 'تأیید نهایی اسناد پیش‌نویس',
          amountRial: 90_000_000,
          impactSummaryFa: 'خروج وجه ۹,۰۰۰,۰۰۰ تومان',
          policyCompatible: false,
          policyNoteFa: 'بالاتر از سقف تأیید فردی',
          hasDiscrepancy: false,
          onApproveEffectFa: 'سند در دفتر کل ثبت می‌شود.',
          onRejectEffectFa: 'پیش‌نویس باقی می‌ماند.',
          canApprove: false,
          blockedReasonFa: 'مبلغ از سقف تأیید فردی بیشتر است.',
          isSelfApprovalBlocked: false,
          requiresSecondApprover: true,
          documentStage: 'draft',
          createdAtIso: '2026-12-18T08:00:00Z',
          priority: 'high',
        },
      },
    ],
    total: 2,
    page: 1,
    pageSize: 20,
    counts: {
      all: 2,
      needsAction: 2,
      priority: 2,
      dueToday: 0,
      overdue: 1,
      waiting: 0,
      completed: 0,
      tasks: 1,
      approvals: 1,
      handoffs: 0,
      missions: 0,
      activity: 0,
      notificationsUnread: 1,
    },
    sourceErrors: [],
    workPods: [{ id: 'pod_1', nameFa: 'تأمین ↔ انبار', memberUserIds: ['u_owner'], openHandoffsCount: 0 }],
    users: [{ id: 'u_wh', name: 'رضا انباردار', role: 'warehouse' }],
    warehouses: [{ id: 'wh_main', name: 'انبار مرکزی' }],
    workload: [{ userId: 'u_wh', userName: 'رضا انباردار', role: 'warehouse', activeTasks: 1, openHandoffs: 0, pendingApprovals: 0, overdueCount: 1 }],
    generatedAtIso: '2026-12-19T08:00:00Z',
    roleId: 'admin',
    withinShift: true,
    shiftLabel: '08:00 – 20:00 (Asia/Tehran)',
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('Phase 2C: WorkCenterView UI', () => {
  it('renders unified inbox, partial-failure banner, priority reasons, and opens ContextualPanel with policy lock', async () => {
    const fetchInbox = vi.fn().mockResolvedValue(
      makeFixture({
        sourceErrors: [{ source: 'ai_mission', message: 'سرویس موقتاً در دسترس نیست' }],
      })
    );

    render(<WorkCenterView fetchInbox={fetchInbox} />);

    await waitFor(() => {
      expect(screen.getByText('مرکز کار یکپارچه')).toBeTruthy();
      expect(screen.getByText('تطبیق موجودی سرنگ‌ها')).toBeTruthy();
      expect(screen.getByText('تأیید فاکتور P-202 · تأمین‌کننده دارو')).toBeTruthy();
    });

    // Partial failure banner is shown without breaking the rest of the list
    expect(screen.getByText(/برخی منابع موقتاً در دسترس نبودند/)).toBeTruthy();
    expect(screen.getByText('محدودیت اختیار')).toBeTruthy();

    // Clicking restricted approval opens ContextualPanel showing blocked reason & disabled Approve button
    fireEvent.click(screen.getByText('تأیید فاکتور P-202 · تأمین‌کننده دارو'));
    await waitFor(() => {
      expect(screen.getByRole('complementary')).toBeTruthy();
      expect(screen.getByText('مبلغ از سقف تأیید فردی بیشتر است.')).toBeTruthy();
      const approveBtn = screen.getByRole('button', { name: /تأیید نهایی/ }) as HTMLButtonElement;
      expect(approveBtn.disabled).toBe(true);
    });
  });

  it('switches tabs/views and renders honest empty & error states', async () => {
    const fetchInbox = vi
      .fn()
      .mockResolvedValueOnce(makeFixture({ items: [], total: 0 }))
      .mockRejectedValueOnce(new Error('خطای اتصال به سرور'));

    render(<WorkCenterView fetchInbox={fetchInbox} />);

    await waitFor(() => {
      expect(screen.getByText('موردی در این نما وجود ندارد')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: /مأموریت‌های AI/ }));
    await waitFor(() => {
      expect(screen.getByText('خطای اتصال به سرور')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'تلاش مجدد' })).toBeTruthy();
    });
  });
});
