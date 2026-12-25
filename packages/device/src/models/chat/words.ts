// The words of the chat screens (product-scope.md, "Internal chat"), said once for the phone and
// the PC: what a conversation is called, what its newest line reads in the list, how a line the
// app wrote itself reads, and how a moment is told (a time today, "Kemarin", else the date).
import { formatDate, formatNumber, formatTime, t } from '@bolusi/i18n';
import {
  storeDayBounds,
  storeDayOf,
  type ChatCard,
  type ChatCardKind,
  type ChatConversation,
  type ChatEvent,
  type ChatRefusal,
} from '@bolusi/schemas';

import { aiDayName } from '../ai-limits/model.js';

import { mentionParts, type ChatBodyPart, type ChatMentionPerson } from './mentions.js';
import { lineAcks, type ChatLineAction } from './rules.js';
import type { ChatState } from './state.js';
import { taskMark, type ChatTaskMark } from './tasks.js';
import { drawnText } from './text.js';

export { drawnText };
import { inboxOf, timelineOf, type ChatLine, type ChatTick } from './view.js';

/** The names the words are made of, from the device's own directory. */
export interface ChatNames {
  /** A person's name; null for someone the device does not know (shown as nothing rather than an id). */
  readonly person: (userId: string) => string | null;
  readonly store: (storeId: string) => string | null;
}

const DAY_MS = 86_400_000;

function nameOf(names: ChatNames, me: string, userId: string): string {
  return userId === me ? t('auth.chat.you') : (names.person(userId) ?? '…');
}

/** What a conversation is called: the store, the other person, or the group's own name. */
export function conversationTitle(
  conversation: ChatConversation,
  me: string,
  names: ChatNames,
): string {
  if (conversation.kind === 'group') return conversation.title ?? '';
  if (conversation.kind === 'store') {
    return (conversation.storeId === null ? null : names.store(conversation.storeId)) ?? '…';
  }
  const peer = conversation.members.find((member) => member.userId !== me);
  return peer === undefined ? '…' : (names.person(peer.userId) ?? '…');
}

/** The quiet line under a conversation's title where it is open: who is in it. */
export function conversationSubtitle(conversation: ChatConversation): string | null {
  if (conversation.kind === 'direct') return null;
  const count = t('auth.chat.members', { count: conversation.members.length });
  return conversation.kind === 'store' ? `${t('auth.chat.storeKind')} ·\u00a0${count}` : count;
}

/** A line the app wrote itself: "Budi menambahkan Ani, Citra". */
export function eventText(
  event: ChatEvent,
  authorId: string,
  me: string,
  names: ChatNames,
): string {
  const name = nameOf(names, me, authorId);
  switch (event.event) {
    case 'created':
      return t('auth.chat.event.created', { name });
    case 'renamed':
      return t('auth.chat.event.renamed', { name, title: event.title });
    case 'added':
      return t('auth.chat.event.added', {
        name,
        people: event.userIds.map((id) => nameOf(names, me, id)).join(', '),
      });
    case 'removed':
      return t('auth.chat.event.removed', { name, person: nameOf(names, me, event.userId) });
    case 'left':
      return t('auth.chat.event.left', { name });
  }
}

/** A moment in the list of conversations: the time today, "Kemarin", else the date. */
export function listTime(at: number, now: number): string {
  const today = storeDayBounds(now).start;
  if (at >= today) return formatTime(at);
  if (at >= today - DAY_MS) return t('auth.chat.day.yesterday');
  return formatDate(at);
}

/** The heading over a day's lines in a conversation: "Hari ini", "Kemarin", "14 Desember 2026". */
export function dayHeading(at: number, now: number): string {
  const today = storeDayBounds(now).start;
  if (at >= today) return t('auth.chat.day.today');
  if (at >= today - DAY_MS) return t('auth.chat.day.yesterday');
  return aiDayName(storeDayOf(at));
}

/** A message that waited longer than this on its writer's phone says when it was written. */
const LATE_MS = 15 * 60_000;

