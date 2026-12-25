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
    sentBackFrom: null,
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

describe('a photographed count sheet', () => {
  test('rows go on the part the sheet numbered so, and a clear sheet saves as read', () => {
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(1, 'Baterai Samsung A55', 4), line(2, 'LCD iPhone 11', 2, { damaged: 1 })])],
      'u1',
    );
    expect(scan.rows.map((r) => [r.row, r.itemId, r.issue, r.moved])).toStrictEqual([
      [1, 'a55', null, false],
      [2, 'ip11', null, false],
    ]);
    expect(sheetScanCounts(scan, new Map())).toStrictEqual([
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
      'u1',
    );
    expect(scan.rows[0]).toMatchObject({ itemId: 'ip11', moved: true, issue: null });
    const nowhere = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(9, 'Kamera Oppo A5', 3)])],
      'u1',
    );
    expect(nowhere.rows[0]).toMatchObject({ itemId: null, issue: 'noPart' });
    expect(sheetScanCounts(nowhere, new Map())).toStrictEqual([]);
  });

  test('an unclear row is left to count again unless the person types what it says', () => {
    const scan = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 7, { sure: false }), line(3, 'LCD Redmi Note 13', 5)])],
      'u1',
    );
    expect(scan.rows[0]!.issue).toBe('unclear');
    expect(sheetScanCounts(scan, new Map())).toStrictEqual([
      { itemId: 'rn13', counted: 5, rusak: false },
    ]);
    expect(sheetScanCounts(scan, new Map([['0.0', { count: 1, damaged: null }]]))).toContainEqual({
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
      'u1',
    );
    expect(scan.rows.map((r) => r.issue)).toStrictEqual(['repeated', 'repeated']);
    expect(scan.otherSheets).toStrictEqual([1]);
    expect(sheetScanCounts(scan, new Map([['0.0', { count: 7, damaged: null }]]))).toStrictEqual(
      [],
    );
  });

  test('the same page taken twice counts once; two different counts for a part are asked', () => {
    const twice = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 2)]), page([line(2, 'LCD iPhone 11', 2)], 'op w4m 0003')],
      'u1',
    );
    expect(twice.rows).toHaveLength(1);
    const differ = matchSheetScan(
      OPNAME,
      LINES,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 2)]), page([line(2, 'LCD iPhone 11', 3)])],
      'u1',
    );
    expect(differ.rows.map((r) => r.issue)).toStrictEqual(['twice', 'twice']);
    expect(sheetScanCounts(differ, new Map())).toStrictEqual([]);
  });

  test('a part waiting for someone else’s recount is not counted by this person', () => {
    const lines = LINES.map((l) =>
      l.itemId === 'ip11'
        ? { ...l, recount: true, recountFrom: 'u1', sentBackFrom: 'u1', counted: 4 }
        : l,
    );
    const scan = matchSheetScan(
      OPNAME,
      lines,
      CATEGORIES,
      [page([line(2, 'LCD iPhone 11', 2)])],
      'u1',
    );
    expect(scan.rows[0]).toMatchObject({ issue: 'blocked', before: { count: 4, damaged: null } });
    expect(sheetScanCounts(scan, new Map([['0.0', { count: 2, damaged: null }]]))).toStrictEqual(
      [],
    );
  });
});
