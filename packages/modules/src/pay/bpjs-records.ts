// The BPJS records as of a moment: the business's setting and one person's programmes at a store.
// Read by the payout rule and by the statements, so both work out the same month (bpjs.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';
import type { StaffAway } from '@bolusi/schemas';

import {
  BPJS_PROGRAMMES,
  bpjsFigures,
  type BpjsFigures,
  type BpjsProgramme,
  type BpjsRates,
  type BpjsSetting,
  type BpjsTerms,
  NO_BPJS,
} from './bpjs.js';
import { lastSet, monthElsewhere, type PersonScope } from './elsewhere.js';
import { awayAllMonth, monthEnd } from './payday.js';
import type { PayDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<PayDatabase>;

/** The business's BPJS setting in force at `at`: off until the main owner first turns it on. */
export async function bpjsSettingAt(
  db: Db,
  tenantId: string,
  at: number,
): Promise<BpjsSetting & { readonly rates?: BpjsRates }> {
  const row = await db
    .selectFrom('payBpjsSettings')
    .select(['enabled', 'ratesJson'])
    .where('tenantId', '=', tenantId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return { on: false };
  const rates = JSON.parse(row.ratesJson) as BpjsRates;
  return Number(row.enabled) === 1 ? { on: true, rates } : { on: false, rates };
}

/** Someone's BPJS as of `at`, last set at whichever store; null while an owner has set none. */
export async function bpjsTermsAt(
  db: Db,
  scope: PersonScope,
  userId: string,
  at: number,
): Promise<BpjsTerms | null> {
  const row = await db
    .selectFrom('payBpjsTerms')
    .select(['programmesJson', 'wage', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  const last = lastSet(
    row === undefined
      ? null
      : {
          programmes: JSON.parse(row.programmesJson) as string[],
          wage: row.wage === null ? null : Number(row.wage),
          setAt: Number(row.setAt),
        },
    (await scope.paidElsewhere(userId))?.bpjs,
    at,
  );
  if (last === null) return null;
  return {
    programmes: BPJS_PROGRAMMES.filter((one: BpjsProgramme) => last.programmes.includes(one)),
    wage: last.wage,
  };
}

/** The salary set for someone at a store as of `at` (0 while none is set). */
export async function salaryAt(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  at: number,
): Promise<number> {
  const row = await db
    .selectFrom('payTerms')
    .select('salary')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return row === undefined ? 0 : Number(row.salary);
}

/**
 * The salaries a month may be paid at, the usual one first: the one in force when the month ended
 * (a salary counts from when it is set), then today's when it was changed since, for an owner who
 * was only putting it right. Someone whose pay was first set later has today's. Empty while none is
 * set.
 */
export async function monthSalaries(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  userId: string,
  month: string,
): Promise<readonly number[]> {
  const set = await db
    .selectFrom('payTerms')
    .select(['salary', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const now = set[0];
  if (now === undefined) return [];
  const then = set.find((row) => Number(row.setAt) < monthEnd(month)) ?? now;
  return [...new Set([Number(then.salary), Number(now.salary)])];
}

/** One salary a month may be paid at, and the BPJS on it. */
export interface MonthPay {
  readonly salary: number;
  readonly bpjs: BpjsFigures;
}

/** No salary, for someone who left: no BPJS comes with it either. */
export const NO_MONTH_PAY: MonthPay = { salary: 0, bpjs: NO_BPJS };

/**
 * What `month` may be paid at, read at `at`, the usual first (`monthSalaries`). Someone away from the
 * store all month earned no salary in it: only commission, a bonus or a kasbon is settled. Nor does
 * someone who left before an owner ever set their salary. Empty while there is still one to set.
 */
export async function monthPays(
  db: Db,
  scope: PersonScope,
  userId: string,
  { month, at, away }: { month: string; at: number; away: readonly StaffAway[] | undefined },
): Promise<readonly MonthPay[]> {
  if (awayAllMonth(away, month)) return [NO_MONTH_PAY];
  const salaries = await monthSalaries(db, scope, userId, month);
  if (salaries.length === 0) {
    return (away ?? []).some(({ to }) => to === null) ? [NO_MONTH_PAY] : [];
  }
  return Promise.all(
    salaries.map(async (salary) => ({
      salary,
      bpjs: await bpjsMonthAt(db, scope, userId, { month, at, salary }),
    })),
  );
}

/**
 * Someone's BPJS for `month` paid at `at`: the shares on the wage reported, else on `salary`, less
 * what another store already paid for it.
 */
export async function bpjsMonthAt(
  db: Db,
  scope: PersonScope,
  userId: string,
  { month, at, salary }: { month: string; at: number; salary: number },
): Promise<BpjsFigures> {
  const setting = await bpjsSettingAt(db, scope.tenantId, at);
  if (!setting.on) return bpjsFigures(setting, null, 0);
  const { wage } = monthElsewhere((await scope.paidElsewhere(userId)) ?? undefined, month);
  return bpjsFigures(setting, await bpjsTermsAt(db, scope, userId, at), salary, wage);
}
