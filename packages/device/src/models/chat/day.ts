// "Pilih tanggal" (product-scope.md, "Internal chat"): where a store day begins in a conversation.
import { formatDay, formatDayInText, t } from '@bolusi/i18n';
import { storeDayOf, type ChatDayResponse } from '@bolusi/schemas';

import type { ChatState } from './state.js';

/**
 * The first message people wrote at or after `from` as this device holds it, null when none came
 * since; undefined when it holds too little of the conversation to say, and the server is to be asked.
 */
export function heldDay(
  state: ChatState,
  conversationId: string,
  from: number,
): ChatDayResponse['message'] | undefined {
  const mark = state.loaded.get(conversationId);
  if (mark === undefined) return undefined;
  const held = state.messages.get(conversationId) ?? [];
  const at = (message: (typeof held)[number]): number => message.receivedAt ?? message.sentAt;
  if (mark.hasOlder && !held.some((message) => at(message) < from)) return undefined;
  const first = held.find((message) => message.event === null && at(message) >= from);
  return first === undefined ? null : { id: first.id, seq: first.seq, receivedAt: at(first) };
}

/** Why the day asked for did not open, in words. */
export function dayTroubleText(
  { kind, day }: { readonly kind: 'none' | 'offline' | 'failed'; readonly day: number },
  now: number,
): string {
  if (kind === 'offline') return t('auth.chat.date.offline');
  if (kind === 'failed') return t('auth.chat.date.failed');
  return storeDayOf(day) === storeDayOf(now)
    ? t('auth.chat.date.noneToday')
    : t('auth.chat.date.none', { day: formatDayInText(day, now) });
}

/** Said where a later day opened, since nothing was written on the one asked for. */
export function dayLaterText(asked: number, later: number, now: number): string {
  return t('auth.chat.date.later', {
    asked: formatDay(asked, now),
    day: formatDayInText(later, now),
  });
}
