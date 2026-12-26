// A store cost that pays for several months ("Bayar untuk beberapa bulan", product-scope.md): rent
// paid a year ahead leaves the drawer or bank once, and is a cost of each month it covers. Its lines
// are written when it is recorded (applier.ts): what is still to come waits in `prepaidCosts`
// ("Biaya dibayar di muka") and becomes a cost on the first of each month. Platform-free.
import { storeMonth } from '@bolusi/schemas';
import { z } from 'zod';

import { addMonths, RECURRING_MONTHS_BACK } from './recurring-machine.js';

export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** The most months one payment covers: five years of rent. */
export const COST_MONTHS_MAX = 60;
/** How far ahead of the payment its first month may lie. */
export const COST_STARTS_AHEAD = 12;

/** The months a cost pays for: how many, from which on. */
export const zCostMonths = z
  .object({ from: zMonth, count: z.number().int().min(2).max(COST_MONTHS_MAX) })
  .strict();
export type CostMonths = z.output<typeof zCostMonths>;

/** The last month `covers` pays for. */
export const lastCostMonth = ({ from, count }: CostMonths): string => addMonths(from, count - 1);

/** The first month a cost paid at `paidAt` may start with, and the last. */
export function costMonthStarts(paidAt: number): { readonly first: string; readonly last: string } {
  const paid = storeMonth(paidAt);
  return {
    // A bill recorded late still pays from the month it fell due (`RECURRING_MONTHS_BACK`).
    first: addMonths(paid, -RECURRING_MONTHS_BACK),
    last: addMonths(paid, COST_STARTS_AHEAD),
  };
}

/** Whether a cost paid at `paidAt` may cover months from `from` on. */
export function startsInTime(from: string, paidAt: number): boolean {
  const { first, last } = costMonthStarts(paidAt);
  return from >= first && from <= last;
}

/** The first moment of a month, store time. */
const monthStart = (month: string): number => Date.parse(`${month}-01T00:00:00+09:00`);

/**
 * What `amount` costs and when: an even share for each month, counted on its first day, or with the
 * payment where that day has passed. The shares are whole rupiah and add up to the amount.
 */
export function costShares(
  amount: number,
  { from, count }: CostMonths,
  paidAt: number,
): { readonly now: number; readonly later: readonly { at: number; amount: number }[] } {
  const later: { at: number; amount: number }[] = [];
  let now = 0;
  for (let index = 0; index < count; index += 1) {
    const share = Math.round((amount * (index + 1)) / count) - Math.round((amount * index) / count);
    const at = monthStart(addMonths(from, index));
    if (at <= paidAt) now += share;
    else if (share > 0) later.push({ at, amount: share });
  }
  return { now, later };
}
