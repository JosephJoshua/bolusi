// The sparepart a booking's repair needs (product-scope.md, "Bookings and the technician queue"): the
// store gets it in before the customer comes, and the booking says whether it is there yet.
//
// Platform-free.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { roundToPack } from '../inventory/reorder.js';
import type { ReorderRow } from '../inventory/reorder-plan.js';
import { bookingExpected } from './booking-machine.js';
import type { RepairDatabase } from './schema.js';

/** A booking still to come whose repair needs a part. */
export interface WaitingBooking {
  readonly bookingId: string;
  readonly itemId: string;
  /** The hour the customer comes. */
  readonly at: number;
}

/** The store's bookings still to come that need a part, the next to come first. */
export async function bookingsNeedingParts(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  now: number,
): Promise<WaitingBooking[]> {
  const rows = await db
    .selectFrom('repairBookings')
    .select(['id', 'partItemId', 'slotAt', 'requestedAt', 'confirmedAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('partItemId', 'is not', null)
    .where('arrivedAt', 'is', null)
    .where('cancelledAt', 'is', null)
    .orderBy('slotAt')
    .orderBy('madeAt')
    .orderBy('id')
    .execute();
  return rows.flatMap((row) => {
    const at = Number(row.slotAt);
    const { requestedAt, confirmedAt } = row;
    const facts = { at, requestedAt, confirmedAt, arrivedAt: null, cancelledAt: null };
    return row.partItemId !== null && bookingExpected(facts, now)
      ? [{ bookingId: row.id, itemId: row.partItemId, at }]
      : [];
  });
}

/**
 * Whether the part a booking needs is there: on the shelf, on its way (asked of another store or
 * ordered), on an order still being written, or none of these.
 */
export type BookingPartState = 'here' | 'coming' | 'drafted' | 'missing';

export interface BookingPartStanding {
  readonly itemId: string;
  readonly state: BookingPartState;
  /** The store it is restocked from, to ask at once; null when it is bought from a supplier. */
  readonly source: { readonly id: string; readonly name: string | null } | null;
  /** How many the store is short of, for everyone waiting for this part. */
  readonly short: number;
  /** A supplier's Titip jual: only that supplier brings more, no order does. */
  readonly consigned: boolean;
}

/** A part waited for here, as inventory's `waitedItems` tells it. */
interface WaitedPart {
  readonly id: string;
  readonly onHand: number;
  readonly consignedBy: string | null;
  readonly tickets: readonly unknown[];
  readonly bookings: readonly Pick<WaitingBooking, 'bookingId'>[];
}

/**
 * How each booking's part stands. One piece serves one customer: the servisan already in the store
 * come first, then the bookings by the hour they come, over what is here, then what is on its way.
 * `reorders` is null where this device may not know what is on its way: only a part that is here is
 * then told of, as any other may be ordered already.
 */
export function bookingPartStandings(
  waited: readonly WaitedPart[],
  reorders: ReadonlyMap<
    string,
    Pick<ReorderRow, 'coming' | 'drafted' | 'source' | 'packSize'>
  > | null,
): ReadonlyMap<string, BookingPartStanding> {
  const standings = new Map<string, BookingPartStanding>();
  for (const part of waited) {
    const reorder = reorders?.get(part.id);
    const here = Math.max(0, part.onHand);
    const coming = here + (reorder?.coming ?? 0);
    const drafted = coming + (reorder?.drafted ?? 0);
    const wanted = part.tickets.length + part.bookings.length;
    const source = reorder?.source ?? null;
    const shared = {
      itemId: part.id,
      consigned: part.consignedBy !== null,
      source: source?.kind === 'store' ? { id: source.id, name: source.name } : null,
      short: roundToPack(wanted - drafted, reorder?.packSize ?? null),
    };
    part.bookings.forEach(({ bookingId }, index) => {
      const place = part.tickets.length + index;
      if (reorders === null && place >= here) return;
      standings.set(bookingId, {
        ...shared,
        state:
          place < here
            ? 'here'
            : place < coming
              ? 'coming'
              : place < drafted
                ? 'drafted'
                : 'missing',
      });
    });
  }
  return standings;
}
