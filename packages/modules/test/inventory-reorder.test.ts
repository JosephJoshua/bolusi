// Smart reordering (inventory/reorder.ts, owner decision 2026-12-16): how fast a part goes, how long
// a supply takes, and so what each store orders. The numbers alone, then through the real runtime:
// Perlu dipesan, a part's numbers, the owner's settings and who may change them.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { DomainError } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { inventoryModule } from '../src/index.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { INVENTORY_OP, parseMinimum } from '../src/inventory/constants.js';
import { minimumSetPayload } from '../src/inventory/operations.js';
import {
  listItemsInput,
  type ReorderRow,
  type ReorderSourcesView,
} from '../src/inventory/queries.js';
import {
  DAY_MS,
  DEFAULT_ARRIVAL_DAYS,
  MIN_SAFETY_DAYS,
  arrivalDays,
  partSpeed,
  reorder,
  roundToPack,
} from '../src/inventory/reorder.js';
import { reorderPlan } from '../src/inventory/reorder-plan.js';
import {
  transferSupplies,
  usualSupply,
  type ReorderSupply,
} from '../src/inventory/reorder-supplies.js';
import { SLOW_DAYS } from '../src/inventory/slow-items.js';
import {
  reorderLines,
  AUTO_SOURCE,
  sourceOptions,
  stockViewFacts,
  typedMinimum,
} from '../src/inventory/reorder-view.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = DAY_MS;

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
  if (stock > 0) {
    await h.runInventory('countStock', { counts: [{ itemId, counted: stock }] }, h.storeOwnerId);
  }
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

/** Takes `qty` of the part for a fresh servisan, one a day for `days` days. */
async function takeDaily(h: RepairHarness, itemId: string, days: number): Promise<void> {
  for (let day = 0; day < days; day += 1) {
    await h.runInventory('takePart', { itemId, qty: 1, use: await use(h) }, h.technicianId);
    h.advance(DAY);
  }
}

async function numbers(h: RepairHarness, itemId: string): Promise<ReorderRow> {
  return (await h.queryInventory('itemReorders', { itemIds: [itemId], now: h.now() }, h.cashierId))
    .rows[0] as ReorderRow;
}

async function toOrder(h: RepairHarness): Promise<string[]> {
  const page = await h.queryInventory('listItems', { filter: 'low', now: h.now() }, h.cashierId);
  const count = await h.queryInventory('countItems', { filter: 'low', now: h.now() }, h.cashierId);
  const ids = page.rows.map((row: { id: string }) => row.id);
  expect(count.rows[0].count).toBe(ids.length);
  return ids;
}

const ARRIVAL = { days: 10, safetyDays: 3 };

