// Buying parts through the real runtime (owner decisions 2026-10-28): suppliers once for the
// business, orders per store going Draft, then Dipesan, then received in one or more deliveries,
// the stock each delivery brings in, the order sent to the supplier as WhatsApp text, and two
// phones receiving one order offline.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { MAX_PUSH_REQUEST_OPS, type SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import {
  MAX_ORDER_LINES,
  PURCHASING_OP,
  orderMessage,
  orderStage,
  receiptMakesOrderOver,
  type OrderDetailRow,
  type OrderRow,
} from '../src/purchasing/index.js';
import { supplierMatches } from '../src/purchasing/queries.js';
import { receiveHint, showsReceived, unpricedCount } from '../src/purchasing/order-form.js';
import { loadOrderPages, type PurchasingRuntime } from '../src/purchasing/runtime.js';
import { whatsAppAppUrl, whatsAppLink } from '../src/shared/whatsapp.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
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

async function addSupplier(h: RepairHarness, name = 'Sumber Jaya', phone = '0812 3456 7890') {
  return (
    (await h.purchasing('addSupplier', { name, phone, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

async function onHand(h: RepairHarness, itemId: string): Promise<number> {
  return (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0].onHand as number;
}

async function order(h: RepairHarness, orderId: string): Promise<OrderDetailRow> {
  return (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
    .rows[0] as OrderDetailRow;
}

/** A supplier, two parts and a placed order for 3 LCDs and 2 batteries. */
async function placed(h: RepairHarness) {
  const supplierId = await addSupplier(h);
  const lcd = await addItem(h, 'LCD Redmi Note 10 + frame', 1);
  const battery = await addItem(h, 'Baterai Redmi Note 10');
  const { orderId, orderNumber } = (await h.purchasing(
    'draftOrder',
    {
      supplierId,
      note: null,
      lines: [
        { itemId: lcd, qty: 3 },
        { itemId: battery, qty: 2 },
      ],
      place: true,
    },
    h.storeOwnerId,
  )) as { orderId: string; orderNumber: string };
  return { supplierId, lcd, battery, orderId, orderNumber };
}

describe('suppliers', () => {
  test('found by part of the name, or by a number typed alone', () => {
    const found = (name: string, text: string) =>
      supplierMatches({ name, phone: '0812 3456 7890' }, text);
    expect(found('Mitra Ponsel', 'mitra')).toBe(true);
    expect(found('Mitra Ponsel', '3456')).toBe(true);
    expect(found('Mitra Ponsel', '0812-3456')).toBe(true);
    expect(found('Mitra Ponsel', '4')).toBe(false);
    // The number in a shop's name is not looked for in every phone number.
    expect(found('Mitra Ponsel', 'Toko 345')).toBe(false);
    expect(found('Toko 345', 'toko 345')).toBe(true);
  });

  test('one list for the business; the same name twice is refused', async () => {
    const h = await harness(7101);
    await addSupplier(h, 'Sumber Jaya');
    const used = 'purchasing.refusal.supplierNameUsed';
    await expectRefused(addSupplier(h, ' sumber jaya '), 'VALIDATION_FAILED', used);
    // An archived one comes back only while no other took its name.
    const old = await addSupplier(h, 'Mitra');
    const details = { supplierId: old, name: 'Mitra', phone: null, note: null };
    await h.purchasing('editSupplier', { ...details, archived: true }, h.storeOwnerId);
    const again = await addSupplier(h, 'Mitra');
    await expectRefused(
      h.purchasing('editSupplier', { ...details, archived: false }, h.storeOwnerId),
      'VALIDATION_FAILED',
      used,
    );
    await h.purchasing(
      'editSupplier',
      { ...details, supplierId: again, archived: true },
      h.storeOwnerId,
    );
    const rows = (await h.purchasingQuery('listSuppliers', {}, h.ownerId)).rows;
    expect(rows.map((row) => row.name)).toEqual(['Sumber Jaya']);
  });

  test('staff without "Belanja barang" cannot add suppliers; only receivers see the list', async () => {
    const h = await harness(7102);
    await expectRefused(
      h.purchasing('addSupplier', { name: 'Toko A', phone: null, note: null }, h.cashierId),
      'PERMISSION_DENIED',
    );
    await addSupplier(h);
    // The Kasir counts deliveries in, so sees whom they come from; a technician does not.
    expect((await h.purchasingQuery('listSuppliers', {}, h.cashierId)).rows).toHaveLength(1);
    await expectRefused(
      h.purchasingQuery('listSuppliers', {}, h.technicianId),
      'PERMISSION_DENIED',
    );
  });
});

describe('an order from draft to received', () => {
  test('a draft is numbered by this device, edited freely, then placed and fixed', async () => {
    const h = await harness(7103);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD A');
    const battery = await addItem(h, 'Baterai A');
    const { orderId, orderNumber } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderId: string; orderNumber: string };
    expect(orderNumber).toMatch(/^PO-[0-9A-Z]{3}-0001$/);
    expect((await order(h, orderId)).stage).toBe('draft');

    await h.purchasing(
      'editOrder',
      {
        orderId,
        supplierId,
        note: 'Yang original',
        lines: [
          { itemId: lcd, qty: 2 },
          { itemId: battery, qty: 1 },
        ],
        place: true,
      },
      h.storeOwnerId,
    );
    const placedOrder = await order(h, orderId);
    expect(placedOrder.stage).toBe('ordered');
    expect(placedOrder.lines.map((line) => [line.name, line.qty])).toEqual([
      ['LCD A', 2],
      ['Baterai A', 1],
    ]);

    // Dipesan: the supplier has the list, so it no longer changes.
    await expectRefused(
      h.purchasing(
        'editOrder',
        { orderId, supplierId, note: null, lines: [{ itemId: lcd, qty: 5 }] },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    const next = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderNumber: string };
    expect(next.orderNumber).toBe(orderNumber.replace(/0001$/, '0002'));
  });

  test('an order saved under a Tanya AI draft’s id is one order, however often it is placed', async () => {
    const h = await harness(7121);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD A');
    const draft = {
      orderId: '01920000-0000-7000-8000-0000000a7121',
      supplierId,
      note: null,
      lines: [{ itemId: lcd, qty: 5 }],
      place: true,
    };
    await h.purchasing('draftOrder', draft, h.storeOwnerId);
    expect((await order(h, draft.orderId)).stage).toBe('ordered');
    await expect(h.purchasing('draftOrder', draft, h.storeOwnerId)).rejects.toThrow();
    const open = (await h.purchasingQuery('listOrders', {}, h.storeOwnerId)).rows;
    expect(open.map((row) => row.id)).toEqual([draft.orderId]);
  });

  test('placing an order written at once is not taken for the same draft kept on another device', async () => {
    const h = await harness(7123);
    const { supplierId, lcd } = await placed(h);
    const orderId = '01920000-0000-7000-8000-0000000a7123';
    await h.purchasing(
      'draftOrder',
      { orderId, supplierId, note: null, lines: [{ itemId: lcd, qty: 5 }], place: false },
      h.storeOwnerId,
    );
    const place = (await h.ownOps()).find((op) => op.type === 'purchasing.order_placed')!;
    const placing = (orderNumber: string) =>
      ({ ...place, entityId: orderId, payload: { orderNumber } }) as SignedOperation;
    await expectRefused(
      h.checkRule(placing('PO-ZZZ-0009')),
      'VALIDATION_FAILED',
      'purchasing.refusal.alreadyRecorded',
    );
    await h.checkRule(placing((await order(h, orderId)).orderNumber));
  });

  test('the server refuses an edit to a placed order, whatever the phone sends', async () => {
    const h = await harness(7104);
    const { orderId, lcd, supplierId } = await placed(h);
    const edit = {
      ...((await h.ownOps()).find(
        (op) => op.type === 'purchasing.order_drafted',
      ) as SignedOperation),
      type: 'purchasing.order_edited',
      entityId: orderId,
      payload: { supplierId, note: null, lines: [{ itemId: lcd, name: 'LCD', qty: 9 }] },
    } as unknown as SignedOperation;
    await expectRefused(h.checkRule(edit), 'INVALID_TRANSITION', 'purchasing.refusal.notDraft');
  });

  test('a delivery in two parts: stock rises with each, and the order reads as it fills', async () => {
    const h = await harness(7105);
    const { lcd, battery, orderId, orderNumber } = await placed(h);

    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 2 },
          { itemId: battery, qty: 0 },
        ],
      },
      h.storeOwnerId,
    );
    expect(await onHand(h, lcd)).toBe(3);
    expect(await onHand(h, battery)).toBe(0);
    let current = await order(h, orderId);
    expect(current.stage).toBe('partial');
    expect(current.lines.map((line) => line.received)).toEqual([2, 0]);

    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 1 },
          { itemId: battery, qty: 2 },
        ],
      },
      h.storeOwnerId,
    );
    current = await order(h, orderId);
    expect(current.stage).toBe('received');
    expect(current.receipts).toHaveLength(2);
    expect(await onHand(h, lcd)).toBe(4);
    expect(await onHand(h, battery)).toBe(2);

    // The stock history says where the parts came from.
    const item = (await h.queryInventory('getItem', { itemId: battery }, h.ownerId)).rows[0];
    expect(item.movements[0]).toMatchObject({ kind: 'received', qty: 2, useLabel: orderNumber });

    // Done orders leave the open list.
    const openOrders = (await h.purchasingQuery('listOrders', {}, h.storeOwnerId)).rows;
    expect(openOrders).toHaveLength(0);
    const done = (await h.purchasingQuery('listOrders', { filter: 'done' }, h.storeOwnerId)).rows;
    expect(done.map((row) => row.id)).toEqual([orderId]);
  });

  test('a nota photo is kept on a placed order, never on a draft or a cancelled one', async () => {
    const h = await harness(7120);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD');
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderId: string };
    const photo = (n: number) => ({ ...h.photo(n), userId: h.storeOwnerId });
    await expectRefused(
      h.purchasing('addNotaPhoto', { orderId, photo: photo(1) }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    await h.purchasing(
      'editOrder',
      { orderId, supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }], place: true },
      h.storeOwnerId,
    );
    const kept = photo(2);
    await h.purchasing('addNotaPhoto', { orderId, photo: kept }, h.storeOwnerId);
    const rows = await h.db
      .selectFrom('purchasingNotaPhotos' as never)
      .selectAll()
      .execute();
    expect(rows).toMatchObject([{ mediaId: kept.mediaId, orderId, addedBy: h.storeOwnerId }]);
    // The order shows it, for the receive form to read.
    expect((await order(h, orderId)).notaPhotos).toMatchObject([{ mediaId: kept.mediaId }]);
    // Sent again as it was it is kept once; another person, or another picture, is refused its place.
    await h.purchasing('addNotaPhoto', { orderId, photo: kept }, h.storeOwnerId);
    await expectRefused(
      h.purchasing(
        'addNotaPhoto',
        { orderId, photo: { ...kept, sha256: 'b'.repeat(64) } },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing('addNotaPhoto', { orderId, photo: { ...kept, userId: h.ownerId } }, h.ownerId),
      'VALIDATION_FAILED',
    );
    expect((await order(h, orderId)).notaPhotos).toHaveLength(1);

    await h.purchasing('cancelOrder', { orderId, reason: null }, h.storeOwnerId);
    await expectRefused(
      h.purchasing('addNotaPhoto', { orderId, photo: photo(3) }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });

  test('the nota line each part came by is kept as the supplier’s words, for parts that came', async () => {
    const h = await harness(7121);
    const { supplierId, lcd, battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 3 },
          { itemId: battery, qty: 0 },
        ],
        note: null,
        notaWords: [
          { itemId: lcd, text: 'LCD  RN10 +Frm' },
          { itemId: battery, text: 'bat rn10' },
        ],
      },
      h.storeOwnerId,
    );
    const rows = await h.db
      .selectFrom('purchasingSupplierWords' as never)
      .selectAll()
      .execute();
    // The battery did not come, so its line taught nothing.
    expect(rows).toMatchObject([{ supplierId, word: 'lcd rn10 +frm', itemId: lcd }]);
    expect((await order(h, orderId)).supplierWords).toEqual([
      { word: 'lcd rn10 +frm', itemId: lcd },
    ]);

    // A later receipt by the same words as another part moves them.
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [{ itemId: battery, qty: 2 }],
        note: null,
        notaWords: [{ itemId: battery, text: 'lcd rn10 +FRM' }],
      },
      h.storeOwnerId,
    );
    expect((await order(h, orderId)).supplierWords).toEqual([
      { word: 'lcd rn10 +frm', itemId: battery },
    ]);
  });

  test('an order read from a nota is placed with its pages and the lines matched by hand, in one step', async () => {
    const h = await harness(7122);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD Redmi Note 10');
    const battery = await addItem(h, 'Baterai Redmi Note 10');
    const other = await addItem(h, 'Kamera');
    const photo = (n: number) => ({ ...h.photo(n), userId: h.storeOwnerId });
    const lines = [
      { itemId: lcd, qty: 3 },
      { itemId: battery, qty: 2 },
    ];
    // The goods are here: a nota never rides a draft, and words only come off a nota.
    await expectRefused(
      h.purchasing(
        'draftOrder',
        { supplierId, note: null, lines, notaPhotos: [photo(1)] },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing(
        'draftOrder',
        { supplierId, note: null, lines, place: true, notaWords: [{ itemId: lcd, text: 'x' }] },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    const page = photo(2);
    await expectRefused(
      h.purchasing(
        'draftOrder',
        { supplierId, note: null, lines, place: true, notaPhotos: [page, page] },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );

    const pages = [photo(3), photo(4)];
    const { orderId } = (await h.purchasing(
      'draftOrder',
      {
        supplierId,
        note: null,
        lines,
        place: true,
        notaPhotos: pages,
        notaWords: [
          { itemId: lcd, text: 'KD-7781  Ori' },
          // No part of this order: it teaches nothing.
          { itemId: other, text: 'kam rn10' },
        ],
      },
      h.storeOwnerId,
    )) as { orderId: string };
    const row = await order(h, orderId);
    expect(row.stage).toBe('ordered');
    expect(row.notaPhotos.map((one) => one.mediaId).sort()).toEqual(
      pages.map((one) => one.mediaId).sort(),
    );
    // Terima barang takes the hand-matched line as that part at once.
    expect(row.supplierWords).toEqual([{ word: 'kd-7781 ori', itemId: lcd }]);
    expect(
      (
        await h.purchasingQuery(
          'supplierWords',
          { supplierId, words: ['kd-7781 ori', 'kam rn10'] },
          h.storeOwnerId,
        )
      ).rows,
    ).toEqual([{ word: 'kd-7781 ori', itemId: lcd }]);
  });

  test('a draft cannot be received', async () => {
    const h = await harness(7106);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD');
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderId: string };
    await expectRefused(
      h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 1 }] }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });

  test('cancelling after part arrived keeps what came and closes the rest', async () => {
    const h = await harness(7107);
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    );
    await h.purchasing('cancelOrder', { orderId, reason: 'Stok supplier habis' }, h.storeOwnerId);
    const current = await order(h, orderId);
    expect(current.stage).toBe('cancelled');
    expect(current.cancelReason).toBe('Stok supplier habis');
    expect(await onHand(h, lcd)).toBe(2);
    await expectRefused(
      h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 1 }] }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });
});

