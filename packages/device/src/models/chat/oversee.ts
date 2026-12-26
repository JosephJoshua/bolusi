// An owner looking over every conversation (product-scope.md, "Internal chat"): the list of them
// and one of them read through, with what was deleted and what a message said before an edit.
// Nothing of it is kept on the device: the screens hold what the server just answered.
import { formatDayTimeInText, t } from '@bolusi/i18n';
import type {
  ChatConversation,
  ChatOverseenConversation,
  ChatOverseenMessage,
} from '@bolusi/schemas';

import { initialsOf } from '../switcher/model.js';
import { titleMatches, type ChatFace } from './rules.js';
import { emptyChatState, type ChatState } from './state.js';
import { drawnText } from './text.js';
import { conversationEntries, listTime, type ChatEntry, type ChatNames } from './words.js';

/**
 * A conversation by what it is: a store's name, a group's, or the people of a one-to-one. One the
 * reader is in is named as Chat names it, by the other person; another's by its two people.
 */
export function overseenTitle(
  conversation: ChatOverseenConversation,
  names: ChatNames,
  me: string,
): string {
  if (conversation.kind === 'group') return conversation.title ?? '';
  if (conversation.kind === 'store') {
    return (conversation.storeId === null ? null : names.store(conversation.storeId)) ?? '…';
  }
  const [first, second] = pairOf(conversation, me).map((userId) => names.person(userId) ?? '…');
  return second === undefined
    ? (first ?? '…')
    : t('auth.chat.all.pair', { first: first ?? '…', second });
}

/** The people a one-to-one is named by: the other one where the reader is in it, else both. */
function pairOf(conversation: ChatOverseenConversation, me: string): readonly string[] {
  const others = conversation.memberIds.filter((userId) => userId !== me);
  return others.length === 0 ? conversation.memberIds : others;
}

/** One conversation in the owner's list. */
export interface OverseenRow {
  readonly id: string;
  readonly title: string;
  readonly face: ChatFace;
  /** Whose face it is: the first of a one-to-one's two people, else the conversation's name. */
  readonly faceName: string;
  /** "3 dihapus"; null with none. */
  readonly deleted: string | null;
  /** How many messages and when the newest was sent: "12 pesan · 14.05". */
  readonly meta: string;
}

/** The owner's list as the server ordered it, kept to what the typed words name. */
export function overseenRows(
  conversations: readonly ChatOverseenConversation[],
  names: ChatNames,
  me: string,
  now: number,
  query = '',
): readonly OverseenRow[] {
  const rows: OverseenRow[] = [];
  for (const conversation of conversations) {
    const title = overseenTitle(conversation, names, me);
    if (!titleMatches(title, query)) continue;
    const first = pairOf(conversation, me)[0];
    const faceName =
      conversation.kind === 'direct' && first !== undefined
        ? (names.person(first) ?? title)
        : title;
    const count = t('auth.chat.all.count', { count: conversation.messages });
    rows.push({
      id: conversation.id,
      title,
      faceName,
      face:
        conversation.kind === 'direct'
          ? {
              kind: 'person',
              id: first ?? conversation.id,
              initials: initialsOf(faceName),
            }
          : { kind: conversation.kind },
      deleted:
        conversation.deleted === 0
          ? null
          : t('auth.chat.all.deletedCount', { count: conversation.deleted }),
      meta:
        conversation.lastAt === null
          ? count
          : t('auth.chat.all.meta', { count, time: listTime(conversation.lastAt, now) }),
    });
  }
  return rows;
}

/** What the owner is told under a message that was changed or deleted. */
export interface OverseenMark {
  /** "Dihapus hari ini 14.05"; null for a message that still stands. */
  readonly deleted: string | null;
  /** What it said before each edit, oldest first, with when it was replaced. */
  readonly earlier: readonly { readonly text: string; readonly when: string }[];
}

/** One line of a conversation as the owner reads it. */
export type OverseenEntry = ChatEntry & { readonly mark?: OverseenMark | undefined };

/**
 * A conversation read through by its owner: the same lines its people see, except that a deleted
 * message reads as it was, marked as deleted. `messages` are oldest first.
 */
export function overseenEntries(
  state: ChatState,
  conversation: ChatOverseenConversation,
  messages: readonly ChatOverseenMessage[],
  names: ChatNames,
  now: number,
): readonly OverseenEntry[] {
  const shown: ChatConversation = {
    id: conversation.id,
    kind: conversation.kind,
    storeId: conversation.storeId,
    title: conversation.title,
    createdAt: 0,
    members: conversation.memberIds.map((userId) => ({
      userId,
      admin: false,
      readSeq: 0,
      startSeq: 0,
      active: true,
    })),
    lastSeq: messages[messages.length - 1]?.seq ?? 0,
    unread: 0,
    muted: false,
    mentioned: 0,
    marked: false,
    pins: [],
  };
  // The lines are drawn from a state of this one conversation alone, as if nothing was deleted;
  // the person's own waiting changes have no part in what an owner reads here.
  const alone: ChatState = {
    ...emptyChatState(state.userId),
    cursor: 1,
    people: state.people,
    stores: state.stores,
    conversations: new Map([[shown.id, shown]]),
    messages: new Map([[shown.id, messages.map((message) => ({ ...message, deletedAt: null }))]]),
    loaded: new Map([[shown.id, { from: messages[0]?.seq ?? 0, hasOlder: false }]]),
  };
  const marks = new Map<string, OverseenMark>();
  for (const message of messages) {
    if (message.deletedAt === null && message.versions.length === 0) continue;
    marks.set(message.id, {
      deleted:
        message.deletedAt === null
          ? null
          : t('auth.chat.all.deletedAt', { when: formatDayTimeInText(message.deletedAt, now) }),
      earlier: message.versions.map((version) => ({
        text: drawnText(version.body),
        when: formatDayTimeInText(version.replacedAt, now),
      })),
    });
  }
  // Every line names its writer where the writer changes, a one-to-one's too: the reader is
  // neither of its two people. Nothing here is the reader's to press.
  let previous: string | null = null;
  return conversationEntries(alone, shown.id, names, now).map((entry): OverseenEntry => {
    if (entry.kind !== 'message') {
      previous = null;
      return entry;
    }
    const { authorId } = entry.line;
    const author =
      entry.line.mine || previous === authorId ? null : (names.person(authorId) ?? '…');
    previous = authorId;
    return {
      ...entry,
      author,
      announcement:
        entry.announcement === null
          ? null
          : { ...entry.announcement, canAck: false, acked: false, readers: null },
      task: entry.task === null ? null : { ...entry.task, finishes: false, steps: [] },
      mark: marks.get(entry.line.id),
    };
  });
}
