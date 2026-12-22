// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import type { SyncConflictItem } from '../../lib/offline.ts';
import { OfflineGrnConflictCard } from '../OfflineGrnConflictCard.tsx';

const conflict: SyncConflictItem = {
  mutation: {
    id: 'q_grn_conflict_1',
    idempotencyKey: 'idem_old_request',
    url: '/api/enterprise/procurement/grns',
    method: 'POST',
    body: {
      poId: 'po_1',
      supplierId: 'supplier_1',
      warehouseId: 'wh_main',
      receivedDateIso: '2026-12-22',
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 4,
        quarantinedQty: 1,
        damagedQty: 0,
        unitCostRial: 100_000,
      }],
    },
    description: 'ثبت رسید کالا برای سفارش PO-1001',
    retries: 1,
    createdAt: '2026-12-22T10:00:00.000Z',
  },
  errorMessage: 'مانده سفارش پس از همگام‌سازی تغییر کرده است.',
  serverVersion: 5,
  serverRecord: { id: 'po_1', version: 5 },
  detectedAt: '2026-12-22T10:05:00.000Z',
};

function renderCard(onRetry = vi.fn(async () => undefined), onDiscard = vi.fn(), canRetry = true, currentConflict = conflict) {
  return render(
    <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
      <OfflineGrnConflictCard
        conflict={currentConflict}
        products={[{ id: 'prd_glove', name: 'دستکش نیتریل' }]}
        canRetry={canRetry}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />
    </I18nContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('offline GRN conflict review', () => {
  it('shows the server conflict and local receipt quantities, then sends the reviewed values', async () => {
    const onRetry = vi.fn(async () => undefined);
    renderCard(onRetry);

    expect(screen.getByText('مانده سفارش پس از همگام‌سازی تغییر کرده است.')).toBeTruthy();
    expect(screen.getByText('دستکش نیتریل')).toBeTruthy();
    expect(screen.getByLabelText('سالم دستکش نیتریل')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('سالم دستکش نیتریل'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' }));

    expect(onRetry).toHaveBeenCalledWith({
      poId: 'po_1',
      supplierId: 'supplier_1',
      warehouseId: 'wh_main',
      receivedDateIso: '2026-12-22',
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 3,
        quarantinedQty: 1,
        damagedQty: 0,
        unitCostRial: 100_000,
      }],
    });
  });

  it('prevents empty, fractional or negative retry quantities', () => {
    renderCard();

    const retry = screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' });
    expect((retry as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(screen.getByLabelText('سالم دستکش نیتریل'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('قرنطینه دستکش نیتریل'), { target: { value: '0' } });
    expect((retry as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('آسیب‌دیده دستکش نیتریل'), { target: { value: '1.5' } });
    expect((retry as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the HTTP status and prevents retry when the current permission is missing', () => {
    const onRetry = vi.fn(async () => undefined);
    const permissionConflict = { ...conflict, statusCode: 403 };
    renderCard(onRetry, vi.fn(), false, permissionConflict);

    expect(screen.getByText(/HTTP 403/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ارسال مجدد پس از اصلاح' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'صرف‌نظر و حفظ نسخه سرور' }) as HTMLButtonElement).disabled).toBe(false);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('lets the user discard the local receipt and keep the server record', () => {
    const onDiscard = vi.fn();
    renderCard(undefined, onDiscard);
    fireEvent.click(screen.getByRole('button', { name: 'صرف‌نظر و حفظ نسخه سرور' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
