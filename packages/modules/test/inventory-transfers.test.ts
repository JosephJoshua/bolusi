// Parts sent between stores through the real runtime (owner decisions 2026-11-25): stock leaves the
// sender at once, arrives at the receiver only when counted in, never more than was sent; what does
// not arrive stays "Belum sampai" until the sending owner settles it back into stock or writes it off
// with a reason; a cancel takes everything back but only before anything arrived; and an arrival
// recorded offline before a cancel still stands, leaving the transfer over for the owner to settle.
//
// Each store is its own phone. Between them only the ops a store would pull travel: the ops that
// name the other store (`otherStore`): the transfer's records, and the movements its parts left the
// sender's stock in, so only what really left can arrive. Nothing else of the sender's stock.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { inventoryModule, serverStockCost } from '../src/index.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { movementTitle } from '../src/inventory/labels.js';
import {
  INVENTORY_CONFLICT_KEY,
  MOVEMENT_RECORD,
  movementRecord,
} from '../src/inventory/constants.js';
import {
  lineProgress,
  lineStatus,
  receiveCaption,
  transferHistory,
} from '../src/inventory/transfers/view.js';
import type { TransferDetailRow } from '../src/inventory/index.js';
import { reorderPlan, transferSupplies } from '../src/inventory/index.js';
import {
  readFlaggedTransfers,
  settlesLost,
  type FlaggedTransferRecord,
} from '../src/inventory/transfers/flags.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';
import { canTrack, transferLate } from '../src/inventory/transfers/tracking-view.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

/** Two stores of one business, one phone each, sharing the parts list. */
async function twoStores(seed: number) {
  const a = await openRepairHarness(seed);
  open.push(a);
  const b = await openRepairHarness(seed + 1, {
    tenantId: a.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  const delivered = new Map<RepairHarness, Set<string>>([
    [a, new Set()],
    [b, new Set()],
  ]);
  let arrival = 1;
  /** What `to` would pull from `from`: tenant-wide ops (the parts list) and ops naming its store. */
  const sync = async (
    from: RepairHarness,
    to: RepairHarness,
    skip: (op: SignedOperation) => boolean = () => false,
  ) => {
    const seen = delivered.get(to)!;
    for (const op of await from.ownOps()) {
      if (seen.has(op.id) || skip(op)) continue;
      const declared = inventoryModule.operations[op.type];
      const reaches = op.storeId === null || declared?.otherStore?.(op.payload) === to.storeId;
      if (!reaches) continue;
      seen.add(op.id);
      await to.deliverPulled(op, arrival++);
    }
  };
  return { a, b, sync };
}

async function addItem(h: RepairHarness, name: string, stock = 0): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  if (stock > 0) {
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  }
  return itemId;
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0].onHand as number;
}

async function transfer(h: RepairHarness, transferId: string): Promise<TransferDetailRow> {
  return (await h.queryInventory('getTransfer', { transferId }, h.storeOwnerId))
    .rows[0] as TransferDetailRow;
}

/** Store A has 10 LCDs and 4 batteries and sends 5 and 2 to store B; B has the parts list. */
async function sent(seed: number) {
  const stores = await twoStores(seed);
  const { a, b, sync } = stores;
  const lcd = await addItem(a, 'LCD Redmi Note 10 + frame', 10);
  const battery = await addItem(a, 'Baterai Redmi Note 10', 4);
  const { transferId, transferNumber } = (await a.runInventory(
    'sendTransfer',
    {
      toStoreId: b.storeId,
      note: 'Untuk servisan besok',
      lines: [
        { itemId: lcd, qty: 5 },
        { itemId: battery, qty: 2 },
      ],
    },
    a.storeOwnerId,
  )) as { transferId: string; transferNumber: string };
  await sync(a, b);
  return { ...stores, lcd, battery, transferId, transferNumber };
}

/** The last op of `type` a phone saved. */
async function lastOp(h: RepairHarness, type: string): Promise<SignedOperation> {
  const ops = (await h.ownOps()).filter((op) => op.type === type);
  return ops[ops.length - 1]!;
}

