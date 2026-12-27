// What the chat screens draw (product-scope.md, "Internal chat"): the list of conversations and one
// conversation's lines, with what the person did here laid over what the server last said, so a
// message appears the moment it is written and wears a waiting mark until the server has it.
import {
  CHAT_PINS_MAX,
  directConversationId,
  type ChatChange,
  type ChatAttachment,
  type ChatCard,
  type ChatConversation,
  type ChatEvent,
  type ChatLocation,
  type ChatMessage,
  type ChatPhoto,
  type ChatPin,
  type ChatQuote,
  type ChatReaction,
  type ChatTask,
  type ChatReactionEmoji,
  type ChatRefusal,
  type ChatDocument,
  type ChatVideo,
  type ChatVoice,
} from '@bolusi/schemas';

import type { ChatState } from './state.js';
import { waitingStars } from './stars.js';
import { taskWithWaiting } from './tasks.js';

/** How far one of the person's own messages got. */
export type ChatTick =
  | 'waiting'
  | 'refused'
  /** The server has the message, and what it carries is still on its way from here. */
  | 'uploading'
  /** The server has the message, and something it carries will never reach it. */
  | 'lost'
  | 'sent'
  | 'read';

export interface ChatLine {
  readonly id: string;
  readonly conversationId: string;
  /** Its place once the server has it; null while it waits. */
  readonly seq: number | null;
  readonly authorId: string;
  readonly mine: boolean;
  readonly body: string;
  /** The photos sent with it, in order; none once deleted. */
  readonly media: readonly ChatPhoto[];
  /** Set when the message is a voice note; null once deleted. */
  readonly voice: ChatVoice | null;
  /** The video sent with it; null when none, and once deleted. */
  readonly video: ChatVideo | null;
  /** The document sent with it; null when none, and once deleted. */
  readonly file: ChatDocument | null;
  /**
   * The record sent as a card; null when none, and once deleted. Its title is empty while the
   * message waits to be sent: the server writes it.
   */
  readonly card: ChatCard | null;
  /** Where its writer was as they sent it; null when it says no place, and once deleted. */
  readonly location: ChatLocation | null;
  /** Set for a line the app wrote itself ("Budi menambahkan Ani"). */
  readonly event: ChatEvent | null;
  /** The message this one answers, as it is held here, else as the server told of it; null for none. */
  readonly quote: ChatQuote | null;
  readonly sentAt: number;
  /** When the server took it in, which orders the lines; until then, when it was written. */
  readonly arrivedAt: number;
  /** The files it carries that are not on the server yet. */
  readonly arriving: readonly string[];
  /** Those of `arriving` that never will be: the device that sent them stopped trying. */
  readonly lost: readonly string[];
  readonly edited: boolean;
  readonly deleted: boolean;
  /** It was sent on from another conversation. */
  readonly forwarded: boolean;
  /** It is kept at the top of its conversation. */
  readonly pinned: boolean;
  /** The person starred it, their own waiting star included. */
  readonly starred: boolean;
  /** Several people read its conversation: a store's or a group's. */
  readonly shared: boolean;
  /** Who reacted with what, the person's own waiting reaction included; none once deleted. */
  readonly reactions: readonly ChatReaction[];
  /** The people its words name; none once deleted. */
  readonly mentions: readonly string[];
  /** The task the message was made into, with the person's own waiting steps; null for none. */
  readonly task: ChatTask | null;
  /** An announcement, which its readers confirm with "Sudah dibaca". */
  readonly announcement: boolean;
  /** Who confirmed it, the person's own waiting confirmation included; none once deleted. */
  readonly acks: readonly string[];
  /** Only on the person's own messages. */
  readonly tick: ChatTick | null;
  /** The waiting or refused change behind this line, to retry or drop it. */
  readonly changeId: string | null;
  readonly refused: ChatRefusal | null;
}

export interface ChatInboxRow {
  readonly conversation: ChatConversation;
  /** Its newest line, or null for a conversation nobody wrote in yet. */
  readonly last: ChatLine | null;
  readonly unread: number;
  /** Unseen messages here that name the person. */
  readonly mentioned: number;
  /** The person marked it unread, or was just added to it, and has not opened it since. */
  readonly marked: boolean;
  /** When its newest line came in, else when it was made. */
  readonly at: number;
}

