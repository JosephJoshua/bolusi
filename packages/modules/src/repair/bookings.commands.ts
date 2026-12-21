// The counter's bookings ("Janji servis"): make one, change it, cancel it, and remember that the
// customer was reminded. The customer coming is recorded by the intake itself (commands.ts
// `openTicket`). Whether each may be recorded is its rule's (rules.ts, booking-machine.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { getBookingQuery, type BookingRow } from './bookings.queries.js';
import { REPAIR_BOOKING_ENTITY, REPAIR_OP } from './constants.js';
import { zPhone } from './phone-input.js';
import { bookingDetailsPayload, type BookingDetailsPayload } from './operations.js';

type Result = Promise<CommandHandlerResult<{ bookingId: string }>>;

export function bookingOp(ctx: CommandContext, bookingId: string, type: string, payload = {}) {
  return ctx.op({ type, entityType: REPAIR_BOOKING_ENTITY, entityId: bookingId, payload });
}

export async function loadBooking(ctx: CommandContext, bookingId: string): Promise<BookingRow> {
  return (await ctx.query(getBookingQuery, { bookingId })).rows[0]!;
}

export const makeBookingInput = bookingDetailsPayload.extend({ customerPhone: zPhone });
export type MakeBookingInput = z.input<typeof makeBookingInput>;

export async function makeBookingHandler(
  input: z.output<typeof makeBookingInput>,
  ctx: CommandContext,
): Result {
  const bookingId = ctx.newId();
  return { ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingMade, input)], result: { bookingId } };
}

export const changeBookingInput = makeBookingInput.extend({ bookingId: z.string().min(1) });
export type ChangeBookingInput = z.input<typeof changeBookingInput>;

/** The details a booking holds now, as its next change would say them. */
function detailsOf(booking: BookingRow): BookingDetailsPayload {
  return {
    customerName: booking.customerName,
    customerPhone: booking.customerPhone,
    device: { brand: booking.deviceBrand, model: booking.deviceModel },
    repairTypes: booking.repairTypes.map(({ item, label }) => ({ item, label })),
    problem: booking.problem,
    at: booking.at,
  };
}

/** What a booking says, in one fixed order: equal for two bookings that say the same. */
function wording(details: BookingDetailsPayload): string {
  return JSON.stringify([
    details.customerName,
    details.customerPhone,
    details.device.brand,
    details.device.model,
    details.repairTypes.map((type) => [type.item, type.label]),
    details.problem,
    details.at,
  ]);
}

export async function changeBookingHandler(
  { bookingId, ...details }: z.output<typeof changeBookingInput>,
  ctx: CommandContext,
): Result {
  const booking = await loadBooking(ctx, bookingId);
  if (wording(detailsOf(booking)) === wording(details)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'at', issue: 'nothing changed' },
      'the booking already says this',
    );
  }
  return {
    ops: [bookingOp(ctx, booking.id, REPAIR_OP.bookingChanged, details)],
    result: { bookingId },
  };
}

export const bookingStepInput = z.object({ bookingId: z.string().min(1) }).strict();

export async function cancelBookingHandler(
  { bookingId }: z.output<typeof bookingStepInput>,
  ctx: CommandContext,
): Result {
  return { ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingCancelled)], result: { bookingId } };
}

/** WhatsApp was opened with the reminder written; the person sends it there. */
export async function recordBookingReminderHandler(
  { bookingId }: z.output<typeof bookingStepInput>,
  ctx: CommandContext,
): Result {
  return { ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingReminded)], result: { bookingId } };
}