describe('how an order counts what came', () => {
  test('lines say how many came once anything arrived, and still after every delivery was voided', () => {
    const receipt = { voidedAt: 1 } as OrderDetailRow['receipts'][number];
    expect(showsReceived({ stage: 'draft', receipts: [] })).toBe(false);
    expect(showsReceived({ stage: 'ordered', receipts: [] })).toBe(false);
    expect(showsReceived({ stage: 'ordered', receipts: [receipt] })).toBe(true);
    expect(showsReceived({ stage: 'partial', receipts: [] })).toBe(true);
  });

  test('the pieces still without a buy price are counted as each row reads them', () => {
    expect(
      unpricedCount([
        { qty: 2, unitCost: null },
        { qty: 3, unitCost: 320_000 },
        { qty: 1, unitCost: null },
      ]),
    ).toBe(3);
  });
});

describe('the orders table', () => {
  test('searches by supplier, filters by supplier and stage, sorts and pages with a total', async () => {
    const h = await harness(7190);
    const jaya = await addSupplier(h, 'Sumber Jaya', '0812 1111 2222');
    const abadi = await addSupplier(h, 'Toko Abadi Part', '0812 3333 4444');
    const lcd = await addItem(h, 'LCD');
    const draft = async (supplierId: string, qtys: number[], place: boolean) =>
      (
        (await h.purchasing(
          'draftOrder',
          { supplierId, note: null, lines: qtys.map(() => ({ itemId: lcd, qty: 1 })), place },
          h.storeOwnerId,
        )) as { orderId: string }
      ).orderId;
    const first = await draft(jaya, [1], true);
    const second = await draft(abadi, [1], false);
    const list = async (input: Record<string, unknown>) => {
      const page = (await h.purchasingQuery('listOrders', input, h.storeOwnerId)) as unknown as {
        rows: readonly { id: string }[];
        total: number;
      };
      return { ids: page.rows.map((row) => row.id), total: page.total };
    };
    expect(await list({ text: 'abadi' })).toEqual({ ids: [second], total: 1 });
    expect(await list({ supplierIds: [jaya] })).toEqual({ ids: [first], total: 1 });
    expect(await list({ stages: ['draft'] })).toEqual({ ids: [second], total: 1 });
    expect(
      await list({ sort: { column: 'supplier', descending: false }, limit: 1, offset: 1 }),
    ).toEqual({ ids: [second], total: 2 });
  });
});