describe('the numbers', () => {
  test('arrival days are the middle of past supplies, the slowest above it as safety', () => {
    expect(arrivalDays([], null)).toEqual({
      days: DEFAULT_ARRIVAL_DAYS,
      safetyDays: MIN_SAFETY_DAYS,
      from: 'default',
      supplies: 0,
    });
    const took = (days: number) => ({ askedAt: 0, arrivedAt: days * DAY });
    expect(arrivalDays([took(8), took(21), took(10)], null)).toEqual({
      days: 10,
      safetyDays: 11,
      from: 'learned',
      supplies: 3,
    });
    // An even count takes the mean of the two middles, rounded up; little spread keeps the floor.
    expect(arrivalDays([took(7), took(8), took(8.5), took(9)], null)).toMatchObject({
      days: 9,
      safetyDays: MIN_SAFETY_DAYS,
    });
    // The owner's number wins over what was learned.
    expect(arrivalDays([took(30)], 5)).toEqual({
      days: 5,
      safetyDays: MIN_SAFETY_DAYS,
      from: 'set',
      supplies: 1,
    });
  });

  test('speed counts only the days the part was on the shelf', () => {
    const since = 0;
    const until = 60 * DAY;
    const sold = (day: number) => ({ at: day * DAY + 1, qty: -1, counted: null, use: true });
    // Ten in stock, ten sold over the first ten days, then empty for fifty days.
    const soldOut = partSpeed(
      10,
      Array.from({ length: 10 }, (_, day) => sold(day)),
      since,
      until,
    );
    expect(soldOut).toMatchObject({ used: 10, shelfDays: 10, perDay: 1, stock: 0 });
    // A count sets the stock; a delivery is no use; a put-back is less use.
    const mixed = partSpeed(
      0,
      [
        { at: 2 * DAY, qty: 6, counted: null, use: false },
        { at: 3 * DAY, qty: -2, counted: null, use: true },
        { at: 3 * DAY + 5, qty: 1, counted: null, use: true },
        { at: 4 * DAY, qty: 1, counted: 9, use: false },
      ],
      since,
      until,
    );
    expect(mixed).toMatchObject({ used: 1, shelfDays: 58, stock: 9 });
    // A week's floor: two sold on the one day a part was in is not two a day.
    expect(
      partSpeed(0, [{ at: DAY, qty: 2, counted: null, use: false }, sold(1), sold(1)], since, until)
        .perDay,
    ).toBeCloseTo(2 / 7);
  });

  test('orders below enough for the arrival, up to enough for the next order too', () => {
    const base = {
      perDay: 1,
      onHand: 12,
      waiting: 0,
      coming: 0,
      drafted: 0,
      set: null,
      arrival: ARRIVAL,
      orderEveryDays: 14,
      packSize: null,
    };
    // 13 days of cover needed: 12 on the shelf is below it.
    expect(reorder(base)).toMatchObject({
      orderAt: 13,
      worked: 13,
      needed: true,
      qty: 15,
      upTo: 27,
      daysLeft: 12,
      runsOutFirst: false,
    });
    // What is coming counts; a draft covers the need but not the order point.
    expect(reorder({ ...base, coming: 2 })).toMatchObject({ needed: false, qty: 0 });
    expect(reorder({ ...base, drafted: 15 })).toMatchObject({ needed: true, qty: 0 });
    // Whole packs of 12.
    expect(reorder({ ...base, packSize: 12 }).qty).toBe(24);
    // It runs out before a supply asked for today could arrive.
    expect(reorder({ ...base, onHand: 4 })).toMatchObject({ runsOutFirst: true, daysLeft: 4 });
    // The owner's number: order below it, up to it and the next order's worth.
    expect(reorder({ ...base, set: 20 })).toMatchObject({ orderAt: 20, worked: 13, qty: 22 });
    // Never again, however low.
    expect(reorder({ ...base, onHand: 0, set: 0 })).toMatchObject({ needed: false, qty: 0 });
    // A part that does not move is never ordered by itself.
    expect(reorder({ ...base, perDay: 0, onHand: 0 })).toMatchObject({
      needed: false,
      daysLeft: null,
    });
    // Who waits is served first, also for a part never used or no longer ordered; a coming one is theirs.
    const waited = { ...base, perDay: 0, onHand: 0, waiting: 2 };
    expect(reorder(waited)).toMatchObject({ needed: true, qty: 2, daysLeft: 0 });
    expect(reorder({ ...waited, set: 0 })).toMatchObject({ needed: true, qty: 2 });
    expect(reorder({ ...waited, coming: 2 })).toMatchObject({ needed: false, qty: 0 });
    expect(reorder({ ...waited, onHand: 2 })).toMatchObject({ needed: false, qty: 0 });
    expect(reorder({ ...base, waiting: 3 }).qty).toBe(18);
    expect(roundToPack(-3, 10)).toBe(0);
    expect(roundToPack(1, 10)).toBe(10);
  });
});

