// What a person may do with a message or a group on the chat screens, and who they can pick to
// write to (product-scope.md, "Internal chat"). The server decides for real (chat/service.ts);
// these keep the phone and the PC from offering what it would refuse.
import { t, translateRoleKey } from '@bolusi/i18n';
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

/** A message sent on that the server did not take because its original is no longer there. */
export function forwardGone(line: ChatLine): boolean {
  return line.forwarded && (line.refused === 'notFound' || line.refused === 'deleted');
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
    pinned: line.pinned,
    starred: line.starred,
    shared: line.shared,
    forwarded: line.forwarded,
  }).filter(
    (step): step is ChatLineAction =>
      step !== 'react' &&
      step !== 'ack' &&
      !(closed && (step === 'reply' || step === 'edit')) &&
      // What was to be sent on is gone: sending it again brings the same answer.
      !(step === 'retry' && forwardGone(line)),
  );
  // Photos sent with no text leave nothing to copy.
  return line.body.trim() === '' ? steps.filter((step) => step !== 'copy') : steps;
}

const RARE: readonly ChatLineAction[] = ['select', 'pin', 'unpin', 'info', 'history'];
const LAST: readonly ChatLineAction[] = ['delete', 'discard'];

/**
 * How a message's menu is laid out, so its end is never past the bottom of a small screen: what is
 * done often, the rest behind "Lainnya", and deleting at the very end.
 */
export function lineMenu(actions: readonly ChatLineAction[]): {
  readonly usual: readonly ChatLineAction[];
  readonly rare: readonly ChatLineAction[];
  readonly last: readonly ChatLineAction[];
} {
  const rare = actions.filter((action) => RARE.includes(action));
  // One alone is no shorter behind "Lainnya".
  const folded = rare.length > 1 ? rare : [];
  return {
    usual: actions.filter((action) => !folded.includes(action) && !LAST.includes(action)),
    rare: folded,
    last: actions.filter((action) => LAST.includes(action)),
  };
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

/**
 * Who has read one of the person's own messages and who has not yet ("Info pesan"), by id. Someone
 * who came to the conversation after it was written is in neither.
 */
export function messageReaders(
  state: ChatState,
  line: ChatLine,
): { readonly read: readonly string[]; readonly waiting: readonly string[] } {
  const { seq } = line;
  const members = state.conversations.get(line.conversationId)?.members ?? [];
  const there = members.filter(
    (member) => member.userId !== line.authorId && (seq === null || member.startSeq < seq),
  );
  const has = (member: (typeof there)[number]): boolean => seq !== null && member.readSeq >= seq;
  return {
    read: there.filter(has).map((member) => member.userId),
    waiting: there.filter((member) => !has(member)).map((member) => member.userId),
  };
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

/** What an admin can do about someone in the group, themselves too, in menu order. */
export type ChatMemberStep = 'makeAdmin' | 'takeAdmin' | 'remove';

export function memberSteps(
  conversation: ChatConversation,
  me: string,
  userId: string,
): readonly ChatMemberStep[] {
  if (!groupAllows(conversation, me, 'admin')) return [];
  const member = conversation.members.find((one) => one.userId === userId);
  if (member === undefined) return [];
  const steps: ChatMemberStep[] = [];
  if (!member.admin) steps.push('makeAdmin');
  // The last admin who still works here stays one, as on the server; leaving passes the group on.
  else if (conversation.members.some((one) => one.admin && one.active && one.userId !== userId)) {
    steps.push('takeAdmin');
  }
  if (userId !== me) steps.push('remove');
  return steps;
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
  /** What tells them apart from someone else of the same name: what they do, and where; else null. */
  readonly about: string | null;
}

/** The names more than one person here goes by who can be written to. */
function sharedNames(state: ChatState): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name, active } of state.people.values()) {
    if (!active) continue;
    const said = plain(name);
    (seen.has(said) ? shared : seen).add(said);
  }
  return shared;
}

function pickOf(state: ChatState, person: ChatPerson, shared: ReadonlySet<string>): ChatPick {
  const stores = storesOf(state, person);
  const about = [person.roles.map((role) => translateRoleKey(role)).join(', '), stores]
    .filter((part) => part !== '')
    .join(' ·\u00a0');
  return {
    userId: person.userId,
    name: person.name,
    initials: initialsOf(person.name),
    stores,
    about: about !== '' && shared.has(plain(person.name)) ? about : null,
  };
}

/** What tells the other person of a one-to-one chat apart where someone else has their name. */
export function peerAbout(state: ChatState): (conversation: ChatConversation) => string | null {
  const shared = sharedNames(state);
  return (conversation) => {
    if (conversation.kind !== 'direct') return null;
    const peer = conversation.members.find((member) => member.userId !== state.userId);
    const person = peer === undefined ? undefined : state.people.get(peer.userId);
    return person === undefined ? null : pickOf(state, person, shared).about;
  };
}

/** Who wrote a message, as it stands over it: with what they do where someone else has their name. */
export function writerName(state: ChatState): (userId: string) => string {
  const shared = sharedNames(state);
  return (userId) => {
    const person = state.people.get(userId);
    if (person === undefined) return '…';
    const { name, about } = pickOf(state, person, shared);
    return about === null ? name : `${name} · ${about}`;
  };
}

/** The other person of a one-to-one chat, for its info: what they do and where; null in others. */
export function peerOf(
  state: ChatState,
  conversation: ChatConversation,
): (ChatPick & { readonly roles: string }) | null {
  if (conversation.kind !== 'direct') return null;
  const peer = conversation.members.find((member) => member.userId !== state.userId);
  const person = peer === undefined ? undefined : state.people.get(peer.userId);
  if (person === undefined) return null;
  return {
    ...pickOf(state, person, new Set()),
    roles: person.roles.map((role) => translateRoleKey(role)).join(', '),
  };
}

function storesOf(state: ChatState, person: ChatPerson): string {
  // Someone at every store (an owner) reads as that, not as a list of them all.
  return state.stores.size > 1 && person.storeIds.length >= state.stores.size
    ? t('auth.chat.allStores')
    : person.storeIds
        .map((id) => state.stores.get(id))
        .filter((name): name is string => name !== undefined)
        .join(', ');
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
  const shared = sharedNames(state);
  for (const person of state.people.values()) {
    if (!person.active || person.userId === state.userId || without.has(person.userId)) continue;
    const pick = pickOf(state, person, shared);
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
  const shared = sharedNames(state);
  return conversation.members
    .map((member) => {
      const person = state.people.get(member.userId);
      const pick =
        person === undefined
          ? { userId: member.userId, name: '…', initials: '', stores: '', about: null }
          : pickOf(state, person, shared);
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
