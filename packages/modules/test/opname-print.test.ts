// The paper count sheet: blind, in the screen's order under each category, numbered down the whole
// sheet, a box to write in and one for Rusak pieces, and room for who counted and who typed it in.
import { PAPER_PRESETS, layoutGrid, renderHtml } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, it } from 'vitest';

import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { opnameSheetDocument } from '../src/inventory/opname/print.js';
import type { OpnameSheetLine } from '../src/inventory/opname/queries.js';
import { sheetNumbers } from '../src/inventory/opname/view.js';

function line(over: Partial<OpnameSheetLine> & { itemId: string; name: string }): OpnameSheetLine {
  return {
    code: null,
    barcode: null,
    categoryId: null,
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
    undecided: 0,
    ...over,
  };
}

const HEADER = { name: 'Bolusi Cell Sorong', lines: ['Jl. Basuki Rahmat 12'], logo: null };
const CATEGORIES = [
  { id: 'bat', name: 'Baterai' },
  { id: 'lcd', name: 'LCD' },
];
const LINES = [
  line({ itemId: 'b1', name: 'Baterai Redmi 9', code: 'BN54', categoryId: 'bat', counted: 7 }),
  line({ itemId: 'l1', name: 'LCD Samsung A14', categoryId: 'lcd' }),
  line({ itemId: 'l2', name: 'LCD Redmi Note 10', categoryId: 'lcd' }),
];
const OPNAME = { opnameNumber: 'SO-PC1-0002', categoryIds: ['bat', 'lcd'] };
const NUMBERS = sheetNumbers(LINES, 1);
const PRINTED = { at: Date.UTC(2026, 10, 28, 5, 5), by: 'Maria Kogoya' };

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

describe('the paper count sheet', () => {
  it('lists every part under its category, numbered down the sheet, with nothing counted on it', () => {
    const doc = opnameSheetDocument(HEADER, OPNAME, LINES, CATEGORIES, PRINTED, NUMBERS);
    expect(doc.reference).toBe('SO-PC1-0002');
    expect(doc.meta.join(' ')).toContain('Maria Kogoya');
    expect(doc.meta.join(' ')).toContain('Baterai, LCD');
    const table = doc.blocks.find((block) => block.kind === 'table');
    const sections = table?.kind === 'table' ? table.sections : [];
    expect(sections.map((section) => section.title)).toEqual(['Baterai', 'LCD']);
    expect(sections.flatMap((section) => section.rows)).toEqual([
      ['1', 'BN54', 'Baterai Redmi 9', '', ''],
      ['2', '', 'LCD Samsung A14', '', ''],
      ['3', '', 'LCD Redmi Note 10', '', ''],
    ]);
    // Blind: a count already saved never prints.
    const text = layoutGrid(doc, PAPER_PRESETS.continuous_full)
      .pages.flat()
      .flatMap((row) => (row.kind === 'text' ? [row.text] : []))
      .join('\n');
    expect(text).not.toMatch(/\b7\b/);
    expect(text).toContain('Dihitung oleh');
    expect(text).toContain('Diketik oleh');
  });

  it('leaves the code column off when no part has a code', () => {
    const doc = opnameSheetDocument(HEADER, OPNAME, LINES.slice(1), CATEGORIES, PRINTED, NUMBERS);
    const table = doc.blocks.find((block) => block.kind === 'table');
    expect(table?.kind === 'table' && table.columns.map((c) => c.size)).toEqual([
      'fit',
      'fill',
      'write',
      'write',
    ]);
    // A sheet of some parts keeps each one's number in the whole list, as the screen shows it.
    expect(
      table?.kind === 'table' && table.sections.flatMap((s) => s.rows.map((row) => row[0])),
    ).toEqual(['2', '3']);
    expect(renderHtml(doc, PAPER_PRESETS.a4)).toContain('<td class="write"></td>');
  });
});
