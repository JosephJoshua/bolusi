/**
 * Searching the chat. The server searches its whole history, which no device holds; these are
 * the parts the screens share: what a find reads as in the list, and the search of what this
 * device does hold, for when the server cannot be reached.
 */
import { foldWord, normalizeText, wordSimilarity } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import {
  CHAT_LOCATION_WORDS,
  type ChatCardKind,
  type ChatHeldKind,
  type ChatMessage,
  type ChatSearchAsk,
  type ChatSearchKind,
} from '@bolusi/schemas';

import { linkParts } from './links.js';
import { peerAbout, writerName } from './rules.js';
import { waitingStars } from './stars.js';
import type { ChatState } from './state.js';
import { conversationsOf, heldMessage } from './view.js';
import {
  cardKindName,
  conversationTitle,
  drawnText,
  listTime,
  saidOf,
  type ChatNames,
} from './words.js';

/** The kinds a search can ask for, in the order the screens offer them. */
export const CHAT_SEARCH_FILTERS = [
  'image',
  'video',
  'audio',
  'file',
  'card',
] as const satisfies readonly ChatSearchKind[];

/** How alike a typed word and a word of a message must be, on this device. */
const ALIKE = 0.7;

function carries(message: ChatMessage, kind: ChatHeldKind): boolean {
  if (kind === 'link') return linkParts(message.body).some(({ link }) => link?.kind === 'web');
  return kind === 'card' ? message.card !== null : message.media.some((item) => item.kind === kind);
}

function foundBy(message: ChatMessage): readonly string[] {
  return normalizeText(
    [
      message.body,
      ...message.media.map((item) => (item.kind === 'file' ? item.name : '')),
      message.card?.title ?? '',
      message.location === null ? '' : CHAT_LOCATION_WORDS,
    ].join(' '),
  )
    .split(' ')
    .filter((word) => word !== '');
}

function fits(message: ChatMessage, typed: readonly string[], kinds: readonly ChatHeldKind[]) {
  if (message.deletedAt !== null || message.event !== null) return false;
  if (kinds.length > 0 && !kinds.some((kind) => carries(message, kind))) return false;
  if (typed.length === 0) return true;
  const terms = foundBy(message);
  return typed.every((word) => {
    const folded = foldWord(word);
    return terms.some(
      (term) =>
        term.includes(word) ||
        foldWord(term).includes(folded) ||
        (word.length >= 3 && wordSimilarity(word, term) >= ALIKE),
    );
  });
}

/**
 * What this device holds that fits, newest first: the same rule the server reads by, over the
 * newest messages only. For a device with no way to the server, and said as such on the screen.
 */
export function heldFinds(state: ChatState, ask: ChatSearchAsk): readonly ChatMessage[] {
  const typed = normalizeText(ask.text ?? '')
    .split(' ')
    .filter((word) => word !== '');
  const kinds = ask.kinds ?? [];
  const starred = ask.starred === true;
  if (typed.length === 0 && kinds.length === 0 && !starred) return [];
  const stars = waitingStars(state);
  const found: ChatMessage[] = [];
  for (const [conversationId, messages] of state.messages) {
    if (ask.conversationId != null && ask.conversationId !== conversationId) continue;
    for (const message of messages) {
      if (starred && !(stars.get(message.id) ?? message.starred === true)) continue;
      if (fits(message, typed, kinds)) found.push(message);
    }
  }
  return found.sort((a, b) => b.seq - a.seq);
}

/**
 * The starred messages the server found, as they stand now: one whose star was taken back or that
 * was deleted since is left out, and one starred here that the server did not have yet is added in
 * its place. Newest first, no further back than the finds reach (`more`: older ones remain). The
 * finds of a search that asks for no star are as the server gave them.
 */
export function starredNow(
  finds: readonly ChatMessage[],
  state: ChatState,
  ask: ChatSearchAsk,
  more: boolean,
): readonly ChatMessage[] {
  if (ask.starred !== true) return finds;
  const waiting = waitingStars(state);
  const standing = finds
    .map((find) => heldMessage(state, find.id) ?? find)
    .filter(
      (message) =>
        message.deletedAt === null && (waiting.get(message.id) ?? message.starred !== false),
    );
  const known = new Set(finds.map((find) => find.id));
  const oldest = more ? (finds[finds.length - 1]?.seq ?? 0) : 0;
  const added = heldFinds(state, ask).filter(
    (message) => !known.has(message.id) && message.seq > oldest,
  );
  return [...standing, ...added].sort((a, b) => b.seq - a.seq);
}

