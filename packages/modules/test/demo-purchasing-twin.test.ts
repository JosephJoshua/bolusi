/**
 * The made-up store (Latihan and the previews) buys with rules of its own beside the real commands:
 * what a record has to stand on (a placed order, a standing bill, a supplier's credit) is written
 * there a second time. Each step here is done in both stores, by the same person: they refuse for
 * the same reason, or both let it through and the drawer, the shelf, Rusak and what is owed to the
 * supplier move the same.
 */
import { expect, test } from 'vitest';

import { purchasingModule } from '../src/index.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  noting,
  realStore,
  settledCount,
  Told,
  type TwinStore,
} from './support/twin-stores.js';

const DAY = 86_400_000;

type Fields = Readonly<Record<string, unknown>>;

interface World extends TwinStore {
  /** Bought from `supplier`; ten on the shelf, two in Rusak. */
  readonly screen: string;
  /** Never bought here; none on the shelf. */
  readonly battery: string;
  /** `supplier`'s Titip jual; three on the shelf. */
  readonly consigned: string;
  readonly supplier: string;
  readonly otherSupplier: string;
  readonly bank: string;
}

const ran = new Set<string>();
const note = noting(ran);

async function stocked(from: TwinStore): Promise<World> {
  const store: TwinStore = { ...from, purchasing: (role) => note(from.purchasing(role)) };
  const inventory = store.inventory('owner');
  const owner = store.purchasing('owner');
  const item = async (name: string, counted: number): Promise<string> => {
    const { itemId } = await inventory.run('addItem', { name, code: null, fits: [] });
    if (counted > 0) await inventory.run('countStock', { counts: [{ itemId, counted }] });
    return itemId;
  };
  const supplier = async (name: string): Promise<string> =>
    (await owner.run('addSupplier', { name, phone: null, note: null })).supplierId;
  const screen = await item('LCD uji', 12);
  await inventory.run('moveToRusak', { itemId: screen, qty: 2, cause: 'store', note: 'Retak' });
  const world: World = {
    ...store,
    screen,
    battery: await item('Baterai uji', 0),
    consigned: await item('Kabel titip uji', 0),
    supplier: await supplier('Toko Uji'),
    otherSupplier: await supplier('Toko Dua'),
    bank: `account:${
      (await store.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }))
        .accountId as string
    }`,
  };
  await inventory.run('setConsignment', {
    itemId: world.consigned,
    terms: { supplierId: world.supplier, payout: 15_000 },
  });
  await owner.run('receiveConsignment', {
    supplierId: world.supplier,
    note: null,
    lines: [{ itemId: world.consigned, qty: 3 }],
  });
  return world;
}

async function read(w: World) {
  const [drawer] = (await w.money('owner').query('cashDrawer', {})).rows;
  const [screen] = (await w.inventory('owner').query('getItem', { itemId: w.screen })).rows;
  const [consigned] = (await w.inventory('owner').query('getItem', { itemId: w.consigned })).rows;
  const [account] = (
    await w.purchasing('owner').query('supplierCredit', { supplierId: w.supplier })
  ).rows;
  return {
    cash: drawer.expected,
    shelf: screen.onHand,
    rusak: screen.rusak,
    consigned: consigned.onHand,
    owed: account?.owed ?? 0,
    credit: account?.credit ?? 0,
  };
}

const as =
  (name: string, fields: (w: World) => Fields) =>
  (w: World, over: Fields = {}, role: DemoRepairRole = 'owner') =>
    w.purchasing(role).run(name, { ...fields(w), ...over });