describe('sending', () => {
  test('stock leaves the sender at once; the receiver sees it coming and nothing in stock yet', async () => {
    const { a, b, lcd, battery, transferId, transferNumber } = await sent(7301);
    expect(transferNumber).toMatch(/^TR-[0-9A-Z]{3}-0001$/);
    expect(await onHand(a, lcd)).toBe(5);
    expect(await onHand(a, battery)).toBe(2);
    expect(await onHand(b, lcd)).toBe(0);

    const out = await transfer(a, transferId);
    const incoming = await transfer(b, transferId);
    expect(out.direction).toBe('out');
    expect(incoming.direction).toBe('in');
    for (const row of [out, incoming]) {
      expect(row.stage).toBe('sent');
      expect(row.missingQty).toBe(7);
      expect(row.fromStoreId).toBe(a.storeId);
      expect(row.toStoreId).toBe(b.storeId);
    }
    expect(incoming.can.receive).toBe(true);
    const list = (await b.queryInventory('listTransfers', { direction: 'in' }, b.storeOwnerId))
      .rows;
    expect(list.map((row) => row.id)).toEqual([transferId]);
  });

  test("the sender's history says where the parts went", async () => {
    const { a, lcd, transferNumber } = await sent(7302);
    const item = (await a.queryInventory('getItem', { itemId: lcd }, a.storeOwnerId)).rows[0];
    const latest = item.movements[0];
    expect(latest.qty).toBe(-5);
    expect(movementTitle(latest)).toBe(`Dikirim lewat ${transferNumber}`);
  });

  test('both histories open the Kiriman: the send at the sender, the arrival at the receiver', async () => {
    const { a, b, lcd, transferId } = await sent(7303);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 5 }], note: null },
      b.storeOwnerId,
    );
    for (const phone of [a, b]) {
      const item = (await phone.queryInventory('getItem', { itemId: lcd }, phone.storeOwnerId))
        .rows[0];
      expect(movementRecord(item.movements[0])).toEqual({
        kind: MOVEMENT_RECORD.transfer,
        id: transferId,
      });
    }
  });

  test('a cashier without "Kirim barang antar toko" cannot send', async () => {
    const { a, b } = await twoStores(7303);
    const lcd = await addItem(a, 'LCD A', 3);
    await expectRefused(
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
        a.cashierId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('goods Tanya AI filled in are sent once under its id, however often they are sent', async () => {
    const { a, b } = await twoStores(7312);
    const lcd = await addItem(a, 'LCD A', 3);
    const transferId = '01920000-0000-7000-8000-0000000e0001';
    const send = () =>
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 2 }], transferId },
        a.storeOwnerId,
      );
    expect(await send()).toMatchObject({ transferId });
    await expectRefused(send(), 'VALIDATION_FAILED');
    expect((await transfer(a, transferId)).lines).toMatchObject([{ itemId: lcd, sent: 2 }]);
    expect((await a.ownOps()).filter((op) => op.type === 'inventory.stock_sent')).toHaveLength(1);
  });

  test('goods sent in place of a transfer wait until it is back, whatever the phone had heard', async () => {
    const { a, b, sync } = await twoStores(7313);
    const lcd = await addItem(a, 'LCD A', 10);
    const send = async (qty: number, replaces: readonly string[] = []) =>
      (
        (await a.runInventory(
          'sendTransfer',
          { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty }], replaces },
          a.storeOwnerId,
        )) as { transferId: string }
      ).transferId;
    const first = await send(3);
    await expectRefused(send(5, [first]), 'VALIDATION_FAILED');
    await a.runInventory('cancelTransfer', { transferId: first, reason: null }, a.storeOwnerId);
    const second = await send(5, [first]);
    await sync(a, b);
    await b.runInventory(
      'receiveTransfer',
      { transferId: second, note: null, lines: [{ itemId: lcd, qty: 5 }] },
      b.storeOwnerId,
    );
    await sync(a, b);
    await expectRefused(send(6, [second]), 'VALIDATION_FAILED');
    // One the phone has not heard of is the server's to find: nothing here stands in the way.
    await send(1, ['01920000-0000-7000-8000-0000000e0009']);
    expect(await onHand(a, lcd)).toBe(4);
  });

  test('a store cannot send to itself', async () => {
    const { a } = await twoStores(7304);
    const lcd = await addItem(a, 'LCD A', 3);
    await expectRefused(
      a.runInventory(
        'sendTransfer',
        { toStoreId: a.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
        a.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('the transfer ops and the stock that left reach the other store; the rest stays home', () => {
    const ops = inventoryModule.operations;
    expect(ops['inventory.transfer_sent']?.otherStore?.({ toStoreId: 'b' })).toBe('b');
    expect(ops['inventory.transfer_received']?.otherStore?.({ fromStoreId: 'a' })).toBe('a');
    expect(ops['inventory.transfer_cancelled']?.otherStore?.({ toStoreId: 'b' })).toBe('b');
    expect(ops['inventory.transfer_settled']?.otherStore?.({ toStoreId: 'b' })).toBe('b');
    const sink = { id: 'x', label: 'TR-K7Q-0001' };
    expect(
      ops['inventory.stock_sent']?.otherStore?.({
        sink: { kind: 'transfer', toStoreId: 'b', ...sink },
      }),
    ).toBe('b');
    expect(
      ops['inventory.stock_sent']?.otherStore?.({ sink: { kind: 'transfer_settlement', ...sink } }),
    ).toBeNull();
    expect(ops['inventory.stock_received']?.otherStore).toBeUndefined();
  });
});

describe('receiving', () => {
  test('a short arrival: what came is in stock, the rest stays "Belum sampai" on both sides', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7311);
    await b.runInventory(
      'receiveTransfer',
      {
        transferId,
        lines: [
          { itemId: lcd, qty: 3 },
          { itemId: battery, qty: 2 },
        ],
        note: null,
      },
      b.storeOwnerId,
    );
    await sync(b, a);
    expect(await onHand(b, lcd)).toBe(3);
    expect(await onHand(b, battery)).toBe(2);
    expect(await onHand(a, lcd)).toBe(5);
    for (const phone of [a, b]) {
      const row = await transfer(phone, transferId);
      expect(row.stage).toBe('partial');
      expect(row.missingQty).toBe(2);
      expect(row.arrivals).toHaveLength(1);
    }
    expect((await transfer(a, transferId)).can.cancel).toBe(false);
  });

  test('never more than was sent, however it is split', async () => {
    const { b, lcd, transferId } = await sent(7312);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 4 }], note: null },
      b.storeOwnerId,
    );
    await expectRefused(
      b.runInventory(
        'receiveTransfer',
        { transferId, lines: [{ itemId: lcd, qty: 2 }], note: null },
        b.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    // A tampered phone sending the arrival anyway is refused by the rule.
    const arrival = await lastOp(b, 'inventory.transfer_received');
    await expectRefused(
      b.checkRule({
        ...arrival,
        id: '01920000-0000-7000-8000-00000000f001',
        entityId: '01920000-0000-7000-8000-00000000f002',
        payload: { ...arrival.payload, lines: [{ itemId: lcd, qty: 2 }] },
      }),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanSent',
    );
  });

  test('stock comes in only as the arrival lists it', async () => {
    const { b, lcd, transferId } = await sent(7313);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 1 }], note: null },
      b.storeOwnerId,
    );
    const movement = await lastOp(b, 'inventory.stock_received');
    await expectRefused(
      b.checkRule({
        ...movement,
        id: '01920000-0000-7000-8000-00000000f003',
        entityId: '01920000-0000-7000-8000-00000000f004',
        payload: { ...movement.payload, qty: 5 },
      }),
      'VALIDATION_FAILED',
      'inventory.refusal.transferMismatch',
    );
  });

  test('the sending store cannot record the arrival', async () => {
    const { a, lcd, transferId } = await sent(7314);
    await expectRefused(
      a.runInventory(
        'receiveTransfer',
        { transferId, lines: [{ itemId: lcd, qty: 1 }], note: null },
        a.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
  });
});

