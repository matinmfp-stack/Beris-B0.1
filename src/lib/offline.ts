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
  detectedAt: string;
}

const CACHE_KEY_PREFIX = 'bahar_workspace_cache_v2_';
const QUEUE_KEY = 'bahar_offline_mutation_queue_v2';
const CONFLICTS_KEY = 'bahar_offline_conflicts_v1';

function scopedKey(base: string, scope?: OfflineScope): string {
  if (!scope?.businessId || !scope?.userId) return base;
  return `${base}_${scope.businessId}_${scope.userId}`;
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