const order = as('draftOrder', (w) => ({
  supplierId: w.supplier,
  note: null,
  lines: [{ itemId: w.screen, qty: 5 }],
  place: true,
}));
const receive = as('receiveOrder', (w) => ({
  note: null,
  lines: [{ itemId: w.screen, qty: 5, unitCost: 100_000 }],
}));
const bill = as('recordBill', (w) => ({
  supplierId: w.supplier,
  orderId: null,
  supplierRef: null,
  billedOn: w.now() - DAY,
  dueOn: null,
  charges: 0,
  discount: 0,
  note: null,
  lines: [{ itemId: w.screen, qty: 5, unitPrice: 100_000 }],
}));
const openingBill = as('recordOpeningBill', (w) => ({
  supplierId: w.supplier,
  supplierRef: null,
  billedOn: w.now() - 9 * DAY,
  dueOn: null,
  amount: 300_000,
  note: null,
}));
const pay = as('paySupplier', (w) => ({
  supplierId: w.supplier,
  amount: 200_000,
  source: 'cash',
  reference: null,
  note: null,
}));
const refund = as('receiveSupplierRefund', (w) => ({
  supplierId: w.supplier,
  amount: 50_000,
  account: 'cash',
  reference: null,
  note: null,
}));
const sendBack = as('sendReturn', (w) => ({
  supplierId: w.supplier,
  orderId: null,
  reason: 'Rusak dari pabrik',
  lines: [{ itemId: w.screen, qty: 2, place: 'rusak' }],
}));
const settle = as('settleReturn', (w) => ({
  outcome: 'replaced',
  note: null,
  lines: [{ itemId: w.screen, qty: 1 }],
}));
const undo = (w: World, returnId: string, settlementId: string, role: DemoRepairRole = 'owner') =>
  w.purchasing(role).run('undoReturnAnswer', { returnId, settlementId, ...VOID });
const shipping = as('noteReturnShipping', (w) => ({
  courier: 'JNE',
  resi: 'JP55',
  photo: w.receipt(),
  track: true,
  paid: { amount: 30_000, drawer: 'cash', reason: 'Ongkir retur' },
}));
const notaPhoto = (w: World, orderId: string, role: DemoRepairRole = 'owner') =>
  w.purchasing(role).run('addNotaPhoto', { orderId, photo: w.receipt() });
const photosOf = async (w: World, orderId: string) =>
  new Told(
    (await w.purchasing('owner').query('getOrder', { orderId, now: null })).rows[0].notaPhotos
      .length,
  );
const supplierDays = as('setSupplierWarranty', (w) => ({ supplierId: w.supplier, days: 14 }));
const itemDays = as('setItemWarranty', (w) => ({ itemId: w.screen, days: 30 }));
/** The supplier's days and the part's own. */
const daysNow = async (w: World) => {
  const suppliers = (await w.purchasing('owner').query('listSuppliers', {})).rows;
  const [own] = (await w.purchasing('owner').query('itemWarranty', { itemId: w.screen })).rows;
  return new Told([suppliers.find((row) => row.id === w.supplier).warrantyDays, own.days]);
};
const VOID = { reason: 'Salah catat' };

/** Does the same twice; how the second ended is the step's. */
async function twice(step: () => Promise<unknown>): Promise<unknown> {
  await step();
  return step();
}

