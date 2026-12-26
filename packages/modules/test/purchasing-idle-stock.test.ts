// Idle stock before buying (owner decision 2026-12-23): what another store has lying still is asked
// of it instead of bought, unless it would come too late, with one tap back to the supplier.
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { StockElsewhereRes } from '@bolusi/schemas';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { idleOffer } from '../src/purchasing/idle-stock.js';
import {
  NO_EDITS,
  arrangeRestock,
  restockChanged,
  restockNeeds,
  withCount,
  restockWork,
} from '../src/purchasing/restock-form.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const store = (id: string, onHand: number, idle = true, kind = 'store', asked = 0) => ({
  id,
  name: `Toko ${id}`,
  kind,
  items: [{ itemId: 'lcd', onHand, idle, asked }],
});
const at = (...stores: StockElsewhereRes['stores']): StockElsewhereRes => ({ stores });
const need = { itemId: 'lcd', qty: 12, daysLeft: 10, arrivalDays: 14, packSize: null };
const days = (count: number) => () => count;

describe('idleOffer', () => {
  test('the store with the most lying still, never one where the part still sells', () => {
    const res = at(store('A', 4), store('B', 20, false), store('C', 9), store('D', 0));
    expect(idleOffer(need, res, days(7))).toEqual({
      storeId: 'C',
      storeName: 'Toko C',
      qty: 9,
      rest: 3,
      first: true,
    });
    expect(idleOffer(need, at(store('B', 20, false)), days(7))).toBeNull();
  });

  test('never more than the store holds less what requests already ask of it', () => {
    const res = at(store('A', 9, true, 'store', 6), store('B', 2));
    expect(idleOffer(need, res, days(7))).toMatchObject({ storeId: 'A', qty: 3, rest: 9 });
    expect(idleOffer(need, at(store('A', 9, true, 'store', 9)), days(7))).toBeNull();
  });

  test('a Gudang before a store when both have enough', () => {
    const res = at(store('A', 30), store('G', 15, true, 'warehouse_only'));
    expect(idleOffer(need, res, days(7))).toMatchObject({ storeId: 'G', qty: 12, rest: 0 });
  });

  test('the supplier stays first only when the part runs out first and the supplier is faster', () => {
    const res = at(store('A', 12));
    const first = (daysLeft: number | null, arrivalDays: number, storeDays: number) =>
      idleOffer({ ...need, daysLeft, arrivalDays }, res, days(storeDays))?.first;
    expect(first(3, 2, 7)).toBe(false);
    expect(first(3, 14, 7)).toBe(true);
    expect(first(8, 2, 7)).toBe(true);
    expect(first(null, 2, 7)).toBe(true);
  });

  test('nothing is offered when the supplier’s pack is bought whole all the same', () => {
    expect(idleOffer({ ...need, qty: 10, packSize: 10 }, at(store('A', 4)), days(7))).toBeNull();
    expect(
      idleOffer({ ...need, qty: 20, packSize: 10 }, at(store('A', 14)), days(7)),
    ).toMatchObject({ qty: 14, rest: 10 });
  });
});

const SUPPLIER = { kind: 'supplier', id: 's', name: 'Mitra', pinned: false };

