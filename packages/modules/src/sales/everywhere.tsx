// What Jual offers the one search: a sale by its receipt number (J-...) or a part of it, opened in
// Riwayat penjualan, and a quote or an order from a customer's link (P-...), opened in Pesanan. The
// chat finds a sale to send by its number, its customer or what was sold, too.
import { formatDay, formatMoney, joinFactsWhole } from '@bolusi/i18n';

import { byNumber, type SearchHit, type SearchSource } from '../screen-kit/everywhere.js';
import { plainNumber } from '../shared/record-number.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import { quoteStatusLabel } from './quote-list.js';
import type { SalesRuntime } from './runtime.js';

/** A quote or an order from a customer's link: opened on its page in Jual › Pesanan. */
export const QUOTE_RECORD_KIND = 'sales.quote' as const;

function saleHit(row: {
  readonly id: string;
  readonly saleNumber: string;
  readonly soldAt: number;
  readonly customerName: string | null;
  readonly total: number;
}): SearchHit {
  const facts = [row.customerName ?? '', formatMoney(row.total), formatDay(row.soldAt)].filter(
    (part) => part !== '',
  );
  return {
    kind: SALES_DOCUMENT_KIND,
    id: row.id,
    at: row.soldAt,
    title: row.saleNumber,
    detail: joinFactsWhole(facts),
    facts,
  };
}

/**
 * One sale of this store by its id, as the search shows it: for a card in the chat. The read
 * throws for another store's sale and for someone who may not read sales.
 */
export async function saleCardHit(runtime: SalesRuntime, id: string): Promise<SearchHit | null> {
  const [row] = (await runtime.query('sale', { saleId: id })).rows;
  return row === undefined ? null : saleHit(row);
}

/** Where the chat finds a sale to send: any day's, by number, customer or what was sold. */
export function salesCardSources(runtime: SalesRuntime): readonly SearchSource[] {
  return [
    {
      key: 'sales.sales',
      title: tsales('sales.everywhere.sales'),
      find: async (text) =>
        (await runtime.query('findSales', { text, limit: 5 })).rows.map(saleHit),
    },
  ];
}

export function salesSearchSources(runtime: SalesRuntime): readonly SearchSource[] {
  return [
    {
      key: 'sales.sales',
      title: tsales('sales.everywhere.sales'),
      find: byNumber(async (text) =>
        (await runtime.query('salesByNumber', { text, limit: 5 })).rows.map(saleHit),
      ),
      byCode: async (code) => {
        const [sale] = (await runtime.query('salesByNumber', { text: code, limit: 1 })).rows;
        return sale !== undefined && plainNumber(sale.saleNumber) === plainNumber(code)
          ? saleHit(sale)
          : null;
      },
    },
  ];
}

/** Quotes and orders from customers' links, by a part of their number; a buyer opens on their page. */
export function quoteSearchSources(runtime: SalesRuntime): readonly SearchSource[] {
  return [
    {
      key: 'sales.quotes',
      title: tsales('sales.quotes.title'),
      find: byNumber(async (typed) => {
        return (await runtime.query('quotes', { now: Date.now() })).rows
          .filter((row) => plainNumber(row.quoteNumber).includes(typed))
          .slice(0, 5)
          .map((row) => {
            const facts = [row.customerName, formatMoney(row.total), quoteStatusLabel(row.status)];
            return {
              kind: QUOTE_RECORD_KIND,
              id: row.id,
              at: row.writtenAt,
              title: row.quoteNumber,
              detail: joinFactsWhole(facts),
              facts,
            };
          });
      }),
    },
  ];
}
