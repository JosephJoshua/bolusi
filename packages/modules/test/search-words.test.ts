// The owner's own search words through the real runtime: the main owner saves them once for the
// business, every search on the device finds by them at once (the warm index included), nobody else
// may change them, and a member longer than two words is refused.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function addItem(h: RepairHarness, name: string): Promise<void> {
  await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId);
}

const itemNames = async (h: RepairHarness, text: string): Promise<string[]> =>
  (await h.queryInventory('listItems', { text }, h.ownerId)).rows.map(
    (row) => (row as { name: string }).name,
  );

describe("the owner's own search words", () => {
  test('saved once, every search finds by them, the warm index included', async () => {
    const h = await harness(7101);
    await addItem(h, 'Baterai Oppo A5s');
    await addItem(h, 'LCD Samsung A12');
    const opened = (await h.run(
      'openTicket',
      { ...intake(h), complaint: 'Aki kembung' },
      h.cashierId,
    )) as { ticketId: string };
    // Warm both indexes before the words exist: "aki" means nothing yet to the parts.
    expect(await itemNames(h, 'aki')).toEqual([]);
    expect(
      (await h.query('searchTickets', { text: 'baterai' }, h.cashierId)).rows.map((r) => r.id),
    ).toEqual([]);

    await h.platform('changeSearchWords', { groups: [['aki', 'baterai']] }, h.ownerId);

    expect(await itemNames(h, 'aki')).toEqual(['Baterai Oppo A5s']);
    expect(
      (await h.query('searchTickets', { text: 'baterai' }, h.cashierId)).rows.map((r) => r.id),
    ).toEqual([opened.ticketId]);
    // The shop vocabulary still holds alongside.
    expect(await itemNames(h, 'layar')).toEqual(['LCD Samsung A12']);
  });

  test('only the main owner changes them', async () => {
    const h = await harness(7102);
    for (const userId of [h.cashierId, h.storeOwnerId]) {
      const error = await h
        .platform('changeSearchWords', { groups: [['aki', 'baterai']] }, userId)
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('PERMISSION_DENIED');
    }
  });

  test('blanks and repeats are dropped; a member of three words is refused', async () => {
    const h = await harness(7103);
    const saved = (await h.platform(
      'changeSearchWords',
      { groups: [['Aki ', 'aki', 'baterai', ' '], ['sendiri']] },
      h.ownerId,
    )) as { groups: number };
    expect(saved.groups).toBe(1);

    const error = await h
      .platform('changeSearchWords', { groups: [['tidak bisa cas', 'tdk ngecas']] }, h.ownerId)
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect((error as DomainError).code).toBe('VALIDATION_FAILED');
  });
});
