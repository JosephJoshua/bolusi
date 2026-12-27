// The counter's bookings ("Janji servis"): make one, change it, cancel it, answer one a customer
// asked for on the store's page, and remember that the customer was reminded. The customer coming is recorded by the intake itself (commands.ts
// `openTicket`). Whether each may be recorded is its rule's (rules.ts, booking-machine.ts).
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { getBookingQuery, type BookingRow } from './bookings.queries.js';
import { BOOKING_NONCE_BYTES, bookingCodeFor, bookingNonceFrom } from './booking-link.js';
import { REPAIR_BOOKING_ENTITY, REPAIR_BOOKING_LINK_ENTITY, REPAIR_OP } from './constants.js';
import { zPhone } from './phone-input.js';
import { REPAIR_REFUSALS } from './rules.js';
import { currentHours, openForHour } from './store-hours.js';
import { storeHoursQuery } from './store-hours.queries.js';
import {
  bookingDetailsPayload,
  bookingPartSetPayload,
  bookingTimePayload,
  type BookingDetailsPayload,
} from './operations.js';

type Result = Promise<CommandHandlerResult<{ bookingId: string }>>;

export function bookingOp(ctx: CommandContext, bookingId: string, type: string, payload = {}) {
  return ctx.op({ type, entityType: REPAIR_BOOKING_ENTITY, entityId: bookingId, payload });
}

export async function loadBooking(ctx: CommandContext, bookingId: string): Promise<BookingRow> {
  return (await ctx.query(getBookingQuery, { bookingId })).rows[0]!;
}

/** A booking is made for an hour the store is open. */
async function requireOpen(ctx: CommandContext, at: number): Promise<void> {
  const hours = currentHours((await ctx.query(storeHoursQuery, {})).rows[0]!);
  if (!openForHour(hours, at)) {
    throw REPAIR_REFUSALS.refuseOnDevice('bookingClosed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'at', issue: 'the store is closed then' },
    });
  }
}

export const makeBookingInput = bookingDetailsPayload.extend({ customerPhone: zPhone });
export type MakeBookingInput = z.input<typeof makeBookingInput>;

export async function makeBookingHandler(
  input: z.output<typeof makeBookingInput>,
  ctx: CommandContext,
): Result {
  await requireOpen(ctx, input.at);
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
  if (details.at !== booking.at) await requireOpen(ctx, details.at);
  return {
    ops: [
      bookingOp(ctx, booking.id, REPAIR_OP.bookingChanged, details),
      // The part was picked for the phone it named before.
      ...(booking.part === null ||
      (booking.deviceBrand === details.device.brand && booking.deviceModel === details.device.model)
        ? []
        : [bookingOp(ctx, booking.id, REPAIR_OP.bookingPartSet, { part: null })]),
    ],
    result: { bookingId },
  };
}

export const bookingStepInput = z.object({ bookingId: z.string().min(1) }).strict();

export const cancelBookingInput = bookingStepInput.extend({
  /** "Tolak" on what a customer asked for, not "Batalkan janji". */
  declines: z.boolean().default(false),
});

export async function cancelBookingHandler(
  { bookingId, declines }: z.output<typeof cancelBookingInput>,
  ctx: CommandContext,
): Result {
  return {
    ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingCancelled, { declines })],
    result: { bookingId },
  };
}

/** WhatsApp was opened with the reminder written; the person sends it there. */
export async function recordBookingReminderHandler(
  { bookingId }: z.output<typeof bookingStepInput>,
  ctx: CommandContext,
): Result {
  return { ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingReminded)], result: { bookingId } };
}

export const answerBookingInput = bookingTimePayload.extend({ bookingId: z.string().min(1) });
export type AnswerBookingInput = z.input<typeof answerBookingInput>;

/** "Setujui": the customer comes at `at`, the time they asked for or one agreed with them since. */
export async function confirmBookingHandler(
  { bookingId, at }: z.output<typeof answerBookingInput>,
  ctx: CommandContext,
): Result {
  await requireOpen(ctx, at);
  return {
    ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingConfirmed, { at })],
    result: { bookingId },
  };
}

/** "Usulkan jam lain": the customer is asked on WhatsApp whether `at` suits them. */
export async function proposeBookingTimeHandler(
  { bookingId, at }: z.output<typeof answerBookingInput>,
  ctx: CommandContext,
): Result {
  await requireOpen(ctx, at);
  return {
    ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingProposed, { at })],
    result: { bookingId },
  };
}

export const setBookingPartInput = bookingPartSetPayload.extend({ bookingId: z.string().min(1) });
export type SetBookingPartInput = z.input<typeof setBookingPartInput>;

/** The sparepart the repair needs, so the store gets it in before the customer comes. */
export async function setBookingPartHandler(
  { bookingId, part }: z.output<typeof setBookingPartInput>,
  ctx: CommandContext,
): Result {
  return {
    ops: [bookingOp(ctx, bookingId, REPAIR_OP.bookingPartSet, { part })],
    result: { bookingId },
  };
}

export const setBookingLinkInput = z.object({ on: z.boolean() }).strict();
export type SetBookingLinkInput = z.input<typeof setBookingLinkInput>;

/** The store's booking page: a new address, which ends any before it (`on`), or turned off. */
export async function setBookingLinkHandler(
  { on }: z.output<typeof setBookingLinkInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ code: string | null }>> {
  const storeId = ctx.storeId ?? '';
  const nonce = on ? bookingNonceFrom(ctx.randomBytes(BOOKING_NONCE_BYTES)) : null;
  const code =
    nonce === null ? null : bookingCodeFor({ tenantId: ctx.tenantId, storeId }, nonce, ctx.sha256);
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.bookingLinkSet,
        entityType: REPAIR_BOOKING_LINK_ENTITY,
        entityId: storeId,
        payload: { nonce, code },
      }),
    ],
    result: { code },
  };
}