describe('stock leaves only as the transfer lists it', () => {
  test('a forged send of more than the transfer lists is refused', async () => {
    const { a, lcd } = await sent(7321);
    const movement = await lastOp(a, 'inventory.stock_sent');
    const forged = {
      ...movement,
      id: '01920000-0000-7000-8000-00000000f005',
      entityId: '01920000-0000-7000-8000-00000000f006',
    };
    // The same send again is a second movement for one line.
    await expectRefused(
      a.checkRule(forged),
      'VALIDATION_FAILED',
      'inventory.refusal.alreadyRecorded',
    );
    await expectRefused(
      a.checkRule({ ...forged, payload: { ...movement.payload, itemId: lcd, qty: 1 } }),
      'VALIDATION_FAILED',
    );
  });
});

describe('only what left the sender can arrive', () => {
  test('a transfer whose stock never left (a send without its movements) cannot be received', async () => {
    const stores = await twoStores(7322);
    const { a, b, sync } = stores;
    const lcd = await addItem(a, 'LCD Redmi Note 10 + frame', 10);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 5 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    // As a tampered phone would push it: the transfer, but not the stock leaving.
    await sync(a, b, (op) => op.type === 'inventory.stock_sent');
    const atB = await transfer(b, transferId);
    expect(atB.lines.map((line) => [line.listed, line.sent])).toEqual([[5, 0]]);
    expect(atB.can.receive).toBe(false);
    await expectRefused(
      b.runInventory(
        'receiveTransfer',
        { transferId, lines: [{ itemId: lcd, qty: 1 }], note: null },
        b.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    const arrival = await lastOp(b, 'inventory.transfer_received').catch(() => undefined);
    expect(arrival).toBeUndefined();
  });

  test('a send naming another store than its transfer is refused', async () => {
    const { a } = await sent(7323);
    const movement = await lastOp(a, 'inventory.stock_sent');
    const payload = movement.payload as { sink: Record<string, unknown> };
    await expectRefused(
      a.checkRule({
        ...movement,
        id: '01920000-0000-7000-8000-00000000f007',
        entityId: '01920000-0000-7000-8000-00000000f008',
        payload: {
          ...payload,
          sink: { ...payload.sink, toStoreId: '01920000-0000-7000-8000-00000000c0c0' },
        },
      }),
      'VALIDATION_FAILED',
      'inventory.refusal.transferMismatch',
    );
  });
});

describe('settling what did not arrive', () => {
  test('back into the sender’s stock, or written off with a reason', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7331);
    await b.runInventory(
      'receiveTransfer',
      {
        transferId,
        lines: [
          { itemId: lcd, qty: 3 },
          { itemId: battery, qty: 2 },
        ],
        note: null,
      },
      b.storeOwnerId,
    );
    await sync(b, a);
    await expectRefused(
      a.runInventory(
        'settleTransfer',
        { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'lost', qty: 1 }] },
        a.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      a.runInventory(
        'settleTransfer',
        { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'back', qty: 3 }] },
        a.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    await a.runInventory(
      'settleTransfer',
      {
        transferId,
        reason: 'Satu pecah di jalan',
        lines: [
          { itemId: lcd, outcome: 'back', qty: 1 },
          { itemId: lcd, outcome: 'lost', qty: 1 },
        ],
      },
      a.storeOwnerId,
    );
    await sync(a, b);
    expect(await onHand(a, lcd)).toBe(6);
    for (const phone of [a, b]) {
      const row = await transfer(phone, transferId);
      expect(row.stage).toBe('done');
      expect(row.settlements[0]?.reason).toBe('Satu pecah di jalan');
    }
    // Each entry names its parts under a short title; the reason is the write-off's alone, so the
    // part back on the shelf reads without it.
    const settledRow = await transfer(a, transferId);
    // Written off on an owner's word: the server flags it for the business owner (Kiriman hilang),
    // and Perlu dicek names the part lost, its Kiriman and why.
    const settledOp = (await a.ownOps()).find((op) => op.type === 'inventory.transfer_settled')!;
    expect(settlesLost(settledOp)).toBe(true);
    expect(
      settlesLost({ ...settledOp, payload: { ...(settledOp.payload as object), lines: [] } }),
    ).toBe(false);
    const flagged = (
      await a.queryInventory(
        'flaggedTransferRecords',
        { ids: [settledRow.settlements[0]!.id] },
        a.storeOwnerId,
      )
    ).rows as FlaggedTransferRecord[];
    expect(flagged).toMatchObject([
      {
        kind: 'lost',
        transferId,
        lines: [{ name: 'LCD Redmi Note 10 + frame', qty: 1 }],
        reason: 'Satu pecah di jalan',
      },
    ]);
    const settled = transferHistory(settledRow, STORES).filter((entry) =>
      entry.key.startsWith(`${settledRow.settlements[0]!.id}:`),
    );
    expect(settled.map((entry) => [entry.title, entry.detail])).toEqual(
      settled.map((entry) =>
        entry.key.endsWith(':lost')
          ? [
              'Dicatat hilang: 1 pcs',
              'LCD Redmi Note 10 + frame\u00a0×\u00a01\nAlasan: Satu pecah di jalan',
            ]
          : ['Kembali ke stok: 1 pcs', 'LCD Redmi Note 10 + frame\u00a0×\u00a01'],
      ),
    );
    expect(settled).toHaveLength(2);
  });

  test('only an owner settles; a manager with sending rights cannot write parts off', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7332);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 4 }], note: null },
      b.storeOwnerId,
    );
    await sync(b, a);
    await expectRefused(
      a.runInventory(
        'settleTransfer',
        { transferId, reason: 'Hilang', lines: [{ itemId: lcd, outcome: 'lost', qty: 1 }] },
        a.managerId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('a written-off part that turns up after all can still be received, and reads over', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7333);
    await b.runInventory(
      'receiveTransfer',
      {
        transferId,
        lines: [
          { itemId: lcd, qty: 4 },
          { itemId: battery, qty: 2 },
        ],
        note: null,
      },
      b.storeOwnerId,
    );
    await sync(b, a);
    await a.runInventory(
      'settleTransfer',
      {
        transferId,
        reason: 'Tidak ada di paket',
        lines: [{ itemId: lcd, outcome: 'lost', qty: 1 }],
      },
      a.storeOwnerId,
    );
    await sync(a, b);
    expect((await transfer(b, transferId)).can.receive).toBe(true);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 1 }], note: 'Terselip di kardus' },
      b.storeOwnerId,
    );
    await sync(b, a);
    expect((await transfer(a, transferId)).stage).toBe('over');
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 1 }] },
      a.storeOwnerId,
    );
    // It undoes the write-off: the part never came back to A, so A's stock does not drop again.
    expect(await onHand(a, lcd)).toBe(5);
    const row = await transfer(a, transferId);
    expect(row.stage).toBe('done');
    expect(row.settlements[0]?.lines).toEqual([
      expect.objectContaining({ itemId: lcd, outcome: 'found', qty: 1 }),
    ]);
  });

  test('parts over a write-off and a take-back read as one row that they arrived', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7334);
    const receive = async (qty: number) => {
      await b.runInventory(
        'receiveTransfer',
        { transferId, lines: [{ itemId: lcd, qty }], note: null },
        b.storeOwnerId,
      );
      await sync(b, a);
    };
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: battery, qty: 2 }], note: null },
      b.storeOwnerId,
    );
    await receive(3);
    await a.runInventory(
      'settleTransfer',
      {
        transferId,
        reason: 'Tidak ada di paket',
        lines: [
          { itemId: lcd, outcome: 'back', qty: 1 },
          { itemId: lcd, outcome: 'lost', qty: 1 },
        ],
      },
      a.storeOwnerId,
    );
    await sync(a, b);
    await receive(2);
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 2 }] },
      a.storeOwnerId,
    );
    const row = await transfer(a, transferId);
    const last = row.settlements.find((one) => one.reason === null)!;
    expect(last.lines.map((line) => line.outcome).sort()).toEqual(['arrived', 'found']);
    const rows = transferHistory(row, STORES).filter((entry) =>
      entry.key.startsWith(`${last.id}:`),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toMatch(/^Sampai belakangan: .*2/);
  });
});

