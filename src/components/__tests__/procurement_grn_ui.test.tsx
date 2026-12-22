// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { EnterpriseOpsView } from '../enterprise/EnterpriseOpsView.tsx';
import { loadOfflineReadCache, type OfflineScope } from '../../lib/offline.ts';

const workspace = {
  products: [{
    id: 'prd_glove',
    businessId: 'biz_1',
    sku: 'GLV-01',
    name: 'دستکش نیتریل',
    unit: 'بسته',
    unitPriceRial: 150_000,
    costPriceRial: 100_000,
    stockQty: 10,
    minStockThreshold: 2,
  }],
  warehouses: [{
    id: 'wh_main',
    businessId: 'biz_1',
    name: 'انبار مرکزی',
    code: 'WH-01',
    location: '',
    isDefault: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  }],
  parties: [],
  users: [],
  invoices: [{
    id: 'inv_supplier_1',
    businessId: 'biz_1',
    number: 'DRAFT-1001',
    type: 'purchase',
    status: 'draft',
    partyId: 'supplier_1',
    partyName: 'تأمین تجهیزات پارس',
    issueDateIso: '2026-12-22',
    dueDateIso: '2026-12-22',
    lines: [{ productId: 'prd_glove', description: 'دستکش نیتریل', qty: 10, unit: 'بسته', unitPriceRial: 100_000 }],
    grandTotalRial: 1_000_000,
  }],
} as unknown as WorkspaceSnapshot;

const offlineBuyerWorkspace = {
  ...workspace,
  authContext: {
    userId: 'usr_buyer_1',
    businessId: 'biz_1',
    baseUserRole: 'buyer',
    effectiveRoleId: 'buyer',
    activeRoles: ['buyer'],
    active: true,
    isOwnerOrAdmin: false,
    permissions: ['procurement.request.create'],
    scopes: {
      warehouseScope: 'all',
      allowedWarehouseIds: [],
      customerScope: 'all',
      allowedCustomerGroupIds: [],
      payrollAllowed: false,
      costPriceAllowed: false,
    },
    limits: {
      approvalLimitRial: 0,
      requiresSecondApproverAboveRial: null,
      canOverrideAfterHours: false,
    },
    moduleEntitlements: [],
    resolvedAtIso: '2026-12-22T08:00:00.000Z',
  },
} as unknown as WorkspaceSnapshot;

const offlineReadOnlyWorkspace = {
  ...offlineBuyerWorkspace,
  authContext: { ...offlineBuyerWorkspace.authContext!, permissions: [] },
} as unknown as WorkspaceSnapshot;

const procurement = {
  requisitions: [],
  orders: [{
    id: 'po_1',
    number: 'PO-1001',
    supplierId: 'supplier_1',
    supplierName: 'تأمین تجهیزات پارس',
    warehouseId: 'wh_main',
    status: 'ordered',
    totalAmountRial: 1_000_000,
    lines: [{
      productId: 'prd_glove',
      productName: 'دستکش نیتریل',
      qty: 10,
      unitPriceRial: 100_000,
    }],
    createdAtIso: '2026-12-22T08:00:00.000Z',
  }],
  grns: [],
  inspections: [],
  matches: [],
  permissions: { canApprove: false, canReceive: true, canMatch: false },
};

