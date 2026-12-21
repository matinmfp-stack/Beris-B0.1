// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiAdvisorDrawer, type AdvisorPersonalMemory } from '../AiAdvisorDrawer.tsx';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';

afterEach(() => cleanup());

function workspaceFixture(): WorkspaceSnapshot {
  return {
    business: { id: 'biz_memory_test', name: 'کسب‌وکار آزمایشی', tradeSegment: 'medical' },
    journalEntries: [],
    invoices: [],
    checks: [],
    parties: [],
    products: [],
    reviewQueue: [],
    warehouses: [],
    userPolicies: [],
  } as unknown as WorkspaceSnapshot;
}

function renderDrawer(params: {
  onLoadPersonalMemories: () => Promise<AdvisorPersonalMemory[]>;
  onDeletePersonalMemory: (id: string) => Promise<void>;
}) {
  return render(
    <AiAdvisorDrawer
      open
      workspace={workspaceFixture()}
      onClose={vi.fn()}
      onAskAdvisor={vi.fn().mockResolvedValue({
        conversationId: 'conv_1',
        providerName: 'test',
        reply: 'پاسخ آزمایشی',
        suggestedActions: [],
      })}
      onLoadLatestConversation={vi.fn().mockResolvedValue(null)}
      onLoadPersonalMemories={params.onLoadPersonalMemories}
      onDeletePersonalMemory={params.onDeletePersonalMemory}
      onRunCommand={vi.fn().mockResolvedValue(undefined)}
      onNavigate={vi.fn()}
      onOpenQuickAction={vi.fn()}
    />
  );
}

describe('AI advisor private memory panel', () => {
  it('loads memories only when opened and deletes only the selected item', async () => {
    const memory: AdvisorPersonalMemory = {
      id: 'mem_1',
      memoryType: 'workflow',
      title: 'روش بررسی سفارش خرید',
      content: 'ابتدا سفارش خرید را با پیش‌فاکتور تأمین‌کننده تطبیق بده.',
      createdAtIso: '2026-12-21T10:00:00.000Z',
      updatedAtIso: '2026-12-21T10:00:00.000Z',
    };
    const onLoadPersonalMemories = vi.fn().mockResolvedValue([memory]);
    const onDeletePersonalMemory = vi.fn().mockResolvedValue(undefined);

    renderDrawer({ onLoadPersonalMemories, onDeletePersonalMemory });

    expect(onLoadPersonalMemories).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'حافظه شخصی من' }));

    expect(await screen.findByText('روش بررسی سفارش خرید')).toBeTruthy();
    expect(screen.getByText('ابتدا سفارش خرید را با پیش‌فاکتور تأمین‌کننده تطبیق بده.')).toBeTruthy();
    expect(screen.getByText('روش کار')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'حذف حافظه روش بررسی سفارش خرید' }));
    await waitFor(() => expect(onDeletePersonalMemory).toHaveBeenCalledWith('mem_1'));
    await waitFor(() => expect(screen.queryByText('روش بررسی سفارش خرید')).toBeNull());
  });

  it('shows an explicit empty state when this user has no saved memories', async () => {
    const onLoadPersonalMemories = vi.fn().mockResolvedValue([]);
    renderDrawer({
      onLoadPersonalMemories,
      onDeletePersonalMemory: vi.fn().mockResolvedValue(undefined),
    });

    fireEvent.click(screen.getByRole('button', { name: 'حافظه شخصی من' }));
    expect(await screen.findByText(/هنوز موردی ذخیره نشده است/)).toBeTruthy();
  });
});
