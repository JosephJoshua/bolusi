// A person's chats as plain data, to pass between the PC's core and its window: the state's maps
// laid out as lists (the cache's own shape, schemas chat.ts), and back.
import type { ChatCacheConversation, ChatCacheHead, ChatMessage } from '@bolusi/schemas';

import { emptyChatState, type ChatState } from './state.js';

export interface PackedChatState {
  readonly userId: string;
  /** `drafts` is missing from a core older than its window. */
  readonly head: Omit<ChatCacheHead, 'drafts'> & Partial<Pick<ChatCacheHead, 'drafts'>>;
  readonly conversations: readonly ChatCacheConversation[];
}

export function packChatState(state: ChatState): PackedChatState {
  return {
    userId: state.userId,
    head: {
      cursor: state.cursor,
      outbox: [...state.outbox],
      drafts: [...state.drafts].map(([conversationId, text]) => ({ conversationId, text })),
      people: [...state.people.values()],
      stores: [...state.stores].map(([id, name]) => ({ id, name })),
      searches: [...state.searches],
      tasks: [...state.tasks],
    },
    conversations: [...state.conversations.values()].map((conversation) => ({
      conversation,
      loaded: state.loaded.get(conversation.id) ?? null,
      messages: [...(state.messages.get(conversation.id) ?? [])],
    })),
  };
}

export function unpackChatState(packed: PackedChatState): ChatState {
  const messages = new Map<string, readonly ChatMessage[]>();
  const loaded = new Map<string, { readonly from: number; readonly hasOlder: boolean }>();
  for (const kept of packed.conversations) {
    if (kept.loaded === null) continue;
    loaded.set(kept.conversation.id, kept.loaded);
    messages.set(kept.conversation.id, kept.messages);
  }
  return {
    ...emptyChatState(packed.userId),
    cursor: packed.head.cursor,
    searches: packed.head.searches,
    tasks: packed.head.tasks,
    outbox: packed.head.outbox,
    drafts: new Map((packed.head.drafts ?? []).map((draft) => [draft.conversationId, draft.text])),
    people: new Map(packed.head.people.map((person) => [person.userId, person])),
    stores: new Map(packed.head.stores.map((store) => [store.id, store.name])),
    conversations: new Map(
      packed.conversations.map((kept) => [kept.conversation.id, kept.conversation]),
    ),
    messages,
    loaded,
  };
}

/** What the core kept for a person, and whether it keeps their conversations or only the outbox. */
export interface ChatKept {
  readonly state: PackedChatState | null;
  readonly keepsConversations: boolean;
}
