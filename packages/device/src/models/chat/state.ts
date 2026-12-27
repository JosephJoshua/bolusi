// A person's chats as one device holds them (product-scope.md, "Internal chat"): what the server
// last said, and what the person did here that the server has not answered yet. Pure: the
// controller (bootstrap/chat.ts) feeds it answers and actions, screens read it through `view.ts`.
//
// The server keeps every conversation; this is a cache with an outbox. A conversation is held from
// `loadedFrom` (the oldest message here) to its newest with nothing missing in between, so a screen
// never shows a gap as if it were the whole talk. Older pages are asked for as the person scrolls.
import {
  CHAT_BODY_MAX,
  CHAT_CHANGES_MAX,
  CHAT_FORWARD_MAX,
  CHAT_OPENING_PAGE,
  CHAT_RECENT_SEARCHES_MAX,
  CHAT_SEARCH_TEXT_MAX,
  CHAT_SELECT_MAX,
  CHAT_NOTHING_STAGED,
  CHAT_WANT_MAX,
  directConversationId,
  type ChatChange,
  type ChatClosed,
  type ChatConversation,
  type ChatHistoryResponse,
  type ChatMessage,
  type ChatPeopleResponse,
  type ChatPerson,
  type ChatRefusal,
  type ChatStaged,
  type ChatSyncRequest,
  type ChatSyncResponse,
  type ChatTaskEntry,
} from '@bolusi/schemas';

import { mentionsIn } from './mentions.js';

