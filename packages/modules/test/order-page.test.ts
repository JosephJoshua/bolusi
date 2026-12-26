// An order's page is described once (purchasing/order-page.ts) and drawn by the phone and the PC,
// so what it shows and offers in each state is checked here for both.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { PURCHASING_PERMISSION } from '../src/purchasing/constants.js';
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import {
  orderPage,
  type OrderMove,
  type OrderPageBill,
  type OrderPart,
} from '../src/purchasing/order-page.js';
import type { OrderDetailRow, ReceiptCostRow, ReceiptRow } from '../src/purchasing/queries.js';
import type { RecordBlock, RecordPage } from '../src/screen-kit/record-page.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 6, 20) - 9 * 3_600_000;

const holding = (...held: readonly string[]) => ({
  hasPermission: (id: string) => held.includes(id),
});
const everything = { hasPermission: () => true };
const kasir = holding(INVENTORY_PERMISSION.receive);

const lineOf = (qty: number, received: number) => ({
  itemId: 'lcd',
  name: 'LCD Redmi 9',
  qty,
  received,
  returned: 0,
  inPack: null,
  itemPack: null,
});
const receipt = (id: string, over: Partial<ReceiptRow> = {}): ReceiptRow => ({
  id,
  at: TODAY - DAY,
  userId: 'u-1',
  userName: 'Andi',
  note: null,
  lines: [{ itemId: 'lcd', name: 'LCD Redmi 9', qty: 2 }],
  voidedAt: null,
  reversible: true,
  voidedByName: null,
  voidReason: null,
  ...over,
});
const order = (over: Partial<OrderDetailRow> = {}): OrderDetailRow => ({
  id: 'o-1',
  orderNumber: 'PO-W4M-0001',
  supplierId: 's-1',
  supplierName: 'Sinar Sparepart',
  status: 'ordered',
  stage: 'ordered',
  lineCount: 1,
  orderedQty: 4,
  receivedQty: 0,
  createdAt: TODAY - 3 * DAY,
  orderedAt: TODAY - 3 * DAY,
  overdueDays: null,
  supplierPhone: null,
  note: null,
  createdBy: 'u-1',
  createdByName: 'Andi',
  aiDrafted: false,
  cancelledAt: null,
  cancelReason: null,
  lines: [lineOf(4, 0)],
  unordered: [],
  receipts: [],
  notaPhotos: [],
  supplierWords: [],
  ...over,
});
const received = (over: Partial<OrderDetailRow> = {}): OrderDetailRow =>
  order({ stage: 'received', lines: [lineOf(4, 4)], receipts: [receipt('r-1')], ...over });

const cost = (id: string, unitCost: number | null): ReceiptCostRow => ({
  receiptId: 'r-1',
  at: TODAY - DAY,
  movementId: id,
  itemId: 'lcd',
  name: 'LCD Redmi 9',
  qty: 2,
  unitCost,
  totalCost: null,
  pricedAt: TODAY - DAY,
});
const bill = (id: string, total: number, itemIds: readonly string[] = []): OrderPageBill => ({
  itemIds,
  id,
  billNumber: `TG-W4M-${id}`,
  supplierId: 's-1',
  supplierName: 'Sinar Sparepart',
  supplierRef: 'SJ-0912',
  orderId: 'o-1',
  orderNumber: 'PO-W4M-0001',
  billedOn: TODAY,
  dueOn: null,
  status: 'open',
  total,
  paid: 0,
  balance: total,
  opening: false,
  createdAt: TODAY,
  updatedAt: TODAY,
});

const read = <TRow>(...data: readonly TRow[]): OrderPart<TRow> => ({
  query: { status: 'ready', data },
  onRetry: () => undefined,
});
const loading: OrderPart<never> = { query: { status: 'loading' }, onRetry: () => undefined };
const notHere: OrderPart<never> = {
  query: { status: 'error', code: 'NOT_ON_DEVICE' },
  onRetry: () => undefined,
};

const pageOf = (
  row: OrderDetailRow,
  over: Partial<Parameters<typeof orderPage>[1]> = {},
): RecordPage<OrderMove> =>
  orderPage(row, {
    who: everything,
    bills: read(),
    costs: read(),
    sendLeads: false,
    oneButton: false,
    ...over,
  });
const ids = (page: RecordPage<OrderMove>) => ({
  primary: page.primary?.id ?? null,
  secondary: page.secondary?.id ?? null,
  send: page.send?.id ?? null,
  more: page.more?.moves.map((move) => move.id) ?? [],
  last: page.last.map((move) => move.id),
  blocks: page.blocks.map((block) => block.id),
});
const block = <K extends RecordBlock<OrderMove>['kind']>(
  page: RecordPage<OrderMove>,
  id: string,
  kind: K,
) => {
  const found = page.blocks.find((each) => each.id === id);
  if (found?.kind !== kind) throw new Error(`no ${kind} block ${id}`);
  return found as Extract<RecordBlock<OrderMove>, { readonly kind: K }>;
};

