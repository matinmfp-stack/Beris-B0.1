import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type AiConversationRole = 'user' | 'assistant';

export interface AiConversationOwner {
  businessId: string;
  userId: string;
}

export interface AiConversationMessage {
  id: string;
  role: AiConversationRole;
  content: string;
  providerName: string;
  suggestedActions: Array<{ label: string; targetSection: string; targetSubTab?: string }>;
  responseMetadata?: Record<string, unknown>;
  createdAtIso: string;
}

export interface AiAssistantConversation {
  id: string;
  title: string;
  createdAtIso: string;
  updatedAtIso: string;
  messages: AiConversationMessage[];
}

export function ensureAiAssistantConversationSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_assistant_conversations (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      created_at_iso TEXT NOT NULL,
      updated_at_iso TEXT NOT NULL,
      UNIQUE(id, business_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ai_assistant_conversations_owner
      ON ai_assistant_conversations(business_id, user_id, updated_at_iso DESC);

    CREATE TABLE IF NOT EXISTS ai_assistant_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      request_id TEXT,
      provider_name TEXT NOT NULL DEFAULT '',
      suggested_actions_json TEXT NOT NULL DEFAULT '[]',
      response_metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at_iso TEXT NOT NULL,
      FOREIGN KEY(conversation_id, business_id, user_id)
        REFERENCES ai_assistant_conversations(id, business_id, user_id)
        ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_assistant_messages_request
      ON ai_assistant_messages(conversation_id, request_id, role)
      WHERE request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_ai_assistant_messages_order
      ON ai_assistant_messages(business_id, user_id, conversation_id, created_at_iso);
  `);
  // Existing databases may have been created before rich AI response metadata was introduced.
  const messageColumns = database.prepare('PRAGMA table_info(ai_assistant_messages)').all() as Array<{ name: string }>;
  if (!messageColumns.some((column) => column.name === 'response_metadata_json')) {
    database.exec("ALTER TABLE ai_assistant_messages ADD COLUMN response_metadata_json TEXT NOT NULL DEFAULT '{}'");
  }
}

export function createAiAssistantConversation(
  database: DatabaseSync,
  owner: AiConversationOwner
): string {
  const id = `aic_${randomUUID()}`;
  const now = new Date().toISOString();
  database.prepare(
    `INSERT INTO ai_assistant_conversations (id, business_id, user_id, title, created_at_iso, updated_at_iso)
     VALUES (?, ?, ?, '', ?, ?)`
  ).run(id, owner.businessId, owner.userId, now, now);
  return id;
}

export function isAiAssistantConversationOwned(
  database: DatabaseSync,
  owner: AiConversationOwner,
  conversationId: string
): boolean {
  return Boolean(database.prepare(
    'SELECT 1 FROM ai_assistant_conversations WHERE id = ? AND business_id = ? AND user_id = ?'
  ).get(conversationId, owner.businessId, owner.userId));
}

export function appendAiAssistantMessage(
  database: DatabaseSync,
  params: AiConversationOwner & {
    conversationId: string;
    role: AiConversationRole;
    content: string;
    requestId?: string;
    providerName?: string;
    suggestedActions?: Array<{ label: string; targetSection: string; targetSubTab?: string }>;
    responseMetadata?: Record<string, unknown>;
  }
): boolean {
  const content = params.content.trim().slice(0, params.role === 'user' ? 1200 : 6000);
  if (!content || !params.conversationId) return false;

  const now = new Date().toISOString();
  const requestId = params.requestId?.trim().slice(0, 100) || null;
  const responseMetadataRaw = params.role === 'assistant' && params.responseMetadata
    ? JSON.stringify(params.responseMetadata)
    : '{}';
  const responseMetadataJson = responseMetadataRaw.length <= 24_000 ? responseMetadataRaw : '{}';
  const suggestedActions = params.role === 'assistant'
    ? (params.suggestedActions ?? []).slice(0, 5).map((item) => ({
        label: String(item.label ?? '').slice(0, 100),
        targetSection: String(item.targetSection ?? '').slice(0, 40),
        ...(item.targetSubTab ? { targetSubTab: String(item.targetSubTab).slice(0, 60) } : {}),
      }))
    : [];

  database.exec('BEGIN IMMEDIATE');
  try {
    if (!isAiAssistantConversationOwned(database, params, params.conversationId)) {
      database.exec('ROLLBACK');
      return false;
    }

    const inserted = database.prepare(
      `INSERT OR IGNORE INTO ai_assistant_messages (
        id, conversation_id, business_id, user_id, role, content, request_id,
        provider_name, suggested_actions_json, response_metadata_json, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `aim_${randomUUID()}`,
      params.conversationId,
      params.businessId,
      params.userId,
      params.role,
      content,
      requestId,
      String(params.providerName ?? '').slice(0, 120),
      JSON.stringify(suggestedActions),
      responseMetadataJson,
      now
    );

    if (Number(inserted.changes) !== 1) {
      database.exec('ROLLBACK');
      return false;
    }

    if (params.role === 'user') {
      database.prepare(
        `UPDATE ai_assistant_conversations
         SET title = CASE WHEN title = '' THEN ? ELSE title END, updated_at_iso = ?
         WHERE id = ? AND business_id = ? AND user_id = ?`
      ).run(content.replace(/\s+/g, ' ').slice(0, 80), now, params.conversationId, params.businessId, params.userId);
    } else {
      database.prepare(
        `UPDATE ai_assistant_conversations SET updated_at_iso = ?
         WHERE id = ? AND business_id = ? AND user_id = ?`
      ).run(now, params.conversationId, params.businessId, params.userId);
    }

    database.exec('COMMIT');
    return true;
  } catch (err) {
    database.exec('ROLLBACK');
    throw err;
  }
}

