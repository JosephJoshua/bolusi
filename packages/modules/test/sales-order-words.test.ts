// "Isi dari pesan": the words a buyer writes for an item are learned once a person matches them, and
// the next order with the same words finds that item, this buyer's own match first.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

import { attentionFirst, orderNote, orderSaidText, orderShort } from '../src/sales/order-fill.js';
import { matchOrder, wordsToLearn, type OrderFillLine } from '../src/sales/order-match.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { learnedItems, orderWordKey } from '../src/sales/order-words.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function item(h: RepairHarness, name: string): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  return itemId;
}

async function customer(h: RepairHarness, name: string, phone: string): Promise<string> {
  const { customerId } = (await h.sales('addSaleCustomer', { name, phone }, h.cashierId)) as {
    customerId: string;
  };
  return customerId;
}

const found = async (h: RepairHarness, customerId: string | null, said: string[]) =>
  (await h.salesQuery('orderWords', { customerId, said }, h.cashierId)).rows;

describe('words a buyer writes for an item', () => {
  test('are kept in one form: case, spaces and punctuation do not matter', () => {
    expect(orderWordKey('  TG  A14. ')).toBe('tg a14');
    expect(orderWordKey('Case-iP13 (hitam)')).toBe('case ip13 hitam');
    expect(orderWordKey('!!')).toBe('');
  });

  test('the latest match wins, unless an earlier one was this buyer’s own', () => {
    const rows = [
      { said: 'tg a14', itemId: 'mine', customerId: 'yakobus' },
      { said: 'tg a14', itemId: 'theirs', customerId: 'maria' },
    ];
    expect(learnedItems(rows, 'yakobus').get('tg a14')).toEqual({
      said: 'tg a14',
      itemId: 'mine',
      ownBuyer: true,
    });
    expect(learnedItems(rows, null).get('tg a14')?.itemId).toBe('theirs');
  });

  test('a match made at the counter is found again in the next order', async () => {
    const h = await harness(61);
    const glass = await item(h, 'Tempered glass Samsung A14');
    const yakobus = await customer(h, 'Yakobus Wenda', '081234567890');
    await h.sales(
      'learnOrderWords',
      {
        customerId: yakobus,
        lines: [
          { said: 'TG a14', itemId: glass },
          { said: 'tg  A14!', itemId: glass },
        ],
      },
      h.cashierId,
    );
    expect((await h.ownOps()).filter((op) => op.type === 'sales.order_word_learned')).toHaveLength(
      1,
    );
    expect(await found(h, yakobus, ['Tg A14', 'case ip13'])).toEqual([
      { said: 'tg a14', itemId: glass, ownBuyer: true },
    ]);
    expect(await found(h, null, ['tg a14'])).toEqual([
      { said: 'tg a14', itemId: glass, ownBuyer: false },
    ]);
  });

  test('another buyer’s later match does not replace this buyer’s own', async () => {
    const h = await harness(62);
    const glass = await item(h, 'Tempered glass Samsung A14');
    const privacy = await item(h, 'Tempered glass privacy Samsung A14');
    const yakobus = await customer(h, 'Yakobus Wenda', '081234567890');
    const maria = await customer(h, 'Maria Kogoya', '081298765432');
    await h.sales(
      'learnOrderWords',
      { customerId: yakobus, lines: [{ said: 'tg a14', itemId: glass }] },
      h.cashierId,
    );
    await h.sales(
      'learnOrderWords',
      { customerId: maria, lines: [{ said: 'tg a14', itemId: privacy }] },
      h.cashierId,
    );
    expect((await found(h, yakobus, ['tg a14']))[0]).toMatchObject({ itemId: glass });
    expect((await found(h, maria, ['tg a14']))[0]).toMatchObject({ itemId: privacy });
  });

  test('an item archived since is no longer offered', async () => {
    const h = await harness(63);
    const glass = await item(h, 'Tempered glass Samsung A14');
    await h.sales(
      'learnOrderWords',
      { customerId: null, lines: [{ said: 'tg a14', itemId: glass }] },
      h.cashierId,
    );
    await h.runInventory(
      'editItem',
      { itemId: glass, archived: true, name: 'Tempered glass Samsung A14', code: null, fits: [] },
      h.storeOwnerId,
    );
    expect(await found(h, null, ['tg a14'])).toEqual([]);
  });

  test('the server refuses a word learned for an item of no list', async () => {
    const h = await harness(64);
    const glass = await item(h, 'Tempered glass Samsung A14');
    await h.sales(
      'learnOrderWords',
      { customerId: null, lines: [{ said: 'tg a14', itemId: glass }] },
      h.cashierId,
    );
    const op = (await h.ownOps()).find((one) => one.type === 'sales.order_word_learned')!;
    const forged = {
      ...op,
      payload: { ...(op.payload as object), itemId: '0190f0f0-0000-7000-8000-000000000999' },
    } as typeof op;
    const refused = await h.checkRule(forged).then(
      () => null,
      (e: unknown) => refusalKeyOf(e),
    );
    expect(refused).toBe('sales.refusal.itemNotFound');
  });

  test('a technician cannot teach the counter words', async () => {
    const h = await harness(65);
    const glass = await item(h, 'Tempered glass Samsung A14');
    await expect(
      h.sales(
        'learnOrderWords',
        { customerId: null, lines: [{ said: 'tg a14', itemId: glass }] },
        h.technicianId,
      ),
    ).rejects.toThrow();
  });
});

