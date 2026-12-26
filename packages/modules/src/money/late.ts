// A record entered late (product-scope.md, "A date on late records"): money through a bank account
// or in the owners' book may name the earlier store day it moved. The record then stands on that
// day everywhere (Kas, the reports, what a loan still owes) and keeps when it was written down
// beside it. Never a drawer's cash, whose counts would no longer add up, and never in a month the
// owner closed (the server judges that: `monthOpen`).
import type { OpRuleContext } from '@bolusi/core';
import { addStoreDays, storeDayOf, zStoreDay } from '@bolusi/schemas';

import type { MoneyDatabase } from './schema.js';

/** How far back a day may be picked: a slip from an earlier quarter belongs in the books by now. */
export const LATE_DAYS_BACK = 92;

/** The day the money moved, when that is not the day it is recorded. */
export const zLateDay = zStoreDay.nullable();

/** The days a record made on `today` may name; today itself is said by naming none. */
export function lateDays(today: string): { readonly first: string; readonly last: string } {
  return { first: addStoreDays(today, -LATE_DAYS_BACK), last: addStoreDays(today, -1) };
}

/** Whether `on` is one of them. */
export function isLateDay(on: string, today: string): boolean {
  const { first, last } = lateDays(today);
  return on >= first && on <= last;
}

/** Noon of a store day: inside the day on any clock, and after a balance that starts it. */
const noonOf = (day: string): number => Date.parse(`${day}T12:00:00+09:00`);

/** When a record counts, and when it was written down if that was later. */
export function recordTimes(
  at: number,
  on: string | null | undefined,
): { readonly createdAt: number; readonly recordedAt: number | null } {
  return on == null
    ? { createdAt: at, recordedAt: null }
    : { createdAt: noonOf(on), recordedAt: at };
}

/** Why a record may not stand on the day it names; null when it may. */
export async function lateDayProblem(
  ctx: Pick<OpRuleContext<MoneyDatabase>, 'monthOpen'>,
  op: { readonly timestamp: number },
  on: string | null | undefined,
): Promise<'lateDay' | 'monthClosed' | null> {
  if (on == null) return null;
  if (!isLateDay(on, storeDayOf(op.timestamp))) return 'lateDay';
  return (await ctx.monthOpen?.(on.slice(0, 7))) === false ? 'monthClosed' : null;
}
