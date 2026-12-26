// When a store is open ("Jam buka toko", owner decision 2026-12-24): its week and closed dates, who
// sets them, and what they mean for bookings.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import {
  DEFAULT_STORE_WEEK,
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  zStoreWeek,
  type StoreHours,
  type StoreWeek,
} from '@bolusi/schemas';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { bookingHours } from '../src/repair/booking-machine.js';
import { bookingPageDays } from '../src/repair/booking-page.js';
import { bookingMessage } from '../src/repair/booking-message.js';
import { bookingFlag, bookingMoves, listedBooking } from '../src/repair/bookings-view.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';
import { storeClosureAddedPayload } from '../src/repair/operations.js';
import {
  rebaseWeek,
  STORE_WEEKDAYS as WEEKDAYS,
  weekDraftOf,
} from '../src/repair/store-hours-form.js';
import { NO_HOURS_SET, openForHour, type StoreHoursRecord } from '../src/repair/store-hours.js';

import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(async () => {
  await initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Wednesday to Monday 09.00 to 17.30, closed on Tuesdays. */
const WEEK = DEFAULT_STORE_WEEK.map((_, day) =>
  day === 1 ? null : { open: 9 * 60, close: 17 * 60 + 30 },
);

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});
async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

const said = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (e: unknown) => refusalKeyOf(e) ?? (e as { code?: string }).code ?? 'refused',
  );
const recordOf = async (h: RepairHarness): Promise<StoreHoursRecord> =>
  (await h.query('storeHours', {}, h.technicianId)).rows[0] as StoreHoursRecord;
const tenOn = (h: RepairHarness, days: number) =>
  storeDayBounds(h.now()).start + days * DAY + 10 * HOUR;
const details = (at: number) => ({
  customerName: 'Yohana Wenda',
  customerPhone: '0812-3456-7890',
  device: { brand: 'Samsung', model: 'Galaxy A14' },
  repairTypes: [],
  problem: 'LCD retak',
  at,
});

describe('the hours', () => {
  // Monday 14 December 2026, 07.00 WIT.
  const now = Date.UTC(2026, 11, 13, 22);
  const today = storeDayBounds(now).start;
  const hours: StoreHours = { week: WEEK, closures: [] };

  test('an hour is offered when the store is open for all of it', () => {
    const labels = bookingHours(today, now, hours).map((at) => (at - today) / HOUR);
    // 17.00 would run past half past five.
    expect(labels).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(bookingHours(today + DAY, now, hours)).toEqual([]);
    expect(openForHour(hours, today + 8 * HOUR)).toBe(false);
  });

  test('a store open until midnight takes its last hour; both ends of a closure are closed', () => {
    const late: StoreHours = {
      week: DEFAULT_STORE_WEEK.map(() => ({ open: 0, close: 24 * 60 })),
      closures: [{ fromDay: '2026-12-15', toDay: '2026-12-16' }],
    };
    expect(bookingHours(today, now, late).at(-1)).toBe(today + 23 * HOUR);
    expect([1, 2, 3].map((day) => bookingHours(today + day * DAY, now, late).length)).toEqual([
      0, 0, 24,
    ]);
  });

  test('the store’s page leaves closed days out, and has none in a long holiday', () => {
    const names = bookingPageDays(now, hours).map((day) => (day.start - today) / DAY);
    expect(names).toEqual([0, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13]);
    const holiday = { fromDay: '2026-12-14', toDay: '2027-01-13' };
    expect(bookingPageDays(now, { week: WEEK, closures: [holiday] })).toEqual([]);
  });

  test('a week is open at least one day, each for an hour or more, and closes by midnight', () => {
    const ok = (day: unknown) => zStoreWeek.safeParse([day, ...WEEK.slice(1)]).success;
    expect(ok({ open: 540, close: 1440 })).toBe(true);
    expect(ok({ open: 540, close: 599 })).toBe(false);
    expect(ok({ open: 540, close: 1441 })).toBe(false);
    expect(ok({ open: 1080, close: 540 })).toBe(false);
    expect(zStoreWeek.safeParse(WEEK.map(() => null)).success).toBe(false);
    expect(zStoreWeek.safeParse(WEEK.slice(1)).success).toBe(false);
  });

  test('a closure ends no sooner than it starts, and lasts a month at most', () => {
    const ok = (fromDay: string, toDay: string) =>
      storeClosureAddedPayload.safeParse({ fromDay, toDay, note: null }).success;
    expect(ok('2026-12-25', '2026-12-25')).toBe(true);
    expect(ok('2026-12-25', '2027-01-24')).toBe(true);
    expect(ok('2026-12-25', '2027-01-25')).toBe(false);
    expect(ok('2026-12-25', '2026-12-24')).toBe(false);
    expect(ok('2026-02-30', '2026-03-01')).toBe(false);
  });
});