describe('an order read for the cart', () => {
  const glass = {
    itemId: 'glass',
    name: 'Tempered glass 9D Samsung A14',
    onHand: 12,
    productId: null,
  };
  const caseBlack = {
    itemId: 'c-hitam',
    name: 'Softcase iPhone 13 Hitam',
    onHand: 6,
    productId: 'p',
  };
  const caseBlue = { itemId: 'c-biru', name: 'Softcase iPhone 13 Biru', onHand: 2, productId: 'p' };
  const sources = (learned: [string, string][]) => ({
    learned: new Map(
      learned.map(([said, itemId]) => [said, { said, itemId, ownBuyer: true }] as const),
    ),
    item: (itemId: string) =>
      Promise.resolve([glass, caseBlack, caseBlue].find((one) => one.itemId === itemId) ?? null),
    options: () => Promise.resolve([caseBlack, caseBlue]),
    search: (text: string) =>
      Promise.resolve(
        text.includes('case') ? [caseBlack, caseBlue] : text.includes('tg') ? [glass] : [],
      ),
  });

  const match = (
    lines: { said: string; colour?: string }[],
    learned: [string, string][] = [],
    stock = sources(learned),
  ) =>
    matchOrder(
      lines.map(({ said, colour = null }) => ({ said, colour, qty: 1 })) as Parameters<
        typeof matchOrder
      >[0],
      stock,
      (i) => `k${String(i)}`,
    );
  const outcome = (lines: readonly OrderFillLine[]) =>
    lines.map((line) => [line.pick?.itemId ?? null, line.found]);

  test('learned words come first, the colour picks the option, and the unknown is left empty', async () => {
    const lines = await match(
      [{ said: 'TG A14' }, { said: 'softcase ip13', colour: 'Biru' }, { said: 'kabel lightning' }],
      [['tg a14', 'glass']],
    );
    expect(outcome(lines)).toEqual([
      ['glass', 'learned'],
      ['c-biru', 'search'],
      [null, 'none'],
    ]);
  });

  test('a line several items fit, or none plainly does, is left to pick', async () => {
    const lcd = (itemId: string, name: string) => ({ itemId, name, onHand: 3, productId: null });
    const found = [lcd('ip11', 'LCD iPhone 11 Incell'), lcd('y12', 'LCD Vivo Y12')];
    const stock = { ...sources([]), search: () => Promise.resolve(found) };
    // No Vivo Y21 on the list: neither the iPhone nor the Y12 is taken for it.
    expect(outcome(await match([{ said: 'lcd vivo y21' }], [], stock))).toEqual([[null, 'unsure']]);
    // No colour written, or one it does not come in.
    expect(outcome(await match([{ said: 'softcase ip13' }]))).toEqual([[null, 'unsure']]);
    expect(outcome(await match([{ said: 'softcase ip13', colour: 'Merah' }]))).toEqual([
      [null, 'unsure'],
    ]);
    // It says less than the item does: a person says whether the 9D is what was meant.
    expect(outcome(await match([{ said: 'tg a14' }]))).toEqual([[null, 'unsure']]);
  });

  test('words learned for another model than they name are not followed', async () => {
    const lines = await match([{ said: 'tg samsung a15' }], [['tg samsung a15', 'glass']]);
    expect(outcome(lines)).toEqual([[null, 'unsure']]);
  });

  test('only a line a person picked an item for is learned', async () => {
    const [kept, searched, unsure] = await match(
      [{ said: 'tg a14' }, { said: 'softcase ip13', colour: 'Biru' }, { said: 'softcase ip13' }],
      [['tg a14', 'glass']],
    );
    expect(searched!.pick?.itemId).toBe('c-biru');
    expect(wordsToLearn([kept!, searched!, unsure!])).toEqual([]);
    const pick = { itemId: 'c-hitam', name: 'x', onHand: 1 };
    expect(wordsToLearn([{ ...unsure!, pick, byHand: true }])).toEqual([
      { said: 'softcase ip13', itemId: 'c-hitam' },
    ]);
  });
});

