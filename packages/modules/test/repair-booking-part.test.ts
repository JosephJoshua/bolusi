// The sparepart a booking's repair needs (owner decision 2026-12-16): picked from the store's
// Barang, it joins what the store gets in, and the booking says whether it is there yet.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';

import enInventory from '../src/inventory/i18n/en.json' with { type: 'json' };
import idInventory from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { lowStockLines, sendLineCaption } from '../src/inventory/transfers/request-forms.js';
import { closingOf } from '../src/repair/booking-machine.js';
import { bookingPartStandings, bookingsNeedingParts } from '../src/repair/booking-part.js';
import { readPartStandings } from '../src/repair/bookings-view.js';
import type { BookingRow } from '../src/repair/bookings.queries.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NAME = 'Baterai Redmi Note 12';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});
beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventory, en: enInventory });
});

async function setup(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: NAME, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  return { h, part: { itemId, name: NAME } };
}

const tenOn = (h: RepairHarness, days: number) =>
  storeDayBounds(h.now()).start + days * DAY + 10 * HOUR;

async function book(h: RepairHarness, at: number): Promise<string> {
  const { bookingId } = (await h.run(
    'makeBooking',
    {
      customerName: 'Yohana Wenda',
      customerPhone: '0812-3456-7890',
      device: { brand: 'Xiaomi', model: 'Redmi Note 12' },
      repairTypes: [],
      problem: 'Baterai cepat habis',
      at,
    },
    h.cashierId,
  )) as { bookingId: string };
  return bookingId;
}

const partOf = async (h: RepairHarness, bookingId: string): Promise<BookingRow['part']> =>
  ((await h.query('getBooking', { bookingId }, h.cashierId)).rows[0] as BookingRow).part;

const waited = async (h: RepairHarness, now = h.now()) =>
  (await h.queryInventory('waitedItems', { now }, h.cashierId)).rows;

describe('the part a booking needs', () => {
  test('is picked, changed and taken off while the customer may still come', async () => {
    const { h, part } = await setup(9401);
    const bookingId = await book(h, tenOn(h, 1));
    expect(await partOf(h, bookingId)).toBeNull();
    await h.run('setBookingPart', { bookingId, part }, h.cashierId);
    expect(await partOf(h, bookingId)).toEqual(part);
    await h.run('setBookingPart', { bookingId, part: null }, h.cashierId);
    expect(await partOf(h, bookingId)).toBeNull();

    await h.run('cancelBooking', { bookingId }, h.cashierId);
    const late = await h
      .run('setBookingPart', { bookingId, part }, h.cashierId)
      .catch((e: unknown) => e);
    expect(JSON.stringify((late as DomainError).details)).toContain('bookingCancelled');
  });

  test('is one on the list, and only whoever takes phones in picks it', async () => {
    const { h, part } = await setup(9402);
    const bookingId = await book(h, tenOn(h, 1));
    const other = { itemId: '0191e000-0000-7000-8000-0000000000aa', name: NAME };
    await expect(
      h.run('setBookingPart', { bookingId, part: other }, h.cashierId),
    ).rejects.toMatchObject({ code: 'ENTITY_NOT_FOUND' });
    await expect(
      h.run('setBookingPart', { bookingId, part }, h.technicianId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  test('is ordered with the parts servisan wait for, one for each customer', async () => {
    const { h, part } = await setup(9403);
    const { itemId } = part;
    const later = await book(h, tenOn(h, 2));
    const sooner = await book(h, tenOn(h, 1));
    await h.run('setBookingPart', { bookingId: later, part }, h.cashierId);
    await h.run('setBookingPart', { bookingId: sooner, part }, h.cashierId);
    expect(await waited(h)).toEqual([
      expect.objectContaining({
        id: itemId,
        tickets: [],
        bookings: [
          expect.objectContaining({ bookingId: sooner }),
          expect.objectContaining({ bookingId: later }),
        ],
      }),
    ]);

    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    const runtime = {
      query: ((name: never, input: never) =>
        h.queryInventory(name, input, h.storeOwnerId)) as never,
      now: () => h.now(),
    };
    const two = await lowStockLines(runtime);
    expect(two).toEqual([expect.objectContaining({ itemId, qty: 2 })]);
    expect(sendLineCaption(two[0]!, true)?.text.replaceAll('\u00a0', ' ')).toMatch(
      /^Ditunggu janji .+, janji /,
    );
    await h.run('markWaitingForParts', { ticketId, note: '', part }, h.technicianId);
    const three = await lowStockLines(runtime);
    expect(three).toEqual([expect.objectContaining({ itemId, qty: 3 })]);
    expect(sendLineCaption(three[0]!, true)?.text).toMatch(/^Ditunggu\s3\spelanggan/);
  });

  test('is taken off when the booking is changed to another phone', async () => {
    const { h, part } = await setup(9405);
    const bookingId = await book(h, tenOn(h, 1));
    await h.run('setBookingPart', { bookingId, part }, h.cashierId);
    const details = {
      bookingId,
      customerName: 'Yohana Wenda',
      customerPhone: '0812-3456-7890',
      repairTypes: [],
      problem: 'Baterai cepat habis',
    };
    const phone = { brand: 'Xiaomi', model: 'Redmi Note 12' };
    await h.run('changeBooking', { ...details, device: phone, at: tenOn(h, 2) }, h.cashierId);
    expect(await partOf(h, bookingId)).toEqual(part);
    await h.run(
      'changeBooking',
      { ...details, device: { brand: 'Samsung', model: 'Galaxy A14' }, at: tenOn(h, 2) },
      h.cashierId,
    );
    expect(await partOf(h, bookingId)).toBeNull();
  });

  test('is told of on a device that does not hold the orders', async () => {
    const { h, part } = await setup(9406);
    const bookingId = await book(h, tenOn(h, 1));
    await h.run('setBookingPart', { bookingId, part }, h.cashierId);
    const inventory = {
      query: ((name: string, input: never) =>
        name === 'itemReorders'
          ? Promise.reject(new DomainError('NOT_ON_DEVICE', {}))
          : h.queryInventory(name as never, input, h.technicianId)) as never,
    };
    expect((await readPartStandings(inventory, h.now())).size).toBe(0);
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: part.itemId, counted: 1 }] },
      h.storeOwnerId,
    );
    const standings = await readPartStandings(inventory, h.now());
    expect(standings.get(bookingId)?.state).toBe('here');
  });

  test('is no longer got in once the customer came, did not come, or cancelled', async () => {
    const { h, part } = await setup(9404);
    const came = await book(h, tenOn(h, 1));
    const cancelled = await book(h, tenOn(h, 1));
    const missed = await book(h, tenOn(h, 1));
    for (const bookingId of [came, cancelled, missed]) {
      await h.run('setBookingPart', { bookingId, part }, h.cashierId);
    }
    await h.run('openTicket', intake(h, { bookingId: came }), h.cashierId);
    await h.run('cancelBooking', { bookingId: cancelled }, h.cashierId);
    const scope = { tenantId: h.tenantId, storeId: h.storeId };
    const needing = (now: number) => bookingsNeedingParts(h.db as never, scope, now);
    const closing = closingOf(tenOn(h, 1));
    expect((await needing(closing - 1)).map((one) => one.bookingId)).toEqual([missed]);
    expect(await needing(closing)).toEqual([]);
    expect(await waited(h, closing)).toEqual([]);
  });
});