describe('cancelling', () => {
  test('before anything arrives every part goes back to the sender', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7341);
    await a.runInventory('cancelTransfer', { transferId, reason: 'Salah toko' }, a.storeOwnerId);
    await sync(a, b);
    expect(await onHand(a, lcd)).toBe(10);
    expect(await onHand(a, battery)).toBe(4);
    for (const phone of [a, b]) expect((await transfer(phone, transferId)).stage).toBe('cancelled');
    await expectRefused(
      b.runInventory(
        'receiveTransfer',
        { transferId, lines: [{ itemId: lcd, qty: 1 }], note: null },
        b.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('parts back from a cancel come in at the average: nobody types a price on them', async () => {
    const { a, lcd, transferId } = await sent(7349);
    await a.runInventory('cancelTransfer', { transferId, reason: 'Salah toko' }, a.storeOwnerId);
    const back = (await a.ownOps()).find(
      (op) =>
        op.type === 'inventory.stock_received' && (op.payload as { itemId: string }).itemId === lcd,
    )!;
    await expectRefused(
      a.runInventory('priceStock', { movementId: back.entityId, unitCost: 1 }, a.ownerId),
      'VALIDATION_FAILED',
      'inventory.refusal.costAtAverage',
    );
  });

  test('once something arrived it cannot be cancelled', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7342);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 1 }], note: null },
      b.storeOwnerId,
    );
    await sync(b, a);
    await expectRefused(
      a.runInventory('cancelTransfer', { transferId, reason: null }, a.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });

  test('an arrival recorded offline before the cancel stands; the owner settles it as arrived', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7343);
    // B counts the box in while offline; A cancels later, not knowing.
    await b.runInventory(
      'receiveTransfer',
      {
        transferId,
        lines: [
          { itemId: lcd, qty: 5 },
          { itemId: battery, qty: 2 },
        ],
        note: null,
      },
      b.storeOwnerId,
    );
    a.advance(b.now() - a.now() + 60_000);
    await a.runInventory('cancelTransfer', { transferId, reason: 'Batal' }, a.storeOwnerId);
    expect(await onHand(a, lcd)).toBe(10);
    // The arrival is judged against A's records after the cancel, as the server would.
    const arrival = await lastOp(b, 'inventory.transfer_received');
    await a.checkRule(arrival);
    await sync(b, a);
    await sync(a, b);
    for (const phone of [a, b]) expect((await transfer(phone, transferId)).stage).toBe('over');
    expect(await onHand(b, lcd)).toBe(5);

    await a.runInventory(
      'settleTransfer',
      {
        transferId,
        reason: null,
        lines: [
          { itemId: lcd, outcome: 'arrived', qty: 5 },
          { itemId: battery, outcome: 'arrived', qty: 2 },
        ],
      },
      a.storeOwnerId,
    );
    await sync(a, b);
    // The parts are at B: A's stock drops again, and nothing was made out of thin air.
    expect(await onHand(a, lcd)).toBe(5);
    expect(await onHand(a, battery)).toBe(2);
    for (const phone of [a, b]) {
      const row = await transfer(phone, transferId);
      // The goods are at B, so it is not read as cancelled.
      expect(row.stage).toBe('done');
      expect(row.missingQty).toBe(0);
    }
  });

  test('an arrival counted after the cancel, on a phone that had not heard of it, stands too', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7344);
    await a.runInventory('cancelTransfer', { transferId, reason: null }, a.storeOwnerId);
    // B's phone did not hear of the cancel and counts the box in later by its clock: the parts are
    // at B, so refusing it would leave A counting them as back on its shelf.
    b.advance(a.now() - b.now() + 10 * 60_000);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 5 }], note: null },
      b.storeOwnerId,
    );
    await a.checkRule(await lastOp(b, 'inventory.transfer_received'));
    await sync(b, a);
    await sync(a, b);
    for (const phone of [a, b]) expect((await transfer(phone, transferId)).stage).toBe('over');
    expect(await onHand(b, lcd)).toBe(5);
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 5 }] },
      a.storeOwnerId,
    );
    expect(await onHand(a, lcd)).toBe(5);
    // A phone that heard of the cancel is not offered receiving.
    await sync(a, b);
    expect((await transfer(b, transferId)).can.receive).toBe(false);
  });

  test('an arrival voided after the cancelled Kiriman was settled on it leaves its parts to settle again', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7345);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 5 }], note: null },
      b.storeOwnerId,
    );
    a.advance(b.now() - a.now() + 60_000);
    await a.runInventory('cancelTransfer', { transferId, reason: null }, a.storeOwnerId);
    await sync(b, a);
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 5 }] },
      a.storeOwnerId,
    );
    await sync(a, b);
    // It was not at B after all: neither store counts the five now.
    const arrivalId = (await transfer(b, transferId)).arrivals[0]!.id;
    b.advance(a.now() - b.now() + 60_000);
    await b.runInventory(
      'voidTransferArrival',
      { transferId, arrivalId, reason: 'Salah hitung' },
      b.storeOwnerId,
    );
    await sync(b, a);
    expect(await onHand(a, lcd)).toBe(5);
    expect(await onHand(b, lcd)).toBe(0);
    for (const phone of [a, b]) {
      const row = await transfer(phone, transferId);
      expect(row).toMatchObject({ stage: 'sent', missingQty: 5 });
      expect(row.can).toMatchObject({ receive: true, settleMissing: true, cancel: false });
      // How a cancelled Kiriman travels can no longer be noted.
      expect(canTrack(row, { hasPermission: () => true })).toBe(false);
    }
    // Perlu dipesan at B counts them as coming.
    const plan = await reorderPlan(
      { db: b.db as never, tenantId: b.tenantId, storeId: b.storeId, gudangs: new Set() },
      { now: b.now(), itemIds: [lcd], supplies: [transferSupplies] },
    );
    expect(plan.get(lcd)?.coming).toBe(5);
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'back', qty: 5 }] },
      a.storeOwnerId,
    );
    expect(await onHand(a, lcd)).toBe(10);
    expect(await transfer(a, transferId)).toMatchObject({ stage: 'cancelled', missingQty: 0 });
  });
});

