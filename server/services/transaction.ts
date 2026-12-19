import type { DatabaseSync } from 'node:sqlite';

let txDepth = 0;

/**
 * Executes a synchronous database mutation atomically.
 * Uses BEGIN IMMEDIATE at top level (serializing write contention cleanly in SQLite WAL)
 * and SAVEPOINT for nested calls so composition never fails.
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const isOuter = txDepth === 0;
  const spName = isOuter ? '' : `sp_tx_${txDepth}`;

  if (isOuter) {
    db.exec('BEGIN IMMEDIATE');
  } else {
    db.exec(`SAVEPOINT ${spName}`);
  }
  txDepth += 1;

  try {
    const result = fn();
    txDepth -= 1;
    if (isOuter) {
      db.exec('COMMIT');
    } else {
      db.exec(`RELEASE SAVEPOINT ${spName}`);
    }
    return result;
  } catch (err) {
    txDepth = Math.max(0, txDepth - 1);
    try {
      if (isOuter) {
        db.exec('ROLLBACK');
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        db.exec(`RELEASE SAVEPOINT ${spName}`);
      }
    } catch {
      // Ignore rollback cleanup errors if connection already aborted
    }
    throw err;
  }
}

export interface IdempotentExecutionResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

/**
 * Ensures financial/inventory mutations with the same Idempotency-Key within the same business,
 * HTTP method, and path execute at most once inside an atomic BEGIN IMMEDIATE transaction.
 */
export function executeIdempotentMutation<T>(
  db: DatabaseSync,
  params: {
    businessId: string;
    idempotencyKey?: string | null;
    method: string;
    path: string;
    execute: () => { statusCode?: number; body: T };
  }
): IdempotentExecutionResult<T> {
  const cleanKey = params.idempotencyKey?.trim();
  if (!cleanKey) {
    const res = runInTransaction(db, params.execute);
    return { statusCode: res.statusCode ?? 200, body: res.body, replayed: false };
  }

  return runInTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT status_code, response_json
         FROM idempotency_records
         WHERE business_id = ? AND idempotency_key = ? AND method = ? AND path = ?`
      )
      .get(params.businessId, cleanKey, params.method.toUpperCase(), params.path) as
      | { status_code: number; response_json: string }
      | undefined;

    if (existing) {
      return {
        statusCode: existing.status_code,
        body: JSON.parse(existing.response_json) as T,
        replayed: true,
      };
    }

    const res = params.execute();
    const statusCode = res.statusCode ?? 200;

    if (statusCode >= 200 && statusCode < 300) {
      db.prepare(
        `INSERT INTO idempotency_records (business_id, idempotency_key, method, path, status_code, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.businessId,
        cleanKey,
        params.method.toUpperCase(),
        params.path,
        statusCode,
        JSON.stringify(res.body),
        new Date().toISOString()
      );
    }

    return {
      statusCode,
      body: res.body,
      replayed: false,
    };
  });
}
