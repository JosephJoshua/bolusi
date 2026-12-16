// What a person may do with a message or a group on the chat screens, and who they can pick to
// write to (product-scope.md, "Internal chat"). The server decides for real (chat/service.ts);
// these keep the phone and the PC from offering what it would refuse.
import { t } from '@bolusi/i18n';
import { CHAT_EDIT_WINDOW_MS, type ChatConversation, type ChatPerson } from '@bolusi/schemas';

import { initialsOf } from '../switcher/model.js';

import type { ChatState } from './state.js';
import type { ChatLine } from './view.js';

/** What a held message offers, in the order the menu shows it. */
export type ChatLineAction = 'reply' | 'copy' | 'edit' | 'history' | 'delete' | 'retry' | 'discard';

export function lineActions(line: ChatLine, now: number): readonly ChatLineAction[] {
  if (line.event !== null || line.deleted) return [];
  // Not with the server yet: it can be sent again once refused, or dropped.
  if (line.seq === null) {
    return [...(line.refused === null ? [] : (['retry'] as const)), 'copy', 'discard'];
  }
  return [
    'reply',
    'copy',
    ...(line.mine && now - line.sentAt < CHAT_EDIT_WINDOW_MS ? (['edit'] as const) : []),
    ...(line.edited ? (['history'] as const) : []),
    ...(line.mine ? (['delete'] as const) : []),
  ];
}

/** Whether the person runs this group: they rename it and take people out. */
export function runsGroup(conversation: ChatConversation, me: string): boolean {
  return (
    conversation.kind === 'group' &&
    conversation.members.some((member) => member.userId === me && member.admin)
  );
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

export function faceOf(conversation: ChatConversation, me: string, title: string): ChatFace {
  if (conversation.kind === 'store') return { kind: 'store' };
  if (conversation.kind === 'group') return { kind: 'group' };
  const peer = conversation.members.find((member) => member.userId !== me);
  return { kind: 'person', id: peer?.userId ?? conversation.id, initials: initialsOf(title) };
}
