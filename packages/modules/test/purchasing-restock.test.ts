// "Buat pesanan dari Perlu dipesan": the parts go onto a draft already started for their supplier
// (or a new one), and the parts a store sends are asked of it in one Permintaan barang each.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };

import type { OrderDetailRow } from '../src/purchasing/queries.js';
import { MAX_ORDER_LINES } from '../src/purchasing/constants.js';
import {
  mergeLines,
  restockGroupCaption,
  restockSaveLabel,
  saveRestock,
  sendRestockAsks,
} from '../src/purchasing/restock-form.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import type { PurchasingRuntime } from '../src/purchasing/runtime.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function addItem(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
      itemId: string;
    }
  ).itemId;
}

async function addSupplier(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.purchasing('addSupplier', { name, phone: null, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

async function orderFrom(
  h: RepairHarness,
  supplierId: string,
  lines: readonly { itemId: string; qty: number }[],
  place: boolean,
): Promise<string> {
  h.advance(60_000);
  return (
    (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines, place },
      h.storeOwnerId,
    )) as { orderId: string }
  ).orderId;
}

describe('asking the Gudang in the same step', () => {
  test('one request per store, split where it holds more than a request may', async () => {
    const sent: { fromStoreId: string; lines: readonly unknown[] }[] = [];
    const inventory = {
      run: (_name: string, input: { fromStoreId: string; lines: readonly unknown[] }) => {
        sent.push(input);
        return Promise.resolve({ requestId: 'r' });
      },
    } as never;
    const line = (n: number) => ({
      itemId: `p${String(n)}`,
      name: 'LCD',
      qty: 2,
      onHand: 0,
      coming: 0,
      waiting: [],
    });
    const many = Array.from({ length: 201 }, (_, n) => line(n));
    expect(
      await sendRestockAsks(inventory, [
        { storeId: 'gudang', storeName: 'Gudang Jakarta', lines: many },
        { storeId: 'jpr', storeName: 'Toko Jayapura', lines: [line(1)] },
      ]),
    ).toBe('3 permintaan barang dikirim.');
    expect(sent.map((one) => [one.fromStoreId, one.lines.length])).toEqual([
      ['gudang', 200],
      ['gudang', 1],
      ['jpr', 1],
    ]);
    expect(await sendRestockAsks(inventory, [])).toBeNull();
  });

  test('the button says what saving does', () => {
    const group = { supplierId: 's', supplierName: 'Sumber Jaya', lines: [], draft: null };
    const ask = { storeId: 'g', storeName: 'Gudang Jakarta', lines: [] };
    expect(restockSaveLabel({ groups: [group], asks: [], unknown: [] })).toBe(
      'Buat 1 draf pesanan',
    );
    expect(restockSaveLabel({ groups: [], asks: [ask], unknown: [] })).toBe(
      'Kirim 1 permintaan barang',
    );
    expect(restockSaveLabel({ groups: [group], asks: [ask], unknown: [] })).toBe(
      'Buat pesanan dan permintaan',
    );
  });
});

describe('adding to a draft already started', () => {
  test('says when other drafts to the same supplier wait in Belanja', () => {
    const group = { supplierId: 's', supplierName: 'Sumber Jaya', lines: [] };
    expect(restockGroupCaption({ ...group, draft: null })).toBeNull();
    expect(
      restockGroupCaption({ ...group, draft: { orderId: 'o', orderNumber: 'PO-2', others: 0 } }),
    ).toBe('Masuk ke draf PO-2');
    // Each fact is kept whole on one line (no-break spaces, word joiners), so compare plain text.
    expect(
      restockGroupCaption({
        ...group,
        draft: { orderId: 'o', orderNumber: 'PO-2', others: 1 },
      })
        ?.replaceAll('\u2060', '')
        .replaceAll('\u00A0', ' '),
    ).toBe('Masuk ke draf PO-2 · 1 draf lain ke supplier ini di Belanja');
  });

  test('a part it has gets more; the others go after it', () => {
    expect(
      mergeLines(
        [
          { itemId: 'a', qty: 2 },
          { itemId: 'b', qty: 1 },
        ],
        [
          { itemId: 'b', qty: 3 },
          { itemId: 'c', qty: 5 },
        ],
      ),
    ).toEqual({
      lines: [
        { itemId: 'a', qty: 2 },
        { itemId: 'b', qty: 4 },
        { itemId: 'c', qty: 5 },
      ],
      rest: [],
      removed: 0,
    });
  });

  test('a part archived since is taken off; what a full draft has no room for is left over', () => {
    const full = Array.from({ length: MAX_ORDER_LINES }, (_, index) => ({
      itemId: `p${String(index)}`,
      qty: 1,
    }));
    const merged = mergeLines(
      full,
      [
        { itemId: 'p1', qty: 2 },
        { itemId: 'x', qty: 3 },
        { itemId: 'y', qty: 4 },
      ],
      new Set(['p0']),
    );
    expect(merged.removed).toBe(1);
    expect(merged.lines).toHaveLength(MAX_ORDER_LINES);
    expect(merged.lines.find((line) => line.itemId === 'p0')).toBeUndefined();
    expect(merged.lines.find((line) => line.itemId === 'p1')?.qty).toBe(3);
    expect(merged.lines.at(-1)).toEqual({ itemId: 'x', qty: 3 });
    expect(merged.rest).toEqual([{ itemId: 'y', qty: 4 }]);
  });

  test('a draft holding a part archived since still takes the restock, and says so', async () => {
    const h = await openRepairHarness(7803);
    open.push(h);
    const lcd = await addItem(h, 'LCD Redmi Note 10');
    const old = await addItem(h, 'LCD Redmi Note 8');
    const battery = await addItem(h, 'Baterai Redmi Note 10');
    const supplier = await addSupplier(h, 'Sumber Jaya');
    const orderId = await orderFrom(
      h,
      supplier,
      [
        { itemId: lcd, qty: 1 },
        { itemId: old, qty: 2 },
      ],
      false,
    );
    await h.runInventory(
      'editItem',
      { itemId: old, name: 'LCD Redmi Note 8', code: null, fits: [], archived: true },
      h.storeOwnerId,
    );
    const runtime = {
      run: (command: string, input: unknown) =>
        h.purchasing(command as never, input as never, h.storeOwnerId),
      query: (name: string, input: unknown) =>
        h.purchasingQuery(name as never, input as never, h.storeOwnerId),
    } as unknown as Pick<PurchasingRuntime, 'run' | 'query'>;
    const done = await saveRestock(runtime, [
      {
        supplierId: supplier,
        supplierName: 'Sumber Jaya',
        draft: { orderId, orderNumber: 'PO-1', others: 0 },
        lines: [
          { itemId: lcd, name: 'LCD Redmi Note 10', qty: 2, onHand: 0, coming: 1, waiting: [] },
          {
            itemId: battery,
            name: 'Baterai Redmi Note 10',
            qty: 3,
            onHand: 0,
            coming: 0,
            waiting: [],
          },
        ],
      },
    ]);
    expect(done).toBe('1 draf pesanan disimpan. 1 barang yang sudah diarsipkan dihapus dari draf.');
    const order = (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
      .rows[0] as OrderDetailRow;
    expect(order.lines.map((line) => [line.itemId, line.qty])).toEqual([
      [lcd, 3],
      [battery, 3],
    ]);
  });
});
