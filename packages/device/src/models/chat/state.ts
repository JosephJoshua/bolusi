// A person's chats as one device holds them (product-scope.md, "Internal chat"): what the server
// last said, and what the person did here that the server has not answered yet. Pure: the
// controller (bootstrap/chat.ts) feeds it answers and actions, screens read it through `view.ts`.
//
// The server keeps every conversation; this is a cache with an outbox. A conversation is held from
// `loadedFrom` (the oldest message here) to its newest with nothing missing in between, so a screen
// never shows a gap as if it were the whole talk. Older pages are asked for as the person scrolls.
import {
  CHAT_CHANGES_MAX,
  CHAT_OPENING_PAGE,
  CHAT_RECENT_SEARCHES_MAX,
  CHAT_SEARCH_TEXT_MAX,
  CHAT_WANT_MAX,
  type ChatChange,
  type ChatConversation,
  type ChatHistoryResponse,
  type ChatMessage,
  type ChatPeopleResponse,
  type ChatPerson,
  type ChatRefusal,
  type ChatSyncRequest,
  type ChatSyncResponse,
  type ChatTaskEntry,
} from '@bolusi/schemas';

/** Something the person did, waiting for the server, or refused by it. */
export interface ChatPending {
  readonly change: ChatChange;
  /** Why the server did not take it; null while it waits to be sent. */
  readonly refused: ChatRefusal | null;
}

/** How much of a conversation the device holds. */
export interface ChatLoaded {
  /** The place of the oldest message held; everything newer is held too. */
  readonly from: number;
  /** Whether the server has messages older than that. */
  readonly hasOlder: boolean;
}

export interface ChatState {
  readonly userId: string;
  readonly cursor: number;
  readonly conversations: ReadonlyMap<string, ChatConversation>;
  /** Per conversation, oldest first. Only conversations in `loaded` have an entry. */
  readonly messages: ReadonlyMap<string, readonly ChatMessage[]>;
  readonly loaded: ReadonlyMap<string, ChatLoaded>;
  /** In the order the person did them. */
  readonly outbox: readonly ChatPending[];
  /** Everyone in the business by id, as the server last listed them; empty until it has. */
  readonly people: ReadonlyMap<string, ChatPerson>;
  /** Each store's name by id. */
  readonly stores: ReadonlyMap<string, string>;
  /** What the person last searched their chats for, newest first. */
  readonly searches: readonly string[];
  /** The person's tasks as the server last listed them: theirs to do and the ones they asked. */
  readonly tasks: readonly ChatTaskEntry[];
}

export function emptyChatState(userId: string): ChatState {
  return {
    userId,
    cursor: 0,
    conversations: new Map(),
    messages: new Map(),
    loaded: new Map(),
    outbox: [],
    people: new Map(),
    stores: new Map(),
    searches: [],
    tasks: [],
  };
}

/**
 * The person opened a find of these words: they go first among the recent searches, once however
 * they were spelled, in place of a shorter search they begin with, and the oldest falls off the end.
 */
export function withSearch(state: ChatState, text: string): ChatState {
  const typed = text.trim().replace(/\s+/g, ' ').slice(0, CHAT_SEARCH_TEXT_MAX);
  if (typed === '') return state;
  const same = typed.toLowerCase();
  if (state.searches[0] === typed) return state;
  return {
    ...state,
    // A shorter search these words carry on from ("masih", then "masih dua") goes too.
    searches: [typed, ...state.searches.filter((was) => !same.startsWith(was.toLowerCase()))].slice(
      0,
      CHAT_RECENT_SEARCHES_MAX,
    ),
  };
}

export function withoutSearches(state: ChatState): ChatState {
  return state.searches.length === 0 ? state : { ...state, searches: [] };
}

/** The server listed the people and stores afresh. */
export function withPeople(state: ChatState, listed: ChatPeopleResponse): ChatState {
  return {
    ...state,
    people: new Map(listed.people.map((person) => [person.userId, person])),
    stores: new Map(listed.stores.map((store) => [store.id, store.name])),
  };
}

/** Whether a conversation names someone the device has no name for yet. */
export function missesPeople(state: ChatState): boolean {
  if (state.people.size === 0) return true;
  for (const conversation of state.conversations.values()) {
    if (conversation.members.some((member) => !state.people.has(member.userId))) return true;
  }
  return false;
}

/** The person did something: it waits in the outbox until the server answers. */
export function withChange(state: ChatState, change: ChatChange): ChatState {
  // "Sudah dibaca" is said once: a second press while the first still waits adds nothing.
  if (
    change.type === 'message.ack' &&
    state.outbox.some(
      (item) => item.change.type === 'message.ack' && item.change.messageId === change.messageId,
    )
  ) {
    return state;
  }
  // A reaction replaces the person's earlier one to the same message that still waits, and a
  // choice to mute their earlier one for the same conversation: only the last one counts.
  const outbox =
    change.type === 'message.react'
      ? state.outbox.filter(
          (item) =>
            item.change.type !== 'message.react' || item.change.messageId !== change.messageId,
        )
      : change.type === 'mute'
        ? state.outbox.filter(
            (item) =>
              item.change.type !== 'mute' || item.change.conversationId !== change.conversationId,
          )
        : state.outbox;
  return { ...state, outbox: [...outbox, { change, refused: null }] };
}

/** The person has seen a refused change (or gives up on it): it leaves the outbox. */
export function withoutPending(state: ChatState, changeId: string): ChatState {
  return { ...state, outbox: state.outbox.filter((item) => item.change.changeId !== changeId) };
}

