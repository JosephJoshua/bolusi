// What a store can still claim from its suppliers ("Siap diklaim"), worked out on every read from
// the stock movements; nothing is stored. One function for every reader (the list, Perlu dicek), so
// they never disagree.
//
// For one part in one store, Rusak is a queue of pieces, oldest first. Every move into Rusak whose
// cause is the supplier's is a lot of claimable pieces; pieces that came in any other way (store
// damage, pieces a supplier refused and sent back, a count) are in the queue but never claimable,
// so nothing is claimed twice. Every move out takes pieces off the queue: a return to a supplier
// takes the oldest claimable pieces first, then the others; anything else (a count that wrote
// pieces off, an owner moving some back to stock) takes the oldest of all. What is left of each lot
// is claimable.
//
// Movements are ordered by the time their device gave them, and device clocks differ. So a move out
// that finds fewer pieces than it took is not dropped: what it still owes comes off the pieces
// stamped after it, as they come. A lot stamped later than the return that really took it is used
// up all the same, and Rusak never holds claimable pieces it does not hold.
//
// Each lot keeps its own supplier and deadline: the part's last delivery at this store on or before
// it went to Rusak, and that supplier's warranty days from the delivery's day. A part that only
// came from another store (Kiriman) takes that store's last delivery instead.
import { storeDayBounds } from '@bolusi/schemas';
import { returnStage } from '../returns/machine.js';

const DAY_MS = 86_400_000;

/** A claim this close to its deadline, in store days, is said to be running out. */
export const CLAIM_SOON_DAYS = 2;
/** A claim past its deadline stays among the reminders this many store days, then only in the list. */
export const CLAIM_LATE_SHOWN_DAYS = 3;
/** A return with parts still at the supplier this many days after it left is worth a nudge. */
export const RETURN_UNANSWERED_DAYS = 14;

export const MAX_WARRANTY_DAYS = 3650;

/**
 * One change to what Rusak holds of the part. `lot`: pieces in with the supplier as their cause.
 * `return`: pieces out on a return to a supplier. `other`: any other change, in or out.
 */
export interface ClaimMoveInput {
  readonly id: string;
  readonly at: number;
  /** What it changed Rusak by: positive in, negative out. */
  readonly qty: number;
  readonly kind: 'lot' | 'return' | 'other';
}

/** A standing delivery of the part from a supplier. */
export interface ClaimDeliveryInput {
  readonly at: number;
  readonly supplierId: string;
}

export interface ClaimPartInput {
  /** What Rusak holds of the part now. */
  readonly rusak: number;
  /** Every movement that changed what Rusak holds of the part. */
  readonly moves: readonly ClaimMoveInput[];
  /** The part's deliveries at this store. */
  readonly deliveries: readonly ClaimDeliveryInput[];
  /**
   * Its deliveries at the stores that sent it here, for a lot no delivery at this store came
   * before. Empty where the reader holds none of them.
   */
  readonly elsewhere?: readonly ClaimDeliveryInput[];
  /** The warranty days for this part from a supplier: the part's own, else the supplier's, else null. */
  readonly daysOf: (supplierId: string) => number | null;
}

export interface ClaimLot {
  /** The move into Rusak these pieces came by. */
  readonly movementId: string;
  /** When they went into Rusak. */
  readonly at: number;
  /** Pieces of it still claimable. */
  readonly qty: number;
  /** Who delivered the part last before that; null when no delivery is on record. */
  readonly supplierId: string | null;
  readonly deliveredAt: number | null;
  /** The last moment the supplier's warranty covers; null with no delivery or no days. */
  readonly deadline: number | null;
}

/** The last moment of a warranty of `days` on a delivery: the end of that store day. */
export function claimDeadline(deliveredAt: number, days: number): number {
  return storeDayBounds(deliveredAt).start + (days + 1) * DAY_MS - 1;
}

const byTime = (a: { at: number; id: string }, b: { at: number; id: string }) =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface Pieces {
  readonly id: string;
  readonly at: number;
  readonly claimable: boolean;
  left: number;
}

