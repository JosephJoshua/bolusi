// Tutup bulan (product-scope.md, "Laporan and Pembukuan"): from the 5th of the month after, an
// owner closes a month with the approval PIN and its Laba rugi, Neraca, Arus kas, neraca saldo and
// Pajak row stay as they were shown then. A record that reaches a closed month later changes nothing there:
// the first open month shows it as "Koreksi bulan lalu", so the months still add up to the truth.
// Months close in order and only the last closed one opens again, so the closed ones are always a
// run from the business's first month and the first open month is the one after them.
import type { ReportId, ReportRow, ReportTable } from '@bolusi/schemas';
import { monthAfter, monthEnd, monthStart, storeDayOf } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { PROFIT_ACCOUNTS } from '@bolusi/modules/money';

import { sql, type RawBuilder } from 'kysely';

import { moneyBefore } from './cashflow.js';
import { profitStores, summed } from './profit.js';
import { dayStart } from '../ai/catalog.js';
import { DAY_MS, type ReportScope } from './tables.js';

/** The reports a closed month keeps as they were. */
export const FROZEN_REPORTS = ['profit', 'balance', 'cashflow', 'accountant', 'tax'] as const;
type FrozenReport = (typeof FROZEN_REPORTS)[number];

export function isFrozen(report: ReportId): report is FrozenReport {
  return (FROZEN_REPORTS as readonly string[]).includes(report);
}

/** The figures kept for each set of stores a report can be read for: a store's id, or every store. */
export type MonthFigures = Record<string, Partial<Record<FrozenReport, ReportTable[]>>>;

/** Every store together, as kept in a closed month's figures. */
export const ALL_STORES = 'all';

export interface MonthClose {
  readonly month: string;
  readonly closedAt: number;
  readonly closedBy: string;
  readonly figures: MonthFigures;
}

/** The months closed now, oldest first. */
export async function standingCloses(db: TenantDb): Promise<MonthClose[]> {
  const rows = await db
    .selectFrom('reportMonthCloses')
    .select(['month', 'closedAt', 'closedBy', 'figures'])
    .where('reopenedAt', 'is', null)
    .orderBy('month')
    .execute();
  return rows.map((row) => ({
    month: row.month,
    closedAt: Number(row.closedAt),
    closedBy: row.closedBy,
    figures: row.figures as MonthFigures,
  }));
}

/** The first month not closed, read without the closed ones' figures. */
export async function booksOpenFrom(db: TenantDb): Promise<string> {
  const last = await db
    .selectFrom('reportMonthCloses')
    .select('month')
    .where('reopenedAt', 'is', null)
    .orderBy('month', 'desc')
    .limit(1)
    .execute();
  return firstOpenMonth(db, last);
}

/** The first month not closed: the one after the last closed, or the business's first month. */
export async function firstOpenMonth(
  db: TenantDb,
  closes: readonly Pick<MonthClose, 'month'>[],
): Promise<string> {
  const last = closes.at(-1);
  if (last !== undefined) return monthAfter(last.month);
  // The business's first month: when its first store was made.
  const first = await db
    .selectFrom('stores')
    .select((eb) => eb.fn.min('createdAt').as('at'))
    .executeTakeFirst();
  return storeDayOf(Number(first?.at ?? 0)).slice(0, 7);
}

/**
 * What a report period is for the books: a closed month's kept figures, or the first open month,
 * which carries what changed in the closed ones since. The key names the set of stores read.
 */
export function figuresKey(
  scope: ReportScope,
  asked: string | undefined,
  allStores: readonly string[],
): string | null {
  if (asked !== undefined) return asked;
  const read = new Set(scope.storeIds);
  if (allStores.length === read.size && allStores.every((id) => read.has(id))) return ALL_STORES;
  // Someone whose reports cover one store of several reads that store's own.
  return read.size === 1 ? scope.storeIds[0]! : null;
}

/**
 * Records a figure counts, by their days and by when the server took them: a figure counted while
 * months are closed takes a record in the month it reached the server for, never twice.
 */
export interface Stretch {
  readonly fromMs: number;
  readonly beforeMs: number;
  /** Only what the server took after this moment. */
  readonly after?: number;
  /** Only what the server had taken by this moment. */
  readonly upTo?: number;
}

/**
 * What Koreksi bulan lalu counts in the month after `closes`: every record dated in one of them that
 * the server took after the last closed. A later month's close already counted what came before it.
 */
export function correctedBy(closes: readonly MonthClose[], upTo?: number): Stretch | null {
  const first = closes[0];
  const last = closes.at(-1);
  if (first === undefined || last === undefined) return null;
  return {
    fromMs: dayStart(monthStart(first.month)),
    beforeMs: dayStart(monthEnd(last.month)) + DAY_MS,
    after: last.closedAt,
    ...(upTo === undefined ? {} : { upTo }),
  };
}

/**
 * When the server took the op behind a ledger line: the one that made its record, or for a reversing
 * line (`<entry>:void:<n>`, money applier.ts) the one that cancelled it. Null for a line with no op.
 */
export const lineTakenAt = sql<string | null>`(SELECT MIN(o.received_at) FROM operations o
  WHERE o.entity_id = l.entry_id AND (o.type LIKE '%voided') = (l.id LIKE '%:void:%'))`;

/** Whether what the server took at `taken` is in the stretch; with no op it was there all along. */
export function takenIn(taken: RawBuilder<string | null>, stretch: Stretch): RawBuilder<boolean> {
  return sql<boolean>`(COALESCE(${taken}, 0) > ${String(stretch.after ?? -1)}::bigint
    AND (${stretch.upTo === undefined}::boolean OR COALESCE(${taken}, 0) <= ${String(stretch.upTo ?? 0)}::bigint))`;
}

