/**
 * An item the customer asks for that Barang does not have yet, added from Jual by whoever may add
 * items: the item form, then the price this person may set (the business's list before the
 * store's), then the cart. Without a price form to open, it goes into the cart with no price and
 * the sale waits for one, as any unpriced line does. Shared by the phone and the PC.
 */
import { useDoneNote } from '../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import { priceEditors, type PriceEdit } from './item-prices.js';
import { tsales } from './i18n.js';
import { useSalesRuntime } from './runtime.js';
import type { Sale } from './sale.js';

export interface NewItem {
  /** This person may add an item to Barang. */
  readonly available: boolean;
  /** The price form opened after the item is saved; null when this person sets no prices. */
  readonly priceList: PriceEdit | null;
  /** Puts the saved item in the cart, with the stock it has here (none for a Jasa). */
  readonly addToCart: (itemId: string, name: string) => void;
}

export function useNewItem(sale: Pick<Sale, 'add'>): NewItem {
  const inventory = useInventoryRuntime();
  const sales = useSalesRuntime();
  const lists = priceEditors(sales);
  const done = useDoneNote();
  return {
    available: inventory.hasPermission(INVENTORY_PERMISSION.manageItems),
    priceList: lists.includes('list') ? 'list' : (lists[0] ?? null),
    addToCart: (itemId, name) => {
      // Just saved on this device, so it reads back at once; unread, it goes in with no stock.
      void inventory
        .query('getItem', { itemId })
        .then((page) => page.rows[0])
        .catch(() => undefined)
        .then((row) => {
          const named = row?.name ?? name;
          const added = sale.add({
            itemId,
            name: named,
            onHand: row === undefined ? 0 : row.service ? null : row.onHand,
          });
          if (added) done.say(tsales('sales.sell.newItemAdded', { name: named }));
        });
    },
  };
}
