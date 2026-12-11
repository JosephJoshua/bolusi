// Stok di toko lain (owner decision 2026-12-10): how many of a part the business's other stores
// hold now, read live from the server, so staff know whom to ask with Minta barang. Pieces only.
import type { StockElsewhereRes } from '@bolusi/schemas';

/** What a live read of the other stores' stock came to (this device's store left out). */
export type StockElsewhereOutcome =
  | { readonly kind: 'listed'; readonly res: StockElsewhereRes }
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };

/** Another store and how many of the part it holds. */
export interface StoreStock {
  readonly storeId: string;
  readonly name: string;
  readonly warehouse: boolean;
  readonly onHand: number;
}

/**
 * The other stores holding a part, most first; a Gudang before a store when they hold as many,
 * since it is the one meant to send. Stores with none are left out.
 */
export function otherStoresStock(res: StockElsewhereRes, itemId: string): StoreStock[] {
  return res.stores
    .map((store) => ({
      storeId: store.id,
      name: store.name,
      warehouse: store.kind !== 'store',
      onHand: store.items.find((item) => item.itemId === itemId)?.onHand ?? 0,
    }))
    .filter((store) => store.onHand > 0)
    .sort(
      (a, b) =>
        b.onHand - a.onHand ||
        Number(b.warehouse) - Number(a.warehouse) ||
        a.name.localeCompare(b.name),
    );
}
