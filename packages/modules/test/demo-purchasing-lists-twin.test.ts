/**
 * What Belanja shows in the made-up store (Latihan and the previews) is worked out there a second
 * time (purchasing/demo.tsx). A few weeks of buying are done in both stores here, and every list
 * and record of Belanja must change the same way at each step.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { purchasingModule } from '../src/index.js';
import { madeUpStore, realStore, type TwinStore } from './support/twin-stores.js';
import {
  ANSWERS,
  levelled,
  shownBy,
  soon,
  type Said,
  type Shown,
  type Steps,
  type Watched,
} from './support/twin-reads.js';

const DAY = 86_400_000;
const today = (w: TwinStore) => storeDayBounds(w.now()).start;
const owner = (w: TwinStore) => w.purchasing('owner');
const VOID = { reason: 'Salah catat' };

const item = (name: string, counted: number, kind?: string) => async (w: TwinStore, s: Said) => {
  const inventory = w.inventory('owner');
  const { itemId } = await inventory.run('addItem', {
    name,
    code: null,
    fits: [],
    ...(kind === undefined ? {} : { categoryId: s[kind].categoryId, values: {} }),
  });
  if (counted > 0) await inventory.run('countStock', { counts: [{ itemId, counted }] });
  return { itemId };
};
const line = (s: Said, step: string, qty: number, more: object = {}) => ({
  itemId: s[step].itemId,
  qty,
  ...more,
});
const billOf = (w: TwinStore, s: Said, more: object = {}) => ({
  supplierId: s['supplier'].supplierId,
  orderId: null,
  supplierRef: null,
  billedOn: today(w) - 2 * DAY,
  dueOn: null,
  charges: 0,
  discount: 0,
  note: null,
  lines: [line(s, 'screen', 4, { unitPrice: 100_000 })],
  ...more,
});

/** The latest delivery of a part on the order. */
const delivered = async (w: TwinStore, s: Said, step: string) => {
  const { rows } = await owner(w).query('orderCosts', { orderId: s['draft'].orderId });
  const { movementId } = rows.find((row) => row.itemId === s[step].itemId)!;
  return { movementId };
};