/** The time on a message: when it was written, named as such when it came in much later. */
function lineTime(line: ChatLine, now: number): string {
  const time = formatTime(line.sentAt);
  if (line.arrivedAt - line.sentAt < LATE_MS) return time;
  const day = storeDayOf(line.sentAt);
  if (day === storeDayOf(line.arrivedAt)) return t('auth.chat.written.time', { time });
  return day === storeDayOf(now - DAY_MS)
    ? t('auth.chat.written.yesterday', { time })
    : t('auth.chat.written.day', { day: aiDayName(day), time });
}

/** How far one of the person's own messages got, in words: what is still being sent is named. */
export function tickLabel(tick: ChatTick, line: ChatLine): string {
  return t(`auth.chat.tick.${tick}`, {
    what: saidOf(
      '',
      line.media.length,
      line.voice !== null,
      line.video !== null,
      line.file === null ? null : t('auth.chat.file.name'),
      null,
    ),
  });
}

/** What sending a refused message again is called: without its answer when that is what failed. */
export function retryLabel(line: ChatLine): string {
  return t(line.refused === 'notFound' ? 'auth.chat.retryPlain' : 'auth.chat.retry');
}

/** What an action on a message is called in its menu. */
export function actionLabel(action: ChatLineAction, line: ChatLine): string {
  if (action === 'retry') return retryLabel(line);
  if (action === 'discard') return t('auth.chat.discard');
  return t(`auth.chat.action.${action}`);
}

export function refusalText(reason: ChatRefusal): string {
  return t(`auth.chat.refused.${reason}`);
}

/** "Foto" or "3 foto": what stands for a message's photos where they are not drawn. */
export function photoWords(count: number): string {
  return count === 1 ? t('auth.chat.photo.one') : t('auth.chat.photo.many', { count });
}

/** "7 detik", "1 menit 25 detik": how long a voice note runs, said in words. */
export function voiceLength(durationMs: number): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return t('auth.chat.voice.seconds', { count: rest });
  if (rest === 0) return t('auth.chat.voice.minutes', { count: minutes });
  return t('auth.chat.voice.minutesSeconds', { minutes, seconds: rest });
}

/** What a card's record is, in a word: "Servisan", "Barang". */
export function cardKindName(kind: ChatCardKind): string {
  return t(CARD_KIND_NAME[kind]);
}

const CARD_KIND_NAME = {
  'repair.ticket': 'auth.chat.card.ticket',
  'inventory.item': 'auth.chat.card.item',
  'repair.customer': 'auth.chat.card.customer',
  'sales.sale': 'auth.chat.card.sale',
  'purchasing.bill': 'auth.chat.card.bill',
  'inventory.transfer': 'auth.chat.card.transfer',
} as const satisfies Record<ChatCardKind, string>;

/** What a message says in one line: its text, or what it carries named when it has no text. */
export function saidOf(
  body: string,
  photos: number,
  voice: boolean,
  video: boolean,
  file: string | null,
  card: ChatCard | null,
): string {
  if (voice) return t('auth.chat.voice.name');
  const text = body.replace(/\s+/g, ' ').trim();
  if (text !== '') return text;
  if (video) return t('auth.chat.video.name');
  if (file !== null) return file;
  if (card !== null) return `${cardKindName(card.kind)} ${card.title}`.trim();
  return photos > 0 ? photoWords(photos) : text;
}

function lineText(line: ChatLine, me: string, names: ChatNames): string {
  if (line.event !== null) return eventText(line.event, line.authorId, me, names);
  return line.deleted
    ? t('auth.chat.deleted')
    : saidOf(
        line.body,
        line.media.length,
        line.voice !== null,
        line.video !== null,
        line.file?.name ?? null,
        line.card,
      );
}

/** One row of the list of conversations, in words. */
export interface ChatInboxEntry {
  readonly id: string;
  readonly kind: ChatConversation['kind'];
  readonly title: string;
  /** The newest line: "Anda: Siap", "Ani: Stok ada" in a group, the bare text one to one. */
  readonly preview: string;
  /** Drawn quieter: a deleted message or a line the app wrote. */
  readonly previewQuiet: boolean;
  /** The words written here and not sent, in one line; the row shows them in place of `preview`. */
  readonly draft: string | null;
  /** How far the person's own newest message got; null when the newest line is not theirs. */
  readonly tick: ChatTick | null;
  readonly tickLabel: string | null;
  /** "14.30", "Kemarin", "12/12/2026"; empty for a conversation nobody wrote in yet. */
  readonly time: string;
  readonly unread: number;
  /** The person muted it. */
  readonly muted: boolean;
  /** An unseen message here names the person. */
  readonly mentioned: boolean;
}

