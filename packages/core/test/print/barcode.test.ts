import { describe, expect, test } from 'vitest';

import { barcodeBitmap, barcodeSvg, code128 } from '../../src/print/barcode.js';
import { receiptRows, renderEscPos, renderReceiptHtml } from '../../src/print/index.js';

/** Bar and space widths of a barcode, as a scanner measures them. */
function widths(modules: readonly boolean[]): string {
  const runs: number[] = [];
  modules.forEach((dark, at) => {
    if (dark === modules[at - 1]) runs[runs.length - 1]! += 1;
    else runs.push(1);
  });
  return runs.join('');
}

describe('code 128', () => {
  test('starts in set B, ends with the check symbol and the stop bars', () => {
    // "A" is value 33: 104 + 33 = 137, mod 103 = 34 ("B").
    expect(widths(code128('A')!)).toBe('211214' + '111323' + '131123' + '2331112');
  });

  test('every symbol is eleven modules, whatever it says', () => {
    const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
    expect(code128(all)).toHaveLength((all.length + 2) * 11 + 13);
    expect(code128('Struk é')).toBeNull();
    expect(code128('')).toBeNull();
  });

  test('a sale number fits the narrow roll with bars two dots wide and white beside them', () => {
    const bars = barcodeBitmap('J-K7Q-0042', 384, 64)!;
    expect(bars.width).toBe(code128('J-K7Q-0042')!.length * 2);
    expect(384 - bars.width).toBeGreaterThanOrEqual(2 * 10 * 2);
    // One dot a bar is more than a cheap scanner reads: nothing rather than that.
    expect(barcodeBitmap('J-K7Q-0042-J-K7Q-0042', 384, 64)).toBeNull();
    expect(barcodeSvg('J-K7Q-0042')).toContain('<path');
  });
});

test('a receipt ends with its number as a barcode, on the printer and on the page', () => {
  const doc = {
    jobName: 'Struk',
    header: { name: 'Toko', lines: [], logo: null },
    meta: [],
    items: [
      { name: 'LCD Vivo Y20', detail: '1 x Rp 350.000', amount: 'Rp 350.000', note: 'Garansi' },
    ],
    totals: [],
    footer: ['Terima kasih.'],
  };
  const withCode = { ...doc, barcode: 'J-K7Q-0042' };
  expect(receiptRows(withCode, 58).slice(-2)).toEqual([
    { kind: 'barcode', text: 'J-K7Q-0042' },
    expect.objectContaining({ text: '           J-K7Q-0042           ' }),
  ]);
  expect(receiptRows(doc, 58)).toContainEqual(
    expect.objectContaining({ text: '  Garansi'.padEnd(32) }),
  );
  expect(renderEscPos(withCode, 58).length).toBeGreaterThan(renderEscPos(doc, 58).length + 1_000);
  expect(renderReceiptHtml(withCode, 58)).toContain('class="barcode"');
  expect(renderReceiptHtml(doc, 58)).not.toContain('class="barcode"');
});
