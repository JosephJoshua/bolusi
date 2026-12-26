/**
 * Naming a person in a message ("@Ani Wijayanti"). The name is written into the words themselves,
 * so the message reads the same everywhere; who is named is worked out from the words when the
 * message is sent, and marked in them when it is read.
 */
import { CHAT_MENTIONS_MAX } from '@bolusi/schemas';

import type { ChatLink } from './links.js';

export interface ChatMentionPerson {
  readonly userId: string;
  readonly name: string;
  /** What tells them apart from someone else there of the same name ("Kasir ·\u00a0Toko A"). */
  readonly about?: string | null;
}

/** The most people offered at once while a name is being typed. */
export const CHAT_MENTION_CHOICES = 5;
const ASK_MAX = 30;

const fold = (text: string): string => text.trim().toLocaleLowerCase('id');

/**
 * What the person is typing after an "@" at the end of the field, or null when they are not naming
 * anyone: the "@" starts the text or follows a space, and the name so far holds no line break.
 */
export function mentionAsk(text: string): string | null {
  const at = text.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(text.charAt(at - 1))) return null;
  const asked = text.slice(at + 1);
  if (asked.length > ASK_MAX || asked.includes('\n') || asked.includes('@')) return null;
  return asked;
}

/** The people a typed start of a name could mean: names that begin with it first, then the rest. */
export function mentionChoices(
  ask: string | null,
  people: readonly ChatMentionPerson[],
): readonly ChatMentionPerson[] {
  if (ask === null) return [];
  const asked = fold(ask);
  // A whole name already written (by a pick, or by hand) is no longer a question, but for one that
  // several people have: a pick, which ends in a space, then says whose it is.
  const whole = people.filter((person) => asked !== '' && fold(person.name) === asked);
  if (whole.length > 0) return whole.length > 1 && !/\s$/.test(ask) ? whole : [];
  const starts: ChatMentionPerson[] = [];
  const holds: ChatMentionPerson[] = [];
  for (const person of people) {
    const name = fold(person.name);
    if (name === '') continue;
    if (name.startsWith(asked)) starts.push(person);
    else if (name.split(/\s+/).some((word) => word.startsWith(asked))) holds.push(person);
  }
  return [...starts, ...holds].slice(0, CHAT_MENTION_CHOICES);
}

/** The text with the name being typed finished as the chosen person's, ready for more words. */
export function withMention(text: string, name: string): string {
  const at = text.lastIndexOf('@');
  return `${at < 0 ? text : text.slice(0, at)}@${name} `;
}

/** Where each "@Name" of these names stands in the text, longest name first where two overlap. */
function spans(text: string, names: readonly string[]): { from: number; to: number; at: number }[] {
  const lower = text.toLocaleLowerCase('id');
  const ordered = names
    .map((name, at) => ({ at, tag: `@${name.trim()}`.toLocaleLowerCase('id') }))
    .filter(({ tag }) => tag.length > 1)
    .sort((a, b) => b.tag.length - a.tag.length);
  const found: { from: number; to: number; at: number }[] = [];
  for (const { at, tag } of ordered) {
    let from = lower.indexOf(tag);
    while (from >= 0) {
      const to = from + tag.length;
      const before = from === 0 ? ' ' : lower.charAt(from - 1);
      const after = to >= lower.length ? ' ' : lower.charAt(to);
      const whole = /\s/.test(before) && !/[\p{L}\p{N}]/u.test(after);
      if (whole && !found.some((span) => from < span.to && to > span.from)) {
        found.push({ from, to, at });
      }
      from = lower.indexOf(tag, to);
    }
  }
  return found.sort((a, b) => a.from - b.from);
}

/**
 * The people the words name, each once, in the order they are first named. Of several people with
 * one name, the ones `picked` for it (oldest first); a name written by hand means them all.
 */
export function mentionsIn(
  text: string,
  people: readonly ChatMentionPerson[],
  picked: readonly ChatMentionPerson[] = [],
): string[] {
  const written = new Map<string, number>();
  for (const { at } of spans(
    text,
    people.map((person) => person.name),
  )) {
    const name = fold(people[at]?.name ?? '');
    written.set(name, (written.get(name) ?? 0) + 1);
  }
  const named = [...written].flatMap(([name, times]) => {
    const sharing = people.filter((person) => fold(person.name) === name);
    if (sharing.length < 2) return sharing;
    // A name picked and taken out again leaves its pick behind: the latest ones count.
    const picks = picked.filter((one) => sharing.some(({ userId }) => userId === one.userId));
    return picks.length < times ? sharing : picks.slice(-times);
  });
  return [...new Set(named.map((person) => person.userId))].slice(0, CHAT_MENTIONS_MAX);
}

export interface ChatBodyPart {
  readonly text: string;
  /** This part is a named person ("@Ani Wijayanti"). */
  readonly mention: boolean;
  /** The named person is the reader. */
  readonly me?: boolean;
  /** This part is a web address or a phone number: what a press on it opens. */
  readonly link?: ChatLink;
}

/** A message's words cut where they name one of `names`, so the screen can mark the names. */
export function mentionParts(text: string, names: readonly string[]): readonly ChatBodyPart[] {
  const parts: ChatBodyPart[] = [];
  let done = 0;
  for (const span of spans(text, names)) {
    if (span.from > done) parts.push({ text: text.slice(done, span.from), mention: false });
    parts.push({ text: text.slice(span.from, span.to), mention: true });
    done = span.to;
  }
  if (done < text.length || parts.length === 0) {
    parts.push({ text: text.slice(done), mention: false });
  }
  return parts;
}

/** What a screen's writing field asks while a person is named: built once per open conversation. */
export interface ChatNaming {
  /** The people the name being typed at the end of `text` could mean; none when no name is. */
  choices(text: string): readonly ChatMentionPerson[];
  /** `text` with the name being typed finished as this person's. */
  finish(text: string, person: ChatMentionPerson): string;
  /** The people `text` names; `picked` are those chosen for it, oldest first. */
  named(text: string, picked?: readonly ChatMentionPerson[]): string[];
}

export function chatNaming(people: readonly ChatMentionPerson[]): ChatNaming {
  return {
    choices: (text) => mentionChoices(mentionAsk(text), people),
    finish: (text, person) => withMention(text, person.name),
    named: (text, picked) => mentionsIn(text, people, picked),
  };
}