test('a draft is placed or changed, with nothing to bill, send or receive yet', () => {
  const page = pageOf(order({ stage: 'draft', status: 'draft', orderedAt: null, note: 'Cepat' }));
  expect(ids(page)).toEqual({
    primary: 'place',
    secondary: 'edit',
    send: null,
    more: [],
    last: ['cancel'],
    blocks: ['lines'],
  });
  expect(page.last[0]?.label).toBe('Hapus draf');
  expect(page.facts.map((fact) => fact.text)).toEqual(['Catatan: Cepat']);
  expect(block(page, 'lines', 'rows').rows[0]?.count).toEqual({ text: '4 pcs', over: false });
});

test('a placed order is received, and sent; placed just now, sent first', () => {
  expect(ids(pageOf(order()))).toEqual({
    primary: 'receive',
    secondary: null,
    send: 'send',
    more: [],
    last: ['cancel'],
    blocks: ['lines', 'bills'],
  });
  const phone = pageOf(order(), { sendLeads: true, oneButton: true });
  expect(ids(phone)).toMatchObject({ primary: 'sendPrimary', secondary: null, send: null });
  const pc = pageOf(order(), { sendLeads: true });
  expect(ids(pc)).toMatchObject({ primary: 'send', secondary: 'receive', send: null });
});

test('a Kasir only receives, and is told nothing of prices or notas', () => {
  const page = pageOf(order({ stage: 'partial', receipts: [receipt('r-1')] }), {
    who: kasir,
    bills: notHere,
    costs: notHere,
    sendLeads: true,
  });
  expect(ids(page)).toEqual({
    primary: 'receive',
    secondary: null,
    send: null,
    more: [],
    last: [],
    blocks: ['lines', 'receipts'],
  });
});

test('a price a bill sets is changed on that bill, any other on the order', () => {
  const costs = read(cost('m-1', 50_000), { ...cost('m-2', 9_000), itemId: 'pin' });
  const rows = block(
    pageOf(received(), { bills: read(bill('0001', 100_000, ['lcd'])), costs }),
    'costs',
    'rows',
  ).rows;
  expect(rows[0]?.action).toMatchObject({
    label: 'Ubah lewat tagihan TG-W4M-0001',
    move: { kind: 'openBill', billId: '0001' },
  });
  expect(rows[1]?.action).toMatchObject({ label: 'Ubah harga', move: { kind: 'price' } });
});

test('once all came, a missing price leads, then the nota, then nothing', () => {
  const unpriced = pageOf(received(), { costs: read(cost('m-1', 50_000), cost('m-2', null)) });
  expect(unpriced.primary).toMatchObject({
    id: 'fillPrice',
    move: { kind: 'price', line: { movementId: 'm-2' } },
  });
  const priced = read(cost('m-1', 50_000));
  expect(pageOf(received(), { costs: priced }).primary?.id).toBe('newBill');
  expect(pageOf(received(), { costs: priced, bills: read(bill('1', 10)) }).primary).toBeNull();
  // A device without the costs still offers the nota; one still reading offers nothing yet.
  expect(pageOf(received(), { costs: notHere }).primary?.id).toBe('newBill');
  expect(pageOf(received(), { costs: loading }).primary).toBeNull();
  expect(pageOf(received(), { costs: priced, bills: loading }).primary).toBeNull();
  // Someone who sees prices but no notas is not offered one.
  const pricesOnly = holding(INVENTORY_PERMISSION.readCost, PURCHASING_PERMISSION.buy);
  expect(pageOf(received(), { who: pricesOnly, costs: priced }).primary).toBeNull();
});

test('a voided delivery alone leaves no price to fill in and no next step', () => {
  const page = pageOf(
    order({ stage: 'cancelled', receipts: [receipt('r-1', { voidedAt: TODAY })] }),
    { costs: read(cost('m-1', null)) },
  );
  expect(ids(page)).toMatchObject({ primary: null, more: [], last: [] });
  expect(ids(page).blocks).toEqual(['lines', 'bills', 'receipts']);
  expect(block(page, 'lines', 'rows').rows[0]?.count?.text).toBe('0 dari 4');
});

test('once some of it came, each short line says how many are still to come', () => {
  const rows = (row: OrderDetailRow) =>
    block(pageOf(row), 'lines', 'rows').rows.map((line) => line.warning);
  const partial = {
    lines: [lineOf(4, 1), lineOf(2, 2), lineOf(1, 2)],
    receipts: [receipt('r-1')],
  };
  expect(rows(order({ ...partial, stage: 'partial' }))).toEqual(['3 belum datang', null, null]);
  // Nothing is awaited on a cancelled one, and all of it on one only just placed.
  expect(rows(order({ ...partial, stage: 'cancelled' }))).toEqual([null, null, null]);
  expect(rows(order())).toEqual([null]);
});

