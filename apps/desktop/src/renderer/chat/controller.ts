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
  ChatHistoryResponse,
  ChatPeopleResponse,
  ChatSyncResponse,
  ChatVersionsResponse,
} from '@bolusi/schemas';

import type { Client } from '../../main/rpc.js';

/** A call the core could not make at all reads as no connection: it is tried again later. */
function answered<T>(call: Promise<ChatAnswer<T>>): Promise<ChatAnswer<T>> {
  return call.catch((): ChatAnswer<T> => ({ ok: false, reason: 'offline' }));
}

export function createWindowChat(client: Client, userId: string): ChatController {
  const transport: ChatTransport = {
    sync: (request) =>
      answered(client.call<ChatAnswer<ChatSyncResponse>>('chat.sync', userId, request)),
    history: (conversationId, before, limit) =>
      answered(
        client.call<ChatAnswer<ChatHistoryResponse>>(
          'chat.history',
          userId,
          conversationId,
          before,
          limit,
        ),
      ),
    versions: (messageId) =>
      answered(client.call<ChatAnswer<ChatVersionsResponse>>('chat.versions', userId, messageId)),
    people: () => answered(client.call<ChatAnswer<ChatPeopleResponse>>('chat.people', userId)),
  };
  let keepsConversations = false;
  const cache: ChatCache = {
    async load(forUser) {
      const kept = await client.call<ChatKept>('chat.load', forUser);
      keepsConversations = kept.keepsConversations;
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
    now: () => Date.now(),
    newId: createUuidV7Generator({
      now: () => Date.now(),
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
    }),
  });
}
