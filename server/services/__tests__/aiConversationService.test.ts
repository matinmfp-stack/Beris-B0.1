import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  appendAiAssistantMessage,
  createAiAssistantConversation,
  ensureAiAssistantConversationSchema,
  loadAiAssistantConversation,
  loadAiAssistantResponseForRequest,
  loadAiAssistantHistory,
  loadLatestAiAssistantConversation,
} from '../aiConversationService.ts';

describe('persistent AI assistant conversations', () => {
  let database: DatabaseSync | null = null;
  afterEach(() => {
    database?.close();
    database = null;
  });

  function makeDatabase() {
    database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    ensureAiAssistantConversationSchema(database);
    return database;
  }

  it('stores and restores a user-owned conversation in chronological order', () => {
    const db = makeDatabase();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const conversationId = createAiAssistantConversation(db, owner);

    expect(appendAiAssistantMessage(db, {
      ...owner, conversationId, role: 'user', requestId: 'req_1', content: 'وضعیت موجودی انبار چیست؟',
    })).toBe(true);
    expect(appendAiAssistantMessage(db, {
      ...owner, conversationId, role: 'assistant', requestId: 'req_1',
      content: 'برای بررسی موجودی انبار، از داده‌های مجاز استفاده می‌کنم.',
      providerName: 'gemini-test',
      suggestedActions: [{ label: 'باز کردن انبار', targetSection: 'business', targetSubTab: 'inventory' }],
    })).toBe(true);

    const restored = loadLatestAiAssistantConversation(db, owner);
    expect(restored?.id).toBe(conversationId);
    expect(restored?.title).toBe('وضعیت موجودی انبار چیست؟');
    expect(restored?.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(restored?.messages[1].suggestedActions[0]).toMatchObject({
      targetSection: 'business',
      targetSubTab: 'inventory',
    });
    expect(loadAiAssistantHistory(db, owner, conversationId)).toEqual([
      { role: 'user', text: 'وضعیت موجودی انبار چیست؟' },
      { role: 'assistant', text: 'برای بررسی موجودی انبار، از داده‌های مجاز استفاده می‌کنم.' },
    ]);
  });

  it('can recover the stored assistant response for a retried request', () => {
    const db = makeDatabase();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const conversationId = createAiAssistantConversation(db, owner);
    expect(appendAiAssistantMessage(db, {
      ...owner, conversationId, role: 'user', requestId: 'retry_1', content: 'موجودی انبار؟',
    })).toBe(true);
    expect(appendAiAssistantMessage(db, {
      ...owner, conversationId, role: 'assistant', requestId: 'retry_1',
      content: 'موجودی تأییدشده از موتور انبار دریافت شد.',
    })).toBe(true);
    expect(loadAiAssistantResponseForRequest(db, owner, conversationId, 'retry_1')?.content)
      .toBe('موجودی تأییدشده از موتور انبار دریافت شد.');
    expect(loadAiAssistantResponseForRequest(db, { ...owner, userId: 'user_2' }, conversationId, 'retry_1'))
      .toBeNull();
  });

  it('prevents another user or business from reading or appending to the conversation', () => {
    const db = makeDatabase();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const otherUser = { businessId: 'biz_1', userId: 'user_2' };
    const otherBusiness = { businessId: 'biz_2', userId: 'user_1' };
    const conversationId = createAiAssistantConversation(db, owner);

    expect(loadAiAssistantConversation(db, otherUser, conversationId)).toBeNull();
    expect(loadAiAssistantConversation(db, otherBusiness, conversationId)).toBeNull();
    expect(appendAiAssistantMessage(db, {
      ...otherUser, conversationId, role: 'user', requestId: 'bad', content: 'این نباید ذخیره شود.',
    })).toBe(false);
    expect(loadAiAssistantConversation(db, owner, conversationId)?.messages).toHaveLength(0);
  });

  it('treats requestId as an idempotency key per message role', () => {
    const db = makeDatabase();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const conversationId = createAiAssistantConversation(db, owner);
    const message = {
      ...owner, conversationId, role: 'user' as const, requestId: 'req_duplicate', content: 'فاکتور فروش',
    };
    expect(appendAiAssistantMessage(db, message)).toBe(true);
    expect(appendAiAssistantMessage(db, message)).toBe(false);
    expect(loadAiAssistantConversation(db, owner, conversationId)?.messages).toHaveLength(1);
  });
});
