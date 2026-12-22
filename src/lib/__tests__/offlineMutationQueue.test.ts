// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushOfflineMutationQueue } from '../apiClient.ts';
import { resolveCachedOfflineUser } from '../offline.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import {
  clearOfflineQueueItem,
  enqueueOfflineMutation,
  getOfflineQueue,
  getSyncConflicts,
  loadOfflineReadCache,
  saveOfflineReadCache,
  clearOfflineReadCache,
  type OfflineScope,
} from '../offline.ts';

const scope: OfflineScope = { businessId: 'biz_grn', userId: 'usr_warehouse' };

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('offline cached session identity', () => {
  it('restores only the active user whose business matches the cached permission context', () => {
    const snapshot = {
      business: { id: 'biz_grn' },
      users: [{
        id: 'usr_warehouse',
        businessId: 'biz_grn',
        name: 'انباردار',
        phoneOrEmail: 'warehouse@example.test',
        role: 'warehouse',
        createdAt: '2026-01-01T00:00:00.000Z',
      }],
      authContext: {
        userId: 'usr_warehouse',
        businessId: 'biz_grn',
        baseUserRole: 'warehouse',
        active: true,
      },
    } as unknown as WorkspaceSnapshot;

    expect(resolveCachedOfflineUser(snapshot, 'biz_grn')?.id).toBe('usr_warehouse');
    expect(resolveCachedOfflineUser(snapshot, 'another_business')).toBeNull();
  });

  it('refuses missing, inactive, mismatched, or role-inconsistent cached identities', () => {
    const base = {
      business: { id: 'biz_grn' },
      users: [{
        id: 'usr_warehouse',
        businessId: 'biz_grn',
        name: 'انباردار',
        phoneOrEmail: 'warehouse@example.test',
        role: 'warehouse',
        createdAt: '2026-01-01T00:00:00.000Z',
      }],
      authContext: {
        userId: 'usr_warehouse',
        businessId: 'biz_grn',
        baseUserRole: 'warehouse',
        active: true,
      },
    } as unknown as WorkspaceSnapshot;

    expect(resolveCachedOfflineUser(null, 'biz_grn')).toBeNull();
    expect(resolveCachedOfflineUser({ ...base, authContext: { ...base.authContext!, active: false } } as WorkspaceSnapshot, 'biz_grn')).toBeNull();
    expect(resolveCachedOfflineUser({ ...base, authContext: { ...base.authContext!, userId: 'missing_user' } } as WorkspaceSnapshot, 'biz_grn')).toBeNull();
    expect(resolveCachedOfflineUser({ ...base, authContext: { ...base.authContext!, businessId: 'other_business' } } as WorkspaceSnapshot, 'biz_grn')).toBeNull();
    expect(resolveCachedOfflineUser({ ...base, authContext: { ...base.authContext!, baseUserRole: 'accountant' } } as WorkspaceSnapshot, 'biz_grn')).toBeNull();
  });
});

describe('offline read cache isolation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('stores procurement snapshots only for the exact business and user scope', () => {
    const saved = saveOfflineReadCache('enterprise_procurement', {
      orders: [{ id: 'po_1', number: 'PO-1001' }],
    }, scope);
    expect(saved?.savedAtIso).toBeTruthy();
    expect(loadOfflineReadCache<{ orders: Array<{ id: string }> }>('enterprise_procurement', scope)?.data.orders[0].id).toBe('po_1');
    expect(loadOfflineReadCache('enterprise_procurement', {
      businessId: 'biz_grn',
      userId: 'another_user',
    })).toBeNull();
    expect(loadOfflineReadCache('enterprise_procurement', {
      businessId: 'another_business',
      userId: scope.userId,
    })).toBeNull();

    clearOfflineReadCache('enterprise_procurement', scope);
    expect(loadOfflineReadCache('enterprise_procurement', scope)).toBeNull();
  });

  it('rejects a malformed or invalid-timestamp snapshot instead of trusting it', () => {
    const key = 'bahar_offline_read_cache_v1_biz_grn_usr_warehouse_enterprise_procurement';
    localStorage.setItem(key, JSON.stringify({ savedAtIso: 'not-a-date', data: { canReceive: true } }));
    expect(loadOfflineReadCache('enterprise_procurement', scope)).toBeNull();
  });
});

