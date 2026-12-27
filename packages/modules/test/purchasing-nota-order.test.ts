// "Pesanan dari foto nota": the lines AI read off a nota become an order's lines, each matched to a
// part of Barang, lines of one part added up, and anything unsure left for the person to check.
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import { fillOrderFromNota, type NotaOrderResult } from '../src/purchasing/nota-order-fill.js';
import { EMPTY_ORDER, type OrderDraft } from '../src/purchasing/order-form.js';
import { notaWord } from '../src/purchasing/nota-match.js';
import {
  chooseNotaOrderItem,
  matchNotaOrder,
  notaOrderLines,
  notaSupplier,
  type NotaOrderItem,
  type NotaOrderSources,
} from '../src/purchasing/nota-order.js';

const PARTS: NotaOrderItem[] = [
  { id: 'lcd', name: 'LCD iPhone 11 Incell Hitam', pack: null },
  { id: 'bat', name: 'Baterai Samsung A55', pack: null },
  { id: 'cam', name: 'Kamera belakang Redmi Note 10', pack: null },
  { id: 'tg', name: 'Tempered glass 9D', pack: { name: 'Dus', size: 10 } },
];

const line = (text: string, over: Partial<NotaLine> = {}): NotaLine => ({
  text,
  qty: 2,
  unitRp: 100_000,
  lineRp: 200_000,
  sure: true,
  ...over,
});

const page = (lines: NotaLine[], supplier: string | null = null): ReadNotaRes => ({
  reading: { supplier, number: null, date: null, lines, totalRp: null },
  lineChecks: lines.map(() => true),
  totalCheck: null,
});

/** A parts list whose search offers every part, as a loose device search would. */
const sources = (words: [string, string][] = []): NotaOrderSources => ({
  words: new Map(words.map(([word, itemId]) => [notaWord(word), itemId])),
  item: (itemId) => Promise.resolve(PARTS.find((part) => part.id === itemId) ?? null),
  search: () => Promise.resolve(PARTS),
});

