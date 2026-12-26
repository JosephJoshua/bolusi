// Where a person's chats are kept between app runs (client migration 105): what waits to be sent,
// and, on a device that is the person's own, the conversations as last fetched, so they open at
// once and read offline. NODE-SAFE: raw `sql` over the client DDL, generic in `DB`, as
// core auth/work-store.ts does.
//
// A shared store device keeps only the outbox and what is being written. What its people wrote must
// survive until sent, but a counter PC holds nobody's private talk on disk: there the chats are
// fetched after sign-in and live in memory for as long as the person stays signed in
// (least-privilege sync).
//
// Every `body` is sealed with the connection's column cipher.
import { encryptColumnValue } from '@bolusi/core';
import {
  CHAT_LEVEL,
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

/** The chats kept on this device, which a pass over what waits changes as they are kept now. */
export interface KeptChatCache extends ChatCache {
  /**
   * Reads what is kept and writes what `change` makes of it with no other write in between, so
   * nothing written meanwhile by someone else is lost. Returns what is kept then, null for nothing.
   */
  change(userId: string, change: (kept: ChatState) => ChatState): Promise<ChatState | null>;
}

export function createChatCache<DB>(db: Kysely<DB>, options: ChatCacheOptions): KeptChatCache {
  /** The state last written, so a save rewrites only the conversations that changed. */
  let written: ChatState | null = null;

  /** Runs inside the queue's transaction. */
  const write = async (state: ChatState, before: ChatState | null): Promise<void> => {
    const keep = options.keepConversations;
    const head = encryptColumnValue(
      db,
      JSON.stringify({
        cursor: keep ? state.cursor : 0,
        level: CHAT_LEVEL,
        outbox: state.outbox,
        drafts: [...state.drafts].map(([conversationId, text]) => ({ conversationId, text })),
        staged: [...state.staged].map(([conversationId, staged]) => ({ conversationId, staged })),
        closed: state.closed,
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
    await sql`
      INSERT INTO chat_cache (user_id, body, updated_at)
      VALUES (${state.userId}, ${head}, ${options.now()})
      ON CONFLICT (user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
    `.execute(db);
    if (before === null && keep) {
      // First write of this run: whatever an earlier run left that is no longer held goes.
      await sql`DELETE FROM chat_cache_conversations WHERE user_id = ${state.userId}`.execute(db);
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
  };

  const cache: KeptChatCache = {
    shared: () => !options.keepConversations,
    async load(userId) {
      const head = await sql<{ body: string }>`
        SELECT body FROM chat_cache WHERE user_id = ${userId}
      `.execute(db);
      const stored = head.rows[0]?.body;
      if (stored === undefined) return null;
      try {
        const parsed = zChatCacheHead.parse(JSON.parse(stored));
        const state = {
          ...emptyChatState(userId),
          outbox: parsed.outbox,
          drafts: new Map(parsed.drafts.map((draft) => [draft.conversationId, draft.text])),
          staged: new Map(parsed.staged.map((one) => [one.conversationId, one.staged])),
          closed: parsed.closed,
        };
        // A shared device never wrote them: there they last only while the person is signed in.
        if (!options.keepConversations) return state;
        // Fetched by an app that could show less: the server left things out for it, so the chats
        // are fetched again whole.
        if (parsed.level < CHAT_LEVEL) return { ...state, searches: parsed.searches };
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
      // In its own transaction, never from inside one: the queue does not nest (work-store.ts).
      await options.transaction(() =>
        write(state, written?.userId === state.userId ? written : null),
      );
      written = state;
    },

    async change(userId, change) {
      const next = await options.transaction(async () => {
        const kept = await cache.load(userId);
        if (kept === null) return null;
        const made = change(kept);
        await write(made, kept);
        return made;
      });
      if (next !== null) written = next;
      return next;
    },
  };
  return cache;
}

/** What someone wrote and the server has not taken, as a head of that alone; null for nothing. */
function unsentOf(stored: string): string | null {
  try {
    const { outbox } = zChatCacheHead.parse(JSON.parse(stored));
    const messages = outbox.filter((item) => item.change.type === 'message.send');
    return messages.length === 0 ? null : JSON.stringify({ cursor: 0, outbox });
  } catch {
    return null;
  }
}

/**
 * Drop the kept chats of anyone not in `userIds` (the device's active users): someone who left can
 * never unlock here again, so their talk does not stay on the device. Messages they wrote that are
 * not sent stay, sealed, and go out if they are given back their place here. In its own
 * transaction, as `deleteWorkExcept`. Never called from inside a transaction.
 */
export async function deleteChatCacheExcept<DB>(
  db: Kysely<DB>,
  userIds: readonly string[],
  transaction: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const others = userIds.length === 0 ? sql`1 = 1` : sql`user_id NOT IN (${sql.join(userIds)})`;
  const left = await sql<{ userId: string; body: string }>`
    SELECT user_id AS "userId", body FROM chat_cache WHERE ${others}
  `.execute(db);
  await transaction(async () => {
    await sql`DELETE FROM chat_cache_conversations WHERE ${others}`.execute(db);
    for (const { userId, body } of left.rows) {
      const unsent = unsentOf(body);
      if (unsent === null) {
        await sql`DELETE FROM chat_cache WHERE user_id = ${userId}`.execute(db);
      } else if (unsent !== body) {
        await sql`
          UPDATE chat_cache SET body = ${encryptColumnValue(db, unsent)} WHERE user_id = ${userId}
        `.execute(db);
      }
    }
  });
}
