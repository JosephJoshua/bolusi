// A customer's request from the store's booking page, checked against the store's records before the
// server records it as `repair.booking_requested` (product-scope.md, "Bookings and the technician
// queue"). The page is open to anyone who has its address, so what may wait unanswered is bounded:
// a few per phone number, and a number the store can still work through. Server side, read only.
import type { BookingRequestRefusal, PublicBookingRequest } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { HOUR_MS, pageHours } from './booking-machine.js';
import { normalizePhone, phoneInvalid } from './contact.js';
import type { BookingDetailsPayload } from './operations.js';
import type { RepairDatabase } from './schema.js';

/** Requests one number may have waiting for an answer. */
export const MAX_WAITING_PER_PHONE = 3;
/** Requests still ahead a store may have waiting before its page asks customers to chat instead. */
export const MAX_WAITING_PER_STORE = 50;

export interface BookingPageLink {
  readonly tenantId: string;
  readonly storeId: string;
}

export type BookingRequestWrite =
  | { readonly kind: 'write'; readonly payload: BookingDetailsPayload }
  | { readonly kind: 'refused'; readonly reason: BookingRequestRefusal };

const refused = (reason: BookingRequestRefusal): BookingRequestWrite => ({
  kind: 'refused',
  reason,
});

export async function bookingRequestWrite(
  db: Kysely<RepairDatabase>,
  link: BookingPageLink,
  request: PublicBookingRequest,
  now: number,
): Promise<BookingRequestWrite> {
  if (!pageHours(request.at, now).includes(request.at)) return refused('timePassed');
  const phone = normalizePhone(request.phone);
  if (phone === null || phoneInvalid(request.phone)) return refused('phoneInvalid');
  const waiting = await db
    .selectFrom('repairBookings')
    .select(['customerPhone', 'slotAt'])
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .where('requestedAt', 'is not', null)
    .where('confirmedAt', 'is', null)
    .where('cancelledAt', 'is', null)
    .where('arrivedAt', 'is', null)
    // One nobody answered in time takes no one else's place.
    .where('slotAt', '>', now - HOUR_MS)
    .limit(MAX_WAITING_PER_STORE)
    .execute();
  const theirs = waiting.filter((row) => row.customerPhone === phone);
  if (
    theirs.length >= MAX_WAITING_PER_PHONE ||
    theirs.some((row) => Number(row.slotAt) === request.at)
  ) {
    return refused('alreadySent');
  }
  if (waiting.length >= MAX_WAITING_PER_STORE) return refused('busy');
  return {
    kind: 'write',
    payload: {
      customerName: request.name,
      customerPhone: phone,
      device: { brand: request.brand, model: request.model },
      repairTypes: [],
      problem: request.problem,
      at: request.at,
    },
  };
}

/** The store as its booking page shows it; null when the page was turned off meanwhile. */
export async function readBookingPageStore(
  db: Kysely<RepairDatabase>,
  link: BookingPageLink,
  storeName: string,
): Promise<{ readonly name: string; readonly address: string; readonly phone: string } | null> {
  const on = await db
    .selectFrom('repairBookingLinks')
    .select('code')
    .where('storeId', '=', link.storeId)
    .where('tenantId', '=', link.tenantId)
    .where('code', 'is not', null)
    .executeTakeFirst();
  if (on === undefined) return null;
  const settings = await db
    .selectFrom('repairStorePrintSettings')
    .select(['name', 'address', 'phone'])
    .where('storeId', '=', link.storeId)
    .where('tenantId', '=', link.tenantId)
    .executeTakeFirst();
  return {
    name: settings?.name ?? storeName,
    address: settings?.address ?? '',
    phone: settings?.phone ?? '',
  };
}

/** Whether this request is recorded already: it was sent again after an answer that was lost. */
export async function bookingRecorded(
  db: Kysely<RepairDatabase>,
  link: BookingPageLink,
  bookingId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('repairBookings')
    .select('id')
    .where('id', '=', bookingId)
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .executeTakeFirst();
  return row !== undefined;
}