/** A refused message goes back in line as it was, to be sent again. */
export function withRetry(state: ChatState, changeId: string): ChatState {
  return {
    ...state,
    outbox: state.outbox.map((item) => {
      if (item.change.changeId !== changeId) return item;
      // The message it answered is gone: it goes out again as a message of its own.
      const change =
        item.change.type === 'message.send' && item.refused === 'notFound'
          ? { ...item.change, replyTo: null }
          : item.change;
      return { change, refused: null };
    }),
  };
}

/** What still waits to be sent, in order. */
export function waiting(state: ChatState): readonly ChatChange[] {
  return state.outbox.filter((item) => item.refused === null).map((item) => item.change);
}

/** The next call to the server: the oldest waiting changes, and the conversations not held yet. */
export function syncRequestOf(state: ChatState): ChatSyncRequest {
  const want: string[] = [];
  for (const id of state.conversations.keys()) {
    if (want.length === CHAT_WANT_MAX) break;
    if (!state.loaded.has(id)) want.push(id);
  }
  return { cursor: state.cursor, changes: waiting(state).slice(0, CHAT_CHANGES_MAX), want };
}

/** Whether another call is due right away: the answer was cut short, or more waits or is wanted. */
export function needsSync(state: ChatState, last: ChatSyncResponse | null): boolean {
  if (last?.hasMore === true) return true;
  if (waiting(state).length > 0) return true;
  for (const id of state.conversations.keys()) if (!state.loaded.has(id)) return true;
  return false;
}

function merged(
  held: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
  from: number,
): readonly ChatMessage[] {
  const byId = new Map(held.map((message) => [message.id, message]));
  for (const message of incoming) if (message.seq >= from) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** The server answered `request`. */
export function withSyncResponse(
  state: ChatState,
  request: ChatSyncRequest,
  response: ChatSyncResponse,
): ChatState {
  const result = new Map(response.results.map((row) => [row.changeId, row]));
  const sent = new Set(request.changes.map((change) => change.changeId));
  const outbox: ChatPending[] = [];
  for (const item of state.outbox) {
    const answer = sent.has(item.change.changeId) ? result.get(item.change.changeId) : undefined;
    if (answer === undefined) outbox.push(item);
    // A refused reaction or step on a task (the message was deleted meanwhile) or mute or read
    // mark (the person left the conversation) needs nobody's attention: it goes.
    // So does a delete of a message that is gone already.
    else if (
      answer.status === 'refused' &&
      !(
        item.change.type === 'message.delete' &&
        (answer.reason === 'deleted' || answer.reason === 'notFound')
      ) &&
      item.change.type !== 'read' &&
      item.change.type !== 'message.react' &&
      item.change.type !== 'message.ack' &&
      item.change.type !== 'task.set' &&
      item.change.type !== 'task.done' &&
      item.change.type !== 'task.remove' &&
      item.change.type !== 'mute'
    ) {
      outbox.push({ change: item.change, refused: answer.reason ?? 'notAllowed' });
    }
  }

  const visible = new Set(response.conversationIds);
  const conversations = new Map<string, ChatConversation>();
  for (const [id, conversation] of state.conversations) {
    if (visible.has(id)) conversations.set(id, conversation);
  }
  for (const conversation of response.conversations) {
    if (visible.has(conversation.id)) conversations.set(conversation.id, conversation);
  }

  const loaded = new Map<string, ChatLoaded>();
  const messages = new Map<string, readonly ChatMessage[]>();
  for (const [id, mark] of state.loaded) {
    if (!visible.has(id)) continue;
    loaded.set(id, mark);
    messages.set(id, state.messages.get(id) ?? []);
  }
  const incoming = new Map<string, ChatMessage[]>();
  for (const message of response.messages) {
    const list = incoming.get(message.conversationId) ?? [];
    list.push(message);
    incoming.set(message.conversationId, list);
  }
  // A conversation sent whole is held from the oldest message of its newest page.
  for (const id of response.opened) {
    if (!visible.has(id) || loaded.has(id)) continue;
    const page = (incoming.get(id) ?? []).sort((a, b) => b.seq - a.seq).slice(0, CHAT_OPENING_PAGE);
    const oldest = page[page.length - 1];
    const full = page.length === CHAT_OPENING_PAGE;
    loaded.set(id, { from: full && oldest !== undefined ? oldest.seq : 0, hasOlder: full });
    messages.set(id, []);
  }
  for (const [id, list] of incoming) {
    const mark = loaded.get(id);
    if (mark === undefined) continue;
    messages.set(id, merged(messages.get(id) ?? [], list, mark.from));
  }
  return {
    ...state,
    cursor: response.cursor,
    conversations,
    messages,
    loaded,
    outbox,
    tasks: response.tasks,
  };
}

/** An older page of a conversation arrived. */
export function withHistory(
  state: ChatState,
  conversationId: string,
  page: ChatHistoryResponse,
): ChatState {
  const mark = state.loaded.get(conversationId);
  if (mark === undefined) return state;
  const oldest = page.messages.reduce((min, message) => Math.min(min, message.seq), mark.from);
  const from = page.hasMore ? oldest : 0;
  const loaded = new Map(state.loaded).set(conversationId, { from, hasOlder: page.hasMore });
  const messages = new Map(state.messages).set(
    conversationId,
    merged(state.messages.get(conversationId) ?? [], page.messages, from),
  );
  return { ...state, loaded, messages };
}

/** The place to ask an older page before, or null when the device holds the whole conversation. */
export function olderBefore(state: ChatState, conversationId: string): number | null {
  const mark = state.loaded.get(conversationId);
  if (mark === undefined || !mark.hasOlder) return null;
  const first = state.messages.get(conversationId)?.[0];
  return first === undefined ? null : first.seq;
}
