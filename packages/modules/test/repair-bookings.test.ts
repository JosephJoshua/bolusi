// Bookings, "Janji servis" (product-scope.md, "Bookings and the technician queue"): when one can be
// made, what its state allows, the reminder, the customer coming, and where booked work stands in the
// technicians' queue.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { storeDayBounds } from '@bolusi/schemas';

import {
  bookingAllows,
  bookingHours,
  bookingStatus,
  closingOf,
  isBookingHour,
  slotRefusal,
} from '../src/repair/booking-machine.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(JSON.stringify((err as DomainError).details)).toContain(reason);
}

/** 10.00 on the store's clock, `days` after the harness's today. */
const tenOn = (h: RepairHarness, days: number) =>
  storeDayBounds(h.now()).start + days * DAY + 10 * HOUR;

const details = (at: number, overrides: Record<string, unknown> = {}) => ({
  customerName: 'Yohana Wenda',
  customerPhone: '0812-3456-7890',
  device: { brand: 'Samsung', model: 'Galaxy A14' },
  repairTypes: [{ item: 'screen', label: null }],
  problem: 'LCD retak',
  at,
  ...overrides,
});

async function book(h: RepairHarness, at: number, overrides: Record<string, unknown> = {}) {
  const { bookingId } = (await h.run('makeBooking', details(at, overrides), h.cashierId)) as {
    bookingId: string;
  };
  return bookingId;
}

async function booking(h: RepairHarness, bookingId: string): Promise<BookingRow> {
  return (await h.query('getBooking', { bookingId }, h.cashierId)).rows[0] as BookingRow;
}

describe('when a booking can be', () => {
  // Monday 14 December 2026, 14.20 WIT.
  const now = Date.UTC(2026, 11, 14, 5, 20);
  const today = storeDayBounds(now).start;

  test('whole hours from 08.00 to 21.00 on the store clock', () => {
    expect(isBookingHour(today + 8 * HOUR)).toBe(true);
    expect(isBookingHour(today + 21 * HOUR)).toBe(true);
    expect(isBookingHour(today + 7 * HOUR)).toBe(false);
    expect(isBookingHour(today + 22 * HOUR)).toBe(false);
    expect(isBookingHour(today + 8 * HOUR + 1)).toBe(false);
  });

  test('the hour running now still counts, one that passed does not, nor one 91 days ahead', () => {
    expect(bookingHours(now, now)[0]).toBe(today + 14 * HOUR);
    expect(bookingHours(now, now)).toHaveLength(8);
    expect(bookingHours(now + DAY, now)).toHaveLength(14);
    expect(slotRefusal(today + 13 * HOUR, now)).toBe('bookingPast');
    expect(slotRefusal(today + 90 * DAY + 10 * HOUR, now)).toBeNull();
    expect(slotRefusal(today + 91 * DAY + 10 * HOUR, now)).toBe('bookingTooFar');
  });

  test('a customer not in by closing did not come; one who came came, cancelled or not', () => {
    const at = today + 10 * HOUR;
    const facts = { at, cancelledAt: null, arrivedAt: null };
    expect(bookingStatus(facts, now)).toBe('booked');
    expect(bookingStatus(facts, closingOf(at) - 1)).toBe('booked');
    expect(bookingStatus(facts, closingOf(at))).toBe('missed');
    expect(bookingStatus({ ...facts, cancelledAt: now }, now)).toBe('cancelled');
    expect(bookingStatus({ ...facts, cancelledAt: now, arrivedAt: now }, now)).toBe('arrived');
    expect(bookingAllows('arrive', { cancelledAt: now, arrivedAt: null })).toBe(true);
    expect(bookingAllows('change', { cancelledAt: now, arrivedAt: null })).toBe(false);
    expect(bookingAllows('arrive', { cancelledAt: null, arrivedAt: now })).toBe(false);
  });
});