async function secondDrawer(w: World, fields: Fields = {}): Promise<string> {
  return (await w.money('owner').run('saveDrawer', { name: 'Laci dua', ...fields })).drawer;
}

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  // ── how long a supplier answers for its parts ──
  "a supplier's warranty": async (w) => {
    await supplierDays(w);
    return daysNow(w);
  },
  "a supplier's warranty taken away": async (w) => {
    await supplierDays(w);
    await supplierDays(w, { days: null });
    return daysNow(w);
  },
  "a supplier's warranty by a manager": (w) => supplierDays(w, {}, 'manager'),
  "a supplier's warranty by the counter": (w) => supplierDays(w, {}, 'counter'),
  'a warranty of a supplier that is not there': (w) => supplierDays(w, { supplierId: NOBODY }),
  "a part's own supplier warranty": async (w) => {
    await supplierDays(w);
    await itemDays(w);
    return daysNow(w);
  },
  "a part's own supplier warranty taken away": async (w) => {
    await itemDays(w);
    await itemDays(w, { days: null });
    return daysNow(w);
  },
  "a part's own supplier warranty by the counter": (w) => itemDays(w, {}, 'counter'),
  'a supplier warranty of a part that is not there': (w) => itemDays(w, { itemId: NOBODY }),
  // ── a nota's photo ──
  'a nota photographed': async (w) => {
    const { orderId } = await order(w);
    await notaPhoto(w, orderId);
    await notaPhoto(w, orderId);
    return photosOf(w, orderId);
  },
  'a nota photographed on a draft': async (w) =>
    notaPhoto(w, (await order(w, { place: false })).orderId),
  'a nota photographed on a cancelled order': async (w) => {
    const { orderId } = await order(w);
    await w.purchasing('owner').run('cancelOrder', { orderId, reason: 'Batal' });
    return notaPhoto(w, orderId);
  },
  'a nota photographed once all of it came': async (w) => {
    const { orderId } = await order(w);
    await receive(w, { orderId });
    await notaPhoto(w, orderId);
    return photosOf(w, orderId);
  },
  'a nota photographed on an order that is not there': (w) => notaPhoto(w, NOBODY),
  'a nota photographed by a technician': async (w) =>
    notaPhoto(w, (await order(w)).orderId, 'technician'),
  // ── suppliers ──
  'a supplier added twice': (w) =>
    w.purchasing('owner').run('addSupplier', { name: 'toko uji', phone: null, note: null }),
  'a supplier added by the counter': (w) =>
    w.purchasing('counter').run('addSupplier', { name: 'Toko', phone: null, note: null }),
  'a supplier that is not there edited': (w) =>
    w.purchasing('owner').run('editSupplier', {
      supplierId: NOBODY,
      name: 'Toko',
      phone: null,
      note: null,
      archived: false,
    }),
  'a supplier given the name of another': (w) =>
    w.purchasing('owner').run('editSupplier', {
      supplierId: w.otherSupplier,
      name: 'Toko Uji',
      phone: null,
      note: null,
      archived: false,
    }),

  // ── orders ──
  'an order placed': (w) => order(w),
  'an order by the counter': (w) => order(w, {}, 'counter'),
  'an order by a manager': (w) => order(w, {}, 'manager'),
  'an order from a supplier that is not there': (w) => order(w, { supplierId: NOBODY }),
  'an order from an archived supplier': async (w) => {
    await w.purchasing('owner').run('editSupplier', {
      supplierId: w.supplier,
      name: 'Toko Uji',
      phone: null,
      note: null,
      archived: true,
    });
    return order(w);
  },
  'an order of a part that is not there': (w) => order(w, { lines: [{ itemId: NOBODY, qty: 1 }] }),
  'an order of Titip jual': (w) => order(w, { lines: [{ itemId: w.consigned, qty: 1 }] }),
  'an order naming a part twice': (w) =>
    order(w, {
      lines: [
        { itemId: w.screen, qty: 1 },
        { itemId: w.screen, qty: 1 },
      ],
    }),
  'a placed order edited': async (w) =>
    w.purchasing('owner').run('editOrder', {
      orderId: (await order(w)).orderId,
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.screen, qty: 7 }],
    }),
  'a draft edited to Titip jual': async (w) =>
    w.purchasing('owner').run('editOrder', {
      orderId: (await order(w, { place: false })).orderId,
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.consigned, qty: 7 }],
    }),
  'an order cancelled twice': async (w) => {
    const { orderId } = await order(w);
    return twice(() => w.purchasing('owner').run('cancelOrder', { orderId, reason: null }));
  },
  'an order cancelled after everything came': async (w) => {
    const { orderId } = await order(w);
    await receive(w, { orderId });
    return w.purchasing('owner').run('cancelOrder', { orderId, reason: null });
  },

  // ── deliveries ──
  'a delivery': async (w) => receive(w, { orderId: (await order(w)).orderId }),
  'more delivered than ordered': async (w) =>
    receive(w, {
      orderId: (await order(w)).orderId,
      lines: [{ itemId: w.screen, qty: 9, unitCost: 100_000 }],
    }),
  'a delivery of nothing': async (w) =>
    receive(w, {
      orderId: (await order(w)).orderId,
      lines: [{ itemId: w.screen, qty: 0, unitCost: 100_000 }],
    }),
  'a delivery of a part not ordered': async (w) =>
    receive(w, {
      orderId: (await order(w)).orderId,
      lines: [{ itemId: w.battery, qty: 1, unitCost: 1000 }],
    }),
  'a delivery of the ordered part and one not ordered, voided': async (w) => {
    const { orderId } = await order(w);
    const { receiptId } = await receive(w, {
      orderId,
      lines: [
        { itemId: w.screen, qty: 5, unitCost: 100_000 },
        { itemId: w.battery, qty: 2, unitCost: 1000 },
      ],
    });
    const ordered = async () => {
      const [row] = (await w.purchasing('owner').query('getOrder', { orderId, now: null })).rows;
      return [
        row.stage,
        row.lines.length,
        row.unordered.map((line: { qty: number; received: number }) => [line.qty, line.received]),
      ];
    };
    const before = await ordered();
    await w.purchasing('owner').run('voidReceipt', { orderId, receiptId, ...VOID });
    return new Told([before, await ordered()]);
  },
  "a delivery of a part not ordered that is a supplier's Titip jual": async (w) =>
    receive(w, {
      orderId: (await order(w)).orderId,
      lines: [{ itemId: w.consigned, qty: 1, unitCost: 1000 }],
    }),
  'a delivery of a part that is not there': async (w) =>
    receive(w, {
      orderId: (await order(w)).orderId,
      lines: [{ itemId: NOBODY, qty: 1, unitCost: 1000 }],
    }),
  'a delivery on a draft': async (w) =>
    receive(w, { orderId: (await order(w, { place: false })).orderId }),
  'a delivery on a cancelled order': async (w) => {
    const { orderId } = await order(w);
    await w.purchasing('owner').run('cancelOrder', { orderId, reason: null });
    return receive(w, { orderId });
  },
  'a delivery voided': async (w) => {
    const { orderId } = await order(w);
    const { receiptId } = await receive(w, { orderId });
    return w.purchasing('owner').run('voidReceipt', { orderId, receiptId, ...VOID });
  },
  'a delivery voided twice': async (w) => {
    const { orderId } = await order(w);
    const { receiptId } = await receive(w, { orderId });
    return twice(() => w.purchasing('owner').run('voidReceipt', { orderId, receiptId, ...VOID }));
  },
  'a delivery voided by a manager': async (w) => {
    const { orderId } = await order(w);
    const { receiptId } = await receive(w, { orderId });
    return w.purchasing('manager').run('voidReceipt', { orderId, receiptId, ...VOID });
  },
  'a delivery voided after its parts were used': async (w) => {
    const { orderId } = await order(w);
    const { receiptId } = await receive(w, { orderId });
    await w.inventory('owner').run('countStock', { counts: [{ itemId: w.screen, counted: 1 }] });
    return w.purchasing('owner').run('voidReceipt', { orderId, receiptId, ...VOID });
  },

  // ── bills ──
  'a bill': (w) => bill(w),
  'a bill by the counter': (w) => bill(w, {}, 'counter'),
  'a bill by a manager': (w) => bill(w, {}, 'manager'),
  'a nota recorded twice': (w) => twice(() => bill(w, { supplierRef: 'N-1' })),
  'a bill due before it was made': (w) => bill(w, { dueOn: w.now() - 9 * DAY }),
  'a bill of less than its discount': (w) => bill(w, { discount: 900_000 }),
  'a bill of a part that is not there': (w) =>
    bill(w, { lines: [{ itemId: NOBODY, qty: 1, unitPrice: 1000 }] }),
  'a bill of Titip jual': (w) =>
    bill(w, { lines: [{ itemId: w.consigned, qty: 1, unitPrice: 1000 }] }),
  'a bill in a pack the part does not come in': (w) =>
    bill(w, {
      lines: [{ itemId: w.screen, qty: 10, unitPrice: 1000, pack: { name: 'dus', size: 10 } }],
    }),
  'a bill from a supplier that is not there': (w) => bill(w, { supplierId: NOBODY }),
  'a bill for an order': async (w) => bill(w, { orderId: (await order(w)).orderId }),
  'a bill for an order that is not there': (w) => bill(w, { orderId: NOBODY }),
  'a bill for a draft': async (w) =>
    bill(w, { orderId: (await order(w, { place: false })).orderId }),
  "a bill for another supplier's order": async (w) =>
    bill(w, { orderId: (await order(w)).orderId, supplierId: w.otherSupplier }),
  'a bill edited': async (w) => {
    const { billId } = await bill(w);
    return w.purchasing('owner').run('editBill', {
      billId,
      supplierId: w.supplier,
      orderId: null,
      supplierRef: null,
      billedOn: w.now() - DAY,
      dueOn: null,
      charges: 20_000,
      discount: 0,
      note: null,
      lines: [{ itemId: w.screen, qty: 4, unitPrice: 100_000 }],
    });
  },
  'a bill from before Bolusi edited': async (w) => {
    const { billId } = await openingBill(w);
    return w.purchasing('owner').run('editBill', {
      billId,
      supplierId: w.supplier,
      orderId: null,
      supplierRef: null,
      billedOn: w.now() - DAY,
      dueOn: null,
      charges: 0,
      discount: 0,
      note: null,
      lines: [{ itemId: w.screen, qty: 1, unitPrice: 1000 }],
    });
  },
  'a bill voided': async (w) =>
    w.purchasing('owner').run('voidBill', { billId: (await bill(w)).billId, ...VOID }),
  'a bill voided twice': async (w) => {
    const { billId } = await bill(w);
    return twice(() => w.purchasing('owner').run('voidBill', { billId, ...VOID }));
  },
  'a paid bill voided': async (w) => {
    const { billId } = await bill(w);
    await pay(w, { billId });
    return w.purchasing('owner').run('voidBill', { billId, ...VOID });
  },
  'a bill from before Bolusi': (w) => openingBill(w),
  'a bill from before Bolusi by a manager': (w) => openingBill(w, {}, 'manager'),
  'a bill from before Bolusi of a supplier that is not there': (w) =>
    openingBill(w, { supplierId: NOBODY }),
  'a bill from before Bolusi voided': async (w) =>
    w.purchasing('owner').run('voidBill', { billId: (await openingBill(w)).billId, ...VOID }),
  'a paid bill from before Bolusi voided': async (w) => {
    const { billId } = await openingBill(w);
    await pay(w, { billId });
    return w.purchasing('owner').run('voidBill', { billId, ...VOID });
  },

  // ── paying suppliers ──
  'a supplier paid ahead': (w) => pay(w),
  'a bill paid': async (w) => pay(w, { billId: (await bill(w)).billId }),
  'more paid than a bill asks': async (w) =>
    pay(w, { billId: (await bill(w)).billId, amount: 900_000 }),
  "another supplier's bill paid": async (w) =>
    pay(w, { billId: (await bill(w)).billId, supplierId: w.otherSupplier }),
  'a void bill paid': async (w) => {
    const { billId } = await bill(w);
    await w.purchasing('owner').run('voidBill', { billId, ...VOID });
    return pay(w, { billId });
  },
  'a bill that is not there paid': (w) => pay(w, { billId: NOBODY }),
  'a supplier paid from a bank': (w) => pay(w, { source: w.bank }),
  'a supplier paid from a bank no longer used': async (w) => {
    await w.money('owner').run('saveAccount', {
      accountId: w.bank.slice('account:'.length),
      kind: 'transfer',
      name: 'BRI uji',
      active: false,
    });
    return pay(w, { source: w.bank });
  },
  'a supplier paid from an account that is not there': (w) =>
    pay(w, { source: `account:${NOBODY}` }),
  "a supplier paid with the owner's own money": (w) => pay(w, { source: 'owner' }),
  'a supplier paid more than the drawer holds': (w) => pay(w, { amount: 90_000_000 }),
  'a supplier paid from an empty second drawer': async (w) =>
    pay(w, { source: await secondDrawer(w) }),
  'a supplier paid by the counter': (w) => pay(w, {}, 'counter'),
  'a supplier paid by a manager': (w) => pay(w, {}, 'manager'),
  'a supplier that is not there paid': (w) => pay(w, { supplierId: NOBODY }),
  'a payment voided': async (w) =>
    w
      .purchasing('owner')
      .run('voidSupplierPayment', { paymentId: (await pay(w)).paymentId, ...VOID }),
  'a payment from a bank voided': async (w) =>
    w.purchasing('owner').run('voidSupplierPayment', {
      paymentId: (await pay(w, { source: w.bank })).paymentId,
      ...VOID,
    }),
  'a payment voided twice': async (w) => {
    const { paymentId } = await pay(w);
    return twice(() => w.purchasing('owner').run('voidSupplierPayment', { paymentId, ...VOID }));
  },
  'a payment voided by a manager': async (w) =>
    w
      .purchasing('manager')
      .run('voidSupplierPayment', { paymentId: (await pay(w)).paymentId, ...VOID }),
  'a payment that is not there voided': (w) =>
    w.purchasing('owner').run('voidSupplierPayment', { paymentId: NOBODY, ...VOID }),
  'a payment voided after its drawer was settled': async (w) => {
    const { paymentId } = await pay(w);
    await settledCount(w);
    return w.purchasing('owner').run('voidSupplierPayment', { paymentId, ...VOID });
  },

  // ── money back from a supplier ──
  'credit given back in cash': async (w) => (await pay(w), refund(w)),
  'credit given back into a bank': async (w) => (await pay(w), refund(w, { account: w.bank })),
  'more given back than the credit': async (w) => (await pay(w), refund(w, { amount: 900_000 })),
  'credit given back into an account that is not there': async (w) => (
    await pay(w),
    refund(w, { account: `account:${NOBODY}` })
  ),

  // ── the Gudang ──
  'the Gudang paid': (w) =>
    w.purchasing('owner').run('payGudang', {
      gudangId: w.gudangId,
      amount: 100_000,
      source: 'cash',
      reference: null,
      note: null,
    }),
  'a store paid as the Gudang': (w) =>
    w.purchasing('owner').run('payGudang', {
      gudangId: w.storeId,
      amount: 100_000,
      source: 'cash',
      reference: null,
      note: null,
    }),
  'the Gudang paid more than the drawer holds': (w) =>
    w.purchasing('owner').run('payGudang', {
      gudangId: w.gudangId,
      amount: 90_000_000,
      source: 'cash',
      reference: null,
      note: null,
    }),
  'a payment to the Gudang voided twice': async (w) => {
    const { paymentId } = await w.purchasing('owner').run('payGudang', {
      gudangId: w.gudangId,
      amount: 100_000,
      source: 'cash',
      reference: null,
      note: null,
    });
    return twice(() => w.purchasing('owner').run('voidGudangPayment', { paymentId, ...VOID }));
  },
  'a payment to the Gudang voided after its drawer was settled': async (w) => {
    const { paymentId } = await w.purchasing('owner').run('payGudang', {
      gudangId: w.gudangId,
      amount: 100_000,
      source: 'cash',
      reference: null,
      note: null,
    });
    await settledCount(w);
    return w.purchasing('owner').run('voidGudangPayment', { paymentId, ...VOID });
  },
  'a payment to the Gudang that is not there voided': (w) =>
    w.purchasing('owner').run('voidGudangPayment', { paymentId: NOBODY, ...VOID }),

  // ── returns ──
  'a return from Rusak': (w) => sendBack(w),
  'a return from the shelf': (w) =>
    sendBack(w, { lines: [{ itemId: w.screen, qty: 3, place: 'stock' }] }),
  'more returned than Rusak holds': (w) =>
    sendBack(w, { lines: [{ itemId: w.screen, qty: 3, place: 'rusak' }] }),
  'a return by the counter': (w) => sendBack(w, {}, 'counter'),
  'a return by a manager': (w) => sendBack(w, {}, 'manager'),
  'a return to a supplier that is not there': (w) => sendBack(w, { supplierId: NOBODY }),
  'a returned part replaced': async (w) => settle(w, { returnId: (await sendBack(w)).returnId }),
  'a returned part refused': async (w) =>
    settle(w, { returnId: (await sendBack(w)).returnId, outcome: 'refused' }),
  'more settled than is out': async (w) =>
    settle(w, {
      returnId: (await sendBack(w)).returnId,
      lines: [{ itemId: w.screen, qty: 3 }],
    }),
  'a part settled that was not returned': async (w) =>
    settle(w, {
      returnId: (await sendBack(w)).returnId,
      lines: [{ itemId: w.battery, qty: 1 }],
    }),
  'a return settled that is not there': (w) => settle(w, { returnId: NOBODY }),
  'a returned part credited': async (w) =>
    settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId: null, reference: 'CN-1' },
    }),
  'a credit with no credit note': async (w) =>
    settle(w, { returnId: (await sendBack(w)).returnId, outcome: 'credited' }),
  'a credit off a bill': async (w) => {
    const { billId } = await bill(w);
    return settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId, reference: null },
    });
  },
  'a credit off a void bill': async (w) => {
    const { billId } = await bill(w);
    await w.purchasing('owner').run('voidBill', { billId, ...VOID });
    return settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId, reference: null },
    });
  },
  "a credit off another supplier's bill": async (w) => {
    const { billId } = await bill(w, { supplierId: w.otherSupplier });
    return settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId, reference: null },
    });
  },
  'a credit voided twice': async (w) => {
    const { settlementId } = await settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId: null, reference: null },
    });
    return twice(() =>
      w.purchasing('owner').run('voidSupplierCredit', { creditId: settlementId, ...VOID }),
    );
  },
  'a credit voided that is not there': (w) =>
    w.purchasing('owner').run('voidSupplierCredit', { creditId: NOBODY, ...VOID }),
  'a replacement voided as a credit': async (w) => {
    const { settlementId } = await settle(w, { returnId: (await sendBack(w)).returnId });
    return w.purchasing('owner').run('voidSupplierCredit', { creditId: settlementId, ...VOID });
  },
  'a replacement undone': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, { returnId });
    return undo(w, returnId, settlementId);
  },
  'a refusal undone, back out of Rusak': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, { returnId, outcome: 'refused' });
    return undo(w, returnId, settlementId);
  },
  'an answer undone twice': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, { returnId });
    return twice(() => undo(w, returnId, settlementId));
  },
  'a return cancelled': async (w) => {
    const { returnId } = await sendBack(w);
    return w.purchasing('owner').run('cancelReturn', { returnId, ...VOID });
  },
  'a return cancelled by a manager': async (w) => {
    const { returnId } = await sendBack(w);
    return w.purchasing('manager').run('cancelReturn', { returnId, ...VOID });
  },
  'a return cancelled twice': async (w) => {
    const { returnId } = await sendBack(w);
    return twice(() => w.purchasing('owner').run('cancelReturn', { returnId, ...VOID }));
  },
  'a return cancelled once answered': async (w) => {
    const { returnId } = await sendBack(w);
    await settle(w, { returnId });
    return w.purchasing('owner').run('cancelReturn', { returnId, ...VOID });
  },
  'a cancelled return undone': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await w.purchasing('owner').run('cancelReturn', { returnId, ...VOID });
    return undo(w, returnId, settlementId);
  },
  'an answer undone that is not there': async (w) => undo(w, (await sendBack(w)).returnId, NOBODY),
  'a credit undone as an answer': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, {
      returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId: null, reference: null },
    });
    return undo(w, returnId, settlementId);
  },
  'an answer undone by a Manajer': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, { returnId });
    return undo(w, returnId, settlementId, 'manager');
  },
  'a refusal undone after its part was written off': async (w) => {
    const { returnId } = await sendBack(w);
    const { settlementId } = await settle(w, { returnId, outcome: 'refused' });
    await sendBack(w, { lines: [{ itemId: w.screen, qty: 1, place: 'rusak' }] });
    return undo(w, returnId, settlementId);
  },
  'a credit voided after the supplier gave it back': async (w) => {
    const { settlementId } = await settle(w, {
      returnId: (await sendBack(w)).returnId,
      outcome: 'credited',
      credit: { amount: 80_000, billId: null, reference: null },
    });
    await refund(w);
    return w.purchasing('owner').run('voidSupplierCredit', { creditId: settlementId, ...VOID });
  },

  // ── a return's shipping ──
  'shipping paid from the drawer': async (w) =>
    shipping(w, { returnId: (await sendBack(w)).returnId }),
  'shipping noted, not paid': async (w) =>
    shipping(w, { returnId: (await sendBack(w)).returnId, paid: null }),
  'shipping paid twice': async (w) => {
    const { returnId } = await sendBack(w);
    return twice(() => shipping(w, { returnId }));
  },
  'shipping paid again after Kas cancelled it': async (w) => {
    const { returnId } = await sendBack(w);
    const { entryId } = await shipping(w, { returnId });
    await w.money('owner').run('voidCashMove', { entryId, ...VOID });
    return shipping(w, { returnId });
  },
  'shipping paid with more than the drawer holds': async (w) =>
    shipping(w, {
      returnId: (await sendBack(w)).returnId,
      paid: { amount: 90_000_000, drawer: 'cash', reason: 'Ongkir retur' },
    }),
  'shipping of a return that is not there': (w) => shipping(w, { returnId: NOBODY }),

  // ── Titip jual ──
  'more Titip jual left with the store': (w) =>
    w.purchasing('counter').run('receiveConsignment', {
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.consigned, qty: 2 }],
    }),
  "Titip jual received that is the store's own": (w) =>
    w.purchasing('owner').run('receiveConsignment', {
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.screen, qty: 2 }],
    }),
  'Titip jual received from another supplier': (w) =>
    w.purchasing('owner').run('receiveConsignment', {
      supplierId: w.otherSupplier,
      note: null,
      lines: [{ itemId: w.consigned, qty: 2 }],
    }),
  'Titip jual received from a supplier that is not there': (w) =>
    w.purchasing('owner').run('receiveConsignment', {
      supplierId: NOBODY,
      note: null,
      lines: [{ itemId: w.consigned, qty: 2 }],
    }),
  'Titip jual taken back': (w) =>
    w.purchasing('owner').run('takeBackConsignment', {
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.consigned, qty: 2, place: 'stock' }],
    }),
  'more Titip jual taken back than is left': (w) =>
    w.purchasing('owner').run('takeBackConsignment', {
      supplierId: w.supplier,
      note: null,
      lines: [{ itemId: w.consigned, qty: 9, place: 'stock' }],
    }),
};

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const { store } = await realStore(Object.keys(STEPS).indexOf(name) + 1);
  const real = await ending(await stocked(store), step, read);
  expect(await ending(await stocked(await madeUpStore()), step, read)).toBe(real);
});

test('every command of Belanja is done in both stores', () => {
  expect([...ran].sort()).toEqual(Object.keys(purchasingModule.commands).sort());
});
