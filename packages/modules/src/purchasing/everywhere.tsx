// What Belanja offers the one search: suppliers by name or number, and orders by their number or
// supplier, each opened where Belanja keeps it.
import { formatMoney, formatPhone, joinFactsWhole } from '@bolusi/i18n';

import type { SearchHit, SearchSource } from '../screen-kit/everywhere.js';
import type { BillRow } from './bills/queries.js';
import { tp } from './i18n.js';
import type { PurchasingRuntime } from './runtime.js';

export const SUPPLIER_RECORD_KIND = 'purchasing.supplier' as const;
export const ORDER_RECORD_KIND = 'purchasing.order' as const;

/** A supplier's bill: opened on its page in Belanja. */
export const BILL_RECORD_KIND = 'purchasing.bill' as const;

function billHit(row: BillRow): SearchHit {
  const facts = [
    row.supplierName,
    formatMoney(row.total),
    row.status === 'void'
      ? tp('purchasing.bill.statusVoid')
      : row.balance === 0
        ? tp('purchasing.sheet.paidOff')
        : tp('purchasing.bill.statusOpen'),
  ];
  return {
    kind: BILL_RECORD_KIND,
    id: row.id,
    at: row.billedOn,
    title: row.billNumber,
    detail: joinFactsWhole(facts),
    facts,
  };
}

/**
 * One bill of this store by its id, as the search shows it: for a card in the chat. The read
 * throws for another store's bill and for someone who may not read bills.
 */
export async function billCardHit(
  runtime: PurchasingRuntime,
  id: string,
): Promise<SearchHit | null> {
  const [row] = (await runtime.query('getBill', { billId: id })).rows;
  return row === undefined ? null : billHit(row);
}

/** Where the chat finds a bill to send: by its number, the supplier's own, or the supplier. */
export function billCardSources(runtime: PurchasingRuntime): readonly SearchSource[] {
  return [
    {
      key: 'purchasing.bills',
      title: tp('purchasing.everywhere.bills'),
      find: async (text) =>
        (await runtime.query('listBills', { filter: 'all', text, limit: 5 })).rows.map(billHit),
    },
  ];
}

export function purchasingSearchSources(runtime: PurchasingRuntime): readonly SearchSource[] {
  return [
    {
      key: 'purchasing.suppliers',
      title: tp('purchasing.everywhere.suppliers'),
      find: async (text) =>
        (await runtime.query('listSuppliers', { text })).rows.slice(0, 5).map((row) => ({
          kind: SUPPLIER_RECORD_KIND,
          id: row.id,
          at: 0,
          title: row.name,
          detail: row.phone === null ? null : formatPhone(row.phone),
        })),
    },
    {
      key: 'purchasing.orders',
      title: tp('purchasing.everywhere.orders'),
      // Running orders first, then the done ones.
      find: async (text) =>
        (
          await Promise.all(
            (['open', 'done'] as const).map((filter) =>
              runtime.query('listOrders', { filter, text, limit: 5 }),
            ),
          )
        )
          .flatMap((page) => page.rows)
          .map((row) => ({
            kind: ORDER_RECORD_KIND,
            id: row.id,
            at: row.orderedAt ?? row.createdAt,
            title: row.orderNumber,
            detail: `${row.supplierName} · ${tp(`purchasing.stage.${row.stage}`)}`,
          })),
    },
  ];
}
