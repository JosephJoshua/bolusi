// "Pesanan", shared by the phone and the PC: the store's quotes, the open ones first, searched by
// number, buyer or item; one opened shows its lines and what became of it, prints or goes to the
// buyer by WhatsApp, is taken into the cart to be sold, or is withdrawn. Screens only draw it.
import { DomainError } from '@bolusi/core';
import { formatDayInText, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import { useState } from 'react';

import {
  useActionRunner,
  useLiveQuery,
  type LiveSource,
  useShopSynonyms,
  type ActionRunner,
  type DocumentPrinter,
  type QueryState,
  type ReceiptPrinter,
} from '../screen-kit/index.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { DAY_MS, MAX_DISCOUNT_REASON, SALES_PERMISSION } from './constants.js';
import { useBankAccounts } from '../money/bank-account-form.js';
import type { DownPaymentFor } from './customer-deposit.js';
import { takesPayments } from './customer-owed.js';
import { tsales, type SalesKey } from './i18n.js';
import { quoteDocument, quoteMessage, type QuotePaper } from './quote-document.js';
import { quoteAllows, quoteLive } from './machine.js';
import type { QuoteDetail, QuoteRow, QuoteStatus } from './quotes.js';
import { usePaperOutput } from './paper-output.js';
import { shortText } from './pick-stock.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** The list's filter: what still waits for the buyer, what was sold, or everything. */
export type QuoteFilter = 'active' | 'sold' | 'all';

export const QUOTE_FILTERS: readonly QuoteFilter[] = ['active', 'sold', 'all'];

/** Still to be dealt with: waiting for the buyer, or past its last day with their DP on it. */
function quoteWaits(row: Pick<QuoteRow, 'status' | 'downPaid'>): boolean {
  return quoteLive(row.status) || (row.status === 'expired' && row.downPaid > 0);
}

function inFilter(row: QuoteRow, filter: QuoteFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'sold') return row.status === 'sold';
  return quoteWaits(row);
}

/** How quotes are searched: number, buyer, item names are not on the row, amount. */
export const QUOTE_ROWS: RowsHow<QuoteRow, object> = {
  id: (row) => row.id,
  document: (row) => ({
    text: [row.customerName, row.writtenByName ?? ''],
    numbers: [String(row.total), row.customerPhone ?? ''],
    codes: [row.quoteNumber, row.saleNumber ?? ''],
  }),
  value: (row, column) => (column === 'total' ? row.total : row.writtenAt),
};

export interface Quotes {
  readonly query: QueryState<readonly QuoteRow[]>;
  readonly filter: QuoteFilter;
  readonly setFilter: (filter: QuoteFilter) => void;
  /** How many each filter holds, for its chip. */
  readonly counts: Readonly<Record<QuoteFilter, number>>;
  readonly search: string;
  readonly setSearch: (text: string) => void;
  /** The filter's rows, what waits for the counter then newest first, or best match first while a search is typed. */
  readonly rows: readonly QuoteRow[];
  /** The filter's rows, unsearched: the PC table searches and sorts them itself. */
  readonly inFilter: readonly QuoteRow[];
  readonly retry: () => void;
}

export function useQuotes(now: () => number): Quotes {
  const [nonce, setNonce] = useState(0);
  const [filter, setFilter] = useState<QuoteFilter>('active');
  const [search, setSearch] = useState('');
  const synonyms = useShopSynonyms();
  const query = useSalesQuery(
    async (rt) => (await rt.query('quotes', { now: now() })).rows,
    `quotes:${String(nonce)}`,
  );
  const all = query.status === 'ready' ? query.data : [];
  const fits = all.filter((row) => inFilter(row, filter));
  // What waits for the counter stands first among those still open.
  const filtered =
    filter === 'active'
      ? [...fits.filter(waitsForStore), ...fits.filter((row) => !waitsForStore(row))]
      : fits;
  return {
    query,
    filter,
    setFilter,
    counts: {
      active: all.filter((row) => inFilter(row, 'active')).length,
      sold: all.filter((row) => inFilter(row, 'sold')).length,
      all: all.length,
    },
    search,
    setSearch,
    inFilter: filtered,
    rows: viewRows(filtered, everyRow(tableView({}, { text: search })), QUOTE_ROWS, synonyms).rows,
    retry: () => setNonce((n) => n + 1),
  };
}

/**
 * What waits for the counter in Pesanan: an order from a customer's link not taken up yet, and a
 * quote the customer agreed to. The count on Jual.
 */
export function ordersWaiting(rows: readonly QuoteRow[]): number {
  return rows.filter(waitsForStore).length;
}