describe('a nota read into an order', () => {
  test('each line takes the part it names, in the nota’s own order', async () => {
    const lines = await matchNotaOrder(
      [page([line('baterai samsung a55', { qty: 3 }), line('lcd iphone 11 incell hitam')])],
      sources(),
    );
    expect(lines.map((one) => [one.key, one.item?.id, one.found, one.check])).toEqual([
      ['0.0', 'bat', 'search', false],
      ['0.1', 'lcd', 'search', false],
    ]);
    expect(notaOrderLines(lines)).toEqual([
      { itemId: 'bat', name: 'Baterai Samsung A55', qty: 3, pack: null, inPacks: false },
      { itemId: 'lcd', name: 'LCD iPhone 11 Incell Hitam', qty: 2, pack: null, inPacks: false },
    ]);
  });

  test('the supplier’s own code is that part outright; without it the line is left to pick', async () => {
    const nota = [page([line('kd-7781 ori')])];
    const unknown = await matchNotaOrder(nota, sources());
    expect(unknown[0]).toMatchObject({ item: null, found: 'none', check: true });
    expect(notaOrderLines(unknown)).toEqual([]);

    const known = await matchNotaOrder(nota, sources([['KD-7781  ORI', 'cam']]));
    expect(known[0]).toMatchObject({ item: PARTS[2], found: 'words', check: false });
  });

  test('lines plainly one part add up; one that only may be it is left to pick', async () => {
    const lines = await matchNotaOrder(
      [
        page([
          line('lcd iphone 11'),
          line('lcd iphone 11 incell hitam'),
          line('lcd ip 11 inc hitam', { qty: 3 }),
        ]),
      ],
      sources(),
    );
    expect(lines.map((one) => [one.item?.id ?? null, one.check])).toEqual([
      [null, true],
      ['lcd', false],
      ['lcd', false],
    ]);
    expect(notaOrderLines(lines)).toMatchObject([{ itemId: 'lcd', qty: 5 }]);
  });

  test('a line said the same on two pages is marked until a person picks its part or leaves one out', async () => {
    const twice = await matchNotaOrder(
      [
        page([line('baterai samsung a55'), line('kd-1'), line('kd-2')]),
        page([line('baterai  samsung a55'), line('kd-3'), line('kd-4')]),
      ],
      sources(),
    );
    const marks = (lines: typeof twice) =>
      lines.filter((one) => one.item !== null).map((one) => [one.repeats, one.check]);
    expect(marks(twice)).toEqual([
      [true, true],
      [false, false],
    ]);
    // A whole page said twice is said of the page.
    const again = page([line('baterai samsung a55')]);
    expect(marks(await matchNotaOrder([again, again], sources()))).toEqual([
      [false, false],
      [false, false],
    ]);
    const both = chooseNotaOrderItem(twice, '0.0', PARTS[1]!);
    expect(marks(both)).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(notaOrderLines(both)).toMatchObject([{ itemId: 'bat', qty: 4 }]);
    const single = chooseNotaOrderItem(twice, '1.0', null);
    expect(marks(single)).toEqual([[false, false]]);
    expect(notaOrderLines(single)).toMatchObject([{ itemId: 'bat', qty: 2 }]);
    // Its part picked before the second photo came settles nothing of it.
    expect(chooseNotaOrderItem(twice, '0.0', PARTS[1]!, false)[0]).toMatchObject({
      repeats: true,
      check: true,
    });
  });

  test('another model than the search offers, or a count in packs, wants a look', async () => {
    const lines = await matchNotaOrder(
      [page([line('kamera belakang redmi note 11'), line('1 lusin baterai samsung a55')])],
      sources([['kamera belakang redmi note 11', 'cam']]),
    );
    expect(lines.map((one) => [one.item?.id, one.check, one.packs])).toEqual([
      ['cam', true, false],
      ['bat', true, true],
    ]);
    const unknown = await matchNotaOrder([page([line('lcd iphone 12 incell')])], sources());
    expect(unknown[0]).toMatchObject({ item: null, check: true });
  });

  test('a pack beside a part’s words does not hide the part from the search', async () => {
    const strict: NotaOrderSources = {
      ...sources(),
      search: (text) => Promise.resolve(/lusin/.test(text) ? [] : PARTS),
    };
    const [found] = await matchNotaOrder([page([line('baterai samsung a55 1 lusin')])], strict);
    expect(found).toMatchObject({ item: { id: 'bat' }, packs: true, check: true });
  });

  test('a line read unclearly, or whose count was not read, is marked even when its part is sure', async () => {
    const lines = await matchNotaOrder(
      [
        page([
          line('baterai samsung a55', { sure: false }),
          line('lcd iphone 11 incell hitam', { qty: null }),
        ]),
      ],
      sources(),
    );
    expect(lines.map((one) => [one.item?.id, one.qty, one.check])).toEqual([
      ['bat', 2, true],
      ['lcd', 1, true],
    ]);
  });

  test('several pages are one nota, and a part sold in packs is still ordered in pieces', async () => {
    const lines = await matchNotaOrder(
      [page([line('baterai samsung a55')]), page([line('tempered glass 9d', { qty: 20 })])],
      sources(),
    );
    expect(lines.map((one) => one.key)).toEqual(['0.0', '1.0']);
    expect(notaOrderLines(lines)[1]).toEqual({
      itemId: 'tg',
      name: 'Tempered glass 9D',
      qty: 20,
      pack: { name: 'Dus', size: 10 },
      inPacks: false,
    });
  });

  test('the person’s part takes over a guess, adds to a sure line, or is left out', async () => {
    const lines = await matchNotaOrder(
      [page([line('baterai samsung a55 ori'), line('kd-7781 ori'), line('tempered glass 9d')])],
      sources(),
    );
    expect(lines[0]).toMatchObject({ item: PARTS[1], check: true });
    const moved = chooseNotaOrderItem(lines, '0.1', PARTS[1]!);
    expect(moved.map((one) => [one.item?.id ?? null, one.check])).toEqual([
      [null, true],
      ['bat', false],
      ['tg', false],
    ]);
    const added = chooseNotaOrderItem(moved, '0.1', PARTS[3]!);
    expect(notaOrderLines(added)).toMatchObject([{ itemId: 'tg', qty: 4 }]);
    const out = chooseNotaOrderItem(moved, '0.0', null);
    expect(out[0]).toMatchObject({ item: null, check: false });
  });
});

