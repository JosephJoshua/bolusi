// Parts out of a dead phone, through the real runtime: only from a phone the shop may keep (let go of
// after the store's days, or signed over by its customer), one of each part, once, at no cost.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { serverStockCost } from '../src/index.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function refusal(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  if (!(err instanceof DomainError)) throw err;
  return refusalKeyOf(err) ?? err.code;
}

const A14 = [{ brand: 'Samsung', model: 'Galaxy A14' }];

async function addItem(
  h: RepairHarness,
  name: string,
  stock: number,
  fits: readonly { readonly brand: string; readonly model: string }[] = A14,
): Promise<string> {
  const { itemId } = (await h.runInventory('addItem', { name, code: null, fits }, h.ownerId)) as {
    itemId: string;
  };
  if (stock > 0) {
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  }
  return itemId;
}

/** A servisan the customer called off, its phone still on the shelf. */
async function calledOff(h: RepairHarness) {
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.run('cancelTicket', { ticketId, reason: 'Mati total', fee: 0 }, h.storeOwnerId);
  return { ticketId, phone: { id: ticketId, label: ticketNumber } };
}

const give = (h: RepairHarness, ticketId: string, userId = h.storeOwnerId) =>
  h.run(
    'releaseDevice',
    { ticketId, reason: 'Diberikan ke toko', photo: h.photo(61), signature: h.photo(62) },
    userId,
  );