const NO_SOURCE: LiveSource = { subscribe: () => () => undefined };

/** `ordersWaiting`, kept live, for whoever sells here; 0 for anyone else or without selling. */
export function useOrdersWaiting(runtime: SalesRuntime | null, now: () => number): number {
  const sells = runtime !== null && runtime.hasPermission(SALES_PERMISSION.sell);
  const state = useLiveQuery<LiveSource, number>(
    runtime ?? NO_SOURCE,
    async () =>
      runtime === null || !sells
        ? 0
        : ordersWaiting((await runtime.query('quotes', { now: now() })).rows),
    `ordersWaiting:${sells ? 'on' : 'off'}`,
  );
  return state.status === 'ready' ? state.data : 0;
}

export function quoteFilterLabel(filter: QuoteFilter): string {
  return tsales(`sales.quotes.filter.${filter}` as SalesKey);
}

/** What became of a quote, in a word. */
export function quoteStatusLabel(status: QuoteStatus): string {
  return tsales(`sales.quote.status.${status}` as SalesKey);
}

/** The one sign a listed quote carries: past its last day, or withdrawn. */
export function quoteFlag(
  status: QuoteStatus,
): { readonly text: string; readonly tone: 'warning' | 'danger' } | null {
  if (status === 'expired') return { text: quoteStatusLabel(status), tone: 'warning' };
  if (status === 'cancelled') return { text: quoteStatusLabel(status), tone: 'danger' };
  return null;
}

/** An order from a customer's link not taken up yet, or a quote they agreed to: the counter's move. */
function waitsForStore(row: Pick<QuoteRow, 'origin' | 'status'>): boolean {
  return (row.origin === 'link' && row.status === 'open') || row.status === 'agreed';
}

/** A phone row's one sign: a new order, the customer's yes, or what became of the quote. */
export function quoteRowFlag(row: Pick<QuoteRow, 'origin' | 'status'>): {
  readonly text: string;
  readonly tone: 'text' | 'warning' | 'danger';
} | null {
  if (!waitsForStore(row)) return quoteFlag(row.status);
  return {
    text: tsales(row.status === 'agreed' ? 'sales.quote.agreedByCustomer' : 'sales.quote.fromLink'),
    tone: 'text',
  };
}

/** What sets a listed quote apart: a new order from the buyer's link, their agreeing, its DP. */
export function quoteMarks(
  row: Pick<QuoteRow, 'origin' | 'agreedAt' | 'status' | 'downPaid'>,
): { readonly kind: 'link' | 'agreed' | 'downPaid'; readonly text: string }[] {
  const live = quoteLive(row.status);
  return [
    ...(row.origin === 'link' && row.status === 'open'
      ? [{ kind: 'link' as const, text: tsales('sales.quote.fromLink') }]
      : []),
    ...(live && row.agreedAt !== null
      ? [{ kind: 'agreed' as const, text: tsales('sales.quote.agreedByCustomer') }]
      : []),
    ...(row.downPaid > 0
      ? [
          {
            kind: 'downPaid' as const,
            text: tsales('sales.downPayment.mark', { amount: formatMoney(row.downPaid) }),
          },
        ]
      : []),
  ];
}

/** Who wrote an opened quote and when; an order from the buyer's link says so. */
export function quoteWrittenLine(
  quote: Pick<QuoteDetail, 'origin' | 'writtenByName' | 'writtenAt'>,
): string {
  const date = formatDayInText(quote.writtenAt);
  if (quote.origin === 'link') return tsales('sales.quote.orderedByLink', { date });
  return quote.writtenByName === null
    ? tsales('sales.quote.written', { date })
    : tsales('sales.quote.writtenBy', { name: quote.writtenByName, date });
}

/** An opened quote's lines about the buyer's side: their agreeing, and how the goods go to them. */
export function quoteBuyerLines(
  quote: Pick<QuoteDetail, 'status' | 'delivery' | 'agreedAt'>,
): string[] {
  return [
    ...(quote.agreedAt === null
      ? []
      : [tsales('sales.quote.agreedOn', { date: formatDayInText(quote.agreedAt) })]),
    ...(quote.delivery === 'pickup'
      ? [tsales('sales.quote.orderPickup')]
      : quote.delivery === 'delivery' && quoteShipping(quote) === null
        ? [tsales('sales.quote.orderDelivery')]
        : []),
  ];
}

/** The ongkir still to add when the buyer wants it delivered, in the warning colour; null otherwise. */
export function quoteShipping(quote: Pick<QuoteDetail, 'status' | 'delivery'>): string | null {
  return quote.delivery === 'delivery' && quoteLive(quote.status)
    ? tsales('sales.quote.cartDelivery')
    : null;
}