describe('the supplier a nota names', () => {
  const suppliers = [
    { id: 's1', name: 'Sinar Jaya Part' },
    { id: 's2', name: 'Mitra Ponsel Jayapura' },
  ];

  test('is the one on the list that clearly fits, typos and all', () => {
    expect(notaSupplier([page([], 'SINAR JAYA PART')], suppliers)?.id).toBe('s1');
    expect(notaSupplier([page([]), page([], 'Sinar Jya Part')], suppliers)?.id).toBe('s1');
  });

  test('is none when the nota prints no name, or none on the list fits', () => {
    expect(notaSupplier([page([])], suppliers)).toBeNull();
    expect(notaSupplier([page([], 'Toko Abadi')], suppliers)).toBeNull();
  });
});

describe('an order filled from its nota again', () => {
  const drafted = (itemId: string, qty: number) => ({
    itemId,
    name: itemId,
    qty,
    pack: null,
    inPacks: false,
  });
  /** What the review ends with: each page's parts, and the pages it could read. */
  const nota = (
    pages: Readonly<Record<string, readonly (readonly [itemId: string, qty: number])[]>>,
    read = Object.keys(pages),
  ): NotaOrderResult => {
    const said = read.flatMap((id) => pages[id]!.map(([itemId, qty]) => ({ id, itemId, qty })));
    const items = [...new Set(said.map((one) => one.itemId))].map((itemId) => {
      const own = said.filter((one) => one.itemId === itemId);
      return {
        itemId,
        qty: own.reduce((sum, one) => sum + one.qty, 0),
        pages: own.map((one) => one.id),
      };
    });
    return {
      supplierId: null,
      lines: items.map((item) => drafted(item.itemId, item.qty)),
      photos: Object.keys(pages).map((mediaId) => ({ mediaId })),
      words: [],
      texts: [],
      read,
      fill: { picks: [], items },
    } as unknown as NotaOrderResult;
  };
  const parts = (draft: OrderDraft) => draft.lines.map((one) => [one.itemId, one.qty]);
  const one = { p1: [['lcd', 2] as const, ['bat', 3] as const] };

  test('what the person took off or changed stays so', () => {
    const first = fillOrderFromNota(EMPTY_ORDER, nota(one));
    const edited = { ...first, lines: [drafted('lcd', 5)] };
    const again = fillOrderFromNota(
      edited,
      nota({
        ...one,
        p2: [
          ['lcd', 4],
          ['cam', 1],
        ],
      }),
    );
    expect(parts(again)).toEqual([
      ['lcd', 5],
      ['cam', 1],
    ]);
  });

  test('a part another page names too is counted from both', () => {
    const first = fillOrderFromNota(EMPTY_ORDER, nota(one));
    expect(parts(fillOrderFromNota(first, nota({ ...one, p2: [['lcd', 4]] })))).toEqual([
      ['lcd', 6],
      ['bat', 3],
    ]);
  });

  test('a page taken away takes its parts, never one the person typed or a page not read now', () => {
    const typed = { ...EMPTY_ORDER, lines: [drafted('bat', 1)] };
    const first = fillOrderFromNota(typed, nota({ ...one, p2: [['cam', 1]] }));
    expect(parts(first)).toEqual([
      ['bat', 1],
      ['lcd', 2],
      ['cam', 1],
    ]);
    const unread = fillOrderFromNota(first, nota({ ...one, p2: [['cam', 1]] }, []));
    expect(parts(unread)).toEqual(parts(first));
    expect(parts(fillOrderFromNota(unread, nota({ p2: [['cam', 1]] })))).toEqual([
      ['bat', 1],
      ['cam', 1],
    ]);
    expect(parts(fillOrderFromNota(unread, nota({})))).toEqual([['bat', 1]]);
  });
});
