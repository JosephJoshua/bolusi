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
// average is then not complete. A part out of a dead phone (`donor_phone`) cost nothing, which is the
// average only while no other stock is there. A receipt an owner voided stands apart until the movement that took
// its parts back out: its pieces are on hand and worth what they came in at, then leave with
// exactly that, and whatever comes or goes in between is weighed without them. So the average and
// every other movement's cost are as if it never came, and what the stock was worth meanwhile stays.
//
// Titip jual (consignment.ts, owner decision 2026-12-16): while an item is a supplier's, its pieces
// are never the store's worth. They cost the store nothing until they are gone.
//
// - Whose goods a movement was is what the server recorded when it judged it (`consignedBy`,
//   consignment.ts `stockOwnedFollowUp`), never what a phone's clock says. Only a movement the
//   server has not judged yet reads by the terms in force at its time, on the device that made it.
// - A piece sold, used on a servisan or missing at a count is owed at that supplier's payout in
//   force then (time only picks the payout; before their first, their first).
// - A piece that comes back (a cancelled sale, a return, a put-back) takes off what the piece it
//   reverses put on: the same supplier and payout, in the order the pieces left on that sale or
//   servisan. A new payout or a new supplier since changes nothing it takes off, and a piece that
//   never put anything on takes nothing off.
// - A count that finds more only cancels what earlier counts of the item put on, latest first, and
//   never below nothing: extra pieces come in with "Terima barang titip jual", not as credit.
//
// Those amounts (`owed`) are what the store owes each supplier (consignment-owed.ts) and, summed in
// `moved`, what Laba rugi counts, so the two never drift. Receipts, the supplier taking pieces back
// and moves inside the business move pieces only.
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
  /**
   * Whose goods it was when the server judged it: that Titip jual supplier, or null for the
   * business's own. Undefined until the server has said (a movement this device has not sent yet):
   * it then reads by the terms in force at its time.
   */
  readonly consignedBy?: string | null;
}

/**
 * One change of an item's Titip jual terms, in force from `at`: the supplier whose goods it is and
 * what a piece pays them, or both null once it is the business's own again.
 */
export interface ConsignmentTerm {
  readonly id: string;
  readonly at: number;
  readonly supplierId: string | null;
  readonly payout: number | null;
}

/** No terms: an item that was never Titip jual. */
export const OWN_ITEM: readonly ConsignmentTerm[] = [];

/** The order stock moves in (and terms take effect): when it happened, then by id. */
export function byTime(
  a: { readonly at: number; readonly id: string },
  b: { readonly at: number; readonly id: string },
): number {
  return a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at - b.at;
}

function inTimeOrder(movements: readonly CostMovement[]): boolean {
  for (let i = 1; i < movements.length; i += 1) {
    if (byTime(movements[i - 1]!, movements[i]!) > 0) return false;
  }
  return true;
}

/**
 * The terms in force at each moment: `at(ms)` is the Titip jual supplier and payout then, or null
 * while the item was the business's own.
 */
export function termsInForce(
  terms: readonly ConsignmentTerm[],
): (at: number) => { readonly supplierId: string; readonly payout: number } | null {
  const ordered = [...terms].sort(byTime);
  return (at) => {
    let current: ConsignmentTerm | null = null;
    for (const term of ordered) {
      if (term.at > at) break;
      current = term;
    }
    return current === null || current.supplierId === null || current.payout === null
      ? null
      : { supplierId: current.supplierId, payout: current.payout };
  };
}

/**
 * What a piece pays `supplierId` at each moment: their latest payout set by then, or their first
 * when none was (a movement whose phone clock runs behind still owes). Null when the terms name no
 * payout of theirs.
 */
export function payoutsOf(
  terms: readonly ConsignmentTerm[],
): (supplierId: string, at: number) => number | null {
  const ordered = [...terms].sort(byTime);
  return (supplierId, at) => {
    let first: number | null = null;
    let current: number | null = null;
    for (const term of ordered) {
      if (term.supplierId !== supplierId || term.payout === null) continue;
      first ??= term.payout;
      if (term.at <= at) current = term.payout;
    }
    return current ?? first;
  };
}

/** Pieces a movement put on what a supplier is owed (above zero) or took off it (below). */
export interface OwedPart {
  readonly supplierId: string;
  readonly pieces: number;
  readonly amount: number;
}

