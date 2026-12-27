// What Barang offers the one search: items by name, code or the phones they fit, with this
// store's stock (a Jasa says so instead), opened on the item's page.
import { formatDay, joinFactsWhole } from '@bolusi/i18n';

import { byNumber, type SearchHit, type SearchSource } from '../screen-kit/everywhere.js';
import { plainNumber } from '../shared/record-number.js';
import { ti } from './i18n.js';
import { stockText } from './labels.js';
import type { ItemRow } from './queries.js';
import type { InventoryRuntime } from './runtime.js';
import type { TransferRow } from './transfers/queries.js';

/** An item hit: opened on its page in Barang › Stok. */
export const ITEM_RECORD_KIND = 'inventory.item' as const;

function itemHit(row: Pick<ItemRow, 'id' | 'name' | 'service' | 'onHand'>): SearchHit {
  return {
    kind: ITEM_RECORD_KIND,
    id: row.id,
    at: 0,
    title: row.name,
    detail: row.service
      ? ti('inventory.category.service')
      : ti('inventory.everywhere.stock', { count: stockText(row.onHand) }),
  };
}

/**
 * One item by its id, as the search shows it with this store's stock: for a card in the chat.
 * Null where it is not on the list; the read is refused for someone who may not read Barang.
 */
export async function itemCardHit(
  runtime: InventoryRuntime,
  id: string,
): Promise<SearchHit | null> {
  const [row] = (await runtime.query('getItem', { itemId: id })).rows;
  return row === undefined ? null : itemHit(row);
}

/** A Kiriman between stores: opened on its page in Barang › Kiriman. */
export const TRANSFER_RECORD_KIND = 'inventory.transfer' as const;

function transferHit(row: TransferRow, stores: ReadonlyMap<string, string>): SearchHit {
  // Where it goes, or where it comes from, when this device knows that store's name.
  const other = stores.get(row.direction === 'out' ? row.toStoreId : row.fromStoreId);
  const facts = [
    ...(other === undefined
      ? []
      : [
          ti(`inventory.transfer.list.${row.direction === 'out' ? 'to' : 'from'}`, {
            store: other,
          }),
        ]),
    ti(`inventory.transfer.stage.${row.stage}`),
    formatDay(row.sentAt),
  ];
  return {
    kind: TRANSFER_RECORD_KIND,
    id: row.id,
    at: row.sentAt,
    title: row.transferNumber,
    detail: joinFactsWhole(facts),
    facts,
  };
}

async function storeNames(runtime: InventoryRuntime): Promise<ReadonlyMap<string, string>> {
  const stores = await (runtime.otherStores?.() ?? Promise.resolve([])).catch(() => []);
  return new Map(stores.map((store) => [store.id, store.name]));
}

/**
 * One Kiriman this store sent or was sent, by its id: for a card in the chat. The read throws
 * for a Kiriman between other stores and for someone who may not read Barang.
 */
export async function transferCardHit(
  runtime: InventoryRuntime,
  id: string,
): Promise<SearchHit | null> {
  const [row] = (await runtime.query('getTransfer', { transferId: id })).rows;
  return row === undefined ? null : transferHit(row, await storeNames(runtime));
}

/** This store's Kiriman, newest first, by a part of their number. */
export function transferCardSources(runtime: InventoryRuntime): readonly SearchSource[] {
  return [
    {
      key: 'inventory.transfers',
      title: ti('inventory.everywhere.transfers'),
      find: byNumber(async (typed) => {
        const stores = await storeNames(runtime);
        return (await runtime.query('listTransfers', { filter: 'all' })).rows
          .filter((row) => plainNumber(row.transferNumber).includes(typed))
          .slice(0, 5)
          .map((row) => transferHit(row, stores));
      }),
    },
  ];
}

export function inventorySearchSources(runtime: InventoryRuntime): readonly SearchSource[] {
  return [
    {
      key: 'inventory.items',
      title: ti('inventory.everywhere.items'),
      find: async (text) =>
        (await runtime.query('listItems', { text, limit: 5 })).rows.map(itemHit),
      byCode: async (code) => {
        const { rows } = await runtime.query('findByCode', { code });
        return rows.length === 1 ? itemHit(rows[0]!) : null;
      },
    },
  ];
}