const PHOTO = {
  mediaId: '01920000-0000-7000-8000-00000000f0f0',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 1_000,
  capturedAt: 1,
  location: null,
  userId: '01920000-0000-7000-8000-00000000f0f1',
  deviceId: '01920000-0000-7000-8000-00000000f0f2',
} as const;

describe('pieces reported broken', () => {
  const report = (h: RepairHarness, transferId: string, itemId: string, broken: number, good = 0) =>
    h.runInventory(
      'receiveTransfer',
      {
        transferId,
        lines: [{ itemId, qty: good }],
        note: null,
        broken: { lines: [{ itemId, qty: broken }], photo: PHOTO, note: null },
      },
      h.storeOwnerId,
    );
  const decide = (h: RepairHarness, to: string, transferId: string, itemId: string, qty: number) =>
    h.runInventory(
      'decideBroken',
      { transferId, toStoreId: to, note: null, lines: [{ itemId, qty, payer: 'sender' }] },
      h.storeOwnerId,
    );
  const progress = async (h: RepairHarness, transferId: string) =>
    [...(await transfer(h, transferId)).damages]
      .sort((one, other) => one.at - other.at)
      .map(({ open: whole, waits }) => ({ open: whole, waits }));

  test('the count sheet says which broken pieces belong to nobody yet', async () => {
    const { a, b, sync } = await twoStores(7376);
    const lcd = await addItem(a, 'LCD', 5);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, lines: [{ itemId: lcd, qty: 4 }], note: null },
      a.storeOwnerId,
    )) as { transferId: string };
    await sync(a, b);
    await report(b, transferId, lcd, 2, 2);
    const { opnameId } = (await b.runInventory(
      'startOpname',
      { categoryIds: null, note: null },
      b.storeOwnerId,
    )) as { opnameId: string };
    const undecided = async () =>
      (await b.queryInventory('opnameSheet', { opnameId }, b.storeOwnerId)).rows[0].lines.map(
        (line: { undecided: number }) => line.undecided,
      );
    expect(await undecided()).toEqual([2]);
    await sync(b, a);
    await decide(a, b.storeId, transferId, lcd, 2);
    await sync(a, b);
    expect(await undecided()).toEqual([0]);
  });

  test('a decision answers the oldest report first; only one not answered can be taken back', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7361);
    await report(b, transferId, lcd, 1);
    b.advance(60_000);
    await report(b, transferId, lcd, 2);
    await sync(b, a);
    a.advance(b.now() - a.now() + 60_000);
    await decide(a, b.storeId, transferId, lcd, 1);
    await sync(a, b);
    expect(await progress(b, transferId)).toEqual([
      { open: false, waits: false },
      { open: true, waits: true },
    ]);
    const reports = [...(await transfer(b, transferId)).damages].sort((x, y) => x.at - y.at);
    b.advance(a.now() - b.now() + 60_000);
    const withdraw = (damageId: string) =>
      b.runInventory(
        'withdrawTransferDamage',
        { transferId, fromStoreId: a.storeId, damageId },
        b.storeOwnerId,
      );
    // The one decided reads as waiting on nobody, though two pieces of the part still wait.
    await expectRefused(
      withdraw(reports[0]!.id),
      'INVALID_TRANSITION',
      'inventory.refusal.damageDecided',
    );
    await withdraw(reports[1]!.id);
    expect((await transfer(b, transferId)).brokenQty).toBe(0);
  });

  test('a report decided in part waits still, but can no longer be taken back', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7363);
    await report(b, transferId, lcd, 3);
    await sync(b, a);
    a.advance(b.now() - a.now() + 60_000);
    await decide(a, b.storeId, transferId, lcd, 1);
    expect(await progress(a, transferId)).toEqual([{ open: false, waits: true }]);
  });

  test('a report that crosses a cancel stands, and settles to nothing missing', async () => {
    const { a, b, sync, lcd, battery, transferId } = await sent(7365);
    await a.runInventory('cancelTransfer', { transferId, reason: null }, a.storeOwnerId);
    // B's phone had not heard of the cancel: 3 came good, 2 broken.
    b.advance(a.now() - b.now() + 10 * 60_000);
    await report(b, transferId, lcd, 2, 3);
    const reported = await lastOp(b, 'inventory.transfer_damage_reported');
    await a.checkRule(reported, undefined, { unheard: (ids) => Promise.resolve(new Set(ids)) });
    // One that had heard of it reports nothing broken from a Kiriman that never came.
    await expectRefused(a.checkRule(reported), 'INVALID_TRANSITION');
    await sync(b, a);
    a.advance(b.now() - a.now() + 60_000);
    expect(await transfer(a, transferId)).toMatchObject({ stage: 'over', brokenQty: 2 });
    await decide(a, b.storeId, transferId, lcd, 2);
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 5 }] },
      a.storeOwnerId,
    );
    await sync(a, b);
    // Ten less the five that left after all; the batteries came back with the cancel.
    expect([await onHand(a, lcd), await onHand(b, lcd)]).toEqual([5, 3]);
    expect(await onHand(a, battery)).toBe(4);
    for (const phone of [a, b]) {
      expect(await transfer(phone, transferId)).toMatchObject({ brokenQty: 0, missingQty: 0 });
      expect((await transfer(phone, transferId)).stage).not.toBe('over');
    }
  });
});