describe('Perlu dipesan', () => {
  test('lists the parts that will not last until a new supply arrives; the owner’s number wins', async () => {
    const h = await harness(7601);
    const lcd = await addItem(h, 'LCD iPhone 11', 30);
    const glass = await addItem(h, 'Tempered glass A15', 0);
    const idle = await addItem(h, 'Baterai Redmi 9', 3);
    // One a day for 20 days: 10 left, 17 days of cover needed (14 to arrive, 3 safety).
    await takeDaily(h, lcd, 20);
    const row = await numbers(h, lcd);
    expect(row).toMatchObject({
      onHand: 10,
      used: 20,
      orderAt: Math.ceil((20 / row.shelfDays) * 17),
      needed: true,
      source: null,
      arrival: { days: DEFAULT_ARRIVAL_DAYS, from: 'default' },
    });
    expect(row.qty).toBeGreaterThan(0);
    expect(await toOrder(h)).toEqual([lcd]);
    // Out of stock with no use and no number is not to order.
    expect(await numbers(h, idle)).toMatchObject({ used: 0, needed: false, daysLeft: null });

    await h.runInventory('setMinimum', { itemId: glass, minimum: 5 }, h.storeOwnerId);
    await h.runInventory('setMinimum', { itemId: lcd, minimum: 0 }, h.storeOwnerId);
    expect(await toOrder(h)).toEqual([glass]);
    expect(await numbers(h, glass)).toMatchObject({ set: 5, orderAt: 5, qty: 5 });

    // Back on Bolusi's number.
    await h.runInventory('setMinimum', { itemId: lcd, minimum: null }, h.storeOwnerId);
    expect((await numbers(h, lcd)).set).toBeNull();
    expect((await toOrder(h)).sort()).toEqual([lcd, glass].sort());
  });

  test('a supplier order learns how long it takes and counts what is still coming', async () => {
    const h = await harness(7602);
    const lcd = await addItem(h, 'LCD Redmi Note 10', 20);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Mitra Ponsel', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 6 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    h.advance(9 * DAY);
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 4 }] },
      h.storeOwnerId,
    );
    await takeDaily(h, lcd, 20);
    const row = await numbers(h, lcd);
    expect(row.source).toEqual({
      kind: 'supplier',
      id: supplierId,
      name: 'Mitra Ponsel',
      pinned: false,
    });
    expect(row.arrival).toMatchObject({ days: 9, from: 'learned', supplies: 1 });
    expect(row.coming).toBe(2);

    // The owner's days for that supplier win.
    await h.runInventory(
      'setArrivalDays',
      { source: { kind: 'supplier', id: supplierId }, days: 21 },
      h.storeOwnerId,
    );
    expect((await numbers(h, lcd)).arrival).toMatchObject({ days: 21, from: 'set' });
    // The form reads every source with its days, the owner's and what is learned without them.
    const view = (await h.queryInventory('reorderSources', { now: h.now() }, h.storeOwnerId))
      .rows[0] as ReorderSourcesView;
    expect(view).toMatchObject({ orderEveryDays: 14, orderEverySet: false });
    expect(view.sources).toEqual([
      expect.objectContaining({
        kind: 'supplier',
        id: supplierId,
        name: 'Mitra Ponsel',
        arrival: expect.objectContaining({ days: 21, from: 'set' }) as unknown,
        learned: expect.objectContaining({ days: 9, from: 'learned', supplies: 1 }) as unknown,
      }),
    ]);
    await h.runInventory(
      'setArrivalDays',
      { source: { kind: 'supplier', id: supplierId }, days: null },
      h.storeOwnerId,
    );
    expect((await numbers(h, lcd)).arrival.from).toBe('learned');
  });

  test('"Pesan tiap" sets how much one order brings; a pinned source wins over the last one', async () => {
    const h = await harness(7603);
    const lcd = await addItem(h, 'LCD Oppo A5s', 40);
    await takeDaily(h, lcd, 30);
    const before = await numbers(h, lcd);
    expect(before.orderEveryDays).toBe(14);
    await h.runInventory('setOrderEvery', { days: 30 }, h.storeOwnerId);
    const after = await numbers(h, lcd);
    expect(after.orderEveryDays).toBe(30);
    expect(after.upTo).toBeGreaterThan(before.upTo);

    const gudang = '01920000-0000-7000-8000-00000000b0b0';
    await h.runInventory(
      'setReorderSource',
      { itemId: lcd, source: { kind: 'store', id: gudang } },
      h.storeOwnerId,
    );
    const pinned = await numbers(h, lcd);
    expect(pinned.source).toMatchObject({ kind: 'store', id: gudang, pinned: true });
    // Never ordered before: taking the pin off goes back to no source.
    expect(pinned.lastSource).toBeNull();
    const view = (await h.queryInventory('reorderSources', { now: h.now() }, h.storeOwnerId))
      .rows[0] as ReorderSourcesView;
    expect(view).toMatchObject({ orderEveryDays: 30, orderEverySet: true, sources: [] });
  });
});

