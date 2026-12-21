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

/** How far back the chat looks for a sale to send by its words. */
const CARD_DAYS_MS = 14 * 86_400_000;

/**
 * Where the chat finds a sale to send: the last two weeks by number, customer or what was sold,
 * and any older one by its whole number.
 */
export function salesCardSources(
  runtime: SalesRuntime,
  now: () => number = Date.now,
): readonly SearchSource[] {
  return [
    {
      key: 'sales.sales',
      title: tsales('sales.everywhere.sales'),
      find: async (text) => {
        const words = text.toLowerCase().split(/\s+/).filter(Boolean);
        const at = now();
        const recent = (await runtime.query('daySales', { from: at - CARD_DAYS_MS, to: at })).rows
          .filter((row) => {
            const said = [row.saleNumber, row.customerName ?? '', ...row.itemNames]
              .join(' ')
              .toLowerCase();
            return words.every((word) => said.includes(word));
          })
          .slice(0, 5)
          .map(saleHit);
        if (recent.length > 0 || !LOOKS_LIKE_NUMBER.test(text)) return recent;
        const [older] = (await runtime.query('saleByNumber', { saleNumber: text.toUpperCase() }))
          .rows;
        return older === undefined
          ? []
          : [await saleCardHit(runtime, older.id)].flatMap((hit) => hit ?? []);
      },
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
