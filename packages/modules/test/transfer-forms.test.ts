import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import {
  receiveStart,
  settleCountSet,
  settleProblem,
  settleStart,
  EMPTY_SEND,
} from '../src/inventory/transfers/form.js';
import type { TransferDetailRow } from '../src/inventory/transfers/queries.js';
import {
  requestLines,
  requestMoves,
  sendConsequence,
  sendLineCaption,
} from '../src/inventory/transfers/request-forms.js';
import { acceptsMarkupText, parseMarkup } from '../src/inventory/transfers/shipping-price-forms.js';
import {
  excessLines,
  transferStage,
  transferUndone,
  type TransferLineState,
} from '../src/inventory/transfers/state.js';
import {
  lineProgress,
  lineStatus,
  overSettleCaption,
  receiveCaption,
} from '../src/inventory/transfers/view.js';
import { decisionText, payerChoices } from '../src/inventory/transfers/damage-view.js';
import type { StockRequestRow } from '../src/inventory/transfers/requests.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

/** A Kiriman whose 4 LCDs never arrived. */
const MISSING = {
  stage: 'missing',
  lines: [
    {
      itemId: 'lcd',
      name: 'LCD Redmi Note 10',
      sent: 4,
      arrived: 0,
      broken: 0,
      damaged: 0,
      missing: 4,
    },
  ],
} as unknown as TransferDetailRow;

describe('Selesaikan kiriman', () => {
  test('opens empty: back on the shelf or lost is chosen, never saved unread', () => {
    const start = settleStart(MISSING);
    expect(start).toEqual({ back: {}, lost: {}, arrived: {} });
    expect(settleProblem(MISSING, start, '')).toBe('nothing');
  });

  test('writing off what was put as all back lowers what goes back, instead of staying at 0', () => {
    const start = settleCountSet(MISSING, settleStart(MISSING), 'back', 'lcd', 4);
    const lost = settleCountSet(MISSING, start, 'lost', 'lcd', 4);
    expect(lost.lost).toEqual({ lcd: 4 });
    expect(lost.back).toEqual({ lcd: 0 });
    const split = settleCountSet(MISSING, lost, 'back', 'lcd', 1);
    expect(split).toMatchObject({ back: { lcd: 1 }, lost: { lcd: 3 } });
    // Never beyond what is missing, nor below zero.
    expect(settleCountSet(MISSING, start, 'lost', 'lcd', 9).lost).toEqual({ lcd: 4 });
    expect(settleCountSet(MISSING, start, 'back', 'lcd', -2).back).toEqual({ lcd: 0 });
  });
});

const part = (over: Partial<TransferLineState>): TransferLineState => ({
  itemId: 'lcd',
  name: 'LCD Redmi Note 10',
  listed: 4,
  sent: 4,
  arrived: 0,
  back: 0,
  lost: 0,
  found: 0,
  arrivedLate: 0,
  broken: 0,
  damaged: 0,
  charged: 0,
  missing: 0,
  ...over,
});
const plain = (text: string) => text.replace(/\s+/gu, ' ');

/** Sent from this store to Toko B, from its stock. */
const KIRIMAN = {
  place: 'stock',
  direction: 'out',
  fromStoreId: 'a',
  toStoreId: 'b',
} as const;
const STORES = [
  { id: 'a', name: 'Toko A' },
  { id: 'b', name: 'Toko B' },
] as unknown as Parameters<typeof lineProgress>[2];

