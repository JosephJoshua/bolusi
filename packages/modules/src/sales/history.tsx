// Riwayat penjualan, shared by the phone and the PC: the store's sales one store day at a time,
// newest first, searched by number, customer, item, seller or amount, and downloaded as a sheet.
import {
  formatDay,
  formatDayInText,
  formatMoney,
  formatNumber,
  joinFactsWhole,
} from '@bolusi/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';

import { dayStart } from '../money/kas.js';
import { shiftDay } from '../screen-kit/days.js';
import { useMoneyQuery } from '../money/runtime.js';
import { useShopSynonyms, type QueryState } from '../screen-kit/index.js';
import { listDownload, type ListDownload } from '../screen-kit/sheet.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { tsales } from './i18n.js';
import { rowTime, type DayReturnRow, type DaySaleRow } from './queries.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { salesSheet } from './sheets.js';
import type { SaleReceipt } from './receipt-actions.js';
import { paperDate } from '../screen-kit/paper-dates.js';

export interface DaySales {
  readonly rows: readonly DaySaleRow[];
  /** There were more sales than one read holds. */
  readonly more: boolean;
}

/** A day's sales, and what came back that day, whenever it was sold. */
export interface SalesOfDay extends DaySales {
  readonly returns: readonly DayReturnRow[];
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
  /** Straight to a day, and the last one there is. */
  readonly toDay: (day: number) => void;
  readonly today: number;
  readonly query: QueryState<SalesOfDay>;
  /** What each sale still owes on bon, by sale id; empty for someone who may not read Kas. */
  readonly owed: ReadonlyMap<string, number>;
  /**
   * The day's sales and what came back that day of earlier ones, newest first; empty until read. A
   * return of the day's own sale is said on that sale.
   */
  readonly all: readonly DaySaleRow[];
  /**
   * The day's count and takings ("3 penjualan · Rp 450.000"), with what came back that day and what
   * is left on a second line when anything did; null until read or when nothing was sold or brought back.
   */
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
    column === 'total' ? rowAmount(row) : column === 'pieces' ? row.pieces : rowTime(row),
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

/** A sale's total; what came back of an earlier sale takes off. */
export function rowAmount(row: DaySaleRow): number {
  return row.back === undefined ? row.total : -row.back.amount;
}

/** A day's rows: its sales, and the returns of sales from before it. */
export function dayRows(day: Pick<SalesOfDay, 'rows' | 'returns'>, from: number): DaySaleRow[] {
  return [...day.rows, ...day.returns.filter((row) => row.soldAt < from)].sort(
    (a, b) => rowTime(b) - rowTime(a) || b.id.localeCompare(a.id),
  );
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
  const query = useSalesQuery<SalesOfDay>(
    async (rt) => {
      const range = { from: day, to: shiftDay(day, 1) };
      const [page, returns] = await Promise.all([
        rt.query('daySales', range),
        rt.query('dayReturns', range),
      ]);
      return {
        rows: page.rows,
        more: page.nextCursor !== null,
        returns: returns.rows,
      };
    },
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
  const read = query.status === 'ready' ? query.data : null;
  const all = useMemo(() => (read === null ? [] : dayRows(read, day)), [read, day]);
  const isToday = day >= today;
  const goTo = (next: number): void => onDay(next >= today ? null : next);
  return {
    day,
    isToday,
    dayLabel: isToday ? tsales('sales.history.today') : formatDay(day, today),
    previous: () => goTo(shiftDay(day, -1)),
    next: isToday ? null : () => goTo(shiftDay(day, 1)),
    toToday: () => onDay(null),
    toDay: goTo,
    today,
    query,
    owed: balances.status === 'ready' ? balances.data : new Map(),
    all,
    summary: query.status === 'ready' ? daySummary(query.data) : null,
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

/**
 * A day's takings as Laporan counts them: its sales as sold, less what came back that day, whenever
 * it was sold. A later return never changes a past day.
 */
export function daySummary({ rows, returns }: Pick<SalesOfDay, 'rows' | 'returns'>): string | null {
  const returned = returns.reduce((sum, row) => sum + row.back.amount, 0);
  const standing = rows.filter((row) => !row.cancelled);
  const sold = standing.reduce((sum, row) => sum + row.total, 0);
  // Swapped goods never came back as money: the day says so beside its returns.
  const swaps = returns.filter((row) => row.exchanged).length;
  const back = tsales(
    swaps === 0
      ? 'sales.return.badge'
      : swaps === returns.length
        ? 'sales.exchange.badge'
        : 'sales.history.returnsAndSwaps',
    { amount: formatMoney(returned) },
  );
  const lines = [
    ...(standing.length === 0
      ? []
      : [
          tsales('sales.history.summary', {
            count: standing.length,
            amount: formatMoney(sold),
          }),
        ]),
    ...(returned === 0
      ? []
      : [
          // With nothing sold, what came back says it all.
          standing.length === 0
            ? back
            : tsales('sales.history.returnsLeft', {
                returned: back,
                amount: signedMoney(sold - returned),
              }),
        ]),
  ];
  return lines.length === 0 ? null : lines.join('\n');
}

/** A day that gave back more than it sold is below zero. */
function signedMoney(amount: number): string {
  return amount < 0 ? `\u2212${formatMoney(-amount)}` : formatMoney(amount);
}

export interface SaleFlag {
  readonly text: string;
  readonly tone: 'danger' | 'warning';
  readonly kind: 'cancelled' | 'bon' | 'returned';
}

/** What came back of a sale: "Retur Rp 45.000", or "Ditukar …" when all of it was swapped. */
export function returnedFlag(row: Pick<DaySaleRow, 'returned' | 'exchanged'>): SaleFlag | null {
  if (row.returned === 0) return null;
  return {
    text: tsales(row.exchanged ? 'sales.exchange.badge' : 'sales.return.badge', {
      amount: formatMoney(row.returned),
    }),
    tone: 'warning',
    kind: 'returned',
  };
}

/** The signs a listed row carries: cancelled; or what came back of it, then what it still owes. */
export function saleFlags(row: DaySaleRow, owed: number): readonly SaleFlag[] {
  if (row.back !== undefined) {
    return [
      {
        text: tsales(row.exchanged ? 'sales.history.exchangedOf' : 'sales.history.returnedOf', {
          date: formatDayInText(row.soldAt, row.back.at),
        }),
        tone: 'warning',
        kind: 'returned',
      },
    ];
  }
  if (row.cancelled) {
    return [{ text: tsales('sales.cancel.badge'), tone: 'danger', kind: 'cancelled' }];
  }
  const returned = returnedFlag(row);
  return [
    ...(returned === null ? [] : [returned]),
    ...(owed > 0
      ? [
          {
            text: tsales('sales.history.bonOwed', { amount: formatMoney(owed) }),
            tone: 'warning',
            kind: 'bon',
          } as const,
        ]
      : []),
  ];
}

/** The same for a phone's row, each on a line of its own. */
export function saleFlagLine(
  row: DaySaleRow,
  owed: number,
): { readonly text: string; readonly tone: SaleFlag['tone'] } | null {
  const flags = saleFlags(row, owed);
  const [first] = flags;
  return first === undefined
    ? null
    : { text: flags.map((flag) => flag.text).join('\n'), tone: first.tone };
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
export function saleItemsLine(row: Pick<DaySaleRow, 'itemNames'>): string {
  const [first = '', ...rest] = row.itemNames;
  return rest.length === 0
    ? first
    : tsales('sales.history.andMore', { name: first, count: rest.length });
}

/** What came back off an opened sale, said under its total as the list's badge says it. */
export function returnedLine(
  returns: readonly { readonly amount: number; readonly exchange: unknown }[],
): string | null {
  if (returns.length === 0) return null;
  return tsales(
    returns.some((row) => row.exchange !== null) ? 'sales.exchange.badge' : 'sales.return.badge',
    { amount: formatMoney(returns.reduce((sum, row) => sum + row.amount, 0)) },
  );
}

/** Who sold and, where the sale names one, to whom, labelled, each on a line of its own under a sale's title. */
export function saleWhoLines(sale: {
  readonly sellerName: string | null;
  readonly customerName: string | null;
}): readonly string[] {
  return [
    ...(sale.sellerName === null ? [] : [`${tsales('sales.receipt.seller')}: ${sale.sellerName}`]),
    ...(sale.customerName === null
      ? []
      : [`${tsales('sales.receipt.customer')}: ${sale.customerName}`]),
  ];
}

/** "Dilayani: Dina", and what the cashier took off the order they sent, under who took the money. */
export function servedLines(served: SaleReceipt['served']): readonly string[] {
  if (served === null) return [];
  return [
    ...(served.byName === null ? [] : [`${tsales('sales.counterOrder.served')}: ${served.byName}`]),
    ...(served.takenOff.length === 0
      ? []
      : [
          `${tsales('sales.counterOrder.takenOff')}: ${served.takenOff
            .map(({ name, qty }) => `${formatNumber(qty)} ${name}`)
            .join(', ')}`,
        ]),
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
/** Opens the sale whose number was scanned off its receipt; false when no sale here has it. */
export function useSaleByNumber(
  onSale: (saleId: string, soldAt: number) => void,
): (code: string) => Promise<boolean> {
  const runtime = useSalesRuntime();
  return async (code) => {
    const number = code.trim().toUpperCase();
    if (number === '' || number.length > 30) return false;
    // The whole number comes first; part of one is for the search.
    const [sale] = await runtime
      .query('salesByNumber', { text: number, limit: 1 })
      .then((page) => page.rows)
      .catch(() => []);
    if (sale?.saleNumber !== number) return false;
    onSale(sale.id, sale.soldAt);
    return true;
  };
}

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
      // A search finds sales; what came back is said on its sale.
      day.all.filter((row) => row.back === undefined),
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