describe('whether the part is there', () => {
  const item = (onHand: number, tickets: number, bookings: readonly string[]) => ({
    id: 'bat',
    onHand,
    consignedBy: null,
    tickets: Array.from({ length: tickets }, () => null),
    bookings: bookings.map((bookingId) => ({ bookingId })),
  });
  const reorder = (coming: number, drafted: number, packSize: number | null = null) =>
    new Map([
      [
        'bat',
        {
          coming,
          drafted,
          packSize,
          source: { kind: 'store' as const, id: 'gudang', name: 'Gudang', pinned: true },
        },
      ],
    ]);
  const states = (...args: Parameters<typeof bookingPartStandings>) =>
    [...bookingPartStandings(...args).values()].map((one) => one.state);

  test('one piece serves one customer, the servisan in the store first', () => {
    expect(states([item(2, 1, ['a', 'b', 'c', 'd'])], reorder(1, 1))).toEqual([
      'here',
      'coming',
      'drafted',
      'missing',
    ]);
    // Stock below zero is no stock, and asks for no more than the customers waiting.
    const [below] = bookingPartStandings([item(-3, 0, ['a'])], reorder(0, 0)).values();
    expect(below).toEqual({
      itemId: 'bat',
      state: 'missing',
      short: 1,
      consigned: false,
      source: { id: 'gudang', name: 'Gudang' },
    });
  });

  test('where orders are not kept, only a part that is here is told of', () => {
    const standings = bookingPartStandings([item(1, 0, ['a', 'b'])], null);
    expect([...standings.keys()]).toEqual(['a']);
    expect(standings.get('a')?.state).toBe('here');
  });

  test('what is short is asked for in whole packs, for everyone waiting', () => {
    const standings = bookingPartStandings([item(1, 2, ['a', 'b'])], reorder(0, 0, 5));
    expect(standings.get('a')?.short).toBe(5);
    expect(states([item(9, 0, ['a'])], new Map())).toEqual(['here']);
  });
});
