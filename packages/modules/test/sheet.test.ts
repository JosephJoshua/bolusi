// "Unduh Excel": the workbook a list writes, read back as Excel would.
import { storeTime } from '@bolusi/schemas';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  listDownload,
  readEveryPage,
  sheetFileName,
  writeSheet,
  type Sheet,
} from '../src/screen-kit/sheet.js';
import { downloadsFor } from '../src/screen-kit/download.js';
import {
  OWNER_ONLY_PERMISSIONS,
  PRESET_ROLE_ABILITIES,
  permissionsFor,
} from '../src/role-abilities.js';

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
