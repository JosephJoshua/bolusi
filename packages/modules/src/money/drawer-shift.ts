// Whether a cash drawer is open or closed, read from its counts (docs/product-scope.md, "Buka kas,
// Ganti kasir, Tutup kas"). Each count says what it did: `open` starts a day, `close` ends it, and
// `handover` does both at once, for the next cashier. Whoever counted at opening answers for the
// drawer until its next count. A count from before there were shifts closed it.
import { storeDayBounds } from '@bolusi/schemas';

import type { CountShift } from './constants.js';

/** A count as its shift is read from it. */
export interface ShiftCount {
  readonly id: string;
  /** Null for a count from before shifts, which closed the drawer. */
  readonly shift: CountShift | null;
  readonly countedBy: string;
  readonly countedAt: number;
  /** The check this count follows: the two are one count of the drawer. */
  readonly checkedCount: string | null;
}

/** Whether a count leaves the drawer open for whoever counted it. */
export const opensDrawer = (shift: CountShift | null): boolean =>
  shift === 'open' || shift === 'handover';

export type DrawerState =
  /** Opened, and not closed since; `stale` when that was on an earlier day. */
  | {
      readonly kind: 'open';
      readonly by: string;
      readonly at: number;
      readonly stale: boolean;
    }
  | { readonly kind: 'closed'; readonly at: number }
  /** Nobody opened it today. `cashMoved`: cash went through it already, so opening was skipped. */
  | { readonly kind: 'unopened'; readonly cashMoved: boolean };

/** The drawer now. `counts` newest first; `movedAt` when cash last went through it, null for never. */
export function drawerState(
  { counts, movedAt }: { readonly counts: readonly ShiftCount[]; readonly movedAt: number | null },
  now: number,
): DrawerState {
  const today = storeDayBounds(now).start;
  const latest = counts[0];
  if (latest !== undefined && opensDrawer(latest.shift)) {
    return {
      kind: 'open',
      by: latest.countedBy,
      at: latest.countedAt,
      stale: latest.countedAt < today,
    };
  }
  if (latest !== undefined && latest.countedAt >= today) {
    return { kind: 'closed', at: latest.countedAt };
  }
  return { kind: 'unopened', cashMoved: movedAt !== null && movedAt >= today };
}

/** Whether taking cash asks to open the drawer first: once a day, until cash went through it. */
export function asksToOpen(
  drawer: { readonly counts: readonly ShiftCount[]; readonly movedAt: number | null },
  now: number,
): boolean {
  const state = drawerState(drawer, now);
  if (state.kind === 'unopened') return !state.cashMoved;
  return (
    state.kind === 'open' &&
    state.stale &&
    (drawer.movedAt === null || drawer.movedAt < storeDayBounds(now).start)
  );
}

/**
 * What there is to do at the drawer: the count that leads, and the other one it may need. A drawer
 * left open overnight is only opened: that one count closes the day before too.
 */
export interface DrawerTasks {
  readonly lead: CountShift;
  readonly other: CountShift | null;
}

export function drawerTasks(state: DrawerState): DrawerTasks {
  switch (state.kind) {
    case 'open':
      return state.stale ? { lead: 'open', other: 'close' } : { lead: 'close', other: 'handover' };
    case 'unopened':
      // Opening was skipped: the day still ends with a count.
      return state.cashMoved ? { lead: 'close', other: 'open' } : { lead: 'open', other: null };
    case 'closed':
      return { lead: 'close', other: 'open' };
  }
}

/** The count before this one, passing over the check it follows; null when there is none. */
export function countBefore<T extends ShiftCount>(counts: readonly T[], count: T): T | null {
  const at = counts.findIndex((one) => one.id === count.id);
  return at < 0
    ? null
    : (counts.slice(at + 1).find((one) => one.id !== count.checkedCount) ?? null);
}

/** A count as whose difference it is is read from it. */
export interface AnsweredCount extends ShiftCount {
  /** How far off it was, as its counter's device showed it; 0 where that is not known. */
  readonly difference: number;
  /** An owner settled it, so no later count finds its difference again. */
  readonly settled: boolean;
}

/**
 * Whose shift `amount` of a count's difference belongs to. It is whoever opened the drawer before,
 * not whoever found it; what was already off when they opened goes further back, to the shift that
 * left it so. A drawer nobody opened leaves it with whoever counted. `counts` newest first.
 */
export function answersFor(
  counts: readonly AnsweredCount[],
  count: AnsweredCount,
  amount: number,
): readonly { readonly userId: string; readonly amount: number }[] {
  if (amount === 0) return [];
  const before = count.shift === null ? null : countBefore(counts, count);
  if (before === null || !(count.shift === 'open' || opensDrawer(before.shift))) {
    return [{ userId: count.countedBy, amount }];
  }
  // Never more than there is to answer for, and never the other way around.
  const found = before.settled ? 0 : before.difference;
  const carried =
    amount < 0 ? Math.min(0, Math.max(amount, found)) : Math.max(0, Math.min(amount, found));
  const rest = amount - carried;
  return [
    ...(rest === 0 ? [] : [{ userId: before.countedBy, amount: rest }]),
    ...answersFor(counts, before, carried),
  ];
}
