// Minimum stock, through the real runtime (product-scope.md, "Beranda: the owner view"): each part
// has a minimum per store, the owner's number or about a week of the last 30 days' use; below it the
// part is listed under Hampir habis. Only whoever manages the list changes it.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import {
  INVENTORY_OP,
  minimumUsedSince,
  parseMinimum,
  suggestedMinimum,
} from '../src/inventory/constants.js';
import { minimumSetPayload } from '../src/inventory/operations.js';
import { listItemsInput, type ItemMinimumRow } from '../src/inventory/queries.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
}

async function addItem(h: RepairHarness, name: string, stock: number): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  return itemId;
}

/** A servisan in work, to take parts for. */
async function use(h: RepairHarness) {
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  return { kind: 'repair_ticket', id: ticketId, label: ticketNumber };
}

async function minimum(h: RepairHarness, itemId: string): Promise<ItemMinimumRow> {
  return (
    await h.queryInventory(
      'itemMinimum',
      { itemId, usedSince: minimumUsedSince(h.now()) },
      h.cashierId,
    )
  ).rows[0] as ItemMinimumRow;
}

async function low(h: RepairHarness): Promise<string[]> {
  const page = await h.queryInventory(
    'listItems',
    { filter: 'low', usedSince: minimumUsedSince(h.now()) },
    h.cashierId,
  );
  const count = await h.queryInventory(
    'countItems',
    { filter: 'low', usedSince: minimumUsedSince(h.now()) },
    h.cashierId,
  );
  const ids = page.rows.map((row: { id: string }) => row.id);
  expect(count.rows[0].count).toBe(ids.length);
  return ids;
}

describe('the suggested minimum', () => {
  test('is a week of the last 30 days of use, rounded up; none for a part nobody used', () => {
    expect(suggestedMinimum(0)).toBe(0);
    expect(suggestedMinimum(-2)).toBe(0);
    expect(suggestedMinimum(1)).toBe(1);
    expect(suggestedMinimum(30)).toBe(7);
    expect(suggestedMinimum(31)).toBe(8);
    expect(suggestedMinimum(13)).toBe(4);
  });

  test('counts parts taken in the last 30 days less those put back, and the SQL agrees', async () => {
    const h = await harness(7601);
    const lcd = await addItem(h, 'LCD iPhone 11', 20);
    const unused = await addItem(h, 'Baterai Redmi 9', 3);
    const s = await use(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 2, use: s }, h.technicianId);
    h.advance(40 * DAY);
    const t = await use(h);
    await h.runInventory('takePart', { itemId: lcd, qty: 9, use: t }, h.technicianId);
    await h.runInventory('putBackPart', { itemId: lcd, qty: 1, use: t }, h.technicianId);

    // The two taken 40 days ago are out of the window.
    expect(await minimum(h, lcd)).toEqual({
      used: 8,
      suggested: 2,
      set: null,
      minimum: 2,
      onTheWay: 0,
    });
    expect(suggestedMinimum(8)).toBe(2);
    expect(await minimum(h, unused)).toEqual({
      used: 0,
      suggested: 0,
      set: null,
      minimum: 0,
      onTheWay: 0,
    });
  });
});

describe('running low', () => {
  test('lists parts below their minimum, never a part with none; the owner’s number wins', async () => {
    const h = await harness(7602);
    const lcd = await addItem(h, 'LCD iPhone 11', 9);
    const glass = await addItem(h, 'Tempered glass A15', 0);
    const s = await use(h);
    // 8 taken: a suggested minimum of 2, and 1 left.
    await h.runInventory('takePart', { itemId: lcd, qty: 8, use: s }, h.technicianId);
    expect(await low(h)).toEqual([lcd]);

    // Out of stock with no use and no minimum is not "running low".
    expect(await low(h)).not.toContain(glass);
    await h.runInventory('setMinimum', { itemId: glass, minimum: 5 }, h.storeOwnerId);
    await h.runInventory('setMinimum', { itemId: lcd, minimum: 1 }, h.storeOwnerId);
    expect(await low(h)).toEqual([glass]);
    expect(await minimum(h, lcd)).toEqual({
      used: 8,
      suggested: 2,
      set: 1,
      minimum: 1,
      onTheWay: 0,
    });

    // Back on the suggestion.
    await h.runInventory('setMinimum', { itemId: lcd, minimum: null }, h.storeOwnerId);
    expect((await minimum(h, lcd)).set).toBeNull();
    expect((await low(h)).sort()).toEqual([lcd, glass].sort());
  });

  test('the low list needs the window it counts use from', () => {
    expect(listItemsInput.safeParse({ filter: 'low' }).success).toBe(false);
    expect(listItemsInput.safeParse({ filter: 'low', usedSince: 1 }).success).toBe(true);
  });
});

describe('setting a minimum', () => {
  test('is for whoever manages the list, whole numbers 0 to 9999, on a real part', async () => {
    const h = await harness(7603);
    const lcd = await addItem(h, 'LCD iPhone 11', 2);
    for (const userId of [h.cashierId, h.technicianId]) {
      await expectCode(
        h.runInventory('setMinimum', { itemId: lcd, minimum: 3 }, userId),
        'PERMISSION_DENIED',
      );
    }
    for (const value of [-1, 10_000, 1.5]) {
      await expectCode(
        h.runInventory('setMinimum', { itemId: lcd, minimum: value }, h.storeOwnerId),
        'VALIDATION_FAILED',
      );
    }
    expect(minimumSetPayload.safeParse({ minimum: null }).success).toBe(true);
    expect(minimumSetPayload.safeParse({ minimum: 3, extra: 1 }).success).toBe(false);
    expect(INVENTORY_OP.minimumSet).toBe('inventory.minimum_set');
    expect(parseMinimum('')).toBeNull();
    expect(parseMinimum('12')).toBe(12);
    expect(parseMinimum('10000')).toBeNull();
  });
});