/** What the pay (Gaji) lines of Laba rugi come to in a stretch, below nothing for pay given. */
export async function payIn(
  db: TenantDb,
  storeIds: readonly string[],
  stretch: Stretch,
): Promise<number> {
  if (storeIds.length === 0) return 0;
  const accounts = [...PROFIT_ACCOUNTS].flatMap(([id, line]) => (line === 'salaries' ? [id] : []));
  let sum = 0;
  for (const table of ['moneyLines', 'moneyOwnerLines'] as const) {
    const row = await db
      // The owners' book has the same columns.
      .selectFrom(`${table as 'moneyLines'} as l`)
      .select(sql<string>`COALESCE(SUM(l.credit - l.debit), 0)`.as('amount'))
      .where('l.storeId', 'in', [...storeIds])
      .where('l.account', 'in', accounts)
      .where('l.at', '>=', String(stretch.fromMs))
      .where('l.at', '<', String(stretch.beforeMs))
      .where(takenIn(lineTakenAt, stretch))
      .executeTakeFirstOrThrow();
    sum += Number(row.amount);
  }
  return sum;
}

/** When the server first took each record, by its id. */
export async function takenAt(
  db: TenantDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('operations')
    .select((eb) => ['entityId', eb.fn.min('receivedAt').as('at')])
    .where(sql<boolean>`entity_id = ANY(${[...new Set(ids)]}::uuid[])`)
    .groupBy('entityId')
    .execute();
  return new Map(rows.map((row) => [row.entityId, Number(row.at)] as const));
}

/**
 * The tables with the period before read as a closed month kept it, not as its records say now: a
 * line only the kept month has stands here too, at nothing.
 */
export function besideKept(
  tables: readonly ReportTable[],
  kept: readonly ReportTable[],
): ReportTable[] {
  return tables.map((table) => {
    const twin = kept.find((one) => one.id === table.id);
    if (twin === undefined || !table.columns.some((column) => column.compares)) return table;
    const was = new Map(twin.rows.map((row) => [row.key, row.values] as const));
    const nothing = table.columns.slice(1).map(() => 0);
    const rows: ReportRow[] = table.rows.map((row) => ({
      ...row,
      before: was.get(row.key) ?? nothing,
    }));
    twin.rows.forEach((row, index) => {
      if (rows.some((one) => one.key === row.key)) return;
      // The kept month's own correction is in its total; a month with none has no such line.
      if (row.term === 'line.correction' || row.term === 'flow.correction') return;
      if (row.values.every((value) => value === 0 || value === null)) return;
      const earlier = new Set(twin.rows.slice(0, index).map((one) => one.key));
      const at = rows.reduce((last, one, i) => (earlier.has(one.key) ? i + 1 : last), 0);
      rows.splice(at, 0, { ...row, values: nothing, before: row.values });
    });
    return {
      ...table,
      rows,
      total:
        table.total === null
          ? null
          : { ...table.total, before: twin.total?.values ?? nothing.map(() => null) },
    };
  });
}

/**
 * Laba rugi or Arus kas for a period starting on the first open month's 1st: what the closed
 * months hold now beyond what they closed with, as one line of its own.
 */
export async function withCorrection(
  db: TenantDb,
  report: ReportId,
  tables: ReportTable[],
  scope: ReportScope,
  key: string,
  closes: readonly MonthClose[],
): Promise<ReportTable[]> {
  const first = closes[0];
  const last = closes.at(-1);
  if (first === undefined || last === undefined) return tables;
  if (report === 'profit') {
    const { ids, combined } = await profitStores(scope);
    if (ids.length === 0) return tables;
    const fromMs = dayStart(monthStart(first.month));
    const now = await summed(db, ids, combined, {
      from: monthStart(first.month),
      to: monthEnd(last.month),
      fromMs,
      beforeMs: dayStart(monthEnd(last.month)) + DAY_MS,
    });
    const live = [...now.lines.values()].reduce((sum, value) => sum + value, 0);
    const kept = closes.reduce(
      (sum, close) =>
        sum +
        (close.figures[key]?.profit?.find((table) => table.id === 'profit')?.total?.values[0] ?? 0),
      0,
    );
    const correction = live - kept;
    if (correction === 0) return tables;
    return tables.map((table) =>
      table.id !== 'profit' || table.total === null
        ? table
        : {
            ...table,
            rows: [
              ...table.rows,
              {
                key: 'correction',
                label: '',
                term: 'line.correction',
                values: [correction],
                before: [null],
              },
            ],
            total: { ...table.total, values: [(table.total.values[0] ?? 0) + correction] },
          },
    );
  }
  if (report === 'cashflow') {
    const kept = last.figures[key]?.cashflow?.find((table) => table.id === 'cashflow')?.total
      ?.values[0];
    if (kept === undefined || kept === null) return tables;
    const { ids } = await profitStores(scope);
    const live = await moneyBefore(db, ids, scope.now.fromMs);
    const correction = live - kept;
    if (correction === 0) return tables;
    return tables.map((table) => {
      if (table.id !== 'cashflow') return table;
      const rows = table.rows.map((row) =>
        row.term === 'flow.opening' ? { ...row, values: [kept] } : row,
      );
      const at = rows.findIndex((row) => row.term === 'flow.opening') + 1;
      rows.splice(at, 0, {
        key: 'flow.correction',
        label: '',
        term: 'flow.correction',
        values: [correction],
        before: [null],
      });
      return { ...table, rows };
    });
  }
  return tables;
}
