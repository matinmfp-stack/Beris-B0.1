import { describe, expect, it } from 'vitest';
import { getApplicationGuide, getMyWorkSummary, type AssistantWorkTask } from '../applicationKnowledge.ts';

describe('Beris application awareness', () => {
  it('only suggests destinations allowed by the authenticated permission set', () => {
    const salesGuide = getApplicationGuide('فاکتور فروش', ['sales.customer.read', 'sales.invoice.create']);
    expect(salesGuide.matched).toBe(true);
    expect(salesGuide.items).toHaveLength(1);
    expect(salesGuide.items[0]).toMatchObject({
      id: 'sales',
      targetSection: 'business',
      targetSubTab: 'sales',
    });

    const financeOnly = getApplicationGuide('فاکتور فروش', ['finance.check.read']);
    expect(financeOnly.matched).toBe(false);
    expect(financeOnly.items).toHaveLength(0);
  });

  it('returns only active direct tasks for the current user and excludes sensitive or team-only work', () => {
    const base: AssistantWorkTask = {
      id: 'task_1',
      title: 'پیگیری فاکتور',
      description: 'با مشتری تماس گرفته شود.',
      creatorId: 'user_2',
      assigneeId: 'user_1',
      sensitive: false,
      status: 'in_progress',
      priority: 'high',
      dueDateIso: '2026-12-20',
      relatedDocLabel: 'INV-001',
      relatedEntityType: 'invoice',
      relatedEntityId: 'inv_1',
    };
    const tasks: AssistantWorkTask[] = [
      base,
      { ...base, id: 'task_2', title: 'کار ایجادشده توسط من', creatorId: 'user_1', assigneeId: 'user_3', dueDateIso: '2026-12-21' },
      { ...base, id: 'task_3', title: 'وظیفه محرمانه', sensitive: true },
      { ...base, id: 'task_4', title: 'وظیفه هم‌تیمی', creatorId: 'user_2', assigneeId: 'user_3' },
      { ...base, id: 'task_5', title: 'تکمیل‌شده', status: 'completed' },
    ];

    const result = getMyWorkSummary(tasks, 'user_1', '2026-12-21');
    expect(result.total).toBe(2);
    expect(result.overdueCount).toBe(1);
    expect(result.dueTodayCount).toBe(1);
    expect(result.tasks.map((task) => task.id)).toEqual(['task_1', 'task_2']);
  });
});