const STEPS: Steps<TwinStore> = {
  bank: (w) => w.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }),
  screens: (w) =>
    w.inventory('owner').run('addCategory', {
      name: 'Layar uji',
      isPart: true,
      fields: [],
      nameFormat: 'Layar uji',
    }),
  screen: item('LCD uji', 12, 'screens'),
  battery: item('Baterai uji', 0),
  cable: item('Kabel titip uji', 0),
  supplier: (w) =>
    owner(w).run('addSupplier', { name: 'Toko Uji', phone: '081234567890', note: 'Dekat pasar' }),
  'other supplier': (w) =>
    owner(w).run('addSupplier', { name: 'Toko Dua', phone: null, note: null }),
  'supplier edited': (w, s) =>
    owner(w).run('editSupplier', {
      supplierId: s['other supplier'].supplierId,
      name: 'Toko Dua Uji',
      phone: '081277788899',
      note: null,
      archived: false,
    }),
  "supplier's warranty": (w, s) =>
    owner(w).run('setSupplierWarranty', { supplierId: s['supplier'].supplierId, days: 14 }),
  "item's warranty": (w, s) =>
    owner(w).run('setItemWarranty', { itemId: s['battery'].itemId, days: 30 }),
  'battery in packs': (w, s) =>
    w.inventory('owner').run('setItemPack', {
      itemId: s['battery'].itemId,
      pack: { name: 'dus', size: 10 },
    }),
  draft: (w, s) =>
    owner(w).run('draftOrder', {
      supplierId: s['supplier'].supplierId,
      note: 'Kirim sore',
      lines: [line(s, 'screen', 3)],
      place: false,
    }),
  'draft edited': (w, s) =>
    owner(w).run('editOrder', {
      orderId: s['draft'].orderId,
      supplierId: s['supplier'].supplierId,
      note: null,
      lines: [line(s, 'screen', 5), line(s, 'battery', 20, { inPack: { name: 'dus', size: 10 } })],
    }),
  'draft placed': (w, s) =>
    owner(w).run('editOrder', {
      orderId: s['draft'].orderId,
      supplierId: s['supplier'].supplierId,
      note: null,
      lines: [line(s, 'screen', 5), line(s, 'battery', 20, { inPack: { name: 'dus', size: 10 } })],
      place: true,
    }),
  'nota photo': (w, s) =>
    owner(w).run('addNotaPhoto', { orderId: s['draft'].orderId, photo: w.receipt() }),
  'part of it came': (w, s) =>
    owner(w).run('receiveOrder', {
      orderId: s['draft'].orderId,
      note: 'Dus penyok',
      lines: [line(s, 'screen', 2, { unitCost: 90_000 })],
      notaWords: [{ itemId: s['screen'].itemId, text: 'LCD UJ' }],
    }),
  'its delivery': (w, s) => delivered(w, s, 'screen'),
  'the rest came': (w, s) =>
    owner(w).run('receiveOrder', {
      orderId: s['draft'].orderId,
      note: null,
      lines: [
        line(s, 'screen', 3, { unitCost: 95_000 }),
        line(s, 'battery', 20, { unitCost: 40_000 }),
      ],
    }),
  'the rest had not come': (w, s) =>
    owner(w).run('voidReceipt', {
      orderId: s['draft'].orderId,
      receiptId: s['the rest came'].receiptId,
      ...VOID,
    }),
  'bill of it': (w, s) =>
    owner(w).run(
      'recordBill',
      billOf(w, s, {
        orderId: s['draft'].orderId,
        supplierRef: 'N-1',
        dueOn: today(w) + 5 * DAY,
        charges: 20_000,
        discount: 10_000,
        lines: [
          line(s, 'screen', 5, { unitPrice: 100_000 }),
          line(s, 'battery', 2, { unitPrice: 400_000, pack: { name: 'dus', size: 10 } }),
        ],
      }),
    ),
  'bill edited': (w, s) =>
    owner(w).run('editBill', {
      billId: s['bill of it'].billId,
      ...billOf(w, s, {
        orderId: s['draft'].orderId,
        supplierRef: 'N-1',
        dueOn: today(w) + 5 * DAY,
        charges: 30_000,
        lines: [
          line(s, 'screen', 5, { unitPrice: 110_000 }),
          line(s, 'battery', 1, { unitPrice: 400_000, pack: { name: 'dus', size: 10 } }),
        ],
      }),
    }),
  // Its bill has a price for it already, which no piece divides evenly.
  'the batteries came': (w, s) =>
    owner(w).run('receiveOrder', {
      orderId: s['draft'].orderId,
      note: null,
      lines: [line(s, 'battery', 7)],
    }),
  'three more came': (w, s) =>
    owner(w).run('receiveOrder', {
      orderId: s['draft'].orderId,
      note: null,
      lines: [line(s, 'battery', 3), line(s, 'screen', 1)],
    }),
  'bill paid in part': (w, s) =>
    owner(w).run('paySupplier', {
      supplierId: s['supplier'].supplierId,
      billId: s['bill of it'].billId,
      amount: 200_000,
      source: 'cash',
      reference: null,
      note: 'Bayar dulu',
    }),
  'paid from the bank': (w, s) =>
    owner(w).run('paySupplier', {
      supplierId: s['supplier'].supplierId,
      billId: s['bill of it'].billId,
      amount: 100_000,
      source: `account:${s['bank'].accountId}`,
      reference: 'TRF-1',
      note: null,
    }),
  'bank payment cancelled': (w, s) =>
    owner(w).run('voidSupplierPayment', {
      paymentId: s['paid from the bank'].paymentId,
      ...VOID,
    }),
  'old bill': (w, s) =>
    owner(w).run('recordOpeningBill', {
      supplierId: s['supplier'].supplierId,
      supplierRef: 'LAMA-7',
      billedOn: today(w) - 40 * DAY,
      dueOn: today(w) - 10 * DAY,
      amount: 300_000,
      note: 'Dari buku',
    }),
  'second bill': (w, s) => owner(w).run('recordBill', billOf(w, s, { supplierRef: 'N-2' })),
  'second bill cancelled': (w, s) =>
    owner(w).run('voidBill', { billId: s['second bill'].billId, ...VOID }),
  'order of the other': (w, s) =>
    owner(w).run('draftOrder', {
      supplierId: s['other supplier'].supplierId,
      note: null,
      lines: [line(s, 'battery', 4)],
      place: true,
    }),
  'order of the other cancelled': (w, s) =>
    owner(w).run('cancelOrder', {
      orderId: s['order of the other'].orderId,
      reason: 'Stok habis',
    }),
  'paid ahead': (w, s) =>
    owner(w).run('paySupplier', {
      supplierId: s['other supplier'].supplierId,
      billId: null,
      amount: 150_000,
      source: 'owner',
      reference: null,
      note: null,
    }),
  'to Rusak': (w, s) =>
    w.inventory('owner').run('moveToRusak', {
      itemId: s['screen'].itemId,
      qty: 3,
      cause: 'supplier',
      note: 'Garis',
    }),
  'screens priced': (w, s) =>
    w.sales('owner').run('setPrices', {
      itemId: s['screen'].itemId,
      prices: [{ categoryId: w.tenantId, price: 200_000 }],
    }),
  'screens under warranty': (w, s) =>
    w.sales('owner').run('setWarranties', {
      warranties: [{ categoryId: s['screens'].categoryId, days: 30 }],
    }),
  'screen sold': (w, s) =>
    w.sales('counter').run('recordSale', {
      customerId: null,
      lines: [line(s, 'screen', 1)],
      payments: [{ account: 'cash', amount: 200_000 }],
    }),
  'screen swapped': (w, s) =>
    w.sales('counter').run('claimWarranty', {
      saleId: s['screen sold'].saleId,
      itemId: s['screen'].itemId,
      qty: 1,
      reason: 'Berkedip',
      cause: 'supplier',
    }),
  returned: (w, s) =>
    owner(w).run('sendReturn', {
      supplierId: s['supplier'].supplierId,
      orderId: s['draft'].orderId,
      reason: 'Rusak dari pabrik',
      lines: [line(s, 'screen', 3, { place: 'rusak' })],
    }),
  'shipping of it': (w, s) =>
    owner(w).run('noteReturnShipping', {
      returnId: s['returned'].returnId,
      courier: 'JNE',
      resi: 'JP55',
      photo: w.receipt(),
      track: true,
      paid: { amount: 30_000, drawer: 'cash', reason: 'Ongkir retur' },
    }),
  'one replaced': (w, s) =>
    owner(w).run('settleReturn', {
      returnId: s['returned'].returnId,
      outcome: 'replaced',
      note: null,
      lines: [line(s, 'screen', 1)],
    }),
  'one refused': (w, s) =>
    owner(w).run('settleReturn', {
      returnId: s['returned'].returnId,
      outcome: 'refused',
      note: 'Segel rusak',
      lines: [line(s, 'screen', 1)],
    }),
  'one credited': (w, s) =>
    owner(w).run('settleReturn', {
      returnId: s['returned'].returnId,
      outcome: 'credited',
      note: null,
      lines: [line(s, 'screen', 1)],
      credit: { amount: 80_000, billId: s['bill of it'].billId, reference: 'CN-1' },
    }),
  'credit cancelled': (w, s) =>
    owner(w).run('voidSupplierCredit', {
      creditId: s['one credited'].settlementId,
      ...VOID,
    }),
  'refusal undone': (w, s) =>
    owner(w).run('undoReturnAnswer', {
      returnId: s['returned'].returnId,
      settlementId: s['one refused'].settlementId,
      ...VOID,
    }),
  'sent by mistake': (w, s) =>
    owner(w).run('sendReturn', {
      supplierId: s['supplier'].supplierId,
      orderId: null,
      reason: 'Salah barang',
      lines: [{ itemId: s['screen'].itemId, qty: 1, place: 'stock' }],
    }),
  'cancelled again': (w, s) =>
    owner(w).run('cancelReturn', { returnId: s['sent by mistake'].returnId, ...VOID }),
  'given back': (w, s) =>
    owner(w).run('receiveSupplierRefund', {
      supplierId: s['other supplier'].supplierId,
      amount: 50_000,
      account: 'cash',
      reference: null,
      note: null,
    }),
  'Titip jual': (w, s) =>
    w.inventory('owner').run('setConsignment', {
      itemId: s['cable'].itemId,
      terms: { supplierId: s['supplier'].supplierId, payout: 15_000 },
    }),
  'Titip jual left here': (w, s) =>
    owner(w).run('receiveConsignment', {
      supplierId: s['supplier'].supplierId,
      note: 'Rak depan',
      lines: [line(s, 'cable', 6)],
    }),
  'Titip jual priced': (w, s) =>
    w.sales('owner').run('setPrices', {
      itemId: s['cable'].itemId,
      prices: [{ categoryId: w.tenantId, price: 25_000 }],
    }),
  'Titip jual sold': (w, s) =>
    w.sales('counter').run('recordSale', {
      customerId: null,
      lines: [line(s, 'cable', 2)],
      payments: [{ account: 'cash', amount: 50_000 }],
    }),
  'Titip jual paid': (w, s) =>
    owner(w).run('paySupplier', {
      supplierId: s['supplier'].supplierId,
      consignment: true,
      amount: 15_000,
      source: 'cash',
      reference: null,
      note: null,
    }),
  'Titip jual taken back': (w, s) =>
    owner(w).run('takeBackConsignment', {
      supplierId: s['supplier'].supplierId,
      note: null,
      lines: [line(s, 'cable', 1, { place: 'stock' })],
    }),
  'Gudang paid': (w) =>
    owner(w).run('payGudang', {
      gudangId: w.gudangId,
      amount: 100_000,
      source: 'cash',
      reference: 'G-1',
      note: 'Cicil',
    }),
  'Gudang payment cancelled': (w, s) =>
    owner(w).run('voidGudangPayment', { paymentId: s['Gudang paid'].paymentId, ...VOID }),
  'supplier no longer used': (w, s) =>
    owner(w).run('editSupplier', {
      supplierId: s['other supplier'].supplierId,
      name: 'Toko Dua Uji',
      phone: null,
      note: null,
      archived: true,
    }),
};

