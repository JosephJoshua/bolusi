// A person's chats on this device (product-scope.md, "Internal chat"): holds their state
// (models/chat/state.ts), takes what they do, and keeps it in step with the server. NODE-SAFE.
//
// Everything the person does lands in the outbox first and shows at once; one call at a time sends
// what waits and brings back what changed. With no connection the outbox simply waits: `sync` is
// asked again on the server's poke, when the connection returns, and after every action.
import {
  CHAT_ACTIVE_EVERY_MS,
  CHAT_PAGE_MAX,
  CHAT_TYPING_EVERY_MS,
  directConversationId,
  storableText,
  storeDayStart,
  type ChatAttachment,
  type ChatSentCard,
  type ChatLocation,
  type ChatStaged,
  type ChatChange,
  type ChatDayResponse,
  type ChatPresence,
  type ChatReactionEmoji,
  type ChatSearchAsk,
  type ChatSearchResponse,
  type ChatVersionsResponse,
  type ChatOverseeResponse,
  type ChatOverseeSearchAsk,
  type ChatOverseenHistoryResponse,
} from '@bolusi/schemas';

import { heldDay } from '../models/chat/day.js';
import {
  emptyChatState,
  forwardsOf,
  missesPeople,
  needsSync,
  olderBefore,
  stagedIn,
  syncRequestOf,
  withChange,
  withDraft,
  withHistory,
  withoutPending,
  withoutSearches,
  withSearch,
  withPeople,
  withRead,
  withRetry,
  withStaged,
  withSyncResponse,
  type ChatState,
} from '../models/chat/state.js';
import { conversationsOf, opensOf } from '../models/chat/view.js';

import type { ChatAnswer, ChatFailure, ChatTransport } from './chat-transport.js';

/** Where a person's chats are kept between app runs (chat-cache.ts). */
export interface ChatCache {
  /** What was kept for the person, or null for nothing readable. */
  load(userId: string): Promise<ChatState | null>;
  save(state: ChatState): Promise<void>;
  /** Whether other people use this device too, as far as is known once `load` answered. */
  shared?(): boolean;
}

export interface ChatControllerDeps {
  readonly userId: string;
  readonly transport: ChatTransport;
  readonly cache: ChatCache;
  readonly now: () => number;
  readonly newId: () => string;
  /**
   * Hold what a message is sent with until it is uploaded: the media queue uploads only what
   * something names. Absent where nothing can be sent with a message.
   */
  readonly holdMedia?: (messageId: string, media: readonly ChatAttachment[]) => void;
}

export type ChatSyncOutcome = 'synced' | ChatFailure;

/** How many calls one `sync` makes at most before it yields; the next trigger carries on. */
const SYNC_ROUNDS_MAX = 20;
const HISTORY_PAGE = 50;
/** How long the names of people and stores are used before a sync asks for them again. */
const PEOPLE_KEPT_MS = 15 * 60_000;
/** How long before who is there is asked again, after each failure in a row. */
const PRESENCE_RETRY_MS = [5_000, 10_000, 20_000, 30_000] as const;
/** An answer that brought nothing sooner than this was not held: the next question waits as long. */
const PRESENCE_REST_MS = 5_000;

/** What a message goes out with beside its words and what it carries. */
export interface ChatSendMore {
  /** The people the words name. */
  readonly mentions?: readonly string[] | undefined;
  /** It goes out as an announcement, which each reader confirms. */
  readonly announcement?: boolean | undefined;
  /** The message's own id, where it is written once whoever sends it again; else a new one. */
  readonly messageId?: string | undefined;
  /** Where the person is, alone in the message with the words or none. */
  readonly location?: ChatLocation | undefined;
}

