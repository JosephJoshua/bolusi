// What a store's people were set and paid at the business's other stores, of what counts once per
// person: PPh 21, BPJS and THR (product-scope.md, "Staff pay"). A store's devices hold only its own
// pay, so every pull that brings it brings this too, and the server judges and reads pay with it.
import type { TenantDb } from '@bolusi/db-server';
import { addMonths, departedBy, LEAVER_PAYABLE_MONTHS, PAY_OP } from '@bolusi/modules/pay';
import { storeMonth, type PaidElsewhere } from '@bolusi/schemas';

import { whereaboutsAt } from './departures.js';

/** Set once for a person's pay: a change to any of them elsewhere can change this store's. */
const TERMS = [
  PAY_OP.termsSet,
  PAY_OP.bpjsTermsSet,
  PAY_OP.taxTermsSet,
  PAY_OP.taxOpeningSet,
  PAY_OP.thrTermsSet,
];

/** Where any of it is recorded. */
const RECORDS = [
  'payTerms',
  'payTaxTerms',
  'payTaxOpenings',
  'payBpjsTerms',
  'payThrTerms',
  'payPayouts',
  'payExtras',
] as const;

/**
 * By person; whoever has nothing at another store is not in it. With `now`, only what a payout made
 * then may still count: this year's and the two before it, for someone paid a year after they left.
 */
