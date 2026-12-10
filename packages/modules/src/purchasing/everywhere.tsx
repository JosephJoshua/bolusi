// What Belanja offers the one search: suppliers by name or number, and orders by their number or
// supplier, each opened where Belanja keeps it.
import { formatPhone } from '@bolusi/i18n';

import type { SearchSource } from '../screen-kit/everywhere.js';
import { tp } from './i18n.js';
import type { PurchasingRuntime } from './runtime.js';

export const SUPPLIER_RECORD_KIND = 'purchasing.supplier' as const;
export const ORDER_RECORD_KIND = 'purchasing.order' as const;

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
