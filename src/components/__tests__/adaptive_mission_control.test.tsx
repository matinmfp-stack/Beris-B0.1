// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdaptiveMissionControl } from '../home/AdaptiveMissionControl.tsx';
import type {
  BusinessActivityItem,
  CriticalAlertItem,
  HomePriorityItem,
  IntelligenceInsightItem,
} from '../../services/homeAggregation.ts';

const trace = {
  label: 'تطبیق موجودی',
  formula: 'stockQty <= reorderPoint',
  documentIds: ['SKU-1'],
  details: ['سرنگ ۵ سی‌سی'],
  timestampIso: '2026-12-22T09:00:00.000Z',
};

const priority = {
  id: 'priority-stock-1',
  kind: 'stock',
  titleFa: 'موجودی سرنگ رو به اتمام است',
  titleEn: 'Syringe stock is running low',
  reasonFa: 'موجودی به نقطه سفارش رسیده است.',
  reasonEn: 'Stock reached its reorder point.',
  severity: 'high',
  ownerLabelFa: 'انباردار',
  ownerLabelEn: 'Warehouse',
  sourceLabelFa: 'موجودی کالا',
  sourceLabelEn: 'Inventory',
  statusLabelFa: 'باز',
  statusLabelEn: 'Open',
  ctaLabelFa: 'بررسی موجودی',
  ctaLabelEn: 'Review stock',
  rankScore: 70,
  rankReasonFa: 'نزدیک به نقطه سفارش',
  target: { pillar: 'workflow', subTarget: 'inventory' },
  trace,
} as unknown as HomePriorityItem;

const alert = {
  id: 'alert-1',
  signature: 'stockout:prd_1',
  severity: 'critical',
  category: 'stockout',
  titleFa: 'کمبود موجودی بحرانی',
  titleEn: 'Critical stock shortage',
  reasonFa: 'موجودی صفر است.',
  reasonEn: 'Stock is zero.',
  sourceLabelFa: 'موجودی',
  impactFa: 'توقف سفارش',
  target: { pillar: 'workflow', subTarget: 'inventory' },
  trace,
} as unknown as CriticalAlertItem;

const insight = {
  id: 'insight-1',
  isReliable: true,
  confidenceNoteFa: 'داده قطعی',
  confidenceNoteEn: 'Deterministic data',
  observationFa: 'سه قلم کالا به نقطه سفارش رسیده‌اند.',
  observationEn: 'Three items reached reorder point.',
  dataSourceFa: 'کاتالوگ کالا',
  whyItMattersFa: 'ریسک تأمین',
  possibleImpactFa: 'تأخیر',
  suggestedActionFa: 'سفارش خرید را بررسی کنید.',
  asOfIso: '2026-12-22T09:00:00.000Z',
  trace,
} as unknown as IntelligenceInsightItem;

const activity = {
  id: 'activity-1',
  eventType: 'stock.updated',
  titleFa: 'به‌روزرسانی موجودی',
  summary: 'شمارش انبار ثبت شد.',
  actorName: 'رضا',
  actorType: 'human',
  targetType: 'product',
  targetId: 'prd_1',
  timestampIso: '2026-12-22T09:00:00.000Z',
  sourceLabelFa: 'گزارش ممیزی',
} as BusinessActivityItem;

describe('Adaptive Mission Control', () => {
  afterEach(() => cleanup());

  it('shows scoped priorities, alerts, insight and recent audit activity', () => {
    render(
      <AdaptiveMissionControl
        priorities={[priority]}
        alerts={[alert]}
        insights={[insight]}
        activities={[activity]}
        isEn={false}
        onOpenTarget={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    expect(screen.getByTestId('adaptive-mission-control')).toBeTruthy();
    expect(screen.getByText('موجودی سرنگ رو به اتمام است')).toBeTruthy();
    expect(screen.getByText('جزئیات و دلیل هر هشدار در فید هشدارهای بحرانی پایین داشبورد آمده است.')).toBeTruthy();
    expect(screen.getByText('سه قلم کالا به نقطه سفارش رسیده‌اند.')).toBeTruthy();
    expect(screen.getByText('به‌روزرسانی موجودی')).toBeTruthy();
  });

  it('navigates to the authorized operational destination and inspects insight source', () => {
    const onOpenTarget = vi.fn();
    const onInspectTrace = vi.fn();
    render(
      <AdaptiveMissionControl
        priorities={[priority]}
        alerts={[]}
        insights={[insight]}
        activities={[]}
        isEn={false}
        onOpenTarget={onOpenTarget}
        onInspectTrace={onInspectTrace}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'بازکردن: موجودی سرنگ رو به اتمام است' }));
    expect(onOpenTarget).toHaveBeenCalledWith('workflow', 'inventory');
    fireEvent.click(screen.getByRole('button', { name: /مشاهده منبع تحلیل/ }));
    expect(onInspectTrace).toHaveBeenCalledWith(trace);
  });

  it('does not repeat FEFO expiry items already shown in the specialist inventory feed', () => {
    const expiryPriority = {
      ...priority,
      id: 'priority-expiry-1',
      kind: 'expiry',
      titleFa: '۱ بچ نزدیک به انقضا',
      titleEn: '1 batch nearing expiry',
    } as unknown as HomePriorityItem;
    render(
      <AdaptiveMissionControl
        priorities={[expiryPriority]}
        alerts={[]}
        insights={[]}
        activities={[]}
        isEn={false}
        onOpenTarget={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );
    expect(screen.queryByText('۱ بچ نزدیک به انقضا')).toBeNull();
  });

  it('uses an honest empty state when there are no visible signals', () => {
    render(
      <AdaptiveMissionControl
        priorities={[]}
        alerts={[]}
        insights={[]}
        activities={[]}
        isEn={false}
        onOpenTarget={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );
    expect(screen.getByText('مورد فوری برای نمایش وجود ندارد')).toBeTruthy();
  });
});