export interface ChatController {
  state(): ChatState;
  /** Whether the server has answered since the app opened: before that, `state` is what was kept. */
  fetched(): boolean;
  /**
   * Other people use this device too: what the person wrote goes out only while they are the one
   * signed in here.
   */
  shared(): boolean;
  /** Called after every change of state; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Read what was kept, then ask the server. Never rejects. */
  start(): Promise<void>;
  /** Send what waits and fetch what changed. One runs at a time; a call during one joins it. */
  sync(): Promise<ChatSyncOutcome>;
  /** The person changed something the list of people says: it is read again, never an answer older. */
  peopleChanged(): void;
  /** The one-to-one conversation with `peerId`, opened if it is new. Returns its id. */
  openDirect(peerId: string): string;
  /** A new group with these people. Returns its id. */
  createGroup(title: string, memberIds: readonly string[]): string;
  renameGroup(conversationId: string, title: string): void;
  addMembers(conversationId: string, userIds: readonly string[]): void;
  /** Take someone out of a group; the person themselves to leave it. */
  removeMember(conversationId: string, userId: string): void;
  /** Makes someone in a group an admin of it, or no longer one. */
  setAdmin(conversationId: string, userId: string, admin: boolean): void;
  /**
   * Sends held messages (CHAT_SELECT_MAX at most) on to other conversations (CHAT_FORWARD_MAX at
   * most) with all they carry, in the order they were written. Returns the new messages' ids, none
   * for a message that cannot be sent on.
   */
  forward(messageIds: readonly string[], conversationIds: readonly string[]): readonly string[];
  /**
   * Keeps a message at the top of its conversation for everyone in it, or takes it from there.
   * `undo` puts one just taken off back in its own place, with no line about it.
   */
  pin(messageId: string, pinned: boolean, undo?: boolean): void;
  /** Stars messages for the person alone, or takes their stars back. */
  star(messageIds: readonly string[], starred: boolean): void;
  /** Returns the new message's id. */
  send(
    conversationId: string,
    body: string,
    replyTo?: string | null,
    media?: readonly ChatAttachment[],
    /** A record sent as a card, alone in the message with the words or none. */
    card?: ChatSentCard | null,
    /** The people the words name, and whether it goes out as an announcement. */
    more?: ChatSendMore,
  ): string;
  edit(messageId: string, body: string): void;
  /**
   * The conversation's field, kept for when the person comes back: its words, blank for none, and
   * what is with them, left as it was when not given.
   */
  setDraft(conversationId: string, text: string, staged?: ChatStaged): void;
  /** Adds to what is with those words once the conversation's screen is left. */
  stage(conversationId: string, change: (was: ChatStaged) => Partial<ChatStaged>): void;
  /** The device has deleted the files that wait in the conversation's field. */
  filesGone(conversationId: string): boolean;
  remove(messageId: string): void;
  /** Deletes several of the person's own messages. */
  removeAll(messageIds: readonly string[]): void;
  /** "Sudah dibaca" on an announcement. */
  ack(messageId: string): void;
  /** Makes a message a task for someone, or changes whose it is and the day it is due. */
  setTask(messageId: string, assigneeId: string, dueDay: string | null): void;
  /** "Selesai" on a task, or taking that back. */
  doneTask(messageId: string, done: boolean): void;
  /** The message stops being a task. */
  removeTask(messageId: string): void;
  /** The person's one reaction to a message; null takes it back. */
  react(messageId: string, emoji: ChatReactionEmoji | null): void;
  /** No notice of new messages here, and none counted on the chat place; the person's own choice. */
  mute(conversationId: string, muted: boolean): void;
  /** Keeps a conversation at the top of the person's own list, or lets it go. */
  keepTop(conversationId: string, top: boolean): void;
  /** The person marks a conversation unread for themselves, or takes that back. */
  markUnread(conversationId: string, marked: boolean): void;
  /** The person has the conversation open and has seen everything in it; its unread mark goes. */
  /**
   * Everything there is read, or with `throughSeq` what stands up to it: a notification may be of a
   * message this device has not fetched yet.
   */
  markRead(conversationId: string, throughSeq?: number): void;
  /** Send a refused message again as it was. */
  retry(changeId: string): void;
  /** Drop a waiting or refused change. */
  discard(changeId: string): void;
  /** Fetch the page before the oldest message held. Never rejects. */
  /** `far`: on the way to a message far back, so as much at once as the server gives. */
  loadOlder(conversationId: string, far?: boolean): Promise<'loaded' | 'none' | ChatFailure>;
  /** An edited message's earlier texts, read live. */
  versions(messageId: string): Promise<ChatAnswer<ChatVersionsResponse>>;
  /** Search the server's whole history, read live: the device holds only the newest messages. */
  search(request: ChatSearchAsk): Promise<ChatAnswer<ChatSearchResponse>>;
  /**
   * Where a store day (`YYYY-MM-DD`) begins in a conversation: its first message, or the next day's
   * that has one. Said from what this device holds where that reaches back far enough.
   */
  findDay(conversationId: string, day: string): Promise<ChatAnswer<ChatDayResponse>>;
  /** The person opened a find of these words: kept among their recent searches. */
  rememberSearch(text: string): void;
  forgetSearches(): void;
  /**
   * Every conversation the person may look over as an owner, read live and never kept on the
   * device; `refused` for anyone who may not.
   */
  oversee(): Promise<ChatAnswer<ChatOverseeResponse>>;
  /**
   * A page of one of them before `before`, deleted messages with what they said. `far`: on the way
   * to a message far back, so as much at once as the server gives.
   */
  overseeHistory(
    conversationId: string,
    before: number,
    far?: boolean,
  ): Promise<ChatAnswer<ChatOverseenHistoryResponse>>;
  /** What fits among all of them, read live and never kept. */
  overseeSearch(request: ChatOverseeSearchAsk): Promise<ChatAnswer<ChatOverseenHistoryResponse>>;
  /**
   * The app is in front of the person, unlocked as them, or is not any more. While it is, the
   * server is told once a minute; whoever set it true sets it false when the person leaves.
   */
  setActive(active: boolean): void;
  /**
   * The person types in a conversation (called on every letter; the server hears of it now and
   * then), or stopped. A message sent ends it by itself.
   */
  typing(conversationId: string, typing: boolean): void;
  /**
   * Tells who is there in an open conversation each time that changes, null while it is not known
   * (no connection). Returns the stop, to call when the conversation closes.
   */
  watchPresence(
    conversationId: string,
    listener: (presence: ChatPresence | null) => void,
  ): () => void;
  /**
   * Tells who types in which of the person's conversations each time that changes, for the list of
   * them: ids by conversation, empty while it is not known. Returns the stop.
   */
  watchTyping(listener: (typing: ChatTypingRooms) => void): () => void;
}

