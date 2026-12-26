import { describe, expect, it } from 'vitest';

import {
  clearBlock,
  copyBlock,
  headingMap,
  parseClipboardTable,
  pasteBlock,
  toClipboardTable,
  withTrailingRow,
  type GridRow,
} from './grid-model.js';

const COLUMNS = [
  { id: 'q', label: 'Kualitas' },
  { id: 'hp', label: 'HP', aliases: ['Tipe HP'] },
  { id: 'name', label: 'Nama', readOnly: false },
  { id: 'stock', label: 'Stok' },
];
let next = 0;
const newRow = (): GridRow => ({ id: `n${String((next += 1))}`, cells: {} });
const row = (cells: Record<string, string>): GridRow => ({ id: `r${String((next += 1))}`, cells });
const at = (r: number, c: number) => ({ anchor: { row: r, col: c }, focus: { row: r, col: c } });

describe('parseClipboardTable', () => {
  it('reads tabs and lines as Excel writes them, without an extra row for the last line break', () => {
    expect(parseClipboardTable('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseClipboardTable('one')).toEqual([['one']]);
  });

  it('keeps quoted cells whole: tabs, line breaks and doubled quotes inside', () => {
    expect(parseClipboardTable('"LCD\t""A14"""\tx\n"two\nlines"\ty')).toEqual([
      ['LCD\t"A14"', 'x'],
      ['two\nlines', 'y'],
    ]);
  });

  it('keeps empty cells and a quote in the middle of a cell as typed', () => {
    expect(parseClipboardTable('a\t\tc\n5" kabel\t')).toEqual([
      ['a', '', 'c'],
      ['5" kabel', ''],
    ]);
  });

  it('round-trips what it copies', () => {
    const block = [
      ['LCD "A14"', 'a\tb'],
      ['x\ny', ''],
    ];
    expect(parseClipboardTable(toClipboardTable(block))).toEqual(block);
  });
});

describe('headingMap', () => {
  it('maps a heading row by column name or alias, whatever its case or order', () => {
    expect(
      headingMap(
        [
          ['stok', 'Tipe HP (opsional)', 'Catatan'],
          ['1', 'A14', 'x'],
        ],
        COLUMNS,
      ),
    ).toEqual(['stock', 'hp', null]);
    expect(
      headingMap(
        [
          ['stok', 'Tipe HP (opsional)', ''],
          ['1', 'A14', ''],
        ],
        COLUMNS,
      ),
    ).toEqual(['stock', 'hp', null]);
  });

  it('is not a heading row when fewer than two cells name columns, or with nothing under it', () => {
    expect(
      headingMap(
        [
          ['Stok', 'A14'],
          ['1', 'x'],
        ],
        COLUMNS,
      ),
    ).toBeNull();
    expect(headingMap([['Stok', 'HP']], COLUMNS)).toBeNull();
  });
});

describe('a pasted sheet with columns this one has not', () => {
  it('fills the known columns, leaves the others out and names them', () => {
    const result = pasteBlock({
      rows: [row({})],
      columns: COLUMNS,
      selection: at(0, 0),
      block: [
        ['Nama', 'Harga', 'Stok'],
        ['Lem B7000', '15000', '4'],
      ],
      newRow,
    })!;
    expect(result.rows.map((r) => r.cells)).toEqual([{ name: 'Lem B7000', stock: '4' }]);
    expect(result.ignored).toEqual(['Harga']);
  });

  it('is still a row of items when a cell is a number', () => {
    expect(
      headingMap(
        [
          ['Nama', 'HP', '4'],
          ['x', 'y', '5'],
        ],
        COLUMNS,
      ),
    ).toBeNull();
  });
});

describe('pasteBlock', () => {
  it('lands a block at the selected cell, adding rows and dropping columns past the last', () => {
    const rows = [row({}), row({})];
    const result = pasteBlock({
      rows,
      columns: COLUMNS,
      selection: at(1, 2),
      block: [
        ['n1', '3', 'extra'],
        ['n2', '4', 'extra'],
      ],
      newRow,
    })!;
    expect(result.rows.map((r) => r.cells)).toEqual([
      {},
      { name: 'n1', stock: '3' },
      { name: 'n2', stock: '4' },
    ]);
    expect(result.range).toEqual({ anchor: { row: 1, col: 2 }, focus: { row: 2, col: 3 } });
  });

  it('maps a pasted heading row by name, from the selected row', () => {
    const result = pasteBlock({
      rows: [row({})],
      columns: COLUMNS,
      selection: at(0, 3),
      block: [
        ['HP', 'Kualitas'],
        ['A14', 'Original'],
      ],
      newRow,
    })!;
    expect(result.rows.map((r) => r.cells)).toEqual([{ hp: 'A14', q: 'Original' }]);
  });

  it('fills a selected block with one pasted value, skipping read-only columns', () => {
    const columns = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B', readOnly: true },
    ];
    const result = pasteBlock({
      rows: [row({}), row({})],
      columns,
      selection: { anchor: { row: 0, col: 0 }, focus: { row: 1, col: 1 } },
      block: [['x']],
      newRow,
    })!;
    expect(result.rows.map((r) => r.cells)).toEqual([{ a: 'x' }, { a: 'x' }]);
  });
});

describe('copy and clear', () => {
  const rows = [row({ q: 'OEM', hp: 'A14' }), row({ q: 'KW', stock: '2' })];
  const all = { top: 0, left: 0, bottom: 1, right: 1 };

  it('copies the selected block row by row', () => {
    expect(copyBlock(rows, COLUMNS, all)).toEqual([
      ['OEM', 'A14'],
      ['KW', ''],
    ]);
  });

  it('clears only the selected block', () => {
    expect(clearBlock(rows, COLUMNS, all).map((r) => r.cells)).toEqual([
      { q: '', hp: '' },
      { q: '', hp: '', stock: '2' },
    ]);
  });
});

describe('withTrailingRow', () => {
  it('keeps exactly one empty row at the end', () => {
    const filled = row({ q: 'OEM' });
    const spare = row({ q: ' ' });
    expect(withTrailingRow([filled, spare, row({})], newRow)).toEqual([filled, spare]);
    const result = withTrailingRow([filled], newRow);
    expect(result).toHaveLength(2);
    expect(result[1]!.cells).toEqual({});
  });
});

describe('pasting into set rows by name', () => {
  const PRICES = [
    { id: 'name', label: 'Nama', readOnly: true },
    { id: 'umum', label: 'Harga Umum', aliases: ['Umum'] },
    { id: 'agen', label: 'Harga Agen', aliases: ['Agen'] },
  ];
  const rows = [
    row({ name: 'LCD A03', umum: '1' }),
    row({ name: 'Baterai A03' }),
    row({ name: 'Kabel' }),
    row({ name: 'Kabel' }),
  ];
  const paste = (block: string[][], selection = at(0, 0)) =>
    pasteBlock({
      rows,
      columns: PRICES,
      selection,
      block,
      match: {
        column: 'name',
        names: (r) => [r.cells['name'] ?? ''],
        same: (value) => value.replace(/\./g, ''),
      },
    })!;

  it('puts each named line on its row, whatever the order, and says which names it left out', () => {
    const result = paste([
      ['Agen', 'Nama', 'Merek'],
      ['20', 'baterai a03', 'x'],
      ['10', 'LCD A03', 'x'],
      ['5', 'Tidak ada', 'x'],
      ['6', 'Kabel', 'x'],
    ]);
    expect(result.rows.map((r) => r.cells['agen'])).toEqual(['10', '20', undefined, undefined]);
    expect(result.rows[0]!.cells).toEqual({ name: 'LCD A03', umum: '1', agen: '10' });
    expect(result.ignored).toEqual(['Merek']);
    // Two rows are called Kabel: neither is guessed at.
    expect(result.unmatched).toEqual(['Tidak ada', 'Kabel']);
  });

  it('leaves out a name that came twice with different prices, and a blank changes nothing', () => {
    const result = paste([
      ['Nama', 'Umum', 'Agen'],
      ['Baterai A03', '20', '15'],
      ['LCD A03', '', '9'],
      ['Baterai A03', '30', '15'],
      ['LCD A03', '', '9'],
    ]);
    expect(result.repeated).toEqual(['Baterai A03']);
    expect(result.rows.map((r) => r.cells['umum'])).toEqual(['1', undefined, undefined, undefined]);
    expect(result.rows[0]!.cells['agen']).toBe('9');
    expect(result.unmatched).toEqual([]);
  });

  it('matches without headings when the block starts on the names', () => {
    const result = paste([['Baterai A03', '20']]);
    expect(result.rows.map((r) => r.cells['umum'])).toEqual(['1', '20', undefined, undefined]);
  });

  it('pastes plain prices downward and adds no row past the last', () => {
    const result = paste([['7'], ['8'], ['9']], at(2, 1));
    expect(result.rows).toHaveLength(4);
    expect(result.rows.map((r) => r.cells['umum'])).toEqual(['1', undefined, '7', '8']);
  });

  it('tells items apart by brackets and signs, never landing a price on another item', () => {
    const parts = [
      { id: 'name', label: 'Nama', readOnly: true },
      { id: 'umum', label: 'Harga Umum' },
    ];
    const names = ['LCD A3s (Ori)', 'LCD A3s (KW)', 'LCD Note 10'];
    const result = pasteBlock({
      rows: names.map((name) => row({ name })),
      columns: parts,
      selection: at(0, 1),
      block: [
        ['Nama', 'Harga Umum'],
        ['lcd  a3s (kw)', '150.000'],
        ['LCD A3s (Ori)', '300.000'],
        ['LCD Note 10+', '900.000'],
      ],
      match: { column: 'name', names: (r) => [r.cells['name'] ?? ''] },
    })!;
    expect(result.rows.map((r) => r.cells['umum'])).toEqual(['300.000', '150.000', undefined]);
    expect(result.unmatched).toEqual(['LCD Note 10+']);
  });

  it('takes one price written two ways as the same', () => {
    const result = paste([
      ['Nama', 'Umum'],
      ['LCD A03', '25.000'],
      ['LCD A03', '25000'],
    ]);
    expect(result.repeated).toEqual([]);
    expect(result.rows[0]!.cells['umum']).toBe('25000');
  });

  it('matches names without headings from a price cell too, in the column selected', () => {
    const list = [
      ['Baterai A03', '20.000'],
      ['LCD A03', '300.000'],
      ['Barang lain', '5.000'],
    ];
    const umum = paste(list, at(0, 1));
    expect(umum.rows.map((r) => r.cells['umum'])).toEqual([
      '300.000',
      '20.000',
      undefined,
      undefined,
    ]);
    expect(umum.rows.every((r) => r.cells['agen'] === undefined)).toBe(true);
    expect(umum.unmatched).toEqual(['Barang lain']);
    expect(paste(list, at(0, 2)).rows[0]!.cells).toEqual({
      name: 'LCD A03',
      umum: '1',
      agen: '300.000',
    });
  });

  it('places nothing when a heading is not known or several prices have none', () => {
    const headed = paste(
      [
        ['Nama', 'Harga ecer'],
        ['Baterai A03', '20.000'],
      ],
      at(0, 1),
    );
    expect(headed).toMatchObject({ needsHeadings: true, ignored: ['Harga ecer'] });
    expect(headed.rows).toBe(rows);
    const two = paste([['Baterai A03', '20.000', '18.000']], at(0, 1));
    expect(two).toMatchObject({ needsHeadings: true, ignored: [] });
    expect(two.rows).toBe(rows);
    // With both columns selected, each price has its place.
    const both = paste([['Baterai A03', '20.000', '18.000']], {
      anchor: { row: 0, col: 1 },
      focus: { row: 0, col: 2 },
    });
    expect(both.rows[1]!.cells).toEqual({ name: 'Baterai A03', umum: '20.000', agen: '18.000' });
  });

  it('puts a block copied from the sheet back where it was, past the column that is only read', () => {
    const result = pasteBlock({
      rows,
      columns: [PRICES[0]!, { id: 'cost', label: 'Modal', readOnly: true }, ...PRICES.slice(1)],
      selection: at(0, 0),
      block: [['Baterai A03', '9.000', '20.000', '18.000']],
      match: { column: 'name', names: (r) => [r.cells['name'] ?? ''] },
    })!;
    expect(result.rows[1]!.cells).toEqual({ name: 'Baterai A03', umum: '20.000', agen: '18.000' });
  });
});