export function inboxEntries(
  state: ChatState,
  names: ChatNames,
  now: number,
): readonly ChatInboxEntry[] {
  return inboxOf(state).map(({ conversation, last, unread, mentioned }) => {
    let preview = '';
    if (last !== null) {
      const text = lineText(last, state.userId, names);
      if (last.event !== null) preview = text;
      // A message the server turned down says so in the list, in words.
      else if (last.tick === 'refused') preview = t('auth.chat.tick.refused');
      else if (last.mine) preview = t('auth.chat.preview.mine', { text });
      else if (conversation.kind === 'direct') preview = text;
      else {
        preview = t('auth.chat.preview.other', {
          name: names.person(last.authorId) ?? '…',
          text,
        });
      }
    }
    return {
      id: conversation.id,
      kind: conversation.kind,
      title: conversationTitle(conversation, state.userId, names),
      preview,
      previewQuiet: last !== null && (last.deleted || last.event !== null),
      draft: state.drafts.get(conversation.id)?.replace(/\s+/g, ' ').trim() ?? null,
      tick: last?.tick ?? null,
      tickLabel: last === null || last.tick === null ? null : tickLabel(last.tick, last),
      time: last === null ? '' : listTime(last.arrivedAt, now),
      unread,
      muted: conversation.muted,
      mentioned: mentioned > 0,
    };
  });
}

/** What one conversation's screen draws, top to bottom. */
export type ChatEntry =
  | { readonly kind: 'day'; readonly key: string; readonly text: string }
  | { readonly kind: 'note'; readonly key: string; readonly text: string }
  | {
      readonly kind: 'message';
      readonly key: string;
      readonly line: ChatLine;
      /** The writer's name over the bubble: in a group or store chat, on the first of a run. */
      readonly author: string | null;
      /** "Pesan dihapus" or the text; empty for photos sent with no text. */
      readonly text: string;
      /**
       * Set for an announcement: whether the reader can still confirm it or has, and for its
       * writer how many of the others have.
       */
      readonly announcement: ChatAnnouncement | null;
      /** The task the message was made into, in words; null for none. */
      readonly task: ChatTaskMark | null;
      /** `text` cut at the people it names ("@Ani Wijayanti"), for the screen to mark them. */
      readonly parts: readonly ChatBodyPart[];
      /** The message in one line for a reader or a bar over the field: the text, else "Foto". */
      readonly said: string;
      /** The message this one answers: which, whose, and what it said. */
      readonly quote: {
        readonly messageId: string;
        readonly author: string;
        readonly text: string;
      } | null;
      /** The store a carried servisan is kept at, for a reader who cannot read more of it. */
      readonly cardPlace: string | null;
      readonly time: string;
      /** The tick's meaning in words, read aloud and shown beside a waiting or refused one. */
      readonly tickLabel: string | null;
      /** Why the server did not take it, in words. */
      readonly refusal: string | null;
    };

export interface ChatAnnouncement {
  /** The reader can press "Sudah dibaca" now. */
  readonly canAck: boolean;
  /** The reader has (their own waiting press included). Always false on one's own. */
  readonly acked: boolean;
  /** "3 dari 5 sudah membaca", for the writer; null for a reader. */
  readonly readers: string | null;
}

/** Who has and has not confirmed an announcement, by name, for its writer's list. */
export function announcementReaders(
  state: ChatState,
  line: ChatLine,
  names: ChatNames,
): { readonly read: readonly string[]; readonly waiting: readonly string[] } {
  const members = state.conversations.get(line.conversationId)?.members ?? [];
  const others = members.filter((member) => member.userId !== line.authorId);
  const nameOfMember = (userId: string): string => nameOf(names, state.userId, userId);
  return {
    read: line.acks.map(nameOfMember),
    waiting: others
      .filter((member) => !line.acks.includes(member.userId))
      .map((member) => nameOfMember(member.userId)),
  };
}

