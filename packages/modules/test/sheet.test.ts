// "Unduh Excel": the workbook a list writes, read back as Excel would.
import { initI18n } from '@bolusi/i18n';
import { storeTime } from '@bolusi/schemas';
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  listDownload,
  readEveryPage,
  sheetFileName,
  writeSheet,
  type Sheet,
} from '../src/screen-kit/sheet.js';
import { downloadsFor } from '../src/screen-kit/download.js';
import { journalDownload, reportDownload } from '../src/screen-kit/reports.js';
import {
  OWNER_ONLY_PERMISSIONS,
  PRESET_ROLE_ABILITIES,
  permissionsFor,
} from '../src/role-abilities.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

interface Row {
  readonly name: string;
  readonly qty: number;
  readonly price: number | null;
  readonly day: string | null;
  readonly at: number;
}

const SHEET: Sheet<Row> = {
  title: 'Barang - Hampir habis',
  columns: [
    { kind: 'text', header: 'Nama', value: (row) => row.name },
    { kind: 'count', header: 'Stok', value: (row) => row.qty },
    { kind: 'rp', header: 'Harga', value: (row) => row.price },
    { kind: 'day', header: 'Tanggal', value: (row) => row.day },
    { kind: 'time', header: 'Waktu', value: (row) => row.at },
  ],
};

function parts(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]),
  );
}

describe('writeSheet', () => {
  it('writes a workbook whose cells keep their type', () => {
    const at = storeTime(2026, 12, 9, 14, 5);
    const files = parts(
      writeSheet(
        SHEET,
        [{ name: 'LCD <A54> & "frame"', qty: 3, price: 450_000, day: '2026-12-01', at }],
        'Barang · diunduh 09/12/2026 14.05',
      ),
    );
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    const sheet = files['xl/worksheets/sheet1.xml']!;
    // The note, then the header with Excel's filter on it and kept in sight.
    expect(sheet).toContain('<t>Barang · diunduh 09/12/2026 14.05</t>');
    expect(sheet).toContain('<autoFilter ref="A2:E3"/>');
    expect(sheet).toContain('ySplit="2"');
    // Text escaped, numbers as numbers in the rupiah and count formats, the day as a serial.
    expect(sheet).toContain('<t>LCD &lt;A54&gt; &amp; &quot;frame&quot;</t>');
    expect(sheet).toContain('<c r="B3" s="2"><v>3</v></c>');
    expect(sheet).toContain('<c r="C3" s="3"><v>450000</v></c>');
    expect(sheet).toContain('<c r="D3" s="4"><v>46357</v></c>');
    // 14.05 on the store's clock, whatever the device's time zone.
    expect(sheet).toMatch(/<c r="E3" s="5"><v>46365\.5868055555\d*<\/v><\/c>/);
    expect(files['xl/workbook.xml']).toContain('name="Barang - Hampir habis"');
  });

  it('leaves an empty cell for what a row does not have, and drops characters XML cannot hold', () => {
    const files = parts(
      writeSheet(SHEET, [{ name: 'a\u0007b', qty: 0, price: null, day: null, at: 0 }], 'x'),
    );
    const sheet = files['xl/worksheets/sheet1.xml']!;
    expect(sheet).toContain('<t>ab</t>');
    expect(sheet).not.toContain('r="C3"');
    expect(sheet).not.toContain('r="D3"');
  });

  it('names the file after the list and the minute, without characters Windows refuses', () => {
    expect(sheetFileName('Servisan - Siap/diambil', storeTime(2026, 12, 9, 8, 3))).toBe(
      'Servisan - Siap diambil 2026-12-09 08.03.xlsx',
    );
  });
});

describe('a report as a file', () => {
  const NBSP = '\u00a0';
  const table = {
    title: 'Per barang',
    label: { header: 'Barang' },
    columns: [{ header: 'Terjual', unit: 'count' as const }],
    rows: [
      { label: `Kaca${NBSP}A54`, detail: null, cells: [{ value: 3 }] },
      { label: '09.00\u2060–\u206010.00', detail: null, cells: [{ value: 2 }] },
    ],
    total: { label: 'Total', detail: null, cells: [{ value: 5 }] },
    detailHeader: null,
  };
  const file = {
    title: 'Penjualan Per barang',
    range: `1\u2060–\u206030${NBSP}November${NBSP}2026`,
    store: 'Toko Abepura',
  };

  it('keeps the total out of the filter, and no invisible characters', async () => {
    const written = await reportDownload(table, file).write('note');
    expect(written.rows).toBe(2);
    const files = parts(written.bytes);
    const sheet = files['xl/worksheets/sheet1.xml']!;
    expect(sheet).toContain('<autoFilter ref="A2:B4"/>');
    expect(files['xl/workbook.xml']).toContain('$A$2:$B$4<');
    expect(sheet).toContain('<c r="B5" s="2"><v>5</v></c>');
    expect(sheet).toContain('<dimension ref="A1:B5"/>');
    expect(sheet).toContain('<t>Kaca A54</t>');
    expect(sheet).toContain('<t>09.00–10.00</t>');
  });

  it('names its days and store after a long item name', () => {
    const at = storeTime(2026, 12, 9, 8, 3);
    const { title, about } = reportDownload(table, file);
    expect(sheetFileName(title, at, about)).toBe(
      'Penjualan Per barang 1–30 November 2026 Toko Abepura 2026-12-09 08.03.xlsx',
    );
    const long = sheetFileName(`Terjual · ${'LCD Samsung Galaxy '.repeat(10)}`, at, about);
    expect(long).toMatch(/^Terjual · LCD Samsung.* 1–30 November 2026 Toko Abepura 2026-12-09/);
    expect(long.length).toBeLessThan(110);
  });

  it('says a list cut at its limit is cut', () => {
    expect(reportDownload(table, file).remark).toBeUndefined();
    expect(reportDownload(table, { ...file, cut: true }).remark).toBe(
      'Hanya 200 catatan terbaru yang ditampilkan.',
    );
  });
});

