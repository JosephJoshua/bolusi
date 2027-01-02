/**
 * The made-up store (Latihan and the previews) sells and keeps stock of its own, so what the sales
 * and stock rules refuse of a record is written there a second time (sales/demo-rules.ts). Each step
 * here is done in both, by the same person: they refuse for the same reason, or both let it through
 * and the drawer, the shelf and Rusak move the same.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { salesModule } from '../src/index.js';
import { demoRepairRuntime, type DemoRepairRole } from '../src/repair/demo.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  realStore,
  Told,
  type TwinPort,
  type TwinStore,
} from './support/twin-stores.js';

const DAY = 86_400_000;
const PRICE = 35_000;
const CART = '01920000-0000-7000-8000-00000000abcd';

interface World extends TwinStore {
  /** A sale made longer ago than a return is taken, with an item on it. */
  readonly old: () => Promise<{
    readonly saleId: string;
    readonly itemId: string;
    /** What was paid for one of it, which new goods take over. */
    readonly paid: number;
  }>;
  /** Five on the shelf at 35.000. */
  readonly glass: string;
  /** Two on the shelf at 120.000. */
  readonly charger: string;
  /** Three on the shelf, with no price. */
  readonly unpriced: string;
  /** What `glass` is filed under, with no warranty until a step sets one. */
  readonly category: string;
  readonly bank: string;
}

const ran = new Set<string>();

async function stocked(from: TwinStore): Promise<Omit<World, 'old'>> {
  const store: TwinStore = {
    ...from,
    sales: (role) => {
      const port = from.sales(role);
      return { query: port.query, run: (name, input) => (ran.add(name), port.run(name, input)) };
    },
  };
  const owner = store.inventory('owner');
  const { categoryId } = await owner.run('addCategory', {
    name: 'Uji',
    isPart: false,
    fields: [],
    nameFormat: 'Uji',
  });
  const add = async (name: string, counted: number, price: number | null): Promise<string> => {
    const { itemId } = await owner.run('addItem', { name, code: null, fits: [], categoryId });
    await store.inventory('storeOwner').run('countStock', { counts: [{ itemId, counted }] });
    if (price !== null) {
      await store
        .sales('owner')
        .run('setPrices', { itemId, prices: [{ categoryId: store.tenantId, price }] });
    }
    return itemId;
  };
  return {
    ...store,
    category: categoryId,
    glass: await add('Kaca uji', 5, PRICE),
    charger: await add('Charger uji', 2, 120_000),
    unpriced: await add('Tanpa harga uji', 3, null),
    bank: `account:${
      (await store.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }))
        .accountId as string
    }`,
  };
}

async function realWorld(seed: number): Promise<World> {
  const { store, harness } = await realStore(seed);
  const world = await stocked(store);
  return {
    ...world,
    old: async () => {
      const { saleId } = await sell(world, 2);
      harness.advance(8 * DAY);
      return { saleId, itemId: world.glass, paid: PRICE };
    },
  };
}

async function madeUpWorld(): Promise<World> {
  const world = await stocked(await madeUpStore());
  return {
    ...world,
    old: async () => {
      const [found] = (await world.sales('owner').query('findSales', { text: 'J-DEMO-B1' })).rows;
      const [sale] = (await world.sales('owner').query('sale', { saleId: found.id })).rows;
      // All of it on bon.
      return { saleId: sale.id, itemId: sale.lines[0].itemId, paid: 0 };
    },
  };
}

const itemOf = async (w: Pick<World, 'inventory' | 'glass'>) =>
  (await w.inventory('owner').query('getItem', { itemId: w.glass })).rows[0];
const drawer = async (w: World): Promise<number> =>
  (await w.money('owner').query('cashDrawer', {})).rows[0].expected;
const read = async (w: World) => {
  const item = await itemOf(w);
  return { drawer: await drawer(w), shelf: item.onHand, rusak: item.rusak };
};

const cash = (amount: number) => [{ account: 'cash', amount }];
/** `qty` glasses rung up and paid in cash, by the counter unless said otherwise. */
const sell = (
  w: Pick<World, 'sales' | 'glass'>,
  qty: number,
  input: object = {},
  role: DemoRepairRole = 'counter',
): Promise<{ saleId: string; saleNumber: string }> =>
  w.sales(role).run('recordSale', {
    customerId: null,
    lines: [{ itemId: w.glass, qty }],
    payments: cash(qty * PRICE),
    ...input,
  });
const discounted = (w: World, amount: number, role: DemoRepairRole, more: object = {}) =>
  sell(
    w,
    2,
    { discount: { amount, reason: 'Langganan' }, payments: cash(2 * PRICE - amount), ...more },
    role,
  );
