// Smart reordering (owner decision 2026-12-16): how much of a part a store needs, worked out from
// how fast it goes and how long a new supply takes to arrive. Pure numbers, shared by the device
// (Barang's "Perlu dipesan", a part's page, Belanja and Minta barang) and the server (Tanya AI's
// count of parts to order), so every place says the same.
//
// - Daily use: what the store used in the last `REORDER_USE_DAYS`, over the days the part was on the
//   shelf. A part that sold out is not taken for a slow one.
// - Arrival days: learned per supply source (a supplier, or the Gudang or store that sends it) from
//   how long its past supplies took to arrive; the owner may set them instead.
// - Pesan saat sisa: enough for the arrival days and a few safety days. Below it, order.
// - Waiting: the pieces a servisan here waits for or a booking needs are not free to sell, so they
//   are ordered first, also for a part never used before.
// - Pesan: enough to reach the next order too ("Pesan tiap", a store setting), less what is on its
//   way, rounded up to whole packs. The owner's own number wins over the worked-out one, and 0 means
//   the part is not ordered again, but for who waits for it.

import { storeDayBounds } from '@bolusi/schemas';

export const DAY_MS = 86_400_000;

/** The days of use a part's speed is counted from. */
export const REORDER_USE_DAYS = 60;
/** A part on the shelf fewer days than this still counts this many: a week's sales say little. */
export const REORDER_MIN_SHELF_DAYS = 7;
/** The days a supply is taken to need until it has once arrived, and the most anyone may set. */
export const DEFAULT_ARRIVAL_DAYS = 14;
export const MAX_ARRIVAL_DAYS = 90;
/** The past supplies of a source its arrival days are learned from: the latest, within this time. */
export const ARRIVAL_HISTORY_DAYS = 180;
export const ARRIVAL_HISTORY_SUPPLIES = 8;
/** Kept beyond the arrival days for a late supply or a busy week; more when arrivals vary more. */
export const MIN_SAFETY_DAYS = 3;
/** "Pesan tiap": how often a store orders, by default and at most. */
export const DEFAULT_ORDER_EVERY_DAYS = 14;
export const MAX_ORDER_EVERY_DAYS = 60;

/** One past supply of a source: when it was asked for, and when the first of it arrived. */
export interface PastSupply {
  readonly askedAt: number;
  readonly arrivedAt: number;
}

export interface ArrivalDays {
  /** The days a new supply from this source is counted to take. */
  readonly days: number;
  /** Kept on top for a late one: the spread of past arrivals, at least `MIN_SAFETY_DAYS`. */
  readonly safetyDays: number;
  /** Where `days` comes from: the owner's number, past supplies, or the default. */
  readonly from: 'set' | 'learned' | 'default';
  /** How many past supplies it was learned from. */
  readonly supplies: number;
}

/** Days rounded up, but an hour or less over a whole day stays that day (clock and sync noise). */
function wholeDays(days: number): number {
  return Math.ceil(days - 1 / 24);
}

/**
 * A source's arrival days: the owner's number when set; else the middle of its latest supplies, with
 * the slowest of them above that as safety; else the default.
 */
export function arrivalDays(past: readonly PastSupply[], set: number | null): ArrivalDays {
  const took = past
    .map((supply) => Math.max(0, supply.arrivedAt - supply.askedAt) / DAY_MS)
    .sort((a, b) => a - b);
  if (set !== null) {
    return { days: set, safetyDays: MIN_SAFETY_DAYS, from: 'set', supplies: took.length };
  }
  if (took.length === 0) {
    return {
      days: DEFAULT_ARRIVAL_DAYS,
      safetyDays: MIN_SAFETY_DAYS,
      from: 'default',
      supplies: 0,
    };
  }
  const middle = Math.floor(took.length / 2);
  const median = took.length % 2 === 1 ? took[middle]! : (took[middle - 1]! + took[middle]!) / 2;
  const days = Math.max(1, wholeDays(median));
  const slowest = wholeDays(took[took.length - 1]!);
  return {
    days,
    safetyDays: Math.max(MIN_SAFETY_DAYS, slowest - days),
    from: 'learned',
    supplies: took.length,
  };
}

/**
 * How many whole days a supply asked for at `askedAt` has been waited for, once that is longer than
 * the source needs with its safety days; null while it may still be on time.
 */
export function daysOverdue(askedAt: number, arrival: ArrivalDays, now: number): number | null {
  // Store days, as the dates on screen count.
  const waited = Math.round((storeDayBounds(now).start - storeDayBounds(askedAt).start) / DAY_MS);
  return waited > arrival.days + arrival.safetyDays ? waited : null;
}

/** One change to a part's stock, in the order it happened, as stock is counted. */
export interface StockChange {
  readonly at: number;
  /** What it changed usable stock by (a count's difference is ignored: `counted` sets it). */
  readonly qty: number;
  /** For a count: how many were counted, which the stock becomes. Null otherwise. */
  readonly counted: number | null;
  /** It was use: taken for a servisan, sold, put back (negative use), or sent on by a Gudang. */
  readonly use: boolean;
}