describe('making and changing one', () => {
  test('the counter books a customer in, with the number kept one way', async () => {
    const h = await harness(1);
    const at = tenOn(h, 1);
    const id = await book(h, at);
    expect(await booking(h, id)).toMatchObject({
      customerName: 'Yohana Wenda',
      customerPhone: '081234567890',
      deviceModel: 'Galaxy A14',
      repairTypes: [{ item: 'screen', label: null }],
      at,
      ticketId: null,
      remindedAt: null,
    });
    // No customer is made until the phone is in the store.
    expect((await h.query('searchCustomers', { text: 'Yohana' }, h.cashierId)).rows).toEqual([]);
  });

  test('a time that passed or is months away is refused', async () => {
    const h = await harness(2);
    await expectRefused(book(h, tenOn(h, -1)), 'bookingPast');
    await expectRefused(book(h, tenOn(h, 120)), 'bookingTooFar');
  });

  test('a technician cannot book', async () => {
    const h = await harness(3);
    await expect(h.run('makeBooking', details(tenOn(h, 1)), h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  test('a new time clears the reminder; a corrected name keeps it', async () => {
    const h = await harness(4);
    const at = tenOn(h, 1);
    const id = await book(h, at);
    await h.run('recordBookingReminder', { bookingId: id }, h.cashierId);
    const named = details(at, { customerName: 'Yohana Wenda Kogoya' });
    await h.run('changeBooking', { bookingId: id, ...named }, h.cashierId);
    expect((await booking(h, id)).remindedAt).not.toBeNull();
    await h.run('changeBooking', { bookingId: id, ...named, at: at + DAY }, h.cashierId);
    expect(await booking(h, id)).toMatchObject({ at: at + DAY, remindedAt: null });
    await expect(
      h.run('changeBooking', { bookingId: id, ...named, at: at + DAY }, h.cashierId),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  test('a cancelled one takes no more steps', async () => {
    const h = await harness(5);
    const id = await book(h, tenOn(h, 1));
    await h.run('cancelBooking', { bookingId: id }, h.cashierId);
    await expectRefused(h.run('cancelBooking', { bookingId: id }, h.cashierId), 'bookingCancelled');
    await expectRefused(
      h.run('recordBookingReminder', { bookingId: id }, h.cashierId),
      'bookingCancelled',
    );
  });
});

describe('the customer comes', () => {
  test('taking the phone in closes the booking onto its servisan, in one step', async () => {
    const h = await harness(6);
    const id = await book(h, tenOn(h, 1));
    const { ticketId } = (await h.run('openTicket', intake(h, { bookingId: id }), h.cashierId)) as {
      ticketId: string;
    };
    const row = await booking(h, id);
    expect(row.ticketId).toBe(ticketId);
    expect(row.ticketNumber).not.toBeNull();
    expect(bookingStatus(row, h.now())).toBe('arrived');
    await expectRefused(h.run('cancelBooking', { bookingId: id }, h.cashierId), 'bookingArrived');
  });

  test('a phone already taken in for it elsewhere does not stop this one', async () => {
    const h = await harness(7);
    const id = await book(h, tenOn(h, 1));
    await h.run('openTicket', intake(h, { bookingId: id }), h.cashierId);
    const first = (await booking(h, id)).ticketId;
    await h.run('openTicket', intake(h, { bookingId: id }), h.cashierId);
    expect((await booking(h, id)).ticketId).toBe(first);
  });

  test('booked work comes after a waiting customer and before promised work, by its hour', async () => {
    const h = await harness(8);
    const late = await book(h, tenOn(h, 1) + 2 * HOUR);
    const early = await book(h, tenOn(h, 1));
    const take = async (overrides: Record<string, unknown>) =>
      ((await h.run('openTicket', intake(h, overrides), h.cashierId)) as { ticketId: string })
        .ticketId;
    const promised = await take({ estimatedReadyAt: h.now() + HOUR });
    const second = await take({ bookingId: late });
    const firstBooked = await take({ bookingId: early });
    const waiting = await take({ waiting: true });
    const page = await h.query('listTickets', { sort: 'queue.asc' }, h.technicianId);
    expect((page.rows as { id: string }[]).map((row) => row.id)).toEqual([
      waiting,
      firstBooked,
      second,
      promised,
    ]);
  });
});
