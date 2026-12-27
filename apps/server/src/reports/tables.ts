// Laporan's shared pieces: the periods a report counts, what it is counted for, and how its
// columns become a table, a column nobody may read left out.
import {
  REPORT_MAX_DAYS,
  comparedPeriod,
  monthEnd,
  monthStart,
  type ReportColumn,
  type ReportTable,
  type ReportTableId,
  type ReportTerm,
} from '@bolusi/schemas';
import type { ReportRow } from '@bolusi/schemas';

import { dayStart } from '../ai/catalog.js';
import { ApiError } from '../errors.js';

export const DAY_MS = 86_400_000;

/** One period a report counts: store days, both ends included, and their instants. */
export interface Period {
  readonly from: string;
  readonly to: string;
  readonly fromMs: number;
  readonly beforeMs: number;
}

/** The period asked and the one it is compared with (`comparedPeriod`). */
export function periodsOf(from: string, to: string): { now: Period; before: Period } {
  const fromMs = dayStart(from);
  const beforeMs = dayStart(to) + DAY_MS;
  if (Number.isNaN(fromMs) || Number.isNaN(beforeMs) || beforeMs <= fromMs) {
    throw new ApiError('VALIDATION_FAILED');
  }
  if ((beforeMs - fromMs) / DAY_MS > REPORT_MAX_DAYS) throw new ApiError('VALIDATION_FAILED');
  const compared = comparedPeriod(from, to);
  return {
    now: { from, to, fromMs, beforeMs },
    before: {
      ...compared,
      fromMs: dayStart(compared.from),
      beforeMs: dayStart(compared.to) + DAY_MS,
    },
  };
}

/**
 * The days a report covers for someone shown pay as one total: its whole months, up to today, since
 * the days around one payment would show what one person got.
 */
export function wholeMonthsOf(
  from: string,
  to: string,
  today: string,
): { from: string; to: string } {
  const end = monthEnd(to.slice(0, 7));
  return {
    from: monthStart(from.slice(0, 7)),
    to: to <= today && end > today ? today : end,
  };
}

/** What a report is counted for: the stores, the periods, and where each permission reaches. */
export interface ReportScope {
  readonly storeIds: readonly string[];
  readonly stores: ReadonlyMap<string, string>;
  readonly now: Period;
  readonly before: Period;
  /** The stores of `storeIds` where the person holds a permission. */
  readonly readable: (permission: string) => Promise<ReadonlySet<string>>;
  /** Those whose books they read as an accountant does: buy prices counted in, pay as one total. */
  readonly books: ReadonlySet<string>;
  readonly nowMs: number;
}

/** A column with its cells: one per row key, null where it is not read. */
export interface Counted {
  readonly column: ReportColumn;
  readonly now: ReadonlyMap<string, number | null>;
  /**
   * Every key the period before counted, also one with no row now (a part no longer sold, a person
   * with nothing this time): the total's figure adds up all of them.
   */
  readonly before?: ReadonlyMap<string, number | null>;
  /** The total row's cell; absent, the rows, or every key of `before`, are added up (null if any is null). */
  readonly total?: number | null;
  readonly totalBefore?: number | null;
}

/** A share in tenths of a percent, or null when there is nothing to share. */
export function permille(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null || whole === 0) return null;
  return Math.round((part * 1000) / whole);
}

export function sumOf(cells: Iterable<number | null>): number | null {
  let sum = 0;
  for (const cell of cells) {
    if (cell === null) return null;
    sum += cell;
  }
  return sum;
}

/**
 * A table from its columns: rows in the order given, columns nobody may read left out. A column
 * every one of whose cells is null is not read anywhere asked.
 */
export function tableOf(input: {
  readonly id: ReportTableId;
  readonly label: ReportColumn;
  readonly rows: readonly { key: string; label: string; term?: ReportTerm }[];
  readonly columns: readonly Counted[];
  readonly total: boolean;
  readonly snapshot?: boolean;
}): ReportTable {
  const kept = input.columns.filter((counted) =>
    input.rows.some((row) => (counted.now.get(row.key) ?? null) !== null),
  );
  const rowOf = (
    key: string,
    label: string,
    term: ReportTerm | undefined,
    cells: Counted[],
  ): ReportRow => ({
    key,
    label,
    ...(term === undefined ? {} : { term }),
    values: cells.map((c) => c.now.get(key) ?? null),
    before: cells.map((c) => (c.before === undefined ? null : (c.before.get(key) ?? null))),
  });
  const rows: ReportRow[] = input.rows.map((row) => rowOf(row.key, row.label, row.term, kept));
  const total: ReportRow | null = !input.total
    ? null
    : {
        key: '',
        label: 'Total',
        term: 'total',
        values: kept.map((c) =>
          c.total !== undefined ? c.total : sumOf(input.rows.map((r) => c.now.get(r.key) ?? null)),
        ),
        before: kept.map((c) =>
          c.before === undefined
            ? null
            : c.totalBefore !== undefined
              ? c.totalBefore
              : sumOf(c.before.values()),
        ),
      };
  return {
    id: input.id,
    columns: [input.label, ...kept.map((c) => c.column)],
    rows,
    total,
    snapshot: input.snapshot === true,
  };
}

/** Rows keyed by store, each store where the person holds `permission` read, the rest null. */
export function byStore(
  scope: ReportScope,
  readable: ReadonlySet<string>,
  rows: readonly { key: string; value: number }[],
): Map<string, number | null> {
  const values = new Map(rows.map((row) => [row.key, row.value] as const));
  return new Map(
    scope.storeIds.map((id) => [id, readable.has(id) ? (values.get(id) ?? 0) : null] as const),
  );
}
