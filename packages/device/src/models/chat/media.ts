/**
 * What a conversation holds beside its words, month by month and newest first: the photos and
 * videos as tiles, the files and links as rows. Each opens the conversation at its message.
 */
import { monthOf, monthTitle } from '@bolusi/i18n';
import type { ChatDocument, ChatMessage, ChatPhoto, ChatVideo } from '@bolusi/schemas';

import { linkParts } from './links.js';
import type { ChatState } from './state.js';
import { listTime, type ChatNames } from './words.js';

export type ChatMediaTab = 'media' | 'file' | 'link';

export interface ChatMediaItem {
  readonly key: string;
  readonly messageId: string;
  readonly holds:
    | {
        readonly kind: 'photo';
        readonly photo: ChatPhoto;
        readonly arriving: boolean;
        readonly lost: boolean;
      }
    | { readonly kind: 'video'; readonly video: ChatVideo }
    | { readonly kind: 'file'; readonly file: ChatDocument }
    /** The address as it was written. */
    | { readonly kind: 'link'; readonly text: string };
  /** Who sent it: "Anda", or the name. */
  readonly author: string;
  readonly time: string;
}

export interface ChatMediaMonth {
  readonly key: string;
  /** "Desember 2026". */
  readonly title: string;
  readonly items: readonly ChatMediaItem[];
}

function heldBy(message: ChatMessage, tab: ChatMediaTab): ChatMediaItem['holds'][] {
  if (message.deletedAt !== null) return [];
  if (tab === 'link') {
    const seen = new Set<string>();
    return linkParts(message.body).flatMap(({ text, link }) => {
      if (link?.kind !== 'web' || seen.has(link.url)) return [];
      seen.add(link.url);
      return [{ kind: 'link' as const, text }];
    });
  }
  return message.media.flatMap((item): ChatMediaItem['holds'][] => {
    if (tab === 'file') return item.kind === 'file' ? [{ kind: 'file', file: item }] : [];
    if (item.kind === 'image') {
      return [
        {
          kind: 'photo',
          photo: item,
          arriving: message.arriving.includes(item.mediaId),
          lost: message.lost.includes(item.mediaId),
        },
      ];
    }
    return item.kind === 'video' ? [{ kind: 'video', video: item }] : [];
  });
}

/** Whether the message has anything to show under this tab. */
export const hasMedia = (message: ChatMessage, tab: ChatMediaTab): boolean =>
  heldBy(message, tab).length > 0;

export function mediaMonths(
  messages: readonly ChatMessage[],
  tab: ChatMediaTab,
  state: ChatState,
  names: ChatNames,
  you: string,
  now: number,
): readonly ChatMediaMonth[] {
  // One deleted since the page was read leaves it at once.
  const deleted = new Set(
    [...state.messages.values()].flat().flatMap(({ id, deletedAt }) => (deletedAt ? [id] : [])),
  );
  const months: { key: string; title: string; items: ChatMediaItem[] }[] = [];
  for (const message of messages) {
    if (deleted.has(message.id)) continue;
    const at = message.receivedAt ?? message.sentAt;
    const items = heldBy(message, tab).map((holds, index) => ({
      key: `${message.id}.${String(index)}`,
      messageId: message.id,
      holds,
      author: message.authorId === state.userId ? you : (names.person(message.authorId) ?? '…'),
      time: listTime(at, now),
    }));
    if (items.length === 0) continue;
    const month = monthOf(at);
    const title = monthTitle(month);
    const last = months[months.length - 1];
    if (last?.title === title) last.items.push(...items);
    else months.push({ key: `${title}.${message.id}`, title, items });
  }
  return months;
}
