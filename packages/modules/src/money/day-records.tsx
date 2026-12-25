// Riwayat's read, shared by the phone and the PC: one day's money records, newest first, with the
// customer each is for and the methods' names, a page at a time.
import { useMemo, useState } from 'react';

import {
  BUILT_IN_CATEGORY_LISTS,
  dayStart,
  historyRecords,
  inHistory,
  seesExpected,
  type MoneyParty,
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
  readonly parties: ReadonlyMap<string, MoneyParty>;
  readonly accounts: readonly PaymentAccountRow[];
  readonly drawers: readonly DrawerRow[];
  readonly categories: MoneyCategoryLists;
}

type Rows = Omit<DayRecords, 'parties'>;
const NOBODY: ReadonlyMap<string, MoneyParty> = new Map();

/**
 * The records of the day starting at `day`, `pages` pages of them; `nonce` reads them again. The
 * records show as soon as they are read, and who each is with fills in after: another module may
 * still be waiting for the server.
 */
export function useDayRecords(day: number, pages: number, nonce: number): QueryState<DayRecords> {
  const key = `${String(day)}:${String(pages)}:${String(nonce)}`;
  const records = useMoneyQuery<Rows>((rt) => readRows(rt, day, pages), `history:${key}`);
  const rows = records.status === 'ready' ? records.data.rows : [];
  const named = useMoneyQuery(
    (rt) => (rows.length === 0 ? Promise.resolve(NOBODY) : rt.partiesOf(rows)),
    `parties:${key}:${String(rows.length)}:${rows[0]?.id ?? ''}`,
  );
  // Kept while they are read again, so a name never blinks as a new record comes in.
  const [parties, setParties] = useState(NOBODY);
  if (named.status === 'ready' && named.data !== parties) setParties(named.data);
  return useMemo(
    () =>
      records.status === 'ready' ? { ...records, data: { ...records.data, parties } } : records,
    [records, parties],
  );
}

/** The day's records, `pages` pages of them, with what names them. */
export async function readDayRecords(
  rt: MoneyRuntime,
  day: number,
  pages: number,
): Promise<DayRecords> {
  const records = await readRows(rt, day, pages);
  return { ...records, parties: await rt.partiesOf(records.rows) };
}

async function readRows(rt: MoneyRuntime, day: number, pages: number): Promise<Rows> {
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
  const [accounts, drawers, categories] = await Promise.all([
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
    accounts,
    drawers,
    categories,
  };
}