describe('broken parts back to a Gudang', () => {
  const setAside = (h: RepairHarness, itemId: string, qty: number) =>
    h.runInventory('moveToRusak', { itemId, qty, note: 'Retak', cause: 'store' }, h.storeOwnerId);
  const back = (h: RepairHarness, to: string, itemId: string, qty: number) =>
    h.runInventory(
      'sendTransfer',
      { toStoreId: to, note: null, place: 'rusak', lines: [{ itemId, qty }] },
      h.storeOwnerId,
    ) as Promise<{ transferId: string }>;
  const inRusak = async (h: RepairHarness, itemId: string) =>
    (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0].rusak as number;

  test('what arrived after a cancel is settled though Rusak no longer holds it', async () => {
    const { a, b, sync } = await twoStores(7371);
    const lcd = await addItem(a, 'LCD', 5);
    await setAside(a, lcd, 2);
    const { transferId } = await back(a, b.storeId, lcd, 2);
    await sync(a, b);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 2 }], note: null },
      b.storeOwnerId,
    );
    a.advance(b.now() - a.now() + 60_000);
    await a.runInventory('cancelTransfer', { transferId, reason: null }, a.storeOwnerId);
    // Sent once more before the arrival of the first is known here.
    await back(a, b.storeId, lcd, 2);
    await sync(b, a);
    expect((await transfer(a, transferId)).stage).toBe('over');
    await a.runInventory(
      'settleTransfer',
      { transferId, reason: null, lines: [{ itemId: lcd, outcome: 'arrived', qty: 2 }] },
      a.storeOwnerId,
    );
    expect(await inRusak(a, lcd)).toBe(-2);
    expect((await transfer(a, transferId)).stage).toBe('done');
    // A new send still never takes more than Rusak holds.
    await expectRefused(
      back(a, b.storeId, lcd, 1),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanInRusak',
    );
  });

  test('a supplier fault stays claimable after a cancel, and at the Gudang once its owner says so', async () => {
    const { a, b, sync } = await twoStores(7375);
    const lcd = await addItem(a, 'LCD', 5);
    const lots = async (h: RepairHarness) =>
      ((await h.purchasingQuery('claimable', {}, h.ownerId)).rows as { qty: number }[]).map(
        (lot) => lot.qty,
      );
    await a.runInventory(
      'moveToRusak',
      { itemId: lcd, qty: 2, note: 'Retak', cause: 'supplier' },
      a.storeOwnerId,
    );
    expect(await lots(a)).toEqual([2]);
    a.advance(1_000);
    const first = await back(a, b.storeId, lcd, 2);
    expect(await lots(a)).toEqual([]);
    a.advance(1_000);
    await a.runInventory(
      'cancelTransfer',
      { transferId: first.transferId, reason: null },
      a.storeOwnerId,
    );
    expect(await lots(a)).toEqual([2]);

    a.advance(1_000);
    const { transferId } = await back(a, b.storeId, lcd, 2);
    await sync(a, b);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 2 }], note: null },
      b.storeOwnerId,
    );
    expect(await lots(b)).toEqual([]);
    const [arrival] = (await transfer(b, transferId)).arrivals;
    const flagged = async () =>
      (await b.queryInventory('flaggedTransferRecords', { ids: [arrival!.id] }, b.storeOwnerId))
        .rows[0].rusak as { movementIds: string[]; cause: string | null };
    expect(await flagged()).toMatchObject({ cause: null });
    for (const movementId of (await flagged()).movementIds) {
      await b.runInventory('changeRusakCause', { movementId, cause: 'supplier' }, b.storeOwnerId);
    }
    expect((await flagged()).cause).toBe('supplier');
    expect(await lots(b)).toEqual([2]);
  });

  test('a part taken off the list still goes back from Rusak, never from stock', async () => {
    const { a, b } = await twoStores(7373);
    const lcd = await addItem(a, 'LCD', 5);
    await setAside(a, lcd, 2);
    a.advance(1_000);
    await a.runInventory(
      'editItem',
      { itemId: lcd, name: 'LCD', code: null, fits: [], archived: true },
      a.storeOwnerId,
    );
    a.advance(1_000);
    await back(a, b.storeId, lcd, 2);
    expect(await inRusak(a, lcd)).toBe(0);
    await expectRefused(
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
        a.storeOwnerId,
      ),
      'INVALID_TRANSITION',
      'inventory.refusal.itemArchived',
    );
  });
});

