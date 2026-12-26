// Permintaan barang (owner decision 2026-12-09): a store asks another for parts; nothing moves until
// the asked store answers it with a Kiriman, which closes it, or declines it with why. The store
// that asked may take it back while it waits.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };

import { inventoryModule } from '../src/index.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { canSend, type SendDraft } from '../src/inventory/transfers/form.js';
import { sendBlocker } from '../src/inventory/transfers/request-forms.js';
import type {
  StockRequestDetailRow,
  StockRequestRow,
} from '../src/inventory/transfers/requests.js';
import {
  lowStockLines,
  requestLineText,
  requestSize,
} from '../src/inventory/transfers/request-forms.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A line of facts with ordinary spaces: its figures never break off their unit. */
const plain = (text: string): string => text.replace(/\u00a0/g, ' ');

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
    expect(plain(requestSize((await list(b))[0]!))).toBe('1 barang · 12 pcs');
    // Perlu dipesan says it is asked for, and filling another request or order leaves it out.
    const requested = async () =>
      (await b.queryInventory('requestedParts', {}, b.storeOwnerId)).rows;
    expect(await requested()).toEqual([{ itemId: lcd, qty: 12 }]);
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
    // Both stores read how many of those asked were sent; what the shelf holds since says nothing.
    for (const phone of [a, b]) {
      expect(plain(requestSize((await list(phone))[0]!))).toBe('1 barang · 10 dari 12 pcs dikirim');
      const answered = await detail(phone, requestId);
      expect(answered.lines[0]).toMatchObject({ qty: 12, sentQty: 10 });
      expect(requestLineText(answered, answered.lines[0]!)).toEqual({
        qty: '10 dari 12 pcs',
        meta: null,
        short: false,
      });
    }
    // Answered: no longer waited on (what was sent now counts as on its way).
    expect(await requested()).toEqual([]);
    // Answered once: a second Kiriman for it is refused.
    await expect(
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }], requestId },
        a.storeOwnerId,
      ),
    ).rejects.toMatchObject({ refusal: 'inventory.refusal.requestClosed' });
  });

  test('a Kiriman that answered it is cancelled: both stores wait again, and another may answer', async () => {
    const { a, b, lcd, ask, list, detail, toA, toB } = await stores(7709);
    const requestId = await ask(4);
    await toA();
    const send = async () =>
      (
        (await a.runInventory(
          'sendTransfer',
          { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }], requestId },
          a.storeOwnerId,
        )) as { transferId: string }
      ).transferId;
    const wrong = await send();
    await toB();
    await a.runInventory(
      'cancelTransfer',
      { transferId: wrong, reason: 'Salah barang' },
      a.storeOwnerId,
    );
    await toB();
    const waiting = { closedAs: null, closedAt: null, closedByName: null, transferId: null };
    expect(await detail(a, requestId)).toMatchObject(waiting);
    expect((await list(b))[0]).toMatchObject(waiting);
    expect((await b.queryInventory('requestedParts', {}, b.storeOwnerId)).rows).toEqual([
      { itemId: lcd, qty: 4 },
    ]);

    const transferId = await send();
    await toB();
    for (const store of [a, b]) {
      expect(await detail(store, requestId)).toMatchObject({ closedAs: 'sent', transferId });
    }
  });

  test('a cancelled Kiriman the asking store had already counted in leaves the request answered', async () => {
    const { a, b, lcd, ask, list, toA, toB } = await stores(7711);
    const requestId = await ask(4);
    await toA();
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }], requestId },
      a.storeOwnerId,
    )) as { transferId: string };
    await toB();
    // Neither had heard of the other.
    await a.runInventory('cancelTransfer', { transferId, reason: 'Salah' }, a.storeOwnerId);
    await b.runInventory(
      'receiveTransfer',
      { transferId, note: null, lines: [{ itemId: lcd, qty: 4 }] },
      b.storeOwnerId,
    );
    await toA();
    await toB();
    for (const store of [a, b]) {
      expect((await list(store))[0]).toMatchObject({ closedAs: 'sent', transferId });
    }
    expect((await b.queryInventory('requestedParts', {}, b.storeOwnerId)).rows).toEqual([]);
  });

  test('a Kiriman sent offline for a request withdrawn meanwhile says it still stands', async () => {
    const { a, b, lcd, ask, toA } = await stores(7731);
    const requestId = await ask(4);
    await toA();
    await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }], requestId },
      a.storeOwnerId,
    );
    await b.runInventory('withdrawStockRequest', { requestId }, b.storeOwnerId);
    const answered = (await a.ownOps()).find(
      (op) => op.type === 'inventory.stock_request_answered',
    )!;
    await expect(b.checkRule(answered)).rejects.toMatchObject({
      refusal: 'inventory.refusal.requestClosedSent',
    });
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

  test('a Kiriman answering a request gives only parts asked for, at most as many', async () => {
    const { a, b, lcd, ask, toA } = await stores(7707);
    const { itemId: battery } = (await a.runInventory(
      'addItem',
      { name: 'Baterai Redmi Note 10', code: null, fits: [] },
      a.storeOwnerId,
    )) as { itemId: string };
    await a.runInventory(
      'countStock',
      { counts: [{ itemId: battery, counted: 5 }] },
      a.storeOwnerId,
    );
    const requestId = await ask(2);
    await toA();
    const send = (lines: { itemId: string; qty: number }[]) =>
      a.runInventory(
        'sendTransfer',
        { toStoreId: b.storeId, note: null, lines, requestId },
        a.storeOwnerId,
      );
    await expect(
      send([
        { itemId: lcd, qty: 2 },
        { itemId: battery, qty: 1 },
      ]),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(send([{ itemId: lcd, qty: 3 }])).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });

    // A modified app that sends another part anyway: the server refuses the answer.
    const { transferId } = (await a.runInventory(
      'sendTransfer',
      { toStoreId: b.storeId, note: null, lines: [{ itemId: battery, qty: 1 }] },
      a.storeOwnerId,
    )) as { transferId: string };
    const sent = (await a.ownOps()).filter((op) => op.type === 'inventory.transfer_sent').at(-1)!;
    await expect(
      a.checkRule({
        ...sent,
        id: '01920000-0000-7000-8000-0000000d0101',
        type: 'inventory.stock_request_answered',
        entityType: 'inventory_stock_request',
        entityId: requestId,
        payload: { toStoreId: b.storeId, transferId },
      } as SignedOperation),
    ).rejects.toMatchObject({ refusal: 'inventory.refusal.requestMismatch' });

    // Fewer than asked is a partial answer.
    await expect(send([{ itemId: lcd, qty: 1 }])).resolves.toMatchObject({
      transferId: expect.any(String),
    });
  });
});