const buyer = async (
  w: World,
  phone: string | null = '081234567890',
  name = 'Uji Coba',
): Promise<string> => (await w.sales('counter').run('addSaleCustomer', { name, phone })).customerId;
/** A buyer who may owe up to `bonLimit`. */
const owing = async (w: World, bonLimit: number): Promise<string> => {
  const customerId = await buyer(w);
  await w.sales('owner').run('setCustomerBonLimit', { customerId, bonLimit });
  return customerId;
};
const cancel = (w: World, saleId: string, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('cancelSale', { saleId, reason: 'Batal beli' });
const back = (w: World, qty: number, more: object = {}) => ({
  reason: 'Salah tipe',
  lines: [{ itemId: w.glass, qty, damaged: false, ...more }],
});
const giveBack = (
  w: World,
  saleId: string,
  qty: number,
  role: DemoRepairRole = 'owner',
  more: object = {},
) => w.sales(role).run('returnSale', { saleId, ...back(w, qty, more) });
const warranty = (w: World, days: number) =>
  w.sales('owner').run('setWarranties', { warranties: [{ categoryId: w.category, days }] });
const claim = (w: World, saleId: string, qty: number) =>
  w.sales('counter').run('claimWarranty', {
    saleId,
    itemId: w.glass,
    qty,
    reason: 'Retak sendiri',
    cause: 'supplier',
  });
const exchange = (w: World, saleId: string, role: DemoRepairRole, qty = 1) =>
  w.sales(role).run('exchangeSale', {
    back: { saleId, ...back(w, qty) },
    sale: {
      customerId: null,
      lines: [{ itemId: w.charger, qty: 1 }],
      payments: cash(120_000 - qty * PRICE),
    },
  });
/** One piece swapped for a charger that costs no more, so nothing is paid. */
const exchangeFree = (w: World, saleId: string, role: DemoRepairRole) =>
  w.sales(role).run('exchangeSale', {
    back: { saleId, ...back(w, 1) },
    sale: { customerId: null, lines: [{ itemId: w.charger, qty: 1 }], payments: [] },
  });
/** Money an owner hands back on a sale whose goods stay with the customer. */
const goodwill = (w: World, sale: { saleId: string; saleNumber: string }, amount: number) =>
  w.money('owner').run('refund', {
    document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
    account: 'cash',
    amount,
    reason: 'Lecet',
    reference: null,
  });
/** What a sale owes back in cash, handed over by the counter. */
const handBack = (w: World, sale: { saleId: string; saleNumber: string }, amount: number) =>
  w.money('counter').run('refund', {
    document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
    account: 'cash',
    amount,
    reason: 'Barang kembali',
    reference: null,
  });
const quote = async (w: World, input: object = {}) =>
  w.sales('counter').run('writeQuote', {
    quoteId: CART,
    customerId: await buyer(w),
    lines: [{ itemId: w.glass, qty: 2 }],
    validUntil: w.now() + 3 * DAY,
    ...input,
  });
const count = (
  w: World,
  counted: number,
  input: object = { note: 'Hitung ulang' },
  itemId = w.glass,
) => w.inventory('manager').run('countStock', { counts: [{ itemId, counted }], ...input });
const archive = (w: World) =>
  w.inventory('owner').run('editItem', {
    itemId: w.glass,
    name: 'Kaca uji',
    code: null,
    fits: [],
    categoryId: w.category,
    archived: true,
  });
const setAside = (w: World, qty: number, itemId = w.glass) =>
  w.inventory('manager').run('moveToRusak', { itemId, qty, note: 'Retak', cause: 'store' });
const restore = (w: World, qty: number, role: DemoRepairRole = 'owner') =>
  w.inventory(role).run('moveFromRusak', { itemId: w.glass, qty, note: 'Masih bagus' });
const send = (w: World, input: object = {}, role: DemoRepairRole = 'sales') =>
  w.sales(role).run('sendCounterOrder', {
    customerId: null,
    lines: [{ itemId: w.glass, qty: 2 }],
    ...input,
  });
const sentId = async (w: World) => ({ orderId: (await send(w)).orderId as string });
const closeOrder = (
  w: World,
  order: { readonly orderId: string },
  role: DemoRepairRole,
  why = 'cancelled',
) => w.sales(role).run('closeCounterOrder', { ...order, why });
/** The cashiers' list, as they read it. */
const ordersNow = async (w: World) =>
  new Told(
    (await w.sales('counter').query('counterOrders', { now: w.now() })).rows.map((order) => [
      order.sentByName,
      order.customer?.name ?? null,
      order.lines.map((line: { name: string; qty: number; unitPrice: number }) => [
        line.name,
        line.qty,
        line.unitPrice,
      ]),
      order.total,
      order.status,
      order.taken?.byName ?? null,
      order.sale?.total ?? null,
    ]),
  );
const twice = async (go: () => Promise<unknown>) => {
  await go();
  return go();
};
const opname = async (w: World): Promise<{ port: TwinPort; opnameId: string }> => {
  const port = w.inventory('manager');
  // Latihan starts with one open, and a store counts one at a time.
  const { rows } = await port.query('currentOpname', {});
  if (rows[0] !== undefined) await port.run('rejectOpname', { opnameId: rows[0].id });
  return {
    port,
    opnameId: (await port.run('startOpname', { categoryIds: [w.category] })).opnameId,
  };
};

/* eslint-disable @typescript-eslint/no-explicit-any -- each read has rows of its own */
const rowsOf = async (w: World, query: string, input: object = {}): Promise<readonly any[]> =>
  (await w.sales('owner').query(query, input)).rows;
const CUSTOMER_CATEGORIES = [
  { name: 'Langganan uji', bonLimit: 100_000, bonDays: 7 },
  { name: 'Toko uji', bonLimit: 0, bonDays: 14 },
];
const categoriesNow = (w: World) => rowsOf(w, 'priceCategories');
/** Saves the business's price categories from the list as it is now. */
const setCategories = async (w: World, more: object = {}, role: DemoRepairRole = 'owner') => {
  const umum = (await categoriesNow(w)).find((row) => row.isUmum);
  return w.sales(role).run('setPriceCategories', {
    basis: umum?.savedAt ?? null,
    umum: { name: 'Umum', bonLimit: 0, bonDays: 30 },
    others: CUSTOMER_CATEGORIES,
    ...more,
  });
};
/** The two categories of `CUSTOMER_CATEGORIES`, by id. */
const twoCategories = async (w: World): Promise<readonly [string, string]> =>
  (await setCategories(w)).categoryIds;
const keeping = async (w: World, ids: readonly string[]) =>
  setCategories(w, {
    others: ids.map((id) => ({ id, ...CUSTOMER_CATEGORIES[ids.indexOf(id)]! })),
  });
const categoryList = async (w: World) =>
  new Told(
    (await categoriesNow(w)).map((row) => [row.name, row.isUmum, row.bonLimit, row.bonDays]),
  );
const nameOf = async (w: World, categoryId: string): Promise<string> =>
  categoryId === w.tenantId
    ? 'Umum'
    : ((await categoriesNow(w)).find((row) => row.id === categoryId)?.name ?? 'dilepas');
const pricesNow = async (w: World, itemId = w.glass) => {
  const [{ prices }] = await rowsOf(w, 'itemPrices', { itemIds: [itemId] });
  const shown = [];
  for (const row of prices) {
    shown.push([
      await nameOf(w, row.categoryId),
      row.price,
      row.listPrice,
      row.storePrice,
      row.fromUmum,
      row.rulePercent,
    ]);
  }
  return new Told(shown);
};
const termsNow = async (w: World, customerId: string) => {
  const [terms] = await rowsOf(w, 'customerTerms', { customerIds: [customerId] });
  return new Told([await nameOf(w, terms.categoryId), terms.bonLimit, terms.bonDays]);
};
const setPrice = (w: World, itemId: string, price: number | null) =>
  w.sales('owner').run('setPrices', { itemId, prices: [{ categoryId: w.tenantId, price }] });
/** A product with two options, of a category whose colours are stocked apart. */
const asProduct = async (
  w: World,
): Promise<{ readonly itemIds: readonly string[]; readonly productId: string }> => {
  const { categoryId } = await w.inventory('owner').run('addCategory', {
    name: 'Warna uji',
    isPart: false,
    fields: [
      { id: 'm', label: 'Merek', kind: 'one', options: ['Robot'] },
      { id: 'w', label: 'Warna', kind: 'one', options: ['Hitam', 'Putih'], stocked: true },
    ],
    nameFormat: 'Uji {Merek} {Warna}',
  });
  return w.inventory('owner').run('addOptions', {
    nameAuto: true,
    categoryId,
    values: { m: ['Robot'] },
    options: [{ value: 'Hitam' }, { value: 'Putih' }],
  });
};
const takeOff = async (w: World, itemId: string) => {
  const [item] = (await w.inventory('owner').query('getItem', { itemId })).rows;
  return w.inventory('owner').run('editItem', {
    itemId,
    name: item.name,
    categoryId: item.categoryId,
    values: item.values,
    fits: [],
    archived: true,
  });
};
const storePrice = (w: World, more: object = {}, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('setStorePrices', {
    prices: [{ itemId: w.glass, categoryId: w.tenantId, price: 40_000, ...more }],
  });
const manyPrices = (w: World, more: object = {}, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('setManyPrices', {
    prices: [{ itemId: w.glass, categoryId: w.tenantId, price: 45_000, ...more }],
  });
const priceRule = (
  w: World,
  categoryId: string,
  percent: number | null,
  itemCategoryId = w.category,
  role: DemoRepairRole = 'owner',
) =>
  w.sales(role).run('setPriceRules', {
    rules: [{ itemCategoryId, rules: [{ categoryId, percent }] }],
  });
const NIK = '9201011508900001';
const ktp = (w: World, customerId: string, more: object = {}, role: DemoRepairRole = 'counter') =>
  w.sales(role).run('keepCustomerKtp', {
    customerId,
    nik: NIK,
    name: 'Uji Coba',
    photo: w.receipt(),
    ...more,
  });
const customerNow = async (w: World, customerId: string) =>
  (await rowsOf(w, 'customer', { customerId }))[0];
const ktpsNow = async (w: World, customerId: string) =>
  new Told([
    (await customerNow(w, customerId)).ktpAt !== null,
    (await rowsOf(w, 'customerKtp', { customerId })).map((row) => [row.nik, row.name]),
  ]);
const link = (w: World, customerId: string, on = true, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('setOrderLink', { customerId, on });
const oldBon = async (w: World, customerId: string): Promise<string> =>
  (
    await w.sales('owner').run('recordOpeningBon', {
      customerId,
      amount: 50_000,
      dueOn: w.now() + 30 * DAY,
      note: null,
    })
  ).bonId;
const voidBon = (w: World, bonId: string, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('voidOpeningBon', { bonId, reason: 'Salah catat' });
const bonsNow = async (w: World, customerId: string) =>
  new Told(
    (await rowsOf(w, 'openingCustomers'))
      .filter((row) => row.customerId === customerId)
      .map((row) => [row.kind, row.amount, row.left, row.voidedAt !== null]),
  );
const paket = (w: World, more: object = {}, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('setPaket', {
    paketId: null,
    name: 'Paket uji',
    items: [
      { itemId: w.glass, qty: 1 },
      { itemId: w.charger, qty: 1 },
    ],
    price: 140_000,
    ...more,
  });
const paketsNow = async (w: World, paketId: string) =>
  new Told(
    (await rowsOf(w, 'pakets', { withArchived: true }))
      .filter((row) => row.id === paketId)
      .map((row) => [
        row.name,
        row.price,
        row.archived,
        row.items.map((item: any) => [item.name, item.qty, item.onHand]),
      ]),
  );
const learn = (
  w: World,
  lines: readonly { readonly said: string; readonly itemId: string }[],
  customerId: string | null = null,
  role: DemoRepairRole = 'counter',
) => w.sales(role).run('learnOrderWords', { customerId, lines });
/** What each of `said` is taken for. */
const taken = async (w: World, said: readonly string[], customerId: string | null = null) =>
  new Told(
    (await rowsOf(w, 'orderWords', { said, customerId }))
      .map((row) => [row.said, row.itemId === w.glass ? 'kaca' : 'charger'])
      .sort(),
  );
const emptied = (w: World, itemId = w.glass, role: DemoRepairRole = 'counter') =>
  w.sales(role).run('recordEmptiedCart', {
    lines: [{ itemId, name: 'Kaca uji', qty: 2, unitPrice: PRICE }],
  });
/* eslint-enable @typescript-eslint/no-explicit-any */

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  'a cash sale': (w) => sell(w, 2),
  'more sold than the shelf holds': (w) => sell(w, 9),
  'paid too little': (w) => sell(w, 2, { payments: cash(10_000) }),
  'paid too much': (w) => sell(w, 2, { payments: cash(90_000) }),
  'not paid': (w) => sell(w, 2, { payments: [] }),
  'too little handed over': (w) =>
    sell(w, 2, { payments: [{ account: 'cash', amount: 70_000, tendered: 50_000 }] }),
  'handed over with change': (w) =>
    sell(w, 2, { payments: [{ account: 'cash', amount: 70_000, tendered: 100_000 }] }),
  'paid by transfer': (w) => sell(w, 2, { payments: [{ account: w.bank, amount: 70_000 }] }),
  'paid half by transfer': (w) =>
    sell(w, 2, { payments: [...cash(35_000), { account: w.bank, amount: 35_000 }] }),
  'paid to an account that is not there': (w) =>
    sell(w, 2, { payments: [{ account: `account:${NOBODY}`, amount: 70_000 }] }),
  'goods with no price': (w) =>
    sell(w, 1, { lines: [{ itemId: w.unpriced, qty: 1 }], payments: [] }),
  'goods that are not there': (w) =>
    sell(w, 1, { lines: [{ itemId: NOBODY, qty: 1 }], payments: [] }),
  'goods no longer sold': async (w) => {
    await archive(w);
    return sell(w, 1);
  },
  'the same goods on two lines': (w) =>
    sell(w, 2, {
      lines: [
        { itemId: w.glass, qty: 1 },
        { itemId: w.glass, qty: 1 },
      ],
    }),
  'sold by a technician': (w) => sell(w, 1, {}, 'technician'),
  'sold to a customer who is not there': (w) => sell(w, 1, { customerId: NOBODY }),
  'on bon with no customer': (w) => sell(w, 2, { payments: [], bon: 70_000 }),
  'on bon at Umum': async (w) =>
    sell(w, 2, { customerId: await buyer(w), payments: [], bon: 70_000 }),
  'on bon within the limit': async (w) =>
    sell(w, 2, { customerId: await owing(w, 100_000), payments: [], bon: 70_000 }),
  'on bon past the limit': async (w) =>
    sell(w, 2, { customerId: await owing(w, 50_000), payments: [], bon: 70_000 }),
  'half on bon': async (w) =>
    sell(w, 2, { customerId: await owing(w, 50_000), payments: cash(35_000), bon: 35_000 }),
  'on bon with no number': async (w) =>
    sell(w, 2, { customerId: await buyer(w, null), payments: [], bon: 70_000 }),
  'a discount by the counter': (w) => discounted(w, 5_000, 'counter'),
  'a discount by a manager': (w) => discounted(w, 5_000, 'manager'),
  'a discount by a manager past their limit': (w) =>
    sell(
      w,
      5,
      { discount: { amount: 150_000, reason: 'Langganan' }, payments: cash(25_000) },
      'manager',
    ),
  'a discount by the owner': (w) => discounted(w, 5_000, 'owner'),
  'a discount of the whole sale': (w) => discounted(w, 2 * PRICE, 'owner', { payments: [] }),
  'rounded where the store does not round': (w) =>
    sell(w, 1, { rounding: 500, payments: cash(35_500) }),
  'rounded by too much': async (w) => {
    await w.sales('owner').run('setCashRounding', { step: 1_000 });
    return sell(w, 1, { rounding: 500, payments: cash(35_500) });
  },
  cancelled: async (w) => cancel(w, (await sell(w, 2)).saleId),
  'cancelled twice': async (w) => {
    const { saleId } = await sell(w, 2);
    return twice(() => cancel(w, saleId));
  },
  'cancelled by the counter': async (w) => cancel(w, (await sell(w, 1)).saleId, 'counter'),
  'cancelled by a manager': async (w) => cancel(w, (await sell(w, 1)).saleId, 'manager'),
  'cancelled by a manager past their limit': async (w) =>
    cancel(w, (await sell(w, 5)).saleId, 'manager'),
  'a sale that is not there cancelled': (w) => cancel(w, NOBODY),
  'cancelled after some came back': async (w) => {
    const { saleId } = await sell(w, 2);
    await giveBack(w, saleId, 1);
    return cancel(w, saleId);
  },
  'the counter giving back the cash of a sale paid by transfer too': async (w) => {
    const sale = await sell(w, 2, {
      payments: [...cash(40_000), { account: w.bank, amount: 2 * PRICE - 40_000 }],
    });
    await giveBack(w, sale.saleId, 1);
    return handBack(w, sale, PRICE);
  },
  'the counter giving back more cash than came in': async (w) => {
    const sale = await sell(w, 2, {
      payments: [...cash(PRICE - 1_000), { account: w.bank, amount: PRICE + 1_000 }],
    });
    await giveBack(w, sale.saleId, 1);
    return handBack(w, sale, PRICE);
  },
  'cancelled after its drawer was counted': async (w) => {
    const { saleId } = await sell(w, 2);
    await w.money('owner').run('countCash', { counted: await drawer(w) });
    return cancel(w, saleId);
  },
  'returned after its drawer was counted': async (w) => {
    const { saleId } = await sell(w, 2);
    await w.money('owner').run('countCash', { counted: await drawer(w) });
    return giveBack(w, saleId, 1);
  },
  'one returned': async (w) => giveBack(w, (await sell(w, 2)).saleId, 1),
  'one returned damaged': async (w) =>
    giveBack(w, (await sell(w, 2)).saleId, 1, 'owner', { damaged: true, cause: 'store' }),
  'more returned than sold': async (w) => giveBack(w, (await sell(w, 2)).saleId, 3),
  'the same piece returned twice': async (w) => {
    const { saleId } = await sell(w, 1);
    return twice(() => giveBack(w, saleId, 1));
  },
  'goods returned from another sale': async (w) =>
    giveBack(w, (await sell(w, 2)).saleId, 1, 'owner', { itemId: w.charger }),
  'returned by the counter': async (w) => giveBack(w, (await sell(w, 1)).saleId, 1, 'counter'),
  'returned by a manager past their limit': async (w) =>
    giveBack(w, (await sell(w, 5)).saleId, 4, 'manager'),
  'returned from a cancelled sale': async (w) => {
    const { saleId } = await sell(w, 2);
    await cancel(w, saleId);
    return giveBack(w, saleId, 1);
  },
  exchanged: async (w) => exchange(w, (await sell(w, 2)).saleId, 'manager'),
  'exchanged by the counter': async (w) => exchange(w, (await sell(w, 2)).saleId, 'counter'),
  'exchanged for more than was bought': async (w) =>
    exchange(w, (await sell(w, 1)).saleId, 'owner', 2),
  'returned after an owner gave some of it back': async (w) => {
    const sale = await sell(w, 2);
    await goodwill(w, sale, 20_000);
    return new Told((await giveBack(w, sale.saleId, 2)).amount);
  },
  'returned after an owner gave all of it back': async (w) => {
    const sale = await sell(w, 2);
    await goodwill(w, sale, 70_000);
    return new Told((await giveBack(w, sale.saleId, 1)).amount);
  },
  'cancelled after an owner gave some of it back': async (w) => {
    const sale = await sell(w, 2);
    await goodwill(w, sale, 20_000);
    await cancel(w, sale.saleId);
    // What is left to give back is all that is.
    return goodwill(w, sale, 50_000);
  },
  'exchanged at full worth after an owner gave some of it back': async (w) => {
    const sale = await sell(w, 1);
    await goodwill(w, sale, 20_000);
    return exchange(w, sale.saleId, 'counter');
  },
  'returned by a manager past their limit over a swap': async (w) => {
    await setPrice(w, w.glass, 20_000);
    const { saleId } = await sell(w, 3, { payments: cash(60_000) });
    await giveBack(w, saleId, 1, 'manager');
    const swapped = await w.sales('counter').run('exchangeSale', {
      back: { saleId, ...back(w, 2) },
      sale: { customerId: null, lines: [{ itemId: w.glass, qty: 2 }], payments: [] },
    });
    return giveBack(w, swapped.saleId, 1, 'manager');
  },
  'swapped for less by the counter': async (w) => {
    await setPrice(w, w.charger, 20_000);
    return exchangeFree(w, (await sell(w, 1)).saleId, 'counter');
  },
  'swapped for less by a manager': async (w) => {
    await setPrice(w, w.charger, 20_000);
    return exchangeFree(w, (await sell(w, 1)).saleId, 'manager');
  },
  'claimed with no warranty': async (w) => claim(w, (await sell(w, 2)).saleId, 1),
  claimed: async (w) => {
    await warranty(w, 30);
    return claim(w, (await sell(w, 2)).saleId, 1);
  },
  'more claimed than sold': async (w) => {
    await warranty(w, 30);
    return claim(w, (await sell(w, 1)).saleId, 2);
  },
  'a price for a category that is not there': (w) =>
    w.sales('owner').run('setPrices', {
      itemId: w.glass,
      prices: [{ categoryId: NOBODY, price: 1_000 }],
    }),
  'a price for goods that are not there': (w) =>
    w.sales('owner').run('setPrices', {
      itemId: NOBODY,
      prices: [{ categoryId: w.tenantId, price: 1_000 }],
    }),
  'prices of many items by the counter': (w) => manyPrices(w, {}, 'counter'),
  'prices of many items, one not there': (w) => manyPrices(w, { itemId: NOBODY }),
  'a price by the counter': (w) =>
    w.sales('counter').run('setPrices', {
      itemId: w.glass,
      prices: [{ categoryId: w.tenantId, price: 1_000 }],
    }),
  'a limit for a customer with no number': async (w) =>
    w.sales('owner').run('setCustomerBonLimit', {
      customerId: await buyer(w, null),
      bonLimit: 50_000,
    }),
  'a limit for a customer who is not there': (w) =>
    w.sales('owner').run('setCustomerBonLimit', { customerId: NOBODY, bonLimit: 50_000 }),
  'a category that is not there for a customer': async (w) =>
    w.sales('owner').run('setCustomerCategory', {
      customerId: await buyer(w),
      categoryId: NOBODY,
    }),
  'a bill sent by the counter': async (w) =>
    w.sales('counter').run('recordBillSent', { customerId: await buyer(w) }),
  'a bill sent to a customer who is not there': (w) =>
    w.sales('manager').run('recordBillSent', { customerId: NOBODY }),
  'a bill sent': async (w) =>
    w.sales('manager').run('recordBillSent', { customerId: await buyer(w) }),
  'a promise to pay yesterday': async (w) =>
    w.sales('manager').run('recordPaymentPromise', {
      customerId: await buyer(w),
      promisedOn: w.now() - DAY,
    }),
  'a promise to pay months from now': async (w) =>
    w.sales('owner').run('recordPaymentPromise', {
      customerId: await buyer(w),
      promisedOn: w.now() + 90 * DAY,
    }),
  'a promise to pay, taken off again': async (w) => {
    const customerId = await buyer(w);
    const keep = (promisedOn: number | null) =>
      w.sales('manager').run('recordPaymentPromise', { customerId, promisedOn });
    await keep(w.now() + 5 * DAY);
    return keep(null);
  },
  'a quote': (w) => quote(w),
  'a quote for a customer who is not there': (w) => quote(w, { customerId: NOBODY }),
  'a quote already over': (w) => quote(w, { validUntil: w.now() - 3 * DAY }),
  'a quote for goods with no price': (w) => quote(w, { lines: [{ itemId: w.unpriced, qty: 1 }] }),
  'a quote with a discount past the limit': (w) =>
    quote(w, { discount: { amount: 5_000, reason: 'Langganan' } }),
  'a quote of goods no longer sold': async (w) => {
    await archive(w);
    return quote(w);
  },
  'a quote for too long': (w) => quote(w, { validUntil: w.now() + 400 * DAY }),
  'a quote cancelled twice': async (w) => {
    const { quoteId } = await quote(w);
    return twice(() =>
      w.sales('counter').run('cancelQuote', { quoteId: quoteId ?? CART, reason: 'Batal' }),
    );
  },
  'the counter selling a quote with a discount given on it': async (w) => {
    const discount = { amount: 5_000, reason: 'Langganan' };
    const customerId = await buyer(w);
    const lines = [{ itemId: w.glass, qty: 2 }];
    await w.sales('owner').run('writeQuote', {
      quoteId: CART,
      customerId,
      lines,
      discount,
      validUntil: w.now() + 3 * DAY,
    });
    const cart = { customerId, lines, discount, quoteId: CART };
    await sell(w, 2, { ...cart, payments: cash(2 * PRICE - 5_000) });
  },
  'a quote with a discount given on it, sold with fewer goods': async (w) => {
    const discount = { amount: 5_000, reason: 'Langganan' };
    const customerId = await buyer(w);
    await w.sales('owner').run('writeQuote', {
      quoteId: CART,
      customerId,
      lines: [{ itemId: w.glass, qty: 2 }],
      discount,
      validUntil: w.now() + 3 * DAY,
    });
    await sell(w, 1, { customerId, discount, quoteId: CART, payments: cash(PRICE - 5_000) });
  },
  'a quote open again once its sale is cancelled': async (w) => {
    const customerId = await buyer(w);
    await quote(w, { customerId });
    const status = async () => {
      const [{ status: now, saleNumber }] = await rowsOf(w, 'quote', {
        quoteId: CART,
        now: w.now(),
      });
      return [now, saleNumber === null];
    };
    const { saleId } = await sell(w, 2, { customerId, quoteId: CART });
    const sold = await status();
    await cancel(w, saleId);
    return new Told([sold, await status()]);
  },
  'Titipan left on two quotes': async (w) => {
    const customerId = await buyer(w);
    const second = '01920000-0000-7000-8000-00000000abce';
    await quote(w, { customerId });
    await quote(w, { customerId, quoteId: second });
    for (const quoteId of [CART, second]) {
      await w.sales('counter').run('takeQuoteDownPayment', { quoteId, payments: cash(20_000) });
    }
    await sell(w, 1, {
      customerId,
      payments: [
        { account: 'customer_deposits', amount: 30_000, depositOf: customerId },
        ...cash(PRICE - 30_000),
      ],
    });
    const mine = (await rowsOf(w, 'quotes', { now: w.now() })).filter(
      (row) => row.customerId === customerId,
    );
    return new Told(mine.map((row) => row.downPaid));
  },
  'a DP on a quote': async (w) => {
    await quote(w);
    return w
      .sales('counter')
      .run('takeQuoteDownPayment', { quoteId: CART, payments: cash(20_000) });
  },
  'a DP on a quote that is not there': (w) =>
    w.sales('counter').run('takeQuoteDownPayment', { quoteId: NOBODY, payments: cash(20_000) }),
  'an old bon twice': async (w) => {
    const customerId = await buyer(w);
    return twice(() =>
      w.sales('owner').run('recordOpeningBon', {
        customerId,
        amount: 50_000,
        dueOn: w.now() + 30 * DAY,
        note: null,
      }),
    );
  },
  'no old debts, said by the owner': async (w) => {
    await w.sales('owner').run('answerOpening', { none: true });
    const said = (await rowsOf(w, 'openingAnswer'))[0].none;
    await w.sales('owner').run('answerOpening', { none: false });
    return new Told([said, (await rowsOf(w, 'openingAnswer'))[0]]);
  },
  'no old debts, said by the counter': (w) =>
    w.sales('counter').run('answerOpening', { none: true }),
  'counted lower': (w) => count(w, 3),
  'counted lower with no note': (w) => count(w, 3, {}),
  'counted higher with no note': (w) => count(w, 8, {}),
  'counted by the counter': (w) =>
    w.inventory('counter').run('countStock', { counts: [{ itemId: w.glass, counted: 3 }] }),
  'counted twice at once': (w) =>
    w.inventory('manager').run('countStock', {
      note: 'Hitung ulang',
      counts: [
        { itemId: w.glass, counted: 3 },
        { itemId: w.glass, counted: 4 },
      ],
    }),
  'counted though not there': (w) => count(w, 3, {}, NOBODY),
  'counted though no longer sold': async (w) => {
    await archive(w);
    return count(w, 3);
  },
  'set aside': (w) => setAside(w, 1),
  'more set aside than the shelf holds': (w) => setAside(w, 9),
  'set aside though not there': (w) => setAside(w, 1, NOBODY),
  'brought back from Rusak': async (w) => {
    await setAside(w, 2);
    return restore(w, 1);
  },
  'more brought back than Rusak holds': async (w) => {
    await setAside(w, 1);
    return restore(w, 2);
  },
  'brought back by a manager': async (w) => {
    await setAside(w, 1);
    return restore(w, 1, 'manager');
  },
  'two items of one code': (w) =>
    twice(() => w.inventory('owner').run('addItem', { name: 'P', code: 'UJI-1', fits: [] })),
  'two items of one barcode': (w) =>
    twice(() => w.inventory('owner').run('addItem', { name: 'P', barcode: '899100', fits: [] })),
  'an item of a category that is not there': (w) =>
    w.inventory('owner').run('addItem', { name: 'P', categoryId: NOBODY, fits: [] }),
  'an item that is not there changed': (w) =>
    w.inventory('owner').run('editItem', { itemId: NOBODY, name: 'P', fits: [], archived: false }),
  'a minimum for an item that is not there': (w) =>
    w.inventory('owner').run('setMinimum', { itemId: NOBODY, minimum: 2 }),
  'a first cost before any count': async (w) => {
    const { itemId } = await w.inventory('owner').run('addItem', { name: 'P', fits: [] });
    return w.inventory('owner').run('setOpeningCost', { itemId, unitCost: 10_000 });
  },
  'a cost for a movement that is not there': (w) =>
    w.inventory('owner').run('priceStock', { movementId: NOBODY, unitCost: 10_000 }),
  'two categories of one name': (w) =>
    twice(() =>
      w
        .inventory('owner')
        .run('addCategory', { name: 'Kembar', isPart: false, fields: [], nameFormat: 'Kembar' }),
    ),
  'two opnames at once': (w) =>
    twice(() => w.inventory('manager').run('startOpname', { categoryIds: [w.category] })),
  'an opname approved before it was sent': async (w) => {
    const { opnameId } = await opname(w);
    return w.inventory('owner').run('approveOpname', { opnameId, missingAsZero: false });
  },
  'an opname sent with nothing counted': async (w) => {
    const { port, opnameId } = await opname(w);
    return port.run('submitOpname', { opnameId });
  },
  'an opname that is not there counted': (w) =>
    w.inventory('manager').run('countOpname', {
      opnameId: NOBODY,
      counts: [{ itemId: w.glass, counted: 1 }],
    }),
  'an opname of goods outside it': async (w) => {
    const { itemId } = await w.inventory('owner').run('addItem', { name: 'P', fits: [] });
    const { port, opnameId } = await opname(w);
    return port.run('countOpname', { opnameId, counts: [{ itemId, counted: 1 }] });
  },
  'an opname of a category that is not there': async (w) => {
    const { port, opnameId } = await opname(w);
    await port.run('rejectOpname', { opnameId });
    return port.run('startOpname', { categoryIds: [NOBODY] });
  },
  'an opname approved by a manager with goods of no known cost missing': async (w) => {
    const { opnameId } = await opname(w);
    const counter = w.inventory('technician');
    await counter.run('countOpname', { opnameId, counts: [{ itemId: w.glass, counted: 3 }] });
    await counter.run('submitOpname', { opnameId });
    return w.inventory('manager').run('approveOpname', { opnameId, missingAsZero: false });
  },
  'an opname approved by who counted': async (w) => {
    const { port, opnameId } = await opname(w);
    await port.run('countOpname', { opnameId, counts: [{ itemId: w.glass, counted: 3 }] });
    await port.run('submitOpname', { opnameId });
    return port.run('approveOpname', { opnameId, missingAsZero: false });
  },
  'an opname approved by the owner': async (w) => {
    const { port, opnameId } = await opname(w);
    await port.run('countOpname', { opnameId, counts: [{ itemId: w.glass, counted: 3 }] });
    await port.run('submitOpname', { opnameId });
    return w.inventory('owner').run('approveOpname', { opnameId, missingAsZero: false });
  },
  'a list of price categories': async (w) => {
    await twoCategories(w);
    return categoryList(w);
  },
  'price categories by a manager': (w) => setCategories(w, {}, 'manager'),
  'price categories by the counter': (w) => setCategories(w, {}, 'counter'),
  'two price categories of one name': (w) =>
    setCategories(w, { others: [CUSTOMER_CATEGORIES[0], CUSTOMER_CATEGORIES[0]] }),
  'a price category named as Umum': (w) =>
    setCategories(w, { others: [{ ...CUSTOMER_CATEGORIES[0], name: ' umum ' }] }),
  'one price category listed twice': async (w) => {
    const [id] = await twoCategories(w);
    return keeping(w, [id, id]);
  },
  'Umum listed among the others': (w) => keeping(w, [w.tenantId]),
  'price categories saved from an old list': async (w) => {
    const basis = (await categoriesNow(w)).find((row) => row.isUmum)?.savedAt ?? null;
    await setCategories(w);
    return setCategories(w, { basis });
  },
  'a price category taken off': async (w) => {
    const [kept] = await twoCategories(w);
    await keeping(w, [kept]);
    return categoryList(w);
  },
  'a customer in a price category': async (w) => {
    const [categoryId] = await twoCategories(w);
    const customerId = await buyer(w);
    await w.sales('owner').run('setCustomerCategory', { customerId, categoryId });
    return termsNow(w, customerId);
  },
  'a customer whose price category was taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    const customerId = await buyer(w);
    await w.sales('owner').run('setCustomerCategory', { customerId, categoryId });
    await setCategories(w, { others: [] });
    return termsNow(w, customerId);
  },
  'the due date of bon after its customer moved to another category': async (w) => {
    const [categoryId] = await twoCategories(w);
    const customerId = await buyer(w);
    await w.sales('owner').run('setCustomerCategory', { customerId, categoryId });
    const { saleId } = await sell(w, 1, { customerId, payments: [], bon: PRICE });
    const due = async () => {
      const [{ bonDueAt }] = await rowsOf(w, 'customerTerms', { customerIds: [customerId] });
      const bons = await rowsOf(w, 'customerBons', { customerId });
      const [{ soldAt, bonDays }] = await rowsOf(w, 'sale', { saleId });
      const days = (at: number) => Math.floor((at - soldAt) / DAY);
      return [days(bonDueAt), days(bons.find((row) => row.documentId === saleId).dueOn), bonDays];
    };
    const before = await due();
    await w.sales('owner').run('setCustomerCategory', { customerId, categoryId: null });
    return new Told([before, await due()]);
  },
  'sold to a customer whose price category was taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    const customerId = await buyer(w);
    await w.sales('owner').run('setCustomerCategory', { customerId, categoryId });
    await setCategories(w, { others: [] });
    return sell(w, 2, { customerId });
  },
  'a customer put in a price category taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    await setCategories(w, { others: [] });
    return w.sales('owner').run('setCustomerCategory', { customerId: await buyer(w), categoryId });
  },
  'a customer put in Umum by its id': async (w) =>
    w
      .sales('owner')
      .run('setCustomerCategory', { customerId: await buyer(w), categoryId: w.tenantId }),
  'a price for a price category taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    await setCategories(w, { others: [] });
    return w
      .sales('owner')
      .run('setPrices', { itemId: w.glass, prices: [{ categoryId, price: 1_000 }] });
  },
  'a price cleared for a price category taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    await setCategories(w, { others: [] });
    return w
      .sales('owner')
      .run('setPrices', { itemId: w.glass, prices: [{ categoryId, price: null }] });
  },
  "a product's price": async (w) => {
    const { itemIds, productId } = await asProduct(w);
    await setPrice(w, productId, 50_000);
    await twoCategories(w);
    return pricesNow(w, itemIds[0]);
  },
  "a product's price once none of its options is sold": async (w) => {
    const { itemIds, productId } = await asProduct(w);
    for (const itemId of itemIds) await takeOff(w, itemId);
    return setPrice(w, productId, 50_000);
  },
  "a product's price while one of its options is sold": async (w) => {
    const { itemIds, productId } = await asProduct(w);
    await takeOff(w, itemIds[0]!);
    return setPrice(w, productId, 50_000);
  },
  'a warranty for an item category that is not there': (w) =>
    w.sales('owner').run('setWarranties', { warranties: [{ categoryId: NOBODY, days: 7 }] }),
  'a price for goods no longer sold': async (w) => {
    await archive(w);
    return w
      .sales('owner')
      .run('setPrices', { itemId: w.glass, prices: [{ categoryId: w.tenantId, price: 1_000 }] });
  },
  'a price cleared for goods no longer sold': async (w) => {
    await archive(w);
    await w
      .sales('owner')
      .run('setPrices', { itemId: w.glass, prices: [{ categoryId: w.tenantId, price: null }] });
    await twoCategories(w);
    return pricesNow(w);
  },
  "a store's own price": async (w) => {
    await twoCategories(w);
    await storePrice(w);
    return pricesNow(w);
  },
  "a store's own price cleared": async (w) => {
    await storePrice(w);
    await storePrice(w, { price: null });
    await twoCategories(w);
    return pricesNow(w);
  },
  'prices of many items at once, one cleared': async (w) => {
    await manyPrices(w);
    const first = await pricesNow(w);
    await manyPrices(w, { price: null });
    return [first, await pricesNow(w)];
  },
  "a store's own price by a manager": (w) => storePrice(w, {}, 'manager'),
  "a store's own price by the store's owner": (w) => storePrice(w, {}, 'storeOwner'),
  "a store's own price by the counter": (w) => storePrice(w, {}, 'counter'),
  "a store's own price for goods that are not there": (w) => storePrice(w, { itemId: NOBODY }),
  "a store's own price for a category that is not there": (w) =>
    storePrice(w, { categoryId: NOBODY }),
  "a store's own price for goods no longer sold": async (w) => {
    await archive(w);
    return storePrice(w);
  },
  "sold at the store's own price": async (w) => {
    await storePrice(w);
    return sell(w, 2);
  },
  'a price rule': async (w) => {
    const [categoryId] = await twoCategories(w);
    await priceRule(w, categoryId, 10);
    return pricesNow(w);
  },
  'a price rule cleared': async (w) => {
    const [categoryId] = await twoCategories(w);
    await priceRule(w, categoryId, 10);
    await priceRule(w, categoryId, null);
    return pricesNow(w);
  },
  'a price rule by a manager': async (w) =>
    priceRule(w, (await twoCategories(w))[0], 10, w.category, 'manager'),
  'a price rule for Umum': (w) => priceRule(w, w.tenantId, 10),
  'a price rule for a category that is not there': (w) => priceRule(w, NOBODY, 10),
  'a price rule for goods of no category': async (w) => {
    const [categoryId] = await twoCategories(w);
    return priceRule(w, categoryId, 10, w.tenantId);
  },
  'a price rule for an item category that is not there': async (w) =>
    priceRule(w, (await twoCategories(w))[0], 10, NOBODY),
  'a price rule for a price category taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    await setCategories(w, { others: [] });
    return priceRule(w, categoryId, 10);
  },
  'a price rule cleared for a price category taken off': async (w) => {
    const [categoryId] = await twoCategories(w);
    await setCategories(w, { others: [] });
    return priceRule(w, categoryId, null);
  },
  'one price rule of two not there': async (w) => {
    const [categoryId] = await twoCategories(w);
    await w
      .sales('owner')
      .run('setPriceRules', {
        rules: [
          { itemCategoryId: w.category, rules: [{ categoryId, percent: 10 }] },
          { itemCategoryId: NOBODY, rules: [{ categoryId, percent: 10 }] },
        ],
      })
      .catch(() => undefined);
    return pricesNow(w);
  },
  'a KTP kept': async (w) => {
    const customerId = await buyer(w);
    await ktp(w, customerId);
    return ktpsNow(w, customerId);
  },
  'a second KTP kept': async (w) => {
    const customerId = await buyer(w);
    await ktp(w, customerId);
    await ktp(w, customerId, { nik: '9201011508900002', name: 'Uji Dua' });
    return ktpsNow(w, customerId);
  },
  'a KTP kept under a record joined into another': async (w) => {
    const joined = await buyer(w);
    const { customerId } = await w
      .sales('counter')
      .run('addSaleCustomer', { name: 'Uji Lain', phone: '081234567899' });
    await ktp(w, joined);
    await w.repair('owner').run('joinCustomers', { customerId: joined, into: customerId });
    return ktpsNow(w, customerId);
  },
  'a KTP of a customer who is not there': (w) => ktp(w, NOBODY),
  'a KTP with a number no KTP carries': async (w) =>
    ktp(w, await buyer(w), { nik: '0000000000000000' }),
  'a KTP by a technician': async (w) => ktp(w, await buyer(w), {}, 'technician'),
  'an order link': async (w) => {
    const customerId = await buyer(w);
    const { code } = await link(w, customerId);
    const { orderCode } = await customerNow(w, customerId);
    return new Told([code === orderCode, String(code).length]);
  },
  'an order link made new': async (w) => {
    const customerId = await buyer(w);
    const first = await link(w, customerId);
    const second = await link(w, customerId);
    const { orderCode } = await customerNow(w, customerId);
    return new Told([first.code === second.code, second.code === orderCode]);
  },
  'an order link turned off': async (w) => {
    const customerId = await buyer(w);
    await link(w, customerId);
    const { code } = await link(w, customerId, false);
    return new Told([code, (await customerNow(w, customerId)).orderCode]);
  },
  'an order link never on turned off': async (w) => link(w, await buyer(w), false),
  'an order link for a customer with no number': async (w) => link(w, await buyer(w, null)),
  'an order link for a customer who is not there': (w) => link(w, NOBODY),
  'an order link turned off for a customer who is not there': (w) => link(w, NOBODY, false),
  'an order link by the counter': async (w) => link(w, await buyer(w), true, 'counter'),
  'an old bon': async (w) => {
    const customerId = await buyer(w);
    await oldBon(w, customerId);
    return bonsNow(w, customerId);
  },
  'an old bon for the same number under two names': async (w) => {
    await oldBon(w, await buyer(w));
    return oldBon(w, await buyer(w, '+62 812-3456-7890', 'Orang Lain'));
  },
  'an old bon for another number': async (w) => {
    await oldBon(w, await buyer(w));
    return oldBon(w, await buyer(w, '081234567891'));
  },
  'an old bon for a customer with no number': async (w) => oldBon(w, await buyer(w, null)),
  'an old bon for a customer who is not there': (w) => oldBon(w, NOBODY),
  'an old bon cancelled': async (w) => {
    const customerId = await buyer(w);
    await voidBon(w, await oldBon(w, customerId));
    return bonsNow(w, customerId);
  },
  'an old bon cancelled, then written again': async (w) => {
    const customerId = await buyer(w);
    await voidBon(w, await oldBon(w, customerId));
    await oldBon(w, customerId);
    return bonsNow(w, customerId);
  },
  'an old bon cancelled twice': async (w) => {
    const bonId = await oldBon(w, await buyer(w));
    return twice(() => voidBon(w, bonId));
  },
  'an old bon that is not there cancelled': (w) => voidBon(w, NOBODY),
  'an old bon cancelled by the counter': async (w) =>
    voidBon(w, await oldBon(w, await buyer(w)), 'counter'),
  'an old bon cancelled after some was paid': async (w) => {
    const bonId = await oldBon(w, await buyer(w));
    await w.money('owner').run('receivePayments', {
      document: { kind: 'sales.opening_bon', id: bonId, label: 'Bon sebelum Bolusi' },
      payments: cash(20_000),
    });
    return voidBon(w, bonId);
  },
  'a cart emptied': (w) => emptied(w),
  'a cart emptied of goods that are not there': (w) => emptied(w, NOBODY),
  'a cart emptied by a technician': (w) => emptied(w, w.glass, 'technician'),
  'a paket': async (w) => paketsNow(w, (await paket(w)).paketId),
  'a paket changed': async (w) => {
    const { paketId } = await paket(w);
    await paket(w, {
      paketId,
      name: '  Paket lain ',
      price: 60_000,
      items: [{ itemId: w.glass, qty: 2 }],
    });
    return paketsNow(w, paketId);
  },
  'a paket taken off the list': async (w) => {
    const { paketId } = await paket(w);
    await paket(w, { paketId, archived: true });
    return paketsNow(w, paketId);
  },
  'a paket by a manager': (w) => paket(w, {}, 'manager'),
  'a paket by the counter': (w) => paket(w, {}, 'counter'),
  'a paket of goods that are not there': (w) => paket(w, { items: [{ itemId: NOBODY, qty: 2 }] }),
  'a paket of goods no longer sold': async (w) => {
    await archive(w);
    return paket(w);
  },
  'a paket of goods no longer sold taken off the list': async (w) => {
    const { paketId } = await paket(w);
    await archive(w);
    await paket(w, { paketId, archived: true });
    return paketsNow(w, paketId);
  },
  'every piece of a paket swapped for its own product': async (w) => {
    const items = [
      { itemId: w.glass, qty: 1 },
      { itemId: w.charger, qty: 1 },
    ];
    const chargerPrice = 120_000;
    await setPrice(w, w.charger, chargerPrice);
    const { paketId } = await paket(w, { items, price: PRICE + chargerPrice - 10_000 });
    const { saleId } = await sell(w, 1, {
      lines: items,
      pakets: [{ paketId, count: 1 }],
      payments: cash(PRICE + chargerPrice - 10_000),
    });
    const swapped = await w.sales('counter').run('exchangeSale', {
      back: {
        saleId,
        reason: 'Tukar warna',
        lines: items.map((line) => ({ ...line, damaged: false })),
      },
      sale: { customerId: null, lines: items, payments: [] },
    });
    const [sale] = await rowsOf(w, 'sale', { saleId: swapped.saleId });
    const saved = sale.pakets.map(({ name, count, saving }: Record<string, unknown>) => ({
      name,
      count,
      saving,
    }));
    const { amount } = await giveBack(w, swapped.saleId, 1);
    return [swapped.total, swapped.left, saved, amount];
  },
  'a paket piece swapped for its own product, then brought back': async (w) => {
    const items = [
      { itemId: w.glass, qty: 1 },
      { itemId: w.charger, qty: 1 },
    ];
    const chargerPrice = 120_000;
    await setPrice(w, w.charger, chargerPrice);
    const price = PRICE + chargerPrice - 10_000;
    const { paketId } = await paket(w, { items, price });
    const { saleId } = await sell(w, 1, {
      lines: items,
      pakets: [{ paketId, count: 1 }],
      payments: cash(price),
    });
    const swapped = await w.sales('counter').run('exchangeSale', {
      back: { saleId, ...back(w, 1) },
      sale: { customerId: null, lines: [{ itemId: w.glass, qty: 1 }], payments: [] },
    });
    const now = async (id: string) => {
      const [sale] = await rowsOf(w, 'sale', { saleId: id });
      return [sale.left, sale.returnedAmount, sale.swaps.kept.length, sale.swaps.carried.length];
    };
    const before = [await now(saleId), await now(swapped.saleId)];
    const { amount } = await giveBack(w, swapped.saleId, 1);
    return [swapped.total, swapped.left, before, amount];
  },
  'a paket sold': async (w) => {
    const { paketId } = await paket(w);
    return sell(w, 1, {
      lines: [
        { itemId: w.glass, qty: 1 },
        { itemId: w.charger, qty: 1 },
      ],
      pakets: [{ paketId, count: 1 }],
      payments: cash(140_000),
    });
  },
  'a paket sold from the quote that held it, once it was taken off the list': async (w) => {
    const { paketId } = await paket(w);
    const cart = {
      customerId: await buyer(w),
      lines: [
        { itemId: w.glass, qty: 1 },
        { itemId: w.charger, qty: 1 },
      ],
      pakets: [{ paketId, count: 1 }],
    };
    await quote(w, cart);
    await paket(w, { paketId, archived: true });
    return sell(w, 1, { ...cart, quoteId: CART, payments: cash(140_000) });
  },
  'a paket sold once it was taken off the list': async (w) => {
    const { paketId } = await paket(w);
    await paket(w, { paketId, archived: true });
    return sell(w, 1, {
      lines: [
        { itemId: w.glass, qty: 1 },
        { itemId: w.charger, qty: 1 },
      ],
      pakets: [{ paketId, count: 1 }],
      payments: cash(140_000),
    });
  },
  'words learned': async (w) => {
    await learn(w, [{ said: 'Kaca Bening', itemId: w.glass }]);
    return taken(w, ['kaca bening', 'casan']);
  },
  'words learned again for other goods': async (w) => {
    await learn(w, [{ said: 'barang uji', itemId: w.glass }]);
    await learn(w, [{ said: 'barang uji', itemId: w.charger }]);
    return taken(w, ['barang uji']);
  },
  "a customer's own words": async (w) => {
    const customerId = await buyer(w);
    await learn(w, [{ said: 'barang uji', itemId: w.glass }], customerId);
    await learn(w, [{ said: 'barang uji', itemId: w.charger }]);
    return taken(w, ['barang uji'], customerId);
  },
  'words learned for goods no longer sold': async (w) => {
    await learn(w, [{ said: 'kaca bening', itemId: w.glass }]);
    await archive(w);
    return taken(w, ['kaca bening']);
  },
  'words learned for goods that are not there': (w) =>
    learn(w, [{ said: 'barang uji', itemId: NOBODY }]),
  'words learned, some for goods that are not there': async (w) => {
    await learn(w, [
      { said: 'kaca bening', itemId: w.glass },
      { said: 'barang uji', itemId: NOBODY },
    ]).catch(() => undefined);
    return taken(w, ['kaca bening', 'barang uji']);
  },
  'words learned by a technician': (w) =>
    learn(w, [{ said: 'barang uji', itemId: w.glass }], null, 'technician'),
  'an order paid by the cashier': async (w) => {
    const { orderId } = await send(w);
    await w.sales('counter').run('takeCounterOrder', { orderId, released: false });
    await sell(w, 2, { orderId });
    return ordersNow(w);
  },
  'an order the cashier took a piece off': async (w) => {
    const { orderId } = await send(w);
    const { saleId } = await sell(w, 1, { orderId });
    const [sale] = await rowsOf(w, 'sale', { saleId });
    return new Told([sale.sellerName, sale.cashierName, sale.order.takenOff]);
  },
  'an order paid twice': async (w) => {
    const { orderId } = await send(w);
    await sell(w, 2, { orderId });
    return sell(w, 2, { orderId });
  },
  'an order whose sale was cancelled': async (w) => {
    const { orderId } = await send(w);
    const { saleId } = await sell(w, 2, { orderId });
    await cancel(w, saleId);
    return ordersNow(w);
  },
  'an order that is not there': (w) => sell(w, 1, { orderId: NOBODY }),
  'an order for a named buyer': async (w) => {
    await send(w, { customerId: await buyer(w) });
    return ordersNow(w);
  },
  'an order of goods with no price': (w) => send(w, { lines: [{ itemId: w.unpriced, qty: 1 }] }),
  'an order sent by a technician': (w) => send(w, {}, 'technician'),
  'an order opened by whoever sent it': async (w) =>
    w.sales('sales').run('takeCounterOrder', { ...(await sentId(w)), released: false }),
  'an order called off by the cashier': async (w) => {
    await closeOrder(w, await sentId(w), 'counter');
    return ordersNow(w);
  },
  'an order called off by a technician': async (w) => closeOrder(w, await sentId(w), 'technician'),
  'an order called off twice': async (w) => {
    const order = await sentId(w);
    return twice(() => closeOrder(w, order, 'sales'));
  },
  'an order the cashier says was typed in': async (w) =>
    closeOrder(w, await sentId(w), 'counter', 'typed'),
  'an order typed in by hand, for whoever served': async (w) => {
    await closeOrder(w, await sentId(w), 'sales', 'typed');
    const { saleId } = await sell(w, 2, { servedBy: w.userOf('sales') });
    const [sale] = await rowsOf(w, 'sale', { saleId });
    return new Told([sale.sellerName, sale.cashierName, sale.order]);
  },
  'a sale said to be served by a technician': (w) =>
    sell(w, 1, { servedBy: w.userOf('technician') }),
  'a sale rung up by a salesperson': (w) => sell(w, 1, {}, 'sales'),
};

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const real = await ending(await realWorld(Object.keys(STEPS).indexOf(name) + 1), step, read);
  expect(await ending(await madeUpWorld(), step, read)).toBe(real);
});

