// What Jual offers the one search: a sale by its receipt number (J-...), opened in Riwayat
// penjualan. The chat finds one to send by its number, its customer or what was sold, too.
import { formatDay, formatMoney, joinFactsWhole } from '@bolusi/i18n';

import type { SearchHit, SearchSource } from '../screen-kit/everywhere.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import type { SalesRuntime } from './runtime.js';

/** A receipt number has a dash and a digit: plain words never ask the sales list. */
const LOOKS_LIKE_NUMBER = /^[a-z]+-.*\d/i;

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
      find: async (text) => {
        if (!LOOKS_LIKE_NUMBER.test(text)) return [];
        const number = text.toUpperCase();
        return (await runtime.query('saleByNumber', { saleNumber: number })).rows.map((row) => ({
          kind: SALES_DOCUMENT_KIND,
          id: row.id,
          at: row.soldAt,
          title: number,
          detail: null,
        }));
      },
    },
  ];
}