test('the number saved is only one that was typed', () => {
  // Opened to change the source: Bolusi keeps counting, also for a part never sold.
  expect(typedMinimum({ set: null }, '6', '6')).toBeUndefined();
  expect(typedMinimum({ set: null }, '0', '0')).toBeUndefined();
  expect(typedMinimum({ set: 8 }, '8', '8')).toBeUndefined();
  expect(typedMinimum({ set: null }, '6', '9')).toBe(9);
  // "Jangan dipesan lagi" taken off, with no number typed.
  expect(typedMinimum({ set: 0 }, '4', '4')).toBeNull();
  expect(typedMinimum({ set: null }, '6', '')).toBe('bad');
  expect(typedMinimum({ set: null }, '6', '0')).toBe('bad');
});

describe('where a part usually comes from', () => {
  const supply = (kind: 'supplier' | 'store', id: string, askedAt: number, more = {}) =>
    ({
      source: { kind, id },
      name: null,
      retired: false,
      asked: true,
      askedAt,
      arrivedAt: null,
      lines: [],
      ...more,
    }) satisfies ReorderSupply;
  const gudangs = new Set(['gudang']);
  const usual = (supplies: ReorderSupply[], storeId = 'toko') =>
    usualSupply(supplies, storeId, gudangs)?.source.id;

  test('one request to a store does not replace the supplier; the second in a row does', () => {
    const bought = supply('supplier', 'mitra', 1);
    expect(usual([bought, supply('store', 'sorong', 2)])).toBe('mitra');
    expect(usual([bought, supply('store', 'gudang', 2)])).toBe('mitra');
    expect(usual([bought, supply('store', 'gudang', 2), supply('store', 'gudang', 3)])).toBe(
      'gudang',
    );
    expect(usual([bought, supply('store', 'sorong', 2), supply('store', 'biak', 3)])).toBe('mitra');
  });

  test('with no supplier, the Gudang at once and a store from its second time', () => {
    expect(usual([supply('store', 'gudang', 1)])).toBe('gudang');
    expect(usual([supply('store', 'sorong', 1)])).toBeUndefined();
    expect(usual([supply('store', 'sorong', 1), supply('store', 'sorong', 2)])).toBe('sorong');
  });

  test('never an archived supplier or a draft, nor at a Gudang what a store sent back', () => {
    expect(
      usual([
        supply('supplier', 'mitra', 1),
        supply('supplier', 'lama', 2, { retired: true }),
        supply('supplier', 'baru', 3, { asked: false }),
      ]),
    ).toBe('mitra');
    const back = [supply('store', 'toko', 2), supply('store', 'toko', 3)];
    expect(usual(back, 'gudang')).toBeUndefined();
    expect(usual([supply('supplier', 'mitra', 1), ...back], 'gudang')).toBe('mitra');
  });

  test('a pinned supplier is named before its first order, and counts no more once archived', async () => {
    const h = await harness(7611);
    const lcd = await addItem(h, 'LCD Vivo Y12', 5);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Mitra Ponsel', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    await h.runInventory(
      'setReorderSource',
      { itemId: lcd, source: { kind: 'supplier', id: supplierId } },
      h.storeOwnerId,
    );
    expect(await numbers(h, lcd)).toMatchObject({
      source: { id: supplierId, name: 'Mitra Ponsel', pinned: true },
      archivedPin: null,
    });
    await h.purchasing(
      'editSupplier',
      { supplierId, name: 'Mitra Ponsel', phone: null, note: null, archived: true },
      h.storeOwnerId,
    );
    expect(await numbers(h, lcd)).toMatchObject({ source: null, archivedPin: 'Mitra Ponsel' });
  });
});

