// The PPh 21 records as of a moment: the business's setting, one person's PTKP status at a store,
// and what their payouts of a year add up to. Read by the payout rule and by the statements, so
// both work out the same month (pph21.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';
import { storeMonth } from '@bolusi/schemas';

import type { BpjsFigures } from './bpjs.js';
import { monthEnd } from './payday.js';
import {
  DEFAULT_PTKP,
  monthTax,
  NO_TAX_CONTEXT,
  NO_TAX_YEAR,
  PTKP_STATUSES,
  type PtkpStatus,
  type TaxContext,
  type TaxFigures,
  type TaxMethod,
  type TaxYearSoFar,
} from './pph21.js';
import type { PayDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<PayDatabase>;
type Scope = { readonly tenantId: string; readonly storeId: string };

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

/** Someone's PTKP status at a store as of `at`; null while an owner has set none. */
export async function ptkpAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
): Promise<PtkpStatus | null> {
  const row = await db
    .selectFrom('payTaxTerms')
    .select('ptkp')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return null;
  return PTKP_STATUSES.find((status) => status === row.ptkp) ?? DEFAULT_PTKP;
}

/**
 * What someone's payouts at a store add up to in `year`, without `month`'s (`2026-12`; null: the
 * whole year). A later month counts too: a leaver's last months may be paid newest first, and each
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
    .select(['taxGross', 'taxPension', 'pph21'])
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
  const months = rows.reduce<TaxYearSoFar>(
    (sum, row) => ({
      months: sum.months + 1,
      gross: sum.gross + Number(row.taxGross),
      pension: sum.pension + Number(row.taxPension),
      withheld: sum.withheld + Number(row.pph21),
    }),
    NO_TAX_YEAR,
  );
  return extras.reduce(
    (sum, row) => ({
      ...sum,
      gross: sum.gross + Number(row.amount),
      withheld: sum.withheld + Number(row.pph21),
    }),
    months,
  );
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

/**
 * How a THR or bonus handed over at `at` is taxed there and then: with the year settled again, once
 * its December was paid or, for someone who left (`left`), no month is still to be paid. Null when
 * a month's pay counts it, or while PPh 21 is off.
 */
export async function handedTaxAt(
  db: Db,
  scope: Scope,
  userId: string,
  at: number,
  left: boolean,
): Promise<TaxContext | null> {
  if (!(await taxOnAt(db, scope.tenantId, at))) return null;
  const year = storeMonth(at).slice(0, 4);
  if (!left && !(await yearSettled(db, scope, userId, year))) return null;
  return {
    on: true,
    ptkp: await ptkpOfYear(db, scope, userId, at, year),
    method: 'year',
    sofar: await taxYearSoFar(db, scope, userId, year, null),
  };
}

/** Whether someone's December of `year` is paid. */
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
 * THR and bonus taxed as they were handed over.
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
  return [...rows, ...extras].map((row) => row.id);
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
  };
}
