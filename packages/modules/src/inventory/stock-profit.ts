// What a store's stock did to its profit over a stretch of days (Beranda's Laba rugi, owner decision
// 2026-12-09), at the store's moving average cost (cost.ts), so it agrees with each servisan's
// Modal sparepart and moves with a price filled in late:
//
// - Parts used: a part taken for a servisan (or any other use) costs its average when it was taken,
//   and one put back returns it at the average when it came back.
// - Goods sold: pieces sold at the counter cost their average when sold.
// - Counts: a count that finds fewer parts than the book held just before it (`CostFold.counts`, never
//   what the counting phone expected) is a loss at the average, one that finds more a gain. The first record of a part in the store is where its stock starts, not a gain.
// - Stock below zero: pieces sold or used before they came in left at the average then; the priced
//   receipt that brings the stock back up says what they really cost, and the difference counts
//   (`CostFold.repriced`) on the day it came. So does what the last pieces out on a Kiriman or a
//   supplier return took of the stock's worth past their frozen cost (a bill priced after they left).
//
// Receipts, sends and moves between places change what the store holds, not its profit: parts set
// aside as Rusak still cost what they cost until a count writes them off or a supplier takes them.
import { OPNAME_USE_KIND } from './constants.js';
import type { CostFold, CostMovement } from './cost.js';

export interface StockProfit {
  /** Rupiah: what the parts used cost, as a negative amount (put-backs bring it up). */
  readonly used: number;
  /** Rupiah: what the pieces sold at the counter cost, as a negative amount. */
  readonly sold: number;
  /** Rupiah: what counts wrote off (negative) or found (positive). */
  readonly counted: number;
  /** Rupiah: what pieces sold or used below zero cost past (or under) the average they left at. */
  readonly repriced: number;
  /** Pieces that moved in the days before their part had any cost here: not counted above. */
  readonly unpriced: number;
}

export const NO_STOCK_PROFIT: StockProfit = {
  used: 0,
  sold: 0,
  counted: 0,
  repriced: 0,
  unpriced: 0,
};

function byTime(a: CostMovement, b: CostMovement): number {
  return a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at - b.at;
}

/** One priced movement as counted: its line and its rupiah (negative a cost or loss). */
export type StockProfitEach = (
  movement: CostMovement,
  line: 'used' | 'sold' | 'counted' | 'repriced',
  amount: number,
) => void;

/**
 * One part's movements in one store, folded (`foldCost`), counted for the movements made from
 * `fromMs` up to (not including) `beforeMs`; `each` hears every priced movement counted.
 */
export function stockProfitOfItem(
  movements: readonly CostMovement[],
  fold: CostFold,
  range: { readonly fromMs: number; readonly beforeMs: number },
  each?: StockProfitEach,
): StockProfit {
  const first = [...movements].sort(byTime)[0];
  let used = 0;
  let sold = 0;
  let counted = 0;
  let repriced = 0;
  let unpriced = 0;
  for (const movement of movements) {
    if (movement.at < range.fromMs || movement.at >= range.beforeMs) continue;
    const priced = fold.repriced.get(movement.id);
    if (priced !== undefined) {
      repriced += priced;
      each?.(movement, 'repriced', priced);
      continue;
    }
    const isUse =
      (movement.kind === 'taken' || movement.kind === 'put_back') &&
      movement.useKind !== null &&
      movement.useKind !== OPNAME_USE_KIND;
    const isSale = movement.kind === 'sold';
    const isCount = movement.kind === 'counted' && movement !== first;
    const qty = isCount ? (fold.counts.get(movement.id) ?? movement.qty) : movement.qty;
    if ((!isUse && !isSale && !isCount) || qty === 0) continue;
    // What it took off (or put back on) the stock's worth: the last pieces out take what is left.
    const amount = fold.moved.get(movement.id) ?? null;
    if (amount === null) {
      unpriced += Math.abs(qty);
    } else {
      const line = isUse ? 'used' : isSale ? 'sold' : 'counted';
      if (line === 'used') used += amount;
      else if (line === 'sold') sold += amount;
      else counted += amount;
      each?.(movement, line, amount);
    }
  }
  return { used, sold, counted, repriced, unpriced };
}
