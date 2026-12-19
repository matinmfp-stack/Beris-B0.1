import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestContextStore {
  requestId: string;
  ipAddress: string;
  actorType: 'human' | 'ai' | 'system';
}

const contextStorage = new AsyncLocalStorage<RequestContextStore>();

export function getRequestContext(): RequestContextStore | undefined {
  return contextStorage.getStore();
}

export function runWithRequestContext<T>(store: RequestContextStore, fn: () => T): T {
  return contextStorage.run(store, fn);
}

export function attachRequestContext(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id')?.trim();
  const requestId = incomingId && incomingId.length <= 80 ? incomingId : `req_${crypto.randomUUID()}`;
  const forwarded = req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const ipAddress = forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
  const actorType: 'human' | 'ai' | 'system' = req.path.startsWith('/api/ai/') ? 'ai' : 'human';

  res.setHeader('X-Request-Id', requestId);
  runWithRequestContext({ requestId, ipAddress, actorType }, () => next());
}
