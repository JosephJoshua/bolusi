// A person's chats as plain data, to pass between the PC's core and its window: the state's maps
// laid out as lists (the cache's own shape, schemas chat.ts), and back.
import type { ChatCacheConversation, ChatCacheHead, ChatMessage } from '@bolusi/schemas';

import { emptyChatState, type ChatState } from './state.js';

type Written = 'drafts' | 'staged' | 'closed';

export interface PackedChatState {
  readonly userId: string;
  /** What is being written is missing from a core older than its window. */
  readonly head: Omit<ChatCacheHead, 'level' | Written> & Partial<Pick<ChatCacheHead, Written>>;
  readonly conversations: readonly ChatCacheConversation[];
}

export function packChatState(state: ChatState): PackedChatState {
  return {
    userId: state.userId,
    head: {
      cursor: state.cursor,
      outbox: [...state.outbox],
      drafts: [...state.drafts].map(([conversationId, text]) => ({ conversationId, text })),
      staged: [...state.staged].map(([conversationId, staged]) => ({ conversationId, staged })),
      closed: [...state.closed],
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
    staged: new Map((packed.head.staged ?? []).map((one) => [one.conversationId, one.staged])),
    closed: packed.head.closed ?? [],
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
