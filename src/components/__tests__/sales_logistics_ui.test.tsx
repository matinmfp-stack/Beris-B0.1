// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { formatToman } from '../../engine/money.ts';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import type { SalesLogisticsOverview } from '../enterprise/SalesLogisticsTab.tsx';

const { mutateApiJsonMock, createIdempotencyKeyMock } = vi.hoisted(() => ({
  mutateApiJsonMock: vi.fn(),
  createIdempotencyKeyMock: vi.fn(() => 'ui-test-idempotency'),
}));

vi.mock('../../lib/apiClient.ts', () => ({
  mutateApiJson: mutateApiJsonMock,
  createIdempotencyKey: createIdempotencyKeyMock,
}));

import { SalesLogisticsTab } from '../enterprise/SalesLogisticsTab.tsx';
import { GlassSheet } from '../os/GlassPrimitives.tsx';

const workspace = {
  parties: [{ id: 'party-1', name: 'داروخانه بهار' }],
  warehouses: [{ id: 'wh-1', name: 'انبار مرکزی' }],
  products: [
    { id: 'product-1', name: 'سرنگ ۵ سی‌سی', unitPriceRial: 50_000 },
    { id: 'product-2', name: 'دستکش نیتریل', unitPriceRial: 20_000 },
  ],
} as unknown as WorkspaceSnapshot;

function makeData(overrides: Partial<SalesLogisticsOverview> = {}): SalesLogisticsOverview {
  return {
    orders: [],
    reservations: [],
    deliveries: [],
    permissions: { canCreateOrder: true, canDispatch: true, canReturnDelivery: true },
    ...overrides,
  };
}