export async function paidElsewhere(
  db: TenantDb,
  storeId: string,
  people: readonly string[],
  now: number | null,
): Promise<Readonly<Record<string, PaidElsewhere>>> {
  if (people.length === 0) return {};
  // Nobody is paid at two stores in most businesses, so what follows is asked of those who were.
  const setOrPaid = async (table: (typeof RECORDS)[number]): Promise<readonly string[]> =>
    (
      await db
        .selectFrom(table)
        .select('userId')
        .distinct()
        .where('userId', 'in', [...people])
        .where('storeId', '!=', storeId)
        .execute()
    ).map((row) => row.userId);
  const found: string[] = [];
  for (const table of RECORDS) found.push(...(await setOrPaid(table)));
  const shared = [...new Set(found)];
  const userIds = now === null ? shared : await payableHere(db, storeId, shared, now);
  if (userIds.length === 0) return {};

  const from = now === null ? '' : `${String(Number(storeMonth(now).slice(0, 4)) - 2)}-01`;
  const works = await db
    .selectFrom('userStores')
    .select(['userId', 'storeId'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .execute();
  const salaries = await db
    .selectFrom('payTerms')
    .select(['userId', 'storeId', 'salary'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const ptkp = await db
    .selectFrom('payTaxTerms')
    .select(['userId', 'ptkp', 'setAt'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const openings = await db
    .selectFrom('payTaxOpenings')
    .select(['userId', 'year', 'months', 'gross', 'pension', 'held', 'setAt'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .where('year', '>=', from.slice(0, 4))
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  // Those of this store too: a wage reported here counted for the pay there.
  const bpjs = await db
    .selectFrom('payBpjsTerms')
    .select(['userId', 'storeId', 'programmesJson', 'wage', 'setAt'])
    .where('userId', 'in', userIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const thr = await db
    .selectFrom('payThrTerms')
    .select(['userId', 'storeId', 'holiday', 'startDay', 'setAt'])
    .where('userId', 'in', userIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const payouts = await db
    .selectFrom('payPayouts')
    .select(['userId', 'month', 'salary', 'bpjs', 'bpjsStore', 'createdAt'])
    .select(['taxGross', 'taxPension', 'pph21'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .where('voidedAt', 'is', null)
    .where('month', '>=', from)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  const extras = await db
    .selectFrom('payExtras')
    .select(['userId', 'kind', 'amount', 'pph21', 'holidayDay', 'createdAt'])
    .where('userId', 'in', userIds)
    .where('storeId', '!=', storeId)
    .where('voidedAt', 'is', null)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();

  const one = (userId: string): PaidElsewhere => {
    const of = <T extends { readonly userId: string }>(rows: readonly T[]): T[] =>
      rows.filter((row) => row.userId === userId);
    const atStore = new Map(of(salaries).map((row) => [row.storeId, Number(row.salary)]));
    const reported = of(bpjs).map((row) => ({ ...row, setAt: Number(row.setAt) }));
    /** The wage BPJS was counted on for a month's pay made at `paidAt`. */
    const wageAt = (paidAt: number, salary: number): number => {
      const last = reported.filter((row) => row.setAt <= paidAt).at(-1);
      return last?.wage == null ? salary : Number(last.wage);
    };
    return {
      // A THR is worked out from it, also right after its holiday is first set, before the next pull.
      salary: of(works).reduce((sum, row) => sum + (atStore.get(row.storeId) ?? 0), 0),
      ptkp: of(ptkp).map((row) => ({ ptkp: row.ptkp, setAt: Number(row.setAt) })),
      bpjs: reported
        .filter((row) => row.storeId !== storeId)
        .map((row) => ({
          programmes: JSON.parse(row.programmesJson) as string[],
          wage: row.wage === null ? null : Number(row.wage),
          setAt: row.setAt,
        })),
      thr: of(thr)
        .filter((row) => row.storeId !== storeId)
        .map(({ holiday, startDay, setAt }) => ({ holiday, startDay, setAt: Number(setAt) })),
      paid: [
        ...of(payouts).map((row) => ({
          month: row.month,
          pay: true,
          wage:
            Number(row.bpjs) + Number(row.bpjsStore) > 0
              ? wageAt(Number(row.createdAt), Number(row.salary))
              : 0,
          gross: Number(row.taxGross),
          pension: Number(row.taxPension),
          held: Number(row.pph21),
        })),
        ...of(extras)
          .filter((row) => row.pph21 !== null && storeMonth(Number(row.createdAt)) >= from)
          .map((row) => ({
            month: storeMonth(Number(row.createdAt)),
            pay: false,
            wage: 0,
            gross: Number(row.amount),
            pension: 0,
            held: Number(row.pph21),
          })),
      ].filter((row) => row.wage > 0 || row.gross > 0),
      openings: of(openings).map((row) => ({
        year: row.year,
        months: row.months,
        gross: Number(row.gross),
        pension: Number(row.pension),
        held: Number(row.held),
        setAt: Number(row.setAt),
      })),
      thrDays: of(extras).flatMap((row) =>
        row.kind === 'thr' && row.holidayDay !== null ? [row.holidayDay] : [],
      ),
    };
  };
  return Object.fromEntries(
    userIds.map((userId) => [userId, one(userId)] as const).filter(([, found]) => says(found)),
  );
}

/** Without whoever left the store too long ago for it to pay them another month: none of its business. */
async function payableHere(
  db: TenantDb,
  storeId: string,
  userIds: readonly string[],
  now: number,
): Promise<readonly string[]> {
  const where = await whereaboutsAt(db, storeId, userIds);
  const since = addMonths(storeMonth(now), -LEAVER_PAYABLE_MONTHS);
  return userIds.filter((userId) => {
    const left = departedBy(where.get(userId) ?? {}, now);
    return left === null || left.lastDay.slice(0, 7) >= since;
  });
}

/** Whether there is anything in it that changes what this store pays. */
function says({ salary, ...lists }: PaidElsewhere): boolean {
  return salary > 0 || Object.values(lists).some((list) => list.length > 0);
}

/** Whether any of it changed after `knew`, the last this store's device heard of it. */
export async function paidElsewhereSince(
  db: TenantDb,
  storeId: string,
  userId: string,
  knew: number,
): Promise<boolean> {
  const records = [
    ...(await db
      .selectFrom('payPayouts')
      .select('id')
      .where('userId', '=', userId)
      .where('storeId', '!=', storeId)
      .execute()),
    ...(await db
      .selectFrom('payExtras')
      .select('id')
      .where('userId', '=', userId)
      .where('storeId', '!=', storeId)
      .execute()),
  ].map((row) => row.id);
  const changed = await db
    .selectFrom('operations')
    .select('id')
    .where('storeId', '!=', storeId)
    .where('receivedAt', '>', String(knew))
    .where((eb) =>
      eb.or([
        eb.and([eb('entityId', '=', userId), eb('type', 'in', TERMS)]),
        ...(records.length === 0 ? [] : [eb('entityId', 'in', records)]),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  if (changed !== undefined) return true;
  // Starting or stopping at another store changes the salary a THR is worked out from.
  const where = (await whereaboutsAt(db, storeId, [userId])).get(userId);
  return (where?.excused ?? []).some(({ from, to }) => from > knew || (to ?? 0) > knew);
}

/** `paidElsewhere` as the pay queries ask it, one person at a time, read once each. */
export function paidElsewhereReader(
  db: TenantDb,
  storeId: string | null,
): (userId: string) => Promise<PaidElsewhere | null> {
  const read = new Map<string, Promise<PaidElsewhere | null>>();
  return (userId) => {
    if (storeId === null) return Promise.resolve(null);
    const held =
      read.get(userId) ??
      paidElsewhere(db, storeId, [userId], null).then((found) => found[userId] ?? null);
    read.set(userId, held);
    return held;
  };
}
