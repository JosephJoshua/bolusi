// What a person may do with a message or a group on the chat screens, and who they can pick to
// write to (product-scope.md, "Internal chat"). The server decides for real (chat/service.ts);
// these keep the phone and the PC from offering what it would refuse.
import { t } from '@bolusi/i18n';
import {
  chatGroupStep,
  chatMemberStage,
  chatMessageStage,
  chatMessageStep,
  chatMessageSteps,
  type ChatGroupStep,
  type ChatConversation,
  type ChatMessageStage,
  type ChatMessageStep,
  type ChatPerson,
  type ChatReactionEmoji,
} from '@bolusi/schemas';

import { initialsOf } from '../switcher/model.js';

import type { ChatState } from './state.js';
import type { ChatLine } from './view.js';

/**
 * What a held message offers, in the order the menu shows it. A reaction is not in the menu: it
 * is offered above it, one press each (`lineReacts`). "Sudah dibaca" is not either: it stands
 * under the announcement itself (`lineAcks`).
 */
export type ChatLineAction = Exclude<ChatMessageStep, 'react' | 'ack'>;

/** The stage of a line the device holds (schemas chat-machine.ts). */
export function lineStage(line: ChatLine): ChatMessageStage {
  return chatMessageStage({
    note: line.event !== null,
    deleted: line.deleted,
    taken: line.seq !== null,
    refused: line.refused !== null,
  });
}

/** `closed`: nothing more is written in the conversation (`peerGone`). */
export function lineActions(
  line: ChatLine,
  now: number,
  closed = false,
): readonly ChatLineAction[] {
  const steps = chatMessageSteps(lineStage(line), {
    mine: line.mine,
    edited: line.edited,
    age: now - line.sentAt,
    voice: line.voice !== null,
  }).filter(
    (step): step is ChatLineAction =>
      step !== 'react' && step !== 'ack' && !(closed && (step === 'reply' || step === 'edit')),
  );
  // Photos sent with no text leave nothing to copy.
  return line.body.trim() === '' ? steps.filter((step) => step !== 'copy') : steps;
}

/** Whether the person can react to this line now: any message the server has, not deleted. */
export function lineReacts(line: ChatLine): boolean {
  return (
    chatMessageStep(lineStage(line), 'react', {
      mine: line.mine,
      edited: line.edited,
      age: 0,
      voice: line.voice !== null,
    }) === null
  );
}

/** Whether the person can still confirm this announcement: a reader who has not yet. */
export function lineAcks(line: ChatLine, me: string): boolean {
  return (
    !line.acks.includes(me) &&
    chatMessageStep(lineStage(line), 'ack', {
      mine: line.mine,
      edited: line.edited,
      age: 0,
      voice: line.voice !== null,
      announcement: line.announcement,
    }) === null
  );
}

/** One reaction under a message: how many gave it, and whether the person is among them. */
export interface ChatReactionCount {
  readonly emoji: ChatReactionEmoji;
  readonly count: number;
  readonly mine: boolean;
}

/** A line's reactions counted, in the order each was first given. */
export function reactionCounts(line: ChatLine, me: string): readonly ChatReactionCount[] {
  const counts = new Map<ChatReactionEmoji, { count: number; mine: boolean }>();
  for (const reaction of line.reactions) {
    const was = counts.get(reaction.emoji) ?? { count: 0, mine: false };
    counts.set(reaction.emoji, {
      count: was.count + 1,
      mine: was.mine || reaction.userId === me,
    });
  }
  return [...counts].map(([emoji, value]) => ({ emoji, ...value }));
}

/** Whether the person may change the conversation this way (schemas chat-machine.ts). */
export function groupAllows(
  conversation: ChatConversation,
  me: string,
  step: ChatGroupStep,
): boolean {
  const stage = chatMemberStage(
    conversation.members.find((member) => member.userId === me) ?? null,
  );
  return chatGroupStep(conversation.kind, stage, step) === null;
}

/**
 * Whether a one-to-one chat is with someone whose account is closed: it can still be read, and
 * nothing more is written in it. The server decides again.
 */
