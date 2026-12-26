// Tunggu sparepart naming the part awaited (owner decision 2026-12-09): the part is one of the
// business's parts still on its list, the servisan shows it while it waits, and the store's waiting
// servisan are found by it when it comes into stock, so its technician can be told.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { beforeAll } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enInventory from '../src/inventory/i18n/en.json' with { type: 'json' };
import idInventory from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { itemReordersHandler, waitedItemsHandler } from '../src/inventory/queries.js';
import { REPAIR_PERMISSION } from '../src/repair/constants.js';
import { lowStockLines, sendLineCaption } from '../src/inventory/transfers/request-forms.js';
import {
  awaitedPart,
  ticketsAwaitingParts,
  ticketsWaitingForParts,
} from '../src/repair/awaited-part.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function setup(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'IC power Redmi Note 12', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  return { h, itemId, ticketId };
}

async function detail(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as Parameters<
    typeof awaitedPart
  >[0];
}

const scope = (h: RepairHarness) => ({ tenantId: h.tenantId, storeId: h.storeId });

describe('Tunggu sparepart naming a part', () => {
  test('the servisan shows the part while it waits, and the store finds it by the part', async () => {
    const { h, itemId, ticketId } = await setup(9301);
    const part = { itemId, name: 'IC power Redmi Note 12' };
    await h.run('markWaitingForParts', { ticketId, note: 'IC power', part }, h.technicianId);
    expect(awaitedPart(await detail(h, ticketId))).toEqual(part);
    expect(await ticketsAwaitingParts(h.db as never, scope(h), [itemId])).toEqual([
      expect.objectContaining({ ticketId, technicianId: h.technicianId, itemId }),
    ]);
    expect(await ticketsAwaitingParts(h.db as never, scope(h), ['another'])).toEqual([]);
    // Back at work: no longer waiting for it.
    await h.run('startWork', { ticketId, beforePhotos: [] }, h.technicianId);
    expect(awaitedPart(await detail(h, ticketId))).toBeNull();
    expect(await ticketsAwaitingParts(h.db as never, scope(h), [itemId])).toEqual([]);
  });

  test('a part it took since is not ordered again; one that turned out broken is', async () => {
    const { h, itemId, ticketId } = await setup(9311);
    const { ticketNumber } = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    const use = { kind: 'repair_ticket' as const, id: ticketId, label: ticketNumber as string };
    const move = (name: 'takePart' | 'putBackPart', input: object) =>
      h.runInventory(name, { itemId, qty: 1, use, ...input } as never, h.technicianId);
    await h.runInventory('countStock', { counts: [{ itemId, counted: 3 }] }, h.storeOwnerId);
    // The one it took before it paused did not do.
    await move('takePart', {});
    h.advance(60_000);
    const part = { itemId, name: 'IC power Redmi Note 12' };
    await h.run('markWaitingForParts', { ticketId, note: '', part }, h.technicianId);
    const waiting = async () => (await ticketsWaitingForParts(h.db as never, scope(h))).length;
    expect(await waiting()).toBe(1);
    h.advance(60_000);
    await move('takePart', {});
    expect(await waiting()).toBe(0);
    const dead = { rusak: true, note: 'Mati', cause: 'supplier' };
    // The one from before the pause goes back: it has its new one still.
    await move('putBackPart', dead);
    expect(await waiting()).toBe(0);
    await move('putBackPart', dead);
    expect(await waiting()).toBe(1);
    await move('takePart', {});
    expect(await waiting()).toBe(0);
  });

  test('a pause with only a note names no part, as before', async () => {
    const { h, itemId, ticketId } = await setup(9302);
    await h.run('markWaitingForParts', { ticketId, note: 'LCD' }, h.technicianId);
    expect(awaitedPart(await detail(h, ticketId))).toBeNull();
    expect(await ticketsAwaitingParts(h.db as never, scope(h), [itemId])).toEqual([]);
    const op = (await h.ownOps()).filter((o) => o.type === 'repair.work_paused').at(-1)!;
    expect(op.schemaVersion).toBe(2);
    expect(op.payload).toEqual({ note: 'LCD' });
  });

  test('a part that is not on the list is refused', async () => {
    const { h, ticketId } = await setup(9303);
    const err = await h
      .run(
        'markWaitingForParts',
        { ticketId, note: '', part: { itemId: 'no-such-part', name: 'LCD' } },
        h.technicianId,
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect(refusalKeyOf(err)).toBe('repair.refusal.pricePartNotFound');
  });
});

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventory, en: enInventory });
});

describe('parts a servisan waits for, in what the store gets in', () => {
  test('Belanja and Minta barang ask for one per waiting servisan, less the stock here', async () => {
    const { h, itemId, ticketId } = await setup(9304);
    const part = { itemId, name: 'IC power Redmi Note 12' };
    await h.run('markWaitingForParts', { ticketId, note: '', part }, h.technicianId);
    const { ticketId: second } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId: second, beforePhotos: [h.photo(21)] }, h.technicianId);
    await h.run('markWaitingForParts', { ticketId: second, note: '', part }, h.technicianId);

    const waited = (await h.queryInventory('waitedItems', { now: h.now() }, h.cashierId)).rows;
    expect(waited).toEqual([
      expect.objectContaining({
        id: itemId,
        onHand: 0,
        tickets: [
          expect.objectContaining({ ticketId }),
          expect.objectContaining({ ticketId: second }),
        ],
      }),
    ]);

    const runtime = {
      query: ((name: never, input: never) =>
        h.queryInventory(name, input, h.storeOwnerId)) as never,
      now: () => h.now(),
    };
    const lines = await lowStockLines(runtime);
    expect(lines).toEqual([expect.objectContaining({ itemId, qty: 2, onHand: 0 })]);
    expect(lines[0]?.waiting).toHaveLength(2);
    expect(sendLineCaption(lines[0]!, true)?.text).toMatch(/^Ditunggu\s/);

    // Perlu dipesan lists it too, though it was never used before.
    const low = await h.queryInventory(
      'listItems',
      { filter: 'low', now: h.now() },
      h.storeOwnerId,
    );
    expect(low.rows.map((row) => row.id)).toEqual([itemId]);

    // A buyer who may not read servisan is not told of them, but reads the rest.
    const buyer = {
      db: h.db,
      tenantId: h.tenantId,
      storeId: h.storeId,
      userId: h.cashierId,
      hasPermission: (id: string) => id !== REPAIR_PERMISSION.read,
    } as never;
    expect((await waitedItemsHandler({ now: h.now() }, buyer)).rows).toEqual([]);
    const seen = await itemReordersHandler({ itemIds: [itemId], now: h.now() }, buyer, []);
    expect(seen.rows).toMatchObject([{ needed: false, qty: 0 }]);

    // One on the shelf already covers one of them; a part already on the ask is left out.
    await h.runInventory('countStock', { counts: [{ itemId, counted: 1 }] }, h.storeOwnerId);
    expect(await lowStockLines(runtime)).toEqual([expect.objectContaining({ itemId, qty: 1 })]);
    expect(await lowStockLines(runtime, new Set([itemId]))).toEqual([]);

    // Back at work on both: nothing is waited for any more.
    await h.run('startWork', { ticketId, beforePhotos: [] }, h.technicianId);
    await h.run('startWork', { ticketId: second, beforePhotos: [] }, h.technicianId);
    expect((await h.queryInventory('waitedItems', { now: h.now() }, h.cashierId)).rows).toEqual([]);
  });
});
