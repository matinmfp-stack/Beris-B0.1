// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import {
  DailyClosingSheet,
  type DailyClosingBriefData,
} from '../experience/DailyClosingSheet.tsx';

function makeBrief(overrides?: Partial<DailyClosingBriefData>): DailyClosingBriefData {
  return {
    dateIso: '2026-12-20',
    dateJalali: '۱۴۰۵/۰۹/۲۹',
    tomorrowIso: '2026-12-21',
    roleId: 'admin',
    dataScope: 'full',
    metrics: {
      tasksCompletedToday: 3,
      tasksOpenCount: 2,
      tasksOverdueCount: 1,
      pendingApprovalsCount: 1,
      pendingOcrCount: 2,
      missionsCompletedToday: 1,
      missionsFailedToday: 0,
      missionsWaitingApproval: 1,
      openRisksCount: 1,
      salesTodayRial: 15_000_000,
      purchasesTodayRial: 0,
      totalLiquidRial: 250_000_000,
      confirmedInvoicesToday: 2,
    },
    completedTasksToday: [],
    openTasks: [
      {
        id: 't1',
        title: 'پیگیری چک برگشتی شرکت بهار',
        status: 'open',
        priority: 'high',
        dueDateIso: '2026-12-19',
        assigneeName: 'حسابدار',
        isOverdue: true,
        canAct: true,
      },
    ],
    overdueTasks: [],
    pendingApprovalsPreview: [],
    openRisks: [
      {
        id: 'risk_bounced_checks',
        category: 'check',
        severity: 'critical',
        titleFa: '۱ چک برگشتی باز',
        titleEn: '1 bounced check open',
        detailFa: 'نیازمند پیگیری فوری با مشتری.',
        detailEn: 'Requires immediate follow-up.',
        targetPillar: 'finance_people',
        targetSubTarget: 'checks',
      },
    ],
    tomorrowPriorities: [
      {
        id: 'tp_1',
        titleFa: 'پیگیری چک بهار',
        titleEn: 'Follow up Bahar check',
        reasonFa: 'عقب‌افتاده از دیروز',
        reasonEn: 'Overdue from yesterday',
        kind: 'task',
      },
    ],
    savedLog: null,
    ...overrides,
  };
}

describe('DailyClosingSheet UI (Phase 2D Moment 7)', () => {
  it('renders Persian RTL brief with KPIs, risks, tasks, priorities, and navigates on risk click', async () => {
    const onNavigate = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <DailyClosingSheet
          open
          onClose={onClose}
          authToken="test-token"
          onNavigate={onNavigate}
          loadBriefOverride={async () => makeBrief()}
        />
      </I18nContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('جمع‌بندی پایان روز کاری')).toBeTruthy();
      expect(screen.getByText('پیگیری چک برگشتی شرکت بهار')).toBeTruthy();
      expect(screen.getByText('۱ چک برگشتی باز')).toBeTruthy();
      expect(screen.getByText('پیگیری چک بهار')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('۱ چک برگشتی باز'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('finance_people', 'checks');
  });

  it('renders English LTR brief and hides financial strip for warehouse scope', async () => {
    render(
      <I18nContext.Provider value={buildI18nValue('en', 'toman')}>
        <DailyClosingSheet
          open
          onClose={vi.fn()}
          authToken="test-token"
          loadBriefOverride={async () =>
            makeBrief({
              dataScope: 'warehouse',
              metrics: {
                ...makeBrief().metrics,
                salesTodayRial: null,
                purchasesTodayRial: null,
                totalLiquidRial: null,
                confirmedInvoicesToday: null,
              },
              openTasks: [],
            })
          }
        />
      </I18nContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText('Daily Closing Brief')).toBeTruthy();
      expect(screen.getByText('No open tasks remain in Work Center.')).toBeTruthy();
    });
    expect(screen.queryByText(/Sales today:/i)).toBeNull();
    expect(screen.queryByText(/Live liquidity:/i)).toBeNull();
  });

  it('shows recoverable error banner with retry button on load failure', async () => {
    let calls = 0;
    const loader = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('Network offline');
      return makeBrief();
    });

    render(
      <I18nContext.Provider value={buildI18nValue('en', 'toman')}>
        <DailyClosingSheet
          open
          onClose={vi.fn()}
          authToken="test-token"
          loadBriefOverride={loader}
        />
      </I18nContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Network offline');
    });

    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() => {
      expect(screen.getByText('1 bounced check open')).toBeTruthy();
    });
  });
});