/** The conversations the person sees: the server's, and the ones they just started here. */
export function conversationsOf(state: ChatState): ReadonlyMap<string, ChatConversation> {
  const all = new Map(state.conversations);
  for (const { change, refused } of state.outbox) {
    if (refused !== null) continue;
    if (change.type === 'direct.open') {
      const id = directConversationId(state.userId, change.peerId);
      if (all.has(id)) continue;
      all.set(id, {
        id,
        kind: 'direct',
        storeId: null,
        title: null,
        createdAt: 0,
        members: [state.userId, change.peerId].map((userId) => ({
          userId,
          admin: false,
          readSeq: 0,
          startSeq: 0,
          active: true,
        })),
        lastSeq: 0,
        unread: 0,
        muted: false,
        mentioned: 0,
        marked: false,
        pins: [],
      });
    } else if (change.type === 'group.create' && !all.has(change.conversationId)) {
      all.set(change.conversationId, {
        id: change.conversationId,
        kind: 'group',
        storeId: null,
        title: change.title,
        createdAt: 0,
        members: [state.userId, ...change.memberIds.filter((id) => id !== state.userId)].map(
          (userId) => ({
            userId,
            admin: userId === state.userId,
            readSeq: 0,
            startSeq: 0,
            active: true,
          }),
        ),
        lastSeq: 0,
        unread: 0,
        muted: false,
        mentioned: 0,
        marked: false,
        pins: [],
      });
    }
  }
  // What the person just chose here stands until the server answers.
  for (const { change, refused } of state.outbox) {
    if (refused !== null) continue;
    if (change.type === 'message.pin' || change.type === 'message.delete') {
      const message = heldMessage(state, change.messageId);
      const at = message === null ? undefined : all.get(message.conversationId);
      if (message === null || at === undefined) continue;
      const others = at.pins.filter((pin) => pin.message.id !== message.id);
      if (change.type === 'message.pin' && change.pinned) {
        // Put back while it still stands at the server, it never left its place.
        if (change.undo === true && others.length < at.pins.length) continue;
        const pin = { seq: message.seq, message: quoteOfMessage(message) };
        const older =
          change.undo === true
            ? others.findIndex(
                (one) =>
                  pinnedAt(state, at.id, one.message.id) < pinnedAt(state, at.id, pin.message.id),
              )
            : 0;
        others.splice(older < 0 ? others.length : older, 0, pin);
      }
      all.set(at.id, { ...at, pins: others.slice(0, CHAT_PINS_MAX) });
      continue;
    }
    if (change.type === 'members.admin') {
      const group = all.get(change.conversationId);
      if (group === undefined) continue;
      all.set(group.id, {
        ...group,
        members: group.members.map((member) =>
          member.userId === change.userId ? { ...member, admin: change.admin } : member,
        ),
      });
      continue;
    }
    // Opening the conversation, or writing in it, takes its unread mark away.
    const chosen =
      change.type === 'mute'
        ? { muted: change.muted }
        : change.type === 'top'
          ? { top: change.top }
          : change.type === 'unread'
            ? { marked: change.marked }
            : change.type === 'read' || change.type === 'message.send'
              ? { marked: false }
              : null;
    if (chosen === null || !('conversationId' in change)) continue;
    const conversation = all.get(change.conversationId);
    if (conversation !== undefined) all.set(conversation.id, { ...conversation, ...chosen });
  }
  return all;
}

/**
 * What opens the one-to-one chats among these that do not exist yet: a message sent to a colleague
 * never chatted with goes out right after it.
 */
export function opensOf(
  state: ChatState,
  conversationIds: readonly string[],
  newId: () => string,
): readonly Extract<ChatChange, { type: 'direct.open' }>[] {
  const known = conversationsOf(state);
  const fresh = new Set(conversationIds.filter((id) => !known.has(id)));
  if (fresh.size === 0) return [];
  return [...state.people.keys()]
    .filter((peerId) => fresh.has(directConversationId(state.userId, peerId)))
    .map((peerId) => ({ changeId: newId(), type: 'direct.open', peerId }));
}