// Review 2026-12-09: a command's ops travel in one push request, so the biggest receipt (every
// line an order may hold, each priced, with its nota words) must fit in one.
test('a receipt of the most lines an order holds, each priced, fits one push request', async () => {
  const h = await harness(7120);
  const { orderId, lcd, battery } = await placed(h);
  const before = (await h.ownOps()).length;
  await h.purchasing(
    'receiveOrder',
    {
      orderId,
      lines: [
        { itemId: lcd, qty: 1, unitCost: 300_000 },
        { itemId: battery, qty: 1, unitCost: 90_000 },
      ],
      note: null,
      notaWords: [{ itemId: lcd, text: 'LCD RN10' }],
    },
    h.storeOwnerId,
  );
  const ops = (await h.ownOps()).slice(before);
  const perLine = ops.filter((op) => op.type.startsWith('inventory.')).length / 2;
  expect(perLine).toBe(2); // its stock move and its price
  expect(ops.length + perLine * (MAX_ORDER_LINES - 2)).toBeLessThanOrEqual(MAX_PUSH_REQUEST_OPS);
});

describe('the stock a receipt brings in', () => {
  async function receivedOps(h: RepairHarness) {
    const { lcd, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 2 }] },
      h.storeOwnerId,
    );
    const ops = await h.ownOps();
    const stock = ops.filter((op) => op.type === 'inventory.stock_received').at(-1)!;
    return { stock, lcd };
  }

  test('a second movement for the same receipt and part is refused', async () => {
    const h = await harness(7108);
    const { stock } = await receivedOps(h);
    const again = { ...stock, entityId: '01900000-0000-7000-8000-000000000001' };
    await expectRefused(
      h.checkRule(again),
      'VALIDATION_FAILED',
      'inventory.refusal.alreadyRecorded',
    );
  });

  test('more than the receipt lists is refused, so stock cannot be invented', async () => {
    const h = await harness(7109);
    const { stock } = await receivedOps(h);
    const inflated = {
      ...stock,
      entityId: '01900000-0000-7000-8000-000000000002',
      payload: { ...(stock.payload as object), qty: 20 },
    } as SignedOperation;
    await expectRefused(
      h.checkRule(inflated),
      'VALIDATION_FAILED',
      'purchasing.refusal.receiptMismatch',
    );
  });

  test('another person cannot bring in stock against someone else’s receipt', async () => {
    const h = await harness(7110);
    const { stock } = await receivedOps(h);
    const someoneElse = {
      ...stock,
      entityId: '01900000-0000-7000-8000-000000000003',
      userId: h.cashierId,
    } as SignedOperation;
    await expectRefused(
      h.checkRule(someoneElse),
      'VALIDATION_FAILED',
      'purchasing.refusal.receiptMismatch',
    );
  });
});