/** The file, record or place a message carries beside its words, named; null when none. */
function carriedName(message: ChatMessage): string | null {
  const file = message.media.find((item) => item.kind === 'file');
  if (file?.kind === 'file') return file.name;
  if (message.location !== null) return t('auth.chat.location.name');
  return message.card === null
    ? null
    : `${cardKindName(message.card.kind)} ${message.card.title}`.trim();
}

/** A stretch of a find's line; `hit` where it is a word the search found the message by. */
export interface ChatFindPart {
  readonly text: string;
  readonly hit: boolean;
}

/** How much of a long line stays before the first found word. */
const LEAD = 24;
const LEAD_MAX = 40;

/**
 * A line split at the words the typed text found it by, so the screens can mark them: a word
 * that holds what was typed, in either spelling, or is one slip away from it. A line whose first
 * found word is far in starts shortly before it, so the word is in sight in a two-line row.
 */
export function markedParts(text: string, typed: string): readonly ChatFindPart[] {
  const words = normalizeText(typed)
    .split(' ')
    .filter((word) => word !== '');
  const parts: ChatFindPart[] = [];
  let at = 0;
  if (words.length > 0) {
    for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
      const term = normalizeText(match[0]);
      const hit = words.some(
        (word) =>
          term.includes(word) ||
          foldWord(term).includes(foldWord(word)) ||
          (word.length >= 3 && wordSimilarity(word, term) > 0),
      );
      if (!hit) continue;
      if (match.index > at) parts.push({ text: text.slice(at, match.index), hit: false });
      parts.push({ text: match[0], hit: true });
      at = match.index + match[0].length;
    }
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  const lead = parts[0];
  if (parts.length > 1 && lead !== undefined && !lead.hit && lead.text.length > LEAD_MAX) {
    const kept = lead.text.slice(-LEAD);
    parts[0] = { text: `…${kept.slice(kept.indexOf(' ') + 1)}`, hit: false };
  }
  return parts;
}

/** One find, in words. */
export interface ChatFind {
  readonly messageId: string;
  readonly conversationId: string;
  readonly seq: number;
  /** The conversation it is in. */
  readonly title: string;
  /** Who wrote it: "Anda", or the name; null one to one, where the conversation says who. */
  readonly author: string | null;
  /** What it says in one line, or what it carries. */
  readonly said: string;
  /** The same line, split at the words it was found by. */
  readonly parts: readonly ChatFindPart[];
  /** What it carries, for the picture beside it; null for words alone. */
  readonly carries: ChatSearchKind | null;
  /** The kind of record it carries, where it carries one. */
  readonly record: ChatCardKind | null;
  readonly time: string;
}

export function findsOf(
  messages: readonly ChatMessage[],
  state: ChatState,
  names: ChatNames,
  you: string,
  now: number,
  /** What was typed, for the words to mark. */
  typed = '',
): readonly ChatFind[] {
  const conversations = conversationsOf(state);
  const writer = writerName(state);
  const aboutOf = peerAbout(state);
  return messages.flatMap((message) => {
    const conversation = conversations.get(message.conversationId);
    // A conversation left since the search was asked: nothing of it is shown.
    if (conversation === undefined) return [];
    const title = [conversationTitle(conversation, state.userId, names), aboutOf(conversation)]
      .filter((part) => part !== null)
      .join(' · ');
    const author =
      message.authorId === state.userId
        ? you
        : conversation.kind === 'direct'
          ? null
          : writer(message.authorId);
    return [findOf(message, { title, author }, typed, now)];
  });
}

/** One found message in words, under the conversation and the writer it is told by. */
export function findOf(
  message: ChatMessage,
  { title, author }: Pick<ChatFind, 'title' | 'author'>,
  typed: string,
  now: number,
): ChatFind {
  const file = message.media.find((item) => item.kind === 'file');
  // What it carries is named before its words, so a find by a file's name or a servisan's number
  // shows what was found.
  const said = drawnText(
    [
      message.body.trim() === '' ? null : carriedName(message),
      saidOf(
        message.body,
        message.media.filter((item) => item.kind === 'image').length,
        message.media.some((item) => item.kind === 'audio'),
        message.media.some((item) => item.kind === 'video'),
        file?.kind === 'file' ? file.name : null,
        message.card,
        message.location !== null,
      ),
    ]
      .filter((part) => part !== null)
      .join(' · '),
  );
  return {
    messageId: message.id,
    conversationId: message.conversationId,
    seq: message.seq,
    title,
    author,
    said,
    parts: markedParts(said, typed),
    carries: CHAT_SEARCH_FILTERS.find((kind) => carries(message, kind)) ?? null,
    record: message.card?.kind ?? null,
    time: listTime(message.sentAt, now),
  };
}
