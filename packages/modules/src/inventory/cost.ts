// A part's average cost in one store (owner decision 2026-10-28: moving weighted average per store,
// not FIFO). It is worked out when read, from the store's stock movements and the prices typed for
// what arrived, never kept as a running total, so a price filled in late or a movement that synced
// late lands in the right place, and every reader of the same records gets the same answer.
//
// Movements run in the order stock does (queries.ts `stockByPart`): by when they happened on the
// phone, then by id. A count sets what is on hand in its place and keeps the average. A take, a
// put-back, a send to another store or a supplier, or a move between places moves stock at the
// average (a Kiriman at the cost frozen when it was sent; a count priced as Modal awal starts it while there is none), as do parts coming back (a cancelled transfer, a return the supplier refused or
// replaced) unless a price was typed for them. Parts arriving from another store are a receipt
// whose price the server records: the sender's average when they left (transfers/sources.ts).
//
// The fold keeps what the stock is worth in whole rupiah, exactly, beside how many pieces it holds
// (owner decision 2026-12-10: totals match the bill to the rupiah). A priced receipt adds what it
// cost in all (`totalCost`, or its price a piece times its pieces); with nothing (or less than
// nothing) on hand, or no average yet, its price becomes the average; pieces sold or used below
// zero then cost that price, and what it differs from the average they left at is `repriced`
// (Laba rugi counts it, so Neraca and Laba rugi still agree). Pieces leave and come back at
// the average, and the last ones out take what is left, so 3 parts bought for Rp 2.660.000 leave as
// 886.667 + 886.667 + 886.666. Only a priced receipt moves the average: the worth over the pieces,
// rounded half up. A receipt with no price yet adds stock at the average, and says so: the
// average is then not complete. A receipt an owner voided, and the movement that took its parts
// back out, move stock only: the average is as if it never came.
import {
  placeQty,
  RESTOCK_SOURCE_KINDS,
  STOCK_PLACES,
  type MovementKind,
  type StockPlace,
  type StockSourceKind,
} from './constants.js';

export interface CostMovement {
  readonly id: string;
  readonly at: number;
  readonly kind: MovementKind;
  /** Signed change to stock; for a count, what it changed by. */
  readonly qty: number;
  /** The place it changed, and for a move the place it left (constants.ts `placeQty`). */
  readonly place: StockPlace;
  readonly fromPlace: StockPlace | null;
  /** For a count: how many were counted. */
  readonly counted: number | null;
  /** For a receipt (or a count given Modal awal): what a piece cost, or null. */
  readonly unitCost: number | null;
  /**
   * For a priced receipt: what all its pieces cost, exactly, when that is not a whole rupiah a
   * piece (a bill's ongkir spread over them); null reads as `qty × unitCost`.
   */
  readonly totalCost?: number | null;
  /** For a receipt: where it came from. The store's own parts coming back come in at the average. */
  readonly useKind: string | null;
  /** The source's or use's id: a voided receipt's reversal names the receipt it takes back out. */
  readonly useId: string | null;
}

function restocks(movement: CostMovement): boolean {
  return RESTOCK_SOURCE_KINDS.includes(movement.useKind as StockSourceKind);
}

export interface CostFold {
  /** Rupiah per piece now, or null before any priced receipt. */
  readonly average: number | null;
  /** Receipts in this store whose price is not typed yet. */
  readonly unpriced: number;
  /** What the store's pieces of it are worth now, in whole rupiah (0 before any price). */
  readonly value: number;
  /** The average each movement went out or came in at (a take's cost per piece), by id. */
  readonly at: ReadonlyMap<string, number | null>;
  /**
   * What each movement changed the stock's worth by, by id, in whole rupiah: a take of two parts
   * is minus what those two cost. Null while the part had no cost yet; 0 for a move between places.
   */
  readonly moved: ReadonlyMap<string, number | null>;
  /** What the stock was worth just after each movement, by id. */
  readonly worth: ReadonlyMap<string, number>;
  /**
   * What each count really changed, by id: what it counted less what its place held just before,
   * from these movements. Its own `qty` is against what the counting phone expected, which may not
   * have held a take another phone made before it.
   */
  readonly counts: ReadonlyMap<string, number>;
  /**
   * Priced receipts that came in with the stock at or below zero, by id: what the pieces that had
   * left below zero cost at this price, less what they left at (negative when they cost more). Those
   * pieces were counted at the average when they left; the receipt finally says what they cost.
   */
  readonly repriced: ReadonlyMap<string, number>;
}

/** total ÷ pieces in whole rupiah, half up, in integers. */
function roundedAverage(total: number, pieces: number): number {
  return Math.floor((2 * total + pieces) / (2 * pieces));
}

/** total × part ÷ whole, half up, in whole rupiah (exact for any size: bigints). */
export function shareOf(total: number, part: number, whole: number): number {
  const doubled = 2n * BigInt(total) * BigInt(part) + BigInt(whole);
  const divisor = 2n * BigInt(whole);
  // Floor division, also below zero (stock worth less than nothing is not kept, but stays exact).
  const quotient = doubled / divisor;
  return Number(doubled % divisor < 0n ? quotient - 1n : quotient);
}

