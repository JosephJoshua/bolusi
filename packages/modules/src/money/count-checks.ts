// A blind cash count is saved the moment it is checked against the drawer, and the count after it
// names it, so leaving the form never takes the first figure away. Read alike by the rule that
// judges a count and by the count form that takes an open check up again.
import { storeDayBounds } from '@bolusi/schemas';

import type { CountShift } from './constants.js';

/** What a count is judged by, as a check that may still be open. */
export interface OpenCheckFacts {
  readonly note: string | null;
  /** Who counted. */
  readonly countedBy: string;
  readonly createdAt: number;
  readonly firstCounted: number | null;
  /** The check this count follows; null for a count that follows none. */
  readonly checkedCount: string | null;
  /** Counted less the book just before it, but for what was settled. */
  readonly difference: number;
  /** Counted less the book as the counting device had it; null for a count saved before v4. */
  readonly seenDifference: number | null;
  /** An owner's adjustment settled it. */
  readonly settled: boolean;
  /** What the count did to the drawer; null before v5. */
  readonly shift: CountShift | null;
}

/** Who counts next: whether they count blind (money kas.ts `seesExpected`). */
export interface NextCounter {
  readonly userId: string;
  readonly blind: boolean;
  /** What their count does to the drawer; null before v5. */
  readonly shift: CountShift | null;
}

/**
 * Whether two counts may be one count of the drawer, a check and what follows it: opening it is its
 * own count, never the first figure of the one that closes the day.
 */
export const sameCount = (check: CountShift | null, next: CountShift | null): boolean =>
  (check === 'open') === (next === 'open');

/**
 * Whether a count is a blind check still open for `next`: saved when it was checked, off as its
 * counter saw it and still off (a change synced later can move it, unseen), not settled, and nothing after it yet, with nothing said about it or counted by `next` themselves
 * counting blind (whatever its note: having seen the drawer's figure, their next count follows it).
 * The count saved next on that store day names it (`checkedCount`), so counting again never hides
 * its figure. A count that names a check, or keeps a first figure, is the follow-up, not a check.
 * A check made opening the drawer is the opening's alone: the count that closes the day is another
 * count of it, and only the server compares the two (rules.ts `countShrankUnsettled`).
 */
export function isOpenCheck(count: OpenCheckFacts, at: number, next: NextCounter): boolean {
  return (
    sameCount(count.shift, next.shift) &&
    storeDayBounds(count.createdAt).start === storeDayBounds(at).start &&
    ((count.note ?? '').trim() === '' || (next.blind && next.userId === count.countedBy)) &&
    count.firstCounted === null &&
    count.checkedCount === null &&
    count.difference !== 0 &&
    count.seenDifference !== 0 &&
    !count.settled
  );
}

/** A count of a drawer no count of which was settled yet, as its opening money is read from it. */
export interface UnsettledCount {
  readonly id: string;
  readonly createdAt: number;
  /** Counted less the book just before it. */
  readonly difference: number;
  /** The check this count follows; null for a count that follows none. */
  readonly follows: string | null;
}

/**
 * How much of each count's surplus the drawer already held when the store started on Bolusi, by
 * count id: what every count since the drawer's first has found over. A surplus that appears after
 * a first count that was exact or short is an ordinary difference, and so is what a later count
 * finds on top. A check that came out off and was counted again the same day stands aside for the
 * count that followed it. `counts` by time then id.
 */
export function openingOfCounts(counts: readonly UnsettledCount[]): ReadonlyMap<string, number> {
  const parts = new Map<string, number>();
  let over = Number.POSITIVE_INFINITY;
  for (const count of counts) {
    const found = Math.max(0, Math.min(over, count.difference));
    const again = counts.some(
      (next) =>
        next.follows === count.id &&
        storeDayBounds(next.createdAt).start === storeDayBounds(count.createdAt).start,
    );
    if (!(again && count.difference !== 0)) over = found;
    parts.set(count.id, found);
  }
  return parts;
}
