// Bookings, "Janji servis" (product-scope.md, "Bookings and the technician queue"): when one can be
// made, what its state allows, the reminder, the customer coming, and where booked work stands in the
// technicians' queue.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { DEFAULT_STORE_WEEK, storeDayBounds, type SignedOperation } from '@bolusi/schemas';

import {
  bookingAllows,
  bookingHours,
  bookingStatus,
  bookingStepRefusal,
  isBookingHour,
  pageHours,
  slotRefusal,
} from '../src/repair/booking-machine.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

/** A booking nobody did anything about since the counter made it. */
const NOTHING = { cancelledAt: null, arrivedAt: null, requestedAt: null, confirmedAt: null };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Open every day from 08.00 to 22.00, as a store that never set its hours. */
const HOURS = { week: DEFAULT_STORE_WEEK, closures: [] };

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

  test('whole hours on the store clock', () => {
    expect(isBookingHour(today + 8 * HOUR)).toBe(true);
    expect(isBookingHour(today + 8 * HOUR + 1)).toBe(false);
  });

  test('the hour running now still counts, one that passed does not, nor one 91 days ahead', () => {
    expect(bookingHours(now, now, HOURS)[0]).toBe(today + 14 * HOUR);
    expect(bookingHours(now, now, HOURS)).toHaveLength(8);
    expect(bookingHours(now + DAY, now, HOURS)).toHaveLength(14);
    expect(slotRefusal(today + 13 * HOUR, now)).toBe('bookingPast');
    expect(slotRefusal(today + 90 * DAY + 10 * HOUR, now)).toBeNull();
    expect(slotRefusal(today + 91 * DAY + 10 * HOUR, now)).toBe('bookingTooFar');
  });

  test('a customer not in by the end of the day did not come; one who came came, cancelled or not', () => {
    const at = today + 10 * HOUR;
    const facts = { at, ...NOTHING };
    expect(bookingStatus(facts, now)).toBe('booked');
    expect(bookingStatus(facts, storeDayBounds(at).end - 1)).toBe('booked');
    expect(bookingStatus(facts, storeDayBounds(at).end)).toBe('missed');
    expect(bookingStatus({ ...facts, cancelledAt: now }, now)).toBe('cancelled');
    expect(bookingStatus({ ...facts, cancelledAt: now, arrivedAt: now }, now)).toBe('arrived');
    expect(bookingAllows('arrive', { ...NOTHING, cancelledAt: now })).toBe(true);
    expect(bookingAllows('change', { ...NOTHING, cancelledAt: now })).toBe(false);
    expect(bookingAllows('arrive', { ...NOTHING, arrivedAt: now })).toBe(false);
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

describe('what a customer asked for on the store page', () => {
  const now = Date.UTC(2026, 11, 14, 5, 20);
  const today = storeDayBounds(now).start;

  test('waits for an answer, however long ago its hour was, until the store agrees', () => {
    const asked = { ...NOTHING, at: today + 10 * HOUR, requestedAt: now - DAY };
    expect(bookingStatus(asked, now)).toBe('requested');
    expect(bookingStatus(asked, now + 30 * DAY)).toBe('requested');
    expect(bookingStatus({ ...asked, confirmedAt: now }, now)).toBe('booked');
    expect(bookingStepRefusal('change', asked)).toBe('bookingUnanswered');
    expect(bookingStepRefusal('remind', asked)).toBe('bookingUnanswered');
    for (const step of ['confirm', 'propose', 'cancel', 'arrive'] as const) {
      expect(bookingStepRefusal(step, asked)).toBeNull();
    }
    // Agreed to, or made at the counter: nothing is left to answer.
    expect(bookingStepRefusal('confirm', { ...asked, confirmedAt: now })).toBe('bookingAgreed');
    expect(bookingStepRefusal('propose', NOTHING)).toBe('bookingAgreed');
    expect(bookingStepRefusal('confirm', { ...asked, cancelledAt: now })).toBe('bookingCancelled');
  });

  test('the page offers only hours still to begin, in its first 14 days', () => {
    expect(pageHours(now, now, HOURS)[0]).toBe(today + 15 * HOUR);
    expect(pageHours(today + 13 * DAY, now, HOURS)).toHaveLength(14);
    expect(pageHours(today + 14 * DAY, now, HOURS)).toEqual([]);
    expect(pageHours(today - DAY, now, HOURS)).toEqual([]);
  });

  async function made(h: RepairHarness, at: number): Promise<SignedOperation> {
    const id = await book(h, at);
    return (await h.ownOps()).find((op) => op.entityId === id)!;
  }

  /** The op the server writes for the customer, folded here as a pull would. */
  async function ask(h: RepairHarness, at: number): Promise<string> {
    const op = await made(h, at);
    const asked = {
      ...op,
      id: '0191e000-0000-7000-8000-0000000000e1',
      type: 'repair.booking_requested',
      entityId: '0191e000-0000-7000-8000-0000000000e2',
    } as SignedOperation;
    await h.run('setBookingLink', { on: true }, h.ownerId);
    await expectRefused(h.checkRule(asked), 'written only by the server');
    await h.checkRule(asked, undefined, { bySystem: true });
    await h.engine.applyPulledOp(asked);
    return asked.entityId;
  }

  test('only the server records one, and only while the page is on', async () => {
    const h = await harness(21);
    const op = await made(h, tenOn(h, 1));
    const asked = {
      ...op,
      type: 'repair.booking_requested',
      entityId: '0191e000-0000-7000-8000-0000000000e2',
    } as SignedOperation;
    const judge = () => h.checkRule(asked, undefined, { bySystem: true });
    await expectRefused(judge(), 'no booking page on');
    await h.run('setBookingLink', { on: true }, h.ownerId);
    await judge();
    await h.run('setBookingLink', { on: false }, h.ownerId);
    await expectRefused(judge(), 'no booking page on');
  });

  test('is agreed to, and is a booking like any other from then on', async () => {
    const h = await harness(22);
    const id = await ask(h, tenOn(h, 1));
    await expectRefused(
      h.run('changeBooking', { bookingId: id, ...details(tenOn(h, 2)) }, h.cashierId),
      'bookingUnanswered',
    );
    await h.run('confirmBooking', { bookingId: id, at: tenOn(h, 1) }, h.cashierId);
    const row = await booking(h, id);
    expect(bookingStatus(row, h.now())).toBe('booked');
    expect(row).toMatchObject({ customerName: 'Yohana Wenda', at: tenOn(h, 1) });
    await expectRefused(
      h.run('confirmBooking', { bookingId: id, at: tenOn(h, 1) }, h.cashierId),
      'bookingAgreed',
    );
    await h.run('changeBooking', { bookingId: id, ...details(tenOn(h, 2)) }, h.cashierId);
    expect((await booking(h, id)).at).toBe(tenOn(h, 2));
  });

  test('turned down without having seen that a colleague agreed, the agreement stands', async () => {
    const h = await harness(26);
    const id = await ask(h, tenOn(h, 1));
    // Two PCs answer the one request; the server judges them in the order they arrive.
    await h.run('confirmBooking', { bookingId: id, at: tenOn(h, 1) }, h.cashierId);
    await expectRefused(
      h.run('cancelBooking', { bookingId: id, declines: true }, h.cashierId),
      'bookingAgreed',
    );
    expect(bookingStatus(await booking(h, id), h.now())).toBe('booked');
    // Whoever sees it agreed may still cancel it.
    await h.run('cancelBooking', { bookingId: id }, h.cashierId);
    expect(bookingStatus(await booking(h, id), h.now())).toBe('cancelled');
  });

  test('agreed to without having seen it turned down, whoever agreed is told', async () => {
    const h = await harness(27);
    const id = await ask(h, tenOn(h, 1));
    await h.run('cancelBooking', { bookingId: id, declines: true }, h.cashierId);
    await expectRefused(
      h.run('confirmBooking', { bookingId: id, at: tenOn(h, 1) }, h.cashierId),
      'bookingCancelled',
    );
  });

  test('another time is proposed, still ahead, and agreed to once the customer says yes', async () => {
    const h = await harness(23);
    const id = await ask(h, tenOn(h, 1));
    await expectRefused(
      h.run('proposeBookingTime', { bookingId: id, at: tenOn(h, -1) }, h.cashierId),
      'bookingPast',
    );
    await h.run('proposeBookingTime', { bookingId: id, at: tenOn(h, 3) }, h.cashierId);
    const proposed = await booking(h, id);
    expect(proposed.at).toBe(tenOn(h, 3));
    expect(proposed.proposedAt).not.toBeNull();
    expect(bookingStatus(proposed, h.now())).toBe('requested');
    await h.run('confirmBooking', { bookingId: id, at: tenOn(h, 3) }, h.cashierId);
    expect(bookingStatus(await booking(h, id), h.now())).toBe('booked');
  });

  test('stays in the list after its day until answered; declined, it leaves', async () => {
    const h = await harness(24);
    const id = await ask(h, tenOn(h, 1));
    const listed = async () =>
      (await h.query('listBookings', { from: tenOn(h, 30) }, h.cashierId)).rows.map(
        (row: BookingRow) => row.id,
      );
    expect(await listed()).toEqual([id]);
    await h.run('cancelBooking', { bookingId: id }, h.cashierId);
    expect(await listed()).toEqual([]);
  });

  test('the page is run by who runs the reminders, with a code of its own store only', async () => {
    const h = await harness(25);
    const link = async () => (await h.query('bookingLink', {}, h.cashierId)).rows[0]?.code ?? null;
    await expect(h.run('setBookingLink', { on: true }, h.cashierId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await h.run('setBookingLink', { on: true }, h.ownerId);
    const first = await link();
    expect(first).toMatch(/^[0-9A-Z]{12}$/);
    await h.run('setBookingLink', { on: true }, h.ownerId);
    expect(await link()).not.toBe(first);
    const op = (await h.ownOps())
      .filter((o) => o.type === 'repair.booking_link_set')
      .sort((x, y) => x.seq - y.seq)
      .at(-1)!;
    await h.checkRule(op);
    await expectRefused(
      h.checkRule({
        ...op,
        payload: { ...(op.payload as object), code: 'AAAAAAAAAAAA' },
      } as SignedOperation),
      'not the code of this nonce here',
    );
    await h.run('setBookingLink', { on: false }, h.ownerId);
    expect(await link()).toBeNull();
  });
});
