// Someone paid at two stores of the business is one person to the tax office, BPJS and the THR rule:
// their PTKP, BPJS programmes and THR holiday are the same wherever they work, and what one store
// already held back or paid counts at the other. A store's records are its own, so what the others
// set and paid comes beside them (core `paidElsewhere`).
import type { PaidElsewhere } from '@bolusi/schemas';

import type { PayScope } from './commission.js';

/** A store's pay, and how to read what its people were set and paid at the others. */
export interface PersonScope extends PayScope {
  readonly paidElsewhere: (userId: string) => Promise<PaidElsewhere | null>;
}

type Set<T> = T & { readonly setAt: number };

/** The last set by `at`, here (`own`, or null) or at another store. */
export function lastSet<T>(
  own: Set<T> | null,
  elsewhere: readonly Set<T>[] | undefined,
  at: number,
): Set<T> | null {
  return (elsewhere ?? [])
    .filter(({ setAt }) => setAt <= at)
    .reduce<Set<T> | null>(
      (last, one) => (last === null || one.setAt > last.setAt ? one : last),
      own,
    );
}

/** What the other stores already counted of someone's `month`. */
export interface MonthElsewhere {
  /** The wage their BPJS was counted on. */
  readonly wage: number;
  /** What PPh 21 was counted on, and what was held back. */
  readonly gross: number;
  readonly held: number;
}

export function monthElsewhere(
  { paid }: Pick<PaidElsewhere, 'paid'> = { paid: [] },
  month: string,
): MonthElsewhere {
  return paid
    .filter((row) => row.month === month)
    .reduce(
      (sum, row) => ({
        wage: sum.wage + row.wage,
        gross: sum.gross + row.gross,
        held: sum.held + row.held,
      }),
      { wage: 0, gross: 0, held: 0 },
    );
}
