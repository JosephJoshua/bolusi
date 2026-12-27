// Idle stock before buying (owner decision 2026-12-23): a part Perlu dipesan would order from a
// supplier is asked of another store instead while it lies still there (90 days unmoved), so money
// already spent is used first. That store still agrees or declines, as with any Permintaan barang.
// The supplier stays first when the part would run out before a Kiriman arrives and the supplier is
// faster. Pure.
import type { StockElsewhereRes } from '@bolusi/schemas';

import { roundToPack } from '../inventory/reorder.js';

/** A part to order, as far as choosing where from needs. */
export interface IdleNeed {
  readonly itemId: string;
  readonly qty: number;
  readonly daysLeft: number | null;
  readonly arrivalDays: number;
  readonly packSize: number | null;
}

/** What another store has lying still of a part to order. */
export interface IdleOffer {
  readonly storeId: string;
  readonly storeName: string;
  /** To ask of it. */
  readonly qty: number;
  /** Still to order from the supplier when it has too few. */
  readonly rest: number;
  /** Asked of that store unless the person chooses the supplier; else the other way round. */
  readonly first: boolean;
}

/** The store to ask for the part: the one with the most lying still, a Gudang before a store. */
export function idleOffer(
  need: IdleNeed,
  elsewhere: StockElsewhereRes,
  /** Days a Kiriman from a store takes. */
  storeDays: (storeId: string) => number,
): IdleOffer | null {
  const held = elsewhere.stores
    .flatMap((store) => {
      const item = store.items.find((one) => one.itemId === need.itemId);
      // What others already asked of that store is not offered again.
      const free = item?.idle === true ? item.onHand - item.asked : 0;
      return free > 0 ? [{ store, onHand: free }] : [];
    })
    .sort(
      (a, b) =>
        Math.min(b.onHand, need.qty) - Math.min(a.onHand, need.qty) ||
        Number(b.store.kind !== 'store') - Number(a.store.kind !== 'store') ||
        a.store.name.localeCompare(b.store.name),
    )[0];
  if (held === undefined) return null;
  const qty = Math.min(held.onHand, need.qty);
  const rest = roundToPack(need.qty - qty, need.packSize);
  // The supplier's pack is bought whole all the same: asking would save nothing.
  if (rest >= need.qty) return null;
  const days = storeDays(held.store.id);
  const tooLate = need.daysLeft !== null && need.daysLeft < days && need.arrivalDays < days;
  return { storeId: held.store.id, storeName: held.store.name, qty, rest, first: !tooLate };
}
