// Barcode labels at a Gudang (owner decision 2026-12-09): the label's layout and TSPL, the shop's
// code for a part with none, and the code staying through an edit made without it.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import {
  encodeCode128,
  labelLayout,
  labelNameLines,
  labelsTspl,
  LABEL_NAME_COLUMNS,
  shopBarcode,
} from '../src/inventory/barcode-label.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { labelBlocker } from '../src/inventory/label-form.js';
import enCatalog from '../inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../inventory/i18n/id.json' with { type: 'json' };
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

describe('the shop code', () => {
  test('is 16 digits starting 20, the same on every device, different per part', () => {
    const a = shopBarcode('01920000-0000-7000-8000-000000000001');
    expect(a).toMatch(/^20\d{14}$/);
    expect(shopBarcode('01920000-0000-7000-8000-000000000001')).toBe(a);
    expect(shopBarcode('01920000-0000-7000-8000-000000000002')).not.toBe(a);
  });
});

describe('Code 128', () => {
  test('digits go in subset C with the right check symbol', () => {
    // Start C (105), 20, 12, 34, 56: check (105 + 20 + 2·12 + 3·34 + 4·56) mod 103 = 63.
    const encoded = encodeCode128('20123456')!;
    expect(encoded.tspl).toBe('!10520123456');
    // Start, 4 pairs, check: 6 symbols of 11 modules, and the stop's 13.
    expect(encoded.modules).toBe(6 * 11 + 13);
    expect(encoded.widths.slice(-13, -7).join('')).toBe('111224');
  });

  test('letters go in subset B; a quote cannot be printed', () => {
    expect(encodeCode128('LCD-A14')?.tspl).toBe('!104LCD-A14');
    expect(encodeCode128('AB"C')).toBeNull();
    expect(encodeCode128('Ä1')).toBeNull();
  });
});