test('a cancelled order says why, when a reason was given', () => {
  const page = pageOf(order({ stage: 'cancelled', cancelReason: 'Supplier tutup' }));
  expect(page.facts.map((fact) => fact.text)).toEqual(['Supplier tutup']);
});

test('more than ordered is flagged, with the way to send it back for whoever may', () => {
  const over = received({ stage: 'over', lines: [lineOf(4, 5)] });
  expect(pageOf(over).warning).toMatchObject({ id: 'overHint', action: { id: 'returnOver' } });
  expect(pageOf(over, { who: kasir }).warning).toMatchObject({ action: null });
  expect(block(pageOf(over), 'lines', 'rows').rows[0]?.count).toEqual({
    text: '5 dari 4',
    over: true,
  });
});

test('"Lainnya" holds one void for every delivery that stands, parts gone or not, and never the cancel', () => {
  const both = order({
    stage: 'partial',
    receipts: [receipt('r-2'), receipt('r-1'), receipt('r-0', { reversible: false })],
  });
  const page = pageOf(both);
  expect(page.more?.moves).toHaveLength(1);
  expect(page.more?.moves[0]?.move).toMatchObject({
    kind: 'voidReceipt',
    receipts: [{ id: 'r-2' }, { id: 'r-1' }, { id: 'r-0' }],
  });
  expect(ids(page).last).toEqual(['cancel']);
});

test('several notas add up; one stands alone; none is said', () => {
  const two = block(
    pageOf(received(), { bills: read(bill('1', 100_000), bill('2', 50_000)) }),
    'bills',
    'rows',
  );
  expect(two.totals).toMatchObject([{ id: 'bills.total', amount: 150_000 }]);
  expect(two.rows[0]?.open).toEqual({ kind: 'openBill', billId: '1' });
  expect(block(pageOf(received(), { bills: read(bill('1', 1)) }), 'bills', 'rows').totals).toEqual(
    [],
  );
  expect(block(pageOf(received()), 'bills', 'rows').empty).toBeDefined();
});

test('the costs add up what is priced and say how many are not', () => {
  const costs = block(
    pageOf(received(), { costs: read(cost('m-1', 50_000), cost('m-2', null)) }),
    'costs',
    'rows',
  );
  expect(costs.rows.map((row) => [row.amount, row.action?.id])).toEqual([
    [100_000, 'cost.m-1.fix'],
    [null, 'cost.m-2.fill'],
  ]);
  expect(costs.totals).toMatchObject([{ amount: 100_000 }]);
  expect(costs.note?.id).toBe('costUnpriced');
});

test('the same part from two deliveries is told apart by when it came', () => {
  const again = { ...cost('m-2', null), receiptId: 'r-2', at: TODAY - 2 * DAY };
  const details = (...rows: readonly ReceiptCostRow[]) =>
    block(pageOf(received(), { costs: read(...rows) }), 'costs', 'rows').rows.map((r) => r.detail);
  const [first, second] = details(cost('m-1', null), again);
  expect(first).toMatch(/^2\u00a0barang\u00a0· ./);
  expect(second).not.toBe(first);
  expect(details(cost('m-1', null))).toEqual(['2\u00a0barang']);
});

test('what this device cannot read is said in its own section, not in place of the order', () => {
  const page = pageOf(received(), { costs: notHere, bills: loading });
  expect(block(page, 'costs', 'unread').query).toEqual({ status: 'error', code: 'NOT_ON_DEVICE' });
  // A nota can still be recorded while the list loads.
  expect(block(page, 'bills', 'unread').action?.move.kind).toBe('newBill');
});

test('goods that came without being ordered are listed apart, and can go back', () => {
  const page = pageOf(
    order({
      unordered: [{ ...lineOf(0, 5), itemId: 'glass', name: 'Tempered glass' }],
      receipts: [receipt('r-1', { lines: [{ itemId: 'glass', name: 'Tempered glass', qty: 5 }] })],
    }),
  );
  const { rows } = block(page, 'lines', 'rows');
  expect(rows.map((row) => [row.title, row.warning ?? null, row.count?.text])).toEqual([
    ['LCD Redmi 9', '4 belum datang', '0 dari 4'],
    ['Tempered glass', 'Tidak dipesan', '5 pcs'],
  ]);
  // The order still waits for all of what it asked for.
  expect(page.primary?.id).toBe('receive');
  expect(page.last.map((move) => move.id)).toContain('cancel');
});