const of = 'purchasing';
type Read = Watched<TwinStore>;
const one = (query: string, field: string, step: string, id: string, more: object = {}): Read => ({
  of,
  query,
  input: (_, s) => s[step] && { [field]: s[step][id], ...more },
});
const all = { limit: 100 };

const WATCHED: Readonly<Record<string, Read>> = {
  listSuppliers: { of, query: 'listSuppliers' },
  'listSuppliers, archived too': {
    of,
    query: 'listSuppliers',
    input: () => ({ includeArchived: true }),
  },
  listOrders: { of, query: 'listOrders', input: (w) => ({ ...all, now: soon(w) }) },
  'listOrders, done': {
    of,
    query: 'listOrders',
    input: (w) => ({ ...all, filter: 'done', now: soon(w) }),
  },
  'listOrders, two months later': {
    of,
    query: 'listOrders',
    input: (w) => ({ ...all, now: w.now() + 60 * DAY }),
  },
  getOrder: {
    of,
    query: 'getOrder',
    input: (w, s) => s['draft'] && { orderId: s['draft'].orderId, now: soon(w) },
  },
  'getOrder, cancelled': {
    of,
    query: 'getOrder',
    input: (w, s) =>
      s['order of the other'] && { orderId: s['order of the other'].orderId, now: soon(w) },
  },
  orderCosts: one('orderCosts', 'orderId', 'draft', 'orderId'),
  repricedDeliveries: {
    of,
    query: 'repricedDeliveries',
    input: (_, s) => s['its delivery'] && { movementIds: [s['its delivery'].movementId] },
  },
  incompleteDeliveries: { of, query: 'incompleteDeliveries', input: () => ({}) },
  orderItems: {
    of,
    query: 'orderItems',
    input: (_, s) => ({
      itemIds: ['screen', 'battery', 'cable'].flatMap((name) => s[name]?.itemId ?? []),
    }),
  },
  billItems: {
    of,
    query: 'billItems',
    input: (_, s) => ({
      itemIds: ['screen', 'battery', 'cable'].flatMap((name) => s[name]?.itemId ?? []),
    }),
  },
  supplierWords: one('supplierWords', 'supplierId', 'supplier', 'supplierId', {
    words: ['lcd uj', 'kabel'],
  }),
  receiptOrders: {
    of,
    query: 'receiptOrders',
    input: (_, s) => ({
      receiptIds: ['part of it came', 'the rest came'].flatMap((name) => s[name]?.receiptId ?? []),
    }),
  },
  listBills: { of, query: 'listBills', input: (w) => ({ ...all, today: today(w) }) },
  'listBills, all': {
    of,
    query: 'listBills',
    input: (w) => ({ ...all, filter: 'all', today: today(w) }),
  },
  'listBills, unpaid': {
    of,
    query: 'listBills',
    input: (w) => ({ ...all, filter: 'unpaid', today: today(w) }),
  },
  'listBills, overdue': {
    of,
    query: 'listBills',
    input: (w) => ({ ...all, filter: 'overdue', today: today(w) }),
  },
  'listBills, from before Bolusi': {
    of,
    query: 'listBills',
    input: (w) => ({ ...all, filter: 'all', opening: true, today: today(w) }),
  },
  getBill: one('getBill', 'billId', 'bill of it', 'billId'),
  'getBill, from before Bolusi': one('getBill', 'billId', 'old bill', 'billId'),
  'getBill, cancelled': one('getBill', 'billId', 'second bill', 'billId'),
  orderBills: one('orderBills', 'orderId', 'draft', 'orderId'),
  supplierPayment: one('supplierPayment', 'paymentId', 'bill paid in part', 'paymentId'),
  supplierPaymentGivenBack: one(
    'supplierPaymentGivenBack',
    'paymentId',
    'bill paid in part',
    'paymentId',
  ),
  'supplierPayment, cancelled': one(
    'supplierPayment',
    'paymentId',
    'paid from the bank',
    'paymentId',
  ),
  'supplierPayment, Titip jual': one(
    'supplierPayment',
    'paymentId',
    'Titip jual paid',
    'paymentId',
  ),
  supplierCredit: one('supplierCredit', 'supplierId', 'supplier', 'supplierId'),
  'supplierCredit, the other': one('supplierCredit', 'supplierId', 'other supplier', 'supplierId'),
  supplierConsignment: one('supplierConsignment', 'supplierId', 'supplier', 'supplierId'),
  consignmentDebts: { of, query: 'consignmentDebts' },
  supplierRefunds: one('supplierRefunds', 'supplierId', 'supplier', 'supplierId'),
  'supplierRefunds, the other': one(
    'supplierRefunds',
    'supplierId',
    'other supplier',
    'supplierId',
  ),
  'supplierConsignment, behind what is owed': one(
    'supplierConsignment',
    'supplierId',
    'supplier',
    'supplierId',
    { since: 'unpaid' },
  ),
  'supplierConsignment, from the start': one(
    'supplierConsignment',
    'supplierId',
    'supplier',
    'supplierId',
    { since: 'start' },
  ),
  paymentSources: { of, query: 'paymentSources' },
  listReturns: { of, query: 'listReturns', input: () => all },
  'listReturns, all': { of, query: 'listReturns', input: () => ({ ...all, filter: 'all' }) },
  getReturn: one('getReturn', 'returnId', 'returned', 'returnId'),
  'answeredReturn, undone since': one('answeredReturn', 'answerId', 'one refused', 'settlementId'),
  'answeredReturn, standing': one('answeredReturn', 'answerId', 'one credited', 'settlementId'),
  returnCredits: one('returnCredits', 'returnId', 'returned', 'returnId'),
  returnShipping: one('returnShipping', 'returnId', 'returned', 'returnId'),
  claimable: { of, query: 'claimable' },
  itemWarranty: one('itemWarranty', 'itemId', 'screen', 'itemId'),
  'itemWarranty, its own': one('itemWarranty', 'itemId', 'battery', 'itemId'),
  shippingDrawers: { of, query: 'shippingDrawers', input: (w) => ({ at: soon(w) }) },
  gudangAccounts: { of, query: 'gudangAccounts', input: (w) => ({ gudangIds: [w.gudangId] }) },
  gudangAccount: { of, query: 'gudangAccount', input: (w) => ({ gudangId: w.gudangId }) },
  paymentParties: {
    of,
    query: 'paymentParties',
    input: (_, s) => ({
      ids: ['bill paid in part', 'paid from the bank', 'Gudang paid'].flatMap(
        (name) => s[name]?.paymentId ?? [],
      ),
    }),
  },
  gudangPayment: one('gudangPayment', 'paymentId', 'Gudang paid', 'paymentId'),
};

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const { store } = await realStore(7301);
  const now = store.now();
  real = await shownBy(store, STEPS, WATCHED);
  madeUp = await shownBy(await levelled(await madeUpStore(false, now)), STEPS, WATCHED);
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

/** The numbers a device writes next, which only its own commands ask for. */
const NUMBERS = ['nextOrderNumber', 'nextBillNumber', 'nextReturnNumber'];

test('every read of Belanja is watched, and shows something', () => {
  const shown = new Set([...NUMBERS, ...Object.keys(real).map((read) => WATCHED[read]?.query)]);
  expect(Object.keys(purchasingModule.queries).filter((query) => !shown.has(query))).toEqual([]);
});