test('two flags on one Kiriman record are one row, checked together', async () => {
  const flag = (id: string, conflictKey: string) => ({
    id,
    conflictKey,
    entityId: 'arrival',
    authors: [],
  });
  const rows: Record<string, readonly unknown[]> = {
    [INVENTORY_CONFLICT_KEY.rusakSentBack]: [flag('c1', INVENTORY_CONFLICT_KEY.rusakSentBack)],
    [INVENTORY_CONFLICT_KEY.transferArrivalVoided]: [
      flag('c2', INVENTORY_CONFLICT_KEY.transferArrivalVoided),
    ],
  };
  const port = {
    userId: 'u1',
    hasPermission: () => true,
    query: (name: string, input: { conflictKey?: string }) =>
      Promise.resolve({
        rows:
          name === 'listConflicts'
            ? (rows[input.conflictKey ?? ''] ?? [])
            : [{ id: 'arrival', kind: 'arrivalVoided' }],
        nextCursor: null,
      }),
  };
  const found = await readFlaggedTransfers(port as never, port as never);
  const [one, ...more] = found!.arrivalVoided;
  expect(more).toEqual([]);
  expect([one!.conflictId, ...one!.otherConflictIds].sort()).toEqual(['c1', 'c2']);
});

/** Sent from this store to Toko B, from its stock. */
const KIRIMAN = {
  place: 'stock',
  direction: 'out',
  fromStoreId: 'a',
  toStoreId: 'b',
} as const;
const STORES = [
  { id: 'a', name: 'Toko A' },
  { id: 'b', name: 'Toko B' },
] as unknown as Parameters<typeof lineProgress>[2];

describe('how a part on a transfer reads', () => {
  const line = (change: Partial<TransferDetailRow['lines'][number]>) => ({
    itemId: 'i',
    name: 'LCD',
    listed: 3,
    sent: 3,
    arrived: 0,
    back: 0,
    lost: 0,
    found: 0,
    arrivedLate: 0,
    broken: 0,
    damaged: 0,
    charged: 0,
    missing: 3,
    ...change,
  });

  test('parts on their way are not short: nothing warns until something arrives', () => {
    expect(lineStatus(line({}), 'sent')).toBeNull();
    expect(lineStatus(line({ arrived: 2, missing: 1 }), 'partial')).toBe('1 belum sampai');
    expect(lineStatus(line({ arrived: 5, missing: -2 }), 'over')).toBe('Lebih 2');
  });

  test('a settled part says what came of it, not only what arrived', () => {
    const settled = line({ arrived: 1, back: 1, lost: 1, missing: 0 });
    expect(lineProgress(settled, KIRIMAN, STORES)).toBe('1 dari 3 sampai · 1 kembali ke stok');
    // What was lost stays the thing to look at.
    expect(lineStatus(settled, 'done')).toBe('1 hilang');
  });

  test('receiving counts against what was sent, then what is still to come', () => {
    expect(receiveCaption(line({}), 3)).toBe('Dikirim 3');
    expect(receiveCaption(line({}), 2)).toBe('Dikirim 3 · 1 belum sampai');
    expect(receiveCaption(line({ arrived: 1, missing: 2 }), 2)).toBe('Masih ditunggu 2');
  });
});

