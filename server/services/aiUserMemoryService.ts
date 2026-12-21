import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { normalizePersianText, sanitizeUntrustedDocumentText, toAsciiDigits } from '../../src/engine/persian.ts';

export interface AiUserMemoryOwner {
  businessId: string;
  userId: string;
}

export type AiUserMemoryType = 'preference' | 'workflow' | 'role_context';

export interface AiUserMemory {
  id: string;
  memoryType: AiUserMemoryType;
  title: string;
  content: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export type SaveAiUserMemoryResult =
  | { ok: true; memory: AiUserMemory; updated: boolean }
  | { ok: false; reason: 'invalid' | 'sensitive' | 'limit_reached'; message: string };

const MAX_MEMORIES_PER_USER = 100;
const SENSITIVE_PATTERN =
  /(password|passcode|api[_ -]?key|access[_ -]?token|secret|رمز عبور|کلمه عبور|کلید دسترسی|توکن|شماره کارت|cvv|کد ملی|شناسه ملی|شماره پاسپورت|شماره شناسنامه)/i;
const PERSONAL_IDENTIFIER_PATTERN =
  /(?:\\+?98|0)?9\\d{9}|[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i;

function normalizeType(value: unknown): AiUserMemoryType {
  return value === 'workflow' || value === 'role_context' ? value : 'preference';
}

function hasSensitiveContent(value: string): boolean {
  const normalized = toAsciiDigits(value);
  return SENSITIVE_PATTERN.test(value) ||
    PERSONAL_IDENTIFIER_PATTERN.test(normalized) ||
    PERSONAL_IDENTIFIER_PATTERN.test(value);
}

function mapMemory(row: {
  id: string;
  memory_type: string;
  title: string;
  content: string;
  created_at_iso: string;
  updated_at_iso: string;
}): AiUserMemory {
  return {
    id: row.id,
    memoryType: normalizeType(row.memory_type),
    title: row.title,
    content: row.content,
    createdAtIso: row.created_at_iso,
    updatedAtIso: row.updated_at_iso,
  };
}

export function listAiUserMemories(
  database: DatabaseSync,
  owner: AiUserMemoryOwner,
  limit = 40
): AiUserMemory[] {
  const boundedLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const rows = database.prepare(
    `SELECT id, memory_type, title, content, created_at_iso, updated_at_iso
     FROM ai_user_memories
     WHERE business_id = ? AND user_id = ?
     ORDER BY updated_at_iso DESC, rowid DESC
     LIMIT ?`
  ).all(owner.businessId, owner.userId, boundedLimit) as Array<{
    id: string; memory_type: string; title: string; content: string;
    created_at_iso: string; updated_at_iso: string;
  }>;
  return rows.map(mapMemory);
}

export function saveAiUserMemory(
  database: DatabaseSync,
  owner: AiUserMemoryOwner,
  input: { title: unknown; content: unknown; memoryType?: unknown },
  now = new Date().toISOString()
): SaveAiUserMemoryResult {
  const rawTitle = String(input.title ?? '').trim().slice(0, 80);
  const rawContent = String(input.content ?? '').trim().slice(0, 500);
  const memoryType = normalizeType(input.memoryType);

  // Inspect raw text before sanitization; a sanitizer may intentionally remove a phone
  // number or identifier, but that must not turn sensitive input into an accepted memory.
  if (hasSensitiveContent(rawTitle) || hasSensitiveContent(rawContent)) {
    return { ok: false, reason: 'sensitive', message: 'اطلاعات محرمانه یا شناسه‌های شخصی در حافظه ذخیره نمی‌شوند.' };
  }
  const title = sanitizeUntrustedDocumentText(rawTitle).slice(0, 80);
  const content = sanitizeUntrustedDocumentText(rawContent).slice(0, 500);
  if (title.length < 2 || content.length < 3) {
    return { ok: false, reason: 'invalid', message: 'عنوان و متن حافظه باید کامل باشد.' };
  }

  database.exec('BEGIN IMMEDIATE');
  try {
    const existing = database.prepare(
      `SELECT id, memory_type, title, content, created_at_iso, updated_at_iso
       FROM ai_user_memories
       WHERE business_id = ? AND user_id = ? AND memory_type = ? AND lower(title) = lower(?)
       ORDER BY updated_at_iso DESC LIMIT 1`
    ).get(owner.businessId, owner.userId, memoryType, title) as {
      id: string; memory_type: string; title: string; content: string;
      created_at_iso: string; updated_at_iso: string;
    } | undefined;

    if (existing) {
      database.prepare(
        `UPDATE ai_user_memories SET content = ?, updated_at_iso = ?
         WHERE id = ? AND business_id = ? AND user_id = ?`
      ).run(content, now, existing.id, owner.businessId, owner.userId);
      database.exec('COMMIT');
      return {
        ok: true,
        updated: true,
        memory: mapMemory({ ...existing, content, updated_at_iso: now }),
      };
    }

    const count = database.prepare(
      'SELECT COUNT(*) AS count FROM ai_user_memories WHERE business_id = ? AND user_id = ?'
    ).get(owner.businessId, owner.userId) as { count: number };
    if (count.count >= MAX_MEMORIES_PER_USER) {
      database.exec('ROLLBACK');
      return {
        ok: false,
        reason: 'limit_reached',
        message: 'حافظه شخصی شما به سقف ۱۰۰ مورد رسیده است؛ ابتدا موارد قدیمی را مرور و حذف کنید.',
      };
    }

    const id = 'aum_' + randomUUID();
    database.prepare(
      `INSERT INTO ai_user_memories (
        id, business_id, user_id, memory_type, title, content, source, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, 'explicit_user_request', ?, ?)`
    ).run(id, owner.businessId, owner.userId, memoryType, title, content, now, now);
    database.exec('COMMIT');
    return {
      ok: true,
      updated: false,
      memory: {
        id,
        memoryType,
        title,
        content,
        createdAtIso: now,
        updatedAtIso: now,
      },
    };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function deleteAiUserMemory(
  database: DatabaseSync,
  owner: AiUserMemoryOwner,
  memoryId: string
): boolean {
  const result = database.prepare(
    'DELETE FROM ai_user_memories WHERE id = ? AND business_id = ? AND user_id = ?'
  ).run(memoryId, owner.businessId, owner.userId);
  return Number(result.changes) === 1;
}

export function rankAiUserMemories<T extends Pick<AiUserMemory, 'memoryType' | 'title' | 'content'>>(
  memories: readonly T[],
  query: string,
  limit = 8
): T[] {
  const cleanQuery = normalizePersianText(query);
  const terms = [...new Set(cleanQuery.split(/\\s+/).filter((term) => term.length >= 2))];
  const scored = memories.map((memory, index) => {
    const title = normalizePersianText(memory.title);
    const content = normalizePersianText(memory.content);
    const haystack = title + ' ' + content;
    const matchedTerms = terms.filter((term) => haystack.includes(term)).length;
    const score = matchedTerms * 4 +
      (title && cleanQuery.includes(title) ? 5 : 0) +
      (memory.memoryType === 'preference' ? 1 : 0);
    return { memory, score, index };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const boundedLimit = Math.min(12, Math.max(1, Math.floor(limit)));
  const relevant = scored.filter((item) => item.score > 0).slice(0, boundedLimit);
  if (relevant.length > 0) return relevant.map((item) => item.memory);
  return scored
    .filter((item) => item.memory.memoryType === 'preference' || item.memory.memoryType === 'role_context')
    .slice(0, Math.min(3, boundedLimit))
    .map((item) => item.memory);
}