describe('the restock plan', () => {
  const inventory = (read: () => Promise<unknown>, mayAsk = true, source: object = SUPPLIER) =>
    ({
      hasPermission: () => mayAsk,
      now: () => 0,
      stockElsewhere: read,
      query: (name: string) =>
        Promise.resolve({
          nextCursor: null,
          rows: {
            waitedItems: [],
            listItems: [{ id: 'lcd', name: 'LCD', onHand: 1 }],
            itemReorders: [
              {
                itemId: 'lcd',
                qty: 12,
                set: null,
                upTo: 13,
                coming: 0,
                drafted: 0,
                packSize: null,
                daysLeft: 10,
                arrival: { days: 14 },
                source,
              },
            ],
            reorderSources: [{ sources: [] }],
          }[name],
        }),
    }) as unknown as Parameters<typeof restockNeeds>[0];
  const purchasing = {
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
  } as unknown as Parameters<typeof restockNeeds>[1];

  test('asks the store for what lies still and the supplier for the rest; a tap turns it back', async () => {
    const needs = await restockNeeds(
      inventory(() => Promise.resolve({ kind: 'listed', res: at(store('A', 8)) })),
      purchasing,
    );
    const plan = arrangeRestock(needs);
    expect(plan.asks).toMatchObject([
      { storeId: 'A', lines: [{ qty: 8, idle: true, swap: 'Pesan semua (12) ke Mitra' }] },
    ]);
    expect(plan.groups).toMatchObject([
      { supplierId: 's', lines: [{ qty: 4, note: '8 lagi diminta dari Toko A.' }] },
    ]);

    const back = arrangeRestock(needs, { ...NO_EDITS, swapped: new Set(['lcd']) });
    expect(back.asks).toEqual([]);
    expect(back.groups).toMatchObject([
      { supplierId: 's', lines: [{ qty: 12, swap: 'Minta 8 dari Toko A' }] },
    ]);
  });

  test('once the supplier’s share is saved, the rest stays with the store asked', async () => {
    const needs = await restockNeeds(
      inventory(() => Promise.resolve({ kind: 'listed', res: at(store('A', 8)) })),
      purchasing,
    );
    // The draft for 4 is saved and asking the store for 8 failed.
    const plan = arrangeRestock(needs, { ...NO_EDITS, saved: new Set(['s:lcd']) });
    expect(plan.groups).toEqual([]);
    expect(plan.asks).toMatchObject([{ storeId: 'A', lines: [{ qty: 8 }] }]);
    expect(plan.asks[0]!.lines[0]).not.toHaveProperty('swap');
  });

  test('a count set back to what the plan offered is no change', async () => {
    const needs = await restockNeeds(
      inventory(() => Promise.resolve({ kind: 'offline' })),
      purchasing,
    );
    const typed = withCount(needs, NO_EDITS, 's:lcd', 5);
    expect(arrangeRestock(needs, typed).groups).toMatchObject([{ lines: [{ qty: 5 }] }]);
    expect(restockChanged(typed)).toBe(true);
    expect(restockChanged(withCount(needs, typed, 's:lcd', 12))).toBe(false);
  });

  test('offline, or for someone who may not ask stores, the parts are simply ordered', async () => {
    const all = { groups: [{ supplierId: 's', lines: [{ qty: 12 }] }], asks: [] };
    const offline = inventory(() => Promise.resolve({ kind: 'offline' }));
    expect(arrangeRestock(await restockNeeds(offline, purchasing))).toMatchObject(all);
    const broken = inventory(() => Promise.reject(new Error('gone')));
    expect(arrangeRestock(await restockNeeds(broken, purchasing))).toMatchObject(all);
    let read = 0;
    const barred = inventory(() => Promise.resolve({ kind: 'listed', read: (read += 1) }), false);
    expect(arrangeRestock(await restockNeeds(barred, purchasing))).toMatchObject(all);
    expect(read).toBe(0);
  });

  test('someone who may not ask the Gudang chooses a supplier for its parts', async () => {
    const suppliers = [{ id: 's2', name: 'Bintang', phone: null }];
    const needs = await restockNeeds(
      inventory(() => Promise.resolve({ kind: 'offline' }), false, {
        kind: 'store',
        id: 'g',
        name: 'Gudang Jakarta',
        pinned: false,
      }),
      {
        query: (name: string) =>
          Promise.resolve({ rows: name === 'listSuppliers' ? suppliers : [], nextCursor: null }),
      } as unknown as Parameters<typeof restockNeeds>[1],
    );
    const plan = arrangeRestock(needs);
    expect(plan).toMatchObject({ groups: [], asks: [] });
    expect(plan.unknown[0]).toMatchObject({
      qty: 12,
      note: 'Biasanya diminta dari Gudang Jakarta. Pilih supplier jika ingin memesan.',
    });
    const chosen = arrangeRestock(needs, { ...NO_EDITS, suppliers: new Map([['lcd', 's2']]) });
    expect(chosen.unknown).toEqual([]);
    expect(chosen.groups).toMatchObject([
      { supplierName: 'Bintang', lines: [{ qty: 12, chosen: true }] },
    ]);
  });

  test('a count typed is saved, a line left out is not, and a store is asked for no more than it has', async () => {
    const needs = await restockNeeds(
      inventory(() => Promise.resolve({ kind: 'listed', res: at(store('A', 8)) })),
      purchasing,
    );
    const plan = arrangeRestock(needs, {
      ...NO_EDITS,
      counts: new Map([
        ['A:lcd', 50],
        ['s:lcd', 2],
      ]),
    });
    expect(plan.asks[0]?.lines[0]?.qty).toBe(8);
    expect(plan.groups[0]?.lines[0]?.qty).toBe(2);
    const left = arrangeRestock(needs, { ...NO_EDITS, left: new Set(['s:lcd']) });
    // Still on the form to take back in, but not saved.
    expect(left.groups[0]?.lines[0]?.left).toBe(true);
    expect(restockWork(left).groups).toEqual([]);
    expect(restockWork(left).asks).toHaveLength(1);
  });
});
