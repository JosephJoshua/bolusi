// What Barang offers the one search: items by name, code or the phones they fit, with this
// store's stock (a Jasa says so instead), opened on the item's page.
import type { SearchSource } from '../screen-kit/everywhere.js';
import { ti } from './i18n.js';
import { stockText } from './labels.js';
import type { InventoryRuntime } from './runtime.js';

/** An item hit: opened on its page in Barang › Stok. */
export const ITEM_RECORD_KIND = 'inventory.item' as const;

export function inventorySearchSources(runtime: InventoryRuntime): readonly SearchSource[] {
  return [
    {
      key: 'inventory.items',
      title: ti('inventory.everywhere.items'),
      find: async (text) =>
        (await runtime.query('listItems', { text, limit: 5 })).rows.map((row) => ({
          kind: ITEM_RECORD_KIND,
          id: row.id,
          at: 0,
          title: row.name,
          detail: row.service
            ? ti('inventory.category.service')
            : ti('inventory.everywhere.stock', { count: stockText(row.onHand) }),
        })),
    },
  ];
}