export interface PartSpeed {
  /** Used in the window (taken and sold, less put back and returned). */
  readonly used: number;
  /** The days of the window the part was on the shelf at some point. */
  readonly shelfDays: number;
  /** Pieces a day: `used` over the shelf days, at least `REORDER_MIN_SHELF_DAYS` of them. */
  readonly perDay: number;
  /** The stock after every change given. */
  readonly stock: number;
}

/**
 * How fast a part goes: `opening` is its stock at `since`, `changes` every change after it (sorted
 * as stock counts them), `until` the end of the window. Days are counted back from `until`, so a
 * day is any 24 hours, whatever the clock says.
 */
export function partSpeed(
  opening: number,
  changes: readonly StockChange[],
  since: number,
  until: number,
): PartSpeed {
  const days = Math.max(1, Math.ceil((until - since) / DAY_MS));
  let stock = opening;
  let used = 0;
  let shelfDays = 0;
  let next = 0;
  for (let day = 0; day < days; day += 1) {
    const end = Math.min(until, since + (day + 1) * DAY_MS);
    let onShelf = stock > 0;
    while (next < changes.length && changes[next]!.at < end) {
      const change = changes[next]!;
      next += 1;
      if (change.at < since) continue;
      stock = change.counted ?? stock + change.qty;
      if (change.use) {
        used -= change.qty;
        // A piece went: it was there.
        if (change.qty < 0) onShelf = true;
      }
      if (stock > 0) onShelf = true;
    }
    if (onShelf) shelfDays += 1;
  }
  for (const change of changes.slice(next)) stock = change.counted ?? stock + change.qty;
  used = Math.max(0, used);
  return {
    used,
    shelfDays,
    perDay: used === 0 ? 0 : used / Math.max(shelfDays, REORDER_MIN_SHELF_DAYS),
    stock,
  };
}

export interface ReorderInput {
  /** Pieces a day (`partSpeed`). */
  readonly perDay: number;
  /** Usable stock here now. */
  readonly onHand: number;
  /** Pieces servisan here wait for or bookings need: taken from the shelf before any use. */
  readonly waiting: number;
  /** Ordered or asked for and still to arrive (not counting drafts). */
  readonly coming: number;
  /** On order drafts not sent yet: they cover the need, but someone still has to send them. */
  readonly drafted: number;
  /** The owner's "Pesan saat sisa" for this store, 0 for never again, or null to work it out. */
  readonly set: number | null;
  readonly arrival: Pick<ArrivalDays, 'days' | 'safetyDays'>;
  /** The store's "Pesan tiap". */
  readonly orderEveryDays: number;
  /** Pieces in the supplier's pack, or null when bought by the piece. */
  readonly packSize: number | null;
}

export interface Reorder {
  /** "Pesan saat sisa": below this (counting what is coming), the part is ordered. 0: never. */
  readonly orderAt: number;
  /** What Bolusi works out for `orderAt`, whatever the owner set. */
  readonly worked: number;
  /** What to order now: 0 when nothing is needed or drafts already cover it. */
  readonly qty: number;
  /** What an order brings the stock up to, counting what is coming: enough until the next one. */
  readonly upTo: number;
  /** Below `orderAt` counting what is coming (not when set to never), or too few for who waits. */
  readonly needed: boolean;
  /** Whole days the shelf lasts at this speed; null when it does not move, 0 when who waits needs more. */
  readonly daysLeft: number | null;
  /** It runs out before a supply asked for today could arrive. */
  readonly runsOutFirst: boolean;
}

/** What a part needs now (see the file header). */
export function reorder(input: ReorderInput): Reorder {
  // Below 0: fewer on the shelf than who waits for the part needs.
  const free = Math.max(0, input.onHand) - input.waiting;
  const cover = input.arrival.days + input.arrival.safetyDays;
  const worked = Math.ceil(input.perDay * cover - 1e-9);
  const orderAt = input.set ?? worked;
  const cycle = Math.ceil(input.perDay * input.orderEveryDays - 1e-9);
  const target =
    input.set === null
      ? Math.ceil(input.perDay * (cover + input.orderEveryDays) - 1e-9)
      : input.set === 0
        ? 0
        : input.set + cycle;
  const position = free + input.coming;
  const needed = position < Math.max(0, orderAt);
  const qty = needed ? roundToPack(target - position - input.drafted, input.packSize) : 0;
  const daysLeft = free < 0 ? 0 : input.perDay > 0 ? Math.floor(free / input.perDay + 1e-9) : null;
  return {
    orderAt,
    worked,
    qty,
    upTo: target,
    needed,
    daysLeft,
    runsOutFirst: needed && input.perDay > 0 && position / input.perDay < input.arrival.days,
  };
}

/** `qty` pieces up to whole packs of `packSize`; nothing when `qty` is not above 0. */
export function roundToPack(qty: number, packSize: number | null): number {
  if (qty <= 0) return 0;
  return packSize !== null && packSize > 1 ? Math.ceil(qty / packSize) * packSize : qty;
}
