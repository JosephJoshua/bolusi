/**
 * Selling by barcode: a code read by a scanner (the phone's camera, or a USB scanner typing it
 * on the PC and pressing Enter) puts the one item it names in the cart. A code that names
 * no item, or several, is left to the search, which also offers to add it to Barang. Shared by
 * the phone and the PC.
 */
import { useRef } from 'react';

import { useDoneNote } from '../screen-kit/index.js';
import type { ItemRow } from '../inventory/queries.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import { MAX_SALE_QTY } from './constants.js';
import { tsales } from './i18n.js';
import type { Sale } from './sale.js';

export interface ScanSell {
  /** The camera scan, where this device has one; null on a PC, whose scanner types into the search. */
  readonly scan: (() => Promise<string | null>) | null;
  /**
   * Puts the one item this code names in the cart and says so, or says why a locked cart cannot take
   * it; false when it names none or several, or the cart has no room for it, and the code is left to
   * the search.
   */
  readonly addByCode: (code: string) => Promise<boolean>;
}

export function useScanSell(sale: Pick<Sale, 'add' | 'full' | 'lines'>): ScanSell {
  const inventory = useInventoryRuntime();
  // The cart as it is once the code is read, not as it was when the scan began.
  const latest = useRef(sale);
  latest.current = sale;
  const done = useDoneNote();
  const scanCode = inventory.scanCode;
  return {
    scan: scanCode === undefined ? null : () => scanCode(),
    addByCode: async (typed) => {
      const code = typed.trim();
      if (code === '') return false;
      const rows = await inventory
        .query('findByCode', { code })
        .then((page) => (page.rows as readonly ItemRow[]).filter((row) => !row.archived))
        .catch(() => [] as readonly ItemRow[]);
      const [item] = rows;
      if (item === undefined || rows.length > 1) return false;
      // One more of a line already in the cart, up to its most; a new line only while there is room.
      const cart = latest.current;
      const line = cart.lines.find((one) => one.itemId === item.id);
      if (line === undefined ? cart.full : line.qty >= MAX_SALE_QTY) return false;
      if (cart.add({ itemId: item.id, name: item.name, onHand: item.service ? null : item.onHand }))
        done.say(tsales('sales.sell.scanAdded', { name: item.name }));
      return true;
    },
  };
}