/** A row's second line: its DP, how many pieces, and until when its prices hold or its sale. */
export function quoteRowDetail(row: QuoteRow): string {
  return [
    ...quoteMarks(row)
      .filter((mark) => mark.kind === 'downPaid')
      .map((mark) => mark.text),
    tsales('sales.history.pieces', { count: row.pieces }),
    row.status === 'sold' && row.saleNumber !== null
      ? tsales('sales.quote.soldAs', { number: keepCodeWhole(row.saleNumber) })
      : tsales('sales.quote.validUntil', { date: formatDayInText(row.validUntil) }),
  ].join(' · ');
}

/**
 * What a quote still waiting asks for and this store cannot give now ("Stok tinggal 5, kurang 7"); null while
 * there is enough, for a Jasa, and once the quote is sold or closed.
 */
export function quoteShort(
  quote: Pick<QuoteDetail, 'status' | 'lines'>,
  line: QuoteDetail['lines'][number],
): string | null {
  if (!quoteLive(quote.status) || line.onHand === null) return null;
  // The same item may be quoted on more than one line.
  const wanted = quote.lines.reduce(
    (sum, one) => sum + (one.itemId === line.itemId ? one.qty : 0),
    0,
  );
  return line.onHand >= wanted ? null : shortText(line.onHand, wanted);
}

/** "1 barang kurang stok" beside the step that sells it; null when the store has it all. */
export function quoteShortItems(quote: Pick<QuoteDetail, 'status' | 'lines'>): string | null {
  const short = new Set(
    quote.lines.filter((line) => quoteShort(quote, line) !== null).map((line) => line.itemId),
  );
  return short.size === 0 ? null : tsales('sales.quote.shortItems', { count: short.size });
}

/** "Batalkan penawaran", or "Batalkan pesanan" for what the buyer ordered from their link. */
export function quoteCancelLabel(quote: Pick<QuoteDetail, 'origin'> | null): string {
  return tsales(quote?.origin === 'link' ? 'sales.quote.cancelOrder' : 'sales.quote.cancel');
}

/** What cancelling does: its prices end, and a DP on it becomes Titipan. */
export function quoteCancelWhat(quote: Pick<QuoteDetail, 'origin' | 'downPaid'>): string {
  return [
    tsales(quote.origin === 'link' ? 'sales.quote.cancelOrderWhat' : 'sales.quote.cancelWhat'),
    ...(quote.downPaid === 0
      ? []
      : [tsales('sales.downPayment.cancelWhat', { amount: formatMoney(quote.downPaid) })]),
  ].join(' ');
}

/** The validity choices the save step offers, in days. */
export const QUOTE_DAY_CHOICES = [3, 7, 14, 30] as const;

/** The end of the store day `days` from now: a quote holds through its last day. */
export function quoteValidUntil(now: number, days: number): number {
  return storeDayBounds(now + days * DAY_MS).end - 1;
}

export interface QuoteView {
  readonly query: QueryState<QuoteDetail | null>;
  readonly quote: QuoteDetail | null;
  readonly retry: () => void;
  /** The cart may take it to be sold: it still holds and nothing was sold from it. */
  readonly canSell: boolean;
  readonly canCancel: boolean;
  /** "Terima DP" on it: what is still to pay; null when none may be taken. */
  readonly downPayment: DownPaymentFor | null;
  readonly canPrint: boolean;
  readonly printing: boolean;
  readonly print: () => void;
  /** The message for the buyer and their WhatsApp number. Null until read. */
  readonly message: { readonly text: string; readonly number: string | null } | null;
  /** The quote as a PDF for the buyer; null where this device makes none. */
  readonly pdf: {
    readonly label: string;
    readonly busy: boolean;
    readonly make: () => void;
  } | null;
  /** Why the last print did not go out. */
  readonly problem: string | null;
  /** What was done, where no toast can say it. */
  readonly note: string | null;
  readonly say: (note: string) => void;
  readonly cancelReason: string;
  readonly setCancelReason: (reason: string) => void;
  /** "Batalkan penawaran" with the reason typed. */
  readonly cancel: () => Promise<boolean>;
  readonly runner: ActionRunner;
}

