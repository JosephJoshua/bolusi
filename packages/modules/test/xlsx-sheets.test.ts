// Every sheet of a workbook as a person sees it (shared/xlsx.ts).
import { strToU8, zipSync, type Zippable } from 'fflate';
import { expect, test } from 'vitest';

import { readXlsxSheets, XlsxReadError } from '../src/shared/xlsx.js';

const cell = (ref: string, text: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const workbook = (sheets: readonly { readonly state?: string; readonly xml: string }[]) => {
  const files: Zippable = {
    'xl/workbook.xml': strToU8(
      `<workbook><sheets>${sheets
        .map(
          ({ state }, i) =>
            `<sheet name="S${String(i)}" ${state === undefined ? '' : `state="${state}"`} r:id="r${String(i)}"/>`,
        )
        .join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      sheets
        .map(
          (_, i) => `<Relationship Id="r${String(i)}" Target="worksheets/sheet${String(i)}.xml"/>`,
        )
        .join(''),
    ),
  };
  sheets.forEach(({ xml }, i) => {
    files[`xl/worksheets/sheet${String(i)}.xml`] = strToU8(xml);
  });
  return files;
};
const read = (bytes: Uint8Array, max = 1_000_000) =>
  [...readXlsxSheets(bytes, max)].map(({ name, rows }) => [name, ...[...rows].map((r) => r.cells)]);

test('a maker joined over its phones is said beside each, and a hidden sheet is not read', () => {
  const rows = `<sheetData><row r="1">${cell('A1', 'Oppo')}${cell('B1', 'LCD A15')}</row>
    <row r="2">${cell('B2', 'LCD A16')}</row><row r="3">${cell('B3', 'LCD A17')}</row></sheetData>
    <mergeCells count="1"><mergeCell ref="A1:A2"/></mergeCells>`;
  const old = `<sheetData><row r="1">${cell('A1', 'Harga lama')}</row></sheetData>`;
  expect(read(zipSync(workbook([{ xml: rows }, { state: 'veryHidden', xml: old }])))).toEqual([
    ['S0', ['Oppo', 'LCD A15'], ['Oppo', 'LCD A16'], ['', 'LCD A17']],
  ]);
});

test('a part kept unpacked counts for its own size, whatever it says to unpack to', () => {
  const zip = zipSync(workbook([{ xml: `<row/>${' '.repeat(50_000)}` }]), { level: 0 });
  // The list at the end of the zip: 24 bytes into each entry stands what it unpacks to.
  for (let at = 0; at < zip.length - 4; at += 1) {
    if (zip[at] === 0x50 && zip[at + 1] === 0x4b && zip[at + 2] === 1 && zip[at + 3] === 2) {
      zip.fill(0, at + 24, at + 28);
    }
  }
  expect(() => read(zip, 10_000)).toThrow(new XlsxReadError('tooLarge'));
});
