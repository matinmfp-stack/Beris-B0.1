import { safeReadJson } from './http.ts';
import {
  clearOfflineQueueItem,
  createClientIdempotencyKey,
  getOfflineQueue,
  getSyncConflicts,
  incrementOfflineRetry,
  recordSyncConflict,
  type OfflineScope,
  type QueuedMutation,
  type SyncConflictItem,
} from './offline.ts';

export class ConflictHttpError extends Error {
  serverVersion?: number;
  serverRecord?: unknown;
  constructor(message: string, serverVersion?: number, serverRecord?: unknown) {
    super(message);
    this.serverVersion = serverVersion;
    this.serverRecord = serverRecord;
  }
}

export const createIdempotencyKey = createClientIdempotencyKey;

export interface FetchApiJsonOptions {
  url: string;
  token: string | null;
  signal?: AbortSignal;
}

export async function fetchApiJson<T = Record<string, unknown>>({
  url,
  token,
  signal,
}: FetchApiJsonOptions): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal,
  });
  return safeReadJson<T>(res, 'دریافت اطلاعات انجام نشد');
}

export interface MutateApiJsonOptions {
  url: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token: string | null;
  body?: unknown;
  expectedVersion?: number;
  idempotencyKey?: string;
}

export async function mutateApiJson<T = Record<string, unknown>>({
  url,
  method,
  token,
  body,
  expectedVersion,
  idempotencyKey,
}: MutateApiJsonOptions): Promise<T> {
  const payload =
    body && typeof body === 'object' && expectedVersion !== undefined
      ? { ...(body as Record<string, unknown>), expectedVersion }
      : body;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });

  if (res.status === 409) {
    const data = await res.json().catch(() => ({}));
    throw new ConflictHttpError(
      data.error || 'تضاد نسخه (Sync Conflict)',
      data.serverVersion,
      data.serverRecord
    );
  }

  return safeReadJson<T>(res, 'عملیات انجام نشد');
}

export interface FlushOfflineQueueOptions {
  token: string;
  scope?: OfflineScope;
  onSyncedItem?: (item: QueuedMutation, remainingCount: number) => void;
  onConflictItem?: (conflicts: SyncConflictItem[], remainingCount: number) => void;
  onAuthExpired?: (item: QueuedMutation) => void;
}

export async function flushOfflineMutationQueue({
  token,
  scope,
  onSyncedItem,
  onConflictItem,
  onAuthExpired,
}: FlushOfflineQueueOptions): Promise<number> {
  const queue = getOfflineQueue(scope);
  if (queue.length === 0) return 0;

  let syncedCount = 0;
  for (const item of queue) {
    try {
      const payload =
        item.body && typeof item.body === 'object' && item.expectedVersion !== undefined
          ? { ...(item.body as Record<string, unknown>), expectedVersion: item.expectedVersion }
          : item.body;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (item.idempotencyKey) {
        headers['Idempotency-Key'] = item.idempotencyKey;
      }

      const res = await fetch(item.url, {
        method: item.method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });

      if (res.ok) {
        await safeReadJson(res).catch(() => ({}));
        const remaining = clearOfflineQueueItem(item.id, scope);
        onSyncedItem?.(item, remaining.length);
        syncedCount++;
      } else if (res.status === 401) {
        // The session has expired. Keep this item and everything after it until the user signs in again.
        onAuthExpired?.(item);
        break;
      } else if (
        res.status === 409 ||
        (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)
      ) {
        const data = await res.json().catch(() => ({}));
        const fallbackMessage = res.status === 403
          ? 'مجوز اجرای این عملیات در نشست فعلی وجود ندارد.'
          : res.status === 404
            ? 'منبع موردنیاز برای این عملیات در سرور پیدا نشد.'
            : res.status === 400 || res.status === 422
              ? 'داده‌های عملیات آفلاین توسط سرور پذیرفته نشد و نیازمند بازبینی است.'
              : res.status === 409
                ? 'تضاد نسخه در همگام‌سازی آفلاین'
                : 'درخواست آفلاین با خطای سرور مواجه شد (HTTP ' + res.status + ').';
        const conflicts = recordSyncConflict(
          {
            mutation: item,
            errorMessage: typeof data.error === 'string' && data.error.trim() ? data.error : fallbackMessage,
            serverVersion: data.serverVersion,
            serverRecord: data.serverRecord,
            statusCode: res.status,
            detectedAt: new Date().toISOString(),
          },
          scope
        );
        // Do not clear the queued mutation unless its conflict record was persisted successfully.
        const conflictPersisted = getSyncConflicts(scope).some((conflict) => conflict.mutation.id === item.id);
        if (!conflictPersisted) {
          incrementOfflineRetry(item.id, scope);
          break;
        }
        const remaining = clearOfflineQueueItem(item.id, scope);
        onConflictItem?.(conflicts, remaining.length);
      } else {
        incrementOfflineRetry(item.id, scope);
      }
    } catch {
      break;
    }
  }
  return syncedCount;
}
