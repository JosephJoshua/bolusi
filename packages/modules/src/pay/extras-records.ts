// The THR and bonus records as of a moment: someone's THR terms, the holidays they were paid for,
// and what their next payout takes with it. Read by the rules, the commands and the queries, so all
// of them work out the same payout (thr.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';
import { storeDayOf } from '@bolusi/schemas';

import { salaryAt } from './bpjs-records.js';
import type { PayScope } from './commission.js';
import { lastSet, type PersonScope } from './elsewhere.js';
import type { Departed } from './payday.js';
import type { PayDatabase } from './schema.js';
import {
  extrasFor,
  THR_HOLIDAYS,
  thrDue,
  type PayoutExtras,
  type ThrDue,
  type ThrHoliday,
  type ThrTerms,
} from './thr.js';

type Db = ReadonlyProjectionDb<PayDatabase>;
type Scope = PersonScope;

export function holidayOf(value: string): ThrHoliday {
  return THR_HOLIDAYS.find((one) => one === value) ?? 'natal';
}

/**
 * Someone's THR terms as of `at`, last set at whichever store, and when they were first set; null
 * while none are.
 */
export async function thrTermsAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
): Promise<{ readonly terms: ThrTerms; readonly firstSetAt: number } | null> {
  const rows = await db
    .selectFrom('payThrTerms')
    .select(['holiday', 'startDay', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const elsewhere = ((await scope.paidElsewhere(userId))?.thr ?? []).filter(
    ({ setAt }) => setAt <= at,
  );
  const own = rows.map((row) => ({ ...row, setAt: Number(row.setAt) }));
  const last = lastSet(own[0] ?? null, elsewhere, at);
  if (last === null) return null;
  return {
    terms: { holiday: holidayOf(last.holiday), startDay: last.startDay },
    firstSetAt: Math.min(...[...own, ...elsewhere].map(({ setAt }) => setAt)),
  };
}

/** The salary someone's THR is worked out from as of `at`: what every store they work at pays. */
export async function thrSalaryAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
): Promise<number> {
  const elsewhere = (await scope.paidElsewhere(userId))?.salary ?? 0;
  return elsewhere + (await salaryAt(db, scope, userId, at));
}

/** The THR standing for someone at a store: their ids and the holidays they were for. */
export async function standingThr(
  db: Db,
  scope: PayScope,
  userId: string,
): Promise<readonly { readonly id: string; readonly holidayDay: string }[]> {
  const rows = await db
    .selectFrom('payExtras')
    .select(['id', 'holidayDay'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('kind', '=', 'thr')
    .where('voidedAt', 'is', null)
    .execute();
  return rows.map((row) => ({ id: row.id, holidayDay: row.holidayDay ?? '' }));
}

/**
 * The next THR someone is to be paid as of `at` (thr.ts `thrDue`). The store someone moved to pays
 * theirs, not the one they left.
 */
export async function thrDueAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  departed: Departed | null = null,
): Promise<ThrDue | null> {
  if (departed?.elsewhere === true) return null;
  const set = await thrTermsAt(db, scope, userId, at);
  if (set === null) return null;
  const elsewhere = await scope.paidElsewhere(userId);
  return thrDue({
    terms: set.terms,
    since: storeDayOf(set.firstSetAt),
    salary: await salaryAt(db, scope, userId, at),
    salaryElsewhere: elsewhere?.salary ?? 0,
    today: storeDayOf(at),
    paidFor: [
      ...(await standingThr(db, scope, userId)).map((row) => row.holidayDay),
      ...(elsewhere?.thrDays ?? []),
    ],
    lastDay: departed?.lastDay ?? null,
  });
}

/** Each THR and bonus a standing payout settled, with that payout's id. */
export async function settledExtras(
  db: Db,
  scope: PayScope,
  userId: string,
): Promise<ReadonlyMap<string, string>> {
  const payouts = await db
    .selectFrom('payPayouts')
    .select(['id', 'extrasJson'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .where('extrasJson', '!=', '[]')
    .execute();
  return new Map(
    payouts.flatMap((row) =>
      (JSON.parse(row.extrasJson) as string[]).map((id) => [id, row.id] as const),
    ),
  );
}

/** What a payout for `month` made at `at` takes with it (thr.ts `extrasFor`). */
export async function openExtras(
  db: Db,
  scope: PayScope,
  userId: string,
  at: number,
  month: string,
): Promise<PayoutExtras> {
  const settled = await settledExtras(db, scope, userId);
  const rows = await db
    .selectFrom('payExtras')
    .select(['id', 'amount', 'account', 'createdAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    // Taxed as it was handed over: no month's pay has anything left to do for it.
    .where('pph21', 'is', null)
    .where('createdAt', '<=', at)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return extrasFor(
    month,
    rows
      .filter((row) => !settled.has(row.id))
      .map((row) => ({
        ...row,
        amount: Number(row.amount),
        createdAt: Number(row.createdAt),
      })),
  );
}
