// The store's bookings ("Janji servis", product-scope.md "Bookings and the technician queue").
//
// - `listBookings`: the bookings from a time on, in the order customers come.
// - `getBooking`: one booking.
// - `bookingLink`: the store's booking page; no row while it is off.
import { z } from 'zod';

import { DomainError, type QueryContext, type QueryPage } from '@bolusi/core';
import { zMsEpoch } from '@bolusi/schemas';

import { userNames } from '../shared/user-names.js';
import { REPAIR_BOOKING_ENTITY, REPAIR_PERMISSION } from './constants.js';
import type { RecordedOption } from './queries.js';
import type { RepairDatabase } from './schema.js';

type Qctx = QueryContext<RepairDatabase>;

export interface BookingRow {
  readonly id: string;
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly deviceBrand: string;
  readonly deviceModel: string;
  /** The repairs asked for, as the store's list named them. */
  readonly repairTypes: readonly RecordedOption[];
  readonly problem: string;
  /** The start of the booked hour. */
  readonly at: number;
  readonly madeAt: number;
  readonly madeByName: string | null;
  /** The latest reminder since the time was agreed; null when none. */
  readonly remindedAt: number | null;
  readonly remindedByName: string | null;
  readonly cancelledAt: number | null;
  readonly cancelledByName: string | null;
  readonly arrivedAt: number | null;
  /** When the customer asked for it on the store's page; null for one the counter made. */
  readonly requestedAt: number | null;
  /** The hour they asked for, whatever was proposed since. */
  readonly requestedSlotAt: number | null;
  /** The store's latest ask to come at another time, which `at` then holds. */
  readonly proposedAt: number | null;
  readonly proposedByName: string | null;
  readonly confirmedAt: number | null;
  readonly confirmedByName: string | null;
  /** The part from the store's Barang its repair needs; null when none was picked. */
  readonly part: { readonly itemId: string; readonly name: string } | null;
  /** The servisan it became. */
  readonly ticketId: string | null;
  readonly ticketNumber: string | null;
}

function bookingsOf(qctx: Qctx) {
  return qctx.db
    .selectFrom('repairBookings as b')
    .leftJoin('repairTickets as t', 't.id', 'b.ticketId')
    .selectAll('b')
    .select('t.ticketNumber')
    .where('b.tenantId', '=', qctx.tenantId)
    .where('b.storeId', '=', qctx.storeId);
}

type RawBooking = Awaited<ReturnType<ReturnType<typeof bookingsOf>['execute']>>[number];

const time = (value: number | string | null) => (value === null ? null : Number(value));

async function toBookings(qctx: Qctx, rows: readonly RawBooking[]): Promise<BookingRow[]> {
  const names = await userNames(
    qctx.db,
    rows.flatMap((row) => [
      row.madeBy,
      row.remindedBy,
      row.cancelledBy,
      row.proposedBy,
      row.confirmedBy,
    ]),
  );
  const nameOf = (id: string | null) => (id === null ? null : (names.get(id) ?? null));
  return rows.map((row) => ({
    id: row.id,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    deviceBrand: row.deviceBrand,
    deviceModel: row.deviceModel,
    repairTypes: JSON.parse(row.repairTypesJson) as RecordedOption[],
    problem: row.problem,
    at: Number(row.slotAt),
    madeAt: Number(row.madeAt),
    madeByName: nameOf(row.madeBy),
    remindedAt: time(row.remindedAt),
    remindedByName: nameOf(row.remindedBy),
    cancelledAt: time(row.cancelledAt),
    cancelledByName: nameOf(row.cancelledBy),
    arrivedAt: time(row.arrivedAt),
    requestedAt: time(row.requestedAt),
    requestedSlotAt: time(row.requestedSlotAt),
    proposedAt: time(row.proposedAt),
    proposedByName: nameOf(row.proposedBy),
    confirmedAt: time(row.confirmedAt),
    confirmedByName: nameOf(row.confirmedBy),
    part:
      row.partItemId === null || row.partName === null
        ? null
        : { itemId: row.partItemId, name: row.partName },
    ticketId: row.ticketId,
    ticketNumber: row.ticketNumber,
  }));
}

export const listBookingsInput = z
  .object({
    /** Bookings for this time or later, and every request nobody answered yet. */
    from: zMsEpoch,
  })
  .strict();

export async function listBookingsHandler(
  input: z.infer<typeof listBookingsInput>,
  qctx: Qctx,
): Promise<QueryPage<BookingRow>> {
  const rows = await bookingsOf(qctx)
    .where((eb) =>
      eb.or([
        eb('b.slotAt', '>=', input.from),
        eb.and([
          eb('b.requestedAt', 'is not', null),
          eb('b.confirmedAt', 'is', null),
          eb('b.cancelledAt', 'is', null),
          eb('b.arrivedAt', 'is', null),
        ]),
      ]),
    )
    .orderBy('b.slotAt')
    .orderBy('b.madeAt')
    .orderBy('b.id')
    .execute();
  return { rows: await toBookings(qctx, rows), nextCursor: null };
}

export const listBookingsQuery = {
  name: 'listBookings',
  permission: REPAIR_PERMISSION.read,
  input: listBookingsInput,
  handler: listBookingsHandler,
} as const;

export const getBookingInput = z.object({ bookingId: z.string().min(1) }).strict();

export async function getBookingHandler(
  input: z.infer<typeof getBookingInput>,
  qctx: Qctx,
): Promise<QueryPage<BookingRow>> {
  const rows = await bookingsOf(qctx).where('b.id', '=', input.bookingId).execute();
  if (rows.length === 0) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: REPAIR_BOOKING_ENTITY,
      entityId: input.bookingId,
    });
  }
  return { rows: await toBookings(qctx, rows), nextCursor: null };
}

export const getBookingQuery = {
  name: 'getBooking',
  permission: REPAIR_PERMISSION.read,
  input: getBookingInput,
  handler: getBookingHandler,
} as const;

export interface BookingLinkRow {
  readonly code: string;
}

export const bookingLinkInput = z.object({}).strict();

export async function bookingLinkHandler(
  _input: z.infer<typeof bookingLinkInput>,
  qctx: Qctx,
): Promise<QueryPage<BookingLinkRow>> {
  const row = await qctx.db
    .selectFrom('repairBookingLinks')
    .select('code')
    .where('storeId', '=', qctx.storeId)
    .where('tenantId', '=', qctx.tenantId)
    .executeTakeFirst();
  return { rows: row?.code == null ? [] : [{ code: row.code }], nextCursor: null };
}

export const bookingLinkQuery = {
  name: 'bookingLink',
  permission: REPAIR_PERMISSION.read,
  input: bookingLinkInput,
  handler: bookingLinkHandler,
} as const;