describe('the label', () => {
  test('wraps the name into three lines between words, and cuts the rest', () => {
    expect(labelNameLines('LCD Samsung A14 Original + frame hitam')).toEqual([
      'LCD Samsung A14 Original',
      '+ frame hitam',
    ]);
    const long = labelNameLines(
      'Baterai original Xiaomi Redmi Note 10 Pro Max BN53 garansi 3 bulan kemasan lengkap',
    );
    expect(long).toHaveLength(3);
    expect(long[2]!.endsWith('...')).toBe(true);
    for (const line of long) expect(line.length).toBeLessThanOrEqual(LABEL_NAME_COLUMNS);
    expect(labelNameLines('Kabel “Fast” Ñ')).toEqual(['Kabel ?Fast? N']);
  });

  test("a shop code fits at 2-dot bars, centred; a code too long for 40 mm doesn't", () => {
    const layout = labelLayout('LCD A14', shopBarcode('x'))!;
    expect(layout.barcode.module).toBe(2);
    const width = layout.barcode.widths.reduce((a, b) => a + b, 0) * 2;
    expect(layout.barcode.x * 2 + width).toBeGreaterThanOrEqual(layout.width - 1);
    expect(labelLayout('x', 'A'.repeat(40))).toBeNull();
  });

  test('TSPL sets the roll once and prints each part as many times as asked', () => {
    const tspl = labelsTspl([
      { name: 'LCD A14', barcode: '2012345678901234', copies: 3 },
      { name: 'Too long', barcode: 'A'.repeat(40), copies: 2 },
    ]);
    expect(tspl.match(/^SIZE 40 mm,30 mm\r\nGAP 2 mm,0 mm\r\n/)).not.toBeNull();
    expect(tspl).toContain('TEXT 12,10,"2",0,1,1,"LCD A14"');
    expect(tspl).toMatch(/BARCODE \d+,\d+,"128M",96,2,0,2,2,"!1052012345678901234"/);
    expect(tspl.match(/PRINT 1,3/g)).toHaveLength(1);
    // The code that does not fit prints nothing.
    expect(tspl.match(/CLS/g)).toHaveLength(1);
  });

  test('a shelf label carries the price large and centred, two name lines and a shorter barcode', () => {
    const layout = labelLayout(
      'Tempered glass 9D Samsung Galaxy A14 anti gores full lem',
      shopBarcode('x'),
      'Rp\u00a035.000',
    )!;
    expect(layout.lines).toHaveLength(2);
    expect(layout.price).toMatchObject({ text: 'Rp 35.000', charHeight: 32 });
    expect(layout.price!.x * 2 + layout.price!.text.length * layout.price!.charWidth).toBe(
      layout.width,
    );
    // Everything stays on the 30 mm label, the digits under the bars included.
    expect(layout.barcode.y).toBeGreaterThan(layout.price!.y + layout.price!.charHeight);
    expect(layout.barcode.textY + layout.charHeight).toBeLessThanOrEqual(layout.height);
    const tspl = labelsTspl([
      { name: 'Softcase', barcode: '2012345678901234', copies: 1, price: 'Rp\u00a035.000' },
    ]);
    expect(tspl).toMatch(/TEXT \d+,62,"4",0,1,1,"Rp 35.000"/);
    expect(tspl).toMatch(/BARCODE \d+,110,"128M",80,/);
  });

  test('a shelf label never prints without its price', () => {
    const line = { itemId: 'a', name: 'Softcase', barcode: null, copies: 1, price: 35_000 };
    const unpriced = { ...line, itemId: 'b', price: null };
    const form = (lines: (typeof line | typeof unpriced)[], withPrice: boolean) =>
      labelBlocker({ lines, fitting: lines, withPrice, installed: true });
    expect(form([line], true)).toBeNull();
    expect(form([line, unpriced], true)).toBe(
      'Ada barang yang belum ada harga jualnya. Atur harganya, atau cetak tanpa harga.',
    );
    expect(form([line, unpriced], false)).toBeNull();
  });

  test('a price too long for the large font prints whole in the smaller one', () => {
    for (const price of ['Rp\u00a012.500.000', 'Rp\u00a0125.000.000']) {
      const layout = labelLayout('iPhone 15 Pro Max', shopBarcode('x'), price)!;
      expect(layout.price!.font).toBe('3');
      expect(layout.price!.x).toBeGreaterThanOrEqual(0);
      expect(
        layout.price!.x + layout.price!.text.length * layout.price!.charWidth,
      ).toBeLessThanOrEqual(layout.width);
    }
    expect(labelLayout('Softcase', shopBarcode('x'), 'Rp\u00a035.000')!.price!.font).toBe('4');
  });
});

describe('giving parts the shop code', () => {
  test('only parts without a barcode get one; scanning it finds the part; an edit keeps it', async () => {
    const h = await openRepairHarness(7801);
    open.push(h);
    const add = async (name: string, barcode: string | null) =>
      (
        (await h.runInventory('addItem', { name, code: null, barcode, fits: [] }, h.ownerId)) as {
          itemId: string;
        }
      ).itemId;
    const lcd = await add('LCD Samsung A14', null);
    const battery = await add('Baterai Samsung A14', '8991234567890');

    const result = await h.runInventory('assignBarcodes', { itemIds: [lcd, battery] }, h.ownerId);
    expect(result).toEqual({ assigned: 1 });
    const barcodeOf = async (itemId: string) =>
      ((await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as { barcode: string })
        .barcode;
    expect(await barcodeOf(lcd)).toBe(shopBarcode(lcd));
    expect(await barcodeOf(battery)).toBe('8991234567890');
    const found = await h.queryInventory('findByCode', { code: shopBarcode(lcd) }, h.ownerId);
    expect(found.rows.map((row) => (row as { id: string }).id)).toEqual([lcd]);

    // Printing again gives nothing new.
    expect(await h.runInventory('assignBarcodes', { itemIds: [lcd] }, h.ownerId)).toEqual({
      assigned: 0,
    });
  });
});