/** Pieces that left on one sale or servisan, or went missing at a count, and what they put on. */
interface OwedLot {
  /** Null for the business's own pieces: they hold their place in the order, and owe nothing. */
  readonly supplierId: string | null;
  readonly payout: number;
  pieces: number;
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
   * Also frozen sends (a Kiriman, a supplier return) whose pieces took more or less of the stock's
   * worth than their frozen cost: the difference, while `moved` holds the frozen worth they carry.
   */
  readonly repriced: ReadonlyMap<string, number>;
  /**
   * Movements that left below zero before the part had any price, by id: how many of their pieces the
   * first priced receipt paid for (its `repriced`), so nothing about them waits for a price.
   */
  readonly pricedLater: ReadonlyMap<string, number>;
  /**
   * The movements made while the item was Titip jual, by id, each with the supplier whose goods it
   * was then. Their `moved` is what the store came to owe (below zero) or no longer owes (above),
   * never the stock's worth.
   */
  readonly consigned: ReadonlyMap<string, string>;
  /**
   * What each movement put on or took off what a supplier is owed, by id. A piece coming back
   * names the supplier it left under, who may no longer be the item's.
   */
  readonly owed: ReadonlyMap<string, readonly OwedPart[]>;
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

export function foldCost(
  movements: readonly CostMovement[],
  /** The item's Titip jual terms (`OWN_ITEM` for one that never was). */
  terms: readonly ConsignmentTerm[],
): CostFold {
  // Already in order (as `costedItems` reads them) needs no sorted copy.
  const ordered = inTimeOrder(movements) ? movements : [...movements].sort(byTime);
  const termsAt = termsInForce(terms);
  const consigned = new Map<string, string>();
  // On hand per place: a count sets its own place; the average weighs what the store holds in all.
  const held = new Map<StockPlace, number>(STOCK_PLACES.map((place) => [place, 0]));
  /** Pieces of voided receipts among those held, which weigh in no average. */
  let voidedPieces = 0;
  /** What each voided receipt's pieces came in at, by source id: what they take out again. */
  const voidedWorth = new Map<string, number | null>();
  const apart = () => [...voidedWorth.values()].reduce<number>((sum, one) => sum + (one ?? 0), 0);
  const total = () => [...held.values()].reduce((sum, qty) => sum + qty, 0) - voidedPieces;
  const move = (movement: CostMovement) => {
    for (const place of STOCK_PLACES) held.set(place, held.get(place)! + placeQty(movement, place));
  };
  // Receipts an owner voided, by source id.
  const voided = new Set(
    ordered.flatMap((m) => (m.kind === 'reversed' && m.useId !== null ? [m.useId] : [])),
  );
  let average: number | null = null;
  /** The average is 0 only because the stock came out of dead phones: a real price replaces it. */
  let onlyFree = false;
  let value = 0;
  let unpriced = 0;
  const at = new Map<string, number | null>();
  const moved = new Map<string, number | null>();
  const worth = new Map<string, number>();
  const counts = new Map<string, number>();
  const repriced = new Map<string, number>();
  const pricedLater = new Map<string, number>();
  /** Pieces that left before any price, in the order they went. */
  const leftUnpriced: { readonly id: string; readonly pieces: number }[] = [];
  const leftWithoutPrice = (movement: CostMovement, before: number): void => {
    if (average !== null || total() >= before) return;
    leftUnpriced.push({ id: movement.id, pieces: before - total() });
  };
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
  const owed = new Map<string, readonly OwedPart[]>();
  const payoutOf = payoutsOf(terms);
  /** Pieces still out on each sale or servisan, in the order they left. */
  const out = new Map<string, OwedLot[]>();
  /** Pieces counts found missing and no count has found again, in the order they went. */
  const missing: OwedLot[] = [];
  const useKey = (movement: CostMovement) =>
    movement.useId === null ? null : `${movement.useKind ?? ''}:${movement.useId}`;
  /**
   * Takes `pieces` off `lots` (from the front, or the back when `latestFirst`) and returns what the
   * supplier's ones among them had put on, as amounts to take off.
   */
  const takeOff = (lots: OwedLot[], pieces: number, latestFirst = false): OwedPart[] => {
    const parts: OwedPart[] = [];
    let left = pieces;
    while (left > 0 && lots.length > 0) {
      const lot = latestFirst ? lots.at(-1)! : lots[0]!;
      const taken = Math.min(left, lot.pieces);
      lot.pieces -= taken;
      left -= taken;
      if (lot.pieces === 0) {
        if (latestFirst) lots.pop();
        else lots.shift();
      }
      if (lot.supplierId !== null) {
        parts.push({ supplierId: lot.supplierId, pieces: -taken, amount: -taken * lot.payout });
      }
    }
    return parts;
  };
  const piecesOf = (parts: readonly OwedPart[]) =>
    parts.reduce((sum, part) => sum + part.pieces, 0);
  const amountOf = (parts: readonly OwedPart[]) =>
    parts.reduce((sum, part) => sum + part.amount, 0);
  for (const original of ordered) {
    let movement = original;
    let onHand = total();
    const judged = movement.consignedBy;
    const supplierId =
      judged !== undefined
        ? judged
        : terms.length === 0
          ? null
          : (termsAt(movement.at)?.supplierId ?? null);
    const key = owedKind(movement.kind) ? useKey(movement) : null;
    // Pieces coming back on a sale or servisan: what the pieces that left on it had put on.
    const back =
      key !== null && movement.kind !== 'counted' && placeQtyAll(movement) > 0
        ? takeOff(out.get(key) ?? [], placeQtyAll(movement))
        : [];
    if (supplierId !== null) {
      // A supplier's goods: pieces come and go with no worth of the store's.
      const payout = payoutOf(supplierId, movement.at);
      let parts: readonly OwedPart[] = back;
      if (movement.kind === 'counted') {
        const before = held.get(movement.place)!;
        const after = movement.counted ?? before + movement.qty;
        held.set(movement.place, after);
        counts.set(movement.id, after - before);
        const change = after - before;
        if (change < 0 && payout !== null) {
          missing.push({ supplierId, payout, pieces: -change });
          parts = [{ supplierId, pieces: -change, amount: -change * payout }];
        } else if (change > 0) {
          parts = takeOff(missing, change, true);
        }
      } else {
        move(movement);
        const change = owedKind(movement.kind) ? total() - onHand : 0;
        if (change < 0 && payout !== null) {
          if (key !== null) {
            out.set(key, [...(out.get(key) ?? []), { supplierId, payout, pieces: -change }]);
          }
          parts = [{ supplierId, pieces: -change, amount: -change * payout }];
        }
      }
      consigned.set(movement.id, supplierId);
      if (parts.length > 0) owed.set(movement.id, parts);
      moved.set(movement.id, payout === null && parts.length === 0 ? null : 0 - amountOf(parts));
      at.set(movement.id, payout);
      worth.set(movement.id, value + apart());
      continue;
    }
    if (back.length > 0) {
      // The business's own item now, but these pieces left as a supplier's: they take off what
      // they put on and come back with no worth; any others on the movement follow the average.
      const pieces = -piecesOf(back);
      move({ ...movement, qty: pieces });
      owed.set(movement.id, back);
      if (pieces === movement.qty) {
        moved.set(movement.id, 0 - amountOf(back));
        at.set(movement.id, average);
        worth.set(movement.id, value + apart());
        continue;
      }
      movement = { ...movement, qty: movement.qty - pieces };
      onHand = total();
    } else if (key !== null && movement.kind !== 'counted' && placeQtyAll(movement) < 0) {
      // Own pieces leaving on a sale or servisan keep their place in its order.
      out.set(key, [
        ...(out.get(key) ?? []),
        { supplierId: null, payout: 0, pieces: -placeQtyAll(movement) },
      ]);
    }
    if (
      movement.kind === 'reversed' ||
      (movement.kind === 'received' && movement.useId !== null && voided.has(movement.useId))
    ) {
      move(movement);
      voidedPieces += placeQtyAll(movement);
      const source = movement.useId ?? movement.id;
      if (movement.kind === 'reversed') {
        const brought = voidedWorth.get(source);
        moved.set(movement.id, brought == null ? null : -brought);
        voidedWorth.set(source, 0);
      } else {
        // Taken out before it came in (a phone's clock ran behind): it never had a worth here.
        const cost = voidedWorth.has(source)
          ? 0
          : movement.unitCost !== null
            ? receiptCost(movement)
            : average === null
              ? null
              : movement.qty * average;
        moved.set(movement.id, cost);
        voidedWorth.set(source, cost);
      }
      at.set(movement.id, average);
      worth.set(movement.id, value + apart());
      continue;
    }
    switch (movement.kind) {
      case 'counted': {
        const before = held.get(movement.place)!;
        const after = movement.counted ?? before + movement.qty;
        held.set(movement.place, after);
        counts.set(movement.id, after - before);
        if (movement.unitCost !== null && (average === null || onlyFree)) {
          // Modal awal: counted stock's price starts the average, never moves one.
          average = movement.unitCost;
          onlyFree = false;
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
        // What they take past (or short of) their frozen worth is a price difference, counted
        // (`repriced`): the pieces carry only their frozen worth to the other store or supplier.
        // Unfrozen, it leaves at the average.
        move(movement);
        const after = total();
        if (movement.unitCost !== null && average !== null) {
          const frozen = (after - onHand) * movement.unitCost;
          const change = after <= 0 ? -value + after * average : Math.max(frozen, -value);
          value += change;
          moved.set(movement.id, frozen);
          if (change !== frozen) repriced.set(movement.id, change - frozen);
          if (after > 0) average = roundedAverage(value, after);
        } else {
          shift(movement, after - onHand, onHand);
          leftWithoutPrice(movement, onHand);
        }
        at.set(movement.id, movement.unitCost ?? average);
        worth.set(movement.id, value + apart());
        continue;
      }
      case 'taken':
      case 'put_back':
      case 'moved':
      case 'sold':
        move(movement);
        shift(movement, total() - onHand, onHand);
        leftWithoutPrice(movement, onHand);
        break;
      case 'received': {
        move(movement);
        if (restocks(movement) && movement.unitCost === null) {
          // Parts back from a transfer or a return, or a supplier's replacement: at the average.
          shift(movement, movement.qty, onHand);
        } else if (movement.unitCost === null) {
          unpriced += 1;
          shift(movement, movement.qty, onHand);
        } else if (
          movement.useKind === 'donor_phone' &&
          onHand !== 0 &&
          (average === null || onHand < 0)
        ) {
          // A part out of a dead phone says nothing about what the others cost: with those not priced
          // yet it waits with them, and below zero it stands in for one that left, at the average.
          shift(movement, movement.qty, onHand);
          if (average !== null) repriced.set(movement.id, movement.qty * average);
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
          if (average === null) {
            // The last pieces to leave are the ones below zero.
            let below = -onHand;
            for (let i = leftUnpriced.length - 1; i >= 0 && below > 0; i -= 1) {
              const left = leftUnpriced[i]!;
              const paid = Math.min(below, left.pieces);
              pricedLater.set(left.id, paid);
              below -= paid;
            }
          }
          value = now;
          onlyFree = movement.useKind === 'donor_phone';
          average = movement.unitCost;
        } else {
          onlyFree &&= movement.useKind === 'donor_phone';
          const cost = receiptCost(movement);
          value += cost;
          moved.set(movement.id, cost);
          // Pieces that left at a rounded average can leave the worth a few rupiah off what is held,
          // but the average always lies between the one before and this price.
          average = Math.min(
            Math.max(
              roundedAverage(value, onHand + movement.qty),
              Math.min(average, movement.unitCost),
            ),
            Math.max(average, movement.unitCost),
          );
        }
        break;
      }
      default: {
        // A new movement kind must say how it moves the average.
        const unhandled: never = movement.kind;
        throw new Error(`no cost rule for movement kind ${String(unhandled)}`);
      }
    }
    if (back.length > 0) moved.set(movement.id, (moved.get(movement.id) ?? 0) - amountOf(back));
    at.set(movement.id, average);
    worth.set(movement.id, value + apart());
  }
  // While the item is Titip jual, what a piece costs now is its payout.
  const now = terms.length === 0 ? null : termsAt(Number.MAX_SAFE_INTEGER);
  if (now !== null) average = now.payout;
  // A product with a zero (a part at Rp 0, none on hand) can come out as -0, which reads "-Rp 0".
  return {
    average: average === null ? null : plain(average),
    value: plain(value),
    unpriced,
    at: plainValues(at),
    moved: plainValues(moved),
    worth: plainValues(worth),
    counts: plainValues(counts),
    repriced: plainValues(repriced),
    pricedLater,
    consigned,
    owed,
  };
}

/** `n`, with -0 as 0. */
function plain(n: number): number {
  return n === 0 ? 0 : n;
}

function plainValues<T extends number | null>(map: Map<string, T>): Map<string, T> {
  for (const [key, n] of map) if (n === 0) map.set(key, 0 as T);
  return map;
}

/** What a movement changed the store's pieces by, over every place. */
function placeQtyAll(movement: CostMovement): number {
  return STOCK_PLACES.reduce((sum, place) => sum + placeQty(movement, place), 0);
}

/**
 * The movement kinds by which Titip jual pieces are gone for good or come back, so the store owes
 * their supplier (or no longer does): a take for a servisan and its put-back, a sale and its
 * cancel or return. A count is handled apart. Receipts, sends and moves owe nothing: the pieces
 * are still the supplier's, here, at another store or back with them.
 */
function owedKind(kind: MovementKind): boolean {
  switch (kind) {
    case 'taken':
    case 'put_back':
    case 'sold':
      return true;
    case 'counted':
    case 'received':
    case 'sent':
    case 'moved':
    case 'reversed':
      return false;
    default: {
      const unhandled: never = kind;
      throw new Error(`no Titip jual rule for movement kind ${String(unhandled)}`);
    }
  }
}

/**
 * What a store held of one part just before a moment, by place, and the average it stood at then:
 * each place from its latest count, plus every movement after it, as `onHandBefore` reads a shelf,
 * and what it was worth then.
 */
export function heldBefore(
  movements: readonly CostMovement[],
  fold: Pick<CostFold, 'at' | 'worth' | 'consigned'>,
  beforeMs: number,
): {
  readonly held: ReadonlyMap<StockPlace, number>;
  readonly average: number | null;
  readonly value: number;
  /** What the usable pieces (not Rusak) were worth: all of it when none are in Rusak. */
  readonly usable: number | null;
} {
  const ordered = inTimeOrder(movements) ? movements : [...movements].sort(byTime);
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
  // Titip jual pieces are the supplier's: held, but worth nothing of the store's.
  const usable =
    last !== undefined && fold.consigned.has(last.id)
      ? 0
      : average === null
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
 * here yet (no price on any movement but a voided receipt or a part out of a dead phone, no
 * average). Undefined otherwise.
 */
export function openingCount<T extends CostMovement>(
  movements: readonly T[],
  fold: Pick<CostFold, 'average'>,
): T | undefined {
  const voided = new Set(
    movements.flatMap((m) => (m.kind === 'reversed' && m.useId !== null ? [m.useId] : [])),
  );
  const priced = movements.some(
    (m) =>
      m.unitCost !== null &&
      m.useKind !== 'donor_phone' &&
      !(m.useId !== null && voided.has(m.useId)),
  );
  // An average of 0 with nothing priced is parts out of dead phones alone.
  if ((fold.average ?? 0) !== 0 || priced) return undefined;
  return movements
    .filter((m) => m.kind === 'counted' && m.place === 'stock' && (m.counted ?? 0) > 0)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))[0];
}

/** The count that holds the part's Modal awal, once typed: where a mistyped one is corrected. */
export function openingPriced<T extends CostMovement>(movements: readonly T[]): T | undefined {
  return movements.find((m) => m.kind === 'counted' && m.unitCost !== null);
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

/** What one movement changed a store's usable stock of a part by. */
export interface StockChange<M> {
  readonly movement: M;
  /** Never 0: a count that matched, or a move inside Rusak, changes nothing. */
  readonly pieces: number;
}

/**
 * A part's usable stock over a stretch of days: what was there just before `fromMs`, and every
 * change to it before `beforeMs`, oldest first. A count changes it by what it found against what
 * was there, so opening plus the changes is always what is left (as `heldBefore` reads it).
 */
export function stockFlow<M extends CostMovement>(
  movements: readonly M[],
  fromMs: number,
  beforeMs: number,
): { readonly opening: number; readonly changes: readonly StockChange<M>[] } {
  const ordered = inTimeOrder(movements) ? movements : [...movements].sort(byTime);
  let held = 0;
  let opening = 0;
  const changes: StockChange<M>[] = [];
  for (const movement of ordered) {
    if (movement.at >= beforeMs) break;
    const pieces =
      movement.kind === 'counted' && movement.counted !== null
        ? movement.place === 'stock'
          ? movement.counted - held
          : 0
        : placeQty(movement, 'stock');
    held += pieces;
    if (movement.at < fromMs) opening = held;
    else if (pieces !== 0) changes.push({ movement, pieces });
  }
  return { opening, changes };
}
