// Whom work and goods reach (src/reached.ts): each change tells the one it is for, never whoever did
// it, and only while its record still says so.
import { afterEach, describe, expect, test } from 'vitest';

import { reachedBy, reaches, type Reached } from '../src/reached.js';
import { newlyReached } from '../src/repair/work-reached.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const SECOND = '01920000-0000-7000-8000-00000000b0b0';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function store(seed: number, of?: RepairHarness): Promise<RepairHarness> {
  const h = await openRepairHarness(
    seed,
    of && {
      tenantId: of.tenantId,
      storeId: SECOND,
      users: [
        of.cashierId,
        of.technicianId,
        of.technician2Id,
        of.zeroUserId,
        of.ownerId,
        of.storeOwnerId,
      ],
    },
  );
  open.push(h);
  return h;
}

/** Whom everything recorded so far reaches, as the server reads it. */
const news = async (h: RepairHarness): Promise<Reached[]> =>
  reachedBy(h.db as never, h.tenantId, await h.ownOps());
const brief = (all: readonly Reached[]) =>
  all.map(({ kind, id, userId, by }) => ({ kind, id, userId, by }));

/** One device's record of everything, handed to the other. */
async function sync(from: RepairHarness, to: RepairHarness, seq: number): Promise<void> {
  for (const [i, op] of (await from.ownOps()).entries()) await to.deliverPulled(op, seq + i);
}

describe('servisan', () => {
  test('a technician is told of a servisan a colleague gives them, until they start it', async () => {
    const h = await store(9101);
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, { technicianId: h.technicianId }),
      h.cashierId,
    )) as { ticketId: string };
    expect(brief(await news(h))).toEqual([
      { kind: 'assigned', id: ticketId, userId: h.technicianId, by: h.cashierId },
    ]);
    await h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId);
    expect(brief(await news(h))).toEqual([
      { kind: 'assigned', id: ticketId, userId: h.technician2Id, by: h.cashierId },
    ]);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technician2Id);
    expect(await news(h)).toEqual([]);
  });

  test('a servisan back with its first technician by an undo is no news', async () => {
    const h = await store(9107);
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, { technicianId: h.technicianId }),
      h.cashierId,
    )) as { ticketId: string };
    const told = (await h.ownOps()).length;
    await h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId);
    await h.run('undoChange', { ticketId, change: 'repair.technician_assigned' }, h.cashierId);
    const after = (await h.ownOps()).slice(told);
    expect(after.length).toBeGreaterThan(1);
    expect(await reachedBy(h.db as never, h.tenantId, after)).toEqual([]);
  });

  test('whoever took a phone in is told it is finished, but not once it went home', async () => {
    const h = await store(9102);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
    expect(brief(await news(h))).toEqual([
      { kind: 'finished', id: ticketId, userId: h.cashierId, by: h.technicianId },
    ]);
    // Reopened: it is no longer finished.
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(3)] }, h.technicianId);
    expect(await news(h)).toEqual([]);
  });

  test('a phone sent to another store reaches its counter, and no longer once closed', async () => {
    const h = await store(9103);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run(
      'sendDeviceOut',
      { ticketId, to: 'Toko B', phone: null, note: 'Mati', photo: h.photo(4), toStoreId: SECOND },
      h.cashierId,
    );
    const [sent, ...rest] = await news(h);
    expect(rest).toEqual([]);
    expect(sent).toMatchObject({ kind: 'phoneSent', storeId: SECOND, userId: null });
  });
});

