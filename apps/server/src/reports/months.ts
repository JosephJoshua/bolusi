// Tutup bulan (product-scope.md, "Laporan and Pembukuan"): from the 5th of the month after, an
// owner closes a month with the approval PIN and its Laba rugi, Neraca, Arus kas and neraca saldo
// stay as they were shown then. A record that reaches a closed month later changes nothing there:
// the first open month shows it as "Koreksi bulan lalu", so the months still add up to the truth.
// Months close in order and only the last closed one opens again, so the closed ones are always a
// run from the business's first month and the first open month is the one after them.
import type { MonthRefusal, ReportId, ReportTable } from '@bolusi/schemas';
import { MONTH_CLOSE_DAY } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';

import { moneyBefore } from './cashflow.js';
import { profitStores, summed } from './profit.js';
import { storeDay } from '../ai/ask.js';
import { dayStart } from '../ai/catalog.js';
import { DAY_MS, type ReportScope } from './tables.js';

/** The reports a closed month keeps as they were. */
export const FROZEN_REPORTS = ['profit', 'balance', 'cashflow', 'accountant'] as const;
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

/** "2026-11" → "2026-11-01". */
export function monthStart(month: string): string {
  return `${month}-01`;
}

/** "2026-11" → "2026-11-30". */
export function monthEnd(month: string): string {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year!, number!, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

/** The month after, "2026-12" → "2027-01". */
export function monthAfter(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return number === 12
    ? `${String(year! + 1)}-01`
    : `${String(year)}-${String(number! + 1).padStart(2, '0')}`;
}

/** The month a period is, when it is one whole calendar month; else null. */
export function wholeMonth(from: string, to: string): string | null {
  const month = from.slice(0, 7);
  return from === monthStart(month) && to === monthEnd(month) ? month : null;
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

/** The first month not closed: the one after the last closed, or the business's first month. */
export async function firstOpenMonth(db: TenantDb, closes: readonly MonthClose[]): Promise<string> {
  const last = closes.at(-1);
  if (last !== undefined) return monthAfter(last.month);
  // The business's first month: when its first store was made.
  const first = await db
    .selectFrom('stores')
    .select((eb) => eb.fn.min('createdAt').as('at'))
    .executeTakeFirst();
  return storeDay(Number(first?.at ?? 0)).slice(0, 7);
}

/**
 * Whether the month can be closed or opened now, as the rules stand, leaving out who asks: closed
 * from the 5th of the month after, in order, and only the last closed opened again.
 */
export function monthRule(
  month: string,
  closes: readonly MonthClose[],
  firstOpen: string,
  today: string,
): { readonly can: 'close' | 'reopen' } | { readonly cannot: MonthRefusal } {
  const closed = closes.some((close) => close.month === month);
  if (closed) {
    return closes.at(-1)!.month === month ? { can: 'reopen' } : { cannot: 'laterClosed' };
  }
  if (today < `${monthAfter(month)}-${String(MONTH_CLOSE_DAY).padStart(2, '0')}`) {
    return { cannot: 'tooEarly' };
  }
  return month === firstOpen ? { can: 'close' } : { cannot: 'earlierOpen' };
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
  return allStores.length === read.size && allStores.every((id) => read.has(id))
    ? ALL_STORES
    : null;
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
