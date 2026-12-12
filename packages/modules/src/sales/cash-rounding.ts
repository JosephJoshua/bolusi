// "Pembulatan tunai": a sale paid all in cash is rounded to the nearest step the store set (Rp 50,
// 100, 500 or 1.000; halves round up), so the counter never needs coins it does not have. The sale
// screen, the command and the server rule work it out here alike. Each store's setting is kept as
// every change made, so a sale is judged by the step in force when it was made.
import type { Kysely } from 'kysely';

import { formatMoney } from '@bolusi/i18n';

import { DEFAULT_CASH_ROUNDING, type CashRoundingStep } from './constants.js';
import type { SalesDatabase } from './schema.js';

/** What a total rounds by at `step`: negative rounds down. 0 when nothing would be left to pay. */
export function cashRounding(total: number, step: number): number {
  if (step <= 0 || total <= 0) return 0;
  const rounded = Math.floor((total + step / 2) / step) * step;
  return rounded <= 0 ? 0 : rounded - total;
}

/** "−Rp 30" or "+Rp 20", as the rounding line of a total shows it. */
export function roundingText(rounding: number): string {
  return `${rounding < 0 ? '−' : '+'}${formatMoney(Math.abs(rounding))}`;
}

/** Whether `rounding` is what a total of `before` may round by at `step`: either nearest step. */
export function roundingAllowed(before: number, rounding: number, step: number): boolean {
  if (rounding === 0) return true;
  if (step <= 0 || Math.abs(rounding) * 2 > step) return false;
  const after = before + rounding;
  return after > 0 && after % step === 0;
}

/** The step in force at a store at `at` (its latest setting at or before it), else the default. */
export async function cashRoundingAt(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  storeId: string,
  at: number,
): Promise<CashRoundingStep> {
  const row = await db
    .selectFrom('salesCashRounding')
    .select('step')
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return row === undefined ? DEFAULT_CASH_ROUNDING : (Number(row.step) as CashRoundingStep);
}

/**
 * Every step in force at a store from `from` to `at`: the one at `from` and each set since. A phone
 * offline since it last synced rounds by a step it knew, as it had not heard of the change.
 */
export async function cashRoundingSince(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  storeId: string,
  from: number,
  at: number,
): Promise<readonly CashRoundingStep[]> {
  const steps = new Set<CashRoundingStep>([await cashRoundingAt(db, tenantId, storeId, from)]);
  if (from < at) {
    const rows = await db
      .selectFrom('salesCashRounding')
      .select('step')
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('setAt', '>', from)
      .where('setAt', '<=', at)
      .execute();
    for (const row of rows) steps.add(Number(row.step) as CashRoundingStep);
  }
  return [...steps];
}