describe('a Gudang', () => {
  test('counts what it sends the stores as use; a shop does not', async () => {
    const h = await harness(7604);
    const lcd = await addItem(h, 'LCD Samsung A10', 50);
    for (let day = 0; day < 10; day += 1) {
      await h.runInventory(
        'sendTransfer',
        {
          toStoreId: '01920000-0000-7000-8000-00000000b0b0',
          note: null,
          lines: [{ itemId: lcd, qty: 2 }],
        },
        h.storeOwnerId,
      );
      h.advance(DAY);
    }
    const scope = { db: h.db as never, tenantId: h.tenantId, storeId: h.storeId };
    const options = { now: h.now(), itemIds: [lcd], supplies: [transferSupplies] };
    const asGudang = (await reorderPlan({ ...scope, gudangs: new Set([h.storeId]) }, options)).get(
      lcd,
    );
    const asShop = (await reorderPlan({ ...scope, gudangs: new Set() }, options)).get(lcd);
    expect(asGudang).toMatchObject({ used: 20, onHand: 30 });
    expect(asShop).toMatchObject({ used: 0, onHand: 30, needed: false });
  });
});

describe('the owner’s settings', () => {
  test('are for whoever manages the list, in range, for this store and a real part', async () => {
    const h = await harness(7605);
    const lcd = await addItem(h, 'LCD iPhone 11', 2);
    const supplier = { kind: 'supplier' as const, id: '01920000-0000-7000-8000-0000000000aa' };
    for (const userId of [h.cashierId, h.technicianId]) {
      await expectCode(
        h.runInventory('setMinimum', { itemId: lcd, minimum: 3 }, userId),
        'PERMISSION_DENIED',
      );
      await expectCode(
        h.runInventory('setArrivalDays', { source: supplier, days: 3 }, userId),
        'PERMISSION_DENIED',
      );
      await expectCode(h.runInventory('setOrderEvery', { days: 7 }, userId), 'PERMISSION_DENIED');
      await expectCode(
        h.runInventory('setReorderSource', { itemId: lcd, source: supplier }, userId),
        'PERMISSION_DENIED',
      );
    }
    for (const days of [0, 91, 1.5]) {
      await expectCode(
        h.runInventory('setArrivalDays', { source: supplier, days }, h.storeOwnerId),
        'VALIDATION_FAILED',
      );
    }
    await expectCode(
      h.runInventory('setOrderEvery', { days: 61 }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );
    // A store is restocked from another store, never itself.
    await expectCode(
      h.runInventory(
        'setReorderSource',
        { itemId: lcd, source: { kind: 'store', id: h.storeId } },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
    );
    for (const value of [-1, 10_000, 1.5]) {
      await expectCode(
        h.runInventory('setMinimum', { itemId: lcd, minimum: value }, h.storeOwnerId),
        'VALIDATION_FAILED',
      );
    }
    expect(minimumSetPayload.safeParse({ minimum: null }).success).toBe(true);
    expect(INVENTORY_OP.minimumSet).toBe('inventory.minimum_set');
    expect(parseMinimum('12')).toBe(12);
    expect(parseMinimum('10000')).toBeNull();
  });

  test('"Pesan tiap" of another store is refused, as a forged op would be', async () => {
    const h = await harness(7606);
    await h.runInventory('setOrderEvery', { days: 10 }, h.storeOwnerId);
    const op = (await h.ownOps()).filter(
      (one: SignedOperation) => one.type === INVENTORY_OP.orderEverySet,
    )[0]!;
    const forged = { ...op, entityId: '01920000-0000-7000-8000-00000000b0b0' };
    const rule = inventoryModule.operations[INVENTORY_OP.orderEverySet]!.rule!;
    await expect(Promise.resolve().then(() => rule(forged, {} as never))).rejects.toThrow(
      DomainError,
    );
  });

  test('Perlu dipesan needs the clock it counts back from', () => {
    expect(listItemsInput.safeParse({ filter: 'low' }).success).toBe(false);
    expect(listItemsInput.safeParse({ filter: 'low', now: 1 }).success).toBe(true);
  });
});

describe('"Pesan dari"', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerInventoryCatalog({ id: idCatalog, en: enCatalog });
  });

  test('offers Otomatis first, then stores, then suppliers, each once, keeping a pinned one', () => {
    const last = { kind: 'supplier' as const, id: 'sup-b', name: 'Bintang Part' };
    const pinned = { kind: 'supplier' as const, id: 'sup-x', name: 'Lama', pinned: true };
    const { options, choices } = sourceOptions(
      { source: pinned, lastSource: last },
      [{ id: 'gudang', name: 'Gudang Jakarta' }],
      [
        { id: 'sup-b', name: 'Bintang Part' },
        { id: 'sup-a', name: 'Anugerah Cell' },
      ],
      [
        { ...last, arrival: arrivalDays([], null), learned: arrivalDays([], null) },
        {
          kind: 'store',
          id: 'gudang',
          name: 'Gudang Jakarta',
          arrival: arrivalDays([], null),
          learned: arrivalDays([], null),
        },
      ],
    );
    expect(options.map((option) => option.id)).toEqual([
      AUTO_SOURCE,
      'store:gudang',
      'supplier:sup-a',
      'supplier:sup-b',
      'supplier:sup-x',
    ]);
    expect(options[0]!.detail).toBe('Biasanya dari Bintang Part');
    expect(choices.get('supplier:sup-x')).toEqual({ kind: 'supplier', id: 'sup-x', name: 'Lama' });
  });
});

