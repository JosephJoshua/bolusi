// A photographed count sheet put on the opname's parts: by the printed row number, checked against
// the printed name; a row whose number moved goes by its name; anything doubtful is left for the
// person, and only settled rows are saved.
import type { CountSheetLine, ReadCountSheetRes } from '@bolusi/schemas';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import type { OpnameSheetLine } from '../src/inventory/opname/queries.js';
import { matchSheetScan, sheetScanCounts } from '../src/inventory/opname/sheet-scan.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

function part(itemId: string, name: string, categoryId: string | null = 'lcd'): OpnameSheetLine {
  return {
    itemId,
    name,
    code: null,
    barcode: null,
    categoryId,
    archived: false,
    createdAt: 0,
    counted: null,
    countedRusak: null,
    countedBy: null,
    countedByName: null,
    countedAt: null,
    recount: false,
    awaits: { stock: null, rusak: null },
    recountFrom: null,
    undecided: 0,
  };
}

const CATEGORIES = [
  { id: 'bat', name: 'Baterai' },
  { id: 'lcd', name: 'LCD' },
];
// Printed in sheet order: Baterai first, then LCD.
const LINES = [
  part('a55', 'Baterai Samsung A55', 'bat'),
  part('ip11', 'LCD iPhone 11'),
  part('rn13', 'LCD Redmi Note 13'),
];
const OPNAME = { opnameNumber: 'OP-W4M-0003' };

function line(row: number, name: string, count: number | null, over: Partial<CountSheetLine> = {}) {
  return { row, name, count, damaged: null, sure: true, top: row * 100, ...over };
}

function page(
  lines: CountSheetLine[],
  reference: string | null = 'OP-W4M-0003',
  repeatedRows: number[] = [],
) {
  return { reading: { reference, lines }, repeatedRows } satisfies ReadCountSheetRes;
}

const countsOf = (...of: Parameters<typeof sheetScanCounts>) => sheetScanCounts(...of).counts;

