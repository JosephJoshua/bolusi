// What a store can still claim from its suppliers ("Siap diklaim"), worked out on every read from
// the stock movements; nothing is stored. One function for every reader (the list, Perlu dicek), so
// they never disagree.
//
// For one part in one store: every move into Rusak whose cause is the supplier's is a lot of
// claimable pieces. A return to a supplier sent from Rusak uses up the oldest lots that were there
// when it left, so what is left are the newest; pieces the supplier refused come back to Rusak
// through a receipt, which is no lot, so they are never claimed twice. The lots never number more
// than Rusak holds now (an owner moved some back to stock, a count wrote some off): the oldest go
// first. Each lot keeps its own supplier and deadline: the part's last delivery at this store on or
// before it went to Rusak, and that supplier's warranty days from the delivery's day.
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

/** A move into Rusak with the supplier as its cause. */
export interface ClaimLotInput {
  readonly id: string;
  readonly at: number;
  readonly qty: number;
}

/** Pieces that left Rusak on a return to a supplier. */
export interface ClaimSentInput {
  readonly id: string;
  readonly at: number;
  readonly qty: number;
}

/** A standing delivery of the part at this store. */
export interface ClaimDeliveryInput {
  readonly at: number;
  readonly supplierId: string;
}

export interface ClaimPartInput {
  /** What Rusak holds of the part now. */
  readonly rusak: number;
  readonly lots: readonly ClaimLotInput[];
  readonly sent: readonly ClaimSentInput[];
  readonly deliveries: readonly ClaimDeliveryInput[];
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

/** One part's claimable lots at one store, oldest first. */
export function claimableLots(input: ClaimPartInput): ClaimLot[] {
  const lots = [...input.lots]
    .filter((lot) => lot.qty > 0)
    .sort(byTime)
    .map((lot) => ({ ...lot, left: lot.qty }));
  // Each return uses up the oldest lots that were in Rusak when it left. What it sent beyond them
  // was never claimable (store damage, or parts from before causes were kept) and uses up nothing.
  for (const sent of [...input.sent].sort(byTime)) {
    let out = Math.max(0, sent.qty);
    for (const lot of lots) {
      if (out === 0) break;
      if (byTime(lot, sent) > 0) break;
      const used = Math.min(lot.left, out);
      lot.left -= used;
      out -= used;
    }
  }
  // Never more than Rusak holds: the oldest lots give way first.
  let over = lots.reduce((sum, lot) => sum + lot.left, 0) - Math.max(0, input.rusak);
  for (const lot of lots) {
    if (over <= 0) break;
    const dropped = Math.min(lot.left, over);
    lot.left -= dropped;
    over -= dropped;
  }
  const deliveries = [...input.deliveries].sort((a, b) => a.at - b.at);
  return lots
    .filter((lot) => lot.left > 0)
    .map((lot) => {
      const delivery = deliveries.filter((one) => one.at <= lot.at).at(-1) ?? null;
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