describe('two phones receiving one order offline', () => {
  test('both count it in full: stock takes both, and the order reads "Diterima lebih"', async () => {
    const early = await harness(7111);
    const { lcd, battery, orderId } = await placed(early);
    const late = await openRepairHarness(7112, {
      tenantId: early.tenantId,
      storeId: early.storeId,
      users: [
        early.cashierId,
        early.technicianId,
        early.technician2Id,
        early.zeroUserId,
        early.ownerId,
        early.storeOwnerId,
      ],
    });
    open.push(late);
    let arrival = 1;
    for (const op of await early.ownOps()) await late.deliverPulled(op, arrival++);
    const synced = new Set((await early.ownOps()).map((op) => op.id));

    const full = {
      orderId,
      lines: [
        { itemId: lcd, qty: 3 },
        { itemId: battery, qty: 2 },
      ],
    };
    await early.purchasing('receiveOrder', full, early.storeOwnerId);
    await late.purchasing('receiveOrder', full, late.storeOwnerId);
    for (const op of await early.ownOps()) {
      if (!synced.has(op.id)) await late.deliverPulled(op, arrival++);
    }
    for (const op of await late.ownOps()) {
      if (!synced.has(op.id)) await early.deliverPulled(op, 1000 + arrival++);
    }

    for (const phone of [early, late]) {
      expect(await onHand(phone, lcd)).toBe(7);
      const current = await order(phone, orderId);
      expect(current.stage).toBe('over');
      expect(current.receipts).toHaveLength(2);
    }
  });
});