function mockResponse(body: unknown, ok = true, status = ok ? 200 : 400) {
  return {
    ok,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

interface OfflineQueueMutation {
  url: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  expectedVersion?: number;
  idempotencyKey: string;
  description: string;
}

interface ProcurementViewOverrides {
  workspace?: WorkspaceSnapshot;
  isOffline?: boolean;
  authToken?: string | null;
  offlineScope?: OfflineScope;
  pendingQueueCount?: number;
  onQueueOfflineMutation?: (mutation: OfflineQueueMutation) => number;
}

function procurementView(overrides: ProcurementViewOverrides = {}) {
  return (
    <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
      <EnterpriseOpsView
        workspace={workspace}
        authToken="test-token"
        onRefreshWorkspace={async () => undefined}
        {...overrides}
      />
    </I18nContext.Provider>
  );
}

function renderProcurement(
  fetchMock: ReturnType<typeof vi.fn>,
  overrides: ProcurementViewOverrides = {}
) {
  vi.stubGlobal('fetch', fetchMock);
  return render(procurementView(overrides));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('procurement goods receipt UI', () => {
  it('restores only the current user’s last authorized procurement snapshot while offline', async () => {
    localStorage.clear();
    const scope: OfflineScope = { businessId: 'biz_1', userId: 'usr_warehouse_1' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/enterprise/procurement') return mockResponse(procurement);
      throw new Error('Unexpected offline network request.');
    });
    const view = renderProcurement(fetchMock, { offlineScope: scope });

    expect(await screen.findByText('PO-1001')).toBeTruthy();
    expect(loadOfflineReadCache<typeof procurement>('enterprise_procurement', scope)?.data.orders[0].id).toBe('po_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    view.rerender(procurementView({ isOffline: true, authToken: null, offlineScope: scope }));
    expect(await screen.findByTestId('offline-procurement-snapshot')).toBeTruthy();
    expect(screen.getByText('PO-1001')).toBeTruthy();
    expect(screen.getByText(/آخرین نسخه ذخیره‌شده/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    view.rerender(procurementView({
      isOffline: true,
      authToken: null,
      offlineScope: { businessId: 'biz_1', userId: 'usr_different' },
    }));
    expect(await screen.findByText(/نسخه ذخیره‌شده‌ای از تدارکات برای این کاربر وجود ندارد/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('queues an authorized purchase requisition offline without posting it to the server', async () => {
    localStorage.clear();
    const scope: OfflineScope = { businessId: 'biz_1', userId: 'usr_buyer_1' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/enterprise/procurement' && (!init || init.method === 'GET' || init.method === undefined)) {
        return mockResponse(procurement);
      }
      if (String(input) === '/api/enterprise/procurement/requisitions' && init?.method === 'POST') {
        throw new Error('An offline purchase requisition must not be posted before reconnection.');
      }
      throw new Error('Unexpected request: ' + String(input));
    });
    const queueMutation = vi.fn((_mutation: OfflineQueueMutation) => 1);
    const view = renderProcurement(fetchMock, {
      workspace: offlineBuyerWorkspace,
      offlineScope: scope,
    });

    await screen.findByText('PO-1001');
    view.rerender(procurementView({
      workspace: offlineBuyerWorkspace,
      isOffline: true,
      authToken: null,
      offlineScope: scope,
      pendingQueueCount: 0,
      onQueueOfflineMutation: queueMutation,
    }));

    expect(await screen.findByTestId('offline-procurement-snapshot')).toBeTruthy();
    const submit = screen.getByRole('button', { name: 'ثبت درخواست خرید' });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByPlaceholderText('تعداد'), { target: { value: '4' } });
    fireEvent.change(screen.getByPlaceholderText('قیمت واحد برآوردی (ریال)'), { target: { value: '110000' } });
    fireEvent.click(submit);

    await waitFor(() => expect(queueMutation).toHaveBeenCalledTimes(1));
    expect(queueMutation.mock.calls[0][0]).toMatchObject({
      url: '/api/enterprise/procurement/requisitions',
      method: 'POST',
      idempotencyKey: expect.stringMatching(/^idem_/),
      description: 'ثبت درخواست خرید برای دستکش نیتریل',
      body: {
        lines: [{ productId: 'prd_glove', qty: 4, unitPriceRial: 110_000 }],
      },
    });
    expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url) === '/api/enterprise/procurement/requisitions' && init?.method === 'POST'
    )).toHaveLength(0);
    expect(await screen.findByText(/درخواست خرید برای «دستکش نیتریل» در صف امن ذخیره شد/)).toBeTruthy();
  });

  it('does not allow an offline purchase requisition without the cached server permission', async () => {
    localStorage.clear();
    const scope: OfflineScope = { businessId: 'biz_1', userId: 'usr_buyer_1' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/enterprise/procurement') return mockResponse(procurement);
      throw new Error('Unexpected request: ' + String(input));
    });
    const queueMutation = vi.fn((_mutation: OfflineQueueMutation) => 1);
    const view = renderProcurement(fetchMock, {
      workspace: offlineReadOnlyWorkspace,
      offlineScope: scope,
    });

    await screen.findByText('PO-1001');
    view.rerender(procurementView({
      workspace: offlineReadOnlyWorkspace,
      isOffline: true,
      authToken: null,
      offlineScope: scope,
      onQueueOfflineMutation: queueMutation,
    }));

    expect(await screen.findByTestId('offline-procurement-snapshot')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'ثبت درخواست خرید' }) as HTMLButtonElement).disabled).toBe(true);
    expect(queueMutation).not.toHaveBeenCalled();
  });

  it('opens the PO receipt sheet, edits accepted and quarantined quantities, then posts the exact scoped payload', async () => {
    let submittedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/enterprise/procurement' && (!init || init.method === 'GET' || init.method === undefined)) {
        return mockResponse(procurement);
      }
      if (url === '/api/enterprise/procurement/grns' && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return mockResponse({ id: 'grn_1', number: 'GRN-1001', status: 'qc_pending' });
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`);
    });

    renderProcurement(fetchMock);
    expect(await screen.findByText('PO-1001')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ثبت رسید' }));
    expect(await screen.findByRole('dialog', { name: 'ثبت رسید کالا برای PO-1001' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('سالم'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('قرنطینه'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('آسیب‌دیده'), { target: { value: '0' } });

    fireEvent.click(screen.getByRole('button', { name: 'ثبت نهایی رسید کالا' }));
    await waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody).toMatchObject({
      poId: 'po_1',
      supplierId: 'supplier_1',
      warehouseId: 'wh_main',
      lines: [{
        productId: 'prd_glove',
        acceptedQty: 2,
        quarantinedQty: 1,
        damagedQty: 0,
        unitCostRial: 100_000,
      }],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/enterprise/procurement/grns', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer test-token',
        'Idempotency-Key': expect.any(String),
      }),
    }));
  });

  it('keeps the sheet open and shows the server validation error when posting is rejected', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/enterprise/procurement' && (!init || init.method === 'GET' || init.method === undefined)) {
        return mockResponse(procurement);
      }
      if (url === '/api/enterprise/procurement/grns' && init?.method === 'POST') {
        return mockResponse({ error: 'مقدار دریافتی از مانده سفارش بیشتر است.' }, false, 400);
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`);
    });

    renderProcurement(fetchMock);
    await screen.findByText('PO-1001');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت رسید' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت نهایی رسید کالا' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('مقدار دریافتی از مانده سفارش بیشتر است');
    expect(screen.getByRole('dialog', { name: 'ثبت رسید کالا برای PO-1001' })).toBeTruthy();
  });

  it('queues a GRN offline with a stable idempotency key and refreshes procurement when the queue drains', async () => {
    let procurementReads = 0;
    const synced = {
      ...procurement,
      grns: [{
        id: 'grn_queued_1',
        number: 'GRN-1001',
        poId: 'po_1',
        supplierName: 'تأمین تجهیزات پارس',
        status: 'posted',
        totalReceivedValueRial: 300_000,
        receivedDateIso: '2026-12-22',
        lines: [{
          productId: 'prd_glove',
          productName: 'دستکش نیتریل',
          orderedQty: 10,
          acceptedQty: 3,
          quarantinedQty: 1,
          damagedQty: 0,
          unitCostRial: 100_000,
        }],
      }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/enterprise/procurement' && (!init || init.method === 'GET' || init.method === undefined)) {
        procurementReads += 1;
        return mockResponse(procurementReads > 1 ? synced : procurement);
      }
      if (url === '/api/enterprise/procurement/grns' && init?.method === 'POST') {
        throw new Error('A queued offline receipt must not be posted before reconnection.');
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`);
    });
    const scope: OfflineScope = { businessId: 'biz_1', userId: 'usr_warehouse_1' };
    const queueMutation = vi.fn((_mutation: OfflineQueueMutation) => 1);
    const view = renderProcurement(fetchMock, { offlineScope: scope });

    await screen.findByText('PO-1001');
    view.rerender(procurementView({
      isOffline: true,
      offlineScope: scope,
      pendingQueueCount: 0,
      onQueueOfflineMutation: queueMutation,
    }));

    fireEvent.click(screen.getByRole('button', { name: 'ثبت رسید' }));
    await screen.findByRole('dialog', { name: 'ثبت رسید کالا برای PO-1001' });
    fireEvent.change(screen.getByLabelText('سالم'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('قرنطینه'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('آسیب‌دیده'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نهایی رسید کالا' }));

    await waitFor(() => expect(queueMutation).toHaveBeenCalledTimes(1));
    const queued = queueMutation.mock.calls[0][0];
    expect(queued).toMatchObject({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      idempotencyKey: expect.stringMatching(/^idem_/),
      description: 'ثبت رسید کالا برای سفارش PO-1001',
      body: {
        poId: 'po_1',
        supplierId: 'supplier_1',
        warehouseId: 'wh_main',
        lines: [{
          productId: 'prd_glove',
          acceptedQty: 3,
          quarantinedQty: 1,
          damagedQty: 0,
          unitCostRial: 100_000,
        }],
      },
    });
    expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url) === '/api/enterprise/procurement/grns' && init?.method === 'POST'
    )).toHaveLength(0);
    expect(await screen.findByText(/رسید کالا برای سفارش PO-1001 در صف آفلاین ذخیره شد/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    view.rerender(procurementView({
      isOffline: true,
      offlineScope: scope,
      pendingQueueCount: 1,
      onQueueOfflineMutation: queueMutation,
    }));
    view.rerender(procurementView({
      isOffline: false,
      offlineScope: scope,
      pendingQueueCount: 0,
      onQueueOfflineMutation: queueMutation,
    }));
    expect(await screen.findByText('GRN-1001')).toBeTruthy();
    expect(procurementReads).toBeGreaterThan(1);
  });

  it('does not expose a receipt action when the server says the current user cannot receive goods', async () => {
    const restricted = {
      ...procurement,
      permissions: { ...procurement.permissions, canReceive: false },
    };
    const fetchMock = vi.fn(async () => mockResponse(restricted));

    renderProcurement(fetchMock);
    await screen.findByText('PO-1001');
    expect(screen.queryByRole('button', { name: 'ثبت رسید' })).toBeNull();
  });
  it('runs three-way match for the selected PO, cleared GRN and supplier invoice, then displays discrepancies', async () => {
    const ready = {
      ...procurement,
      grns: [{
        id: 'grn_1',
        number: 'GRN-1001',
        poId: 'po_1',
        supplierName: 'تأمین تجهیزات پارس',
        status: 'posted',
        totalReceivedValueRial: 1_000_000,
        receivedDateIso: '2026-12-22',
        lines: [{
          productId: 'prd_glove',
          productName: 'دستکش نیتریل',
          orderedQty: 10,
          acceptedQty: 10,
          quarantinedQty: 0,
          damagedQty: 0,
          unitCostRial: 100_000,
        }],
      }],
      permissions: { ...procurement.permissions, canMatch: true },
    };
    const discrepancyText = 'اختلاف تعداد برای دستکش نیتریل';
    const saved = {
      ...ready,
      matches: [{
        id: 'match_1',
        poId: 'po_1',
        grnId: 'grn_1',
        invoiceId: 'inv_supplier_1',
        status: 'discrepancy',
        summary: {
          poNumber: 'PO-1001',
          grnNumber: 'GRN-1001',
          invoiceNumber: 'DRAFT-1001',
          discrepancyCount: 1,
          orderRemainingQty: 0,
        },
        discrepancies: [{ kind: 'qty_mismatch', detailFa: discrepancyText }],
      }],
    };
    const matched = {
      ...saved,
      matches: [{
        ...saved.matches[0],
        status: 'matched',
        summary: { ...saved.matches[0].summary, discrepancyCount: 0 },
        discrepancies: [],
      }],
    };
    let currentData: unknown = ready;
    let submittedBody: Record<string, unknown> | null = null;
    let matchPostCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/enterprise/procurement' && (!init || init.method === 'GET' || init.method === undefined)) {
        return mockResponse(currentData);
      }
      if (url === '/api/enterprise/procurement/three-way-match' && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        matchPostCount += 1;
        currentData = matchPostCount === 1 ? saved : matched;
        return mockResponse(matchPostCount === 1
          ? { status: 'discrepancy', discrepancies: [{ detailFa: discrepancyText }] }
          : { status: 'matched', discrepancies: [] });
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`);
    });

    renderProcurement(fetchMock);
    await screen.findByText('PO-1001');
    fireEvent.change(screen.getByLabelText('سفارش خرید برای تطبیق'), { target: { value: 'po_1' } });
    fireEvent.change(screen.getByLabelText('رسید کالا برای تطبیق'), { target: { value: 'grn_1' } });
    fireEvent.change(screen.getByLabelText('فاکتور تأمین‌کننده برای تطبیق'), { target: { value: 'inv_supplier_1' } });
    fireEvent.click(screen.getByRole('button', { name: 'اجرای تطبیق سه‌طرفه' }));

    await waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody).toEqual({
      poId: 'po_1',
      grnId: 'grn_1',
      invoiceId: 'inv_supplier_1',
      toleranceBps: 100,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/enterprise/procurement/three-way-match', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer test-token',
        'Idempotency-Key': expect.any(String),
      }),
    }));
    expect(await screen.findByText(discrepancyText)).toBeTruthy();

    // A discrepancy can be recalculated after the bill is corrected.
    fireEvent.change(screen.getByLabelText('فاکتور تأمین‌کننده برای تطبیق'), { target: { value: 'inv_supplier_1' } });
    fireEvent.click(screen.getByRole('button', { name: 'اجرای تطبیق سه‌طرفه' }));
    await waitFor(() => expect(matchPostCount).toBe(2));
    await waitFor(() => expect(screen.getAllByText(/مطابق/).length).toBeGreaterThan(0));
  });

  it('does not show three-way matching controls without the server permission', async () => {
    const fetchMock = vi.fn(async () => mockResponse(procurement));
    renderProcurement(fetchMock);
    await screen.findByText('PO-1001');
    expect(screen.queryByRole('button', { name: 'اجرای تطبیق سه‌طرفه' })).toBeNull();
  });

});