/**
 * What `pieces` of `whole` pieces worth `total` cost, taken after `taken` of them already went, in
 * whole rupiah: slices taken one after another and what is still left
 * (`shareOf(total, whole - taken, whole)`) add up to the total exactly.
 */
export function sliceOf(total: number, whole: number, taken: number, pieces: number): number {
  const from = Math.max(0, whole - taken);
  const to = Math.max(0, from - pieces);
  return shareOf(total, from, whole) - shareOf(total, to, whole);
}

/**
 * A receipt's price from what all its pieces cost: a piece rounded half up, and the total kept only
 * when it is not that price times the pieces.
 */
export function costOfPieces(
  totalCost: number,
  qty: number,
): { readonly unitCost: number; readonly totalCost: number | null } {
  if (qty <= 0) return { unitCost: totalCost, totalCost: null };
  const unitCost = roundedAverage(totalCost, qty);
  return { unitCost, totalCost: unitCost * qty === totalCost ? null : totalCost };
}

/** What a priced receipt cost in all. */
function receiptCost(movement: CostMovement): number {
  return movement.totalCost ?? movement.qty * (movement.unitCost ?? 0);
}

/** The order stock moves in: when it happened on the phone, then by id. */
export function byStockOrder(
  a: Pick<CostMovement, 'at' | 'id'>,
  b: Pick<CostMovement, 'at' | 'id'>,
): number {
  return a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at - b.at;
}

function inStockOrder(movements: readonly CostMovement[]): boolean {
  for (let i = 1; i < movements.length; i += 1) {
    if (byStockOrder(movements[i - 1]!, movements[i]!) > 0) return false;
  }
  return true;
}

export function foldCost(movements: readonly CostMovement[]): CostFold {
  const ordered = inStockOrder(movements) ? movements : [...movements].sort(byStockOrder);
  // On hand per place: a count sets its own place; the average weighs what the store holds in all.
  const held = new Map<StockPlace, number>(STOCK_PLACES.map((place) => [place, 0]));
  const total = () => [...held.values()].reduce((sum, qty) => sum + qty, 0);
  const move = (movement: CostMovement) => {
    for (const place of STOCK_PLACES) held.set(place, held.get(place)! + placeQty(movement, place));
  };
  // Receipts an owner voided, by source id: their parts come and go without touching the average.
  const voided = new Set(
    ordered.flatMap((m) => (m.kind === 'reversed' && m.useId !== null ? [m.useId] : [])),
  );
  let average: number | null = null;
  let value = 0;
  let unpriced = 0;
  const at = new Map<string, number | null>();
  const moved = new Map<string, number | null>();
  const worth = new Map<string, number>();
  const counts = new Map<string, number>();
  const repriced = new Map<string, number>();
  /**
   * The worth `pieces` more (or, below zero, fewer) pieces add at the average, out of `onHand`.
   * The last pieces out take all the worth that is left, so nothing is lost to rounding.
   */
  const atAverage = (pieces: number, onHand: number): number | null => {
    if (average === null) return null;
    if (onHand > 0 && pieces < 0 && -pieces >= onHand) return -value + (pieces + onHand) * average;
    return pieces * average;
  };
  /** Stock coming or going at the average: the worth moves with it, the average stays. */
  const shift = (movement: CostMovement, pieces: number, onHand: number) => {
    const change = atAverage(pieces, onHand);
    if (change !== null) value += change;
    moved.set(movement.id, change);
  };
  for (const movement of ordered) {
    const onHand = total();
    switch (movement.kind) {
      case 'counted': {
        const before = held.get(movement.place)!;
        const after = movement.counted ?? before + movement.qty;
        held.set(movement.place, after);
        counts.set(movement.id, after - before);
        if (movement.unitCost !== null && average === null) {
          // Modal awal: counted stock's price starts the average, never moves one.
          average = movement.unitCost;
          moved.set(movement.id, total() * movement.unitCost - value);
          value = total() * movement.unitCost;
        } else {
          shift(movement, after - before, onHand);
        }
        break;
      }
      case 'sent': {
        // A Kiriman or a supplier return leaves at the cost the server froze when it was sent
        // (system-cost.ts): what the receiving store took it in at, or what refused and replaced
        // parts come back at. A movement that synced late, or a price learned late, before it moves
        // neither side. The last pieces out take what is left; the worth never goes below 0.
        // Unfrozen, it leaves at the average.
        move(movement);
        const after = total();
        if (movement.unitCost !== null && average !== null) {
          const change =
            after <= 0
              ? -value + after * average
              : Math.max((after - onHand) * movement.unitCost, -value);
          value += change;
          moved.set(movement.id, change);
          if (after > 0) average = roundedAverage(value, after);
        } else {
          shift(movement, after - onHand, onHand);
        }
        at.set(movement.id, movement.unitCost ?? average);
        worth.set(movement.id, value);
        continue;
      }
      case 'taken':
      case 'put_back':
      case 'moved':
      case 'reversed':
      case 'sold':
        move(movement);
        shift(movement, total() - onHand, onHand);
        break;
      case 'received': {
        move(movement);
        if (movement.useId !== null && voided.has(movement.useId)) {
          // Voided: as if it never came.
          shift(movement, movement.qty, onHand);
        } else if (restocks(movement) && movement.unitCost === null) {
          // Parts back from a transfer or a return, or a supplier's replacement: at the average.
          shift(movement, movement.qty, onHand);
        } else if (movement.unitCost === null) {
          unpriced += 1;
          shift(movement, movement.qty, onHand);
        } else if (average === null || onHand <= 0) {
          // Its price becomes the average: what is on hand after it, all at what these cost.
          const cost = receiptCost(movement);
          const after = total();
          const now =
            after === movement.qty
              ? cost
              : after <= 0
                ? after * movement.unitCost
                : shareOf(cost, after, movement.qty);
          moved.set(movement.id, now - value);
          if (onHand <= 0 && now - value !== cost) repriced.set(movement.id, now - value - cost);
          value = now;
          average = movement.unitCost;
        } else {
          const cost = receiptCost(movement);
          value += cost;
          moved.set(movement.id, cost);
          average = roundedAverage(value, onHand + movement.qty);
        }
        break;
      }
      default: {
        // A new movement kind must say how it moves the average.
        const unhandled: never = movement.kind;
        throw new Error(`no cost rule for movement kind ${String(unhandled)}`);
      }
    }
    at.set(movement.id, average);
    worth.set(movement.id, value);
  }
  return { average, value, unpriced, at, moved, worth, counts, repriced };
}