export function peerGone(state: ChatState, conversation: ChatConversation): boolean {
  if (conversation.kind !== 'direct') return false;
  const peer = conversation.members.find((member) => member.userId !== state.userId);
  if (peer === undefined) return false;
  // The server says it with the conversation, and the list of people may be older. Only for a chat
  // started here that the server has not taken is that list all there is.
  return state.conversations.has(conversation.id)
    ? !peer.active
    : state.people.get(peer.userId)?.active === false;
}

/** Whether the person runs this group: they rename it and take people out. */
export function runsGroup(conversation: ChatConversation, me: string): boolean {
  return groupAllows(conversation, me, 'rename');
}

/** Lower case with accents and punctuation dropped, so "Sorong" finds "SORONG" and "So-rong". */
function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Someone the person can write to, as a picker row. */
export interface ChatPick {
  readonly userId: string;
  readonly name: string;
  readonly initials: string;
  /** The stores they work at, by name: tells two people of one name apart. */
  readonly stores: string;
}

function pickOf(state: ChatState, person: ChatPerson): ChatPick {
  return {
    userId: person.userId,
    name: person.name,
    initials: initialsOf(person.name),
    // Someone at every store (an owner) reads as that, not as a list of them all.
    stores:
      state.stores.size > 1 && person.storeIds.length >= state.stores.size
        ? t('auth.chat.allStores')
        : person.storeIds
            .map((id) => state.stores.get(id))
            .filter((name): name is string => name !== undefined)
            .join(', '),
  };
}

/**
 * The people a search finds, by name: everyone active but the person themselves and whoever is in
 * `without` (a group's present members). Every word typed must be in the name or a store's name.
 */
export function pickPeople(
  state: ChatState,
  query: string,
  without: ReadonlySet<string> = new Set(),
): readonly ChatPick[] {
  const words = plain(query).split(' ').filter(Boolean);
  const picks: ChatPick[] = [];
  for (const person of state.people.values()) {
    if (!person.active || person.userId === state.userId || without.has(person.userId)) continue;
    const pick = pickOf(state, person);
    const text = plain(`${pick.name} ${pick.stores}`);
    if (words.every((word) => text.includes(word))) picks.push(pick);
  }
  return picks.sort(
    (a, b) => a.name.localeCompare(b.name, 'id') || a.userId.localeCompare(b.userId),
  );
}

/** A group's members as rows: the person first, then admins, then by name. */
export interface ChatMemberRow extends ChatPick {
  readonly me: boolean;
  readonly admin: boolean;
}

export function memberRows(
  state: ChatState,
  conversation: ChatConversation,
): readonly ChatMemberRow[] {
  return conversation.members
    .map((member) => {
      const person = state.people.get(member.userId);
      const pick =
        person === undefined
          ? { userId: member.userId, name: '…', initials: '', stores: '' }
          : pickOf(state, person);
      return { ...pick, me: member.userId === state.userId, admin: member.admin };
    })
    .sort(
      (a, b) =>
        Number(b.me) - Number(a.me) ||
        Number(b.admin) - Number(a.admin) ||
        a.name.localeCompare(b.name, 'id'),
    );
}

/** Whether the list of conversations shows this one for what was typed in its search. */
export function titleMatches(title: string, query: string): boolean {
  const text = plain(title);
  return plain(query)
    .split(' ')
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/** The names `words.ts` reads, from what the server listed. */
export function namesOf(state: ChatState): {
  readonly person: (userId: string) => string | null;
  readonly store: (storeId: string) => string | null;
} {
  return {
    person: (userId) => state.people.get(userId)?.name ?? null,
    store: (storeId) => state.stores.get(storeId) ?? null,
  };
}

/** How a conversation is pictured in a list: a person, a group's letters, or a store. */
export type ChatFace =
  | { readonly kind: 'person'; readonly id: string; readonly initials: string }
  | { readonly kind: 'store' | 'group' };

/** One person's picture, wherever a list offers people. */
export function personFace(userId: string, name: string): ChatFace {
  return { kind: 'person', id: userId, initials: initialsOf(name) };
}

export function faceOf(conversation: ChatConversation, me: string, title: string): ChatFace {
  if (conversation.kind === 'store') return { kind: 'store' };
  if (conversation.kind === 'group') return { kind: 'group' };
  const peer = conversation.members.find((member) => member.userId !== me);
  return { kind: 'person', id: peer?.userId ?? conversation.id, initials: initialsOf(title) };
}