/** When a message was last pinned: the place of the line that says so, or -1 where it is not held. */
function pinnedAt(state: ChatState, conversationId: string, messageId: string): number {
  return (state.messages.get(conversationId) ?? []).reduce(
    (at, { event, seq }) =>
      event?.event === 'pinned' && event.messageId === messageId ? Math.max(at, seq) : at,
    -1,
  );
}

/** A message the device holds, or null. */
export function heldMessage(state: ChatState, messageId: string): ChatMessage | null {
  for (const held of state.messages.values()) {
    const message = held.find(({ id }) => id === messageId);
    if (message !== undefined) return message;
  }
  return null;
}

/** A held message in short, as an answer to it or its pin shows it. */
function quoteOfMessage(message: ChatMessage): ChatQuote {
  const deleted = message.deletedAt !== null;
  return {
    id: message.id,
    authorId: message.authorId,
    body: message.body,
    photos: photosOf(message.media).length,
    voice: voiceOf(message.media) !== null,
    video: videoOf(message.media) !== null,
    file: fileOf(message.media)?.name ?? null,
    card: message.card,
    location: message.location !== null,
    deleted,
  };
}

function tickOf(
  conversation: ChatConversation | undefined,
  me: string,
  message: ChatMessage,
): ChatTick {
  if (message.lost.length > 0) return 'lost';
  if (message.arriving.length > 0) return 'uploading';
  const others = conversation?.members.filter((member) => member.userId !== me) ?? [];
  return others.length > 0 && others.every((member) => member.readSeq >= message.seq)
    ? 'read'
    : 'sent';
}

const photosOf = (media: readonly ChatAttachment[]): readonly ChatPhoto[] =>
  media.filter((item) => item.kind === 'image');
const voiceOf = (media: readonly ChatAttachment[]): ChatVoice | null =>
  media.find((item) => item.kind === 'audio') ?? null;
const videoOf = (media: readonly ChatAttachment[]): ChatVideo | null =>
  media.find((item) => item.kind === 'video') ?? null;
const fileOf = (media: readonly ChatAttachment[]): ChatDocument | null =>
  media.find((item) => item.kind === 'file') ?? null;

function quoteOfLine(line: ChatLine): ChatQuote {
  return {
    id: line.id,
    authorId: line.authorId,
    body: line.body,
    photos: line.media.length,
    voice: line.voice !== null,
    video: line.video !== null,
    file: line.file?.name ?? null,
    card: line.card,
    location: line.location !== null,
    deleted: line.deleted,
  };
}

/**
 * The messages kept at the top of a conversation, the last pinned first, each as its line reads now
 * where the device holds it (`lines`), else as the server told of it.
 */
export function pinsOf(
  state: ChatState,
  conversationId: string,
  lines: readonly ChatLine[] = timelineOf(state, conversationId),
): readonly ChatPin[] {
  return (conversationsOf(state).get(conversationId)?.pins ?? []).flatMap((pin) => {
    const line = lines.find(({ id }) => id === pin.message.id);
    if (line === undefined) return pin;
    return line.deleted ? [] : { seq: pin.seq, message: quoteOfLine(line) };
  });
}

/**
 * The place the person had read a conversation up to, asked as it opens: its "Pesan baru" line
 * goes after it. Null when nothing there is unread; undefined while the device does not hold the
 * conversation yet.
 */
export function readUpTo(state: ChatState, conversationId: string): number | null | undefined {
  const conversation = state.conversations.get(conversationId);
  if (conversation === undefined || !state.loaded.has(conversationId)) return undefined;
  const mine = conversation.members.find((member) => member.userId === state.userId)?.readSeq ?? 0;
  const through = state.outbox.reduce(
    (most, { change, refused }) =>
      refused === null && change.type === 'read' && change.conversationId === conversationId
        ? Math.max(most, change.throughSeq)
        : most,
    mine,
  );
  return conversation.unread === 0 || through >= conversation.lastSeq ? null : through;
}

/**
 * The first message after `readUpTo` that someone else wrote, over which "Pesan baru" stands.
 * `older` is true while earlier unread messages may still be on the server alone: an older page is
 * then due before the place is certain.
 */