export function useQuoteView(
  quoteId: string | null,
  now: () => number,
  printer: ReceiptPrinter | null,
  documents: DocumentPrinter | null,
): QuoteView {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [nonce, setNonce] = useState(0);
  const query = useSalesQuery(
    async (rt): Promise<QuoteDetail | null> => {
      if (quoteId === null) return null;
      const quote = (await rt.query('quote', { quoteId, now: now() })).rows[0];
      if (quote === undefined) throw new DomainError('ENTITY_NOT_FOUND', { entityId: quoteId });
      return quote;
    },
    `quote:${quoteId ?? ''}:${String(nonce)}`,
  );
  const quote = query.status === 'ready' ? query.data : null;
  const output = usePaperOutput(`quote:${quoteId ?? ''}`, printer, documents);
  const [cancelReason, setCancelReason] = useState('');
  const { say } = output;
  const payTo = useBankAccounts();
  const paper: QuotePaper | null = quote === null ? null : { ...quote, payTo };
  const waits = quote !== null && quoteWaits(quote);
  const sells = runtime.hasPermission(SALES_PERMISSION.sell);
  return {
    query,
    quote,
    retry: () => setNonce((n) => n + 1),
    canSell: waits && sells,
    canCancel: waits && quoteAllows('cancel', quote) && sells,
    // Money is left with the store only by someone it can reach (deposit-document.ts).
    downPayment:
      quote !== null &&
      quoteLive(quote.status) &&
      quote.customerPhone !== null &&
      quote.total > quote.downPaid &&
      sells &&
      takesPayments(runtime.hasPermission)
        ? {
            quoteId: quote.id,
            quoteNumber: quote.quoteNumber,
            open: quote.total - quote.downPaid,
          }
        : null,
    canPrint: documents !== null,
    printing: output.page === 'quote',
    print: () => {
      if (paper === null) return;
      output.printPage('quote', (header) => quoteDocument(paper, header), {
        done: tsales('sales.quote.printed'),
        failed: tsales('sales.quote.printFailed'),
      });
    },
    pdf:
      output.pdf === null
        ? null
        : {
            label: tsales(`sales.pdf.quote.${output.pdf.goes}`),
            busy: output.page === 'quotePdf',
            make: () => {
              if (paper === null) return;
              output.pdf?.make('quotePdf', (header) => quoteDocument(paper, header));
            },
          },
    message:
      paper === null
        ? null
        : {
            text: quoteMessage(paper, output.store.name),
            number: whatsAppNumber(paper.customerPhone),
          },
    problem: output.problem,
    note: output.note,
    say,
    cancelReason,
    setCancelReason: (reason) => setCancelReason(reason.slice(0, MAX_DISCOUNT_REASON)),
    cancel: async () => {
      if (quote === null || cancelReason.trim() === '') return false;
      const done = await runner.run(() =>
        runtime.run('cancelQuote', { quoteId: quote.id, reason: cancelReason.trim() }),
      );
      if (done === undefined) return false;
      setCancelReason('');
      say(
        tsales(
          quote.origin === 'link'
            ? 'sales.quote.cancelledOrderToast'
            : 'sales.quote.cancelledToast',
          { number: keepCodeWhole(quote.quoteNumber) },
        ),
      );
      return true;
    },
    runner,
  };
}

/**
 * The line over a cart made from a quote: its prices still hold until its last day, or no longer
 * (past it, withdrawn, sold once already) and the cart is at the list.
 */
export function quoteCartLine(quote: {
  readonly detail: QuoteDetail | null;
  readonly holds: boolean;
  /** An item the cart has more of than quoted: the rest is at the list price now. */
  readonly over: { readonly name: string; readonly qty: number } | null;
  /** Let go for the usual prices: the sale closes the quote all the same. */
  readonly usual: boolean;
}): { readonly message: string; readonly variant: 'info' | 'warning' } | null {
  const detail = quote.detail;
  if (detail === null) return null;
  if (quote.usual) {
    return {
      message: tsales('sales.quote.usual', { number: keepCodeWhole(detail.quoteNumber) }),
      variant: 'info',
    };
  }
  if (quote.holds && quote.over !== null) {
    return {
      message: tsales('sales.quote.overQuoted', { name: quote.over.name, count: quote.over.qty }),
      variant: 'warning',
    };
  }
  if (quote.holds) {
    const until = tsales('sales.quote.holdsUntil', { date: formatDayInText(detail.validUntil) });
    const shipping = quoteShipping(detail);
    return shipping === null
      ? { message: until, variant: 'info' }
      : { message: `${shipping} ${until}`, variant: 'warning' };
  }
  const why =
    detail.cancelledAt !== null
      ? 'sales.quote.withdrawn'
      : detail.saleId !== null
        ? 'sales.quote.soldAlready'
        : 'sales.quote.lapsed';
  return { message: tsales(why), variant: 'warning' };
}
