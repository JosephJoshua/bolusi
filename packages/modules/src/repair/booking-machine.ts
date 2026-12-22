// A booking ("Janji servis"): a customer coming with a phone at an agreed date and hour
// (product-scope.md, "Bookings and the technician queue"). Its hours, its state, and the steps its
// state allows, in one place: the server's rules (rules.ts) and every screen read this.
//
// Platform-free.
import {
  PUBLIC_BOOKING_DAYS,
  STORE_UTC_OFFSET_MS,
  storeClock,
  storeDayBounds,
} from '@bolusi/schemas';

export const HOUR_MS = 3_600_000;

/** The first and last hour a booking may start, on the store's clock (WIT). */
export const FIRST_BOOKING_HOUR = 8;
export const LAST_BOOKING_HOUR = 21;
/** How far ahead a booking may be made. */
export const MAX_BOOKING_DAYS = 90;

/** Whether `at` is a time a booking can start: a whole hour the store is open. */
export function isBookingHour(at: number): boolean {
  if ((at + STORE_UTC_OFFSET_MS) % HOUR_MS !== 0) return false;
  const { hours } = storeClock(at);
  return hours >= FIRST_BOOKING_HOUR && hours <= LAST_BOOKING_HOUR;
}

/** When the store closes on the day of `at`: a customer not in by then did not come. */
export function closingOf(at: number): number {
  return storeDayBounds(at).start + (LAST_BOOKING_HOUR + 1) * HOUR_MS;
}

/** The hours of the day `day` falls on that a booking can still be made for at `now`. */
export function bookingHours(day: number, now: number): number[] {
  const { start } = storeDayBounds(day);
  const hours: number[] = [];
  for (let hour = FIRST_BOOKING_HOUR; hour <= LAST_BOOKING_HOUR; hour += 1) {
    const at = start + hour * HOUR_MS;
    if (slotRefusal(at, now) === null) hours.push(at);
  }
  return hours;
}

/** Why a booking cannot be moved to or made for `at`; null when it can. The current hour still can. */
export function slotRefusal(at: number, now: number): 'bookingPast' | 'bookingTooFar' | null {
  if (at + HOUR_MS <= now) return 'bookingPast';
  if (at >= storeDayBounds(now).end + MAX_BOOKING_DAYS * 24 * HOUR_MS) return 'bookingTooFar';
  return null;
}

/** The hours of the day `day` falls on that a customer may ask for on the store's page: only ones
 * still to begin, in its first days. */
export function pageHours(day: number, now: number): number[] {
  const last = storeDayBounds(now).start + PUBLIC_BOOKING_DAYS * 24 * HOUR_MS;
  return bookingHours(day, now).filter((at) => at > now && at < last);
}

/** What decides a booking's state. */
export interface BookingFacts {
  readonly at: number;
  readonly cancelledAt: number | null;
  readonly arrivedAt: number | null;
  /** When the customer asked for it on the store's page; null for one the counter made. */
  readonly requestedAt: number | null;
  /** When the store agreed to that request. */
  readonly confirmedAt: number | null;
}

/**
 * Asked for on the store's page and not agreed to yet, however long ago, so none goes unanswered;
 * still expected; not come by the store's closing; come, and taken in as a servisan; or cancelled.
 * A customer who came anyway came, whoever cancelled the booking meanwhile.
 */
export type BookingStatus = 'requested' | 'booked' | 'missed' | 'arrived' | 'cancelled';

/** Whether it is what a customer asked for, and the store has not agreed to it. */
export function isRequest(booking: Pick<BookingFacts, 'requestedAt' | 'confirmedAt'>): boolean {
  return booking.requestedAt !== null && booking.confirmedAt === null;
}

export function bookingStatus(booking: BookingFacts, now: number): BookingStatus {
  if (booking.arrivedAt !== null) return 'arrived';
  if (booking.cancelledAt !== null) return 'cancelled';
  if (isRequest(booking)) return 'requested';
  return now >= closingOf(booking.at) ? 'missed' : 'booked';
}

/** Whether its customer may still come, so the part its repair needs is worth getting in. */
export function bookingExpected(booking: BookingFacts, now: number): boolean {
  const status = bookingStatus(booking, now);
  return status === 'booked' || (status === 'requested' && now < closingOf(booking.at));
}

/** The steps a booking's state decides. */
export type BookingStep =
  /** Ubah janji: its details or its time; a missed one is booked again this way. */
  | 'change'
  /** Setujui: the time is agreed with the customer who asked on the store's page. */
  | 'confirm'
  /** Usulkan jam lain: they are asked whether another time suits them. */
  | 'propose'
  /** Batalkan janji, or Tolak on a request. */
  | 'cancel'
  /** Ingatkan: a WhatsApp message before the day, or after a missed one. */
  | 'remind'
  /** Sparepart: the part its repair needs, looked up before a request is agreed to as well. */
  | 'part'
  /** Terima HP: the customer is here, agreed to or not. */
  | 'arrive';

export type BookingStepRefusal =
  | 'bookingArrived'
  | 'bookingCancelled'
  /** Its time is agreed already. */
  | 'bookingAgreed'
  /** The customer who asked for it waits for an answer first. */
  | 'bookingUnanswered';

/** Why a booking's state refuses `step`; null when it allows it. */
export function bookingStepRefusal(
  step: BookingStep,
  booking: Omit<BookingFacts, 'at'>,
): BookingStepRefusal | null {
  if (booking.arrivedAt !== null) return 'bookingArrived';
  if (step !== 'arrive' && booking.cancelledAt !== null) return 'bookingCancelled';
  const request = isRequest(booking);
  if ((step === 'confirm' || step === 'propose') && !request) return 'bookingAgreed';
  if ((step === 'change' || step === 'remind') && request) return 'bookingUnanswered';
  return null;
}

export function bookingAllows(step: BookingStep, booking: Omit<BookingFacts, 'at'>): boolean {
  return bookingStepRefusal(step, booking) === null;
}