describe('a delivery counted in after the order was cancelled elsewhere', () => {
  test('stands, since the parts are on the shelf, and is flagged for the owner as extra', async () => {
    const owner = await harness(7117);
    const { lcd, orderId } = await placed(owner);
    const counter = await openRepairHarness(7118, {
      tenantId: owner.tenantId,
      storeId: owner.storeId,
      users: [
        owner.cashierId,
        owner.technicianId,
        owner.technician2Id,
        owner.zeroUserId,
        owner.ownerId,
        owner.storeOwnerId,
      ],
    });
    open.push(counter);
    let arrival = 1;
    for (const op of await owner.ownOps()) await counter.deliverPulled(op, arrival++);
    await owner.purchasing('cancelOrder', { orderId, reason: 'Tidak jadi' }, owner.storeOwnerId);
    // The counter has not heard of the cancel and counts the box in later by its own clock.
    counter.advance(owner.now() - counter.now() + 60_000);
    await counter.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3 }] },
      counter.cashierId,
    );
    const received = (await counter.ownOps()).filter((op) => op.type.endsWith('received'));
    for (const op of received) {
      await owner.checkRule(op);
      await owner.deliverPulled(op, 1000 + arrival++);
    }
    expect(await onHand(owner, lcd)).toBe(4);
    const receipt = received.find((op) => op.type === PURCHASING_OP.orderReceived)!;
    expect(await receiptMakesOrderOver(owner.db as never, receipt)).toBe(true);
    const current = await order(owner, orderId);
    expect(current.stage).toBe('cancelled');
    expect(current.receipts).toHaveLength(1);
    // The owner's phone, which knew of the cancel, is not offered receiving.
    await expectRefused(
      owner.purchasing(
        'receiveOrder',
        { orderId, lines: [{ itemId: lcd, qty: 1 }] },
        owner.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
  });
});

