// The PPh 21 records as of a moment: the business's setting, one person's PTKP status at a store,
// and what their payouts of a year add up to. Read by the payout rule and by the statements, so
// both work out the same month (pph21.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';
import { storeMonth } from '@bolusi/schemas';

import type { BpjsFigures } from './bpjs.js';
import { lastSet, monthElsewhere, type PersonScope } from './elsewhere.js';
import { monthEnd } from './payday.js';
import {
  DEFAULT_PTKP,
  monthTax,
  NO_TAX_CONTEXT,
  NO_TAX_YEAR,
  PTKP_STATUSES,
  type PtkpStatus,
  type TaxContext,
  type TaxedBefore,
  type TaxFigures,
  type TaxMethod,
  openingMonths,
  type TaxOpening,
  type TaxYearSoFar,
} from './pph21.js';
import type { PayDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<PayDatabase>;
type Scope = PersonScope;

/** Whether the business holds PPh 21 back at `at`: off until the main owner first turns it on. */
export async function taxOnAt(db: Db, tenantId: string, at: number): Promise<boolean> {
  const row = await db
    .selectFrom('payTaxSettings')
    .select('enabled')
    .where('tenantId', '=', tenantId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return row !== undefined && Number(row.enabled) === 1;
}

/**
 * The PTKP status a payout of `year` read at `at` counts: the one that stood as the year ended, so a
 * status set for the new year leaves December's settlement alone. One first set later counts too.
 */
export async function ptkpOfYear(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  year: string,
): Promise<PtkpStatus | null> {
  const ended = monthEnd(`${year}-12`) - 1;
  return (
    (at > ended ? await ptkpAt(db, scope, userId, ended) : null) ??
    (await ptkpAt(db, scope, userId, at))
  );
}

/** Someone's PTKP status as of `at`, last set at whichever store; null while an owner has set none. */
export async function ptkpAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
): Promise<PtkpStatus | null> {
  const row = await db
    .selectFrom('payTaxTerms')
    .select(['ptkp', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  const last = lastSet(
    row === undefined ? null : { ptkp: row.ptkp, setAt: Number(row.setAt) },
    (await scope.paidElsewhere(userId))?.ptkp,
    at,
  );
  if (last === null) return null;
  return PTKP_STATUSES.find((status) => status === last.ptkp) ?? DEFAULT_PTKP;
}

/**
 * What someone's payouts at every store add up to in `year`, without this store's for `month` (`2026-12`;
 * null: the whole year). A later month counts too: a leaver's last months may be paid newest first, and each
 * settles the year on what the others already held back. Only months paid with PPh 21 counted are
 * in, and the THR and bonus taxed as they were handed over; none that was cancelled.
 */
export async function taxYearSoFar(
  db: Db,
  scope: Scope,
  userId: string,
  year: string,
  month: string | null,
): Promise<TaxYearSoFar> {
  let query = db
    .selectFrom('payPayouts')
    .select(['month', 'taxGross', 'taxPension', 'pph21'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('month', '>=', `${year}-01`)
    .where('month', '<=', `${year}-12`)
    .where('voidedAt', 'is', null)
    .where('taxGross', '>', 0);
  if (month !== null) query = query.where('month', '!=', month);
  const rows = await query.execute();
  const extras = await taxedExtras(db, scope, userId, year)
    .select(['amount', 'pph21'])
    .where('voidedAt', 'is', null)
    .execute();
  const elsewhere = ((await scope.paidElsewhere(userId))?.paid ?? []).filter(
    (row) => row.month.startsWith(`${year}-`) && row.gross > 0,
  );
  const taxed = [
    ...rows.map((row) => ({
      month: row.month,
      gross: Number(row.taxGross),
      pension: Number(row.taxPension),
      held: Number(row.pph21),
    })),
    ...extras.map((row) => ({
      month: null,
      gross: Number(row.amount),
      pension: 0,
      held: Number(row.pph21),
    })),
    ...elsewhere.map((row) => ({ ...row, month: row.pay ? row.month : null })),
  ];
  const paid = new Set([...taxed.flatMap((row) => row.month ?? []), ...(month ? [month] : [])]);
  const opening = await taxOpeningOf(db, scope, userId, year);
  if (opening !== null) {
    taxed.push(...openingMonths(year, opening).filter((row) => !paid.has(row.month)));
  }
  // A month two stores paid is one month; the one being paid counts itself.
  const months = new Set(taxed.flatMap((row) => row.month ?? []));
  if (month !== null) months.delete(month);
  return taxed.reduce(
    (sum, row) => ({
      ...sum,
      gross: sum.gross + row.gross,
      pension: sum.pension + row.pension,
      withheld: sum.withheld + row.held,
    }),
    { ...NO_TAX_YEAR, months: months.size },
  );
}

/** What an owner last entered as earned in `year` before PPh 21 was counted, at any store. */
export async function taxOpeningOf(
  db: Db,
  scope: Scope,
  userId: string,
  year: string,
): Promise<TaxOpening | null> {
  const row = await db
    .selectFrom('payTaxOpenings')
    .select(['months', 'gross', 'pension', 'held', 'setAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('year', '=', year)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  const last = lastSet(
    row === undefined
      ? null
      : {
          year,
          months: Number(row.months),
          gross: Number(row.gross),
          pension: Number(row.pension),
          held: Number(row.held),
          setAt: Number(row.setAt),
        },
    (await scope.paidElsewhere(userId))?.openings.filter((opening) => opening.year === year),
    Infinity,
  );
  if (last === null || last.months === 0) return null;
  const { months, gross, pension, held } = last;
  return { months, gross, pension, held };
}

/** Someone's THR and bonus handed over in `year` with their PPh 21 held back. */
function taxedExtras(db: Db, scope: Scope, userId: string, year: string) {
  return db
    .selectFrom('payExtras')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('pph21', 'is not', null)
    .where('createdAt', '>=', monthEnd(`${String(Number(year) - 1)}-12`))
    .where('createdAt', '<', monthEnd(`${year}-12`));
}

/** What was already taxed of someone's `month`: elsewhere, and here as it was handed over. */
async function taxedBefore(
  db: Db,
  scope: Scope,
  userId: string,
  month: string,
  /** Count what this store paid for the month too: something more is handed over after it. */
  paidHere: boolean,
): Promise<TaxedBefore> {
  const { gross, held } = monthElsewhere((await scope.paidElsewhere(userId)) ?? undefined, month);
  const extras = await taxedExtras(db, scope, userId, month.slice(0, 4))
    .select(['amount', 'pph21', 'createdAt'])
    .where('voidedAt', 'is', null)
    .execute();
  const payouts = paidHere
    ? await db
        .selectFrom('payPayouts')
        .select(['taxGross', 'pph21'])
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .where('userId', '=', userId)
        .where('month', '=', month)
        .where('voidedAt', 'is', null)
        .execute()
    : [];
  return [
    ...extras
      .filter((row) => storeMonth(Number(row.createdAt)) === month)
      .map((row) => ({ gross: Number(row.amount), held: Number(row.pph21) })),
    ...payouts.map((row) => ({ gross: Number(row.taxGross), held: Number(row.pph21) })),
  ].reduce((sum, one) => ({ gross: sum.gross + one.gross, held: sum.held + one.held }), {
    gross,
    held,
  });
}

/** Someone no longer paid here each month: gone, or paid by another store now. */
export type Gone = 'left' | 'moved';

/**
 * How a THR or bonus handed over at `at` is taxed there and then: with the year settled again, once
 * its December was paid or, for someone who left, no month is still to be paid; by the month's TER
 * rate for someone another store pays now. Null when a month's pay here counts it, or while PPh 21
 * is off.
 */
export async function handedTaxAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  gone: Gone | null,
): Promise<TaxContext | null> {
  if (!(await taxOnAt(db, scope.tenantId, at))) return null;
  const month = storeMonth(at);
  const year = month.slice(0, 4);
  const settled =
    (await yearSettled(db, scope, userId, year)) ||
    (gone === 'moved' && (await settledElsewhere(scope, userId, year)));
  if (!settled && gone === null) return null;
  const ptkp = await ptkpOfYear(db, scope, userId, at, year);
  if (!settled && gone === 'moved') {
    const before = await taxedBefore(db, scope, userId, month, true);
    return { on: true, ptkp, method: 'ter', sofar: NO_TAX_YEAR, before };
  }
  return {
    on: true,
    ptkp,
    method: 'year',
    sofar: await taxYearSoFar(db, scope, userId, year, null),
  };
}

/** Whether another store paid someone's December of `year`, which settled the whole year. */
export async function settledElsewhere(
  scope: Scope,
  userId: string,
  year: string,
): Promise<boolean> {
  const paid = (await scope.paidElsewhere(userId))?.paid ?? [];
  return paid.some((row) => row.pay && row.month === `${year}-12`);
}

/** Whether someone's December of `year` is paid here. */
export async function yearSettled(
  db: Db,
  scope: Scope,
  userId: string,
  year: string,
): Promise<boolean> {
  const december = await db
    .selectFrom('payPayouts')
    .select('id')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('month', '=', `${year}-12`)
    .where('voidedAt', 'is', null)
    .executeTakeFirst();
  return december !== undefined;
}

/**
 * The records that settle someone's `year`, cancelled ones too: the payouts for its months, and the
 * THR and bonus taxed as they were handed over, and what was entered as earned before them.
 */
export async function yearRecords(
  db: Db,
  scope: Scope,
  userId: string,
  year: string,
): Promise<readonly string[]> {
  const rows = await db
    .selectFrom('payPayouts')
    .select('id')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('month', '>=', `${year}-01`)
    .where('month', '<=', `${year}-12`)
    .execute();
  const extras = await taxedExtras(db, scope, userId, year).select('id').execute();
  const openings = await db
    .selectFrom('payTaxOpenings')
    .select('id')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('year', '=', year)
    .execute();
  return [...rows, ...extras, ...openings].map((row) => row.id);
}

/**
 * Someone's PPh 21 for `month`, paid at `at`: nothing while the business has it off. `pay` is the
 * month's salary and commission, `bpjs` their BPJS and `held` the worker's share held back.
 */
export async function taxMonthAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  month: {
    readonly month: string;
    readonly method: TaxMethod;
    readonly pay: number;
    readonly bpjs: BpjsFigures;
    readonly held: number;
  },
): Promise<TaxFigures> {
  const context = await taxContextAt(db, scope, userId, at, month.month, month.method);
  return monthTax(context, month.pay, month.bpjs, month.held);
}

/** Someone's PPh 21 context for `month` as of `at`; `NO_TAX_CONTEXT` while it is off. */
export async function taxContextAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  month: string,
  method: TaxMethod,
): Promise<TaxContext> {
  if (!(await taxOnAt(db, scope.tenantId, at))) return NO_TAX_CONTEXT;
  return {
    on: true,
    ptkp: await ptkpOfYear(db, scope, userId, at, month.slice(0, 4)),
    method,
    sofar: await taxYearSoFar(db, scope, userId, month.slice(0, 4), month),
    ...(method === 'ter' ? { before: await taxedBefore(db, scope, userId, month, false) } : {}),
  };
}