describe('parts that turned up late', () => {
  test('settled as arrived, they no longer read as lost or back in stock', () => {
    const found = part({ arrived: 4, lost: 2, found: 2 });
    expect(lineStatus(found, 'done')).toBeNull();
    const late = part({ arrived: 4, back: 4, arrivedLate: 4 });
    expect(plain(lineProgress(late, KIRIMAN, STORES))).toBe('4 dari 4 sampai');
    expect(
      plain(lineProgress(part({ arrived: 3, back: 2, arrivedLate: 1 }), KIRIMAN, STORES)),
    ).toBe('3 dari 4 sampai · 1 kembali ke stok');
  });

  test('broken pieces arrived too, and say which store pays for them', () => {
    const waiting = part({ arrived: 3, broken: 1, missing: 1 });
    expect(plain(lineProgress(waiting, KIRIMAN, STORES))).toBe('4 dari 4 sampai');
    const settled = part({ sent: 6, arrived: 5, damaged: 1, charged: 1 });
    expect(plain(lineProgress(settled, KIRIMAN, STORES))).toBe(
      '6 dari 6 sampai · 1 rusak, ditanggung toko ini · 1 rusak, ditanggung Toko B',
    );
    expect(plain(lineProgress(settled, { ...KIRIMAN, direction: 'in' }, STORES))).toBe(
      '6 dari 6 sampai · 1 rusak, ditanggung Toko A · 1 rusak, ditanggung toko ini',
    );
  });

  test('a cancelled Kiriman whose parts are at the other store reads as done', () => {
    expect(transferStage(true, [part({ back: 4 })])).toBe('cancelled');
    expect(transferStage(true, [part({ arrived: 4, back: 4, arrivedLate: 4 })])).toBe('done');
    expect(transferStage(true, [part({ arrived: 4, back: 4, missing: -4 })])).toBe('over');
  });

  test('receiving opens at what is still awaited, not at what the sender wrote off', () => {
    const closed = part({ arrived: 1, lost: 2, back: 1 });
    const start = receiveStart({ lines: [closed] } as unknown as TransferDetailRow);
    expect(start).toEqual({ lcd: 0 });
    expect(plain(receiveCaption(closed, 0))).toBe('2 dicatat hilang · 1 diambil kembali pengirim');
    expect(plain(receiveCaption(part({ missing: 4 }), 3))).toBe('Dikirim 4 · 1 belum sampai');
    expect(plain(receiveCaption(part({ arrived: 1, lost: 1, missing: 2 }), 2))).toBe(
      'Masih ditunggu 2 · 1 dicatat hilang',
    );
  });

  test('settling an excess says what it takes off this stock: nothing for what was written off', () => {
    const lost = part({ arrived: 4, lost: 2, missing: -2 });
    expect(excessLines(lost, 2)).toEqual([{ outcome: 'found', qty: 2 }]);
    expect(overSettleCaption(lost, 2, 'stock')).toBe(
      'Sudah dicatat hilang, jadi stok toko ini tidak berubah',
    );
    expect(overSettleCaption(part({ arrived: 4, back: 4, missing: -4 }), 4, 'stock')).toBe(
      'Dikurangi dari stok toko ini',
    );
    expect(overSettleCaption(part({ arrived: 4, back: 1, lost: 1, missing: -2 }), 2, 'stock')).toBe(
      '1 dikurangi dari stok toko ini, sisanya sudah dicatat hilang',
    );
  });

  test('a Kiriman written off in full is out of the way of the one sent in its place', () => {
    expect(transferUndone([part({ lost: 3, back: 1 })])).toBe(true);
    expect(transferUndone([part({ lost: 3, missing: 1 })])).toBe(false);
    expect(transferUndone([part({ arrived: 1, lost: 3 })])).toBe(false);
  });
});

test('a markup is a whole percent: "12,5" is refused, never read as 125', () => {
  expect(parseMarkup('12,5')).toBeUndefined();
  expect(parseMarkup('12.5')).toBeUndefined();
  expect(parseMarkup('12')).toBe(12);
  // The field keeps the comma while it is typed, so the refusal is about what is on screen.
  expect(['12', '12,', '12,5'].every(acceptsMarkupText)).toBe(true);
  expect(acceptsMarkupText('1234')).toBe(false);
});

describe('Kirim barang', () => {
  test('the footer names the chosen store', () => {
    const stores = [{ id: 'toko', name: 'Toko Biak' }];
    expect(sendConsequence({ ...EMPTY_SEND, toStoreId: 'toko' }, false, stores)).toContain(
      'Toko Biak',
    );
    expect(sendConsequence(EMPTY_SEND, false, stores)).toBe('Stok toko ini langsung berkurang.');
  });

  test('more than is in stock says the stock and how many it is over', () => {
    const caption = sendLineCaption({ itemId: 'lcd', name: 'LCD', onHand: 2, qty: 5 }, false)!;
    expect([plain(caption.text), caption.warning]).toEqual([
      'Stok di sini 2 · Lebih 3 dari stok. Periksa jumlahnya.',
      true,
    ]);
  });
});

