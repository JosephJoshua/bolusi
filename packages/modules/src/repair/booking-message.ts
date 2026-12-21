// The WhatsApp messages about a booking ("Janji servis"): the reminder before the day, and the ask to
// come another time after a customer did not come. The app writes the message and opens WhatsApp; the
// counter checks it and presses send. Platform-free.
import { formatTime, t } from '@bolusi/i18n';
import { storeClock } from '@bolusi/schemas';

import { paperDate } from '../screen-kit/paper-dates.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { bookingStatus } from './booking-machine.js';
import type { BookingRow } from './bookings.queries.js';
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

/** The message, in the app's language like the slips; `storeName` null leaves it out. */
export function bookingMessage(booking: BookingRow, storeName: string | null, now: number): string {
  const missed = bookingStatus(booking, now) === 'missed';
  const values = {
    // "Yohana", not "Yohana Wenda": the first name is how the counter greets them.
    name: booking.customerName.trim().split(/\s+/)[0] ?? '',
    device: bookingDevice(booking),
    store: storeName ?? '',
    day: `${weekdayName(booking.at)}, ${paperDate(booking.at)}`,
    time: formatTime(booking.at),
  };
  const opening = missed
    ? tn(
        storeName === null ? 'repair.booking.message.missed' : 'repair.booking.message.missedAt',
        values,
      )
    : tn(
        storeName === null ? 'repair.booking.message.remind' : 'repair.booking.message.remindAt',
        values,
      );
  return [
    opening,
    tn(missed ? 'repair.booking.message.rebookAsk' : 'repair.booking.message.changeAsk'),
    tn('repair.message.thanks'),
  ].join('\n');
}

/** The WhatsApp link with the message written, or null when the number cannot take one. */
export function bookingMessageUrl(
  booking: BookingRow,
  storeName: string | null,
  now: number,
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(booking.customerPhone);
  return number === null ? null : link(number, bookingMessage(booking, storeName, now));
}
