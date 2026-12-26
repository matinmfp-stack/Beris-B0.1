import type { UserAccount } from '../engine/types.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

/**
 * Resolve only the last authenticated user recorded in the cached workspace.
 * This is a read-only offline identity hint, never a server credential.
 */
export function resolveCachedOfflineUser(
  snapshot: WorkspaceSnapshot | null | undefined,
  requestedBusinessId: string
): UserAccount | null {
  if (!snapshot || snapshot.business?.id !== requestedBusinessId) return null;
  const authContext = snapshot.authContext;
  if (
    !authContext ||
    authContext.active !== true ||
    authContext.businessId !== requestedBusinessId ||
    !authContext.userId
  ) {
    return null;
  }
  const cachedUser = snapshot.users?.find((user) => user.id === authContext.userId);
  if (!cachedUser || cachedUser.businessId !== requestedBusinessId) return null;
  if (cachedUser.role !== authContext.baseUserRole) return null;
  return cachedUser;
}

export interface OfflineScope {
  businessId: string;
  userId: string;
}

export interface QueuedMutation {
  id: string;
  idempotencyKey?: string;
  url: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  expectedVersion?: number;
  description: string;
  retries?: number;
  createdAt: string;
}

export interface SyncConflictItem {
  mutation: QueuedMutation;
  errorMessage: string;
  serverVersion?: number;
  serverRecord?: unknown;
  statusCode?: number;
  detectedAt: string;
}

const CACHE_KEY_PREFIX = 'bahar_workspace_cache_v2_';
const QUEUE_KEY = 'bahar_offline_mutation_queue_v2';
const CONFLICTS_KEY = 'bahar_offline_conflicts_v1';
const OFFLINE_READ_CACHE_PREFIX = 'bahar_offline_read_cache_v1_';

function scopedKey(base: string, scope?: OfflineScope): string {
  if (!scope?.businessId || !scope?.userId) return base;
  return `${base}_${scope.businessId}_${scope.userId}`;
}

export interface OfflineReadCache<T> {
  data: T;
  savedAtIso: string;
}

function offlineReadCacheKey(cacheName: string, scope?: OfflineScope): string | null {
  if (!scope?.businessId || !scope?.userId || !cacheName.trim()) return null;
  return `${OFFLINE_READ_CACHE_PREFIX}${encodeURIComponent(scope.businessId)}_${encodeURIComponent(scope.userId)}_${encodeURIComponent(cacheName)}`;
}

export function saveOfflineReadCache<T>(
  cacheName: string,
  data: T,
  scope?: OfflineScope
): OfflineReadCache<T> | null {
  const key = offlineReadCacheKey(cacheName, scope);
  if (!key) return null;
  const value: OfflineReadCache<T> = {
    data,
    savedAtIso: new Date().toISOString(),
  };
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return value;
  } catch {
    return null;
  }
}

export function loadOfflineReadCache<T>(
  cacheName: string,
  scope?: OfflineScope
): OfflineReadCache<T> | null {
  const key = offlineReadCacheKey(cacheName, scope);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineReadCache<T>>;
    if (!parsed || typeof parsed.savedAtIso !== 'string' || !('data' in parsed)) return null;
    const timestamp = Date.parse(parsed.savedAtIso);
    if (!Number.isFinite(timestamp)) return null;
    return { data: parsed.data as T, savedAtIso: parsed.savedAtIso };
  } catch {
    return null;
  }
}

export function clearOfflineReadCache(cacheName: string, scope?: OfflineScope): void {
  const key = offlineReadCacheKey(cacheName, scope);
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage failures
  }
}

export function createClientIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `idem_${crypto.randomUUID()}`;
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function saveWorkspaceCache(businessId: string, snapshot: unknown): void {
  try {
    localStorage.setItem(CACHE_KEY_PREFIX + businessId, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadWorkspaceCache<T>(businessId: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY_PREFIX + businessId);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function getOfflineQueue(scope?: OfflineScope): QueuedMutation[] {
  try {
    const raw = localStorage.getItem(scopedKey(QUEUE_KEY, scope));
    return raw ? (JSON.parse(raw) as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineMutation(
  item: Omit<QueuedMutation, 'id' | 'createdAt' | 'retries'>,
  scope?: OfflineScope
): QueuedMutation[] {
  const queue = getOfflineQueue(scope);
  const next: QueuedMutation[] = [
    ...queue,
    {
      ...item,
      idempotencyKey: item.idempotencyKey || createClientIdempotencyKey(),
      retries: 0,
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: new Date().toISOString(),
    },
  ];
  try {
    localStorage.setItem(scopedKey(QUEUE_KEY, scope), JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function clearOfflineQueueItem(id: string, scope?: OfflineScope): QueuedMutation[] {
  const next = getOfflineQueue(scope).filter((item) => item.id !== id);
  try {
    localStorage.setItem(scopedKey(QUEUE_KEY, scope), JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function incrementOfflineRetry(id: string, scope?: OfflineScope): QueuedMutation[] {
  const next = getOfflineQueue(scope).map((item) =>
    item.id === id ? { ...item, retries: (item.retries ?? 0) + 1 } : item
  );
  try {
    localStorage.setItem(scopedKey(QUEUE_KEY, scope), JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function getSyncConflicts(scope?: OfflineScope): SyncConflictItem[] {
  try {
    const raw = localStorage.getItem(scopedKey(CONFLICTS_KEY, scope));
    return raw ? (JSON.parse(raw) as SyncConflictItem[]) : [];
  } catch {
    return [];
  }
}

export function recordSyncConflict(
  conflict: SyncConflictItem,
  scope?: OfflineScope
): SyncConflictItem[] {
  const list = getSyncConflicts(scope);
  const next = [conflict, ...list.filter((c) => c.mutation.id !== conflict.mutation.id)];
  try {
    localStorage.setItem(scopedKey(CONFLICTS_KEY, scope), JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function dismissSyncConflict(mutationId: string, scope?: OfflineScope): SyncConflictItem[] {
  const next = getSyncConflicts(scope).filter((c) => c.mutation.id !== mutationId);
  try {
    localStorage.setItem(scopedKey(CONFLICTS_KEY, scope), JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
