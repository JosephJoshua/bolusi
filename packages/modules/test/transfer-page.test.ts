// A Kiriman's page is described once (inventory/transfers/transfer-page.ts) and drawn by the phone
// and the PC, so what it shows and offers in each state is checked here for both.
import { formatDayTime, initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { INVENTORY_PERMISSION, type TransferStage } from '../src/inventory/constants.js';
import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import type { TransferArrivalRow, TransferDetailRow } from '../src/inventory/transfers/queries.js';
import type { ShippingPriceRow } from '../src/inventory/transfers/shipping-price-queries.js';
import { transferActions, type TransferLineState } from '../src/inventory/transfers/state.js';
import { packingListDocument } from '../src/inventory/transfers/packing-list.js';
import { transferPage, type TransferMove } from '../src/inventory/transfers/transfer-page.js';
import type { RecordPage } from '../src/screen-kit/record-page.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 6, 20) - 9 * 3_600_000;
const stores = [
  { id: 'gudang', name: 'Gudang Sorong' },
  { id: 'toko', name: 'Toko Jayapura' },
];

const line = (over: Partial<TransferLineState> = {}): TransferLineState => ({
  itemId: 'lcd',
  name: 'LCD Redmi 9',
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
  missing: 4,
  ...over,
});
const row = (
  direction: 'in' | 'out',
  stage: TransferStage,
  over: Partial<TransferDetailRow> = {},
): TransferDetailRow => {
  const lines = over.lines ?? [line()];
  return {
    id: 'tr-1',
    transferNumber: 'TR-M2X-0018',
    direction,
    fromStoreId: 'gudang',
    toStoreId: 'toko',
    stage,
    lineCount: 1,
    sentQty: 4,
    arrivedQty: 0,
    missingQty: 4,
    sentAt: TODAY - 3 * DAY,
    sentBy: 'u-1',
    sentByName: 'Andi',
    expectedOn: null,
    note: null,
    carrier: null,
    resi: null,
    boxes: null,
    cancelledAt: null,
    cancelledByName: null,
    cancelReason: null,
    place: 'stock',
    brokenQty: 0,
    arrivals: [],
    damages: [],
    settlements: [],
    can: transferActions({ stage, lines, cancelled: stage === 'cancelled' }),
    ...over,
    lines,
  };
};
const arrival: TransferArrivalRow = {
  id: 'ar-1',
  at: TODAY - DAY,
  userId: 'u-2',
  userName: 'Siti',
  note: null,
  lines: [{ itemId: 'lcd', name: 'LCD Redmi 9', qty: 3 }],
  voidedAt: null,
  voidedByName: null,
  voidReason: null,
  settlementId: null,
};
const price = (over: Partial<ShippingPriceRow> = {}): ShippingPriceRow => ({
  itemId: 'lcd',
  name: 'LCD Redmi 9',
  qty: 4,
  average: 100_000,
  percent: 10,
  setPrice: null,
  price: 110_000,
  arrived: false,
  ...over,
});

const owner = { hasPermission: () => true };
const nobody = { hasPermission: () => false };
const pageOf = (
  of: TransferDetailRow,
  over: Partial<Parameters<typeof transferPage>[1]> = {},
): RecordPage<TransferMove> =>
  transferPage(of, {
    who: owner,
    stores,
    now: TODAY,
    prices: null,
    setsPrices: false,
    prints: false,
    ...over,
  });
const priced = (of: TransferDetailRow, rows: readonly ShippingPriceRow[], setsPrices = true) =>
  pageOf(of, {
    prices: { query: { status: 'ready', data: rows }, onRetry: () => undefined },
    setsPrices,
  });
const linesOf = (page: RecordPage<TransferMove>) => {
  const found = page.blocks.find((block) => block.id === 'lines');
  if (found?.kind !== 'rows') throw new Error('no parts');
  return found;
};
const offered = (page: RecordPage<TransferMove>) => ({
  primary: page.primary?.id ?? null,
  more: page.more?.moves.map((move) => move.id) ?? [],
  last: page.last.map((move) => move.id),
  quiet: linesOf(page).action?.id ?? null,
});
const blocks = (page: RecordPage<TransferMove>) => page.blocks.map((block) => block.id);

test('on its way: the receiver receives, the sender cancels, notes how it travels or settles quietly', () => {
  const incoming = pageOf(row('in', 'sent'));
  expect(incoming.title).toBe('Dari Gudang Sorong');
  expect(offered(incoming)).toEqual({ primary: 'receive', more: [], last: [], quiet: null });
  expect(blocks(incoming)).toEqual(['lines', 'history']);

  const outgoing = pageOf(row('out', 'sent'));
  expect(outgoing.title).toBe('Ke Toko Jayapura');
  expect(offered(outgoing)).toEqual({
    primary: null,
    more: [],
    last: ['cancel'],
    quiet: 'settleQuiet',
  });
  expect(outgoing.blocks[0]).toMatchObject({
    id: 'tracking',
    details: [],
    action: { id: 'track', label: 'Isi info' },
  });
  // Nothing is short while it is all still on its way.
  expect(linesOf(outgoing).rows[0]).toMatchObject({
    detail: '0 dari 4 sampai',
    warning: null,
    amount: null,
  });
});

test('partly arrived: the sender settles what is short, the receiver may void the arrival', () => {
  const partial = { arrivals: [arrival], lines: [line({ arrived: 3, missing: 1 })] };
  const outgoing = pageOf(row('out', 'partial', partial));
  expect(offered(outgoing)).toEqual({ primary: 'settle', more: [], last: [], quiet: null });
  expect(outgoing.primary?.label).toBe('Catat kekurangan');
  expect(linesOf(outgoing).rows[0]).toMatchObject({
    detail: '3 dari 4 sampai',
    warning: '1 belum sampai',
  });
  const incoming = pageOf(row('in', 'partial', partial));
  expect(offered(incoming)).toEqual({
    primary: 'receive',
    more: ['voidArrival'],
    last: [],
    quiet: null,
  });
  expect(incoming.more?.moves[0]?.move).toEqual({ kind: 'voidArrival', arrival });
  expect(incoming.blocks.at(-1)).toMatchObject({
    kind: 'history',
    beside: true,
    events: [
      { title: 'Diterima: 3 pcs', meta: `${formatDayTime(arrival.at)} · Siti` },
      { title: 'Dikirim: 4 pcs', meta: `${formatDayTime(TODAY - 3 * DAY)} · Andi` },
    ],
  });
});

test('parts written off stay in sight on a transfer that is done', () => {
  const done = row('out', 'done', { lines: [line({ arrived: 3, lost: 1, missing: 0 })] });
  expect(linesOf(pageOf(done)).rows[0]).toMatchObject({
    detail: '3 dari 4 sampai',
    warning: '1 hilang',
  });
});

test('whoever holds no right to it only reads it', () => {
  for (const [direction, stage] of [
    ['in', 'sent'],
    ['out', 'sent'],
    ['in', 'partial'],
    ['out', 'over'],
  ] as const) {
    const page = pageOf(row(direction, stage, { arrivals: [arrival] }), { who: nobody });
    expect(offered(page)).toEqual({ primary: null, more: [], last: [], quiet: null });
    expect(blocks(page)).not.toContain('tracking');
  }
  // Receiving is its own right, apart from sending.
  const receiver = { hasPermission: (id: string) => id === INVENTORY_PERMISSION.receive };
  expect(offered(pageOf(row('in', 'sent'), { who: receiver })).primary).toBe('receive');
  expect(offered(pageOf(row('out', 'sent'), { who: receiver })).last).toEqual([]);
});

test('late says so once, in the warning; more than was sent takes its place', () => {
  const late = pageOf(row('in', 'sent', { expectedOn: TODAY - 2 * DAY }));
  expect(late.warning?.id).toBe('lateHint');
  expect(late.warning?.text).toContain('Terlambat 2 hari');
  expect(late.chip.label).toBe('Dalam perjalanan');
  const over = pageOf(row('out', 'over', { lines: [line({ arrived: 5, missing: -1 })] }));
  expect(over.warning?.id).toBe('overHint');
  expect(over.warning?.text).toBe('Jumlah yang sampai melebihi yang dikirim.');
  expect(over.primary?.label).toBe('Selesaikan kiriman');
  expect(linesOf(over).rows[0]?.warning).toBe('Lebih 1');
  expect(pageOf(row('in', 'done')).warning).toBeNull();
});

test('more accounted for than sent says how that came about', () => {
  const text = (over: Partial<TransferDetailRow>) => pageOf(row('out', 'over', over)).warning?.text;
  expect(text({ cancelledAt: TODAY, lines: [line({ arrived: 4, back: 4, missing: -4 })] })).toBe(
    'Kiriman ini dibatalkan, tetapi barangnya sampai di toko tujuan.',
  );
  expect(text({ lines: [line({ arrived: 4, lost: 1, missing: -1 })] })).toBe(
    'Barang yang dicatat hilang atau kembali ternyata sampai.',
  );
});

test('settling beside a decision on broken pieces says what it settles, as leading with it does', () => {
  const lines = [line({ arrived: 4, broken: 1, missing: -1 })];
  const page = pageOf(row('out', 'over', { lines, brokenQty: 1, missingQty: 0 }));
  expect(offered(page)).toMatchObject({ primary: 'decide', quiet: 'settleQuiet' });
  const alone = pageOf(row('out', 'over', { lines: [line({ arrived: 5, missing: -1 })] }));
  expect(linesOf(page).action?.label).toBe(alone.primary?.label);
});

test('a finished Kiriman does not lead with receiving: parts that turn up wait in the menu', () => {
  const lines = [line({ arrived: 3, lost: 1, missing: 0 })];
  expect(offered(pageOf(row('in', 'done', { lines, arrivals: [arrival] })))).toEqual({
    primary: null,
    more: ['receive', 'voidArrival'],
    last: [],
    quiet: null,
  });
  expect(offered(pageOf(row('in', 'done', { lines: [line({ arrived: 4, missing: 0 })] })))).toEqual(
    { primary: null, more: [], last: [], quiet: null },
  );
});

test('harga kirim: each part at what the store pays for it, adding up to the total', () => {
  const two = row('out', 'sent', {
    lines: [line(), line({ itemId: 'bat', name: 'Baterai', sent: 2, missing: 2 })],
  });
  const battery = price({
    itemId: 'bat',
    name: 'Baterai',
    qty: 2,
    setPrice: 50_000,
    price: 50_000,
  });
  const lines = linesOf(priced(two, [price(), battery]));
  expect(lines.rows.map((each) => each.amount)).toEqual([440_000, 100_000]);
  expect(lines.totals).toMatchObject([{ id: 'shippingTotal', amount: 540_000 }]);
  expect(lines.rows[0]?.detail?.replace(/\u00a0/g, ' ').split('\n')).toEqual([
    '0 dari 4 sampai',
    'Rp 110.000 / pcs',
    'Modal Rp 100.000 + markup 10%',
  ]);
  expect(lines.rows.map((each) => each.action?.move.kind)).toEqual(['price', 'price']);

  // A part nothing prices leaves the total out rather than short.
  const unknown = linesOf(priced(two, [price({ average: null, price: null }), battery]));
  expect(unknown.rows[0]).toMatchObject({ amount: null, action: { move: { kind: 'price' } } });
  expect(unknown.totals).toEqual([]);
});

test('a price is set by whoever may, until the part has arrived with one', () => {
  const sent = row('out', 'sent');
  const action = (page: RecordPage<TransferMove>) => linesOf(page).rows[0]?.action;
  expect(action(priced(sent, [price()], false))).toBeUndefined();
  expect(action(priced(sent, [price({ arrived: true })]))).toBeUndefined();
  expect(
    action(priced(sent, [price({ arrived: true, average: null, price: null })])),
  ).toBeDefined();
  expect(action(priced(row('out', 'cancelled'), [price()]))).toBeUndefined();
});

test('prices that cannot be read here leave the Kiriman itself readable', () => {
  const page = pageOf(row('out', 'sent'), {
    prices: { query: { status: 'loading' }, onRetry: () => undefined },
  });
  expect(blocks(page)).toEqual(['tracking', 'lines', 'shippingPrice', 'history']);
  expect(linesOf(page)).toMatchObject({ rows: [{ amount: null }], totals: [] });
});

test('the day it should arrive reads as every day on a screen does', () => {
  const facts = blocksOf(row('out', 'sent', { expectedOn: TODAY + DAY }));
  expect(facts).toContain('Besok');
  expect(blocksOf(row('out', 'sent', { expectedOn: TODAY + 9 * DAY }))).toContain('29\u00a0Jul');
});

function blocksOf(of: Parameters<typeof pageOf>[0]): readonly string[] {
  return pageOf(of).blocks.flatMap((block) =>
    block.kind === 'details' ? block.details.map((detail) => detail.value) : [],
  );
}

const header = { name: 'Bolusi Gudang', lines: [], logo: null };

test('the packing list is printed by the sender, on a device that prints, until something arrived', () => {
  const offered = (of: TransferDetailRow, prints = true) =>
    pageOf(of, { prints }).secondary?.move.kind;
  expect(offered(row('out', 'sent'))).toBe('packingList');
  expect(offered(row('out', 'sent'), false)).toBeUndefined();
  expect(offered(row('in', 'sent'))).toBeUndefined();
  expect(offered(row('out', 'partial'))).toBeUndefined();
  expect(offered(row('out', 'cancelled'))).toBeUndefined();
});

test('the packing list names the goods, how many and where to, with room to count and no price', () => {
  const sent = row('out', 'sent', {
    note: 'Awas pecah',
    carrier: 'JNE',
    boxes: 2,
    expectedOn: TODAY,
  });
  const doc = packingListDocument(sent, 'Toko Jayapura', header);
  const text = JSON.stringify(doc);
  for (const said of ['Toko Jayapura', 'Awas pecah', 'JNE', 'LCD Redmi 9']) {
    expect(text).toContain(said);
  }
  expect(text).toContain('20/07/2026');
  expect(text).not.toContain('Rp');
  const table = doc.blocks.find((block) => block.kind === 'table');
  expect(table?.columns.at(-1)).toMatchObject({ label: 'Sampai', size: 'write' });
});