/**
 * What a store held of one part just before a moment, by place, and the average it stood at then:
 * each place from its latest count, plus every movement after it, as `onHandBefore` reads a shelf,
 * and what it was worth then.
 */
export function heldBefore(
  movements: readonly CostMovement[],
  fold: Pick<CostFold, 'at' | 'worth'>,
  beforeMs: number,
): {
  readonly held: ReadonlyMap<StockPlace, number>;
  readonly average: number | null;
  readonly value: number;
  /** What the usable pieces (not Rusak) were worth: all of it when none are in Rusak. */
  readonly usable: number | null;
} {
  // Already in stock order (as `costedItems` reads them) needs no sorted copy.
  const ordered = inStockOrder(movements) ? movements : [...movements].sort(byStockOrder);
  const held = new Map<StockPlace, number>(STOCK_PLACES.map((place) => [place, 0]));
  let last: CostMovement | undefined;
  for (const movement of ordered) {
    if (movement.at >= beforeMs) break;
    last = movement;
    if (movement.kind === 'counted') {
      held.set(movement.place, movement.counted ?? held.get(movement.place)! + movement.qty);
    } else {
      for (const place of STOCK_PLACES)
        held.set(place, held.get(place)! + placeQty(movement, place));
    }
  }
  const average = last === undefined ? null : (fold.at.get(last.id) ?? null);
  const value = last === undefined ? 0 : (fold.worth.get(last.id) ?? 0);
  const stock = held.get('stock')!;
  const all = stock + held.get('rusak')!;
  const usable =
    average === null
      ? null
      : stock > 0 && all >= stock
        ? stock === all
          ? value
          : shareOf(value, stock, all)
        : stock * average;
  return { held, average, value, usable };
}

/**
 * The count Modal awal goes on: the first count that found stock, while nothing has a cost
 * here yet (no price on any movement but a voided receipt, no average). Undefined otherwise.
 */
export function openingCount<T extends CostMovement>(
  movements: readonly T[],
  fold: Pick<CostFold, 'average'>,
): T | undefined {
  const voided = new Set(
    movements.flatMap((m) => (m.kind === 'reversed' && m.useId !== null ? [m.useId] : [])),
  );
  const priced = movements.some(
    (m) => m.unitCost !== null && !(m.useId !== null && voided.has(m.useId)),
  );
  if (fold.average !== null || priced) return undefined;
  return movements
    .filter((m) => m.kind === 'counted' && m.place === 'stock' && (m.counted ?? 0) > 0)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))[0];
}

/**
 * What one use (a servisan) still has out of a part, and what those pieces cost the store: each
 * take at its share of the stock's worth when taken, each put-back returning pieces at the average
 * when it came back. `cost` is null while a price it depends on is not typed yet.
 */
export function costOnUse(
  movements: readonly (CostMovement & { readonly useId: string | null })[],
  fold: Pick<CostFold, 'moved'>,
  useId: string,
): { readonly out: number; readonly cost: number | null } {
  let out = 0;
  let cost: number | null = 0;
  for (const movement of movements) {
    if (movement.useId !== useId) continue;
    out -= movement.qty;
    const change = fold.moved.get(movement.id) ?? null;
    cost = cost === null || change === null ? null : cost - change;
  }
  return { out, cost };
}
