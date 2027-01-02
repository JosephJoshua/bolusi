/**
 * What Jual and Pelanggan show in the made-up store (Latihan and the previews) is worked out there
 * a second time (sales/demo.ts). A few days of selling are done in both stores here, and every list
 * and record of Jual must change the same way at each step.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { salesModule } from '../src/index.js';
import { splitSalePayments } from '../src/sales/receipt.js';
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
const PRICE = 35_000;
const QUOTE = '01920000-0000-7000-8000-00000000abce';
const QUOTE_SOLD = '01920000-0000-7000-8000-00000000abd0';
const today = (w: TwinStore) => storeDayBounds(w.now()).start;
const owner = (w: TwinStore) => w.sales('owner');
const counter = (w: TwinStore) => w.sales('counter');
const cash = (amount: number) => [{ account: 'cash', amount }];

const priced =
  (name: string, counted: number, price: number, filed: string) =>
  async (w: TwinStore, s: Said) => {
    const { itemId } = await w
      .inventory('owner')
      .run('addItem', { name, categoryId: s[filed].categoryId });
    if (counted > 0) {
      await w.inventory('owner').run('countStock', { counts: [{ itemId, counted }] });
    }
    await owner(w).run('setPrices', { itemId, prices: [{ categoryId: w.tenantId, price }] });
    return { itemId };
  };
const glasses = (s: Said, qty: number) => [{ itemId: s['glass'].itemId, qty }];
const back = (s: Said, qty: number, more: object = {}) => ({
  reason: 'Salah tipe',
  lines: [{ itemId: s['glass'].itemId, qty, damaged: false, ...more }],
});
const saved = async (w: TwinStore) =>
  (await owner(w).query('priceCategories', {})).rows.find((row) => row.isUmum).savedAt ?? null;

/** No price category but Umum, as a new business starts: the made-up store has two more. */
async function umumOnly(world: TwinStore): Promise<TwinStore> {
  await owner(world).run('setPriceCategories', {
    basis: await saved(world),
    umum: { name: 'Umum', bonLimit: 0, bonDays: 30 },
    others: [],
  });
  return world;
}

