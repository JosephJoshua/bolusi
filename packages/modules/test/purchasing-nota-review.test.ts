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
  filledBy,
  matchPages,
  missingKey,
  moveTyped,
  notaConfirmLabel,
  notaGap,
  notaPartText,
  notaStatus,
  notaTotals,
  notaUnchecked,
  notaView,
  notaFilterLabels,
  notaTogetherText,
  partKey,
  receivedRp,
  removePageCopy,
  typedNow,
  wordsToKeep,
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
      'Halaman 2 dan 3 belum terbaca. Fotonya sudah disimpan di pesanan.',
    );
    expect(notaStatus(pages('later', 'later', 'later', 'read', 'later'), null).text).toBe(
      '4 halaman belum terbaca. Fotonya sudah disimpan di pesanan.',
    );
    // A page slow to read offers a way on.
    expect(notaStatus(pages('read', 'reading'), null, true).action).toBe('stopWaiting');
  });

  test('a photo too poor to read any line says to take it again', () => {
    const smudged = [
      line('lcd iphone 11 incell hitam', { sure: false }),
      line('tempered glass', { sure: false }),
    ];
    const result = [page(smudged), page([line('baterai samsung a55')])];
    const read = pages('read', 'read').map((one, at) => ({ ...one, result: result[at]! }));
    const status = (count: number) =>
      notaView(ORDER, read.slice(0, count), matchNota(ORDER, result.slice(0, count)), new Set())
        .status;
    expect(status(1)).toMatchObject({ text: 'Foto kurang jelas. Foto ulang.', problem: true });
    expect(status(2).text).toBe('Foto halaman 1 kurang jelas. Foto ulang.');
  });

  test('a page nothing was read on is named while others were read', () => {
    const read = [page([line('lcd iphone 11 incell hitam')]), null, null];
    const status = (count: number) =>
      notaView(
        ORDER,
        pages('read', 'empty', 'empty').slice(0, count),
        matchPages(
          ORDER,
          read.slice(0, count).map((result, at) => ({ mediaId: `m${at}`, result })),
          [],
          [],
        ),
        new Set(),
      ).status;
    expect(status(2)).toMatchObject({
      text: 'Halaman 2 tidak terbaca. Foto ulang.',
      problem: true,
      action: 'add',
    });
    expect(status(3).text).toBe('Halaman 2 dan 3 tidak terbaca. Foto ulang.');
    expect(notaStatus(pages('empty'), null).text).toContain('Nota tidak terbaca.');
  });

  test('gone on without, a page is not read; only one not sent says so', () => {
    expect(notaStatus(pages('stopped'), null)).toMatchObject({
      text: 'Nota belum terbaca.',
      action: 'again',
    });
    expect(notaStatus(pages('later'), null).text).toContain('Foto belum selesai dikirim');
    expect(notaStatus(pages('read', 'stopped'), null).text).toContain('Halaman 2 belum terbaca');
  });

  test('a page photographed twice is said once, not on each of its lines', () => {
    const result = page([line('lcd iphone 11 incell hitam'), line('baterai samsung a55')]);
    const read = pages('read', 'read').map((one) => ({ ...one, result }));
    const view = notaView(ORDER, read, matchNota(ORDER, [result, result]), new Set());
    expect(view.repeat).toMatchObject({
      number: 2,
      mediaId: 'm1',
      text: 'Halaman 2 sama dengan halaman 1.',
    });
    expect(view.rows.map((row) => row.why)).toEqual([
      ['Lebih dari pesanan'],
      ['Lebih dari pesanan'],
      [],
      [],
    ]);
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
      outside: 'Rp\u00a0200.000 tidak ikut diterima',
    });
    expect(notaGap(view.summary)).toBe('Rp\u00a0200.000 tidak ikut diterima');
    expect(notaUnchecked(view.summary)).toBe('3 baris belum dicek');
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
      ' · Diskon nota Rp\u00a050.000 belum dipotong dari harga · Ongkir Rp\u00a025.000 belum masuk harga',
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
    // Every entry listed is counted, the parts not on the nota too, so no more can be to check.
    expect(notaFilterLabels(view)).toEqual({ all: 'Semua (4)', check: 'Perlu dicek (3)' });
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
    const off = matchNota(ORDER, [
      page([line('lcd iphone 11 incell hitam')]),
      page([line('baterai samsung a55')], 900_000),
    ]);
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
    expect(row.why).toEqual(['Kurang jelas di foto']);
    // With no part, its reading alone never settles it: only saying it is no part does.
    expect(notaConfirmLabel(row)).toBe('Tidak diterima');
    expect(notaPartText(row)).toEqual({ text: 'Pilih barang pesanan', pick: true });
    // The one ordered part no line took, still to come in the line's count, is offered.
    expect(row.suggest).toEqual({ itemId: 'bat', name: 'Baterai Samsung A55' });
    const said = notaView(ORDER, pages('read'), matchNota(ORDER, nota), new Set([row.key]))
      .rows[2]!;
    expect([said.check, said.suggest, notaPartText(said).text]).toEqual([
      false,
      null,
      'Tidak diterima',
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
    expect(lcd!.why).toEqual(['Lebih dari pesanan']);
    expect(bat!.why).toEqual(['Hitungan baris tidak cocok']);
    expect(notaConfirmLabel(lcd!)).toBe('Sudah benar');
  });

  test('a line on no part, read clearly, is confirmed as not ordered', () => {
    const row = notaView(
      ORDER,
      pages('read'),
      matchNota(ORDER, [page([line('tempered glass')])]),
      new Set(),
    ).rows[0]!;
    expect(row.why).toEqual(['Tidak dipesan']);
    expect(notaConfirmLabel(row)).toBe('Tidak diterima');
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

describe('what the form is filled with', () => {
  const start = { lcd: 2, bat: 2, cam: 2, done: 0 };
  const photo = (mediaId: string, lines: NotaLine[] | null) => ({
    mediaId,
    result: lines === null ? null : page(lines),
  });

  test('until a page is read it stays the ordinary form, with nothing hidden', () => {
    const waiting = matchPages(ORDER, [photo('a', null)], [], []);
    expect(waiting).toBeNull();
    expect(filledBy(ORDER, waiting, start)).toEqual({ counts: start, prices: {} });
  });

  test('every part received is on a line, one of several added up, or listed as not on the nota', () => {
    const match = matchPages(
      ORDER,
      [
        photo('a', [
          line('lcd iphone 11 incell hitam', { qty: 1 }),
          line('lcd ip 11 inc hitam', { qty: 2, unitRp: 130_000, lineRp: 260_000 }),
        ]),
      ],
      [],
      [],
    )!;
    const { counts, prices } = filledBy(ORDER, match, start);
    expect(counts).toEqual({ lcd: 3, bat: 0, cam: 0, done: 0 });
    expect(prices).toEqual({ lcd: '120000' });
    const view = notaView(ORDER, pages('read'), match, new Set(), { ...counts, done: 1 });
    // The first line carries the part: more than ordered, and priced apart.
    expect(view.rows.map((row) => [row.leads, row.over, row.why])).toEqual([
      [true, true, ['Lebih dari pesanan', 'Harga baris berbeda, diisi rata-rata']],
      [false, false, []],
    ]);
    expect(view.rows.map(notaTogetherText)).toEqual([
      'Gabungan baris 1 dan 2',
      'Sudah dihitung di baris 1',
    ]);
    expect(view.missing.map((one) => one.itemId)).toEqual(['bat', 'cam', 'done']);
  });

  test('a line billed by the lusin leaves the price empty and says so beside any other reason', () => {
    const lusin = line('2 lusin baterai samsung a55', {
      unitRp: 510_000,
      lineRp: 1_020_000,
      sure: false,
    });
    const match = matchPages(ORDER, [photo('a', [lusin])], [], [])!;
    expect(filledBy(ORDER, match, start).prices).toEqual({});
    expect(filledBy(ORDER, match, start, { bat: 24 }).prices).toEqual({ bat: '42500' });
    const [row] = notaView(ORDER, pages('read'), match, new Set()).rows;
    expect(row!.why).toEqual(['Kurang jelas di foto', 'Isi jumlah dan harga per pcs']);
    expect(row!.unitRp).toBeNull();
  });

  test('a page taken away takes its lines along; picks on the other pages stay', () => {
    const first = photo('a', [line('lcd iphone 11 incell hitam')]);
    const second = photo('b', [line('kd-7781 ori')]);
    const picks = [['b.0', 'bat']] as const;
    expect(Object.keys(matchPages(ORDER, [first, second], [], picks)!.fills)).toEqual([
      'lcd',
      'bat',
    ]);
    const left = matchPages(ORDER, [second], [], picks)!;
    expect(Object.keys(left.fills)).toEqual(['bat']);
    expect(matchPages(ORDER, [], [], picks)).toBeNull();
  });

  test('a line said the same on two pages is marked, also when it was said right before', () => {
    const said = [line('lcd iphone 11 incell hitam')];
    const once = matchPages(ORDER, [photo('a', said)], [], [])!;
    const confirmed = new Set(['a.0', partKey('lcd', once.fills['lcd']!)]);
    const twice = matchPages(ORDER, [photo('a', said), photo('b', said)], [], [])!;
    const why = (settled: Set<string>) =>
      notaView(ORDER, pages('read', 'read'), twice, settled).rows.map((row) => row.why);
    const marked = [['Mungkin halaman yang sama difoto dua kali', 'Lebih dari pesanan'], []];
    expect(why(new Set())).toEqual(marked);
    expect(why(confirmed)).toEqual(marked);
    expect(why(new Set(['a.0', partKey('lcd', twice.fills['lcd']!)]))).toEqual([[], []]);
    // Said of the same lines on another part, it says nothing of this one.
    expect(why(new Set(['a.0', partKey('bat', twice.fills['lcd']!)]))).toEqual(marked);
  });

  test('saying one of two lines written the same is right leaves the other where it was', () => {
    const lines = [line('batre samsung a55 ori'), line('batre samsung a55 ori')];
    const keys = (picks: Parameters<typeof matchPages>[3]) =>
      matchPages(ORDER, [photo('a', lines)], [], picks)!.fills['bat']!.map((one) => one.key);
    expect(keys([])).toEqual(['a.0', 'a.1']);
    expect(keys([['a.0', 'bat', true]])).toEqual(['a.0', 'a.1']);
  });

  test('a typed count that a page read later does not agree with is marked', () => {
    const match = matchPages(
      ORDER,
      [
        photo('a', [line('lcd iphone 11 incell hitam', { qty: 1 })]),
        photo('b', [line('lcd ip 11 inc hitam', { qty: 1 })]),
      ],
      [],
      [],
    )!;
    const why = (value: number, on: string[]) =>
      notaView(ORDER, pages('read', 'read'), match, new Set(), {}, { lcd: { value, on } }).rows[0]!
        .why;
    expect(why(1, ['a.0'])).toEqual(['Jumlah di nota 2 pcs']);
    // Typed before anything was read.
    expect(why(1, [])).toEqual(['Jumlah di nota 2 pcs']);
    // Agreeing, or typed over both lines, it is the person's word.
    expect(why(2, ['a.0'])).toEqual([]);
    expect(why(1, ['a.0', 'b.0'])).toEqual([]);
  });

  test('what was typed on a line goes with it; what was typed on the part before stays', () => {
    const before = matchPages(ORDER, [photo('a', [line('lcd iphone 11 incell hitam')])], [], [])!;
    const typed = (on: string[]) => ({ lcd: { value: 5, on } });
    const moved = (on: string[], to: string | null, other = {}) => {
      const after = matchPages(
        ORDER,
        [photo('a', [line('lcd iphone 11 incell hitam')])],
        [],
        [['a.0', to]],
      )!;
      return typedNow(moveTyped({ ...typed(on), ...other }, before, after, 'a.0'), after);
    };
    expect(moved(['a.0'], 'bat')).toEqual({ bat: 5 });
    expect(moved(['a.0'], null)).toEqual({});
    expect(moved([], 'bat')).toEqual({ lcd: 5 });
    // The part's own typed count wins over the line's.
    expect(moved(['a.0'], 'bat', { bat: { value: 3, on: [] } })).toEqual({ bat: 3 });
  });

  test('what was typed on a guessed line goes when another line takes its part, or its page goes', () => {
    const lines = [line('batre samsung a55 ori'), line('kd-7781 ori')];
    const typed = { bat: { value: 7, on: ['a.0'] } };
    const guessed = matchPages(ORDER, [photo('a', lines)], [], [])!;
    expect(typedNow(typed, guessed)).toEqual({ bat: 7 });
    const replaced = matchPages(ORDER, [photo('a', lines)], [], [['a.1', 'bat']])!;
    expect(replaced.fills['bat']!.map((one) => one.key)).toEqual(['a.1']);
    expect(typedNow(moveTyped(typed, guessed, replaced, 'a.1'), replaced)).toEqual({});
    expect(typedNow(typed, null)).toEqual({});
  });

  test('a guess nobody looked at is not kept as the supplier’s words', () => {
    const match = matchPages(
      ORDER,
      [photo('a', [line('lcd iphone 11 incell hitam'), line('batre samsung a55 ori')])],
      [],
      [],
    );
    const texts = (confirmed: string[]) =>
      wordsToKeep(match, new Set(confirmed), []).map((word) => word.text);
    expect(texts([])).toEqual(['lcd iphone 11 incell hitam']);
    expect(texts(['a.1'])).toEqual(['lcd iphone 11 incell hitam', 'batre samsung a55 ori']);
  });
});

describe('goods never ordered', () => {
  const lines = [line('lcd iphone 11 incell hitam'), line('tempered glass a14', { qty: 5 })];
  const read = [{ mediaId: 'a', result: page(lines) }];
  const glass = { id: 'glass', name: 'Tempered glass 9D A14' };

  test('a line is one only where a person put it there, and then fills its count and price', () => {
    const goods = [...ORDER, { ...part('glass', glass.name), qty: 0 }];
    // Added for another line, it is never guessed onto this one.
    expect(matchPages(ORDER, read, [], [], [glass])!.fills['glass']).toBeUndefined();
    const match = matchPages(ORDER, read, [], [['a.1', 'glass']], [glass])!;
    const { counts, prices } = filledBy(goods, match, { lcd: 2 });
    expect([counts['glass'], prices['glass']]).toEqual([5, '100000']);
    const view = notaView(goods, pages('read'), match, new Set(), counts);
    expect(view.rows[1]).toMatchObject({
      itemId: 'glass',
      partName: glass.name,
      unordered: true,
      ordered: null,
      over: false,
      check: false,
    });
    // Every rupiah of the nota is counted in now.
    expect(notaTotals(view.summary)?.outside ?? null).toBeNull();
    expect(view.missing.map((one) => one.itemId)).not.toContain('glass');
  });
});

describe('taking a page away', () => {
  test('asks first when something was read off it', () => {
    expect(removePageCopy({ number: 2, stage: 'read' })?.title).toBe('Hapus halaman 2?');
    expect(removePageCopy({ number: 2, stage: 'reading' })).toBeNull();
  });
});

describe('what is received', () => {
  test('each part’s count times its typed price, nothing for a price not typed', () => {
    expect(receivedRp({ a: 2, b: 3, c: 1 }, { a: '150000', b: '' })).toBe(300_000);
  });
});