describe('Lama tidak keluar and Tidak dipesan lagi', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerInventoryCatalog({ id: idCatalog, en: enCatalog });
  });

  test('lists the parts sitting still, longest first, and those set to not be ordered again', async () => {
    const h = await harness(7610);
    const never = await addItem(h, 'Baterai Oppo A5', 4);
    const once = await addItem(h, 'LCD Vivo Y12', 5);
    const busy = await addItem(h, 'Konektor cas type C', 8);
    await addItem(h, 'Fleksibel volume A10', 0);
    await h.runInventory('takePart', { itemId: once, qty: 1, use: await use(h) }, h.technicianId);
    const onceMovedAt = h.now();
    h.advance((SLOW_DAYS + 5) * DAY);
    await h.runInventory('takePart', { itemId: busy, qty: 1, use: await use(h) }, h.technicianId);
    h.advance(60_000);
    // Counted in only now: the store has not had it for long, so it is not slow.
    await addItem(h, 'Speaker Vivo Y12', 6);

    const view = async (filter: 'slow' | 'notOrdered'): Promise<string[]> => {
      const page = await h.queryInventory('listItems', { filter, now: h.now() }, h.storeOwnerId);
      const count = await h.queryInventory('countItems', { filter, now: h.now() }, h.storeOwnerId);
      const ids = page.rows.map((row: { id: string }) => row.id);
      expect(count.rows[0].count).toBe(ids.length);
      return ids;
    };
    // Never moved first, then the one that last moved longest ago; sold out and busy parts are not.
    expect(await view('slow')).toEqual([never, once]);
    expect(await view('notOrdered')).toEqual([]);
    expect(listItemsInput.safeParse({ filter: 'slow' }).success).toBe(false);

    await h.runInventory('setMinimum', { itemId: once, minimum: 0 }, h.storeOwnerId);
    expect(await view('notOrdered')).toEqual([once]);
    expect(await view('slow')).toEqual([never, once]);

    const runtime = {
      query: (name: string, input: unknown) =>
        h.queryInventory(name as never, input, h.storeOwnerId),
    } as unknown as Parameters<typeof stockViewFacts>[0];
    const rows = [never, once, busy].map((id) => ({ id, pack: null }));
    const plain = (facts: ReadonlyMap<string, string | null>) =>
      new Map([...facts].map(([id, fact]) => [id, fact?.replaceAll('\u00A0', ' ') ?? null]));
    const slow = plain(await stockViewFacts(runtime, 'slow', rows, h.now()));
    expect(slow.get(never)).toBe('Belum pernah keluar');
    expect(slow.get(once)).toMatch(/^Tidak keluar sejak .+ · Tidak dipesan lagi$/u);
    expect(slow.get(once)).not.toContain('hari ini');
    expect(slow.get(busy)).toBeNull();
    expect(onceMovedAt).toBeLessThan(h.now() - SLOW_DAYS * DAY);
    // Tidak dipesan lagi says only how long a part has sat, if it is slow.
    const notOrdered = plain(await stockViewFacts(runtime, 'notOrdered', rows, h.now()));
    expect(notOrdered.get(once)).toMatch(/^Tidak keluar sejak /u);
    expect(notOrdered.get(once)).not.toContain('Tidak dipesan lagi');
    // Other views say nothing.
    expect((await stockViewFacts(runtime, 'active', rows, h.now())).size).toBe(0);
  });
});