describe('a Kasir counting a delivery in', () => {
  test('receives what came, without prices or nota words; ordering stays with the buyers', async () => {
    const h = await harness(7114);
    const { lcd, battery, orderId } = await placed(h);
    // Sees the order to count against.
    expect((await h.purchasingQuery('getOrder', { orderId }, h.cashierId)).rows).toHaveLength(1);
    await expectRefused(
      h.purchasing(
        'receiveOrder',
        { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 300_000 }] },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing(
        'receiveOrder',
        {
          orderId,
          lines: [{ itemId: lcd, qty: 1 }],
          notaWords: [{ itemId: lcd, text: 'LCD RN10' }],
        },
        h.cashierId,
      ),
      'VALIDATION_FAILED',
    );
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 3 }], note: 'Dus penyok' },
      h.cashierId,
    );
    expect(await onHand(h, lcd)).toBe(4);
    const current = await order(h, orderId);
    expect(current.stage).toBe('partial');
    expect(current.receipts[0]?.userId).toBe(h.cashierId);
    // No price travelled with it: the bill prices it later.
    expect((await h.ownOps()).some((op) => op.type === 'inventory.stock_costed')).toBe(false);

    await expectRefused(
      h.purchasing('cancelOrder', { orderId, reason: 'Tidak jadi' }, h.cashierId),
      'PERMISSION_DENIED',
    );
    void battery;
  });

  test('a draft is not listed for a Kasir: nothing is on its way yet', async () => {
    const h = await harness(7116);
    const { supplierId, battery, orderId } = await placed(h);
    const { orderId: draftId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: battery, qty: 1 }], place: false },
      h.storeOwnerId,
    )) as { orderId: string };
    const ids = async (userId: string) =>
      ((await h.purchasingQuery('listOrders', {}, userId)).rows as { id: string }[]).map(
        (row) => row.id,
      );
    expect(await ids(h.storeOwnerId)).toEqual(expect.arrayContaining([orderId, draftId]));
    expect(await ids(h.cashierId)).toEqual([orderId]);
  });

  test('an order is overdue once its supplier usually would have delivered', async () => {
    const h = await harness(7117);
    const day = 86_400_000;
    const { supplierId, lcd, battery, orderId } = await placed(h);
    const overdue = async (id: string, now: number | null = h.now()) => ({
      listed: (
        (await h.purchasingQuery('listOrders', { now, filter: 'open' }, h.cashierId))
          .rows as OrderRow[]
      ).find((row) => row.id === id)?.overdueDays,
      opened: (
        (await h.purchasingQuery('getOrder', { orderId: id, now }, h.cashierId)).rows as OrderRow[]
      )[0]?.overdueDays,
    });
    // Nothing known of this supplier yet: 14 days and 3 to spare.
    h.advance(17 * day);
    expect(await overdue(orderId)).toEqual({ listed: null, opened: null });
    h.advance(day);
    expect(await overdue(orderId)).toEqual({ listed: 18, opened: 18 });
    expect(await overdue(orderId, null)).toEqual({ listed: null, opened: null });
    // Part of it came: it is no longer an order nothing came of.
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 1 }] }, h.cashierId);
    expect(await overdue(orderId)).toEqual({ listed: null, opened: null });

    // The owner says this supplier takes 2 days: 2 and 3 to spare.
    await h.runInventory(
      'setArrivalDays',
      { source: { kind: 'supplier', id: supplierId }, days: 2 },
      h.storeOwnerId,
    );
    const { orderId: next } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: battery, qty: 1 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    h.advance(5 * day);
    expect((await overdue(next)).listed).toBeNull();
    h.advance(day);
    expect((await overdue(next)).listed).toBe(6);
    // It leads the list over a newer order still on time.
    const { orderId: newer } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: battery, qty: 1 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    const listed = (await h.purchasingQuery('listOrders', { now: h.now() }, h.cashierId)).rows;
    expect((listed as OrderRow[]).map((row) => row.id)).toEqual([next, newer, orderId]);
  });

  test('a technician, who does not receive, can neither see nor receive an order', async () => {
    const h = await harness(7115);
    const { lcd, orderId } = await placed(h);
    await expectRefused(
      h.purchasingQuery('getOrder', { orderId }, h.technicianId),
      'PERMISSION_DENIED',
    );
    await expectRefused(
      h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 1 }] }, h.technicianId),
      'PERMISSION_DENIED',
    );
  });
});

describe('a delivery over the order, flagged for the owner', () => {
  test('only the delivery that brings a part above the order is flagged, counting earlier ones', async () => {
    const h = await harness(7113);
    const { lcd, battery, orderId } = await placed(h);
    const receive = async (lines: { itemId: string; qty: number }[]) => {
      await h.purchasing('receiveOrder', { orderId, lines }, h.storeOwnerId);
      return (await h.ownOps()).find(
        (op) => op.type === PURCHASING_OP.orderReceived && !seen.has(op.id),
      )!;
    };
    const seen = new Set<string>();
    const flags = async (lines: { itemId: string; qty: number }[]) => {
      const op = await receive(lines);
      seen.add(op.id);
      return receiptMakesOrderOver(h.db as never, op);
    };
    expect(await flags([{ itemId: lcd, qty: 2 }])).toBe(false);
    expect(await flags([{ itemId: lcd, qty: 1 }])).toBe(false);
    expect(await flags([{ itemId: lcd, qty: 1 }])).toBe(true);
    // Another part, within its order, on an order already over: nothing new to look at.
    expect(await flags([{ itemId: battery, qty: 2 }])).toBe(false);
    expect((await order(h, orderId)).stage).toBe('over');
  });
});