function renderSalesTab(data = makeData(), onSuccess = vi.fn().mockResolvedValue(undefined), onError = vi.fn()) {
  return render(
    <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
      <SalesLogisticsTab
        data={data}
        workspace={workspace}
        authToken="test-token"
        onSuccess={onSuccess}
        onError={onError}
      />
    </I18nContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SalesLogisticsTab — real user interaction', () => {
  it('opens an uncluttered order sheet, calculates the total, submits Toman as Rial, and closes on success', async () => {
    mutateApiJsonMock.mockResolvedValue({ id: 'so-created' });
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    renderSalesTab(makeData(), onSuccess);

    // The page starts with a clear primary action, not a permanently expanded form.
    expect(screen.queryByLabelText('کالا')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /ثبت سفارش جدید/ }));

    const dialog = screen.getByRole('dialog', { name: 'ثبت سفارش فروش' });
    const productSelects = within(dialog).getAllByLabelText('کالا');
    fireEvent.change(productSelects[0], { target: { value: 'product-1' } });
    fireEvent.change(within(dialog).getAllByLabelText('تعداد')[0], { target: { value: '2' } });
    fireEvent.change(within(dialog).getAllByLabelText('قیمت واحد (تومان)')[0], { target: { value: '125000' } });

    fireEvent.click(within(dialog).getByRole('button', { name: 'افزودن کالا' }));
    const nextProductSelects = within(dialog).getAllByLabelText('کالا');
    fireEvent.change(nextProductSelects[1], { target: { value: 'product-2' } });
    fireEvent.change(within(dialog).getAllByLabelText('تعداد')[1], { target: { value: '3' } });
    fireEvent.change(within(dialog).getAllByLabelText('قیمت واحد (تومان)')[1], { target: { value: '30000' } });

    // 2 × 125,000 + 3 × 30,000 = 340,000 Toman.
    expect(dialog.textContent).toContain(formatToman(3_400_000));

    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت پیش‌نویس سفارش' }));
    await waitFor(() => expect(mutateApiJsonMock).toHaveBeenCalledTimes(1));
    expect(mutateApiJsonMock).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/enterprise/sales-orders',
      method: 'POST',
      token: 'test-token',
      body: {
        partyId: 'party-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'product-1', qty: 2, unitPriceRial: 1_250_000 },
          { productId: 'product-2', qty: 3, unitPriceRial: 300_000 },
        ],
      },
    }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'ثبت سفارش فروش' })).toBeNull());
  });

  it('submits several remaining products in one dispatch instead of forcing one shipment per line', async () => {
    mutateApiJsonMock.mockResolvedValue({ id: 'delivery-created' });
    const data = makeData({
      orders: [{
        id: 'so-1',
        number: 'SO-1001',
        partyId: 'party-1',
        partyName: 'داروخانه بهار',
        warehouseId: 'wh-1',
        status: 'reserved',
        lines: [
          { productId: 'product-1', productName: 'سرنگ ۵ سی‌سی', qty: 5, unitPriceRial: 50_000, deliveredQty: 0 },
          { productId: 'product-2', productName: 'دستکش نیتریل', qty: 4, unitPriceRial: 20_000, deliveredQty: 1 },
        ],
        totalAmountRial: 330_000,
        expectedDeliveryIso: null,
        notes: '',
        createdAtIso: '2026-12-21T08:00:00.000Z',
        invoiceId: null,
        invoiceNumber: null,
        invoiceReady: false,
      }],
    });
    renderSalesTab(data);

    fireEvent.click(screen.getByRole('button', { name: /آماده‌سازی ارسال/ }));
    const dialog = screen.getByRole('dialog', { name: 'ارسال سفارش SO-1001' });
    const quantities = within(dialog).getAllByLabelText('مقدار ارسال');
    fireEvent.change(quantities[0], { target: { value: '2' } });
    fireEvent.change(quantities[1], { target: { value: '1' } });

    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت حواله ارسال' }));
    await waitFor(() => expect(mutateApiJsonMock).toHaveBeenCalledTimes(1));
    expect(mutateApiJsonMock).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/enterprise/deliveries',
      method: 'POST',
      body: {
        salesOrderId: 'so-1',
        driverName: '',
        lines: [
          { productId: 'product-1', qty: 2 },
          { productId: 'product-2', qty: 1 },
        ],
      },
    }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'ارسال سفارش SO-1001' })).toBeNull());
  });

  it('shows a recoverable error inside the order sheet and keeps the entered data open', async () => {
    mutateApiJsonMock.mockRejectedValue(new Error('موجودی انبار کافی نیست.'));
    renderSalesTab();

    fireEvent.click(screen.getByRole('button', { name: /ثبت سفارش جدید/ }));
    const dialog = screen.getByRole('dialog', { name: 'ثبت سفارش فروش' });
    fireEvent.change(within(dialog).getAllByLabelText('کالا')[0], { target: { value: 'product-1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت پیش‌نویس سفارش' }));

    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('موجودی انبار کافی نیست.'));
    expect(screen.getByRole('dialog', { name: 'ثبت سفارش فروش' })).toBeTruthy();
    expect(within(dialog).getAllByLabelText('کالا')[0]).toHaveProperty('value', 'product-1');
  });

  it('does not show creation actions to a role without order permission', () => {
    renderSalesTab(makeData({
      permissions: { canCreateOrder: false, canDispatch: false, canReturnDelivery: false },
    }));
    expect(screen.queryByRole('button', { name: /ثبت سفارش جدید/ })).toBeNull();
  });
});

describe('GlassSheet — keyboard and focus behavior', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open sheet</button>
        <GlassSheet
          open={open}
          title="Test sheet"
          onClose={() => setOpen(false)}
          footer={<button type="button">Save</button>}
        >
          <label>
            Name
            <input aria-label="Name" />
          </label>
        </GlassSheet>
      </>
    );
  }

  it('moves focus into the sheet, traps Tab, closes on Escape and restores trigger focus', async () => {
    render(
      <I18nContext.Provider value={buildI18nValue('en', 'toman')}>
        <Harness />
      </I18nContext.Provider>
    );
    const trigger = screen.getByRole('button', { name: 'Open sheet' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Test sheet' });
    const nameInput = screen.getByLabelText('Name');
    expect(document.activeElement).toBe(nameInput);

    const closeButton = within(dialog).getByRole('button', { name: 'Close' });
    const saveButton = within(dialog).getByRole('button', { name: 'Save' });
    closeButton.focus();
    fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(saveButton);

    nameInput.focus();
    fireEvent.keyDown(nameInput, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Test sheet' })).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('');
  });
});