describe('the send form answering a request', () => {
  const draft: SendDraft = {
    toStoreId: 'b',
    note: '',
    requestId: 'r',
    lines: [{ itemId: 'lcd', name: 'LCD Redmi Note 10', onHand: 10, qty: 2, asked: 2 }],
  };
  test('sends what was asked, or less', () => {
    expect(canSend(draft)).toBe(true);
    expect(sendBlocker(draft, false)).toBeNull();
  });
  test('says which part is more than asked, or not asked for at all', () => {
    const more = { ...draft, lines: [{ ...draft.lines[0]!, qty: 3 }] };
    expect(canSend(more)).toBe(false);
    expect(sendBlocker(more, false)).toBe('LCD Redmi Note 10 diminta 2. Kirim paling banyak 2.');
    const other = {
      ...draft,
      lines: [...draft.lines, { itemId: 'bat', name: 'Baterai', onHand: 5, qty: 1 }],
    };
    expect(canSend(other)).toBe(false);
    expect(sendBlocker(other, false)).toBe(
      'Baterai tidak ada di permintaan. Hapus dari Kiriman ini.',
    );
  });
});

describe('filling from Perlu dipesan', () => {
  test('takes what the reorder plan says to order, and only from the store asked', async () => {
    const row = (itemId: string, qty: number, source: string | null) => ({
      itemId,
      qty,
      set: null,
      upTo: 10,
      coming: 0,
      drafted: 0,
      packSize: 1,
      daysLeft: 3,
      arrival: { days: 5 },
      source: source === null ? null : { kind: 'store', id: source, name: null, pinned: false },
    });
    const answers: Record<string, unknown> = {
      listItems: {
        rows: [
          { id: 'lcd', name: 'LCD', onHand: 1 },
          { id: 'bat', name: 'Baterai', onHand: 0 },
        ],
        nextCursor: null,
      },
      itemReorders: { rows: [row('lcd', 4, 'gudang'), row('bat', 6, 'other')], nextCursor: null },
      waitedItems: { rows: [], nextCursor: null },
    };
    const runtime = {
      query: (name: string) => Promise.resolve(answers[name]),
      now: () => 0,
    } as unknown as Parameters<typeof lowStockLines>[0];
    // The plan already counts what is on its way, asked for or drafted: its number is the line.
    expect(
      await lowStockLines(runtime, new Set(), 50, (source) => source?.id === 'gudang'),
    ).toEqual([
      {
        itemId: 'lcd',
        name: 'LCD',
        onHand: 1,
        qty: 4,
        source: { kind: 'store', id: 'gudang', name: null, pinned: false },
        coming: 0,
        daysLeft: 3,
        arrivalDays: 5,
        packSize: 1,
      },
    ]);
  });
});