describe('what a part’s reordering says', () => {
  const row: ReorderRow = {
    itemId: 'p',
    onHand: 3,
    coming: 0,
    drafted: 0,
    used: 0,
    shelfDays: 2,
    perDay: 0,
    set: null,
    source: null,
    archivedPin: null,
    lastSource: null,
    arrival: { days: 14, safety: 7, from: 'default', orders: 0 },
    orderEveryDays: 7,
    packSize: null,
    worked: 0,
    orderAt: 0,
    target: 0,
    qty: 0,
    needed: false,
    daysLeft: null,
    runsOutFirst: false,
  } as unknown as ReorderRow;

  test('a new item has not been used yet, and waits for no order', () => {
    expect(reorderLines(row, null)).toEqual({ value: 'Belum pernah terpakai', facts: [] });
    // On the shelf all along, it is unused and says since when.
    expect(reorderLines({ ...row, shelfDays: 60 }, null).value).toBe(
      'Tidak terpakai 60 hari terakhir',
    );
  });

  test('how long an order takes says whose days they are', () => {
    expect(reorderLines({ ...row, used: 4, perDay: 0.1, daysLeft: 30 }, null).facts).toEqual([
      'Terpakai 4 dalam 60 hari',
      'Pesanan biasanya datang dalam sekitar 14 hari',
    ]);
  });

  test('enough only with what is on its way says how much that is', () => {
    const low = { ...row, onHand: 1, set: 5, orderAt: 5, coming: 10 };
    expect(reorderLines(low, null)).toEqual({
      value: 'Cukup dengan 10 yang sedang datang',
      facts: ['Pesan saat sisa 5'],
    });
    expect(reorderLines({ ...low, onHand: 0 }, null)).toEqual({
      value: 'Stok habis',
      facts: ['10 sedang datang', 'Pesan saat sisa 5'],
    });
  });
});