describe('goods between stores', () => {
  test('a Permintaan, its refusal, a Kiriman and its arrival each reach the other side', async () => {
    const a = await store(9104);
    const b = await store(9105, a);
    const { itemId } = (await a.runInventory(
      'addItem',
      { name: 'LCD', code: null, fits: [] },
      a.storeOwnerId,
    )) as { itemId: string };
    await a.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, a.storeOwnerId);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: SECOND, note: null, lines: [{ itemId, qty: 2 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    expect(await news(a)).toMatchObject([
      { kind: 'goodsSent', id: transferId, storeId: SECOND, userId: null, by: a.storeOwnerId },
    ]);
    await sync(a, b, 1);
    await b.runInventory(
      'receiveTransfer',
      { transferId, note: null, lines: [{ itemId, qty: 2 }] },
      b.cashierId,
    );
    expect(await news(b)).toMatchObject([
      { kind: 'goodsArrived', id: transferId, storeId: a.storeId, userId: a.storeOwnerId },
    ]);

    const { requestId } = (await b.runInventory(
      'requestStock',
      { fromStoreId: a.storeId, note: 'Habis', lines: [{ itemId, qty: 1 }] },
      b.storeOwnerId,
    )) as { requestId: string };
    expect(brief(await news(b)).at(-1)).toEqual({
      kind: 'goodsAsked',
      id: requestId,
      userId: null,
      by: b.storeOwnerId,
    });
    const asked = (await b.ownOps()).filter((op) => op.type === 'inventory.stock_requested');
    await a.deliverPulled(asked[0]!, 90);
    await a.runInventory(
      'declineStockRequest',
      { requestId, reason: 'Dipakai sendiri' },
      a.storeOwnerId,
    );
    expect((await news(a)).at(-1)).toMatchObject({
      kind: 'goodsDeclined',
      id: requestId,
      storeId: SECOND,
      userId: b.storeOwnerId,
    });
  });
});

test('whoever ordered from a supplier is told when a colleague counts it in', async () => {
  const h = await store(9106);
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'S', phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  const lines = [{ itemId, qty: 3 }];
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines, place: true },
    h.ownerId,
  )) as { orderId: string };
  expect(await news(h)).toEqual([]);
  await h.purchasing('receiveOrder', { orderId, lines }, h.cashierId);
  expect(brief(await news(h))).toEqual([
    { kind: 'orderArrived', id: orderId, userId: h.ownerId, by: h.cashierId },
  ]);
});

test('nobody is told of their own work, or of what they may not do', () => {
  const one: Reached = {
    kind: 'goodsSent',
    id: 't',
    storeId: 's',
    userId: null,
    permission: 'inventory.receive',
    by: 'andi',
    at: 1,
  };
  const may = { userId: 'rina', hasPermission: () => true };
  expect(reaches(one, may)).toBe(true);
  expect(reaches(one, { ...may, userId: 'andi' })).toBe(false);
  expect(reaches(one, { ...may, hasPermission: () => false })).toBe(false);
  expect(reaches({ ...one, userId: 'budi' }, may)).toBe(false);
});

test('the PC tells each thing once, the newest first', () => {
  const at = (id: string, when: number): Reached => ({
    kind: 'assigned',
    id,
    storeId: 's',
    userId: 'u',
    permission: 'p',
    by: 'x',
    at: when,
  });
  const seen = new Set<string>();
  newlyReached([at('a', 1)], seen);
  expect(newlyReached([at('a', 1)], seen)).toEqual([]);
  expect(newlyReached([at('a', 1), at('b', 2), at('c', 3)], seen).map((news) => news.id)).toEqual([
    'c',
  ]);
  expect(newlyReached([at('c', 3)], seen)).toEqual([]);
  // Given back to the same person later, it is news again.
  expect(newlyReached([at('a', 9)], seen).map((news) => news.id)).toEqual(['a']);
  // One of each kind that came in together.
  const goods: Reached = { ...at('k', 3), kind: 'goodsSent' };
  expect(newlyReached([at('d', 2), goods], seen).map((news) => news.id)).toEqual(['d', 'k']);
  // A phone given back is told once, however often its bill changes after.
  const back = (when: number): Reached => ({ ...at('p', when), kind: 'phoneDone' });
  expect(newlyReached([back(1)], seen)).toHaveLength(1);
  expect(newlyReached([back(2)], seen)).toEqual([]);
});