function parseResponseMetadata(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function parseSuggestedActions(raw: string): AiConversationMessage['suggestedActions'] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 5).flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const entry = item as Record<string, unknown>;
      if (typeof entry.label !== 'string' || typeof entry.targetSection !== 'string') return [];
      return [{
        label: entry.label.slice(0, 100),
        targetSection: entry.targetSection.slice(0, 40),
        ...(typeof entry.targetSubTab === 'string' ? { targetSubTab: entry.targetSubTab.slice(0, 60) } : {}),
      }];
    });
  } catch {
    return [];
  }
}

export function loadAiAssistantConversation(
  database: DatabaseSync,
  owner: AiConversationOwner,
  conversationId: string,
  messageLimit = 40
): AiAssistantConversation | null {
  const conversation = database.prepare(
    `SELECT id, title, created_at_iso, updated_at_iso
     FROM ai_assistant_conversations
     WHERE id = ? AND business_id = ? AND user_id = ?`
  ).get(conversationId, owner.businessId, owner.userId) as {
    id: string; title: string; created_at_iso: string; updated_at_iso: string;
  } | undefined;
  if (!conversation) return null;

  const boundedLimit = Math.min(80, Math.max(1, Math.floor(messageLimit)));
  const rows = database.prepare(
    `SELECT id, role, content, provider_name, suggested_actions_json, response_metadata_json, created_at_iso
     FROM ai_assistant_messages
     WHERE conversation_id = ? AND business_id = ? AND user_id = ?
     ORDER BY created_at_iso DESC, rowid DESC LIMIT ?`
  ).all(conversationId, owner.businessId, owner.userId, boundedLimit) as Array<{
    id: string; role: AiConversationRole; content: string; provider_name: string;
    suggested_actions_json: string; response_metadata_json: string; created_at_iso: string;
  }>;

  return {
    id: conversation.id,
    title: conversation.title,
    createdAtIso: conversation.created_at_iso,
    updatedAtIso: conversation.updated_at_iso,
    messages: rows.reverse().map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      providerName: row.provider_name,
      suggestedActions: parseSuggestedActions(row.suggested_actions_json),
      responseMetadata: parseResponseMetadata(row.response_metadata_json),
      createdAtIso: row.created_at_iso,
    })),
  };
}

export function loadLatestAiAssistantConversation(
  database: DatabaseSync,
  owner: AiConversationOwner,
  messageLimit = 40
): AiAssistantConversation | null {
  const row = database.prepare(
    `SELECT id FROM ai_assistant_conversations
     WHERE business_id = ? AND user_id = ?
     ORDER BY updated_at_iso DESC LIMIT 1`
  ).get(owner.businessId, owner.userId) as { id: string } | undefined;
  return row ? loadAiAssistantConversation(database, owner, row.id, messageLimit) : null;
}

export function loadAiAssistantResponseForRequest(
  database: DatabaseSync,
  owner: AiConversationOwner,
  conversationId: string,
  requestId: string
): AiConversationMessage | null {
  if (!isAiAssistantConversationOwned(database, owner, conversationId)) return null;
  const row = database.prepare(
    `SELECT id, role, content, provider_name, suggested_actions_json, response_metadata_json, created_at_iso
     FROM ai_assistant_messages
     WHERE conversation_id = ? AND business_id = ? AND user_id = ?
       AND request_id = ? AND role = 'assistant'
     LIMIT 1`
  ).get(conversationId, owner.businessId, owner.userId, requestId) as {
    id: string; role: AiConversationRole; content: string; provider_name: string;
    suggested_actions_json: string; response_metadata_json: string; created_at_iso: string;
  } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    providerName: row.provider_name,
    suggestedActions: parseSuggestedActions(row.suggested_actions_json),
    responseMetadata: parseResponseMetadata(row.response_metadata_json),
    createdAtIso: row.created_at_iso,
  };
}

export function loadAiAssistantHistory(
  database: DatabaseSync,
  owner: AiConversationOwner,
  conversationId: string,
  messageLimit = 8
): Array<{ role: 'user' | 'assistant'; text: string }> {
  const conversation = loadAiAssistantConversation(database, owner, conversationId, messageLimit);
  return (conversation?.messages ?? []).map((message) => ({
    role: message.role,
    text: message.content.slice(0, 400),
  }));
}