describe('setting them', () => {
  test('the owner sets the week; everyone at the store reads it', async () => {
    const h = await harness(9701);
    expect(await recordOf(h)).toEqual({ weeks: [], closures: [], removed: [] });
    for (const userId of [h.cashierId, h.technicianId, h.managerId]) {
      expect(await said(h.run('setStoreHours', { week: WEEK }, userId))).toBe('PERMISSION_DENIED');
      const closure = { fromDay: '2026-12-25', toDay: '2026-12-25', note: null };
      expect(await said(h.run('addStoreClosure', closure, userId))).toBe('PERMISSION_DENIED');
    }
    await h.run('setStoreHours', { week: WEEK }, h.storeOwnerId);
    expect((await recordOf(h)).weeks.map((set) => set.week)).toEqual([WEEK]);
    expect(await said(h.run('setStoreHours', { week: WEEK }, h.storeOwnerId))).toBe(
      'VALIDATION_FAILED',
    );
  });

  test('closed dates are added and taken away, once', async () => {
    const h = await harness(9702);
    const day = storeDayOf(h.now());
    const closure = { fromDay: day, toDay: addStoreDays(day, 2), note: 'Hari raya' };
    const { closureId } = (await h.run('addStoreClosure', closure, h.storeOwnerId)) as {
      closureId: string;
    };
    expect((await recordOf(h)).closures).toEqual([
      { id: closureId, ...closure, addedAt: expect.any(Number) },
    ]);
    const cancel = (id: string, by: string) =>
      said(h.run('cancelStoreClosure', { closureId: id }, by));
    expect(await cancel(closureId, h.cashierId)).toBe('PERMISSION_DENIED');
    expect(await cancel(closureId, h.storeOwnerId)).toBeNull();
    expect((await recordOf(h)).closures).toEqual([]);
    expect(await cancel(closureId, h.storeOwnerId)).toBe('repair.refusal.closureCancelled');
    expect(await cancel('0191e000-0000-7000-8000-0000000c9999', h.storeOwnerId)).toBe(
      'repair.refusal.closureNotFound',
    );
  });
});

describe('dates closed already', () => {
  test('a day is recorded closed once, until those dates are taken away', async () => {
    const h = await harness(9731);
    const day = storeDayOf(h.now());
    const add = (from: number, to: number) =>
      said(
        h.run(
          'addStoreClosure',
          { fromDay: addStoreDays(day, from), toDay: addStoreDays(day, to), note: null },
          h.storeOwnerId,
        ),
      );
    expect(await add(1, 3)).toBeNull();
    expect(await add(1, 3)).toBe('VALIDATION_FAILED');
    expect(await add(3, 5)).toBe('VALIDATION_FAILED');
    expect(await add(4, 5)).toBeNull();
    const [first] = (await recordOf(h)).closures;
    await h.run('cancelStoreClosure', { closureId: first!.id }, h.storeOwnerId);
    expect(await add(2, 2)).toBeNull();
  });
});