describe('the lines of a read order, for the review', () => {
  const line = (key: string, qty: number, onHand: number | null, picked = true): OrderFillLine => ({
    key,
    said: key,
    colour: null,
    written: qty,
    qty,
    pick: picked ? { itemId: key, name: key, onHand } : null,
    found: picked ? 'search' : 'none',
    byHand: false,
  });

  test('lines with nothing found, then lines past stock, come first; the rest keep their order', () => {
    const lines = [
      line('glass', 2, 12),
      line('blue', 3, 2),
      line('charger', 1, 5),
      line('cable', 2, null, false),
      line('jasa', 9, null),
    ];
    expect(attentionFirst(lines).map((one) => one.key)).toEqual([
      'cable',
      'blue',
      'glass',
      'charger',
      'jasa',
    ]);
  });

  test('lines left out are said over the button; a line past stock says so itself, Jasa never', () => {
    const plain = (text: string | null): string | null => text?.replace(/\u00a0/g, ' ') ?? null;
    expect(
      orderNote({ lines: [line('glass', 2, 12), line('jasa', 9, null)], shots: null }),
    ).toBeNull();
    expect(
      plain(
        orderNote({
          lines: [line('glass', 2, 12), line('cable', 2, null, false)],
          shots: null,
        }),
      ),
    ).toBe('Tidak ikut masuk: 2 x cable.');
    expect(
      plain(
        orderNote({
          lines: [line('blue', 3, 2), line('minus', 1, -1), line('cable', 2, null, false)],
          shots: null,
        }),
      ),
    ).toBe('Tidak ikut masuk: 2 x cable.');
  });

  test('more than two lines left out are counted, not named', () => {
    const left = ['tg', 'cable', 'case'].map((said) => line(said, 1, null, false));
    expect(orderNote({ lines: left, shots: null })?.replace(/\u00a0/g, ' ')).toBe(
      '3 barang belum dipilih, tidak ikut masuk.',
    );
  });

  test('a line says what the buyer wrote, and what the store lacks for it', () => {
    const plain = (text: string | null): string | null => text?.replace(/\u00a0/g, ' ') ?? null;
    // The count changed by hand leaves the buyer's own as it was written.
    expect(orderSaidText({ ...line('tg a14', 2, 12), qty: 5 })).toBe('Ditulis: 2 x tg a14');
    expect(plain(orderShort(line('blue', 3, 2)))).toBe('Stok tinggal 2, kurang 1');
    expect(orderShort(line('minus', 1, -1))).toBe('Stok habis');
    expect(orderShort(line('glass', 2, 12))).toBeNull();
    expect(orderShort(line('jasa', 9, null))).toBeNull();
  });

  test('a screenshot not read yet is said, as the lines read so far may go in without it', () => {
    const page = (mediaId: string, stage: 'read' | 'reading') => ({
      mediaId,
      ref: { kind: 'legacy' as const, mediaId },
      stage,
      result: null,
    });
    expect(
      orderNote({
        lines: [line('glass', 2, 12)],
        shots: {
          pages: [page('m1', 'read'), page('m2', 'reading')],
          pick: () => undefined,
          remove: () => undefined,
          again: () => undefined,
        },
      }),
    ).toBe('1 tangkapan layar belum terbaca, tidak dimasukkan.');
  });
});