describe('a photographed count sheet', () => {
  test('rows go on the part the sheet numbered so, and a clear sheet saves as read', () => {
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(1, 'Baterai Samsung A55', 4), line(2, 'LCD iPhone 11', 2, { damaged: 1 })])],
      5,
    );
    expect(scan.rows.map((r) => [r.row, r.itemId, r.issue, r.moved])).toStrictEqual([
      [1, 'a55', null, false],
      [2, 'ip11', null, false],
    ]);
    expect(countsOf(scan, new Map())).toStrictEqual([
      { itemId: 'a55', counted: 4, rusak: false },
      { itemId: 'ip11', counted: 2, rusak: false },
      { itemId: 'ip11', counted: 1, rusak: true },
    ]);
  });

  test('a row whose number now belongs to another part goes by its printed name', () => {
    // Printed before "Baterai Samsung A55" was added: LCD iPhone 11 was row 1 then.
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(1, 'LCD iPhone 11', 3)])],
      5,
    );
    expect(scan.rows[0]).toMatchObject({ itemId: 'ip11', moved: true, issue: null });
    const nowhere = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(9, 'Kamera Oppo A5', 3)])],
      5,
    );
    expect(nowhere.rows[0]).toMatchObject({ itemId: null, issue: 'noPart' });
    expect(countsOf(nowhere, new Map())).toStrictEqual([]);
  });

  test('a name that is not plainly the part is marked for the person, whatever the number', () => {
    // Printed before the A14 was archived and "LCD iPhone 11 Pro" added in its place.
    const lines = [part('a15', 'LCD Samsung A15'), part('pro', 'LCD iPhone 11 Pro')];
    const scan = matchSheetScan(
      OPNAME,
      lines,
      CATEGORIES,
      [page([line(1, 'LCD Samsung A14', 4), line(2, 'LCD iPhone 11', 2), line(2, '', 1)])],
      5,
    );
    expect(scan.rows.map((r) => [r.itemId, r.issue])).toStrictEqual([
      [null, 'noPart'],
      ['pro', 'name'],
      ['pro', 'name'],
    ]);
    expect(countsOf(scan, new Map())).toStrictEqual([]);
    expect(countsOf(scan, new Map([['0.1', { count: 2, damaged: null }]]))).toStrictEqual([
      { itemId: 'pro', counted: 2, rusak: false },
    ]);
  });

  test('two parts of one name are told apart by the number, or else marked', () => {
    const lines = [part('one', 'Kabel data'), part('two', 'Kabel data')];
    const [numbered, moved] = [2, 7].map(
      (row) =>
        matchSheetScan(OPNAME, lines, CATEGORIES, [page([line(row, 'kabel  data', 3)])], 5).rows[0],
    );
    expect(numbered).toMatchObject({ itemId: 'two', issue: null });
    expect(moved).toMatchObject({ issue: 'name' });
  });

  test('an unclear row is left to count again unless the person types what it says', () => {
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 7, { sure: false }), line(3, 'LCD Redmi Note 13', 5)])],
      5,
    );
    expect(scan.rows[0]!.issue).toBe('unclear');
    expect(countsOf(scan, new Map())).toStrictEqual([{ itemId: 'rn13', counted: 5, rusak: false }]);
    expect(countsOf(scan, new Map([['0.0', { count: 1, damaged: null }]]))).toContainEqual({
      itemId: 'ip11',
      counted: 1,
      rusak: false,
    });
  });

  test('a row number read twice is taken by neither, and another opname’s sheet is refused', () => {
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [
        page([line(2, 'LCD iPhone 11', 7), line(2, 'LCD iPhone 11', 1)], 'OP-W4M-0003', [2]),
        page([line(1, 'Baterai Samsung A55', 9)], 'OP-W4M-0001'),
      ],
      5,
    );
    expect(scan.rows.map((r) => r.issue)).toStrictEqual(['repeated', 'repeated']);
    expect(scan.otherSheets).toStrictEqual([1]);
    expect(countsOf(scan, new Map([['0.0', { count: 7, damaged: null }]]))).toStrictEqual([]);
  });

  test('the same page taken twice counts once; two different counts for a part are asked', () => {
    const twice = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 2)]), page([line(2, 'LCD iPhone 11', 2)], 'op w4m 0003')],
      5,
    );
    expect(twice.rows).toHaveLength(1);
    const differ = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 2)]), page([line(2, 'LCD iPhone 11', 3)])],
      5,
    );
    expect(differ.rows.map((r) => r.issue)).toStrictEqual(['twice', 'twice']);
    expect(countsOf(differ, new Map())).toStrictEqual([]);
  });

  test('a guessed row with the sure row’s counts is shown beside it, never dropped', () => {
    const lines = [part('pro', 'LCD iPhone 11 Pro')];
    const at = (name: string, row: number) => line(row, name, 2);
    for (const rows of [
      [at('LCD iPhone 11 Pro', 1), at('LCD iPhone 11', 2)],
      [at('LCD iPhone 11', 2), at('LCD iPhone 11 Pro', 1)],
    ]) {
      const scan = matchSheetScan(OPNAME, lines, CATEGORIES, [page(rows)], 5);
      expect(scan.rows.map((r) => [r.readName, r.issue])).toStrictEqual(
        rows.map((r) => [r.name, r.name === 'LCD iPhone 11' ? 'name' : null]),
      );
      expect(countsOf(scan, new Map())).toStrictEqual([
        { itemId: 'pro', counted: 2, rusak: false },
      ]);
    }
  });

  test('rows of one part that differ are none of them sent until one is left out', () => {
    const read = (sure: boolean) =>
      matchSheetScan(
        OPNAME,
        LINES,
        CATEGORIES,
        [page([line(2, 'LCD iPhone 11', 2)]), page([line(2, 'LCD iPhone 11', 2, { sure })])],
        5,
      );
    const said = (count: number | null) => ({ count, damaged: null });
    const of = (...edits: (readonly [string, number | null])[]) => {
      const save = sheetScanCounts(
        read(false),
        new Map(edits.map(([key, count]) => [key, said(count)])),
      );
      return [save.counts.map((one) => one.counted), [...save.saved], [...save.differ]];
    };
    // The sure row beside a guess nobody settled.
    expect(of()).toStrictEqual([[2], ['0.0'], []]);
    // The guess settled with another count, then both settled.
    expect(of(['1.0', 5])).toStrictEqual([[], [], ['0.0', '1.0']]);
    expect(of(['0.0', 3], ['1.0', 5])).toStrictEqual([[], [], ['0.0', '1.0']]);
    // Either left out, or the two agreeing.
    expect(of(['0.0', null], ['1.0', 5])).toStrictEqual([[5], ['1.0'], []]);
    expect(of(['1.0', null])).toStrictEqual([[2], ['0.0'], []]);
    expect(of(['0.0', 5], ['1.0', 5])).toStrictEqual([[5], ['0.0', '1.0'], []]);
  });

  test('a part sent back since the sheet was printed is not taken off it', () => {
    const lines = LINES.map((l) =>
      l.itemId === 'ip11'
        ? { ...l, recount: true, recountFrom: 'u1', awaits: { stock: 9, rusak: null }, counted: 4 }
        : l,
    );
    const at = (printedAt: number) =>
      matchSheetScan(OPNAME, lines, CATEGORIES, [page([line(2, 'LCD iPhone 11', 2)])], printedAt);
    // A sheet printed after the ask is a recount of its own.
    expect(at(10).rows[0]!.issue).toBeNull();
    const scan = at(5);
    expect(scan.rows[0]).toMatchObject({ issue: 'blocked', before: { count: 4, damaged: null } });
    expect(countsOf(scan, new Map([['0.0', { count: 2, damaged: null }]]))).toStrictEqual([]);
  });
});
