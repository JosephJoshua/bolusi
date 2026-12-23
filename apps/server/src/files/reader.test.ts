// Reading a file someone sent, in its own thread as the server does. The samples in
// test/fixtures/files hold one made-up price list in each kind.
import { readFileSync } from 'node:fs';

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import type { FileContent } from './content.js';
import { createFileReader, FilesWaitingError } from './reader.js';

const readAs = createFileReader();
let people = 0;
/** Each by someone else, as one person has one place in the line. */
const read = (bytes: Uint8Array) => {
  people += 1;
  return readAs(bytes, { tenantId: `t${String(people)}`, userId: 'u' });
};
const SENDER = { tenantId: 't', userId: 'u' };
const sample = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../test/fixtures/files/${name}`, import.meta.url)));
const cellsOf = (content: FileContent) =>
  content.parts.map(({ title, rows }) => [title, rows.map(({ at, cells }) => [at, ...cells])]);

const LCD = [
  [4, 'No', 'Nama Barang', 'Grade', 'Harga'],
  [5, '1', 'LCD Samsung A14', 'OEM', '185000'],
  [6, '2', 'LCD iPhone 11', 'Original', '650000'],
  [7, '3', 'LCD Oppo A57', 'OEM', '210000'],
];

describe('a file someone sent', () => {
  it.each(['price-list.xlsx', 'price-list.xls'])('%s is read sheet by sheet', async (name) => {
    const content = await read(sample(name));
    expect(content).toMatchObject({ kind: 'sheet', cut: false, scans: [] });
    expect(cellsOf(content)).toEqual([
      ['LCD', [[1, 'PT Sumber Jaya Sparepart'], [2, 'Berlaku mulai', '2026-12-20'], ...LCD]],
      [
        'Baterai',
        [
          [1, 'Nama', 'Harga'],
          [2, 'Baterai iPhone 11', '150000.5'],
        ],
      ],
    ]);
  });

  it('a CSV is one sheet', async () => {
    const [part] = cellsOf(await read(sample('price-list.csv')));
    expect((part![1] as unknown[]).slice(2)).toEqual(LCD);
  });

  it('a PDF’s table keeps its columns on every page', async () => {
    const content = await read(sample('price-list.pdf'));
    expect(content).toMatchObject({ kind: 'pdf', scans: [] });
    expect(content.parts.length).toBeGreaterThan(1);
    const rows = content.parts.flatMap((part) => part.rows.map(({ cells }) => cells));
    expect(rows).toContainEqual(['7', 'LCD Tipe 7', 'OEM', 'Rp 107.000']);
  });

  it('a scanned page comes as a picture', async () => {
    const { scans } = await read(sample('scan.pdf'));
    expect(scans.map(({ page }) => page)).toEqual([1]);
    expect([...Buffer.from(scans[0]!.base64, 'base64').subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it.each<[string, () => Uint8Array, string]>([
    ['needs a password', () => sample('locked.pdf'), 'locked'],
    ['is a program', () => Uint8Array.of(0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0), 'unreadable'],
    ['is half a PDF', () => sample('price-list.pdf').slice(0, 400), 'unreadable'],
    ['is a zip of something else', () => zipSync({ 'a.txt': strToU8('a') }), 'unreadable'],
    ['holds nothing', () => strToU8('\n\n'), 'empty'],
    [
      'unpacks to far more than it is',
      () => zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(130_000_000) }),
      'tooLarge',
    ],
    [
      'takes more memory than it is given',
      () =>
        zipSync({
          'xl/workbook.xml': strToU8('<workbook/>'),
          'xl/worksheets/sheet1.xml': strToU8('<row><c><v>1</v></c></row>'),
          'xl/sharedStrings.xml': strToU8('<si/>'.repeat(22_000_000)),
        }),
      'tooLarge',
    ],
  ])('one that %s is refused', async (_, bytes, trouble) => {
    await expect(read(bytes())).rejects.toMatchObject({ trouble });
  });

  it('one that takes too long is given up, and the next is read', async () => {
    const hurried = createFileReader(1);
    await expect(hurried(sample('price-list.pdf'), SENDER)).rejects.toMatchObject({
      trouble: 'tooLarge',
    });
    expect((await read(sample('price-list.csv'))).kind).toBe('sheet');
  });

  it('a person has one place in the line and a business three', async () => {
    const line = createFileReader();
    const file = sample('price-list.csv');
    const of = (tenantId: string, userId: string) => line(file, { tenantId, userId });
    const first = [of('a', '1'), of('a', '2'), of('a', '3')];
    await expect(of('a', '1')).rejects.toBeInstanceOf(FilesWaitingError);
    await expect(of('a', '4')).rejects.toBeInstanceOf(FilesWaitingError);
    await expect(of('b', '1')).resolves.toMatchObject({ kind: 'sheet' });
    await Promise.all(first);
    await expect(of('a', '1')).resolves.toMatchObject({ kind: 'sheet' });
  });

  it('one whose sender is gone is not read', async () => {
    const line = createFileReader();
    const gone = new AbortController();
    const read = line(sample('price-list.pdf'), SENDER, gone.signal);
    gone.abort();
    await expect(read).rejects.toBeInstanceOf(FilesWaitingError);
  });

  it('a line of a PDF with an empty cell keeps the others under their columns', async () => {
    const { parts } = await read(sample('price-gaps.pdf'));
    const rows = parts[0]!.rows.map(({ cells, loose }) => [...cells, ...(loose ? ['loose'] : [])]);
    expect(rows).toEqual([
      ['Nama', 'Mutu', 'Harga toko', 'Harga umum'],
      ['LCD Samsung A14', 'OEM', '185.000', '250.000'],
      ['LCD Samsung A15', '', '195.000', '270.000'],
      ['LCD Samsung A16', 'OEM', '', '280.000'],
      ['LCD Oppo A57', 'ORI', '210.000', '290.000'],
    ]);
  });
});