describe('a customer gives their phone to the shop', () => {
  test('the photo of the phone is no signature', async () => {
    const h = await harness(6709);
    const { ticketId } = await calledOff(h);
    const photo = h.photo(61);
    const asked = { ticketId, reason: 'Diberikan ke toko', photo, signature: photo };
    expect(await refusal(h.run('releaseDevice', asked, h.storeOwnerId))).toBe(
      'repair.refusal.customerAgreementMismatch',
    );
  });

  test('an owner takes it at once when the customer signs, never without', async () => {
    const h = await harness(6701);
    const { ticketId } = await calledOff(h);
    const unsigned = { ticketId, reason: 'Diberikan ke toko', photo: h.photo(61) };
    expect(await refusal(h.run('releaseDevice', unsigned, h.storeOwnerId))).toBe(
      'repair.refusal.notUncollected',
    );
    expect(await refusal(give(h, ticketId, h.cashierId))).toBe('PERMISSION_DENIED');

    await give(h, ticketId);
    const row = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(row.location).toBe('released');
    expect(row.photos.map((p: { slot: string }) => p.slot)).toEqual(
      expect.arrayContaining(['released', 'released_signature']),
    );
    expect(row.events.at(-1).detail).toMatchObject({ givenUp: true });
  });

  test('not while it is still being worked on', async () => {
    const h = await harness(6702);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await expect(give(h, ticketId)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });
});

describe('a part out of a dead phone', () => {
  test('comes into stock once, one of each, and never from a phone still the customer’s', async () => {
    const h = await harness(6703);
    const battery = await addItem(h, 'Baterai A14 bekas', 0);
    const camera = await addItem(h, 'Kamera A14 bekas', 0);
    const { ticketId, phone } = await calledOff(h);
    const take = (itemId: string, over = {}, userId = h.cashierId) =>
      h.runInventory('takeFromPhone', { itemId, phone: { ...phone, ...over } }, userId);

    expect(await refusal(take(battery))).toBe('repair.refusal.phoneNotOurs');
    await give(h, ticketId);
    expect(await refusal(take(battery, { label: 'LAIN-0001' }))).toBe(
      'inventory.refusal.wrongSource',
    );
    await take(battery);
    expect(await refusal(take(battery))).toBe('inventory.refusal.alreadyRecorded');
    await take(camera);

    const onHand = async (itemId: string) =>
      (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0].onHand;
    expect([await onHand(battery), await onHand(camera)]).toEqual([1, 1]);
    const out = await h.queryInventory('partsFromPhone', { phoneId: ticketId }, h.cashierId);
    expect(out.rows.map((row) => row.name)).toEqual(['Baterai A14 bekas', 'Kamera A14 bekas']);
    // They came out of it: they are not parts used on it.
    const used = await h.queryInventory(
      'partsForUse',
      { useKind: 'repair_ticket', useId: ticketId },
      h.ownerId,
    );
    expect(used.rows[0].parts).toEqual([]);
  });

  test('a part used on the same phone can still go back as many as it took', async () => {
    const h = await harness(6706);
    const battery = await addItem(h, 'Baterai A14', 3);
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(65)] }, h.technicianId);
    const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber };
    await h.runInventory('takePart', { itemId: battery, qty: 1, use }, h.technicianId);
    await h.run('cancelTicket', { ticketId, reason: 'Mati total', fee: 0 }, h.storeOwnerId);
    await give(h, ticketId);
    const phone = { id: ticketId, label: ticketNumber };
    await h.runInventory('takeFromPhone', { itemId: battery, phone }, h.cashierId);
    await h.runInventory('putBackPart', { itemId: battery, qty: 1, use }, h.ownerId);
    const item = (await h.queryInventory('getItem', { itemId: battery }, h.ownerId)).rows[0];
    expect(item.onHand).toBe(4);
  });

  test('a phone that went home gives nothing', async () => {
    const h = await harness(6704);
    const battery = await addItem(h, 'Baterai A14 bekas', 0);
    const { ticketId, phone } = await calledOff(h);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect(
      await refusal(h.runInventory('takeFromPhone', { itemId: battery, phone }, h.cashierId)),
    ).toBe('repair.refusal.phoneNotOurs');
  });

  test('the server prices it at nothing, so the average falls by what it brought', async () => {
    const h = await harness(6705);
    const lcd = await addItem(h, 'LCD A14', 1);
    await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 300_000 }, h.ownerId);
    const { ticketId, phone } = await calledOff(h);
    await give(h, ticketId);
    const { movementId } = (await h.runInventory(
      'takeFromPhone',
      { itemId: lcd, phone },
      h.cashierId,
    )) as { movementId: string };
    const scope = { tenantId: h.tenantId, storeId: h.storeId };
    expect(await serverStockCost(h.db, scope, movementId)).toEqual({
      itemId: lcd,
      unitCost: 0,
      totalCost: null,
    });
    await h.runInventory('priceStock', { movementId, unitCost: 0 }, h.ownerId);
    const cost = (await h.queryInventory('itemCost', { itemId: lcd }, h.ownerId)).rows[0];
    expect(cost).toMatchObject({ average: 150_000, unpriced: 0 });
    expect(await serverStockCost(h.db, scope, movementId)).toBeNull();
  });

  test('only a part listed for that phone comes in, so nothing comes from nowhere', async () => {
    const h = await harness(6707);
    const other = await addItem(h, 'LCD iPhone 11', 0, [{ brand: 'Apple', model: 'iPhone 11' }]);
    const unlisted = await addItem(h, 'Charger', 0, []);
    const { ticketId, phone } = await calledOff(h);
    await give(h, ticketId);
    for (const itemId of [other, unlisted]) {
      expect(await refusal(h.runInventory('takeFromPhone', { itemId, phone }, h.cashierId))).toBe(
        'inventory.refusal.partNotForPhone',
      );
    }
  });

  test('counted stock with no price yet can still be given one after it', async () => {
    const h = await harness(6708);
    const lcd = await addItem(h, 'LCD A14', 5);
    const { ticketId, phone } = await calledOff(h);
    await give(h, ticketId);
    const { movementId } = (await h.runInventory(
      'takeFromPhone',
      { itemId: lcd, phone },
      h.cashierId,
    )) as { movementId: string };
    await h.runInventory('priceStock', { movementId, unitCost: 0 }, h.ownerId);
    const average = async () =>
      (await h.queryInventory('itemCost', { itemId: lcd }, h.ownerId)).rows[0].average;
    expect(await average()).toBeNull();
    await h.runInventory('setOpeningCost', { itemId: lcd, unitCost: 300_000 }, h.ownerId);
    expect(await average()).toBe(250_000);
  });
});
