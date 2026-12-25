// Riwayat penjualan, shared by the phone and the PC: the store's sales one store day at a time,
// newest first, searched by number, customer, item, seller or amount, and downloaded as a sheet.
import { formatDay, formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';

import { dayStart } from '../money/kas.js';
import { shiftDay } from '../money/day-records.js';
import { useMoneyQuery } from '../money/runtime.js';
import { useShopSynonyms, type QueryState } from '../screen-kit/index.js';
import { listDownload, type ListDownload } from '../screen-kit/sheet.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { tsales } from './i18n.js';
import type { DaySaleRow } from './queries.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { salesSheet } from './sheets.js';
import { paperDate } from '../screen-kit/paper-dates.js';

export interface DaySales {
  readonly rows: readonly DaySaleRow[];
  /** The day had more sales than one read holds. */
  readonly more: boolean;
}

export interface SalesDay {
  /** The start of the store day shown. */
  readonly day: number;
  readonly isToday: boolean;
  /** "Hari ini", or the day's date. */
  readonly dayLabel: string;
  readonly previous: () => void;
  /** Null on today: there is no later day yet. */
  readonly next: (() => void) | null;
  readonly toToday: () => void;
  readonly query: QueryState<DaySales>;
  /** What each sale still owes on bon, by sale id; empty for someone who may not read Kas. */
  readonly owed: ReadonlyMap<string, number>;
  /** The day's sales, newest first; empty until read. */
  readonly all: readonly DaySaleRow[];
  /** The day's count and takings ("3 penjualan · Rp 450.000"); null until read or when empty. */
  readonly summary: string | null;
  /** What an empty day says: today may still sell, a past day is done. */
  readonly emptyTitle: string;
  /** "Unduh Excel" of the listed rows, named for the day or for every day; null until read. */
  readonly download: (rows: () => readonly DaySaleRow[], allDays: boolean) => ListDownload | null;
  readonly retry: () => void;
}

/** How a day's sales are searched (number, customer, seller, item, amount) and sorted. */
export const SALE_ROWS: RowsHow<DaySaleRow, object> = {
  id: (row) => row.id,
  document: (row) => ({
    text: [row.customerName ?? '', row.sellerName ?? '', ...row.itemNames],
    numbers: [String(row.total)],
    codes: [row.saleNumber],
  }),
  value: (row, column) =>
    column === 'total' ? row.total : column === 'pieces' ? row.pieces : row.soldAt,
};

/** A sale to show from another place, named by a record of its own day or a later one. */
export interface SaleToOpen {
  readonly saleId: string;
  /** When what named it happened (a payment, a commission); 0 where only the sale is known. */
  readonly soldAt: number;
}

/**
 * Riwayat on the day the sale was made: what named it may be a payment days later, so the day is
 * read off the sale itself, and `onDay` told once it is known.
 */
export function useDayOfSale(
  open: SaleToOpen | null | undefined,
  onDay: (day: number) => void,
): void {
  const runtime = useSalesRuntime();
  const tell = useRef(onDay);
  tell.current = onDay;
  const saleId = open?.saleId ?? null;
  useEffect(() => {
    if (saleId === null) return;
    let current = true;
    runtime
      .query('sale', { saleId })
      .then(({ rows }) => {
        if (current && rows[0] !== undefined) tell.current(dayStart(rows[0].soldAt));
      })
      // The sale itself says why it cannot be read.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [runtime, saleId]);
}

/** The day `open` starts on until the sale's own is known; null for today. */
export function firstDayOf(open: SaleToOpen): number | null {
  return open.soldAt === 0 ? null : dayStart(open.soldAt);
}

/** The day is kept by the caller (`chosen`, null for today) so it outlives an opened sale. */
export function useSalesDay(
  now: () => number,
  chosen: number | null,
  onDay: (day: number | null) => void,
): SalesDay {
  const [nonce, setNonce] = useState(0);
  const today = dayStart(now());
  const day = chosen === null ? today : Math.min(chosen, today);
  const query = useSalesQuery<DaySales>(
    (rt) =>
      rt
        .query('daySales', { from: day, to: shiftDay(day, 1) })
        .then((page) => ({ rows: page.rows, more: page.nextCursor !== null })),
    `daySales:${String(day)}:${String(nonce)}`,
  );
  const balances = useMoneyQuery(
    (rt) =>
      rt
        .query('openBalances', {})
        .then(
          (page) =>
            new Map(
              page.rows
                .filter((row) => row.documentKind === SALES_DOCUMENT_KIND && row.balance > 0)
                .map((row) => [row.documentId, row.balance]),
            ) as ReadonlyMap<string, number>,
        )
        // A seller who may not read Kas sees no bon sign rather than an error.
        .catch(() => new Map<string, number>()),
    'openBalances:sales',
  );
  const isToday = day >= today;
  const goTo = (next: number): void => onDay(next >= today ? null : next);
  return {
    day,
    isToday,
    dayLabel: isToday ? tsales('sales.history.today') : formatDay(day, today),
    previous: () => goTo(shiftDay(day, -1)),
    next: isToday ? null : () => goTo(shiftDay(day, 1)),
    toToday: () => onDay(null),
    query,
    owed: balances.status === 'ready' ? balances.data : new Map(),
    all: query.status === 'ready' ? query.data.rows : [],
    summary:
      query.status === 'ready' && query.data.rows.some((row) => !row.cancelled)
        ? tsales('sales.history.summary', {
            count: query.data.rows.filter((row) => !row.cancelled).length,
            amount: formatMoney(
              query.data.rows.reduce(
                (sum, row) => sum + (row.cancelled ? 0 : row.total - row.returned),
                0,
              ),
            ),
          })
        : null,
    emptyTitle: tsales(isToday ? 'sales.history.noneToday' : 'sales.history.noneDay'),
    download: (rows, allDays) =>
      query.status === 'ready'
        ? listDownload(
            salesSheet(
              `${tsales('sales.history.title')} · ${allDays ? tsales('sales.history.allDays') : paperDate(day)}`,
            ),
            () => Promise.resolve(rows()),
          )
        : null,
    retry: () => setNonce((n) => n + 1),
  };
}

export interface SaleFlag {
  readonly text: string;
  readonly tone: 'danger' | 'warning';
  readonly kind: 'cancelled' | 'bon' | 'returned';
}

/** The one sign a listed sale carries: cancelled, still owing on bon, or partly returned. */
export function saleFlag(row: DaySaleRow, owed: number): SaleFlag | null {
  if (row.cancelled)
    return { text: tsales('sales.cancel.badge'), tone: 'danger', kind: 'cancelled' };
  if (owed > 0) {
    return {
      text: tsales('sales.history.bonOwed', { amount: formatMoney(owed) }),
      tone: 'warning',
      kind: 'bon',
    };
  }
  if (row.returned > 0) {
    return {
      text: tsales(row.exchanged ? 'sales.exchange.badge' : 'sales.return.badge', {
        amount: formatMoney(row.returned),
      }),
      tone: 'warning',
      kind: 'returned',
    };
  }
  return null;
}

/** A row's second line: when, who bought, and what. */
export function saleRowDetail(row: DaySaleRow, time: string): string {
  return joinFactsWhole([
    time,
    row.customerName ?? tsales('sales.customers.anyone'),
    tsales('sales.history.pieces', { count: row.pieces }),
  ]);
}

/** What a sale was, short: its first item, and how many more. */
export function saleItemsLine(row: DaySaleRow): string {
  const [first = '', ...rest] = row.itemNames;
  return rest.length === 0
    ? first
    : tsales('sales.history.andMore', { name: first, count: rest.length });
}

/** Who sold and to whom, labelled, each on a line of its own under a sale's title. */
export function saleWhoLines(sale: {
  readonly sellerName: string | null;
  readonly customerName: string | null;
}): readonly string[] {
  return [
    ...(sale.sellerName === null ? [] : [`${tsales('sales.receipt.seller')}: ${sale.sellerName}`]),
    `${tsales('sales.receipt.customer')}: ${sale.customerName ?? tsales('sales.customers.anyone')}`,
  ];
}

/** A single letter says nothing yet: the day stays until there are two. */
const SEARCH_FROM = 2;

export interface SalesSearch {
  /** Something is typed: the list holds every day's sales that fit, not the day's. */
  readonly on: boolean;
  /** Newest first: the day's sales, or what the search found. */
  readonly rows: readonly DaySaleRow[];
  /** More fit than one search lists. */
  readonly more: boolean;
  /** The answer to what is typed now is still being read. */
  readonly busy: boolean;
}

/**
 * Riwayat's search: the store's sales on any day by item, buyer, receipt number or total, so a
 * customer who comes back without a receipt is found without stepping through the days. The day
 * shown is searched by its cashiers too.
 */
export function useSalesSearch(day: SalesDay, text: string): SalesSearch {
  const synonyms = useShopSynonyms();
  const wanted = text.trim();
  const on = wanted.length >= SEARCH_FROM;
  // Until the next answer the last one stays, so the list does not blink at every letter; `of`
  // says which words it answers.
  const query = useSalesQuery<DaySales & { readonly of: string }>(
    async (rt) => {
      if (!on) return { rows: [], more: false, of: '' };
      const page = await rt.query('findSales', { text: wanted });
      return { rows: page.rows, more: page.nextCursor !== null, of: wanted };
    },
    `findSales:${on ? wanted : ''}`,
  );
  const found = query.status === 'ready' ? query.data : null;
  return useMemo(() => {
    if (!on) return { on, rows: day.all, more: false, busy: false };
    const here = viewRows(
      day.all,
      everyRow(tableView({}, { text: wanted })),
      SALE_ROWS,
      synonyms,
    ).rows;
    const listed = new Set(here.map((row) => row.id));
    const rows = [...here, ...(found?.rows ?? []).filter((row) => !listed.has(row.id))].sort(
      (a, b) => b.soldAt - a.soldAt || b.id.localeCompare(a.id),
    );
    return { on, rows, more: found?.more ?? false, busy: found?.of !== wanted };
  }, [on, wanted, day.all, found, synonyms]);
}
