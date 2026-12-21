// What "Janji" shows and offers (src/repair/bookings-view.tsx), the WhatsApp messages it writes
// (booking-message.ts), and the intake it fills in (flows.ts `bookingIntakeDraft`).
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../repair/i18n/id.json' with { type: 'json' };
import { bookingMessage, bookingMessageUrl } from '../src/repair/booking-message.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';
import {
  bookingDays,
  bookingFlag,
  bookingTimeInText,
  listedBooking,
} from '../src/repair/bookings-view.js';
import {
  bookedHour,
  bookingIntakeDraft,
  emptyIntakeDraft,
  sameIntakeSource,
} from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';

beforeAll(async () => {
  await initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Plain spaces for the no-break ones a date keeps. */
const plain = (text: string) => text.replaceAll('\u00a0', ' ');
/** 21 July 2026, 12.00 at the store (WIT, UTC+9). */
const NOON = Date.UTC(2026, 6, 21, 3);

const booking = (more: Partial<BookingRow> = {}): BookingRow => ({
  id: 'b-1',
  customerName: 'Yohana Wenda',
  customerPhone: '+6281344556601',
  deviceBrand: 'Samsung',
  deviceModel: 'Galaxy A14',
  repairTypes: [{ item: 'screen', label: null }],
  problem: 'Layar retak',
  at: NOON + 2 * HOUR,
  madeAt: NOON - DAY,
  madeByName: 'Siti',
  remindedAt: null,
  remindedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  arrivedAt: null,
  ticketId: null,
  ticketNumber: null,
  ...more,
});

describe('the step a row offers', () => {
  const next = (more: Partial<BookingRow>, now = NOON) => listedBooking(booking(more), now).next;

  test('today: take the customer in, also after their hour until the store closes', () => {
    expect(next({})).toBe('arrive');
    expect(next({ at: NOON - 3 * HOUR })).toBe('arrive');
  });

  test('tomorrow: one reminder, and none without a WhatsApp number', () => {
    const tomorrow = NOON + DAY;
    expect(next({ at: tomorrow })).toBe('remind');
    expect(next({ at: tomorrow, remindedAt: NOON })).toBeNull();
    expect(next({ at: tomorrow, customerPhone: null })).toBeNull();
    expect(next({ at: NOON + 2 * DAY })).toBeNull();
  });

  test('not come: a message until someone wrote after the missed hour', () => {
    const yesterday = NOON - DAY;
    expect(next({ at: yesterday })).toBe('remind');
    // The reminder sent before the day does not count as having asked about it.
    expect(next({ at: yesterday, remindedAt: yesterday - DAY })).toBe('remind');
    expect(next({ at: yesterday, remindedAt: NOON })).toBeNull();
  });

  test('come or cancelled: nothing', () => {
    expect(next({ arrivedAt: NOON })).toBeNull();
    expect(next({ cancelledAt: NOON })).toBeNull();
  });
});

test('how a booking stands: a reminder before a missed hour is not "Sudah dihubungi"', () => {
  const text = (more: Partial<BookingRow>) => bookingFlag(listedBooking(booking(more), NOON))?.text;
  expect(text({})).toBeUndefined();
  expect(text({ remindedAt: NOON })).toBe('Sudah diingatkan');
  expect(text({ at: NOON - DAY, remindedAt: NOON - 2 * DAY })).toBe('Tidak datang');
  expect(text({ at: NOON - DAY, remindedAt: NOON })).toBe('Sudah dihubungi');
  expect(text({ arrivedAt: NOON, cancelledAt: NOON })).toBe('Sudah datang');
});

test('rows group under their day, said as people say it', () => {
  const rows = [NOON, NOON + 3 * HOUR, NOON + DAY, NOON + 3 * DAY].map((at, i) =>
    listedBooking(booking({ id: `b-${String(i)}`, at }), NOON),
  );
  expect(bookingDays(rows, NOON).map((day) => [plain(day.title), day.rows.length])).toEqual([
    ['Hari ini', 2],
    ['Besok', 1],
    ['Jum, 24 Jul', 1],
  ]);
  expect(plain(bookingTimeInText(NOON + DAY, NOON))).toBe('besok 12.00');
  expect(plain(bookingTimeInText(NOON + 3 * DAY, NOON))).toBe('Jum, 24 Jul 12.00');
});

describe('the WhatsApp message', () => {
  test('before the day it reminds, with the store, the day and the hour', () => {
    const text = bookingMessage(booking({ at: NOON + DAY }), 'Toko Sorong', NOON);
    expect(text).toContain('Halo Yohana,');
    expect(text).toContain('di Toko Sorong pada Rab, 22');
    expect(text).toContain('jam 12.00');
    expect(text).toContain('Samsung Galaxy A14');
  });

  test('after a missed day it asks for another time', () => {
    const text = bookingMessage(booking({ at: NOON - DAY }), null, NOON);
    expect(text).toContain('kami menunggu Anda');
    expect(text).toContain('balas dengan hari dan jam');
  });

  test('a number WhatsApp cannot reach has no link', () => {
    expect(bookingMessageUrl(booking({ customerPhone: null }), null, NOON)).toBeNull();
    expect(bookingMessageUrl(booking(), null, NOON)).toContain('6281344556601');
  });
});

describe('the intake a booking fills in', () => {
  const offered = { repairTypes: [] };

  test('carries who, which phone, what is wrong and the booking itself', () => {
    const draft = bookingIntakeDraft(booking(), null);
    expect(draft.customer).toEqual({
      kind: 'new',
      name: 'Yohana Wenda',
      phone: '0813-4455-6601',
    });
    expect(draft.device).toMatchObject({ brand: 'Samsung', model: 'Galaxy A14' });
    expect(draft).toMatchObject({
      complaint: 'Layar retak',
      repairTypes: ['screen'],
      bookingId: 'b-1',
    });
  });

  test('leaves out a repair the store stopped offering', () => {
    expect(bookingIntakeDraft(booking(), offered).repairTypes).toEqual([]);
  });

  test('is the same intake only as one from the same booking', () => {
    const draft = bookingIntakeDraft(booking(), null);
    expect(sameIntakeSource(draft, bookingIntakeDraft(booking(), null))).toBe(true);
    expect(sameIntakeSource(draft, bookingIntakeDraft(booking({ id: 'b-2' }), null))).toBe(false);
    expect(sameIntakeSource(emptyIntakeDraft(), emptyIntakeDraft())).toBe(false);
  });
});

test('the board says the booked hour while the phone is worked on, on the day it was booked', () => {
  const ticket = {
    waiting: false,
    outcome: 'received' as const,
    location: 'in_store' as const,
    createdAt: NOON,
    bookedAt: NOON + 2 * HOUR,
  };
  const hour = (more: Partial<Parameters<typeof bookedHour>[0]>) =>
    bookedHour({ ...ticket, ...more });
  expect(hour({})).toBe(NOON + 2 * HOUR);
  expect(hour({ waiting: true })).toBeNull();
  expect(hour({ bookedAt: null })).toBeNull();
  expect(hour({ bookedAt: NOON - DAY })).toBeNull();
  expect(hour({ outcome: 'repaired' })).toBeNull();
});
