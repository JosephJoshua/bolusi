import { DEFAULT_SYNONYMS } from '@bolusi/core';
// The opname screens' shared helpers: what a count box accepts, how the sheet finds and groups
// parts, and when an approval may go ahead.
import { initI18n } from '@bolusi/i18n';
import { describe, expect, test } from 'vitest';

import { MAX_COUNTED_QTY } from '../src/inventory/constants.js';
import type { OpnameReviewLine, OpnameSheetLine } from '../src/inventory/opname/queries.js';
import {
  approveProblem,
  waitsOnApprover,
  countBlocked,
  lineByCode,
  nextCountable,
  parseCount,
  recountable,
  reviewLinesShown,
  sheetEntries,
  sheetGroups,
  sheetLinesShown,
  sheetPrintedText,
  signedDifference,
  startInput,
} from '../src/inventory/opname/view.js';

function sheetLine(over: Partial<OpnameSheetLine> & { itemId: string; name: string }) {
  return {
    code: null,
    barcode: null,
    categoryId: null,
    archived: false,
    counted: null,
    countedRusak: null,
    countedBy: null,
    countedByName: null,
    countedAt: null,
    recount: false,
    recountFrom: null,
    sentBackFrom: null,
    ...over,
  } satisfies OpnameSheetLine;
}

function reviewLine(over: Partial<OpnameReviewLine> & { itemId: string }) {
  return {
    place: 'stock',
    name: over.itemId,
    code: null,
    categoryId: null,
    counted: null,
    countedBy: null,
    countedByName: null,
    countedAt: null,
    fromSheet: false,
    expected: 0,
    difference: null,
    movedWhileCounted: 0,
    recountPending: false,
    unitCost: null,
    ...over,
  } satisfies OpnameReviewLine;
}

const LINES = [
  sheetLine({ itemId: 'b1', name: 'Baterai Redmi 9', code: 'BN54', categoryId: 'bat' }),
  sheetLine({
    itemId: 'l1',
    name: 'LCD Samsung A14',
    barcode: '8991234',
    categoryId: 'lcd',
    counted: 3,
  }),
  sheetLine({ itemId: 'l2', name: 'LCD Redmi Note 10', categoryId: 'lcd', recount: true }),
];

describe('count boxes', () => {
  test('take digits only, cap at the most a count may be, and an empty box is no count', () => {
    expect(parseCount('12')).toBe(12);
    expect(parseCount(' 1a2 ')).toBe(12);
    expect(parseCount('')).toBeNull();
    expect(parseCount('abc')).toBeNull();
    expect(parseCount('0')).toBe(0);
    expect(parseCount('9'.repeat(12))).toBe(MAX_COUNTED_QTY);
  });

  test('a part sent back is counted again by someone other than who counted it', () => {
    const line = sheetLine({
      itemId: 'x',
      name: 'x',
      recount: true,
      recountFrom: 'u-1',
      sentBackFrom: 'u-1',
    });
    expect(countBlocked(line, 'u-1')).toBe(true);
    expect(countBlocked(line, 'u-2')).toBe(false);
    // Recounted by someone else: whose count was sent back still counts it no more, as the rule says.
    expect(countBlocked({ ...line, recount: false, recountFrom: null }, 'u-1')).toBe(true);
    expect(countBlocked(sheetLine({ itemId: 'y', name: 'y' }), 'u-1')).toBe(false);
  });
});

describe('the sheet', () => {
  test('filters, and typed text finds parts by name with typos, best first', () => {
    expect(sheetLinesShown(LINES, 'uncounted', '', DEFAULT_SYNONYMS).map((l) => l.itemId)).toEqual([
      'b1',
      'l2',
    ]);
    expect(sheetLinesShown(LINES, 'recount', '', DEFAULT_SYNONYMS).map((l) => l.itemId)).toEqual([
      'l2',
    ]);
    expect(sheetLinesShown(LINES, 'all', 'redmi', DEFAULT_SYNONYMS).map((l) => l.itemId)).toContain(
      'l2',
    );
    expect(sheetLinesShown(LINES, 'all', 'samsng', DEFAULT_SYNONYMS)[0]?.itemId).toBe('l1');
  });

  test("a scanner's code finds its part by barcode or code, exactly", () => {
    expect(lineByCode(LINES, '8991234')?.itemId).toBe('l1');
    expect(lineByCode(LINES, 'bn54')?.itemId).toBe('b1');
    expect(lineByCode(LINES, '899')).toBeNull();
    expect(lineByCode(LINES, '  ')).toBeNull();
  });

  test('groups runs of parts under their category, as on paper', () => {
    const groups = sheetGroups(LINES, [
      { id: 'bat', name: 'Baterai' },
      { id: 'lcd', name: 'LCD' },
    ]);
    expect(groups.map((g) => [g.title, g.lines.length])).toEqual([
      ['Baterai', 1],
      ['LCD', 2],
    ]);
  });

  test('lists titles over their parts, but found parts in one run', () => {
    const categories = [
      { id: 'bat', name: 'Baterai' },
      { id: 'lcd', name: 'LCD' },
    ];
    const rows = (searching: boolean) =>
      sheetEntries(LINES, categories, searching).map((e) =>
        e.kind === 'group' ? `# ${e.title}` : `${e.line.itemId} (${e.group})`,
      );
    expect(rows(false)).toEqual(['# Baterai', 'b1 (Baterai)', '# LCD', 'l1 (LCD)', 'l2 (LCD)']);
    expect(rows(true)).toEqual(['b1 ()', 'l1 ()', 'l2 ()']);
  });

  test('the next part to count follows the list and skips one sent back from this person', () => {
    const lines = [...LINES.slice(0, 2), { ...LINES[2]!, recountFrom: 'u-1', sentBackFrom: 'u-1' }];
    expect(nextCountable(lines, 'b1', 'u-2')?.itemId).toBe('l1');
    expect(nextCountable(lines, 'l1', 'u-2')?.itemId).toBe('l2');
    // Sent back from u-1: someone else counts it, so u-1 has nothing after l1.
    expect(nextCountable(lines, 'l1', 'u-1')).toBeNull();
    expect(nextCountable(lines, 'l2', 'u-2')).toBeNull();
  });
});

