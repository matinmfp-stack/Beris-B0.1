import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  deleteAiUserMemory,
  listAiUserMemories,
  rankAiUserMemories,
  saveAiUserMemory,
} from '../aiUserMemoryService.ts';

describe('private AI user memories', () => {
  let db: DatabaseSync | null = null;
  afterEach(() => { db?.close(); db = null; });

  function setup() {
    db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE ai_user_memories (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        memory_type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at_iso TEXT NOT NULL,
        updated_at_iso TEXT NOT NULL
      );
    `);
    return db;
  }

  it('creates, updates and deduplicates only inside the owning user and business', () => {
    const database = setup();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const first = saveAiUserMemory(database, owner, {
      title: 'سبک پاسخ',
      content: 'پاسخ کوتاه، مستقیم و با توضیح فارسی باشد.',
      memoryType: 'preference',
    }, '2026-12-21T10:00:00.000Z');
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const updated = saveAiUserMemory(database, owner, {
      title: 'سبک پاسخ',
      content: 'پاسخ دقیق و مستقیم باشد.',
      memoryType: 'preference',
    }, '2026-12-21T11:00:00.000Z');
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.updated).toBe(true);
    expect(updated.memory.id).toBe(first.memory.id);
    expect(updated.memory.content).toBe('پاسخ دقیق و مستقیم باشد.');

    expect(listAiUserMemories(database, owner)).toHaveLength(1);
    expect(listAiUserMemories(database, { ...owner, userId: 'user_2' })).toHaveLength(0);
    expect(listAiUserMemories(database, { businessId: 'biz_2', userId: 'user_1' })).toHaveLength(0);
  });

  it('rejects secrets and personal identifiers', () => {
    const database = setup();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    expect(saveAiUserMemory(database, owner, {
      title: 'رمز حساب',
      content: 'password=secret123',
    })).toMatchObject({ ok: false, reason: 'sensitive' });
    expect(saveAiUserMemory(database, owner, {
      title: 'اطلاعات مشتری',
      content: 'شماره تماس 09123456789',
    })).toMatchObject({ ok: false, reason: 'sensitive' });
    expect(saveAiUserMemory(database, owner, {
      title: 'شماره تماس فارسی',
      content: 'شماره تماس ۰۹۱۲۳۴۵۶۷۸۹',
    })).toMatchObject({ ok: false, reason: 'sensitive' });
    expect(listAiUserMemories(database, owner)).toHaveLength(0);
  });

  it('limits memory count and allows an existing memory to be revised at the limit', () => {
    const database = setup();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    for (let index = 0; index < 100; index++) {
      const result = saveAiUserMemory(database, owner, {
        title: 'یادداشت ' + index,
        content: 'قاعده کاری شماره ' + index,
      });
      expect(result.ok).toBe(true);
    }
    expect(saveAiUserMemory(database, owner, {
      title: 'یادداشت اضافه',
      content: 'این مورد نباید ذخیره شود.',
    })).toMatchObject({ ok: false, reason: 'limit_reached' });
    expect(saveAiUserMemory(database, owner, {
      title: 'یادداشت 1',
      content: 'نسخه اصلاح‌شده',
    }).ok).toBe(true);
    expect(listAiUserMemories(database, owner, 500)).toHaveLength(50);
  });

  it('deletes only a memory owned by the current user and ranks relevant memories first', () => {
    const database = setup();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const first = saveAiUserMemory(database, owner, {
      title: 'سبک پاسخ',
      content: 'پاسخ کوتاه باشد.',
      memoryType: 'preference',
    });
    const second = saveAiUserMemory(database, owner, {
      title: 'فرایند خرید',
      content: 'سفارش خرید قبل از رسید کالا بررسی شود.',
      memoryType: 'workflow',
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(deleteAiUserMemory(database, { ...owner, userId: 'user_2' }, first.memory.id)).toBe(false);
    const memories = listAiUserMemories(database, owner);
    const ranked = rankAiUserMemories(memories, 'سفارش خرید');
    expect(ranked[0].title).toBe('فرایند خرید');
    expect(deleteAiUserMemory(database, owner, first.memory.id)).toBe(true);
    expect(listAiUserMemories(database, owner)).toHaveLength(1);
  });
});