export function firstUnread(
  state: ChatState,
  conversationId: string,
  after: number | null,
  lines: readonly ChatLine[] = timelineOf(state, conversationId),
): { readonly messageId: string | null; readonly older: boolean } {
  if (after === null) return { messageId: null, older: false };
  const first = lines.find(
    (line) =>
      line.seq !== null && line.seq > after && !line.mine && line.event === null && !line.deleted,
  );
  const held = state.loaded.get(conversationId);
  return {
    messageId: first?.id ?? null,
    older: held !== undefined && held.hasOlder && held.from > after,
  };
}

/**
 * Whether the newest line is the person's own: whoever wrote last has been at the end, so the
 * conversation opens there and not at an older unread message.
 */
export function endsWithOwn(state: ChatState, conversationId: string): boolean {
  const last = timelineOf(state, conversationId).at(-1);
  return last !== undefined && last.mine && last.event === null && last.refused === null;
}

/** One conversation's lines, oldest first, as the person sees them now. */
export function timelineOf(state: ChatState, conversationId: string): readonly ChatLine[] {
  const conversation = conversationsOf(state).get(conversationId);
  const held = state.messages.get(conversationId) ?? [];
  const edits = new Map<string, string>();
  const deletes = new Set<string>();
  const reacts = new Map<string, ChatReactionEmoji | null>();
  const acked = new Set<string>();
  for (const { change, refused } of state.outbox) {
    if (refused !== null) continue;
    if (change.type === 'message.edit') edits.set(change.messageId, change.body);
    if (change.type === 'message.delete') deletes.add(change.messageId);
    if (change.type === 'message.react') reacts.set(change.messageId, change.emoji);
    if (change.type === 'message.ack') acked.add(change.messageId);
  }
  const reactionsOf = (message: ChatMessage): readonly ChatReaction[] => {
    const mine = reacts.get(message.id);
    if (mine === undefined) return message.reactions;
    const others = message.reactions.filter((reaction) => reaction.userId !== state.userId);
    return mine === null ? others : [...others, { userId: state.userId, emoji: mine }];
  };
  const quoteOf = (id: string | null, lines: ReadonlyMap<string, ChatLine>): ChatQuote | null => {
    const original = id === null ? undefined : lines.get(id);
    return original === undefined ? null : quoteOfLine(original);
  };
  const stars = waitingStars(state);
  const pinned = new Set((conversation?.pins ?? []).map((pin) => pin.message.id));
  const shared = conversation !== undefined && conversation.kind !== 'direct';

  const lines = new Map<string, ChatLine>();
  const push = (message: ChatMessage): void => {
    const mine = message.authorId === state.userId;
    const deleted = message.deletedAt !== null || deletes.has(message.id);
    const edit = edits.get(message.id);
    lines.set(message.id, {
      id: message.id,
      conversationId,
      seq: message.seq,
      authorId: message.authorId,
      mine,
      body: deleted ? '' : (edit ?? message.body),
      media: deleted ? [] : photosOf(message.media),
      voice: deleted ? null : voiceOf(message.media),
      video: deleted ? null : videoOf(message.media),
      file: deleted ? null : fileOf(message.media),
      card: deleted ? null : message.card,
      location: deleted ? null : message.location,
      event: message.event,
      quote: quoteOf(message.replyTo, lines) ?? message.quote,
      sentAt: message.sentAt,
      arrivedAt: message.receivedAt ?? message.sentAt,
      arriving: message.arriving,
      lost: deleted ? [] : message.lost,
      // The rewrite of a message the server took with those very words changes nothing.
      edited:
        !deleted && (message.editedAt !== null || (edit !== undefined && edit !== message.body)),
      deleted,
      forwarded: !deleted && message.forwarded,
      pinned: !deleted && pinned.has(message.id),
      starred: !deleted && (stars.get(message.id) ?? message.starred === true),
      shared,
      reactions: deleted ? [] : reactionsOf(message),
      mentions: deleted ? [] : message.mentions,
      task: deleted ? null : taskWithWaiting(state, message.id, message.task, message.sentAt),
      announcement: message.announcement,
      acks: deleted
        ? []
        : acked.has(message.id) && !message.acks.includes(state.userId)
          ? [...message.acks, state.userId]
          : message.acks,
      tick:
        mine && message.event === null && !deleted
          ? tickOf(conversation, state.userId, message)
          : null,
      changeId: null,
      refused: null,
    });
  };
  for (const message of held) push(message);
  for (const { change, refused } of state.outbox) {
    if (change.type !== 'message.send' || change.conversationId !== conversationId) continue;
    // Already answered and held: the server's line stands.
    if (lines.has(change.messageId)) continue;
    lines.set(change.messageId, {
      id: change.messageId,
      conversationId,
      seq: null,
      authorId: state.userId,
      mine: true,
      body: change.body,
      media: photosOf(change.media),
      voice: voiceOf(change.media),
      video: videoOf(change.media),
      file: fileOf(change.media),
      card: change.card === null ? null : { ...change.card, storeId: null },
      location: change.location,
      event: null,
      quote: quoteOf(change.replyTo, lines),
      sentAt: change.sentAt,
      arrivedAt: change.sentAt,
      arriving: [],
      lost: [],
      edited: false,
      deleted: false,
      forwarded: change.forwardOf !== null,
      pinned: false,
      starred: false,
      shared,
      reactions: [],
      mentions: change.mentions,
      task: refused === null ? taskWithWaiting(state, change.messageId, null) : null,
      announcement: change.announcement,
      acks: [],
      tick: refused === null ? 'waiting' : 'refused',
      changeId: change.changeId,
      refused,
    });
  }
  return [...lines.values()];
}

