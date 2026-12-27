// What "Janji" shows and offers (src/repair/bookings-view.tsx), the WhatsApp messages it writes
// (booking-message.ts), and the intake it fills in (flows.ts `bookingIntakeDraft`).
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import {
  bookingAnswerMessage,
  lastAnswer,
  bookingMessage,
  bookingMessageUrl,
} from '../src/repair/booking-message.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';
import {
  bookingCancelAsk,
  bookingDays,
  bookingFlag,
  bookingLog,
  bookingMoves,
  bookingMoveLabel,
  bookingTimeInText,
  bookingsCount,
  customerBookings,
  listedBooking,
  owesMovedNews,
  proposeHint,
} from '../src/repair/bookings-view.js';
import {
  bookedHour,
  bookingIntakeDraft,
  emptyIntakeDraft,
  sameIntakeSource,
} from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { NO_HOURS_SET, type StoreHoursRecord } from '../src/repair/store-hours.js';

beforeAll(async () => {
  await initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const HOUR = 3_600_000;
/** Open every day from 08.00 to 22.00. */
const HOURS = NO_HOURS_SET;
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
  requestedAt: null,
  requestedSlotAt: null,
  proposedAt: null,
  proposedByName: null,
  confirmedAt: null,
  confirmedByName: null,
  remindedAt: null,
  remindedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  arrivedAt: null,
  ticketId: null,
  ticketNumber: null,
  part: null,
  ...more,
});