describe('what an arrival cost', () => {
  test('the server prices it at the sending store’s average when it was sent', async () => {
    const { a, b, sync } = await twoStores(7390);
    const lcd = await addItem(a, 'LCD Redmi Note 10 + frame', 10);
    await a.runInventory('setOpeningCost', { itemId: lcd, unitCost: 120_000 }, a.ownerId);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    await sync(a, b);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 4 }], note: null },
      b.storeOwnerId,
    );
    const arrived = await lastOp(b, 'inventory.stock_received');
    const scope = { tenantId: b.tenantId, storeId: b.storeId };
    // The receiving phone holds no costs of the sender: nothing to price there.
    expect(await serverStockCost(b.db, scope, arrived.entityId)).toBeNull();

    // The server holds both stores' records, the sender's costs among them.
    let seq = 10_000;
    for (const op of await a.ownOps()) {
      const declared = inventoryModule.operations[op.type];
      if (op.storeId === null || declared?.otherStore?.(op.payload) === b.storeId) continue;
      await b.deliverPulled(op, seq++);
    }
    expect(await serverStockCost(b.db, scope, arrived.entityId)).toEqual({
      itemId: lcd,
      unitCost: 120_000,
      totalCost: null,
    });
    const system = {
      ...arrived,
      type: 'inventory.stock_costed',
      entityType: 'inventory_cost',
      userId: '01920000-0000-7000-8000-00000000c0de',
      payload: { itemId: lcd, unitCost: 120_000 },
    } as SignedOperation;
    const nobody = { holdsPermission: () => Promise.resolve(false) };
    await expect(b.checkRule(system, undefined, { ...nobody, bySystem: true })).resolves.toBe(
      undefined,
    );
    await expectRefused(
      b.checkRule(
        { ...system, payload: { itemId: lcd, unitCost: 1 } } as SignedOperation,
        undefined,
        { ...nobody, bySystem: true },
      ),
      'PERMISSION_DENIED',
      'inventory.refusal.costNotYours',
    );
  });
});

describe('a Gudang’s arrival', () => {
  test('the receiving store cannot price it: the Gudang’s harga kirim is what it owes', async () => {
    const { a, b, sync } = await twoStores(7393);
    // The Gudang has no cost for it yet: it arrives with no price.
    const lcd = await addItem(a, 'LCD Redmi Note 10 + frame', 10);
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    await sync(a, b);
    await b.runInventory(
      'receiveTransfer',
      { transferId, lines: [{ itemId: lcd, qty: 4 }], note: null },
      b.storeOwnerId,
    );
    const arrived = await lastOp(b, 'inventory.stock_received');
    const typed = {
      ...arrived,
      type: 'inventory.stock_costed',
      entityType: 'inventory_cost',
      userId: b.storeOwnerId,
      payload: { itemId: lcd, unitCost: 1 },
    } as SignedOperation;
    const kindOfA = (kind: 'store' | 'warehouse') => ({
      storeKind: (storeId: string) => Promise.resolve(storeId === a.storeId ? kind : 'store'),
    });
    await expectRefused(
      b.checkRule(typed, undefined, kindOfA('warehouse')),
      'VALIDATION_FAILED',
      'inventory.refusal.costFromSender',
    );
    // From a shop with no cost for it, the store that bought it may price it.
    await expect(b.checkRule(typed, undefined, kindOfA('store'))).resolves.toBe(undefined);
  });
});

test('a store that has closed is sent nothing and asked for nothing', async () => {
  const { a } = await sent(7399);
  const op = await lastOp(a, 'inventory.transfer_sent');
  await expectRefused(
    a.checkRule({ ...op, entityId: '0198f400-0000-7000-8000-0000000000aa' }, undefined, {
      storeClosed: () => Promise.resolve(true),
    }),
    'VALIDATION_FAILED',
    'inventory.refusal.storeClosed',
  );
});

describe('tracking', () => {
  test('the sender notes how it travels; the receiving store sees it, and it is late after its day', async () => {
    const { a, b, sync, transferId } = await sent(7391);
    const expectedOn = Date.UTC(2026, 11, 15) - 9 * 3_600_000;
    await a.runInventory(
      'trackTransfer',
      { transferId, carrier: ' JNE Cargo ', resi: 'JNE0098812345', boxes: 2, expectedOn },
      a.storeOwnerId,
    );
    await sync(a, b);
    const atB = await transfer(b, transferId);
    expect(atB).toMatchObject({
      carrier: 'JNE Cargo',
      resi: 'JNE0098812345',
      boxes: 2,
      expectedOn,
    });
    expect(transferLate(atB, expectedOn + 12 * 3_600_000)).toBe(false);
    expect(transferLate(atB, expectedOn + 30 * 3_600_000)).toBe(true);
    // Only the store that sent it notes it.
    await expectRefused(
      b.runInventory('trackTransfer', { transferId, carrier: 'Lion' }, b.storeOwnerId),
      'VALIDATION_FAILED',
    );
    // Nor expects it before the day it went.
    await expectRefused(
      a.runInventory(
        'trackTransfer',
        { transferId, expectedOn: Date.UTC(2020, 0, 1) - 9 * 3_600_000 },
        a.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('parts on their way count against Perlu dipesan at the store they go to', async () => {
    const { a, b, sync, lcd, transferId } = await sent(7392);
    const now = b.now();
    const low = async () =>
      (await b.queryInventory('listItems', { filter: 'low', now }, b.storeOwnerId)).rows.map(
        (row) => row.id,
      );
    await b.runInventory('setMinimum', { itemId: lcd, minimum: 3 }, b.storeOwnerId);
    // Five on their way: not low, though none is in yet.
    expect(await low()).not.toContain(lcd);
    expect(
      (await b.queryInventory('itemReorders', { itemIds: [lcd], now }, b.storeOwnerId)).rows[0],
    ).toMatchObject({ orderAt: 3, coming: 5, needed: false });
    // Taken back: nothing is coming, and the part runs low.
    await a.runInventory('cancelTransfer', { transferId }, a.storeOwnerId);
    await sync(a, b);
    expect(await low()).toContain(lcd);
  });
});