describe('a request from another store', () => {
  const row: StockRequestRow = {
    id: 'r1',
    direction: 'in',
    storeId: 'gudang',
    fromStoreId: 'toko',
    lineCount: 1,
    qty: 4,
    sentQty: 4,
    note: null,
    createdAt: Date.UTC(2026, 11, 13, 6, 0),
    createdByName: null,
    closedAs: 'sent',
    closedAt: Date.UTC(2026, 11, 13, 7, 0),
    closedByName: null,
    closeReason: null,
    transferId: 't1',
  };

  test('names no one this device does not know, rather than "oleh" and nothing', () => {
    const lines = requestLines(row);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toMatch(/oleh\s*$/);
    expect(requestLines({ ...row, createdByName: 'Sari Mandacan' })[0]).toMatch(
      /oleh Sari Mandacan$/,
    );
  });
});

describe('Minta barang', () => {
  const line = { itemId: 'lcd', name: 'LCD Redmi Note 10', onHand: 0, qty: 3 };
  const gudang = { name: 'Gudang Jakarta', onHand: new Map([['lcd', 2]]) };

  test("asking names what the asked store holds beside this store's own stock", () => {
    const own = sendLineCaption(line, true)!;
    expect([own.text.replace(/\s/gu, ' '), own.warning]).toEqual(['Stok di sini 0', false]);
    const caption = sendLineCaption({ ...line, qty: 2 }, true, gudang)!;
    expect(caption.text.replace(/\s+/gu, ' ')).toBe('Stok di sini 0 · Stok Gudang Jakarta: 2');
    expect(caption.warning).toBe(false);
  });

  test('asking for more than that store holds warns', () => {
    expect(sendLineCaption(line, true, gudang)?.warning).toBe(true);
  });
});

describe('answering a Permintaan', () => {
  const runtime = { hasPermission: () => true };
  const asked = (onHand: number) =>
    ({ direction: 'in', closedAs: null, lines: [{ onHand }, { onHand: 0 }] }) as const;

  test('a store holding some of the parts may send them', () => {
    expect(requestMoves(asked(2), runtime)).toMatchObject({
      send: true,
      decline: true,
      nothingHere: false,
    });
  });

  test('a store holding none has nothing to send: it declines or counts first, and is told so', () => {
    expect(requestMoves(asked(0), runtime)).toMatchObject({
      send: false,
      decline: true,
      nothingHere: true,
    });
    // The asker is never told that: the stock is not theirs.
    expect(requestMoves({ ...asked(0), direction: 'out' }, runtime)).toMatchObject({
      withdraw: true,
      nothingHere: false,
    });
  });
});

describe('who pays for broken pieces', () => {
  const said = (atGudang: boolean, worth: { cost: number | null; price: number | null }) =>
    payerChoices({ toStoreId: 'b' }, STORES, atGudang, worth).map((choice) => plain(choice.hint));

  test('each answer leads with the store that loses, and how much where it is known', () => {
    expect(said(true, { cost: 100_000, price: 115_000 })).toEqual([
      'Toko ini rugi Rp 100.000, Toko B tidak membayar. Barangnya masuk ke Rusak di sini.',
      'Toko B tetap membayar Rp 115.000. Barangnya masuk ke Rusak di sana.',
    ]);
    expect(said(false, { cost: null, price: null })).toEqual([
      'Toko ini yang rugi, Toko B tidak membayar. Barangnya masuk ke Rusak di sini.',
      'Toko B yang rugi. Barangnya masuk ke Rusak di sana.',
    ]);
  });

  test('what is about to stand names each store and its pieces', () => {
    const transfer = {
      toStoreId: 'b',
      lines: [
        part({ broken: 1, missing: 1 }),
        part({ itemId: 'bat', name: 'Baterai', broken: 2, missing: 2 }),
      ],
    } as unknown as TransferDetailRow;
    expect(plain(decisionText(transfer, { lcd: 'sender', bat: 'receiver' }, STORES))).toBe(
      'Toko ini menanggung LCD Redmi Note 10 × 1. Toko B menanggung Baterai × 2. Keputusan ini tidak bisa diubah.',
    );
  });
});