/** Something the person did, waiting for the server, or refused by it. */
export interface ChatPending {
  readonly change: ChatChange;
  /** Why the server did not take it; null while it waits to be sent. */
  readonly refused: ChatRefusal | null;
  /**
   * What its conversation was called when the person did it, to name it once they are no longer in
   * it; null when the device did not know, or the change is about no conversation.
   */
  readonly title: string | null;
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
  /** Per conversation, the words written there and not sent. */
  readonly drafts: ReadonlyMap<string, string>;
  /** Per conversation, what is with those words: files, a record, the message answered or rewritten. */
  readonly staged: ReadonlyMap<string, ChatStaged>;
  /** Conversations the person is no longer in, until they have read so. */
  readonly closed: readonly ChatClosed[];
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
    drafts: new Map(),
    staged: new Map(),
    closed: [],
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

/** Whether a conversation names someone the device does not know, or knows from before they left. */
export function missesPeople(state: ChatState): boolean {
  if (state.people.size === 0) return true;
  for (const conversation of state.conversations.values()) {
    for (const { userId, active } of conversation.members) {
      const person = state.people.get(userId);
      // A conversation says at once that its other person's account closed.
      if (person === undefined || (!active && person.active)) return true;
    }
  }
  return false;
}

/** A capture nothing was sent with is deleted from the device a day after it was taken. */
const FILES_KEPT_MS = 24 * 60 * 60 * 1000;

const holdsFiles = (staged: ChatStaged): boolean =>
  staged.photos.length > 0 || staged.video !== null || staged.file !== null;

const isNothing = (staged: ChatStaged): boolean =>
  !holdsFiles(staged) &&
  staged.replying === null &&
  staged.editing === null &&
  staged.card === null &&
  staged.named.length === 0 &&
  !staged.announces;

/**
 * A conversation's field as the person left it: its words, and all that is with them (`staged`;
 * left as it was when not given). Blank words and nothing staged leave no draft.
 */
export function withDraft(
  state: ChatState,
  conversationId: string,
  text: string,
  staged: ChatStaged = state.staged.get(conversationId) ?? CHAT_NOTHING_STAGED,
  now = 0,
): ChatState {
  const was = state.staged.get(conversationId);
  // Their day began when the first was added, however often the field is kept again since.
  const filedAt = holdsFiles(staged) ? (staged.filedAt ?? was?.filedAt ?? now) : null;
  const words = text.trim() === '' ? undefined : text.slice(0, CHAT_BODY_MAX);
  // It closed while they were writing: the notice about it keeps the words, for them to copy.
  if (state.closed.some((one) => one.conversationId === conversationId)) {
    const draft = unsentWords(words, staged);
    const files = unsentFiles({ ...staged, filedAt });
    return draft === null && files === null
      ? state
      : {
          ...state,
          closed: state.closed.map((one) =>
            one.conversationId === conversationId
              ? { ...one, draft: draft ?? one.draft, files: files ?? one.files }
              : one,
          ),
        };
  }
  const kept = isNothing(staged) ? undefined : { ...staged, filedAt };
  const sameStaged =
    kept === was || (kept !== undefined && JSON.stringify(kept) === JSON.stringify(was));
  if (state.drafts.get(conversationId) === words && sameStaged) return state;
  const put = <T>(map: ReadonlyMap<string, T>, value: T | undefined): ReadonlyMap<string, T> => {
    const next = new Map(map);
    if (value === undefined) next.delete(conversationId);
    else next.set(conversationId, value);
    return next;
  };
  return {
    ...state,
    drafts: put(state.drafts, words),
    staged: sameStaged ? state.staged : put(state.staged, kept),
  };
}

/** The words a person has in a conversation's field: a message being rewritten first, when changed. */
export function unsentWords(
  words: string | undefined,
  staged: ChatStaged | undefined,
): string | null {
  const editing = staged?.editing ?? null;
  return editing !== null &&
    editing.words.trim() !== editing.text.trim() &&
    editing.words.trim() !== ''
    ? editing.words
    : (words ?? null);
}

/** The files a person has in a conversation's field; null for none. */
function unsentFiles(staged: ChatStaged | undefined): ChatClosed['files'] {
  if (staged === undefined || !holdsFiles(staged)) return null;
  const { photos, video, file, filedAt } = staged;
  return { photos, video, file, filedAt };
}

/** What waits in a conversation's field beside its words; files the device has deleted are gone. */
export function stagedIn(
  state: ChatState,
  conversationId: string,
  now: number,
): { readonly staged: ChatStaged; readonly filesGone: boolean } {
  const staged = state.staged.get(conversationId) ?? CHAT_NOTHING_STAGED;
  const filesGone = staged.filedAt !== null && now - staged.filedAt >= FILES_KEPT_MS;
  return {
    staged: filesGone ? { ...staged, photos: [], video: null, file: null, filedAt: null } : staged,
    filesGone,
  };
}

/** Adds to what is with a conversation's words from outside its open screen, `now` as it is kept. */
export function withStaged(
  state: ChatState,
  conversationId: string,
  change: (was: ChatStaged) => Partial<ChatStaged>,
  now: number,
): ChatState {
  const words = state.drafts.get(conversationId) ?? '';
  const files = state.closed.find((one) => one.conversationId === conversationId)?.files;
  const { staged } =
    files == null
      ? stagedIn(state, conversationId, now)
      : { staged: { ...CHAT_NOTHING_STAGED, ...files } };
  // Without the files the device has deleted first, whose day the new ones would else go on with.
  const cleared = withDraft(state, conversationId, words, staged, now);
  return withDraft(cleared, conversationId, words, { ...staged, ...change(staged) }, now);
}

/**
 * Whether two states say the same but for what is being written and searched: what the lines of a
 * conversation are drawn from has then not changed.
 */
export function sameTalk(a: ChatState, b: ChatState): boolean {
  return (Object.keys(a) as (keyof ChatState)[]).every(
    (key) =>
      key === 'drafts' ||
      key === 'staged' ||
      key === 'searches' ||
      key === 'closed' ||
      a[key] === b[key],
  );
}

/** What a conversation is called now, as far as the device knows. */
function conversationName(state: ChatState, conversation: ChatConversation): string | null {
  if (conversation.kind === 'group') return conversation.title;
  if (conversation.kind === 'store') {
    return conversation.storeId === null ? null : (state.stores.get(conversation.storeId) ?? null);
  }
  const peer = conversation.members.find((member) => member.userId !== state.userId);
  return peer === undefined ? null : (state.people.get(peer.userId)?.name ?? null);
}

/** What the conversation a change is about is called now, as far as the device knows. */
function titleOf(state: ChatState, change: ChatChange): string | null {
  if (!('conversationId' in change)) return null;
  const id = change.conversationId;
  const conversation = state.conversations.get(id);
  if (conversation === undefined) {
    // One the person started here and the server has not taken yet.
    for (const { change: made } of state.outbox) {
      if (made.type === 'group.create' && made.conversationId === id) return made.title;
      if (made.type === 'direct.open' && directConversationId(state.userId, made.peerId) === id) {
        return state.people.get(made.peerId)?.name ?? null;
      }
    }
    return null;
  }
  return conversationName(state, conversation);
}

/** The person did something: it waits in the outbox until the server answers. */
export function withChange(state: ChatState, change: ChatChange): ChatState {
  if (change.type === 'message.edit') return withEdit(state, change);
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
  // choice to mute or to mark unread their earlier one for the same conversation, pinning or
  // starring a message or not their earlier choice for it, and making someone an admin or not the
  // earlier choice about them: only the last one counts. Keeping a chat at the top is not among
  // them: whether there is room depends on what was let go before it.
  const outbox =
    change.type === 'message.react'
      ? state.outbox.filter(
          (item) =>
            item.change.type !== 'message.react' || item.change.messageId !== change.messageId,
        )
      : change.type === 'message.pin' || change.type === 'message.star'
        ? state.outbox.filter(
            (item) =>
              item.change.type !== change.type || item.change.messageId !== change.messageId,
          )
        : change.type === 'mute' || change.type === 'unread'
          ? state.outbox.filter(
              (item) =>
                item.change.type !== change.type ||
                item.change.conversationId !== change.conversationId,
            )
          : change.type === 'members.admin'
            ? state.outbox.filter(
                (item) =>
                  item.change.type !== 'members.admin' ||
                  item.change.conversationId !== change.conversationId ||
                  item.change.userId !== change.userId,
              )
            : state.outbox;
  return {
    ...state,
    outbox: [...outbox, { change, refused: null, title: titleOf(state, change) }],
  };
}

/**
 * A message still in the queue holds its last words itself, also one refused while they were being
 * rewritten. After one that waits the rewrite goes all the same: the server may already have the old
 * words from a call whose answer is not here, and else it changes nothing.
 */
function withEdit(
  state: ChatState,
  change: Extract<ChatChange, { type: 'message.edit' }>,
): ChatState {
  const send = state.outbox.find((item) => isSendOf(item, change.messageId));
  const item: ChatPending = { change, refused: null, title: titleOf(state, change) };
  if (send === undefined) return { ...state, outbox: [...state.outbox, item] };
  const rewritten = state.outbox
    .filter(
      (one) => one.change.type !== 'message.edit' || one.change.messageId !== change.messageId,
    )
    .map((one) =>
      one.change.type === 'message.send' && one.change.messageId === change.messageId
        ? {
            ...one,
            change: {
              ...one.change,
              body: change.body,
              // Someone whose name was taken out is not called by it.
              mentions: stillNamed(state, one.change, change.body),
            },
          }
        : one,
    );
  return { ...state, outbox: send.refused === null ? [...rewritten, item] : rewritten };
}

const isSendOf = (item: ChatPending, messageId: string): boolean =>
  item.change.type === 'message.send' && item.change.messageId === messageId;

/**
 * Those a message named whom its new words name too. Someone whose name the old words do not have
 * either (renamed since, or not known here) stays: nobody took it out.
 */
function stillNamed(
  state: ChatState,
  sent: Extract<ChatChange, { type: 'message.send' }>,
  body: string,
): string[] {
  const people = sent.mentions.map((userId) => ({
    userId,
    name: state.people.get(userId)?.name ?? '',
  }));
  const before = mentionsIn(sent.body, people);
  const after = mentionsIn(body, people);
  return sent.mentions.filter((userId) => !before.includes(userId) || after.includes(userId));
}

/** The person has seen a conversation up to `throughSeq`, and the unread mark this device knew of. */
export function withRead(
  state: ChatState,
  conversationId: string,
  throughSeq: number,
  changeId: string,
): ChatState {
  const conversation = state.conversations.get(conversationId);
  const marking = state.outbox.some(
    ({ change }) => change.type === 'unread' && change.conversationId === conversationId,
  );
  // A mark the server has not named yet cannot be told from any other: whichever is there goes.
  const mark =
    marking || conversation === undefined
      ? undefined
      : conversation.marked
        ? (conversation.markedAt ?? undefined)
        : null;
  return withChange(state, { changeId, type: 'read', conversationId, throughSeq, mark });
}

/**
 * Held messages sent on to other conversations, one change each, in each conversation in the order
 * they were written. The server takes what they carry from the originals itself; what is written
 * here is what this device shows until then. Nothing for a message that is not held, deleted, or a
 * line the app wrote.
 */
export function forwardsOf(
  state: ChatState,
  messageIds: readonly string[],
  conversationIds: readonly string[],
  newId: () => string,
  now: number,
): readonly Extract<ChatChange, { type: 'message.send' }>[] {
  const asked = new Set(messageIds);
  const originals = [...state.messages.values()]
    .flat()
    .filter(({ id, deletedAt, event }) => asked.has(id) && deletedAt === null && event === null)
    .sort((a, b) => a.seq - b.seq)
    .slice(0, CHAT_SELECT_MAX);
  return [...new Set(conversationIds)].slice(0, CHAT_FORWARD_MAX).flatMap((conversationId) =>
    originals.map(({ id, body, media, card, location }) => ({
      type: 'message.send' as const,
      changeId: newId(),
      messageId: newId(),
      conversationId,
      body,
      media: [...media],
      card: card === null ? null : { kind: card.kind, id: card.id, title: card.title },
      location,
      replyTo: null,
      mentions: [],
      announcement: false,
      forwardOf: id,
      sentAt: now,
    })),
  );
}

/**
 * The person has seen a refused change (or gives up on it): it leaves the outbox. A conversation
 * that closed is put away by its own id.
 */
export function withoutPending(state: ChatState, changeId: string): ChatState {
  const gone = state.outbox.find((item) => item.change.changeId === changeId)?.change;
  return {
    ...state,
    outbox: state.outbox.filter(
      ({ change }) =>
        change.changeId !== changeId &&
        // A message that is not sent has no rewrite either.
        !(
          gone?.type === 'message.send' &&
          change.type === 'message.edit' &&
          change.messageId === gone.messageId
        ),
    ),
    closed: state.closed.filter((one) => one.conversationId !== changeId),
  };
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
      return { ...item, change, refused: null };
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
  const answered: ChatPending[] = [];
  for (const item of state.outbox) {
    const answer = sent.has(item.change.changeId) ? result.get(item.change.changeId) : undefined;
    if (answer === undefined) answered.push(item);
    // A refused reaction, pin, star or step on a task already made (the message was deleted
    // meanwhile) or mute, read or unread mark (the person left the conversation) needs nobody's
    // attention: it goes. So does a delete of a message that is gone already, and a chat to keep at
    // the top the person left; one there was no room for is said.
    else if (
      answer.status === 'refused' &&
      !(
        item.change.type === 'message.delete' &&
        (answer.reason === 'deleted' || answer.reason === 'notFound')
      ) &&
      !(item.change.type === 'top' && answer.reason !== 'notAllowed') &&
      item.change.type !== 'read' &&
      item.change.type !== 'message.react' &&
      item.change.type !== 'message.ack' &&
      item.change.type !== 'task.done' &&
      item.change.type !== 'task.remove' &&
      item.change.type !== 'message.pin' &&
      item.change.type !== 'message.star' &&
      item.change.type !== 'unread' &&
      item.change.type !== 'mute'
    ) {
      answered.push({ ...item, refused: answer.reason ?? 'notAllowed' });
    }
  }

  // A refused message holds its last words itself: its rewrite has nothing to change.
  const outbox = answered.filter(
    ({ change }) =>
      change.type !== 'message.edit' ||
      !answered.some((item) => item.refused !== null && isSendOf(item, change.messageId)),
  );

  const visible = new Set(response.conversationIds);
  const conversations = new Map<string, ChatConversation>();
  for (const [id, conversation] of state.conversations) {
    if (visible.has(id)) conversations.set(id, conversation);
  }
  for (const conversation of response.conversations) {
    if (visible.has(conversation.id)) conversations.set(conversation.id, conversation);
  }

  // A conversation the person is no longer in closes: said to them unless they left it themselves,
  // with the words and files they had not sent there. Its draft has nowhere to go.
  const drafts = new Map(state.drafts);
  const staged = new Map(state.staged);
  const closed = state.closed.filter((one) => !visible.has(one.conversationId));
  // Back in one before they read that it closed: their words and files are there again.
  for (const { conversationId, draft, files } of state.closed) {
    if (!visible.has(conversationId)) continue;
    if (draft !== null) drafts.set(conversationId, draft);
    if (files !== null) staged.set(conversationId, { ...CHAT_NOTHING_STAGED, ...files });
  }
  // A shared device forgets its conversations at the end of a run: there a kept draft says the
  // person was in one. One they started here is not at the server yet.
  const starting = new Set(
    outbox.flatMap(({ change }) =>
      change.type === 'direct.open'
        ? [directConversationId(state.userId, change.peerId)]
        : change.type === 'group.create'
          ? [change.conversationId]
          : [],
    ),
  );
  for (const id of new Set([...state.conversations.keys(), ...drafts.keys(), ...staged.keys()])) {
    if (visible.has(id) || starting.has(id)) continue;
    const conversation = state.conversations.get(id);
    const left = request.changes.some(
      (change) =>
        change.type === 'members.remove' &&
        change.conversationId === id &&
        change.userId === state.userId,
    );
    if (!left) {
      closed.push({
        conversationId: id,
        title: conversation === undefined ? null : conversationName(state, conversation),
        draft: unsentWords(drafts.get(id), staged.get(id)),
        files: unsentFiles(staged.get(id)),
      });
    }
    drafts.delete(id);
    staged.delete(id);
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
    drafts,
    staged,
    closed,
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