/** Who types in each conversation; one nobody types in is not among them. */
export type ChatTypingRooms = ReadonlyMap<string, readonly string[]>;

export function createChatController(deps: ChatControllerDeps): ChatController {
  let state = emptyChatState(deps.userId);
  const listeners = new Set<() => void>();
  let running: Promise<ChatSyncOutcome> | null = null;
  let queued: Promise<ChatSyncOutcome> | null = null;
  let saving: Promise<void> = Promise.resolve();
  let loading: Promise<void> | null = null;
  let fetched = false;
  let peopleListedAt: number | null = null;
  /** Bumped by a change here to what the list of people says: a list asked before it is dropped. */
  let peopleTurn = 0;
  /** What the server last said of the photos, and what it said before the list held was asked. */
  let photos: string | undefined;
  let photosListed: string | undefined;
  let beating: ReturnType<typeof setInterval> | null = null;
  let typed: { readonly conversationId: string; readonly at: number } | null = null;

  /**
   * What was kept is read once, before the first call to the server and before anything is written
   * over it. Until then only the person's own actions change the state, so they go after what
   * already waited.
   */
  const loaded = (): Promise<void> => {
    loading ??= deps.cache
      .load(deps.userId)
      .catch(() => null)
      .then((kept) => {
        if (kept === null) return;
        set({
          ...kept,
          outbox: [...kept.outbox, ...state.outbox],
          drafts: new Map([...kept.drafts, ...state.drafts]),
          staged: new Map([...kept.staged, ...state.staged]),
          searches: state.searches.length > 0 ? state.searches : kept.searches,
        });
      });
    return loading;
  };

  const set = (next: ChatState): void => {
    if (next === state) return;
    state = next;
    // One write at a time, each of the newest state; a failed write costs only the cache.
    saving = saving
      .then(loaded)
      .then(() => deps.cache.save(state))
      .catch(() => undefined);
    for (const listener of listeners) listener();
  };

  const runSync = async (): Promise<ChatSyncOutcome> => {
    await loaded();
    for (let round = 0; round < SYNC_ROUNDS_MAX; round += 1) {
      const request = syncRequestOf(state);
      const answer = await deps.transport.sync(request);
      if (!answer.ok) return answer.reason;
      photos = answer.value.photos;
      const next = withSyncResponse(state, request, answer.value);
      const done = !needsSync(next, answer.value);
      const first = done && !fetched;
      fetched ||= done;
      if (next !== state) set(next);
      else if (first) for (const listener of listeners) listener();
      if (done) break;
    }
    // Names for whoever the conversations mention; asked once per sync, never in a loop. Kept names
    // are asked again now and then, so a new colleague can be found and a changed name is read; and
    // as soon as the server says that a photo changed.
    const old = peopleListedAt === null || deps.now() - peopleListedAt >= PEOPLE_KEPT_MS;
    if (old || photos !== photosListed || missesPeople(state)) {
      const turn = peopleTurn;
      const asked = photos;
      const listed = await deps.transport.people();
      if (listed.ok && turn === peopleTurn) {
        peopleListedAt = deps.now();
        photosListed = asked;
        set(withPeople(state, listed.value));
      }
    }
    return 'synced';
  };

  const startSync = (): Promise<ChatSyncOutcome> => {
    running = runSync().finally(() => {
      running = null;
    });
    return running;
  };

  // A call made while one runs gets a run of its own right after it, shared by every such call:
  // the running one may have read the outbox before this caller's change, or be about to fail.
  const sync = (): Promise<ChatSyncOutcome> => {
    if (running === null) return startSync();
    queued ??= running.then(() => {
      queued = null;
      return startSync();
    });
    return queued;
  };

  const act = (change: (changeId: string) => ChatChange): void => {
    set(withChange(state, change(deps.newId())));
    void sync();
  };

  /** Asks who is there again and again until stopped; `conversationId` null asks of them all. */
  const watchThere = (
    conversationId: string | null,
    listener: (presence: ChatPresence | null) => void,
  ): (() => void) => {
    const gone = new AbortController();
    // Read through a call: it turns true while the loop waits.
    const stopped = (): boolean => gone.signal.aborted;
    const rest = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        gone.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    const watch = async (): Promise<void> => {
      let known: string | null = null;
      let failures = 0;
      while (!stopped()) {
        const asked = deps.now();
        const answer: ChatAnswer<ChatPresence> = await deps.transport
          .presence({ conversationId, known }, gone.signal)
          .catch(() => ({ ok: false, reason: 'offline' }));
        if (stopped()) return;
        if (!answer.ok) {
          // What was true before is not shown as true now.
          if (known !== null) listener(null);
          known = null;
          if (answer.reason === 'refused') return;
          await rest(PRESENCE_RETRY_MS[Math.min(failures, PRESENCE_RETRY_MS.length - 1)] ?? 0);
          failures += 1;
          continue;
        }
        failures = 0;
        if (answer.value.mark !== known) {
          known = answer.value.mark;
          listener(answer.value);
        } else if (deps.now() - asked < PRESENCE_REST_MS) await rest(PRESENCE_REST_MS);
      }
    };
    void watch();
    return () => gone.abort();
  };

  const tellActive = (active: boolean): void => {
    void deps.transport.active(active).catch(() => undefined);
  };

  return {
    state: () => state,
    fetched: () => fetched,
    shared: () => deps.cache.shared?.() ?? false,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start() {
      await sync();
    },
    sync,
    peopleChanged() {
      peopleTurn += 1;
      peopleListedAt = null;
      void sync();
    },
    openDirect(peerId) {
      const id = directConversationId(deps.userId, peerId);
      if (!conversationsOf(state).has(id))
        act((changeId) => ({ changeId, type: 'direct.open', peerId }));
      return id;
    },
    createGroup(title, memberIds) {
      const conversationId = deps.newId();
      act((changeId) => ({
        changeId,
        type: 'group.create',
        conversationId,
        title: storableText(title).trim(),
        memberIds: [...new Set(memberIds)].filter((id) => id !== deps.userId),
      }));
      return conversationId;
    },
    renameGroup(conversationId, title) {
      act((changeId) => ({
        changeId,
        type: 'group.rename',
        conversationId,
        title: storableText(title).trim(),
      }));
    },
    addMembers(conversationId, userIds) {
      if (userIds.length === 0) return;
      act((changeId) => ({
        changeId,
        type: 'members.add',
        conversationId,
        userIds: [...new Set(userIds)],
      }));
    },
    removeMember(conversationId, userId) {
      act((changeId) => ({ changeId, type: 'members.remove', conversationId, userId }));
    },
    setAdmin(conversationId, userId, admin) {
      act((changeId) => ({ changeId, type: 'members.admin', conversationId, userId, admin }));
    },
    send(conversationId, body, replyTo = null, media = [], card = null, more = {}) {
      const messageId = more.messageId ?? deps.newId();
      // The server ends it with the message.
      if (typed?.conversationId === conversationId) typed = null;
      if (media.length > 0) deps.holdMedia?.(messageId, media);
      set(opensOf(state, [conversationId], deps.newId).reduce(withChange, state));
      act((changeId) => ({
        changeId,
        type: 'message.send',
        messageId,
        conversationId,
        body: storableText(body),
        media: media.map((item) =>
          item.kind === 'file' ? { ...item, name: storableText(item.name) } : item,
        ),
        card,
        location: more.location ?? null,
        replyTo,
        mentions: [...(more.mentions ?? [])],
        announcement: more.announcement ?? false,
        forwardOf: null,
        sentAt: deps.now(),
      }));
      return messageId;
    },
    forward(messageIds, conversationIds) {
      const changes = forwardsOf(state, messageIds, conversationIds, deps.newId, deps.now());
      if (changes.length === 0) return [];
      set([...opensOf(state, conversationIds, deps.newId), ...changes].reduce(withChange, state));
      void sync();
      return changes.map((change) => change.messageId);
    },
    pin(messageId, pinned, undo) {
      act((changeId) => ({ changeId, type: 'message.pin', messageId, pinned, undo }));
    },
    star(messageIds, starred) {
      if (messageIds.length === 0) return;
      set(
        messageIds.reduce(
          (next, messageId) =>
            withChange(next, { changeId: deps.newId(), type: 'message.star', messageId, starred }),
          state,
        ),
      );
      void sync();
    },
    edit(messageId, body) {
      act((changeId) => ({
        changeId,
        type: 'message.edit',
        messageId,
        body: storableText(body),
        writtenAt: deps.now(),
      }));
    },
    setDraft(conversationId, text, staged) {
      set(withDraft(state, conversationId, storableText(text), staged, deps.now()));
    },
    stage(conversationId, change) {
      set(withStaged(state, conversationId, change, deps.now()));
    },
    filesGone: (conversationId) => stagedIn(state, conversationId, deps.now()).filesGone,
    remove(messageId) {
      act((changeId) => ({ changeId, type: 'message.delete', messageId }));
    },
    removeAll(messageIds) {
      if (messageIds.length === 0) return;
      set(
        messageIds.reduce(
          (next, messageId) =>
            withChange(next, { changeId: deps.newId(), type: 'message.delete', messageId }),
          state,
        ),
      );
      void sync();
    },
    ack(messageId) {
      act((changeId) => ({ changeId, type: 'message.ack', messageId }));
    },
    setTask(messageId, assigneeId, dueDay) {
      act((changeId) => ({ changeId, type: 'task.set', messageId, assigneeId, dueDay }));
    },
    doneTask(messageId, done) {
      act((changeId) => ({ changeId, type: 'task.done', messageId, done }));
    },
    removeTask(messageId) {
      act((changeId) => ({ changeId, type: 'task.remove', messageId }));
    },
    mute(conversationId, muted) {
      act((changeId) => ({ changeId, type: 'mute', conversationId, muted }));
    },
    keepTop(conversationId, top) {
      act((changeId) => ({ changeId, type: 'top', conversationId, top }));
    },
    react(messageId, emoji) {
      act((changeId) => ({ changeId, type: 'message.react', messageId, emoji }));
    },
    markUnread(conversationId, marked) {
      if (!state.conversations.has(conversationId)) return;
      act((changeId) => ({ changeId, type: 'unread', conversationId, marked }));
    },
    markRead(conversationId, throughSeq) {
      const conversation = state.conversations.get(conversationId);
      if (throughSeq !== undefined && (conversation?.lastSeq ?? 0) < throughSeq) {
        set(withRead(state, conversationId, throughSeq, deps.newId()));
        void sync();
        return;
      }
      if (conversation === undefined) return;
      // As the person left it here: a mark they just made waits to be sent, and this ends it.
      const marked = conversationsOf(state).get(conversationId)?.marked === true;
      if (conversation.unread === 0 && !marked) return;
      const waits = state.outbox.some(
        ({ change, refused }) =>
          !marked &&
          refused === null &&
          change.type === 'read' &&
          change.conversationId === conversationId &&
          change.throughSeq >= conversation.lastSeq,
      );
      if (waits) return;
      set(withRead(state, conversationId, conversation.lastSeq, deps.newId()));
      void sync();
    },
    retry(changeId) {
      set(withRetry(state, changeId));
      void sync();
    },
    discard(changeId) {
      set(withoutPending(state, changeId));
    },
    async loadOlder(conversationId, far = false) {
      const before = olderBefore(state, conversationId);
      if (before === null) return 'none';
      const answer = await deps.transport.history(
        conversationId,
        before,
        far ? CHAT_PAGE_MAX : HISTORY_PAGE,
      );
      if (!answer.ok) return answer.reason;
      set(withHistory(state, conversationId, answer.value));
      return 'loaded';
    },
    versions: (messageId) => deps.transport.versions(messageId),
    search: (request) => deps.transport.search(request),
    async findDay(conversationId, day) {
      const held = heldDay(state, conversationId, storeDayStart(day));
      return held === undefined
        ? deps.transport.day(conversationId, day)
        : { ok: true, value: { message: held } };
    },
    oversee: () => deps.transport.oversee(),
    overseeHistory: (conversationId, before, far = false) =>
      deps.transport.overseeHistory(conversationId, before, far ? CHAT_PAGE_MAX : HISTORY_PAGE),
    overseeSearch: (request) => deps.transport.overseeSearch(request),
    setActive(active) {
      if (active === (beating !== null)) return;
      if (beating !== null) clearInterval(beating);
      beating = active ? setInterval(() => tellActive(true), CHAT_ACTIVE_EVERY_MS) : null;
      tellActive(active);
    },
    typing(conversationId, typing) {
      const now = deps.now();
      const said = typed?.conversationId === conversationId ? typed : null;
      if (typing ? said !== null && now - said.at < CHAT_TYPING_EVERY_MS : said === null) return;
      // A conversation started here that the server has not taken has nobody to see it.
      if (!state.conversations.has(conversationId)) return;
      typed = typing ? { conversationId, at: now } : null;
      void deps.transport.typing(conversationId, typing).catch(() => undefined);
    },
    watchPresence: watchThere,
    watchTyping: (listener) =>
      watchThere(null, (presence) =>
        listener(
          new Map((presence?.rooms ?? []).map((room) => [room.conversationId, room.typing])),
        ),
      ),
    rememberSearch(text) {
      set(withSearch(state, text));
    },
    forgetSearches() {
      set(withoutSearches(state));
    },
  };
}
