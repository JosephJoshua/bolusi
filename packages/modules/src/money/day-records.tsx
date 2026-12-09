// Riwayat's read, shared by the phone and the PC: one day's money records, newest first, with the
// customer each is for and the methods' names, a page at a time.
import {
  BUILT_IN_CATEGORY_LISTS,
  dayStart,
  historyRecords,
  inHistory,
  seesExpected,
} from './kas.js';
import type { MoneyKey } from './i18n.js';
import type { DrawerRow, MoneyCategoryLists, MoneyEntryRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, type MoneyRuntime } from './runtime.js';
import type { QueryState } from '../screen-kit/index.js';

/** The most `moneyEntries` returns at once: a day rarely needs a second page. */
const PAGE = 500;

/** Enough pages for any real day, for a table that searches, sorts and pages the whole day. */
export const WHOLE_DAY = 20;

const DAY_MS = 86_400_000;

/** The start of the store day `days` days from the one `day` falls in (store days have no DST). */
export function shiftDay(day: number, days: number): number {
  return dayStart(dayStart(day) + days * DAY_MS);
}

/** Riwayat with nothing in it: today may still get some, a past day is done. */
export function historyEmptyKey(day: number, today: number): MoneyKey {
  return day >= today ? 'money.history.none' : 'money.history.noneDay';
}

export interface DayRecords {
  readonly rows: readonly MoneyEntryRow[];
  /** More records than the pages read so far. */
  readonly more: boolean;
  readonly customers: ReadonlyMap<string, string>;
  readonly accounts: readonly PaymentAccountRow[];
  readonly drawers: readonly DrawerRow[];
  readonly categories: MoneyCategoryLists;
}

/** The records of the day starting at `day`, `pages` pages of them; `nonce` reads them again. */
export function useDayRecords(day: number, pages: number, nonce: number): QueryState<DayRecords> {
  return useMoneyQuery<DayRecords>(
    (rt) => readDayRecords(rt, day, pages),
    `history:${String(day)}:${String(pages)}:${String(nonce)}`,
  );
}

/** The day's records, `pages` pages of them, with what names them. */
export async function readDayRecords(
  rt: MoneyRuntime,
  day: number,
  pages: number,
): Promise<DayRecords> {
  const rows: MoneyEntryRow[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < pages; page += 1) {
    const result = await rt.query('moneyEntries', {
      from: day,
      to: shiftDay(day, 1),
      limit: PAGE,
      ...(cursor === undefined || cursor === null ? {} : { cursor }),
    });
    rows.push(...result.rows.filter(inHistory));
    cursor = result.nextCursor;
    if (cursor === null) break;
  }
  const [customers, accounts, drawers, categories] = await Promise.all([
    rt.customersOf(
      rows
        .filter((row) => row.documentKind !== null && row.documentId !== null)
        .map((row) => ({ kind: row.documentKind!, id: row.documentId! })),
    ),
    // Method names; someone who cannot take payments reads the records without them.
    rt
      .query('paymentAccounts', { includeInactive: true })
      .then((result) => result.rows)
      .catch(() => [] as PaymentAccountRow[]),
    rt
      .query('drawers', { includeInactive: true })
      .then((result) => result.rows)
      .catch(() => [] as DrawerRow[]),
    rt.query('moneyCategories', {}).then((result) => result.rows[0] ?? BUILT_IN_CATEGORY_LISTS),
  ]);
  return {
    rows: historyRecords(
      rows,
      seesExpected(
        (id) => rt.hasPermission(id),
        (id) => rt.limitOf(id),
      ),
    ),
    more: cursor !== null && cursor !== undefined,
    customers,
    accounts,
    drawers,
    categories,
  };
}
