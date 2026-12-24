// What a store's booking page receives and sends (GET/POST /v1/public/booking/:code). Defined once
// for the server and the web page. The page only takes a request: it shows the store and nothing of
// its bookings, its staff or its other customers.
import { z } from 'zod';

import { zMsEpoch, zRequestKey } from './primitives.js';
import { zClosedDays, zStoreWeek, type StoreHours } from './store-hours.js';

/** How many days ahead, today included, a customer may ask for. */
export const PUBLIC_BOOKING_DAYS = 14;
export const MAX_BOOKING_NAME = 80;
export const MAX_BOOKING_DEVICE = 60;
export const MAX_BOOKING_PROBLEM = 500;

export const zPublicBookingPage = z
  .object({
    store: z.object({ name: z.string(), address: z.string(), phone: z.string() }).strict(),
    /** The server's clock, so a phone set to the wrong day still offers the right hours. */
    now: zMsEpoch,
    /** When the store is open, and the dates it is closed among the days it offers. */
    hours: z.object({ week: zStoreWeek, closures: z.array(zClosedDays) }).strict(),
  })
  .strict();
export type PublicBookingPage = Omit<z.infer<typeof zPublicBookingPage>, 'hours'> & {
  readonly hours: StoreHours;
};

/** One line as typed: a control character would be refused by the database, or hide what it says. */
const zLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}+$/u);

/** "Kirim permintaan": who comes, with which phone, for what, and when they would like to. */
export const zPublicBookingRequest = z
  .object({
    name: zLine(MAX_BOOKING_NAME),
    phone: zLine(40),
    brand: zLine(MAX_BOOKING_DEVICE),
    model: zLine(MAX_BOOKING_DEVICE),
    problem: z
      .string()
      .trim()
      .min(1)
      .max(MAX_BOOKING_PROBLEM)
      .regex(/^[\P{Cc}\n\r\t]+$/u),
    at: zMsEpoch,
    /** Sent again after a lost answer, it is still the one request. */
    key: zRequestKey,
  })
  .strict();
export type PublicBookingRequest = z.infer<typeof zPublicBookingRequest>;

/**
 * Why a request was not taken, in `details.reason` of a 409: the hour went by or is not one the
 * page offers, the number cannot be a phone's, this number already has requests waiting for an
 * answer, or the store has more unanswered ones than it can work through.
 */
export const BOOKING_REQUEST_REFUSALS = [
  'timePassed',
  'phoneInvalid',
  'alreadySent',
  'busy',
] as const;
export type BookingRequestRefusal = (typeof BOOKING_REQUEST_REFUSALS)[number];