describe('journalDownload', () => {
  it('writes the accounts, the jurnal and each account’s balance after every entry', async () => {
    const written = await journalDownload({ range: 'November 2026', store: 'Toko Abepura' }, () =>
      Promise.resolve({
        note: 'Stok dijumlahkan per hari',
        accounts: [
          { name: 'Kas', opening: 400_000 },
          { name: 'Biaya toko', opening: 0 },
          { name: 'Modal awal', opening: -400_000 },
        ],
        entries: [
          {
            day: '2026-11-15',
            store: 'Toko Abepura',
            what: 'Biaya toko · Sewa',
            lines: [
              [1, 90_000],
              [0, -90_000],
            ],
          },
        ],
      }),
    ).write('note');
    expect(written.rows).toBe(1);
    const files = parts(written.bytes);
    for (const file of ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels']) {
      expect(files[file]).toContain('worksheets/sheet3.xml');
    }
    expect(
      [...files['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]),
    ).toEqual(['Ringkasan akun', 'Jurnal', 'Buku besar']);
    const values = (sheet: string) =>
      [...files[`xl/worksheets/${sheet}.xml`]!.matchAll(/<row [^>]*>(.*?)<\/row>/g)]
        .slice(2)
        .map((row) => [...row[1]!.matchAll(/<(?:t|v)>([^<]*)</g)].map((cell) => cell[1]));
    expect(values('sheet1')).toEqual([
      ['Kas', '400000', '0', '90000', '310000'],
      ['Biaya toko', '0', '90000', '0', '90000'],
      ['Modal awal', '-400000', '0', '0', '-400000'],
      ['Total', '0', '90000', '90000', '0'],
    ]);
    expect(values('sheet2').map((row) => row.slice(-2))).toEqual([
      ['Biaya toko', '90000'],
      ['Kas', '90000'],
      ['90000', '90000'],
    ]);
    // Kas opens with what it held, then has its entry and what was left.
    expect(values('sheet3')).toEqual([
      ['Kas', 'Saldo awal', '400000'],
      ['Kas', '46341', '1', 'Toko Abepura', 'Biaya toko · Sewa', '90000', '310000'],
      ['Biaya toko', 'Saldo awal', '0'],
      ['Biaya toko', '46341', '1', 'Toko Abepura', 'Biaya toko · Sewa', '90000', '90000'],
      ['Modal awal', 'Saldo awal', '-400000'],
    ]);
  });
});

describe('listDownload', () => {
  it('reads every page of a paged read and counts its rows', async () => {
    const all = Array.from({ length: 230 }, (_, n) => ({
      name: `Item ${String(n)}`,
      qty: n,
      price: null,
      day: null,
      at: 0,
    }));
    const windows: number[] = [];
    const download = listDownload(SHEET, () =>
      readEveryPage(({ offset, limit }) => {
        windows.push(offset);
        return Promise.resolve(all.slice(offset, offset + limit));
      }),
    );
    const file = await download.write('note');
    expect(windows).toEqual([0, 100, 200]);
    expect(file.rows).toBe(230);
    expect(parts(file.bytes)['xl/worksheets/sheet1.xml']).toContain('<autoFilter ref="A2:E232"/>');
  });
});

describe('who may download', () => {
  const save = () => Promise.resolve('saved' as const);

  it('is the owners only: no preset role holds it', () => {
    expect(OWNER_ONLY_PERMISSIONS).toContain('platform.export_data');
    for (const abilities of Object.values(PRESET_ROLE_ABILITIES)) {
      expect(permissionsFor(new Set(abilities))).not.toContain('platform.export_data');
    }
  });

  it('offers nothing without the permission or without a way to save', () => {
    expect(downloadsFor(save, () => false)).toBeNull();
    expect(downloadsFor(undefined, () => true)).toBeNull();
    expect(downloadsFor(save, (id) => id === 'platform.export_data')).toBe(save);
  });
});
