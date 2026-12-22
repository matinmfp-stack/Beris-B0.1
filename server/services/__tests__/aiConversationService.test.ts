import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  appendAiAssistantMessage,
  createAiAssistantConversation,
  ensureAiAssistantConversationSchema,
  loadAiAssistantConversation,
  listAiAssistantConversations,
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
      responseMetadata: {
        toolsUsed: ['search_products_and_stock'],
        preparedDraft: { docKind: 'invoice', grandTotalRial: 1250000 },
      processingMs: 845,
        processingMs: 845,
      },
    })).toBe(true);

    const restored = loadLatestAiAssistantConversation(db, owner);
    expect(restored?.id).toBe(conversationId);
    expect(restored?.title).toBe('وضعیت موجودی انبار چیست؟');
    expect(restored?.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(restored?.messages[1].suggestedActions[0]).toMatchObject({
      targetSection: 'business',
      targetSubTab: 'inventory',
    });
    expect(restored?.messages[1].responseMetadata).toEqual({
      toolsUsed: ['search_products_and_stock'],
      preparedDraft: { docKind: 'invoice', grandTotalRial: 1250000 },
    });
    expect(loadAiAssistantHistory(db, owner, conversationId)).toEqual([
      { role: 'user', text: 'وضعیت موجودی انبار چیست؟' },
      { role: 'assistant', text: 'برای بررسی موجودی انبار، از داده‌های مجاز استفاده می‌کنم.' },
    ]);
  });

  it('lists recent conversations with short previews and strict business/user ownership', () => {
    const db = makeDatabase();
    const owner = { businessId: 'biz_1', userId: 'user_1' };
    const otherUser = { businessId: 'biz_1', userId: 'user_2' };
    const firstId = createAiAssistantConversation(db, owner);
    const secondId = createAiAssistantConversation(db, owner);
    const otherId = createAiAssistantConversation(db, otherUser);

    appendAiAssistantMessage(db, {
      ...owner, conversationId: firstId, role: 'user', requestId: 'hist_1',
      content: 'فاکتور خرید امروز را بررسی کن',
    });
    appendAiAssistantMessage(db, {
      ...owner, conversationId: firstId, role: 'assistant', requestId: 'hist_1',
      content: 'فاکتور در صف بازبینی قرار گرفت.',
    });
    appendAiAssistantMessage(db, {
      ...owner, conversationId: secondId, role: 'user', requestId: 'hist_2',
      content: 'موجودی دستکش نیتریل چقدر است؟',
    });
    appendAiAssistantMessage(db, {
      ...otherUser, conversationId: otherId, role: 'user', requestId: 'other_1',
      content: 'اطلاعات محرمانه کاربر دیگر',
    });

    const history = listAiAssistantConversations(db, owner, 20);
    expect(history).toHaveLength(2);
    expect(history[0].id).toBe(secondId);
    expect(history[0].title).toBe('موجودی دستکش نیتریل چقدر است؟');
    expect(history[0].messageCount).toBe(1);
    expect(history[1].id).toBe(firstId);
    expect(history[1].lastMessage).toBe('فاکتور در صف بازبینی قرار گرفت.');
    expect(history.some((item) => item.id === otherId)).toBe(false);
    expect(listAiAssistantConversations(db, owner, 500)).toHaveLength(2);
    expect(listAiAssistantConversations(db, { businessId: 'biz_2', userId: 'user_1' })).toEqual([]);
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
      responseMetadata: { toolsUsed: ['search_products_and_stock'], preparedDraft: null },
    })).toBe(true);
    expect(loadAiAssistantResponseForRequest(db, owner, conversationId, 'retry_1')?.content)
      .toBe('موجودی تأییدشده از موتور انبار دریافت شد.');
    expect(loadAiAssistantResponseForRequest(db, owner, conversationId, 'retry_1')?.responseMetadata)
      .toEqual({ toolsUsed: ['search_products_and_stock'], preparedDraft: null });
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

  it('adds response metadata to an existing pre-metadata conversation database', () => {
    database = new DatabaseSync(':memory:');
    database.exec(`
      CREATE TABLE ai_assistant_conversations (
        id TEXT PRIMARY KEY, business_id TEXT NOT NULL, user_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '', created_at_iso TEXT NOT NULL, updated_at_iso TEXT NOT NULL,
        UNIQUE(id, business_id, user_id)
      );
      CREATE TABLE ai_assistant_messages (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, business_id TEXT NOT NULL, user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')), content TEXT NOT NULL, request_id TEXT,
        provider_name TEXT NOT NULL DEFAULT '', suggested_actions_json TEXT NOT NULL DEFAULT '[]',
        created_at_iso TEXT NOT NULL,
        FOREIGN KEY(conversation_id, business_id, user_id)
          REFERENCES ai_assistant_conversations(id, business_id, user_id) ON DELETE CASCADE
      );
    `);
    ensureAiAssistantConversationSchema(database);
    const columns = database.prepare('PRAGMA table_info(ai_assistant_messages)').all() as Array<{ name: string }>;
    expect(columns.some((column) => column.name === 'response_metadata_json')).toBe(true);
  });

});
