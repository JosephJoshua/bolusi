// Permintaan barang (owner decision 2026-12-09): a store asks another for parts; nothing moves until
// the asked store answers it with a Kiriman, which closes it, or declines it with why. The store
// that asked may take it back while it waits.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { inventoryModule } from '../src/index.js';
import type {
  StockRequestDetailRow,
  StockRequestRow,
} from '../src/inventory/transfers/requests.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A Gudang (a) with 10 LCDs, and a store (b) of the same business. */
async function stores(seed: number) {
  const a = await openRepairHarness(seed);
  open.push(a);
  const b = await openRepairHarness(seed + 1, {
    tenantId: a.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  const { itemId: lcd } = (await a.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10 + frame', code: null, fits: [] },
    a.storeOwnerId,
  )) as { itemId: string };
  await a.runInventory('countStock', { counts: [{ itemId: lcd, counted: 10 }] }, a.storeOwnerId);
  const seqs = new Map<RepairHarness, number>([
    [a, 1],
    [b, 1],
  ]);
  /** What `from` recorded that `to` (or every store) reads, as it comes down to `to`. */
  const sync = async (from: RepairHarness, to: RepairHarness, seen: Set<string>) => {
    for (const op of await from.ownOps()) {
      if (seen.has(op.id)) continue;
      seen.add(op.id);
      const declared = inventoryModule.operations[op.type];
      if (op.storeId === null || declared?.otherStore?.(op.payload) === to.storeId) {
        const seq = seqs.get(to)!;
        seqs.set(to, seq + 1);
        await to.deliverPulled(op, seq);
      }
    }
  };
  const fromA = new Set<string>();
  const fromB = new Set<string>();
  await sync(a, b, fromA);
  const list = async (h: RepairHarness) =>
    (await h.queryInventory('listStockRequests', { now: h.now() }, h.storeOwnerId))
      .rows as StockRequestRow[];
  const detail = async (h: RepairHarness, requestId: string) =>
    (await h.queryInventory('getStockRequest', { requestId }, h.storeOwnerId))
      .rows[0] as StockRequestDetailRow;
  const ask = async (qty: number) =>
    (
      (await b.runInventory(
        'requestStock',
        { fromStoreId: a.storeId, note: 'Stok habis', lines: [{ itemId: lcd, qty }] },
        b.storeOwnerId,
      )) as { requestId: string }
    ).requestId;
  return {
    a,
    b,
    lcd,
    ask,
    list,
    detail,
    toA: () => sync(b, a, fromB),
    toB: () => sync(a, b, fromA),
  };
}

describe('asking another store for parts', () => {
  test('the asked store sees it with its own stock, and answers it with a Kiriman, partly', async () => {
    const { a, b, lcd, ask, list, detail, toA, toB } = await stores(7701);
    const requestId = await ask(12);
    // Nothing moved: only asked.
    expect((await list(b))[0]).toMatchObject({ direction: 'out', qty: 12, closedAs: null });
    await toA();
    expect(await detail(a, requestId)).toMatchObject({
      direction: 'in',
      storeId: b.storeId,
      note: 'Stok habis',
      lines: [{ itemId: lcd, name: 'LCD Redmi Note 10 + frame', qty: 12, onHand: 10 }],
    });

    // Ten of the twelve go: the Kiriman closes the request.
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 10 }], requestId },
      a.storeOwnerId,
    )) as { transferId: string };
    expect(await detail(a, requestId)).toMatchObject({ closedAs: 'sent', transferId });
    await toB();
    expect((await list(b))[0]).toMatchObject({ closedAs: 'sent', transferId });
    // Answered once: a second Kiriman for it is refused.
    await expect(
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }], requestId },
        a.storeOwnerId,
      ),
    ).rejects.toMatchObject({ refusal: 'inventory.refusal.requestClosed' });
  });

  test('the asked store declines it with a reason; the store that asked may take one back', async () => {
    const { a, b, ask, list, toA, toB } = await stores(7703);
    const declined = await ask(2);
    const withdrawn = await ask(3);
    await toA();
    await a.runInventory(
      'declineStockRequest',
      { requestId: declined, reason: 'Gudang juga habis' },
      a.storeOwnerId,
    );
    await b.runInventory('withdrawStockRequest', { requestId: withdrawn }, b.storeOwnerId);
    await toB();
    await toA();
    const byId = (rows: readonly StockRequestRow[]) => new Map(rows.map((row) => [row.id, row]));
    expect(byId(await list(b)).get(declined)).toMatchObject({
      closedAs: 'declined',
      closeReason: 'Gudang juga habis',
    });
    expect(byId(await list(a)).get(withdrawn)).toMatchObject({ closedAs: 'withdrawn' });
    // Only the asked store answers, and only the store that asked takes it back.
    await expect(
      b.runInventory('declineStockRequest', { requestId: withdrawn, reason: 'x' }, b.storeOwnerId),
    ).rejects.toMatchObject({ code: 'ENTITY_NOT_FOUND' });
  });

  test('a modified app answering for another store, or with another Kiriman, is refused', async () => {
    const { a, b, lcd, ask, toA } = await stores(7705);
    const requestId = await ask(1);
    await toA();
    const asked = (await b.ownOps()).find((op) => op.type === 'inventory.stock_requested')!;
    // The store that asked cannot close it as sent.
    await expect(
      b.checkRule({
        ...asked,
        id: '01920000-0000-7000-8000-0000000d0001',
        type: 'inventory.stock_request_answered',
        payload: { toStoreId: b.storeId, transferId: '01920000-0000-7000-8000-0000000d0002' },
      } as SignedOperation),
    ).rejects.toMatchObject({ refusal: 'inventory.refusal.requestMismatch' });
    // The asked store cannot answer it with a Kiriman it never sent.
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    const sent = (await a.ownOps()).find((op) => op.type === 'inventory.transfer_sent')!;
    const answer = {
      ...sent,
      id: '01920000-0000-7000-8000-0000000d0003',
      type: 'inventory.stock_request_answered',
      entityType: 'inventory_stock_request',
      entityId: requestId,
    };
    await expect(
      a.checkRule({
        ...answer,
        payload: { toStoreId: b.storeId, transferId: '01920000-0000-7000-8000-0000000d0004' },
      } as SignedOperation),
    ).rejects.toMatchObject({ refusal: 'inventory.refusal.requestMismatch' });
    await expect(
      a.checkRule({ ...answer, payload: { toStoreId: b.storeId, transferId } } as SignedOperation),
    ).resolves.toBeUndefined();
  });
});
