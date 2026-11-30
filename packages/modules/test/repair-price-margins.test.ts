// The margin check: a row whose part, learned from the store's past servisan, now costs so much that
// its price keeps less than the owner's minimum, with the price that would keep it.
import { afterEach, describe, expect, test } from 'vitest';

import {
  learnedParts,
  marginOf,
  priceForMargin,
  type PriceMarginRow,
} from '../src/repair/price-margins.queries.js';
import type { PriceRow } from '../src/repair/price-rows.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const SINCE = { since: 0 };

/** An LCD for the A14 received at `unitCost` a piece. */
async function receive(h: RepairHarness, itemId: string, supplierId: string, unitCost: number) {
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty: 2 }], place: true },
    h.storeOwnerId,
  )) as { orderId: string };
  await h.purchasing(
    'receiveOrder',
    { orderId, lines: [{ itemId, qty: 2, unitCost }] },
    h.storeOwnerId,
  );
}

describe('the margin check', () => {
  test('a price is rounded up to keep the margin', () => {
    expect(marginOf(650_000, 400_000)).toBe(38);
    expect(priceForMargin(400_000, 40)).toBe(670_000);
    expect(marginOf(priceForMargin(400_000, 40), 400_000)).toBeGreaterThanOrEqual(40);
  });

  test("a row's part is the one its repair alone took most, on a phone it prices", () => {
    const row: PriceRow = {
      id: 'p',
      repairType: 'screen',
      grade: 'original',
      models: [],
      listAmount: 1,
      storeAmount: null,
      amount: 1,
      updatedAt: 0,
    };
    const ticket = (items: string[], at: number, grade = 'original', keys = ['a14']) => ({
      keys,
      types: [{ item: 'screen', grade: { item: grade, label: null } }],
      at,
      items,
    });
    const parts = learnedParts(
      [{ row, keys: new Set(['a14']) }],
      [
        ticket(['lcd'], 1),
        ticket(['lcd', 'glue'], 2),
        ticket(['lcd'], 3),
        // Another grade, another phone, or two repairs at once teach nothing.
        ticket(['kw'], 4, 'kw'),
        ticket(['kw'], 5, 'original', ['a54']),
        { ...ticket(['kw'], 6), types: [...ticket([], 6).types, { item: 'battery', grade: null }] },
      ],
    );
    expect(parts.get('p')).toEqual({ itemId: 'lcd', uses: 3 });
  });

  test('a dearer part flags the row with a price that keeps the margin, until kept', async () => {
    const h = await openRepairHarness(71);
    open.push(h);
    const { priceIds } = (await h.run(
      'savePrices',
      {
        rows: [
          {
            repairType: 'screen',
            models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            grade: 'original',
            amount: 650_000,
          },
        ],
      } as never,
      h.ownerId,
    )) as { priceIds: string[] };
    const priceId = priceIds[0]!;
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD Galaxy A14', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await receive(h, itemId, supplierId, 300_000);
    const { ticketId, ticketNumber } = (await h.run(
      'openTicket',
      intake(h, { repairTypes: ['screen'] }),
      h.cashierId,
    )) as { ticketId: string; ticketNumber: string };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.runInventory(
      'takePart',
      { itemId, qty: 1, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } },
      h.technicianId,
    );
    const margins = async () =>
      (await h.query('priceMargins', SINCE, h.ownerId)).rows as PriceMarginRow[];

    // No minimum set: nothing is checked.
    expect(await margins()).toEqual([]);
    await h.run('setPriceMargin', { percent: 40 }, h.ownerId);
    expect((await h.query('priceMargin', {}, h.ownerId)).rows).toEqual([{ percent: 40 }]);
    // At 300.000 the price keeps 53%.
    expect(await margins()).toEqual([]);

    // The supplier's price goes up: one left at 300.000 and two at 600.000 average 500.000.
    await receive(h, itemId, supplierId, 600_000);
    const [flagged] = await margins();
    expect(flagged).toMatchObject({
      id: priceId,
      partName: 'LCD Galaxy A14',
      cost: 500_000,
      uses: 1,
      margin: 23,
      suggested: 835_000,
      minimum: 40,
    });

    // Kept at this cost: not asked again until the part costs more.
    await h.run('keepPriceCost', { priceId, cost: 500_000 }, h.ownerId);
    expect(await margins()).toEqual([]);
    await receive(h, itemId, supplierId, 700_000);
    expect((await margins()).map((row) => row.id)).toEqual([priceId]);

    // Taking the suggestion clears it.
    const [again] = await margins();
    await h.run(
      'savePrices',
      {
        rows: [
          {
            priceId,
            repairType: 'screen',
            models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            grade: 'original',
            amount: again!.suggested,
          },
        ],
      } as never,
      h.ownerId,
    );
    expect(await margins()).toEqual([]);

    // Only whoever changes the list reads or sets it.
    await expect(h.query('priceMargins', SINCE, h.cashierId)).rejects.toThrow();
    await expect(h.run('setPriceMargin', { percent: 10 }, h.cashierId)).rejects.toThrow();
  });
});
