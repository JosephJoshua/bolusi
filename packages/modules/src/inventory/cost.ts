// A part's average cost in one store (owner decision 2026-10-28: moving weighted average per store,
// not FIFO). It is worked out when read, from the store's stock movements and the prices typed for
// what arrived, never kept as a running total, so a price filled in late or a movement that synced
// late lands in the right place, and every reader of the same records gets the same answer.
//
// Movements run in the order stock does (queries.ts `stockByPart`): by when they happened on the
// phone, then by id. A count sets what is on hand in its place and keeps the average. A take, a
// put-back, a send to another store or a supplier, or a move between places moves stock at the
// average (a Kiriman at the cost frozen when it was sent) (a count priced as Modal awal starts it while there is none), as do parts coming back (a cancelled transfer, a return the supplier refused or
// replaced) unless a price was typed for them. Parts arriving from another store are a receipt
// whose price the server records: the sender's average when they left (transfers/sources.ts). A priced receipt mixes in: (on hand × average + received × price) ÷ (on hand
// + received), rounded half up to whole rupiah; with nothing (or less than nothing) on hand, or no
// average yet, its price becomes the average. A receipt with no price yet adds stock at the average,
// and says so: the average is then not complete. A receipt an owner voided, and the movement that
// took its parts back out, move stock only: the average is as if it never came.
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
  /** The average each movement went out or came in at (a take's cost per piece), by id. */
  readonly at: ReadonlyMap<string, number | null>;
  /**
   * What each count really changed, by id: what it counted less what its place held just before,
   * from these movements. Its own `qty` is against what the counting phone expected, which may not
   * have held a take another phone made before it.
   */
  readonly counts: ReadonlyMap<string, number>;
}

/** total ÷ pieces in whole rupiah, half up, in integers. */
function roundedAverage(total: number, pieces: number): number {
  return Math.floor((2 * total + pieces) / (2 * pieces));
}

export function foldCost(movements: readonly CostMovement[]): CostFold {
  const ordered = [...movements].sort((a, b) =>
    a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at - b.at,
  );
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
  let unpriced = 0;
  const at = new Map<string, number | null>();
  const counts = new Map<string, number>();
  for (const movement of ordered) {
    switch (movement.kind) {
      case 'counted': {
        const before = held.get(movement.place)!;
        const after = movement.counted ?? before + movement.qty;
        held.set(movement.place, after);
        counts.set(movement.id, after - before);
        // Modal awal: counted stock's price starts the average, never moves one.
        if (movement.unitCost !== null && average === null) average = movement.unitCost;
        break;
      }
      case 'sent': {
        // A Kiriman leaves at the cost the server froze when it was sent (transfers/sources.ts),
        // which is what the receiving store took it in at: a movement that synced late before it
        // moves neither side. Unfrozen, it leaves at the average.
        const onHand = total();
        if (movement.unitCost !== null && average !== null && onHand + movement.qty > 0) {
          average = Math.max(
            0,
            roundedAverage(
              onHand * average + movement.qty * movement.unitCost,
              onHand + movement.qty,
            ),
          );
        }
        move(movement);
        at.set(movement.id, movement.unitCost ?? average);
        continue;
      }
      case 'taken':
      case 'put_back':
      case 'moved':
      case 'reversed':
      case 'sold':
        move(movement);
        break;
      case 'received': {
        const onHand = total();
        if (movement.useId !== null && voided.has(movement.useId)) {
          // Voided: as if it never came.
        } else if (restocks(movement) && movement.unitCost === null) {
          // Parts back from a transfer or a return, or a supplier's replacement: at the average.
        } else if (movement.unitCost === null) {
          unpriced += 1;
        } else if (average === null || onHand <= 0) {
          average = movement.unitCost;
        } else {
          average = roundedAverage(
            onHand * average + movement.qty * movement.unitCost,
            onHand + movement.qty,
          );
        }
        move(movement);
        break;
      }
      default: {
        // A new movement kind must say how it moves the average.
        const unhandled: never = movement.kind;
        throw new Error(`no cost rule for movement kind ${String(unhandled)}`);
      }
    }
    at.set(movement.id, average);
  }
  return { average, unpriced, at, counts };
}

/**
 * What a store held of one part just before a moment, by place, and the average it stood at then:
 * each place from its latest count, plus every movement after it, as `onHandBefore` reads a shelf.
 */
export function heldBefore(
  movements: readonly CostMovement[],
  fold: Pick<CostFold, 'at'>,
  beforeMs: number,
): { readonly held: ReadonlyMap<StockPlace, number>; readonly average: number | null } {
  const earlier = movements
    .filter((m) => m.at < beforeMs)
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at - b.at));
  const held = new Map<StockPlace, number>(STOCK_PLACES.map((place) => [place, 0]));
  for (const movement of earlier) {
    if (movement.kind === 'counted') {
      held.set(movement.place, movement.counted ?? held.get(movement.place)! + movement.qty);
    } else {
      for (const place of STOCK_PLACES)
        held.set(place, held.get(place)! + placeQty(movement, place));
    }
  }
  const last = earlier.at(-1);
  return { held, average: last === undefined ? null : (fold.at.get(last.id) ?? null) };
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
 * take at the average when it was taken, each put-back returning pieces at the average when it came
 * back. `cost` is null while a price it depends on is not typed yet.
 */
export function costOnUse(
  movements: readonly (CostMovement & { readonly useId: string | null })[],
  fold: CostFold,
  useId: string,
): { readonly out: number; readonly cost: number | null } {
  let out = 0;
  let cost: number | null = 0;
  for (const movement of movements) {
    if (movement.useId !== useId) continue;
    out -= movement.qty;
    const average = fold.at.get(movement.id) ?? null;
    cost = cost === null || average === null ? null : cost - movement.qty * average;
  }
  return { out, cost };
}
