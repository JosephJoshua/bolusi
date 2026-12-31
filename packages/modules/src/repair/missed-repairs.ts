// "Servisan tanpa nota" (docs/product-scope.md, "Servisan staff did not record"): what the main owner
// reads and answers on both apps, in words. Everything comes live from the server and none of it is
// kept on a device: a shared phone or PC never shows staff who was reported. Platform-free.
import type { StaffAdminFailure } from '@bolusi/core';
import {
  formatDay,
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
} from '@bolusi/i18n';
import type {
  CustomerReport,
  FewerServisan,
  MissedRepairItem,
  MissedRepairVerdict,
  MissedRepairs,
} from '@bolusi/schemas';

import { tn } from './i18n.js';

/** Each REJECTS with a `StaffAdminError`. */
export interface MissedRepairControls {
  readonly read: () => Promise<MissedRepairs>;
  /** One item's photo, as base64 JPEG. */
  readonly photo: (itemId: string) => Promise<string>;
  /** Null takes the answer back. */
  readonly decide: (itemId: string, verdict: MissedRepairVerdict | null) => Promise<void>;
  /** The code on a store's sign; `replace` makes a new one and ends the old. */
  readonly link: (storeId: string, replace: boolean) => Promise<string>;
}

const DAY = 24 * 60 * 60 * 1000;

const FAILURE_KEY = {
  offline: 'repair.missed.failure.offline',
  denied: 'repair.missed.failure.denied',
  lastOwner: 'repair.missed.failure.unexpected',
  rateLimited: 'repair.missed.failure.rateLimited',
  needsApprovalPin: 'repair.missed.failure.needsApprovalPin',
  unexpected: 'repair.missed.failure.unexpected',
} as const satisfies Record<StaffAdminFailure, string>;

export function missedFailureText(failure: StaffAdminFailure): string {
  return tn(FAILURE_KEY[failure]);
}

/** What still waits for the owner, oldest first, and what they answered, newest first. */
export function missedLists({ items }: MissedRepairs): {
  readonly waiting: readonly MissedRepairItem[];
  readonly decided: readonly MissedRepairItem[];
} {
  return {
    waiting: items.filter((item) => item.decision === null).sort((a, b) => a.at - b.at),
    decided: items
      .filter((item) => item.decision !== null)
      .sort((a, b) => (b.decision?.at ?? 0) - (a.decision?.at ?? 0)),
  };
}

/** The phone alone, as the customer or Cek HP described it. */
export function missedPhone(item: MissedRepairItem): string {
  return item.kind === 'report' ? item.device : (item.what ?? tn('repair.missed.found.unnamed'));
}

/** What the item is about: the phone and, in a report, what was repaired. */
export function missedTitle(item: MissedRepairItem): string {
  return item.kind === 'report' ? `${item.device}: ${item.problem}` : missedPhone(item);
}

/** Where it comes from, and when. */
export function missedSource(item: MissedRepairItem): string {
  const from =
    item.kind === 'report'
      ? tn('repair.missed.report')
      : item.foundBy === null
        ? tn('repair.missed.found.noName')
        : tn('repair.missed.found.by', { name: item.foundBy });
  return `${item.storeName} · ${from} · ${formatDayTime(item.at)}`;
}

/** The customer said the day as they sent it, so it is told by the report's own day. */
function broughtText({ when, at }: CustomerReport): string {
  switch (when) {
    case 'today':
      return formatDay(at);
    case 'yesterday':
      return formatDay(at - DAY);
    case 'thisWeek':
      return tn('repair.missed.when.thisWeek');
    case 'longer':
      return tn('repair.missed.when.longer');
  }
}

/** What the customer told, label by label; their number is drawn apart, with its WhatsApp. */
export function reportFacts(
  report: CustomerReport,
): readonly { readonly label: string; readonly value: string }[] {
  return [
    { label: tn('repair.missed.brought'), value: broughtText(report) },
    {
      label: tn('repair.missed.paid'),
      value: report.paid === null ? tn('repair.missed.paidUnknown') : formatMoney(report.paid),
    },
  ];
}

export function fewerLines(store: FewerServisan): {
  readonly line: string;
  readonly behind: string | null;
} {
  return {
    line: tn('repair.missed.fewer.line', { count: store.count, usual: store.usual }),
    behind:
      store.behindSince === null
        ? null
        : tn('repair.missed.fewer.behind', { since: formatDayTimeInText(store.behindSince) }),
  };
}

export function decidedText({ decision }: MissedRepairItem): string {
  if (decision === null) return '';
  const time = formatDayTime(decision.at);
  return decision.by === null
    ? time
    : tn('repair.missed.decided.by', { name: decision.by, time: formatDayTimeInText(decision.at) });
}

export const likelyDay = (createdAt: number): string => formatDayInText(createdAt);

/** Ringkasan's card, a line for each thing to look at; empty when there is nothing. */
export function missedHeadline(missed: MissedRepairs): readonly string[] {
  const waiting = missed.items.filter((item) => item.decision === null).length;
  const [first, ...more] = missed.fewer;
  return [
    ...(waiting === 0 ? [] : [tn('repair.missed.card.waiting', { count: waiting })]),
    ...(first === undefined
      ? []
      : [
          more.length === 0
            ? tn('repair.missed.card.fewer', { store: first.storeName })
            : tn('repair.missed.card.fewerMany', { count: missed.fewer.length }),
        ]),
  ];
}
