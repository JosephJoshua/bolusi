// Work that reached someone (product-scope.md, "Work that reaches someone"): who is told of it, and
// what to open. The server reads it for the changes it just took and sends a notification
// (push/fanout.ts); the installed PC app, which gets no notifications, reads it for whoever is signed
// in and has Windows say so. Both read the same records, so neither tells of what no longer holds.

import type { TranslationKey } from '@bolusi/i18n';

export type ReachedKind =
  /** A colleague gave them a servisan. */
  | 'assigned'
  /** A servisan they took in is repaired, or cannot be. */
  | 'finished'
  | 'unrepairable'
  /** Another store sent a phone here, or gave back the one they sent. */
  | 'phoneSent'
  | 'phoneDone'
  /** Another store sent goods, counted theirs in, asks for some, or says no. */
  | 'goodsSent'
  | 'goodsArrived'
  | 'goodsAsked'
  | 'goodsDeclined'
  /** What they ordered from a supplier was counted in. */
  | 'orderArrived';

export interface Reached {
  readonly kind: ReachedKind;
  /** The record it opens: a servisan, a phone on its way, a Kiriman, a Permintaan or an order. */
  readonly id: string;
  /** The store it concerns, whose people are told. */
  readonly storeId: string;
  /** The one person it is for; null for everyone who holds `permission`. */
  readonly userId: string | null;
  /** What they must be allowed there. */
  readonly permission: string;
  /** Who did it: never told of their own work. */
  readonly by: string;
  readonly at: number;
  /** The change that says so, where an undo can bring an older one back: only that one tells. */
  readonly change?: string;
}

/** The notification's words, the same on a phone, in a browser and from Windows. */
export const REACHED_WORDS = {
  assigned: { title: 'push.work.assignedTitle', body: 'push.work.assignedBody' },
  finished: { title: 'push.work.finishedTitle', body: 'push.work.finishedBody' },
  unrepairable: { title: 'push.work.unrepairableTitle', body: 'push.work.unrepairableBody' },
  phoneSent: { title: 'push.work.phoneSentTitle', body: 'push.work.phoneSentBody' },
  phoneDone: { title: 'push.work.phoneDoneTitle', body: 'push.work.phoneDoneBody' },
  goodsSent: { title: 'push.goods.goodsSentTitle', body: 'push.goods.goodsSentBody' },
  goodsArrived: { title: 'push.goods.goodsArrivedTitle', body: 'push.goods.goodsArrivedBody' },
  goodsAsked: { title: 'push.goods.goodsAskedTitle', body: 'push.goods.goodsAskedBody' },
  goodsDeclined: { title: 'push.goods.goodsDeclinedTitle', body: 'push.goods.goodsDeclinedBody' },
  orderArrived: { title: 'push.goods.orderArrivedTitle', body: 'push.goods.orderArrivedBody' },
} as const satisfies Record<ReachedKind, { title: TranslationKey; body: TranslationKey }>;

/** Whether `news` is for this person, by what they may do in its store. */
export function reaches(
  news: Reached,
  person: { readonly userId: string; readonly hasPermission: (permission: string) => boolean },
): boolean {
  if (news.by === person.userId) return false;
  if (news.userId !== null && news.userId !== person.userId) return false;
  return person.hasPermission(news.permission);
}

/** Which records to look at: those named, or a store's since a moment. */
export type ReachedPick =
  { readonly ids: readonly string[] } | { readonly storeId: string; readonly since: number };
