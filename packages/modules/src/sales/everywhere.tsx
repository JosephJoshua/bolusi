// What Jual offers the one search: a sale by its receipt number (J-...), opened in Riwayat penjualan.
import type { SearchSource } from '../screen-kit/everywhere.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import type { SalesRuntime } from './runtime.js';

/** A receipt number has a dash and a digit: plain words never ask the sales list. */
const LOOKS_LIKE_NUMBER = /^[a-z]+-.*\d/i;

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