describe('bookings', () => {
  test('none is made, moved or agreed to for when the store is closed; its other details still change', async () => {
    const h = await harness(9703);
    const book = (at: number) => h.run('makeBooking', details(at), h.cashierId);
    const { bookingId } = (await book(tenOn(h, 2))) as { bookingId: string };
    const day = storeDayOf(tenOn(h, 2));
    await h.run('addStoreClosure', { fromDay: day, toDay: day, note: null }, h.storeOwnerId);
    expect(await said(book(tenOn(h, 2)))).toBe('repair.refusal.bookingClosed');
    expect(await said(book(tenOn(h, 1) + 12 * HOUR))).toBe('repair.refusal.bookingClosed');
    expect(await said(book(tenOn(h, 1)))).toBeNull();
    const change = (more: object) =>
      said(h.run('changeBooking', { bookingId, ...details(tenOn(h, 2)), ...more }, h.cashierId));
    expect(await change({ problem: 'Mati total' })).toBeNull();
    expect(await change({ at: tenOn(h, 2) + HOUR })).toBe('repair.refusal.bookingClosed');
    expect(await change({ at: tenOn(h, 3) })).toBeNull();
  });

  const NOW = Date.UTC(2026, 11, 14, 3);
  const row = (more: Partial<BookingRow> = {}): BookingRow => ({
    id: 'b-1',
    customerName: 'Yohana Wenda',
    customerPhone: '081234567890',
    deviceBrand: 'Samsung',
    deviceModel: 'Galaxy A14',
    repairTypes: [],
    problem: 'LCD retak',
    at: NOW + 3 * DAY,
    madeAt: NOW - DAY,
    madeByName: null,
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
    part: null,
    ticketId: null,
    ticketNumber: null,
    ...more,
  });
  /** The 17th was closed an hour ago. */
  const holiday = { fromDay: '2026-12-17', toDay: '2026-12-17', addedAt: NOW - HOUR };
  const closed: StoreHoursRecord = {
    ...NO_HOURS_SET,
    closures: [{ ...holiday, id: 'c-1', note: null }],
  };
  const may = { answer: true, arrive: true, change: true, remind: true, resend: false };

  test('one agreed to before the store closed that day says so, and its customer is written to', () => {
    const listed = listedBooking(row(), NOW, closed);
    expect(listed).toMatchObject({ closed: true, next: 'remind', status: 'booked' });
    expect(bookingFlag(listed)?.tone).toBe('warning');
    const text = bookingMessage(listed, 'Toko Sorong', NOW);
    expect(text).toContain('tutup');
    expect(text).not.toContain('mengingatkan');
    // Told already, the time is what is left to change.
    const told = listedBooking(row({ remindedAt: NOW }), NOW, closed);
    expect(told.next).toBe('change');
    expect(bookingMoves(told, { ...may, answer: false }).lead).toEqual({
      move: 'change',
      next: true,
    });
    // Nobody can be written to without a number.
    expect(listedBooking(row({ customerPhone: null }), NOW, closed).next).toBe('change');
    const other = listedBooking(row({ at: NOW + 4 * DAY }), NOW, closed);
    expect(other).toMatchObject({ closed: false, next: null });
  });

  test('a closed day is never the customer’s fault once it is over', () => {
    const after = NOW + 4 * DAY;
    const listed = listedBooking(row(), after, closed);
    expect(listed).toMatchObject({ status: 'missed', closed: true, next: 'remind' });
    expect(bookingFlag(listed)?.text).toBe('Toko tutup');
    const text = bookingMessage(listed, 'Toko Sorong', after);
    expect(text).toContain('toko kami tutup');
    expect(text).not.toContain('menunggu Anda');
    // In its hour and after it too, on the day itself.
    expect(listedBooking(row(), NOW + 3 * DAY + 2 * HOUR, closed)).toMatchObject({
      closed: true,
      next: 'remind',
    });
    const told = listedBooking(row({ remindedAt: NOW }), after, closed);
    expect(told.next).toBeNull();
    expect(bookingFlag(told)?.text).toBe('Sudah dihubungi');
  });

  test('new hours never close an hour before them', () => {
    const sundays = { from: NOW + 4 * DAY, week: WEEK.map(() => null) };
    const record: StoreHoursRecord = { ...NO_HOURS_SET, weeks: [sundays] };
    expect(listedBooking(row(), NOW + 5 * DAY, record).closed).toBe(false);
    expect(listedBooking(row({ at: NOW + 6 * DAY }), NOW + 5 * DAY, record).closed).toBe(true);
  });

  test('a reminder is not the news that the store is closed, nor the reverse', () => {
    // Reminded, and only then the store closed that day: still to be told.
    const reminded = row({ remindedAt: NOW - 2 * HOUR });
    expect(listedBooking(reminded, NOW, closed)).toMatchObject({ told: false, next: 'remind' });
    // Told the store is closed, which it then was not: the reminder is still due the day before.
    const open: StoreHoursRecord = {
      ...NO_HOURS_SET,
      removed: [{ ...holiday, removedAt: NOW + HOUR }],
    };
    const dayBefore = NOW + 2 * DAY;
    expect(listedBooking(row({ remindedAt: NOW }), dayBefore, open)).toMatchObject({
      closed: false,
      told: false,
      next: 'remind',
    });
    expect(listedBooking(row({ remindedAt: NOW + 2 * HOUR }), dayBefore, open).next).toBeNull();
  });

  test('a request for then is answered with another time, not agreed to', () => {
    const listed = listedBooking(row({ requestedAt: NOW - HOUR }), NOW, closed);
    expect(listed.next).toBe('propose');
    const { lead, others } = bookingMoves(listed, may);
    expect(lead?.move).toBe('propose');
    expect(others).not.toContain('confirm');
  });
});

