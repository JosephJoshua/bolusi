/**
 * The made-up store (Latihan and the previews) sells and keeps stock of its own, so what the sales
 * and stock rules refuse of a record is written there a second time (sales/demo-rules.ts). Each step
 * here is done in both, by the same person: they refuse for the same reason, or both let it through
 * and the drawer, the shelf and Rusak move the same.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { demoRepairRuntime, type DemoRepairRole } from '../src/repair/demo.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  realStore,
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

async function stocked(store: TwinStore): Promise<Omit<World, 'old'>> {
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
const buyer = async (w: World, phone: string | null = '081234567890'): Promise<string> =>
  (await w.sales('counter').run('addSaleCustomer', { name: 'Uji Coba', phone })).customerId;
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
  'a discount of the whole sale': (w) => discounted(w, 70_000, 'owner'),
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
  'one returned damaged with no cause': async (w) =>
    giveBack(w, (await sell(w, 2)).saleId, 1, 'owner', { damaged: true }),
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
  'claimed with no warranty': async (w) => claim(w, (await sell(w, 2)).saleId, 1),
  claimed: async (w) => {
    await warranty(w, 30);
    return claim(w, (await sell(w, 2)).saleId, 1);
  },
  'more claimed than sold': async (w) => {
    await warranty(w, 30);
    return claim(w, (await sell(w, 1)).saleId, 2);
  },
  'two prices for one category': (w) =>
    w.sales('owner').run('setPrices', {
      itemId: w.glass,
      prices: [
        { categoryId: w.tenantId, price: 1_000 },
        { categoryId: w.tenantId, price: 2_000 },
      ],
    }),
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
  'a first cost twice': (w) =>
    twice(() => w.inventory('owner').run('setOpeningCost', { itemId: w.glass, unitCost: 10_000 })),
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
};

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const real = await ending(await realWorld(Object.keys(STEPS).indexOf(name) + 1), step, read);
  expect(await ending(await madeUpWorld(), step, read)).toBe(real);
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