test('every command of Jual is done in both stores', () => {
  expect([...ran].sort()).toEqual(Object.keys(salesModule.commands).sort());
});

test('goods brought back past their days are refused, and nothing is recorded', async () => {
  for (const w of [await realWorld(900), await madeUpWorld()]) {
    const { saleId, itemId, paid } = await w.old();
    const before = await read(w);
    await expect(giveBack(w, saleId, 1, 'manager', { itemId })).rejects.toMatchObject({
      refusal: 'sales.refusal.pastReturnDays',
    });
    // The new goods are paid in full, so only the days stand in the way.
    const swapped = w.sales('counter').run('exchangeSale', {
      back: { saleId, ...back(w, 1, { itemId }) },
      sale: {
        customerId: null,
        lines: [{ itemId: w.glass, qty: 2 }],
        payments: cash(2 * PRICE - paid),
      },
    });
    await expect(swapped).rejects.toMatchObject({ refusal: 'sales.refusal.pastReturnDays' });
    expect(await read(w)).toEqual(before);
    await w.close();
  }
});

test('a Kiriman of the made-up store is dated by its own clock, not the day it is practised', async () => {
  const now = Date.UTC(2026, 6, 1, 3);
  const { inventory } = demoRepairRuntime('owner', { now }) as unknown as { inventory: TwinPort };
  const [item] = (await inventory.query('listItems', {})).rows;
  const { transferId } = await inventory.run('sendTransfer', {
    toStoreId: 'store-jayapura',
    note: null,
    lines: [{ itemId: item.id, qty: 1 }],
  });
  await inventory.run('trackTransfer', { transferId, expectedOn: storeDayBounds(now).start + DAY });
  const [sent] = (await inventory.query('getTransfer', { transferId })).rows;
  expect(sent.expectedOn).toBe(storeDayBounds(now).start + DAY);
});