describe('offline mutation queue replay', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('replays a queued GRN with the original idempotency key and clears it only after success', async () => {
    const body = {
      poId: 'po_1',
      supplierId: 'supplier_1',
      warehouseId: 'wh_main',
      lines: [{ productId: 'prd_glove', acceptedQty: 3, quarantinedQty: 1, damagedQty: 0, unitCostRial: 100_000 }],
    };
    const [item] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      body,
      idempotencyKey: 'idem_grn_001',
      description: 'ثبت رسید کالا برای سفارش PO-1001',
    }, scope);
    const fetchMock = vi.fn(async () => response({ id: 'grn_1', number: 'GRN-1001' }));
    vi.stubGlobal('fetch', fetchMock);
    const onSyncedItem = vi.fn();

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope, onSyncedItem });

    expect(synced).toBe(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/enterprise/procurement/grns', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer session-token',
        'Idempotency-Key': 'idem_grn_001',
      },
      body: JSON.stringify(body),
    });
    expect(onSyncedItem).toHaveBeenCalledWith(item, 0);
    expect(getOfflineQueue(scope)).toHaveLength(0);
    expect(getOfflineQueue({ businessId: 'another_business', userId: 'usr_warehouse' })).toHaveLength(0);
  });

  it('moves a 409 replay into the user-scoped conflict list', async () => {
    const [item] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      body: { poId: 'po_1' },
      idempotencyKey: 'idem_grn_conflict',
      description: 'رسید آفلاین دارای تعارض',
    }, scope);
    vi.stubGlobal('fetch', vi.fn(async () => response({
      error: 'مانده سفارش تغییر کرده است.',
      serverVersion: 4,
      serverRecord: { id: 'po_1', version: 4 },
    }, 409)));
    const onConflictItem = vi.fn();

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope, onConflictItem });

    expect(synced).toBe(0);
    expect(getOfflineQueue(scope)).toHaveLength(0);
    expect(getSyncConflicts(scope)).toMatchObject([{
      mutation: { id: item.id, idempotencyKey: 'idem_grn_conflict' },
      errorMessage: 'مانده سفارش تغییر کرده است.',
      serverVersion: 4,
      statusCode: 409,
      statusCode: 409,
      serverRecord: { id: 'po_1', version: 4 },
    }]);
    expect(getSyncConflicts({ businessId: 'another_business', userId: 'usr_warehouse' })).toHaveLength(0);
    expect(onConflictItem.mock.calls[0][0]).toHaveLength(1);
  });

  it('moves permanent validation, permission and missing-resource errors into scoped conflicts', async () => {
    const statuses = [
      { status: 400, message: 'داده درخواست معتبر نیست.' },
      { status: 403, message: 'مجوز این عملیات لغو شده است.' },
      { status: 404, message: 'کالای مرجع پیدا نشد.' },
      { status: 422, message: 'تعداد درخواست معتبر نیست.' },
    ];
    for (let index = 0; index < statuses.length; index++) {
      enqueueOfflineMutation({
        url: '/api/enterprise/procurement/requisitions',
        method: 'POST',
        body: { lines: [{ productId: 'prd_' + index, qty: 2, unitPriceRial: 100_000 }] },
        idempotencyKey: 'idem_client_error_' + statuses[index].status,
        description: 'درخواست خرید ' + statuses[index].status,
      }, scope);
    }
    const fetchMock = vi.fn(async () => {
      const next = statuses.shift();
      return response({ error: next?.message }, next?.status ?? 500);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onConflictItem = vi.fn();

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope, onConflictItem });

    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getOfflineQueue(scope)).toHaveLength(0);
    expect(getSyncConflicts(scope).map((item) => item.statusCode)).toEqual([422, 404, 403, 400]);
    expect(getSyncConflicts(scope).map((item) => item.errorMessage)).toEqual([
      'تعداد درخواست معتبر نیست.',
      'کالای مرجع پیدا نشد.',
      'مجوز این عملیات لغو شده است.',
      'داده درخواست معتبر نیست.',
    ]);
    expect(onConflictItem).toHaveBeenCalledTimes(4);
    expect(getSyncConflicts({ businessId: 'another_business', userId: scope.userId })).toHaveLength(0);
  });

  it('keeps queued requests untouched after 401 and waits for a fresh sign-in', async () => {
    const [first] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/requisitions',
      method: 'POST',
      body: { lines: [{ productId: 'prd_glove', qty: 2, unitPriceRial: 100_000 }] },
      idempotencyKey: 'idem_unauthorized_1',
      description: 'درخواست خرید اول',
    }, scope);
    const [second] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      body: { poId: 'po_1' },
      idempotencyKey: 'idem_unauthorized_2',
      description: 'رسید دوم',
    }, scope);
    const fetchMock = vi.fn(async () => response({ error: 'نشست معتبر نیست.' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const synced = await flushOfflineMutationQueue({ token: 'expired-token', scope });

    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getOfflineQueue(scope)).toMatchObject([
      { id: first.id, retries: 0 },
      { id: second.id, retries: 0 },
    ]);
    expect(getSyncConflicts(scope)).toHaveLength(0);
  });

  it('retains rate-limited requests for a later retry', async () => {
    const [item] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/requisitions',
      method: 'POST',
      body: { lines: [{ productId: 'prd_glove', qty: 2, unitPriceRial: 100_000 }] },
      idempotencyKey: 'idem_rate_limited',
      description: 'درخواست خرید محدودشده',
    }, scope);
    vi.stubGlobal('fetch', vi.fn(async () => response({ error: 'کمی بعد دوباره تلاش کنید.' }, 429)));

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope });

    expect(synced).toBe(0);
    expect(getOfflineQueue(scope)).toMatchObject([{ id: item.id, retries: 1 }]);
    expect(getSyncConflicts(scope)).toHaveLength(0);
  });

  it('moves permanent validation, permission and missing-resource errors into scoped conflicts', async () => {
    const statuses = [
      { status: 400, message: 'داده درخواست معتبر نیست.' },
      { status: 403, message: 'مجوز این عملیات لغو شده است.' },
      { status: 404, message: 'کالای مرجع پیدا نشد.' },
      { status: 422, message: 'تعداد درخواست معتبر نیست.' },
    ];
    for (let index = 0; index < statuses.length; index++) {
      enqueueOfflineMutation({
        url: '/api/enterprise/procurement/requisitions',
        method: 'POST',
        body: { lines: [{ productId: 'prd_' + index, qty: 2, unitPriceRial: 100_000 }] },
        idempotencyKey: 'idem_client_error_' + statuses[index].status,
        description: 'درخواست خرید ' + statuses[index].status,
      }, scope);
    }
    const fetchMock = vi.fn(async () => {
      const next = statuses.shift();
      return response({ error: next?.message }, next?.status ?? 500);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onConflictItem = vi.fn();

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope, onConflictItem });

    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getOfflineQueue(scope)).toHaveLength(0);
    expect(getSyncConflicts(scope).map((item) => item.statusCode)).toEqual([422, 404, 403, 400]);
    expect(getSyncConflicts(scope).map((item) => item.errorMessage)).toEqual([
      'تعداد درخواست معتبر نیست.',
      'کالای مرجع پیدا نشد.',
      'مجوز این عملیات لغو شده است.',
      'داده درخواست معتبر نیست.',
    ]);
    expect(onConflictItem).toHaveBeenCalledTimes(4);
    expect(getSyncConflicts({ businessId: 'another_business', userId: scope.userId })).toHaveLength(0);
  });

  it('keeps queued requests untouched after 401 and waits for a fresh sign-in', async () => {
    const [first] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/requisitions',
      method: 'POST',
      body: { lines: [{ productId: 'prd_glove', qty: 2, unitPriceRial: 100_000 }] },
      idempotencyKey: 'idem_unauthorized_1',
      description: 'درخواست خرید اول',
    }, scope);
    const [second] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      body: { poId: 'po_1' },
      idempotencyKey: 'idem_unauthorized_2',
      description: 'رسید دوم',
    }, scope);
    const fetchMock = vi.fn(async () => response({ error: 'نشست معتبر نیست.' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const synced = await flushOfflineMutationQueue({ token: 'expired-token', scope });

    expect(synced).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getOfflineQueue(scope)).toMatchObject([
      { id: first.id, retries: 0 },
      { id: second.id, retries: 0 },
    ]);
    expect(getSyncConflicts(scope)).toHaveLength(0);
  });

  it('retains rate-limited requests for a later retry', async () => {
    const [item] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/requisitions',
      method: 'POST',
      body: { lines: [{ productId: 'prd_glove', qty: 2, unitPriceRial: 100_000 }] },
      idempotencyKey: 'idem_rate_limited',
      description: 'درخواست خرید محدودشده',
    }, scope);
    vi.stubGlobal('fetch', vi.fn(async () => response({ error: 'کمی بعد دوباره تلاش کنید.' }, 429)));

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope });

    expect(synced).toBe(0);
    expect(getOfflineQueue(scope)).toMatchObject([{ id: item.id, retries: 1 }]);
    expect(getSyncConflicts(scope)).toHaveLength(0);
  });

  it('retains the queued mutation after a retryable server failure', async () => {
    const [item] = enqueueOfflineMutation({
      url: '/api/enterprise/procurement/grns',
      method: 'POST',
      body: { poId: 'po_1' },
      idempotencyKey: 'idem_grn_retry',
      description: 'رسید نیازمند تلاش دوباره',
    }, scope);
    vi.stubGlobal('fetch', vi.fn(async () => response({ error: 'موقتاً در دسترس نیست' }, 503)));

    const synced = await flushOfflineMutationQueue({ token: 'session-token', scope });

    expect(synced).toBe(0);
    expect(getOfflineQueue(scope)).toMatchObject([{ id: item.id, retries: 1 }]);
    clearOfflineQueueItem(item.id, scope);
  });
});
