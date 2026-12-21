// Where a person's chats are kept between app runs (client migration 105): what waits to be sent,
// and, on a device that is the person's own, the conversations as last fetched, so they open at
// once and read offline. NODE-SAFE: raw `sql` over the client DDL, generic in `DB`, as
// core auth/work-store.ts does.
//
// A shared store device keeps only the outbox. What its people wrote must survive until sent, but
// a counter PC holds nobody's private talk on disk: there the chats are fetched after sign-in and
// live in memory for as long as the person stays signed in (least-privilege sync).
//
// Every `body` is sealed with the connection's column cipher.
import { encryptColumnValue } from '@bolusi/core';
import {
  zChatCacheConversation,
  zChatCacheHead,
  type ChatCacheConversation,
  type ChatConversation,
  type ChatMessage,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { emptyChatState, type ChatLoaded, type ChatState } from '../models/chat/state.js';

import type { ChatCache } from './chat.js';

/** The newest messages kept per conversation; older ones are fetched again when scrolled to. */
export const CHAT_CACHE_MESSAGES_MAX = 200;

export interface ChatCacheOptions {
  /** Whether conversations are kept too: true only on a device that is one person's own. */
  readonly keepConversations: boolean;
  readonly now: () => number;
  /** The connection's transaction queue (db-client `ClientDb.transaction`), as work-store uses. */
  readonly transaction: <T>(fn: () => Promise<T>) => Promise<T>;
}

/** What is written for one conversation: its newest messages, held from the oldest of them. */
function keptOf(
  conversation: ChatConversation,
  loaded: ChatLoaded | undefined,
  messages: readonly ChatMessage[],
): ChatCacheConversation {
  if (loaded === undefined) return { conversation, loaded: null, messages: [] };
  if (messages.length <= CHAT_CACHE_MESSAGES_MAX) {
    return { conversation, loaded, messages: [...messages] };
  }
  const newest = messages.slice(-CHAT_CACHE_MESSAGES_MAX);
  return { conversation, loaded: { from: newest[0]?.seq ?? 0, hasOlder: true }, messages: newest };
}

export function createChatCache<DB>(db: Kysely<DB>, options: ChatCacheOptions): ChatCache {
  /** The state last written, so a save rewrites only the conversations that changed. */
  let written: ChatState | null = null;

  return {
    async load(userId) {
      const head = await sql<{ body: string }>`
        SELECT body FROM chat_cache WHERE user_id = ${userId}
      `.execute(db);
      const stored = head.rows[0]?.body;
      if (stored === undefined) return null;
      try {
        const parsed = zChatCacheHead.parse(JSON.parse(stored));
        const state = { ...emptyChatState(userId), outbox: parsed.outbox };
        // A shared device never wrote them: there they last only while the person is signed in.
        if (!options.keepConversations) return state;
        const rows = await sql<{ body: string }>`
          SELECT body FROM chat_cache_conversations WHERE user_id = ${userId}
        `.execute(db);
        const conversations = new Map<string, ChatConversation>();
        const messages = new Map<string, readonly ChatMessage[]>();
        const loaded = new Map<string, ChatLoaded>();
        for (const row of rows.rows) {
          const kept = zChatCacheConversation.parse(JSON.parse(row.body));
          conversations.set(kept.conversation.id, kept.conversation);
          if (kept.loaded === null) continue;
          loaded.set(kept.conversation.id, kept.loaded);
          messages.set(kept.conversation.id, kept.messages);
        }
        return {
          ...state,
          cursor: parsed.cursor,
          searches: parsed.searches,
          tasks: parsed.tasks,
          conversations,
          messages,
          loaded,
          people: new Map(parsed.people.map((person) => [person.userId, person])),
          stores: new Map(parsed.stores.map((store) => [store.id, store.name])),
        };
      } catch {
        // Written by another app version, or unreadable: start from the server again. What waited
        // to be sent in it is lost with it, which only a broken row can cause.
        return null;
      }
    },

    async save(state) {
      const before = written?.userId === state.userId ? written : null;
      const keep = options.keepConversations;
      const head = encryptColumnValue(
        db,
        JSON.stringify({
          cursor: keep ? state.cursor : 0,
          outbox: state.outbox,
          people: keep ? [...state.people.values()] : [],
          searches: keep ? state.searches : [],
          tasks: keep ? state.tasks : [],
          stores: keep ? [...state.stores].map(([id, name]) => ({ id, name })) : [],
        }),
      );
      const changed: { id: string; body: string | null }[] = [];
      const dropped: string[] = [];
      if (keep) {
        for (const [id, conversation] of state.conversations) {
          if (
            before !== null &&
            before.conversations.get(id) === conversation &&
            before.messages.get(id) === state.messages.get(id) &&
            before.loaded.get(id) === state.loaded.get(id)
          ) {
            continue;
          }
          const kept = keptOf(conversation, state.loaded.get(id), state.messages.get(id) ?? []);
          changed.push({ id, body: encryptColumnValue(db, JSON.stringify(kept)) });
        }
        for (const id of before?.conversations.keys() ?? []) {
          if (!state.conversations.has(id)) dropped.push(id);
        }
      }
      // In its own transaction, never from inside one: the queue does not nest (work-store.ts).
      await options.transaction(async () => {
        await sql`
          INSERT INTO chat_cache (user_id, body, updated_at)
          VALUES (${state.userId}, ${head}, ${options.now()})
          ON CONFLICT (user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
        `.execute(db);
        if (before === null && keep) {
          // First write of this run: whatever an earlier run left that is no longer held goes.
          await sql`DELETE FROM chat_cache_conversations WHERE user_id = ${state.userId}`.execute(
            db,
          );
        }
        for (const id of dropped) {
          await sql`
            DELETE FROM chat_cache_conversations
            WHERE user_id = ${state.userId} AND conversation_id = ${id}
          `.execute(db);
        }
        for (const row of changed) {
          await sql`
            INSERT INTO chat_cache_conversations (user_id, conversation_id, body)
            VALUES (${state.userId}, ${row.id}, ${row.body})
            ON CONFLICT (user_id, conversation_id) DO UPDATE SET body = excluded.body
          `.execute(db);
        }
      });
      written = state;
    },
  };
}

/**
 * Drop the kept chats of anyone not in `userIds` (the device's active users): someone who left can
 * never unlock here again, so their talk does not stay on the device. In its own transaction, as
 * `deleteWorkExcept`. Never called from inside a transaction.
 */
export async function deleteChatCacheExcept<DB>(
  db: Kysely<DB>,
  userIds: readonly string[],
  transaction: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<void> {
  await transaction(async () => {
    for (const table of ['chat_cache', 'chat_cache_conversations']) {
      if (userIds.length === 0) {
        await sql`DELETE FROM ${sql.table(table)}`.execute(db);
      } else {
        await sql`
          DELETE FROM ${sql.table(table)} WHERE user_id NOT IN (${sql.join(userIds)})
        `.execute(db);
      }
    }
  });
}