export function conversationEntries(
  state: ChatState,
  conversationId: string,
  names: ChatNames,
  now: number,
): readonly ChatEntry[] {
  const conversation = state.conversations.get(conversationId);
  const named = conversation !== undefined && conversation.kind !== 'direct';
  const entries: ChatEntry[] = [];
  let day = '';
  let previous: ChatLine | null = null;
  for (const line of timelineOf(state, conversationId)) {
    // By the server's clock, so the days only ever go forward down the conversation.
    const lineDay = storeDayOf(line.arrivedAt);
    if (lineDay > day) {
      day = lineDay;
      previous = null;
      entries.push({ kind: 'day', key: `day:${lineDay}`, text: dayHeading(line.arrivedAt, now) });
    }
    if (line.event !== null) {
      entries.push({
        kind: 'note',
        key: line.id,
        text: eventText(line.event, line.authorId, state.userId, names),
      });
      previous = null;
      continue;
    }
    entries.push({
      kind: 'message',
      key: line.id,
      line,
      author:
        named && !line.mine && previous?.authorId !== line.authorId
          ? (names.person(line.authorId) ?? '…')
          : null,
      text: line.deleted ? t('auth.chat.deleted') : drawnText(line.body),
      task: line.task === null ? null : taskMark(line.task, state.userId, names.person, now),
      announcement:
        !line.announcement || line.deleted
          ? null
          : {
              canAck: lineAcks(line, state.userId),
              acked: !line.mine && line.acks.includes(state.userId),
              readers: line.mine
                ? t('auth.chat.announce.readers', {
                    read: line.acks.length,
                    total: Math.max(
                      line.acks.length,
                      (conversation?.members ?? []).filter(
                        (member) => member.userId !== line.authorId,
                      ).length,
                    ),
                  })
                : null,
            },
      parts: line.deleted
        ? [{ text: t('auth.chat.deleted'), mention: false }]
        : mentionParts(
            drawnText(line.body),
            line.mentions.flatMap((userId) => names.person(userId) ?? []),
          ).map((part) =>
            part.mention
              ? {
                  // A name stays whole on one line.
                  text: part.text.replace(/ /g, '\u00a0'),
                  mention: true,
                  me:
                    line.mentions.includes(state.userId) &&
                    part.text.slice(1).toLocaleLowerCase('id') ===
                      (names.person(state.userId) ?? '').trim().toLocaleLowerCase('id'),
                }
              : part,
          ),
      said: line.deleted
        ? t('auth.chat.deleted')
        : drawnText(
            saidOf(
              line.body,
              line.media.length,
              line.voice !== null,
              line.video !== null,
              line.file?.name ?? null,
              line.card,
            ),
          ),
      cardPlace:
        line.card === null || line.card.storeId === null ? null : names.store(line.card.storeId),
      quote:
        line.quote === null
          ? null
          : {
              messageId: line.quote.id,
              author: nameOf(names, state.userId, line.quote.authorId),
              text: line.quote.deleted
                ? t('auth.chat.deleted')
                : drawnText(
                    saidOf(
                      line.quote.body,
                      line.quote.photos,
                      line.quote.voice,
                      line.quote.video,
                      line.quote.file,
                      line.quote.card,
                    ),
                  ),
            },
      time: lineTime(line, now),
      tickLabel: line.tick === null ? null : tickLabel(line.tick, line),
      refusal: line.refused === null ? null : refusalText(line.refused),
    });
    previous = line;
  }
  return entries;
}

/** "350 KB", "2,4 MB": how big a sent document is, in the unit a person knows from their phone. */
export function fileSize(sizeBytes: number): string {
  const kb = sizeBytes / 1024;
  if (kb < 1000) return `${String(Math.max(1, Math.round(kb)))} KB`;
  return `${formatNumber(Math.round((kb / 1024) * 10) / 10)} MB`;
}

/** The people who can be named in a conversation: everyone in it but the person, where it is not one to one. */
export function mentionPeople(
  conversation: ChatConversation,
  me: string,
  names: ChatNames,
): readonly ChatMentionPerson[] {
  if (conversation.kind === 'direct') return [];
  const people: ChatMentionPerson[] = [];
  for (const member of conversation.members) {
    const name = member.userId === me ? null : names.person(member.userId);
    if (name !== null && name.trim() !== '') people.push({ userId: member.userId, name });
  }
  return people;
}