/**
 * The list of conversations: the ones the person keeps at the top, then the rest, and among each
 * the one written in last first. One with a message of the person's own that is not sent goes
 * before the server's order, which a phone's clock has no part in.
 */
export function inboxOf(state: ChatState): readonly ChatInboxRow[] {
  const read = new Map<string, number>();
  for (const { change, refused } of state.outbox) {
    if (refused === null && change.type === 'read') {
      read.set(
        change.conversationId,
        Math.max(read.get(change.conversationId) ?? 0, change.throughSeq),
      );
    }
  }
  const rows: ChatInboxRow[] = [];
  for (const conversation of conversationsOf(state).values()) {
    const lines = timelineOf(state, conversation.id);
    const last = lines[lines.length - 1] ?? null;
    const seen = (read.get(conversation.id) ?? 0) >= conversation.lastSeq;
    rows.push({
      conversation,
      last,
      unread: seen ? 0 : conversation.unread,
      mentioned: seen ? 0 : conversation.mentioned,
      marked: conversation.marked,
      at: last?.arrivedAt ?? conversation.createdAt,
    });
  }
  const unsent = (row: ChatInboxRow): number =>
    row.last !== null && row.last.seq === null ? row.last.sentAt : 0;
  return rows.sort(
    (a, b) =>
      Number(b.conversation.top === true) - Number(a.conversation.top === true) ||
      unsent(b) - unsent(a) ||
      b.conversation.lastSeq - a.conversation.lastSeq ||
      b.conversation.createdAt - a.conversation.createdAt ||
      a.conversation.id.localeCompare(b.conversation.id),
  );
}

/**
 * Every unread message across the conversations the person has not muted, for the badge on the
 * chat place. A muted conversation still shows its own count in the list, and counts here only
 * for the messages that name the person. One marked unread with nothing new in it counts once.
 */
export function unreadTotal(state: ChatState): number {
  return inboxOf(state).reduce(
    (sum, row) =>
      sum + (row.conversation.muted ? row.mentioned : row.unread || (row.marked ? 1 : 0)),
    0,
  );
}

/** Of `unreadTotal`, only what others wrote: a mark the person set themselves is no news to them. */
export function unreadMessages(state: ChatState): number {
  return inboxOf(state).reduce(
    (sum, row) => sum + (row.conversation.muted ? row.mentioned : row.unread),
    0,
  );
}

/**
 * The groups the person was just added to and has not opened, the newest first: marked unread, and
 * nothing in them read since they came.
 */
export function newGroups(state: ChatState): readonly string[] {
  return inboxOf(state).flatMap(({ conversation, marked }) => {
    const mine = conversation.members.find((member) => member.userId === state.userId);
    return conversation.kind === 'group' &&
      marked &&
      mine !== undefined &&
      mine.readSeq <= mine.startSeq
      ? conversation.id
      : [];
  });
}