describe('the review', () => {
  const lines = [
    reviewLine({ itemId: 'same', counted: 2, expected: 2, difference: 0 }),
    reviewLine({ itemId: 'short', counted: 1, expected: 3, difference: -2 }),
    reviewLine({ itemId: 'none', expected: 4 }),
    reviewLine({ itemId: 'moved', counted: 1, expected: 1, difference: 0, movedWhileCounted: 1 }),
    reviewLine({ itemId: 'again', counted: 5, expected: 5, difference: 0, recountPending: true }),
  ];

  test('filters what differs, what nobody counted, and what needs a look', () => {
    expect(reviewLinesShown(lines, 'differs').map((l) => l.itemId)).toEqual(['short']);
    expect(reviewLinesShown(lines, 'uncounted').map((l) => l.itemId)).toEqual(['none']);
    expect(reviewLinesShown(lines, 'changed').map((l) => l.itemId)).toEqual(['moved', 'again']);
    expect(reviewLinesShown(lines, 'all')).toHaveLength(5);
  });

  test('only counted lines not already waiting can go back for a recount', () => {
    expect(recountable(lines).map((l) => l.itemId)).toEqual(['same', 'short', 'moved']);
  });

  test('a difference reads with its sign', () => {
    expect(signedDifference(-2)).toBe('−2');
    expect(signedDifference(3)).toBe('+3');
    expect(signedDifference(0)).toBe('0');
  });

  test('approval waits for the counting to end and every recount to be done', () => {
    const ready = { stage: 'submitted' as const, recountCount: 0, countedCount: 3 };
    expect(approveProblem({ ...ready, stage: 'counting' }, false)).toBe('counting');
    expect(approveProblem({ ...ready, recountCount: 1 }, false)).toBe('recountPending');
    expect(approveProblem({ ...ready, countedCount: 0 }, false)).toBe('nothingCounted');
    expect(approveProblem({ ...ready, countedCount: 0 }, true)).toBeNull();
    expect(approveProblem(ready, false)).toBeNull();
  });
});

test('starting for the whole store sends no categories; picked ones are sent as picked', () => {
  expect(startInput({ whole: true, categoryIds: ['a'], note: '' }).categoryIds).toBeNull();
  expect(startInput({ whole: false, categoryIds: ['a', 'b'], note: 'x' })).toEqual({
    categoryIds: ['a', 'b'],
    note: 'x',
  });
});

test('a paper sheet printed today reads by its time; an older one by its date too', () => {
  initI18n({ locale: 'id' });
  const now = new Date(2026, 10, 28, 16, 0).getTime();
  expect(sheetPrintedText(new Date(2026, 10, 28, 14, 5).getTime(), now)).not.toMatch(/2026/);
  expect(sheetPrintedText(new Date(2026, 10, 27, 14, 5).getTime(), now)).toMatch(/27\u00a0Nov/);
});

describe('an opname waiting on its approver', () => {
  const opname = {
    stage: 'submitted' as const,
    recountCount: 0,
    counters: [{ userId: 'u-counter', name: 'Maria' }],
  };
  const owner = { userId: 'u-owner', limit: null };
  const manager = { userId: 'u-manager', limit: 500_000 };

  test('waits once its counting ended and nothing waits for a recount', () => {
    expect(waitsOnApprover(opname, owner, 900_000)).toBe(true);
    expect(waitsOnApprover({ ...opname, stage: 'counting' }, owner, 0)).toBe(false);
    expect(waitsOnApprover({ ...opname, recountCount: 1 }, owner, 0)).toBe(false);
    expect(waitsOnApprover({ ...opname, stage: 'approved' }, owner, 0)).toBe(false);
  });

  test('a Manajer is told only within their limit and never about an opname they counted in', () => {
    expect(waitsOnApprover(opname, manager, 500_000)).toBe(true);
    expect(waitsOnApprover(opname, manager, 500_001)).toBe(false);
    // A loss they cannot read is theirs to try; the rules judge it.
    expect(waitsOnApprover(opname, manager, null)).toBe(true);
    expect(waitsOnApprover(opname, { ...manager, userId: 'u-counter' }, 0)).toBe(false);
    // An owner approves even an opname they counted in.
    expect(waitsOnApprover(opname, { ...owner, userId: 'u-counter' }, 0)).toBe(true);
  });
});
