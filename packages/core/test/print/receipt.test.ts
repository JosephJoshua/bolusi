// The thermal receipt: one layout of fixed-width rows, as ESC/POS bytes and as HTML.
import { describe, expect, test } from 'vitest';

import {
  RECEIPT_COLUMNS,
  receiptRows,
  renderEscPos,
  renderReceiptHtml,
  type ReceiptDocument,
} from '../../src/print/index.js';

const doc: ReceiptDocument = {
  jobName: 'Struk J-K7Q-0042',
  header: {
    name: 'Toko Sorong Kota',
    lines: ['Jl. Ahmad Yani 12, Sorong', '0812 3456 7890'],
    logo: null,
  },
  meta: [
    { label: 'Tanggal', value: '9 Des 2026 19.53' },
    { label: 'Kasir', value: 'Siti Rahayu' },
  ],
  items: [
    {
      name: 'Tempered glass 9D Samsung Galaxy A14',
      detail: '2 x Rp 380.000',
      amount: 'Rp 760.000',
    },
  ],
  totals: [
    { label: 'Total', amount: 'Rp 760.000', strong: true },
    { label: 'Tunai', amount: 'Rp 800.000' },
    { label: 'Kembalian', amount: 'Rp 40.000' },
  ],
  footer: ['Terima kasih.'],
};

describe('receiptRows', () => {
  test.each([58, 80] as const)('every text row is exactly the roll width at %i mm', (width) => {
    const rows = receiptRows(doc, width);
    for (const row of rows) {
      if (row.kind === 'text') expect(row.text).toHaveLength(RECEIPT_COLUMNS[width]);
    }
    const lines = rows.flatMap((row) => (row.kind === 'text' ? [row.text] : []));
    expect(lines.find((l) => l.startsWith('Total'))?.endsWith('Rp 760.000')).toBe(true);
  });

  test("the shop's name leads, bold and double height", () => {
    const first = receiptRows(doc, 58)[0];
    expect(first).toEqual({
      kind: 'text',
      text: '        Toko Sorong Kota        ',
      bold: true,
      tall: true,
    });
  });

  test("a shop's name too long for one line goes on two, never cut", () => {
    const rows = receiptRows(
      { ...doc, header: { ...doc.header, name: 'Bolusi Servis dan Aksesoris HP Klasaman' } },
      58,
    );
    expect(rows.slice(0, 2)).toEqual([
      { kind: 'text', text: ' Bolusi Servis dan Aksesoris HP ', bold: true, tall: true },
      { kind: 'text', text: '            Klasaman            ', bold: true, tall: true },
    ]);
  });

  test('a count too long to sit beside its amount keeps its indent on its own line', () => {
    const rows = receiptRows(
      {
        ...doc,
        items: [
          { name: 'LCD iPhone 15 Pro Max', detail: '3 x Rp 12.500.000', amount: 'Rp 37.500.000' },
        ],
      },
      58,
    );
    const lines = rows.flatMap((row) => (row.kind === 'text' ? [row.text] : []));
    const at = lines.indexOf('LCD iPhone 15 Pro Max'.padEnd(32));
    expect(lines.slice(at + 1, at + 3)).toEqual([
      '  3 x Rp 12.500.000             ',
      '                   Rp 37.500.000',
    ]);
  });

  test('a long name wraps and the amount stays on the right', () => {
    const lines = receiptRows(doc, 58).flatMap((row) => (row.kind === 'text' ? [row.text] : []));
    expect(lines).toContain('Tempered glass 9D Samsung Galaxy');
    expect(lines).toContain('A14                             ');
    expect(lines).toContain('  2 x Rp 380.000      Rp 760.000');
  });

  test('a value too long for its line goes under its label, right-aligned', () => {
    const rows = receiptRows(
      { ...doc, meta: [{ label: 'Pelanggan', value: 'Bapak Yohanis Mandacan dari Aimas' }] },
      58,
    );
    const lines = rows.flatMap((row) => (row.kind === 'text' ? [row.text] : []));
    const at = lines.indexOf('Pelanggan'.padEnd(32));
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe('     Bapak Yohanis Mandacan dari');
    expect(lines[at + 2]).toBe('                           Aimas');
  });
});

describe('renderEscPos', () => {
  test('resets, prints bold totals and ends with a cut', () => {
    const bytes = renderEscPos(doc, 58);
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...bytes.slice(-3)]).toEqual([0x1d, 0x56, 0x01]);
    const ascii = String.fromCharCode(...bytes);
    expect(ascii).toContain('\x1bE\x01Total');
    expect(ascii).toContain('\x1d!\x01');
    for (const byte of bytes) expect(byte).toBeLessThan(0x80);
  });

  test('a logo prints as a raster image no wider than the roll', () => {
    const mono = { width: 600, height: 2, dots: new Uint8Array(1200).fill(1) };
    const bytes = renderEscPos(
      { ...doc, header: { ...doc.header, logo: { dataUri: 'data:image/png;base64,AA==', mono } } },
      58,
    );
    const at = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76);
    expect([...bytes.slice(at, at + 8)]).toEqual([0x1d, 0x76, 0x30, 0, 48, 0, 2, 0]);
  });
});

describe('renderReceiptHtml', () => {
  test('is the same rows, escaped, on a page the width of the roll', () => {
    const html = renderReceiptHtml({ ...doc, footer: ['<b>Terima kasih</b>'] }, 80);
    expect(html).toMatch(/size: 80mm \d+mm;/);
    expect(html).toContain('&lt;b&gt;Terima kasih&lt;/b&gt;');
    expect(html).not.toContain('<b>Terima');
  });

  test('the logo shows as the picture, though a thermal printer without its dots prints none', () => {
    const logo = { dataUri: 'data:image/png;base64,AA==', mono: null };
    const branded = { ...doc, header: { ...doc.header, logo } };
    expect(renderReceiptHtml(branded, 58)).toContain('<img src="data:image/png;base64,AA=="');
    expect(renderEscPos(branded, 58)).toEqual(renderEscPos(doc, 58));
  });

  // Android's monospaced font is a hair over 0.6 em wide: the last figure was cut at the edge.
  test.each([
    [58, 32, 48],
    [80, 48, 72],
  ] as const)('a full row fits a %i mm roll with room to spare', (width, columns, printable) => {
    const size = Number(/font-size: ([\d.]+)mm/.exec(renderReceiptHtml(doc, width))![1]);
    expect(size * columns * 0.601).toBeLessThan(printable);
  });
});