describe('the order on WhatsApp', () => {
  const lines = Array.from({ length: 40 }, (_, i) => ({
    itemId: `item-${String(i)}`,
    name: `LCD Samsung Galaxy A${String(i + 10)} + frame`,
    qty: (i % 3) + 1,
    received: 0,
    returned: 0,
    inPack: null,
    itemPack: null,
  }));
  const long = {
    orderNumber: 'PO-K7Q-0012',
    supplierName: 'Sumber Jaya',
    supplierPhone: '0812-3456-7890',
    note: 'Kirim sebelum Sabtu',
    lines,
  };

  test('a long order lists every part with its quantity, the note and the store, no prices', () => {
    const text = orderMessage(long, 'Bolusi Sorong');
    const rows = text.split('\n');
    expect(rows[0]).toBe('Halo Sumber Jaya, kami ingin memesan:');
    expect(rows[1]).toBe('1. LCD Samsung Galaxy A10 + frame: 1 pcs');
    expect(rows[40]).toBe('40. LCD Samsung Galaxy A49 + frame: 1 pcs');
    expect(text).toContain('Catatan: Kirim sebelum Sabtu');
    expect(rows.at(-1)).toBe('Bolusi Sorong (PO-K7Q-0012)');
    expect(text).not.toMatch(/Rp/);
  });

  test('once some of it came, it asks only for what is still to come', () => {
    const inPack = { name: 'Dus', size: 10 };
    const line = (
      name: string,
      qty: number,
      received: number,
      pack: typeof inPack | null = null,
    ) => ({
      ...lines[0]!,
      name,
      qty,
      received,
      inPack: pack,
    });
    const text = orderMessage(
      {
        ...long,
        lines: [
          line('LCD', 3, 1),
          line('Baterai', 2, 2),
          line('Baut', 40, 20, inPack),
          line('Lem', 20, 5, inPack),
        ],
      },
      null,
    );
    expect(text.split('\n').slice(0, 5)).toEqual([
      'Halo Sumber Jaya, barang pesanan ini masih kami tunggu:',
      '1. LCD: 2 pcs',
      '2. Baut: 2 Dus (20 pcs)',
      '3. Lem: 15 pcs',
      '',
    ]);
  });

  test('opens WhatsApp on the supplier’s number, or nothing without one', () => {
    const url = whatsAppLink(long.supplierPhone, orderMessage(long, null))!;
    expect(url.startsWith('https://wa.me/6281234567890?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1]!)).toBe(orderMessage(long, null));
    expect(whatsAppLink(null, orderMessage(long, null))).toBeNull();
    // A phone opens WhatsApp itself, so one without it can say so instead of opening a browser.
    expect(whatsAppLink(long.supplierPhone, 'halo', whatsAppAppUrl)).toMatch(
      /^whatsapp:\/\/send\?phone=62/,
    );
  });
});

describe('review round 1 (2026-10-31)', () => {
  test('a line that came over does not close an order with another still to come', () => {
    expect(
      orderStage('ordered', [
        { qty: 5, received: 6 },
        { qty: 5, received: 0 },
      ]),
    ).toBe('partial');
    expect(
      orderStage('ordered', [
        { qty: 5, received: 6 },
        { qty: 5, received: 5 },
      ]),
    ).toBe('over');
  });

  test('an order that came in full cannot be cancelled, on the phone or the server', async () => {
    const h = await harness(7120);
    const { lcd, battery, orderId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: [
          { itemId: lcd, qty: 4 },
          { itemId: battery, qty: 2 },
        ],
      },
      h.storeOwnerId,
    );
    expect((await order(h, orderId)).stage).toBe('over');
    await expectRefused(
      h.purchasing('cancelOrder', { orderId, reason: null }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    const placedOp = (await h.ownOps()).find((op) => op.type === 'purchasing.order_placed')!;
    const cancel = {
      ...placedOp,
      type: 'purchasing.order_cancelled',
      payload: { reason: null },
    } as unknown as SignedOperation;
    await expectRefused(
      h.checkRule(cancel),
      'INVALID_TRANSITION',
      'purchasing.refusal.nothingToCancel',
    );
    expect((await order(h, orderId)).stage).toBe('over');
  });

  test('an order number is the drafting device’s own, used once', async () => {
    const h = await harness(7121);
    await placed(h);
    const drafted = (await h.ownOps()).find((op) => op.type === 'purchasing.order_drafted')!;
    const payload = drafted.payload as { orderNumber: string };
    const code = payload.orderNumber.slice(3, 6);
    const otherCode = code === 'ZZZ' ? 'YYY' : 'ZZZ';
    const fresh = (orderNumber: string, n: number) =>
      ({
        ...drafted,
        entityId: `01900000-0000-7000-8000-00000000010${String(n)}`,
        payload: { ...payload, orderNumber },
      }) as SignedOperation;
    await expectRefused(
      h.checkRule(fresh(`PO-${otherCode}-0009`, 1)),
      'VALIDATION_FAILED',
      'purchasing.refusal.numberNotThisDevice',
    );
    await expectRefused(
      h.checkRule(fresh(payload.orderNumber, 2)),
      'VALIDATION_FAILED',
      'purchasing.refusal.numberUsed',
    );
  });

  test('a draft that was never placed takes no delivery, however the phone dates it', async () => {
    const h = await harness(7122);
    const { orderId: placedId, lcd, supplierId } = await placed(h);
    await h.purchasing(
      'receiveOrder',
      { orderId: placedId, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    );
    const { orderId: draftId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing('cancelOrder', { orderId: draftId, reason: null }, h.storeOwnerId);
    const received = (await h.ownOps()).find((op) => op.type === 'purchasing.order_received')!;
    const backdated = {
      ...received,
      entityId: '01900000-0000-7000-8000-000000000201',
      timestamp: 1,
      payload: { ...(received.payload as object), orderId: draftId },
    } as SignedOperation;
    await expectRefused(
      h.checkRule(backdated),
      'INVALID_TRANSITION',
      'purchasing.refusal.notOrdered',
    );
  });

  test('a draft is not placed with a supplier archived since it was written', async () => {
    const h = await harness(7123);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame');
    const draft = { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] };
    const { orderId } = (await h.purchasing('draftOrder', draft, h.storeOwnerId)) as {
      orderId: string;
    };
    await h.purchasing(
      'editSupplier',
      { supplierId, name: 'Sumber Jaya', phone: null, note: null, archived: true },
      h.storeOwnerId,
    );
    await expectRefused(
      h.purchasing('editOrder', { orderId, ...draft, place: true }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
  });
});

describe('review round 2 (2026-10-31)', () => {
  test('placing a draft whose part was archived since says which kind of problem it is', async () => {
    const h = await harness(7124);
    const supplierId = await addSupplier(h);
    const lcd = await addItem(h, 'LCD Redmi Note 10 + frame');
    const draft = { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }] };
    const { orderId } = (await h.purchasing('draftOrder', draft, h.storeOwnerId)) as {
      orderId: string;
    };
    await h.runInventory(
      'editItem',
      { itemId: lcd, name: 'LCD Redmi Note 10 + frame', code: null, fits: [], archived: true },
      h.storeOwnerId,
    );
    await expectRefused(
      h.purchasing('editOrder', { orderId, ...draft, place: true }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'purchasing.refusal.partArchived',
    );
  });

  test('order numbers keep counting past the highest this device has', async () => {
    const h = await harness(7125);
    const first = await placed(h);
    const second = (await h.purchasing(
      'draftOrder',
      { supplierId: first.supplierId, note: null, lines: [{ itemId: first.lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderNumber: string };
    const counter = (n: string) => Number(n.slice(7));
    expect(counter(second.orderNumber)).toBe(counter(first.orderNumber) + 1);
    expect(second.orderNumber.slice(0, 7)).toBe(first.orderNumber.slice(0, 7));
  });

  test('the order list pages past the query’s page cap', async () => {
    const pages = [
      { rows: [{ id: 'a' }, { id: 'b' }], nextCursor: '2' },
      { rows: [{ id: 'c' }], nextCursor: null },
    ];
    const asked: unknown[] = [];
    const rt = {
      query: (_name: string, input: unknown) => {
        asked.push(input);
        return Promise.resolve(pages[asked.length - 1]);
      },
    } as unknown as PurchasingRuntime;
    // The phone's search and filters ride along on every page.
    const loaded = await loadOrderPages(rt, 'done', 5, 2, {
      text: 'sumber',
      supplierIds: ['s-1'],
      stages: ['received'],
      from: 100,
      before: 200,
    });
    expect(loaded.rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(loaded.hasMore).toBe(false);
    const find = {
      text: 'sumber',
      supplierIds: ['s-1'],
      stages: ['received'],
      orderedFrom: 100,
      orderedBefore: 200,
    };
    expect(asked).toEqual([
      { filter: 'done', ...find, limit: 2, now: expect.any(Number), offset: 0 },
      { filter: 'done', ...find, limit: 2, now: expect.any(Number), offset: 2 },
    ]);
  });

  test('receiving says how far a count goes past the order before it is saved', () => {
    expect(receiveHint({ qty: 2, received: 0 }, 2)).toBe('Dipesan 2');
    expect(receiveHint({ qty: 2, received: 0 }, 4)).toBe('Lebih 2 dari pesanan.');
    expect(receiveHint({ qty: 5, received: 3 }, 2)).toBe('Dipesan 5, sudah datang 3');
    expect(receiveHint({ qty: 5, received: 3 }, 3)).toBe('Lebih 1 dari pesanan.');
  });
});

describe('folding in another order', () => {
  test('a cancel stamped before the order was placed still stands', async () => {
    // The counter placed the order; the owner's phone, not having seen that, cancelled the draft.
    const pc = await harness(7300);
    const phone = await openRepairHarness(7299, {
      tenantId: pc.tenantId,
      storeId: pc.storeId,
      users: [
        pc.cashierId,
        pc.technicianId,
        pc.technician2Id,
        pc.zeroUserId,
        pc.ownerId,
        pc.storeOwnerId,
      ],
    });
    open.push(phone);
    const supplierId = await addSupplier(pc);
    const lcd = await addItem(pc, 'LCD Redmi Note 10');
    const lines = [{ itemId: lcd, qty: 3 }];
    const { orderId } = (await pc.purchasing(
      'draftOrder',
      { supplierId, note: null, lines, place: false },
      pc.storeOwnerId,
    )) as { orderId: string };
    const drafted = pc.now();
    pc.advance(60_000);
    await pc.purchasing(
      'editOrder',
      { orderId, supplierId, note: null, lines, place: true },
      pc.storeOwnerId,
    );
    // The phone pulled the draft but not yet the place; its clock sits between the two.
    let seq = 1;
    for (const op of await pc.ownOps()) {
      if (op.type !== 'purchasing.order_placed') await phone.deliverPulled(op, seq++);
    }
    phone.advance(drafted + 30_000 - phone.now());
    await phone.purchasing(
      'cancelOrder',
      { orderId, reason: 'Salah supplier' },
      phone.storeOwnerId,
    );
    const cancel = (await phone.ownOps()).find((op) => op.type === 'purchasing.order_cancelled')!;
    const place = (await pc.ownOps()).find((op) => op.type === 'purchasing.order_placed')!;
    expect(cancel.timestamp).toBeLessThan(place.timestamp);
    await pc.deliverPulled(cancel, 1_000);
    expect((await order(pc, orderId)).stage).toBe('cancelled');
    expect((await order(phone, orderId)).stage).toBe('cancelled');
  });
});