describe('the step a row offers', () => {
  const next = (more: Partial<BookingRow>, now = NOON) =>
    listedBooking(booking(more), now, HOURS).next;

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

  test('after closed days: the reminder is due on the last day the store is open before them', () => {
    // NOON is a Tuesday; Wednesday and Thursday are closed.
    const closed: StoreHoursRecord = {
      ...HOURS,
      closures: [{ id: 'c', note: null, addedAt: 0, fromDay: '2026-07-22', toDay: '2026-07-23' }],
    };
    const due = (at: number, now: number) => listedBooking(booking({ at }), now, closed).next;
    const friday = NOON + 3 * DAY;
    expect(due(friday, NOON)).toBe('remind');
    expect(due(friday, NOON - DAY)).toBeNull();
    expect(due(friday + DAY, NOON)).toBeNull();
    // Somebody there on a closed day may still send it.
    expect(due(friday, NOON + DAY)).toBe('remind');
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

describe('the moves an opened booking offers', () => {
  const all = { answer: false, arrive: true, change: true, remind: true, resend: false };
  const moves = (more: Partial<BookingRow>, may = all) => {
    const row = listedBooking(booking(more), NOON, HOURS);
    const { lead, others } = bookingMoves(row, may);
    return { lead: lead?.move ?? null, next: lead?.next ?? false, others };
  };

  test('lead with the step its row offers', () => {
    expect(moves({})).toEqual({ lead: 'arrive', next: true, others: ['change', 'remind'] });
    expect(moves({ at: NOON + DAY })).toMatchObject({ lead: 'remind', next: true });
    expect(moves({ at: NOON - DAY })).toEqual({
      lead: 'remind',
      next: true,
      others: ['rebook', 'arrive'],
    });
    expect(moves({ at: NOON - DAY, remindedAt: NOON })).toMatchObject({
      lead: 'rebook',
      next: true,
    });
  });

  test('with no step due, the likeliest other move, not as the next step', () => {
    expect(moves({ at: NOON + 5 * DAY })).toMatchObject({ lead: 'change', next: false });
    const none = { answer: false, arrive: false, change: false, remind: false, resend: false };
    expect(moves({ arrivedAt: NOON, ticketId: 't-1', ticketNumber: '1' }, none)).toEqual({
      lead: 'ticket',
      next: false,
      others: [],
    });
    expect(moves({}, none)).toEqual({ lead: null, next: false, others: [] });
  });

  test('a message sent before is offered as another one', () => {
    const label = (more: Partial<BookingRow>) =>
      bookingMoveLabel('remind', listedBooking(booking(more), NOON, HOURS));
    expect(label({})).toBe('Ingatkan pelanggan');
    expect(label({ remindedAt: NOON })).toBe('Ingatkan lagi');
    expect(label({ at: NOON - DAY, remindedAt: NOON - 2 * DAY })).toBe('Hubungi pelanggan');
    expect(label({ at: NOON - DAY, remindedAt: NOON })).toBe('Hubungi lagi');
  });
});

test('how a booking stands: a reminder before a missed hour is not "Sudah dihubungi"', () => {
  const text = (more: Partial<BookingRow>) =>
    bookingFlag(listedBooking(booking(more), NOON, HOURS))?.text;
  expect(text({})).toBeUndefined();
  expect(text({ remindedAt: NOON })).toBe('Sudah diingatkan');
  // Their hour passed and they are not here: said until they come or the day ends.
  expect(text({ at: NOON - HOUR, remindedAt: NOON - DAY })).toBe('Belum datang');
  expect(text({ at: NOON - HOUR / 2 })).toBeUndefined();
  expect(text({ at: NOON - DAY, remindedAt: NOON - 2 * DAY })).toBe('Tidak datang');
  expect(text({ at: NOON - DAY, remindedAt: NOON })).toBe('Sudah dihubungi');
  expect(text({ arrivedAt: NOON, cancelledAt: NOON })).toBe('Sudah datang');
});

test('rows group under their day, said as people say it', () => {
  const rows = [NOON, NOON + 3 * HOUR, NOON + DAY, NOON + 3 * DAY].map((at, i) =>
    listedBooking(booking({ id: `b-${String(i)}`, at }), NOON, HOURS),
  );
  expect(bookingDays(rows, NOON).map((day) => [plain(day.title), day.rows.length])).toEqual([
    ['Hari ini', 2],
    ['Besok', 1],
    ['Jumat, 24 Jul', 1],
  ]);
  expect(plain(bookingTimeInText(NOON + DAY, NOON))).toBe('besok jam 12.00');
  expect(plain(bookingTimeInText(NOON + 3 * DAY, NOON))).toBe('Jumat, 24 Jul jam 12.00');
});

test('a customer’s page lists what they still come for, by any number they are known under', () => {
  const rows = [
    booking({ id: 'theirs', customerPhone: '+6281344556601', customerName: 'Yo' }),
    booking({ id: 'joined', customerPhone: '0821-3344-5566', at: NOON + DAY }),
    booking({ id: 'gone', customerPhone: '+6281344556601', cancelledAt: NOON }),
    booking({ id: 'missed', customerPhone: '+6281344556601', at: NOON - DAY }),
    booking({ id: 'namesake', customerPhone: '+6285200001111' }),
    booking({ id: 'numberless', customerPhone: null }),
  ].map((row) => listedBooking(row, NOON, HOURS));
  const shown = (...phones: (string | null)[]): string[] =>
    customerBookings(
      phones.map((phone) => ({ phone })),
      rows,
    ).map((row) => row.id);
  expect(shown('0813-4455-6601', '+6282133445566', null)).toEqual(['theirs', 'joined']);
  expect(shown(null)).toEqual([]);
});

describe('the WhatsApp message', () => {
  test('before the day it reminds, with the store, the day and the hour', () => {
    const text = bookingMessage(booking({ at: NOON + DAY }), 'Toko Sorong', NOON);
    expect(text).toContain('Halo Yohana,');
    expect(text).toContain('di Toko Sorong pada Rabu, 22');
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

describe('a request from the store page', () => {
  const asked = { at: NOON + DAY, requestedAt: NOON - HOUR };
  const row = (more: Partial<BookingRow> = {}) =>
    listedBooking(booking({ ...asked, ...more }), NOON, HOURS);
  const may = { answer: true, arrive: true, change: false, remind: false, resend: false };

  test('is agreed to while its hour is ahead, else another is proposed', () => {
    expect(row().next).toBe('confirm');
    expect(bookingMoves(row(), may)).toEqual({
      lead: { move: 'confirm', next: true },
      beside: 'propose',
      others: ['arrive'],
    });
    const passed = row({ at: NOON - DAY });
    expect(passed.next).toBe('propose');
    expect(bookingMoves(passed, may)).toEqual({
      lead: { move: 'propose', next: true },
      beside: null,
      others: ['arrive'],
    });
    expect(bookingFlag(passed)?.text).toBe('Jam sudah lewat');
  });

  test('waits on the customer once another time was proposed', () => {
    const proposed = row({ proposedAt: NOON });
    expect(proposed.next).toBeNull();
    expect(bookingFlag(proposed)?.text).toBe('Menunggu balasan');
    const { lead } = bookingMoves(proposed, may);
    expect(lead).toEqual({ move: 'confirm', next: false });
    expect(bookingMoveLabel('confirm', proposed)).toBe('Pelanggan setuju');
  });

  test('is told apart, once declined, from a booking that was cancelled', () => {
    const over = { cancelledAt: NOON, cancelledByName: 'Siti' };
    expect(bookingFlag(row(over))?.text).toBe('Ditolak');
    expect(bookingLog(row(over), NOON).at(-1)).toMatch(/^Ditolak Siti/);
    const agreed = row({ ...over, confirmedAt: NOON - HOUR });
    expect(bookingFlag(agreed)?.text).toBe('Dibatalkan');
    expect(bookingLog(agreed, NOON).at(-1)).toMatch(/^Dibatalkan Siti/);
  });

  test('is counted with the customers who come today', () => {
    expect(bookingsCount({ requests: 0, count: 0, next: null })).toBeNull();
    expect(bookingsCount({ requests: 2, count: 3, next: null })).toEqual({
      count: 5,
      label: '2\u00a0permintaan\u00a0janji, 3\u00a0janji\u00a0hari\u00a0ini',
    });
  });

  test('each answer has its message, with the hour asked for and the one proposed', () => {
    const say = (answer: Parameters<typeof bookingAnswerMessage>[1], store: string | null = null) =>
      plain(bookingAnswerMessage(booking(asked), answer, store));
    expect(say({ kind: 'agreed' }, 'Toko Sorong')).toContain('Halo Yohana, kami dari Toko Sorong.');
    expect(say({ kind: 'agreed' })).toMatch(/pada Rabu, 22.* jam 12\.00 sudah kami setujui/);
    const proposed = say({ kind: 'proposed', at: NOON + 2 * DAY });
    expect(proposed).toMatch(/belum bisa menerima HP Samsung Galaxy A14 pada Rabu, 22/);
    expect(proposed).toMatch(/bisa datang pada Kamis, 23.* jam 12\.00\?/);
    expect(say({ kind: 'declined' })).toContain('tidak bisa menerima permintaan');
  });

  test('proposed their own hour after all, they are not told it cannot be', () => {
    const again = booking({ ...asked, requestedSlotAt: NOON + DAY, at: NOON + 2 * DAY });
    const text = plain(bookingAnswerMessage(again, { kind: 'proposed', at: NOON + DAY }, null));
    expect(text).not.toContain('belum bisa menerima');
    expect(text).toMatch(/bisa datang pada Rabu, 22.* jam 12\.00\?/);
    // Asking for one more time says what they asked for, not the store's own proposal.
    expect(plain(proposeHint(again, NOON))).toContain('Yohana Wenda meminta besok jam 12.00');
    expect(plain(bookingCancelAsk(row(again), NOON).message)).toContain('besok jam 12.00');
  });

  test('an answer they never got is sent again as it was given', () => {
    expect(lastAnswer(booking(asked))).toBeNull();
    const at = NOON + 2 * DAY;
    const proposed = booking({ ...asked, requestedSlotAt: NOON + DAY, proposedAt: NOON, at });
    expect(lastAnswer(proposed)).toEqual({ kind: 'proposed', at });
    // The hour turned down is still the one they asked for.
    const again = plain(bookingAnswerMessage(proposed, lastAnswer(proposed)!, null));
    expect(again).toMatch(/belum bisa menerima HP .* pada Rabu, 22/);
    expect(again).toMatch(/bisa datang pada Kamis, 23/);
    expect(lastAnswer(booking({ ...asked, cancelledAt: NOON }))).toEqual({ kind: 'declined' });
    const agreed = { ...asked, confirmedAt: NOON };
    expect(lastAnswer(booking(agreed))).toEqual({ kind: 'agreed' });
    expect(lastAnswer(booking({ ...agreed, cancelledAt: NOON }))).toEqual({ kind: 'cancelled' });
    expect(lastAnswer(booking({ ...agreed, remindedAt: NOON }))).toBeNull();
    // Declined, telling them is all that is left; the phone may still be taken in.
    expect(
      bookingMoves(row({ cancelledAt: NOON }), { ...may, answer: false, resend: true }),
    ).toEqual({ lead: { move: 'resend', next: false }, beside: null, others: ['arrive'] });
  });

  test('what a customer typed never becomes a link in the store’s message', () => {
    const typed = booking({
      ...asked,
      customerName: 'https://jahat.example/x M.Yusuf',
      deviceModel: 'www.jahat.example',
    });
    const text = bookingAnswerMessage(typed, { kind: 'agreed' }, null);
    expect(text).not.toMatch(/:\/\/|\.\p{L}/u);
  });
});

describe('a booking moved or cancelled', () => {
  const at = NOON + 2 * DAY;
  const listed = (more: Partial<BookingRow> = {}) =>
    listedBooking(booking({ at, ...more }), NOON, HOURS);

  test('the customer still to come is told of a cancel, whoever made the booking', () => {
    expect(bookingCancelAsk(listed(), NOON).message).toContain('WhatsApp akan terbuka');
    // Nobody to write to, or nobody still coming: it says nothing of WhatsApp.
    for (const more of [{ customerPhone: null }, { at: NOON - DAY }]) {
      expect(bookingCancelAsk(listed(more), NOON).message).not.toContain('WhatsApp');
    }
    const cancelled = listed({ cancelledAt: NOON });
    expect(lastAnswer(cancelled)).toEqual({ kind: 'cancelled' });
    expect(bookingMoveLabel('resend', cancelled)).toBe('Kabari pelanggan');
    const text = plain(bookingAnswerMessage(cancelled, { kind: 'cancelled' }, 'Toko Sorong'));
    expect(text).toMatch(/pada Kamis, 23.* jam 12\.00 dibatalkan/);
  });

  test('just moved, telling the customer the new time comes first', () => {
    const may = { answer: false, arrive: true, change: true, remind: true, resend: false };
    expect(bookingMoves(listed(), { ...may, tellMoved: true }).lead).toEqual({
      move: 'tellMoved',
      next: true,
    });
    const text = plain(bookingAnswerMessage(listed(), { kind: 'moved' }, null));
    expect(text).toMatch(/diubah ke Kamis, 23.* jam 12\.00/);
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
    outAt: null,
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

test('the customer of a moved booking is still to be told of that time, when they can be', () => {
  const moved = { at: NOON, status: 'booked', customerPhone: '+6281344556601' } as const;
  expect(owesMovedNews(moved, NOON)).toBe(true);
  // Never moved, moved again since, cancelled, or without a number to write to.
  expect(owesMovedNews(moved, null)).toBe(false);
  expect(owesMovedNews(moved, NOON + DAY)).toBe(false);
  expect(owesMovedNews({ ...moved, status: 'cancelled' }, NOON)).toBe(false);
  expect(owesMovedNews({ ...moved, customerPhone: null }, NOON)).toBe(false);
});
