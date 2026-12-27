// The WhatsApp messages about a booking ("Janji servis"): the answer to a customer who asked for one
// on the store's page, the reminder before the day, and the ask to come another time after a customer
// did not come. The app writes the message and opens WhatsApp; the
// counter checks it and presses send. Platform-free.
import { formatTime, t } from '@bolusi/i18n';
import { storeClock } from '@bolusi/schemas';

import { paperDate } from '../screen-kit/paper-dates.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { bookingStatus, isRequest } from './booking-machine.js';
import type { BookingRow } from './bookings.queries.js';
import { greetingName } from './greeting.js';
import { tn } from './i18n.js';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** "Selasa": the weekday of `at` on the store's clock. */
export function weekdayName(at: number): string {
  return t(`auth.overview.weekday.${WEEKDAYS[storeClock(at).weekday] ?? 'sun'}`);
}

/** "Samsung Galaxy A14". */
export function bookingDevice(booking: Pick<BookingRow, 'deviceBrand' | 'deviceModel'>): string {
  return [booking.deviceBrand.trim(), booking.deviceModel.trim()]
    .filter((part) => part !== '')
    .join(' ');
}

/**
 * What a customer typed, safe in a message the store sends: WhatsApp would make a link of
 * "toko.example/x", and anyone may write to anyone's number on the store's page.
 */
function plain(text: string): string {
  return text
    .replace(/:\/\//g, ' ')
    .replace(/\.(?=\p{L})/gu, '. ')
    .trim();
}

/** The words every message about a booking takes. */
function words(booking: BookingRow, storeName: string | null) {
  return {
    // "Yohana", not "Yohana Wenda": the first name is how the counter greets them.
    name: greetingName(plain(booking.customerName)),
    device: plain(bookingDevice(booking)),
    store: storeName ?? '',
    ...when(booking.at),
  };
}

function when(at: number): { readonly day: string; readonly time: string } {
  return { day: `${weekdayName(at)}, ${paperDate(at)}`, time: formatTime(at) };
}

/** The message, in the app's language like the slips; `storeName` null leaves it out. */
export function bookingMessage(
  booking: BookingRow & { readonly closed?: boolean },
  storeName: string | null,
  now: number,
): string {
  // Agreed to, and then the store closed at that hour: they are asked for another.
  if (booking.closed === true) {
    const values = words(booking, storeName);
    return [
      tn(storeName === null ? 'repair.booking.message.hello' : 'repair.booking.message.helloFrom', {
        ...values,
      }),
      tn('repair.booking.message.closed', values),
      tn('repair.booking.message.closedAsk'),
      tn('repair.message.thanks'),
    ].join('\n');
  }
  const missed = bookingStatus(booking, now) === 'missed';
  const kind = missed ? 'missed' : 'remind';
  return [
    tn(
      `repair.booking.message.${storeName === null ? kind : (`${kind}At` as const)}`,
      words(booking, storeName),
    ),
    tn(missed ? 'repair.booking.message.rebookAsk' : 'repair.booking.message.changeAsk'),
    tn('repair.message.thanks'),
  ].join('\n');
}

/**
 * What the store tells a customer: its answer to a request from its page, or that their booking was
 * moved or cancelled.
 */
export type BookingAnswer =
  | { readonly kind: 'agreed' | 'declined' | 'moved' | 'cancelled' }
  | { readonly kind: 'proposed'; readonly at: number };

/** The last word given to a customer, to send again if they never got it. */
export function lastAnswer(booking: BookingRow): BookingAnswer | null {
  if (booking.arrivedAt !== null) return null;
  if (isRequest(booking)) {
    if (booking.cancelledAt !== null) return { kind: 'declined' };
    return booking.proposedAt === null ? null : { kind: 'proposed', at: booking.at };
  }
  if (booking.cancelledAt !== null) return { kind: 'cancelled' };
  return booking.requestedAt !== null && booking.remindedAt === null ? { kind: 'agreed' } : null;
}

/** The hour the customer asked for, whatever was proposed since; a booking's own without one. */
export function askedHour(booking: Pick<BookingRow, 'at' | 'requestedSlotAt'>): number {
  return booking.requestedSlotAt ?? booking.at;
}

/** The answer's message. The hour turned down is the one they asked for, whatever came since. */
export function bookingAnswerMessage(
  booking: BookingRow,
  answer: BookingAnswer,
  storeName: string | null,
): string {
  const asked = askedHour(booking);
  const values = {
    ...words(booking, storeName),
    ...when(answer.kind === 'proposed' || answer.kind === 'declined' ? asked : booking.at),
  };
  return [
    tn(storeName === null ? 'repair.booking.message.hello' : 'repair.booking.message.helloFrom', {
      ...values,
    }),
    // Proposed their own hour after all, they are only asked whether it still suits them.
    ...(answer.kind === 'proposed' && answer.at === asked
      ? []
      : [tn(`repair.booking.message.${answer.kind}`, values)]),
    ...(answer.kind === 'proposed'
      ? [
          tn('repair.booking.message.proposedAsk', when(answer.at)),
          tn('repair.booking.message.replyAsk'),
        ]
      : answer.kind === 'agreed' || answer.kind === 'moved'
        ? [tn('repair.booking.message.changeAsk')]
        : answer.kind === 'cancelled'
          ? [tn('repair.booking.message.rebookAsk')]
          : []),
    tn('repair.message.thanks'),
  ].join('\n');
}

/** `bookingAnswerMessage` as a WhatsApp link; null when the number cannot take one. */
export function bookingAnswerUrl(
  booking: BookingRow,
  answer: BookingAnswer,
  storeName: string | null,
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(booking.customerPhone);
  return number === null ? null : link(number, bookingAnswerMessage(booking, answer, storeName));
}

/** The WhatsApp link with the message written, or null when the number cannot take one. */
export function bookingMessageUrl(
  booking: BookingRow & { readonly closed?: boolean },
  storeName: string | null,
  now: number,
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(booking.customerPhone);
  return number === null ? null : link(number, bookingMessage(booking, storeName, now));
}