const STEPS: Steps<TwinStore> = {
  bank: (w) => w.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }),
  goods: (w) =>
    w.inventory('owner').run('addCategory', {
      name: 'Aksesori uji',
      isPart: false,
      fields: [],
      nameFormat: 'Aksesori uji',
    }),
  work: (w) =>
    w.inventory('owner').run('addCategory', {
      name: 'Jasa uji',
      isPart: false,
      fields: [],
      nameFormat: 'Jasa uji',
      service: true,
    }),
  glass: priced('Kaca uji', 20, PRICE, 'goods'),
  'glass by the box': (w, s) =>
    w.inventory('owner').run('setItemPack', {
      itemId: s['glass'].itemId,
      pack: { name: 'Dus', size: 12 },
    }),
  charger: priced('Charger uji', 6, 120_000, 'goods'),
  fitting: priced('Pasang kaca uji', 0, 10_000, 'work'),
  'glass cost': (w, s) =>
    w.inventory('owner').run('setOpeningCost', { itemId: s['glass'].itemId, unitCost: 30_000 }),
  warranty: (w, s) =>
    owner(w).run('setWarranties', {
      warranties: [{ categoryId: s['goods'].categoryId, days: 30 }],
    }),
  categories: async (w) =>
    owner(w).run('setPriceCategories', {
      basis: await saved(w),
      umum: { name: 'Umum', bonLimit: 0, bonDays: 30 },
      others: [
        { name: 'Langganan uji', bonLimit: 200_000, bonDays: 7 },
        { name: 'Toko uji', bonLimit: 0, bonDays: 14 },
      ],
    }),
  rule: (w, s) =>
    owner(w).run('setPriceRules', {
      rules: [
        {
          itemCategoryId: s['goods'].categoryId,
          rules: [
            { categoryId: s['categories'].categoryIds[0], percent: 10 },
            { categoryId: s['categories'].categoryIds[1], percent: 20 },
          ],
        },
      ],
    }),
  'own price': (w, s) =>
    owner(w).run('setPrices', {
      itemId: s['glass'].itemId,
      prices: [{ categoryId: s['categories'].categoryIds[1], price: 29_000 }],
    }),
  'store price': (w, s) =>
    owner(w).run('setStorePrices', {
      prices: [{ itemId: s['charger'].itemId, categoryId: w.tenantId, price: 125_000 }],
    }),
  buyer: (w) => counter(w).run('addSaleCustomer', { name: 'Uji Coba', phone: '081234567890' }),
  'buyer with no number': (w) =>
    counter(w).run('addSaleCustomer', { name: 'Tanpa Nomor', phone: null }),
  reseller: (w) =>
    counter(w).run('addSaleCustomer', { name: 'Toko Seberang', phone: '081277788899' }),
  'reseller filed': (w, s) =>
    owner(w).run('setCustomerCategory', {
      customerId: s['reseller'].customerId,
      categoryId: s['categories'].categoryIds[0],
    }),
  'buyer may owe': (w, s) =>
    owner(w).run('setCustomerBonLimit', { customerId: s['buyer'].customerId, bonLimit: 100_000 }),
  'order link': (w, s) =>
    owner(w).run('setOrderLink', { customerId: s['reseller'].customerId, on: true }),
  ktp: (w, s) =>
    counter(w).run('keepCustomerKtp', {
      customerId: s['buyer'].customerId,
      nik: '9201011508900001',
      name: 'Uji Coba',
      photo: w.receipt(),
    }),
  sale: (w, s) =>
    counter(w).run('recordSale', {
      customerId: null,
      lines: glasses(s, 2),
      payments: [{ account: 'cash', amount: 2 * PRICE, tendered: 100_000 }],
    }),
  'discounted sale': (w, s) =>
    owner(w).run('recordSale', {
      customerId: s['buyer'].customerId,
      lines: [...glasses(s, 2), { itemId: s['fitting'].itemId, qty: 1 }],
      discount: { amount: 5_000, reason: 'Langganan' },
      payments: [...cash(25_000), { account: `account:${s['bank'].accountId}`, amount: 50_000 }],
    }),
  bon: (w, s) =>
    counter(w).run('recordSale', {
      customerId: s['buyer'].customerId,
      lines: glasses(s, 2),
      payments: cash(10_000),
      bon: 60_000,
    }),
  'reseller bon': (w, s) =>
    counter(w).run('recordSale', {
      customerId: s['reseller'].customerId,
      lines: glasses(s, 3),
      payments: [],
      bon: 3 * 31_500,
    }),
  'bon paid in part': (w, s) =>
    w.money('counter').run('receivePayments', {
      document: { kind: 'sales.sale', id: s['bon'].saleId, label: s['bon'].saleNumber },
      payments: cash(20_000),
    }),
  servisan: (w, s) =>
    w.repair('counter').run('openTicket', {
      customer: { customerId: s['buyer'].customerId },
      device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '356789104455660' },
      complaint: 'Layar retak',
      peripherals: [],
      quoteLines: [{ kind: 'labour', description: 'Pasang LCD', amount: 45_000 }],
      photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
        slot,
        label: null,
        ref: w.receipt(),
      })),
      repairTypes: [],
      grades: {},
    }),
  'servisan repaired': async (w, s) => {
    const { ticketId } = s['servisan'];
    const port = w.repair('technician');
    await port.run('startWork', { ticketId, beforePhotos: [w.receipt()] });
    await port.run('markRepaired', { ticketId, afterPhotos: [w.receipt()] });
  },
  'servisan on bon': (w, s) =>
    w.repair('counter').run('returnDevice', {
      ticketId: s['servisan'].ticketId,
      handoverPhoto: w.receipt(),
      signature: w.receipt(),
      payments: [],
      checklist: [],
      unpaidReason: 'Masuk bon',
    }),
  'limit lowered': (w, s) =>
    owner(w).run('setCustomerBonLimit', { customerId: s['buyer'].customerId, bonLimit: 30_000 }),
  returned: (w, s) =>
    owner(w).run('returnSale', { saleId: s['discounted sale'].saleId, ...back(s, 1) }),
  'returned damaged': (w, s) =>
    owner(w).run('returnSale', {
      saleId: s['sale'].saleId,
      ...back(s, 1, { damaged: true, cause: 'store' }),
    }),
  'bon returned': (w, s) =>
    owner(w).run('returnSale', { saleId: s['reseller bon'].saleId, ...back(s, 1) }),
  claimed: (w, s) =>
    counter(w).run('claimWarranty', {
      saleId: s['bon'].saleId,
      itemId: s['glass'].itemId,
      qty: 1,
      reason: 'Retak sendiri',
      cause: 'supplier',
    }),
  exchanged: (w, s) =>
    w.sales('manager').run('exchangeSale', {
      back: { saleId: s['sale'].saleId, ...back(s, 1) },
      sale: {
        customerId: null,
        lines: [{ itemId: s['charger'].itemId, qty: 1 }],
        payments: cash(125_000 - PRICE),
      },
    }),
  'wrong sale': (w, s) =>
    counter(w).run('recordSale', {
      customerId: null,
      lines: glasses(s, 1),
      payments: cash(PRICE),
    }),
  'wrong sale cancelled': (w, s) =>
    owner(w).run('cancelSale', { saleId: s['wrong sale'].saleId, reason: 'Batal beli' }),
  rounding: (w) => owner(w).run('setCashRounding', { step: 500 }),
  paket: (w, s) =>
    owner(w).run('setPaket', {
      paketId: null,
      name: 'Paket uji',
      items: [
        { itemId: s['glass'].itemId, qty: 1 },
        { itemId: s['charger'].itemId, qty: 1 },
      ],
      price: 140_000,
    }),
  'paket taken off': (w, s) =>
    owner(w).run('setPaket', {
      paketId: s['paket'].paketId,
      name: 'Paket uji',
      items: [{ itemId: s['glass'].itemId, qty: 2 }],
      price: 60_000,
      archived: true,
    }),
  quote: (w, s) =>
    counter(w).run('writeQuote', {
      quoteId: QUOTE,
      customerId: s['reseller'].customerId,
      lines: glasses(s, 2),
      validUntil: w.now() + 3 * DAY,
    }),
  'quote down payment': (w) =>
    counter(w).run('takeQuoteDownPayment', { quoteId: QUOTE, payments: cash(20_000) }),
  'quote cancelled': (w) => counter(w).run('cancelQuote', { quoteId: QUOTE, reason: 'Batal' }),
  'quote to sell': (w, s) =>
    counter(w).run('writeQuote', {
      quoteId: QUOTE_SOLD,
      customerId: s['buyer'].customerId,
      lines: glasses(s, 1),
      validUntil: w.now() + 3 * DAY,
    }),
  'quote to sell down payment': (w) =>
    counter(w).run('takeQuoteDownPayment', { quoteId: QUOTE_SOLD, payments: cash(15_000) }),
  'quote sold': (w, s) =>
    counter(w).run('recordSale', {
      customerId: s['buyer'].customerId,
      lines: glasses(s, 1),
      payments: [
        {
          account: 'customer_deposits',
          amount: 15_000,
          depositOf: s['buyer'].customerId,
        },
        ...cash(PRICE - 15_000),
      ],
      quoteId: QUOTE_SOLD,
    }),
  words: (w, s) =>
    counter(w).run('learnOrderWords', {
      customerId: s['reseller'].customerId,
      lines: [{ said: 'antigores', itemId: s['glass'].itemId }],
    }),
  'old bon': (w, s) =>
    owner(w).run('recordOpeningBon', {
      customerId: s['reseller'].customerId,
      amount: 50_000,
      dueOn: today(w) - 2 * DAY,
      note: 'Buku lama',
    }),
  'old bon paid in part': (w, s) =>
    w.money('counter').run('receivePayments', {
      document: { kind: 'sales.opening_bon', id: s['old bon'].bonId, label: 'Bon sebelum Bolusi' },
      payments: cash(10_000),
    }),
  'old bon to cancel': (w, s) =>
    owner(w).run('recordOpeningBon', {
      customerId: s['buyer'].customerId,
      amount: 40_000,
      dueOn: today(w) + 9 * DAY,
      note: null,
    }),
  'old bon cancelled': (w, s) =>
    owner(w).run('voidOpeningBon', {
      bonId: s['old bon to cancel'].bonId,
      reason: 'Salah catat',
    }),
  'no old debts': (w) => owner(w).run('answerOpening', { none: true }),
  'warranty shortened': (w, s) =>
    owner(w).run('setWarranties', {
      warranties: [{ categoryId: s['goods'].categoryId, days: 7 }],
    }),
  'sale after': (w, s) =>
    counter(w).run('recordSale', {
      customerId: null,
      lines: glasses(s, 1),
      payments: cash(PRICE),
    }),
  order: (w, s) =>
    w.sales('sales').run('sendCounterOrder', {
      customerId: s['reseller'].customerId,
      lines: glasses(s, 3),
    }),
  'order opened': (w, s) =>
    counter(w).run('takeCounterOrder', { orderId: s['order'].orderId, released: false }),
  'order paid': (w, s) =>
    counter(w).run('recordSale', {
      customerId: null,
      lines: glasses(s, 2),
      payments: cash(2 * PRICE),
      orderId: s['order'].orderId,
    }),
  'order not bought': (w, s) =>
    w.sales('sales').run('sendCounterOrder', { customerId: null, lines: glasses(s, 1) }),
  'order called off': (w, s) =>
    counter(w).run('closeCounterOrder', {
      orderId: s['order not bought'].orderId,
      why: 'cancelled',
    }),
  'glass taken off': (w, s) =>
    w.inventory('owner').run('editItem', {
      itemId: s['glass'].itemId,
      name: 'Kaca uji',
      categoryId: s['goods'].categoryId,
      archived: true,
    }),
  'limit taken away': (w, s) =>
    owner(w).run('setCustomerBonLimit', { customerId: s['buyer'].customerId, bonLimit: 0 }),
  'handover taken back': (w, s) =>
    w.repair('owner').run('undoHandover', {
      ticketId: s['servisan'].ticketId,
      reason: 'Salah servisan',
    }),
  'servisan let go once': (w, s) =>
    w.repair('owner').run('returnDevice', {
      ticketId: s['servisan'].ticketId,
      handoverPhoto: w.receipt(),
      signature: w.receipt(),
      payments: [],
      checklist: [],
      unpaidReason: 'Bayar Jumat',
    }),
  'bill sent': (w, s) =>
    w.sales('manager').run('recordBillSent', { customerId: s['reseller'].customerId }),
  'promise noted': (w, s) =>
    owner(w).run('recordPaymentPromise', {
      customerId: s['buyer'].customerId,
      promisedOn: today(w) + 5 * DAY,
    }),
  'limit given again': (w, s) =>
    owner(w).run('setCustomerBonLimit', { customerId: s['buyer'].customerId, bonLimit: 90_000 }),
};

