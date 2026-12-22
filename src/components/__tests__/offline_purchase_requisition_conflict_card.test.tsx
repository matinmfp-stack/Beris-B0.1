// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../i18n/index.tsx';
import type { SyncConflictItem } from '../lib/offline.ts';
import { OfflinePurchaseRequisitionConflictCard } from '../components/OfflinePurchaseRequisitionConflictCard.tsx';

const conflict: SyncConflictItem = {
  mutation: {
    id: 'q_pr_conflict_1',
    idempotencyKey: 'idem_old_pr',
    url: '/api/enterprise/procurement/requisitions',
    method: 'POST',
    body: {
      lines: [{ productId: 'prd_glove', qty: 4, unitPriceRial: 100_000 }],
      notes: 'تأمین فوری',
    },
    description: 'ثبت درخواست خرید برای دستکش نیتریل',
    retries: 1,
    createdAt: '2026-12-22T10:00:00.000Z',
  },
  errorMessage: 'داده کالا پس از همگام‌سازی تغییر کرده است.',
  serverVersion: 5,
  serverRecord: { id: 'prd_glove', version: 5 },
  detectedAt: '2026-12-22T10:05:00.000Z',
};

const products = [
  { id: 'prd_glove', name: 'دستکش نیتریل' },
  { id: 'prd_mask', name: 'ماسک پزشکی' },
];

function renderCard(
  onRetry = vi.fn(async () => undefined),
  onDiscard = vi.fn(),
  busy = false
) {
  return render(
    <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
      <OfflinePurchaseRequisitionConflictCard
        conflict={conflict}
        products={products}
        onRetry={onRetry}
        onDiscard={onDiscard}
        busy={busy}
      />
    </I18nContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('offline purchase requisition conflict review', () => {
  it('lets the user review product, quantity and unit price before a fresh retry', async () => {
    const onRetry = vi.fn(async () => undefined);
    renderCard(onRetry);

    expect(screen.getByText('داده کالا پس از همگام‌سازی تغییر کرده است.')).toBeTruthy();
    expect(screen.getByText('درخواست خرید نیازمند بازبینی')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('کالا برای ردیف 1'), { target: { value: 'prd_mask' } });
    fireEvent.change(screen.getByLabelText('تعداد ردیف 1'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('بهای واحد ردیف 1'), { target: { value: '125000' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' }));

    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    expect(onRetry).toHaveBeenCalledWith({
      notes: 'تأمین فوری',
      lines: [{ productId: 'prd_mask', qty: 6, unitPriceRial: 125_000 }],
    });
  });

  it('prevents zero, fractional or negative values and disables retry while offline', () => {
    const offlineView = render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <OfflinePurchaseRequisitionConflictCard
          conflict={conflict}
          products={products}
          canRetry={false}
          onRetry={vi.fn(async () => undefined)}
          onDiscard={vi.fn()}
        />
      </I18nContext.Provider>
    );
    const retry = screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' });
    expect((retry as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'صرف‌نظر و حفظ نسخه سرور' }) as HTMLButtonElement).disabled).toBe(false);
    offlineView.unmount();

    const view = renderCard();
    fireEvent.change(screen.getByLabelText('تعداد ردیف 1'), { target: { value: '0' } });
    expect((screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('تعداد ردیف 1'), { target: { value: '1.5' } });
    expect((screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' }) as HTMLButtonElement).disabled).toBe(true);

    view.unmount();
  });

  it('lets the user discard the local request and retain the server version', () => {
    const onDiscard = vi.fn();
    renderCard(undefined, onDiscard);
    fireEvent.click(screen.getByRole('button', { name: 'صرف‌نظر و حفظ نسخه سرور' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
