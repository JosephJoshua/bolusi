// A blind cash count is saved the moment it is checked against the drawer, and the count after it
// names it, so leaving the form never takes the first figure away. Read alike by the rule that
// judges a count and by the count form that takes an open check up again.
import { storeDayBounds } from '@bolusi/schemas';

/** What a count is judged by, as a check that may still be open. */
export interface OpenCheckFacts {
  readonly note: string | null;
  readonly createdAt: number;
  readonly firstCounted: number | null;
  /** The check this count follows; null for a count that follows none. */
  readonly checkedCount: string | null;
  /** Counted less the book just before it. */
  readonly difference: number;
  /** An owner's adjustment settled it. */
  readonly settled: boolean;
}

/**
 * Whether a count is a blind check still open: saved when it was checked, off, with nothing said
 * about it, not settled, and nothing after it yet. The count saved next on that store day names it
 * (`checkedCount`), so counting again never hides its figure. A count that names a check, or keeps
 * a first figure, is the follow-up, not a check.
 */
export function isOpenCheck(count: OpenCheckFacts, at: number): boolean {
  return (
    storeDayBounds(count.createdAt).start === storeDayBounds(at).start &&
    (count.note ?? '').trim() === '' &&
    count.firstCounted === null &&
    count.checkedCount === null &&
    count.difference !== 0 &&
    !count.settled
  );
}