const of = 'sales';
const items = (s: Said) => ['glass', 'charger', 'fitting'].flatMap((name) => s[name]?.itemId ?? []);
const people = (s: Said) =>
  ['buyer', 'buyer with no number', 'reseller'].flatMap((name) => s[name]?.customerId ?? []);
const aSale = (step: string) =>
  ({
    of,
    query: 'sale',
    input: (_: TwinStore, s: Said) => s[step] && { saleId: s[step].saleId },
  }) as const;
const aCustomer = (query: string, step: string) =>
  ({
    of,
    query,
    input: (_: TwinStore, s: Said) => s[step] && { customerId: s[step].customerId },
  }) as const;

const WATCHED: Readonly<Record<string, Watched<TwinStore>>> = {
  priceCategories: { of, query: 'priceCategories' },
  bonOverLimit: { of, query: 'bonOverLimit' },
  bonOverdue: { of, query: 'bonOverdue', input: (w) => ({ now: soon(w) }) },
  openBalances: { of: 'money', query: 'openBalances' },
  billings: { of, query: 'billings', input: (w) => ({ now: soon(w) }) },
  'billings, six days later': {
    of,
    query: 'billings',
    input: (w) => ({ now: soon(w) + 6 * DAY }),
  },
  'billings, a month later': {
    of,
    query: 'billings',
    input: (w) => ({ now: soon(w) + 31 * DAY }),
  },
  'billings, one customer': {
    of,
    query: 'billings',
    input: (w, s) => s['reseller'] && { now: soon(w), customerId: s['reseller'].customerId },
  },
  'bonOverdue, a month later': {
    of,
    query: 'bonOverdue',
    input: (w) => ({ now: w.now() + 40 * DAY }),
  },
  customerTerms: {
    of,
    query: 'customerTerms',
    input: (w, s) => ({ customerIds: people(s), now: w.now() + 10 * DAY }),
  },
  'handoverBon, the servisan itself': {
    of,
    query: 'handoverBon',
    input: (w, s) =>
      s['servisan'] && {
        customerId: s['buyer'].customerId,
        ticketId: s['servisan'].ticketId,
        now: soon(w),
      },
  },
  openingCustomers: { of, query: 'openingCustomers' },
  openingAnswer: { of, query: 'openingAnswer' },
  saleBuyers: {
    of,
    query: 'saleBuyers',
    input: (_, s) => ({
      saleIds: ['sale', 'bon', 'reseller bon'].flatMap((name) => s[name]?.saleId ?? []),
    }),
  },
  openingBonCustomers: {
    of,
    query: 'openingBonCustomers',
    input: (_, s) => ({ bonIds: s['old bon'] ? [s['old bon'].bonId] : [] }),
    by: 'counter',
  },
  itemPrices: { of, query: 'itemPrices', input: (_, s) => ({ itemIds: items(s) }) },
  priceRules: { of, query: 'priceRules' },
  priceRuleCosts: { of, query: 'priceRuleCosts' },
  resellerPricesSet: { of, query: 'resellerPricesSet' },
  counterOrders: { of, query: 'counterOrders', input: (w) => ({ now: soon(w) }), by: 'counter' },
  'counterOrders, a day later': {
    of,
    query: 'counterOrders',
    input: (w) => ({ now: soon(w) + DAY }),
    by: 'counter',
  },
  ...Object.fromEntries(
    ['order', 'order not bought'].map((step) => [
      `counterOrder, the ${step}`,
      {
        of,
        query: 'counterOrder',
        input: (_: TwinStore, s: Said) => s[step] && { orderId: s[step].orderId },
        by: 'counter',
      } as const,
    ]),
  ),
  saleItems: { of, query: 'saleItems', input: (_, s) => ({ itemIds: items(s) }) },
  daySales: {
    of,
    query: 'daySales',
    input: (w) => ({ from: today(w), to: today(w) + DAY }),
  },
  dayReturns: {
    of,
    query: 'dayReturns',
    input: (w) => ({ from: today(w), to: today(w) + DAY }),
  },
  findSales: { of, query: 'findSales', input: () => ({ text: 'kaca uji', limit: 200 }) },
  'findSales, by the buyer': {
    of,
    query: 'findSales',
    input: () => ({ text: 'uji coba', limit: 200 }),
  },
  saleCustomers: { of, query: 'saleCustomers', input: () => ({ text: 'uji' }) },
  customers: { of, query: 'customers' },
  'customer, the buyer': aCustomer('customer', 'buyer'),
  'customer, the reseller': aCustomer('customer', 'reseller'),
  customerKtp: aCustomer('customerKtp', 'buyer'),
  'customerSales, the buyer': aCustomer('customerSales', 'buyer'),
  'customerSales, the reseller': aCustomer('customerSales', 'reseller'),
  'customerBons, the buyer': aCustomer('customerBons', 'buyer'),
  'customerBons, the reseller': aCustomer('customerBons', 'reseller'),
  warranties: { of, query: 'warranties' },
  cashRounding: { of, query: 'cashRounding' },
  pakets: { of, query: 'pakets' },
  'pakets, taken off too': { of, query: 'pakets', input: () => ({ withArchived: true }) },
  claimedSale: {
    of,
    query: 'claimedSale',
    input: (_, s) => s['claimed'] && { claimId: s['claimed'].claimId },
  },
  salesByNumber: {
    of,
    query: 'salesByNumber',
    input: (_, s) => s['sale'] && { text: s['sale'].saleNumber, limit: 1 },
  },
  orderWords: {
    of,
    query: 'orderWords',
    input: (_, s) =>
      s['reseller'] && { customerId: s['reseller'].customerId, said: ['antigores', 'kabel'] },
  },
  quotes: { of, query: 'quotes', input: (w) => ({ now: soon(w) }) },
  'quote, cancelled': {
    of,
    query: 'quote',
    input: (w) => ({ quoteId: QUOTE, now: soon(w) }),
  },
  'quote, sold': {
    of,
    query: 'quote',
    input: (w) => ({ quoteId: QUOTE_SOLD, now: soon(w) }),
  },
  'quote, a week later': {
    of,
    query: 'quote',
    input: (w) => ({ quoteId: QUOTE_SOLD, now: w.now() + 7 * DAY }),
  },
  quotesSoldTwice: {
    of,
    query: 'quotesSoldTwice',
    input: (_, s) => s['quote sold'] && { saleIds: [s['quote sold'].saleId] },
  },
  arrivedLate: {
    of,
    query: 'arrivedLate',
    input: (_, s) => ({
      returnIds: ['returned', 'returned damaged'].flatMap((name) => s[name]?.returnId ?? []),
      claimIds: s['claimed'] === undefined ? [] : [s['claimed'].claimId],
    }),
  },
  ...Object.fromEntries(
    [
      'sale',
      'discounted sale',
      'bon',
      'reseller bon',
      'exchanged',
      'wrong sale',
      'quote sold',
      'sale after',
      'order paid',
    ].map((step) => [`sale, the ${step}`, aSale(step)]),
  ),
};

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const { store } = await realStore(7201);
  const now = store.now();
  real = await shownBy(await umumOnly(store), STEPS, WATCHED);
  madeUp = await shownBy(
    await umumOnly(await levelled(await madeUpStore(false, now))),
    STEPS,
    WATCHED,
  );
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

