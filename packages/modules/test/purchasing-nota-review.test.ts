// What the receive form shows of a nota read page by page: where the reading stands in one line,
// every line read as a row with the part it is, and what is left to look at.
import type { NotaLine, ReadNotaRes, ThumbnailRef } from '@bolusi/schemas';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { matchNota } from '../src/purchasing/nota-match.js';
import {
  missingKey,
  notaConfirmLabel,
  notaGap,
  notaPartText,
  notaRowReason,
  notaStatus,
  notaTotals,
  notaView,
  receivedRp,
  type NotaPageStage,
} from '../src/purchasing/receive-form.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const REF: ThumbnailRef = { kind: 'legacy', mediaId: 'm' };
const part = (itemId: string, name: string, received = 0) => ({
  itemId,
  name,
  qty: 2,
  received,
  returned: 0,
  unitCost: null,
  inPack: null,
  itemPack: null,
});
const line = (text: string, over: Partial<NotaLine> = {}): NotaLine => ({
  text,
  qty: 2,
  unitRp: 100_000,
  lineRp: 200_000,
  sure: true,
  ...over,
});
const page = (lines: NotaLine[], totalRp: number | null = null): ReadNotaRes => ({
  reading: { supplier: null, number: null, date: null, lines, totalRp },
  lineChecks: lines.map(() => true),
  totalCheck: null,
});
const pages = (...stages: NotaPageStage[]) =>
  stages.map((stage, index) => ({ mediaId: `m${index}`, ref: REF, stage }));

const ORDER = [
  part('lcd', 'LCD iPhone 11 Incell Hitam'),
  part('bat', 'Baterai Samsung A55'),
  part('cam', 'Kamera belakang Redmi Note 13'),
  part('done', 'Backdoor Redmi Note 8', 2),
];

describe('where the nota stands', () => {
  test('nothing asked, a page being read, a page waiting for the device to go online', () => {
    expect(notaStatus([], null)).toMatchObject({ text: null, action: 'take' });
    expect(notaStatus(pages('read', 'reading'), null)).toMatchObject({
      text: 'Membaca nota…',
      action: null,
    });
    expect(notaStatus(pages('later'), null)).toMatchObject({ problem: true, action: 'again' });
    expect(notaStatus(pages('read', 'later', 'unavailable'), null).text).toBe(
      'Halaman 2, 3 belum terbaca. Fotonya sudah disimpan di pesanan.',
    );
  });

  test('a stop for the whole nota wins over pages read', () => {
    expect(notaStatus(pages('read', 'budget'), null)).toMatchObject({
      action: null,
      problem: true,
    });
    expect(notaStatus(pages('denied'), null).action).toBeNull();
  });

  test('read pages say nothing more than their counts on the filter, and offer another page', () => {
    const match = matchNota(ORDER, [
      page([line('lcd iphone 11 incell hitam'), line('tempered glass')]),
      page([line('baterai samsung a55', { sure: false })], 600_000),
    ]);
    const view = notaView(ORDER, pages('read', 'read'), match, new Set());
    expect(view.status).toMatchObject({ text: null, action: 'add', problem: false });
    // Two lines marked and one ordered part not on the nota.
    expect(view.summary?.toCheck).toBe(3);
    expect(notaTotals(view.summary)).toEqual({
      total: 'Rp\u00a0600.000',
      match: true,
      off: null,
      outside: 'Rp\u00a0200.000 tidak masuk barang pesanan',
    });
    expect(notaGap(view.summary)).toBe(
      'Rp\u00a0200.000 tidak masuk barang pesanan · 3 baris belum dicek',
    );
  });

  test('a discount and an ongkir on the nota are said beside the total, which they make', () => {
    const second = page([line('baterai samsung a55')], 575_000);
    const match = matchNota(ORDER, [
      page([line('lcd iphone 11 incell hitam'), line('tempered glass')]),
      { ...second, reading: { ...second.reading, discountRp: 50_000, shippingRp: 25_000 } },
    ]);
    const view = notaView(ORDER, pages('read', 'read'), match, new Set());
    expect(notaTotals(view.summary)).toMatchObject({ match: true, off: null });
    expect(notaGap(view.summary)).toContain(
      ' · Diskon nota Rp\u00a050.000 belum dipotong dari harga · Ongkir Rp\u00a025.000 belum masuk harga · ',
    );
  });
});

