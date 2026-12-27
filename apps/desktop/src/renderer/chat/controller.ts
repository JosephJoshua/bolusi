// The signed-in person's chats in the window (product-scope.md, "Internal chat"). The window holds
// the conversations and decides what to send; the core makes the server calls as the person and
// keeps what must survive a restart: on a shared PC only what waits to be sent.
import { createUuidV7Generator } from '@bolusi/core';
import {
  createChatController,
  type ChatCache,
  type ChatController,
} from '@bolusi/device/bootstrap/chat';
import type { ChatAnswer, ChatTransport } from '@bolusi/device/bootstrap/chat-transport';
import { packChatState, unpackChatState, type ChatKept } from '@bolusi/device/models/chat/pack';
import type {
  ChatDayResponse,
  ChatHistoryResponse,
  ChatOverseeResponse,
  ChatOverseenHistoryResponse,
  ChatPeopleResponse,
  ChatPresence,
  ChatSyncResponse,
  ChatSearchResponse,
  ChatTold,
  ChatVersionsResponse,
} from '@bolusi/schemas';

import type { CoreClient } from '../core-client.js';

const OFFLINE = { ok: false, reason: 'offline' } as const;

/**
 * A call the core could not make at all, or did not answer (a core older than this window), reads
 * as no connection: it is tried again later.
 */
function answered<T>(call: Promise<ChatAnswer<T> | undefined>): Promise<ChatAnswer<T>> {
  return call.then(
    (answer): ChatAnswer<T> => answer ?? OFFLINE,
    (): ChatAnswer<T> => OFFLINE,
  );
}

export function createWindowChat(client: CoreClient, userId: string): ChatController {
  const transport: ChatTransport = {
    sync: (request) =>
      answered(client.call<ChatAnswer<ChatSyncResponse> | undefined>('chat.sync', userId, request)),
    history: (conversationId, before, limit) =>
      answered(
        client.call<ChatAnswer<ChatHistoryResponse> | undefined>(
          'chat.history',
          userId,
          conversationId,
          before,
          limit,
        ),
      ),
    versions: (messageId) =>
      answered(
        client.call<ChatAnswer<ChatVersionsResponse> | undefined>(
          'chat.versions',
          userId,
          messageId,
        ),
      ),
    search: (request) =>
      answered(
        client.call<ChatAnswer<ChatSearchResponse> | undefined>('chat.search', userId, request),
      ),
    day: (conversationId, day) =>
      answered(
        client.call<ChatAnswer<ChatDayResponse> | undefined>(
          'chat.day',
          userId,
          conversationId,
          day,
        ),
      ),
    people: () =>
      answered(client.call<ChatAnswer<ChatPeopleResponse> | undefined>('chat.people', userId)),
    oversee: () =>
      answered(client.call<ChatAnswer<ChatOverseeResponse> | undefined>('chat.oversee', userId)),
    overseeHistory: (conversationId, before, limit) =>
      answered(
        client.call<ChatAnswer<ChatOverseenHistoryResponse> | undefined>(
          'chat.overseeHistory',
          userId,
          conversationId,
          before,
          limit,
        ),
      ),
    overseeSearch: (request) =>
      answered(
        client.call<ChatAnswer<ChatOverseenHistoryResponse> | undefined>(
          'chat.overseeSearch',
          userId,
          request,
        ),
      ),
    active: (active) =>
      answered(client.call<ChatAnswer<ChatTold> | undefined>('chat.active', userId, active)),
    typing: (conversationId, typing) =>
      answered(
        client.call<ChatAnswer<ChatTold> | undefined>(
          'chat.typing',
          userId,
          conversationId,
          typing,
        ),
      ),
    // The core's question runs out by itself: a newer one on this PC ends it at the server.
    presence: (request) =>
      answered(client.call<ChatAnswer<ChatPresence> | undefined>('chat.presence', userId, request)),
  };
  let keepsConversations = false;
  let shared = false;
  const cache: ChatCache = {
    shared: () => shared,
    async load(forUser) {
      const kept = await client.call<ChatKept | undefined>('chat.load', forUser);
      if (kept === undefined) return null;
      keepsConversations = kept.keepsConversations;
      shared = !keepsConversations;
      return kept.state === null ? null : unpackChatState(kept.state);
    },
    async save(state) {
      const packed = packChatState(state);
      // The core of a shared PC keeps only the outbox: the conversations stay in this window.
      await client.call<void>(
        'chat.save',
        state.userId,
        keepsConversations ? packed : { ...packed, conversations: [] },
      );
    },
  };
  return createChatController({
    userId,
    transport,
    cache,
    // A core that cannot hold them leaves the photos unsent; the message still goes.
    holdMedia: (messageId, media) => {
      void client
        .call<void>(
          'chat.holdMedia',
          userId,
          messageId,
          media.map(({ mediaId, sha256 }) => ({ mediaId, sha256 })),
        )
        .catch(() => undefined);
    },
    now: () => Date.now(),
    newId: createUuidV7Generator({
      now: () => Date.now(),
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
    }),
  });
}