/** The numbers a device writes next, which only its own commands ask for. */
const NUMBERS = ['nextSaleNumber', 'nextQuoteNumber'];

test('every read of Jual is watched, and shows something', () => {
  const shown = new Set([...NUMBERS, ...Object.keys(real).map((read) => WATCHED[read]?.query)]);
  expect(Object.keys(salesModule.queries).filter((query) => !shown.has(query))).toEqual([]);
});

test('a sale the made-up store starts with is found by what was sold', async () => {
  const store = await madeUpStore(false, Date.now());
  const { rows } = await store.sales('owner').query('findSales', { text: 'tempered', limit: 200 });
  expect(rows.map((row) => row.pieces)).toContain(10);
});

test('what a sale was paid with counts as paid at the sale, as its receipt lists it', async () => {
  const store = await madeUpStore(false, Date.now());
  const [item] = (await store.inventory('owner').query('listItems', { stockOnly: true })).rows;
  const [{ prices }] = (await store.sales('owner').query('itemPrices', { itemIds: [item.id] }))
    .rows;
  const { price } = prices.find((row: { categoryId: string }) => row.categoryId === store.tenantId);
  const { saleId } = await counter(store).run('recordSale', {
    customerId: null,
    lines: [{ itemId: item.id, qty: 1 }],
    payments: [{ account: 'cash', amount: price, tendered: price + 10_000 }],
  });
  const [sale] = (await store.sales('owner').query('sale', { saleId })).rows;
  const [paid] = (
    await store.money('owner').query('documentMoney', { kind: 'sales.sale', id: saleId })
  ).rows;
  expect(splitSalePayments(paid.entries, sale.settledAt).atSale).toHaveLength(1);
});