describe('the lines as rows', () => {
  const match = matchNota(ORDER, [
    page([line('lcd iphone 11 incell hitam'), line('tempered glass')]),
    page([line('baterai samsung a55', { sure: false })]),
  ]);

  test('page by page, each with its part, the unclear and the unmatched marked', () => {
    const view = notaView(ORDER, pages('read', 'read'), match, new Set());
    expect(
      view.rows.map((row) => [row.number, row.key, row.itemId, row.partName, row.check]),
    ).toEqual([
      [1, '0.0', 'lcd', 'LCD iPhone 11 Incell Hitam', false],
      [2, '0.1', null, null, true],
      [3, '1.0', 'bat', 'Baterai Samsung A55', true],
    ]);
    // Still to come and on no line: it starts at 0. A part already all in is not expected.
    expect(view.missing.map((one) => one.itemId)).toEqual(['cam']);
  });

  test('a line a person said is right is no longer marked', () => {
    const view = notaView(ORDER, pages('read', 'read'), match, new Set(['1.0', '0.1']));
    expect(view.rows.filter((row) => row.check)).toEqual([]);
    // The ordered part not on the nota is still to look at, until a person says it did not come.
    expect(view.summary?.toCheck).toBe(1);
    const all = notaView(
      ORDER,
      pages('read', 'read'),
      match,
      new Set(['1.0', '0.1', missingKey('cam')]),
    );
    expect(all.summary?.toCheck).toBe(0);
    expect(all.missing.map((one) => one.check)).toEqual([false]);
  });

  test('a total the lines do not make is said with both amounts', () => {
    const off = matchNota(ORDER, [page([line('a')]), page([line('b')], 900_000)]);
    expect(notaTotals(notaView(ORDER, pages('read', 'read'), off, new Set()).summary)).toEqual({
      total: 'Rp\u00a0900.000',
      match: false,
      off: 'Baris berjumlah Rp\u00a0400.000, selisih Rp\u00a0500.000',
      outside: null,
    });
  });
});

describe('why a line is marked', () => {
  test('a blurred line on no part says it was read unclearly, not that it is not ordered', () => {
    const nota = [
      page([
        line('lcd iphone 11 incell hitam'),
        line('kamera belakang redmi note 13'),
        line('kd-7781 ori', { sure: false }),
      ]),
    ];
    const view = notaView(ORDER, pages('read'), matchNota(ORDER, nota), new Set());
    const row = view.rows[2]!;
    expect([row.itemId, row.check]).toEqual([null, true]);
    expect(notaRowReason(row)).toBe('Kurang jelas di foto');
    // With no part, its reading alone never settles it: only saying it is no part does.
    expect(notaConfirmLabel(row)).toBe('Memang bukan pesanan');
    expect(notaPartText(row)).toEqual({ text: 'Pilih barang pesanan', pick: true });
    // The one ordered part no line took, still to come in the line's count, is offered.
    expect(row.suggest).toEqual({ itemId: 'bat', name: 'Baterai Samsung A55' });
    const said = notaView(ORDER, pages('read'), matchNota(ORDER, nota), new Set([row.key]))
      .rows[2]!;
    expect([said.check, said.suggest, notaPartText(said).text]).toEqual([
      false,
      null,
      'Bukan barang pesanan',
    ]);
  });

  test('more than is still to come, and sums that do not add up, are marked with why', () => {
    const view = notaView(
      ORDER,
      pages('read'),
      matchNota(ORDER, [
        {
          ...page([
            line('lcd iphone 11 incell hitam', { qty: 5, lineRp: 500_000 }),
            line('baterai samsung a55'),
          ]),
          lineChecks: [true, false],
        },
      ]),
      new Set(),
    );
    const [lcd, bat] = view.rows;
    expect([lcd!.ordered, lcd!.over, lcd!.check]).toEqual([2, true, true]);
    expect(notaRowReason(lcd!)).toBe('Lebih dari pesanan');
    expect(notaRowReason(bat!)).toBe('Hitungan baris tidak cocok');
    expect(notaConfirmLabel(lcd!)).toBe('Sudah benar');
  });

  test('a line on no part, read clearly, is confirmed as not ordered', () => {
    const row = notaView(
      ORDER,
      pages('read'),
      matchNota(ORDER, [page([line('tempered glass')])]),
      new Set(),
    ).rows[0]!;
    expect(notaRowReason(row)).toBe('Tidak dipesan');
    expect(notaConfirmLabel(row)).toBe('Memang bukan pesanan');
    // Read clearly and on no part: it is not offered an ordered part, even one still to come.
    expect(row.suggest).toBeNull();
  });

  test('one ordered part is never offered for two unclear lines', () => {
    const view = notaView(
      ORDER,
      pages('read'),
      matchNota(ORDER, [
        page([
          line('lcd iphone 11 incell hitam'),
          line('kamera belakang redmi note 13'),
          line('kd-7781', { sure: false }),
          line('kd-7782', { sure: false }),
        ]),
      ]),
      new Set(),
    );
    expect(view.rows.map((row) => row.suggest)).toEqual([null, null, null, null]);
  });
});

describe('what is received', () => {
  test('each part’s count times its typed price, nothing for a price not typed', () => {
    expect(receivedRp({ a: 2, b: 3, c: 1 }, { a: '150000', b: '' })).toBe(300_000);
  });
});