/** Takes up to `qty` off `pieces`, oldest first; returns what it could not take. */
function take(pieces: readonly Pieces[], qty: number, only?: (one: Pieces) => boolean): number {
  let out = qty;
  for (const one of pieces) {
    if (out === 0) break;
    if (only !== undefined && !only(one)) continue;
    const used = Math.min(one.left, out);
    one.left -= used;
    out -= used;
  }
  return out;
}

/** One part's claimable lots at one store, oldest first. */
export function claimableLots(input: ClaimPartInput): ClaimLot[] {
  const queue: Pieces[] = [];
  // What moves out still owe, taken off pieces stamped after them: a return's off the next
  // claimable pieces, anything else's off the next pieces of any kind.
  let owedByReturns = 0;
  let owedByOthers = 0;
  for (const move of [...input.moves].sort(byTime)) {
    if (move.qty > 0) {
      const pieces = {
        id: move.id,
        at: move.at,
        claimable: move.kind === 'lot',
        left: move.qty,
      };
      queue.push(pieces);
      if (pieces.claimable) owedByReturns = take([pieces], owedByReturns);
      owedByOthers = take([pieces], owedByOthers);
    } else if (move.kind === 'return') {
      const beyondLots = take(queue, -move.qty, (one) => one.claimable);
      owedByReturns += take(queue, beyondLots);
    } else {
      owedByOthers += take(queue, -move.qty);
    }
  }
  // A return still owed pieces sent ones that were never claimable.
  take(queue, owedByReturns);
  const lots = queue.filter((one) => one.claimable);
  // Never more than Rusak holds: the oldest lots give way first.
  take(lots, Math.max(0, lots.reduce((sum, lot) => sum + lot.left, 0) - Math.max(0, input.rusak)));
  const lastBefore = (deliveries: readonly ClaimDeliveryInput[], at: number) =>
    [...deliveries]
      .sort((a, b) => a.at - b.at)
      .filter((one) => one.at <= at)
      .at(-1) ?? null;
  return lots
    .filter((lot) => lot.left > 0)
    .map((lot) => {
      const delivery =
        lastBefore(input.deliveries, lot.at) ?? lastBefore(input.elsewhere ?? [], lot.at);
      const days = delivery === null ? null : input.daysOf(delivery.supplierId);
      return {
        movementId: lot.id,
        at: lot.at,
        qty: lot.left,
        supplierId: delivery?.supplierId ?? null,
        deliveredAt: delivery?.at ?? null,
        deadline: delivery === null || days === null ? null : claimDeadline(delivery.at, days),
      };
    });
}

/** How a deadline reads at `now`: no deadline, time left, running out, or past. */
export type ClaimUrgency = 'none' | 'ok' | 'soon' | 'late';

/** Whole store days from `now`'s day to the deadline's day: 0 on its last day, negative once past. */
export function claimDaysLeft(deadline: number, now: number): number {
  return Math.round((storeDayBounds(deadline).start - storeDayBounds(now).start) / DAY_MS);
}

export function claimUrgency(deadline: number | null, now: number): ClaimUrgency {
  if (deadline === null) return 'none';
  if (now > deadline) return 'late';
  return claimDaysLeft(deadline, now) <= CLAIM_SOON_DAYS ? 'soon' : 'ok';
}

/**
 * Whether Perlu dicek reminds of a lot at `now`: its deadline is within `CLAIM_SOON_DAYS`, or passed
 * no more than `CLAIM_LATE_SHOWN_DAYS` ago. Older ones stay in "Siap diklaim" as "Lewat garansi".
 */
export function claimReminds(deadline: number | null, now: number): boolean {
  if (deadline === null) return false;
  const left = claimDaysLeft(deadline, now);
  return left <= CLAIM_SOON_DAYS && left >= -CLAIM_LATE_SHOWN_DAYS;
}

/** Whether a return with `open` pieces still at the supplier has waited long enough to nudge. */
export function returnUnanswered(sentAt: number, open: number, now: number): boolean {
  return returnStage({ open }) === 'out' && now - sentAt >= RETURN_UNANSWERED_DAYS * DAY_MS;
}
