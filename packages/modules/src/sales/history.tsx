// Riwayat penjualan, shared by the phone and the PC: the store's sales one store day at a time,
// newest first, searched by number, customer, item, seller or amount, and downloaded as a sheet.
import { formatDate, formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { dayStart } from '../money/kas.js';
import { shiftDay } from '../money/day-records.js';
import { useMoneyQuery } from '../money/runtime.js';
import { useShopSynonyms, type QueryState } from '../screen-kit/index.js';
import { listDownload, type ListDownload } from '../screen-kit/sheet.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { tsales } from './i18n.js';
import type { DaySaleRow } from './queries.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { useSalesQuery } from './runtime.js';
import { salesSheet } from './sheets.js';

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
  /** "Unduh Excel" of the rows the search lets through; null until the day is read. */
  readonly download: (rows: () => readonly DaySaleRow[]) => ListDownload | null;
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
    dayLabel: isToday ? tsales('sales.history.today') : formatDate(day),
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
    download: (rows) =>
      query.status === 'ready'
        ? listDownload(salesSheet(`${tsales('sales.history.title')} · ${formatDate(day)}`), () =>
            Promise.resolve(rows()),
          )
        : null,
    retry: () => setNonce((n) => n + 1),
  };
}

/** The phone's search over a day: the whole day, best match first while a search is typed. */
export function useSearchedSales(all: readonly DaySaleRow[], text: string): readonly DaySaleRow[] {
  const synonyms = useShopSynonyms();
  return viewRows(all, everyRow(tableView({}, { text })), SALE_ROWS, synonyms).rows;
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
      text: tsales('sales.return.badge', { amount: formatMoney(row.returned) }),
      tone: 'warning',
      kind: 'returned',
    };
  }
  return null;
}

/** A row's second line: when, who bought, and what. */
export function saleRowDetail(row: DaySaleRow, time: string): string {
  return [
    time,
    row.customerName ?? tsales('sales.customers.anyone'),
    tsales('sales.history.pieces', { count: row.pieces }),
  ].join(' · ');
}

/** What a sale was, short: its first item, and how many more. */
export function saleItemsLine(row: DaySaleRow): string {
  const [first = '', ...rest] = row.itemNames;
  return rest.length === 0
    ? first
    : tsales('sales.history.andMore', { name: first, count: rest.length });
}

/** Who sold and to whom, labelled: the line under a sale's title. */
export function saleWhoLine(sale: {
  readonly sellerName: string | null;
  readonly customerName: string | null;
}): string {
  return [
    sale.sellerName === null ? null : `${tsales('sales.receipt.seller')}: ${sale.sellerName}`,
    `${tsales('sales.receipt.customer')}: ${sale.customerName ?? tsales('sales.customers.anyone')}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** A sale found by its receipt number on another day than the one shown. */
export interface SaleByNumber {
  readonly id: string;
  readonly saleNumber: string;
  readonly soldAt: number;
}

const SALE_NUMBER = /^J-[A-Z0-9-]+$/i;

/**
 * A receipt number typed in the search that is not among the day's sales, looked up on every day:
 * how a customer with no name on the sale is found for a warranty or a return. Null otherwise.
 */
export function useSaleByNumber(text: string, all: readonly DaySaleRow[]): SaleByNumber | null {
  const wanted = text.trim().toUpperCase();
  const looks = SALE_NUMBER.test(wanted) && !all.some((row) => row.saleNumber === wanted);
  const query = useSalesQuery(
    async (rt) =>
      looks ? ((await rt.query('saleByNumber', { saleNumber: wanted })).rows[0] ?? null) : null,
    `saleByNumber:${looks ? wanted : ''}`,
  );
  if (!looks || query.status !== 'ready' || query.data === null) return null;
  return { id: query.data.id, saleNumber: wanted, soldAt: query.data.soldAt };
}