describe('the hours being typed when another device saves', () => {
  const nine = 9 * 60;
  const ten = 22 * 60;
  const every = (open: number, close: number): StoreWeek =>
    DEFAULT_STORE_WEEK.map(() => ({ open, close }));
  const before = every(8 * 60, ten);

  test('a closing typed here stays, and the opening saved there comes in', () => {
    const draft = weekDraftOf(before);
    const typed = { ...draft, shared: { ...draft.shared, close: '21.0' } };
    const next = rebaseWeek(typed, before, every(nine, ten));
    expect(next.shared).toEqual({ open: '09.00', close: '21.0' });
    expect(rebaseWeek(draft, before, every(nine, ten))).toEqual(weekDraftOf(every(nine, ten)));
  });

  test('a day closed here stays closed, and one closed there closes', () => {
    const draft = { ...weekDraftOf(before), closed: new Set([WEEKDAYS[0]!]) };
    const after = before.map((day, index) => (index === 6 ? null : day));
    expect([...rebaseWeek(draft, before, after).closed]).toEqual([WEEKDAYS[0], WEEKDAYS[6]]);
  });

  test('typed for every day, it stays when the days get their own hours there, and the other way', () => {
    const draft = weekDraftOf(before);
    const typed = { ...draft, shared: { ...draft.shared, close: '21.00' } };
    const perDay = before.map((day, index) => (index === 5 ? { open: nine, close: ten } : day));
    const next = rebaseWeek(typed, before, perDay);
    expect(next.mode).toBe('perDay');
    expect(next.days.map((day) => day.close)).toEqual(before.map(() => '21.00'));
    expect(next.days[5]!.open).toBe('09.00');

    const own = weekDraftOf(perDay);
    const day3 = {
      ...own,
      days: own.days.map((day, index) => (index === 3 ? { ...day, close: '20.00' } : day)),
    };
    const back = rebaseWeek(day3, perDay, every(nine, ten));
    expect(back.mode).toBe('perDay');
    expect(back.days[3]).toEqual({ open: '09.00', close: '20.00' });
    expect(back.days[5]).toEqual({ open: '09.00', close: '22.00' });
  });
});
