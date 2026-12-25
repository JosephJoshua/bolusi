// A person's chats on this device (product-scope.md, "Internal chat"): holds their state
// (models/chat/state.ts), takes what they do, and keeps it in step with the server. NODE-SAFE.
//
// Everything the person does lands in the outbox first and shows at once; one call at a time sends
// what waits and brings back what changed. With no connection the outbox simply waits: `sync` is
// asked again on the server's poke, when the connection returns, and after every action.
import {
  directConversationId,
  storableText,
  type ChatAttachment,
  type ChatSentCard,
  type ChatChange,
  type ChatReactionEmoji,
  type ChatSearchAsk,
  type ChatSearchResponse,
  type ChatVersionsResponse,
  type ChatOverseeResponse,
  type ChatOverseenHistoryResponse,
} from '@bolusi/schemas';

import {
  emptyChatState,
  missesPeople,
  needsSync,
  olderBefore,
  syncRequestOf,
  withChange,
  withDraft,
  withHistory,
  withoutPending,
  withoutSearches,
  withSearch,
  withPeople,
  withRetry,
  withSyncResponse,
  type ChatState,
} from '../models/chat/state.js';
import { conversationsOf } from '../models/chat/view.js';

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

/** What a message goes out with beside its words and what it carries. */
export interface ChatSendMore {
  /** The people the words name. */
  readonly mentions?: readonly string[] | undefined;
  /** It goes out as an announcement, which each reader confirms. */
  readonly announcement?: boolean | undefined;
  /** The message's own id, where it is written once whoever sends it again; else a new one. */
  readonly messageId?: string | undefined;
}

export interface ChatController {
  state(): ChatState;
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
  /** The one-to-one conversation with `peerId`, opened if it is new. Returns its id. */
  openDirect(peerId: string): string;
  /** A new group with these people. Returns its id. */
  createGroup(title: string, memberIds: readonly string[]): string;
  renameGroup(conversationId: string, title: string): void;
  addMembers(conversationId: string, userIds: readonly string[]): void;
  /** Take someone out of a group; the person themselves to leave it. */
  removeMember(conversationId: string, userId: string): void;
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
  /** The words in the conversation's field, kept for when the person comes back; blank for none. */
  setDraft(conversationId: string, text: string): void;
  remove(messageId: string): void;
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
  /** The person has the conversation open and has seen everything in it. */
  markRead(conversationId: string): void;
  /** Send a refused message again as it was. */
  retry(changeId: string): void;
  /** Drop a waiting or refused change. */
  discard(changeId: string): void;
  /** Fetch the page before the oldest message held. Never rejects. */
  loadOlder(conversationId: string): Promise<'loaded' | 'none' | ChatFailure>;
  /** An edited message's earlier texts, read live. */
  versions(messageId: string): Promise<ChatAnswer<ChatVersionsResponse>>;
  /** Search the server's whole history, read live: the device holds only the newest messages. */
  search(request: ChatSearchAsk): Promise<ChatAnswer<ChatSearchResponse>>;
  /** The person opened a find of these words: kept among their recent searches. */
  rememberSearch(text: string): void;
  forgetSearches(): void;
  /**
   * Every conversation the person may look over as an owner, read live and never kept on the
   * device; `refused` for anyone who may not.
   */
  oversee(): Promise<ChatAnswer<ChatOverseeResponse>>;
  /** A page of one of them before `before`, deleted messages with what they said. */
  overseeHistory(
    conversationId: string,
    before: number,
  ): Promise<ChatAnswer<ChatOverseenHistoryResponse>>;
}

export function createChatController(deps: ChatControllerDeps): ChatController {
  let state = emptyChatState(deps.userId);
  const listeners = new Set<() => void>();
  let running: Promise<ChatSyncOutcome> | null = null;
  let queued: Promise<ChatSyncOutcome> | null = null;
  let saving: Promise<void> = Promise.resolve();
  let loading: Promise<void> | null = null;
  let listedPeople = false;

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
      set(withSyncResponse(state, request, answer.value));
      if (!needsSync(state, answer.value)) break;
    }
    // Names for whoever the conversations mention; asked once per sync, never in a loop. Kept names
    // are asked again once per run, so a new colleague can be found and a changed name is read.
    if (!listedPeople || missesPeople(state)) {
      const listed = await deps.transport.people();
      if (listed.ok) {
        listedPeople = true;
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

  return {
    state: () => state,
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
    send(conversationId, body, replyTo = null, media = [], card = null, more = {}) {
      const messageId = more.messageId ?? deps.newId();
      if (media.length > 0) deps.holdMedia?.(messageId, media);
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
        replyTo,
        mentions: [...(more.mentions ?? [])],
        announcement: more.announcement ?? false,
        sentAt: deps.now(),
      }));
      return messageId;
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
    setDraft(conversationId, text) {
      set(withDraft(state, conversationId, storableText(text)));
    },
    remove(messageId) {
      act((changeId) => ({ changeId, type: 'message.delete', messageId }));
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
    react(messageId, emoji) {
      act((changeId) => ({ changeId, type: 'message.react', messageId, emoji }));
    },
    markRead(conversationId) {
      const conversation = state.conversations.get(conversationId);
      if (conversation === undefined || conversation.unread === 0) return;
      const waits = state.outbox.some(
        ({ change, refused }) =>
          refused === null &&
          change.type === 'read' &&
          change.conversationId === conversationId &&
          change.throughSeq >= conversation.lastSeq,
      );
      if (waits) return;
      act((changeId) => ({
        changeId,
        type: 'read',
        conversationId,
        throughSeq: conversation.lastSeq,
      }));
    },
    retry(changeId) {
      set(withRetry(state, changeId));
      void sync();
    },
    discard(changeId) {
      set(withoutPending(state, changeId));
    },
    async loadOlder(conversationId) {
      const before = olderBefore(state, conversationId);
      if (before === null) return 'none';
      const answer = await deps.transport.history(conversationId, before, HISTORY_PAGE);
      if (!answer.ok) return answer.reason;
      set(withHistory(state, conversationId, answer.value));
      return 'loaded';
    },
    versions: (messageId) => deps.transport.versions(messageId),
    search: (request) => deps.transport.search(request),
    oversee: () => deps.transport.oversee(),
    overseeHistory: (conversationId, before) =>
      deps.transport.overseeHistory(conversationId, before, HISTORY_PAGE),
    rememberSearch(text) {
      set(withSearch(state, text));
    },
    forgetSearches() {
      set(withoutSearches(state));
    },
  };
}
