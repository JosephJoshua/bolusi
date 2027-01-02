/**
 * The made-up store (Latihan and the previews) keeps Barang with rules of its own beside the real
 * commands: what an option, a Kiriman, a request from another store or a stock opname is held to.
 * Each step here is done in both stores, by the same person: they refuse for the same reason, or
 * both let it through and the shelf, Rusak and what the pages read change the same.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { inventoryModule } from '../src/index.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import {
  BRAND,
  BROKEN_PHOTO,
  COLOUR,
  madeUpInventory,
  PARTS,
  realInventory,
  SERVICES,
  type InventoryWorld,
} from './support/twin-inventory.js';
import { ending, NOBODY, noting, Told, type TwinStore } from './support/twin-stores.js';

const DAY = 86_400_000;

type Fields = Readonly<Record<string, unknown>>;
type World = InventoryWorld;

const ran = new Set<string>();
const noted = (world: World): World => {
  const note = noting(ran);
  return { ...world, inventory: (role) => note(world.inventory(role)) };
};

const STAGES = ['none', 'counting', 'submitted', 'approved', 'rejected'];

async function read(w: World) {
  const owner = w.inventory('owner');
  const item = async (itemId: string) => (await owner.query('getItem', { itemId })).rows[0];
  const transfer = async (transferId: string) =>
    (await owner.query('getTransfer', { transferId })).rows[0];
  const requests = (await owner.query('listStockRequests', { now: w.now() })).rows;
  const [opname] = (await owner.query('listOpnames', {})).rows;
  const screen = await item(w.screen);
  return {
    items: (await owner.query('importMatches', {})).rows.length,
    categories: (await owner.query('listCategories', {})).rows.length,
    shelf: screen.onHand,
    rusak: screen.rusak,
    archived: (await item(w.archived)).onHand,
    black: (await item(w.black)).onHand,
    first: (await item(w.first)).onHand,
    second: (await item(w.second)).onHand,
    missing: (await item(w.short.missing)).onHand,
    whole: (await item(w.short.whole)).onHand,
    over: (await item(w.over.itemId)).onHand,
    toCome: (await transfer(w.incoming)).missingQty,
    toArrive: (await transfer(w.short.id)).missingQty,
    waiting: requests.filter((row) => row.closedAs === null).length,
    opname: STAGES.indexOf(opname?.stage ?? 'none'),
  };
}

const as =
  (name: string, fields: (w: World) => Fields = () => ({}), by: DemoRepairRole = 'owner') =>
  (w: World, over: Fields = {}, role: DemoRepairRole = by) =>
    w.inventory(role).run(name, { ...fields(w), ...over });

/** Each done in turn; how the last ended is the step's. */
const then =
  (...steps: readonly ((w: World) => Promise<unknown>)[]) =>
  async (w: World): Promise<unknown> => {
    let end: unknown;
    for (const step of steps) end = await step(w);
    return end;
  };
/** The step with these fields, by this person. */
const over =
  (
    step: (w: World, over?: Fields, role?: DemoRepairRole) => Promise<unknown>,
    fields: Fields | ((w: World) => Fields) = {},
    role?: DemoRepairRole,
  ) =>
  (w: World) =>
    step(w, typeof fields === 'function' ? fields(w) : fields, role);

const told = (value: unknown): Told => new Told(value);
const without = (row: Fields, ...keys: string[]): Fields =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
const itemOf = async (w: World, itemId: string) =>
  (await w.inventory('owner').query('getItem', { itemId })).rows[0];
const transferOf = async (w: World, transferId: string) =>
  (await w.inventory('owner').query('getTransfer', { transferId })).rows[0];

/** An item as its page says it. */
const showing = (which: (w: World) => string) => async (w: World) => {
  const { name, nameAuto, values, archived, barcode, pack, service, productId } = await itemOf(
    w,
    which(w),
  );
  return told({
    name,
    nameAuto,
    values,
    archived,
    barcode: barcode === null ? null : 'has one',
    pack,
    service,
    option: productId !== null,
  });
};
/** What its options are and hold. */
const options = async (w: World) =>
  told(
    (await w.inventory('owner').query('productOptions', { productIds: [w.productId] })).rows.map(
      ({ name, onHand, values }) => ({ name, onHand, values }),
    ),
  );
/** A Kiriman as its page says it. */
interface Arrival {
  readonly lines: readonly Fields[];
  readonly note: string | null;
  readonly voidReason: string | null;
  readonly settlementId: string | null;
}
const road = (which: (w: World) => string) => async (w: World) => {
  const row = await transferOf(w, which(w));
  return told({
    stage: row.stage,
    cancelReason: row.cancelReason,
    can: row.can,
    lines: row.lines.map((line: Fields) => without(line, 'itemId', 'name')),
    arrivals: (row.arrivals as Arrival[])
      // The made-up store starts with one voided, and does what the server does for a decision.
      .filter(
        (one) => one.voidReason !== 'Dicatat di Kiriman yang salah' && one.settlementId === null,
      )
      .map((one) => ({
        qty: one.lines.map((line) => line['qty']),
        note: one.note,
        voidReason: one.voidReason,
      })),
    damages: row.damages.map((one: { lines: Fields[]; note: string | null; open: boolean }) => [
      one.lines.map((line) => line['qty']),
      one.note,
      one.open,
    ]),
    settlements: row.settlements.map((one: { lines: Fields[]; reason: string | null }) => ({
      lines: one.lines.map(({ outcome, qty }) => [outcome, qty]),
      reason: one.reason,
    })),
  });
};
/** The movements of an item, newest first, as its history says them. */
const history = (which: (w: World) => string) => async (w: World) =>
  told(
    (await itemOf(w, which(w))).movements.map((m: Fields) => [
      m['kind'],
      m['qty'],
      m['place'],
      m['fromPlace'],
      m['useKind'],
      m['rusakCause'],
      m['note'],
    ]),
  );
const requested = (which: (w: World) => string) => async (w: World) => {
  const [row] = (await w.inventory('owner').query('getStockRequest', { requestId: which(w) })).rows;
  return told({
    direction: row.direction,
    closedAs: row.closedAs,
    closeReason: row.closeReason,
    note: row.note,
    sent: row.transferId !== null,
    qty: row.lines.map((line: Fields) => line['qty']),
  });
};

// ── items and categories ──
const editCategory = as('editCategory', (w) => ({
  ...PARTS,
  categoryId: w.parts,
  archived: false,
}));
const addItem = as('addItem', (w) => ({ name: 'Baru', categoryId: w.parts }));
const editItem = as('editItem', (w) => ({
  itemId: w.screen,
  name: 'LCD uji',
  categoryId: w.parts,
  archived: false,
}));
const moveOptions = as('moveOptions', (w) => ({
  categoryId: w.parts,
  options: [{ itemId: w.black, name: 'Uji', values: { w: ['Biru'] }, archived: false }],
}));
const addItems = as('addItems', (w) => ({
  items: [
    { name: 'Baru satu', categoryId: w.parts, counted: 3 },
    { name: 'Baru dua', categoryId: null },
  ],
}));
const oneOption = (categoryId: string, colour: string) => ({
  name: `Tali ${colour}`,
  categoryId,
  values: { w: [colour] },
});
const addOptions = as('addOptions', (w) => ({
  nameAuto: true,
  categoryId: w.parts,
  values: { m: ['Robot'] },
  joinItemId: w.black,
  options: [{ value: 'Putih', counted: 2 }],
}));
const UNIT = {
  itemId: null,
  name: 'Impor',
  code: null,
  barcode: null,
  label: null,
  counted: 4,
  unitCost: 10_000,
  listPrice: null,
  storePrice: null,
};
const importing = (w: World, line: Fields = {}, unit: Fields = {}, role?: DemoRepairRole) =>
  as('importItems')(
    w,
    {
      lines: [
        {
          categoryId: null,
          asOptions: false,
          joinProductId: null,
          productPrice: null,
          units: [{ ...UNIT, ...unit }],
          ...line,
        },
      ],
    },
    role,
  );
const imported = async (w: World, line: Fields = {}, unit: Fields = {}): Promise<Told> => {
  const { itemIds } = await importing(w, line, unit);
  return told({
    item: JSON.parse((await showing(() => itemIds[0])(w)).what),
    onHand: (await itemOf(w, itemIds[0])).onHand,
    moves: (await itemOf(w, itemIds[0])).movements.length,
    average: (await w.inventory('owner').query('itemCost', { itemId: itemIds[0] })).rows[0].average,
    prices: (await w.sales('owner').query('itemPrices', { itemIds })).rows.map((row) => {
      // Umum's, the first of every business's price categories.
      const { price, listPrice, storePrice } = row.prices[0];
      return [price, listPrice, storePrice];
    }),
  });
};
const assignBarcodes = as('assignBarcodes', (w) => ({ itemIds: [w.screen] }));
const setItemPack = as('setItemPack', (w) => ({
  itemId: w.screen,
  pack: { name: 'Dus', size: 12 },
}));

// ── reordering ──
const setMinimum = as('setMinimum', (w) => ({ itemId: w.screen, minimum: 7 }));
const setOrderEvery = as('setOrderEvery', () => ({ days: 9 }));
const setArrivalDays = as('setArrivalDays', (w) => ({
  source: { kind: 'store', id: w.otherStoreId },
  days: 6,
}));
const setReorderSource = as('setReorderSource', (w) => ({
  itemId: w.screen,
  source: { kind: 'store', id: w.otherStoreId },
}));
const reorder = async (w: World) => {
  const [row] = (
    await w.inventory('owner').query('itemReorders', { itemIds: [w.screen], now: w.now() })
  ).rows;
  return told({
    set: row.set,
    source: row.source === null ? null : [row.source.kind, row.source.pinned],
    arrival: row.source === null ? null : row.arrival,
    orderEvery: row.orderEveryDays,
    needed: row.needed,
  });
};

// ── parts on a servisan, and Rusak ──
const USE_LABEL = 'servisan';
interface Used extends World {
  readonly use: Fields;
  readonly ticketId: string;
}
const photo = (w: TwinStore) => w.receipt();
/** A servisan the technician works on. */
const servisan = async (w: World, started = true): Promise<Used> => {
  const { ticketId, ticketNumber } = await w.repair('counter').run('openTicket', {
    customer: { name: 'Uji Coba', phone: '0812-9900-1122' },
    device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '356789104455660' },
    complaint: 'Layar retak',
    peripherals: [],
    quoteLines: [{ kind: 'labour', description: 'Pasang LCD', amount: 750_000 }],
    photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
      slot,
      label: null,
      ref: photo(w),
    })),
    repairTypes: ['screen'],
    grades: { screen: 'original' },
  });
  if (started) {
    await w.repair('technician').run('startWork', { ticketId, beforePhotos: [photo(w)] });
  }
  return { ...w, ticketId, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } };
};
const use =
  (name: 'takePart' | 'putBackPart', qty: number) =>
  (u: Used, over: Fields = {}, role: DemoRepairRole = 'technician') =>
    u.inventory(role).run(name, { itemId: u.screen, qty, use: u.use, ...over });
const take = use('takePart', 2);
const putBack = use('putBackPart', 1);
/** Glue or a tool taken for work, and the put-back of that take. */
const forWork = async (w: World, over: Fields = {}, role: DemoRepairRole = 'technician') =>
  (await w.inventory(role).run('takeForWork', { itemId: w.screen, qty: 2, ...over })).movementId;
const unused = async (w: World, over: Fields = {}, role: DemoRepairRole = 'technician') =>
  w.inventory(role).run('putBackFromWork', {
    itemId: w.screen,
    takeId: await forWork(w),
    qty: 1,
    ...over,
  });
const DAMAGED = { rusak: true, cause: 'store', note: 'Patah' };
const onUse =
  (...steps: readonly ((u: Used) => Promise<unknown>)[]) =>
  async (w: World) => {
    const u = await servisan(w);
    let end: unknown;
    for (const step of steps) end = await step(u);
    return end;
  };
/** A part out of the phone of a servisan called off, once its customer gave the phone to the shop. */
const fromPhone = (u: Used, over: Fields = {}, role: DemoRepairRole = 'counter') =>
  u.inventory(role).run('takeFromPhone', {
    itemId: u.screen,
    phone: { id: u.use['id'], label: u.use['label'] },
    ...over,
  });
const onGivenPhone = (...steps: readonly ((u: Used) => Promise<unknown>)[]) =>
  onUse(
    (u) => u.repair('owner').run('cancelTicket', { ticketId: u.ticketId, reason: 'Batal', fee: 0 }),
    (u) =>
      u.repair('owner').run('releaseDevice', {
        ticketId: u.ticketId,
        reason: 'Diberikan ke toko',
        photo: photo(u),
        signature: photo(u),
      }),
    ...steps,
  );
const intoRusak = as('moveToRusak', (w) => ({
  itemId: w.screen,
  qty: 3,
  cause: 'store',
  note: 'Retak',
}));
const outOfRusak = as('moveFromRusak', (w) => ({ itemId: w.screen, qty: 1, note: 'Bisa dipakai' }));
const count = as('countStock', (w) => ({
  counts: [{ itemId: w.screen, counted: 6 }],
  note: 'Hilang',
}));
/** Changes the cause of an item's newest movement. */
const changeCause = async (w: World, over: Fields = {}, role?: DemoRepairRole) =>
  as('changeRusakCause')(
    w,
    { movementId: (await itemOf(w, w.screen)).movements[0].id, cause: 'supplier', ...over },
    role,
  );

// ── Kiriman ──
const send = as('sendTransfer', (w) => ({
  toStoreId: w.otherStoreId,
  note: null,
  lines: [{ itemId: w.screen, qty: 4 }],
}));
const receive = as('receiveTransfer', (w) => ({
  transferId: w.incoming,
  lines: [
    { itemId: w.first, qty: 2 },
    { itemId: w.second, qty: 3 },
  ],
  note: 'Kurang dua',
}));
const voidArrival = async (w: World, over: Fields = {}, role?: DemoRepairRole) =>
  as('voidTransferArrival')(
    w,
    {
      transferId: w.incoming,
      // The one that stands: the made-up store has a voided one already.
      arrivalId: ((await transferOf(w, w.incoming)).arrivals as Fields[]).find(
        (one) => one['voidedAt'] === null,
      )?.['id'],
      reason: 'Salah hitung',
      ...over,
    },
    role,
  );
/** On a Kiriman just sent. */
const onSent =
  (step: (w: World, transferId: string) => Promise<unknown>) =>
  async (w: World): Promise<unknown> =>
    step(w, (await send(w)).transferId);
const receiveBroken = as('receiveTransfer', (w) => ({
  transferId: w.incoming,
  lines: [{ itemId: w.first, qty: 1 }],
  broken: { lines: [{ itemId: w.first, qty: 1 }], photo: BROKEN_PHOTO, note: 'Retak' },
}));
const damageOf = async (w: World): Promise<string> =>
  (await transferOf(w, w.incoming)).damages[0].id;
const withdrawDamage = async (w: World, over: Fields = {}) =>
  as('withdrawTransferDamage')(w, {
    transferId: w.incoming,
    fromStoreId: w.otherStoreId,
    damageId: over['damageId'] ?? (await damageOf(w)),
  });
const decide = as('decideBroken', (w) => ({
  transferId: w.broken.id,
  toStoreId: w.otherStoreId,
  note: 'Kurang rapi dibungkus',
  lines: [{ itemId: w.broken.itemId, qty: 1, payer: 'sender' }],
}));
/** The two broken screens, back to the Gudang. */
const sendRusak = as('sendTransfer', (w) => ({
  toStoreId: w.gudangId,
  note: null,
  place: 'rusak',
  lines: [{ itemId: w.screen, qty: 2 }],
}));
const cancel = as('cancelTransfer', (w) => ({ transferId: w.short.id, reason: 'Salah toko' }));
const settle = as('settleTransfer', (w) => ({
  transferId: w.short.id,
  reason: 'Hilang di kapal',
  lines: [{ itemId: w.short.missing, outcome: 'lost', qty: 1 }],
}));
const settleOver = (w: World, fields: Fields = {}) =>
  settle(w, {
    transferId: w.over.id,
    reason: null,
    lines: [{ itemId: w.over.itemId, outcome: 'arrived', qty: 1 }],
    ...fields,
  });
const track = as('trackTransfer', (w) => ({ transferId: w.short.id, carrier: 'JNE' }));

// ── requests between stores ──
const ask = as('requestStock', (w) => ({
  fromStoreId: w.otherStoreId,
  note: 'Untuk besok',
  lines: [{ itemId: w.screen, qty: 3 }],
}));
const decline = as('declineStockRequest', (w) => ({ requestId: w.asked, reason: 'Habis' }));
const withdraw = as('withdrawStockRequest');
const answer = (w: World, fields: Fields = {}) =>
  send(w, { requestId: w.asked, lines: [{ itemId: w.first, qty: 1 }], ...fields });

// ── harga kirim ──
const setMarkup = as('setMarkup', (w) => ({ categoryId: w.parts, percent: 20 }));
const markups = async (w: World) => {
  const rows = (await w.inventory('owner').query('markups', {})).rows;
  return told(rows.find((row) => row.categoryId === w.parts).percent);
};
const priceLine = as('priceTransferLine', (w) => ({ itemId: w.screen, unitPrice: 50_000 }));
const shipping = async (w: World, transferId: string) =>
  told(
    (await w.inventory('owner').query('shippingPrices', { transferId })).rows.map((row: Fields) =>
      without(row, 'itemId', 'name'),
    ),
  );

// ── stock opname ──
const start = as('startOpname', (w) => ({ categoryIds: [w.parts], note: null }));
/** On an opname just started. */
const onOpname =
  (...steps: readonly ((w: World, opnameId: string) => Promise<unknown>)[]) =>
  async (w: World): Promise<unknown> => {
    const { opnameId } = await start(w);
    let end: unknown;
    for (const step of steps) end = await step(w, opnameId);
    return end;
  };
const inOpname =
  (name: string, fields: (w: World) => Fields = () => ({}), by: DemoRepairRole = 'owner') =>
  (over: Fields | ((w: World) => Fields) = {}, role: DemoRepairRole = by) =>
  (w: World, opnameId: string) =>
    w.inventory(role).run(name, {
      opnameId,
      ...fields(w),
      ...(typeof over === 'function' ? over(w) : over),
    });
const counted = inOpname('countOpname', (w) => ({
  counts: [
    { itemId: w.screen, counted: 9 },
    { itemId: w.black, counted: 4 },
  ],
}));
const submit = inOpname('submitOpname');
const recount = inOpname('askOpnameRecount', (w) => ({ itemIds: [w.screen], note: null }));
const approve = inOpname('approveOpname', () => ({ missingAsZero: false, note: null }));
const reject = inOpname('rejectOpname', () => ({ note: 'Batal' }));
const printSheet = inOpname('printOpnameSheet');
const apply = inOpname('applyOpname');
const opnamed = async (w: World, opnameId: string) => {
  const [sheet] = (await w.inventory('owner').query('opnameSheet', { opnameId })).rows;
  const { opname, lines } = sheet;
  return told({
    stage: opname.stage,
    parts: opname.partCount,
    counted: opname.countedCount,
    recounts: opname.recountCount,
    unapplied: opname.unapplied,
    adjusted: opname.adjusted,
    closeNote: opname.closeNote,
    lines: (lines as { itemId: string; counted: number | null; recount: boolean }[]).map((line) => [
      line.counted,
      line.recount,
    ]),
  });
};

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  // ── categories ──
  'a category renamed, and its items with it': then(
    over(editCategory, { nameFormat: 'Part {Merek} {Warna}' }),
    showing((w) => w.named),
  ),
  'a category renamed: options follow': then(
    over(editCategory, { nameFormat: 'Part {Merek} {Warna}' }),
    options,
  ),
  'a category renamed: a typed name stays': then(
    over(editCategory, { nameFormat: 'Part {Merek} {Warna}' }),
    showing((w) => w.screen),
  ),
  'how many a category edit renames': async (w) =>
    told((await editCategory(w, { nameFormat: 'Part {Merek} {Warna}' })).renamed),
  'a category field taken off': then(
    over(editCategory, { fields: [COLOUR], nameFormat: 'Uji {Warna}' }),
    showing((w) => w.named),
  ),
  'the options field of a category in use taken off': over(editCategory, {
    fields: [BRAND],
    nameFormat: 'Uji {Merek}',
  }),
  'a category edited with nothing changed': over(editCategory),
  'a category edited to two fields of one name': over(editCategory, {
    fields: [BRAND, { ...COLOUR, label: 'Merek' }],
  }),
  'a category format naming no field': over(editCategory, { nameFormat: 'Uji {Ukuran}' }),
  'a category taken off the list': over(editCategory, { archived: true }),
  'Jasa made a sparepart category': over(editCategory, (w) => ({
    ...SERVICES,
    categoryId: w.services,
    isPart: true,
  })),
  'a category that is not there edited': over(editCategory, { categoryId: NOBODY, name: 'X' }),
  'a category edited by the counter': over(editCategory, { name: 'X' }, 'counter'),
  'a Jasa category of spareparts added': (w) =>
    as('addCategory')(w, { ...SERVICES, isPart: true, service: true }),

  // ── items ──
  'an item added': over(addItem),
  'an item added to a category that is not there': over(addItem, { categoryId: NOBODY }),
  'an item added with no name': over(addItem, { name: '' }),
  'an item added as an option of a product': over(addItem, (w) => ({
    productId: w.productId,
    values: { w: ['Biru'] },
  })),
  'an item added as an option already there': over(addItem, (w) => ({
    productId: w.productId,
    values: { w: ['hitam'] },
  })),
  'an item added as an option with no value': over(addItem, (w) => ({ productId: w.productId })),
  'an item edited': then(
    over(editItem, { name: 'LCD baru', values: { m: ['Robot'] } }),
    showing((w) => w.screen),
  ),
  'an option taken out of its product': then(
    over(editItem, (w) => ({
      itemId: w.black,
      name: 'Hitam lepas',
      values: { w: ['Hitam'] },
      productId: null,
    })),
    showing((w) => w.black),
  ),
  'an item edited with nothing changed': over(editItem),
  'an item moved to Jasa': over(editItem, (w) => ({ categoryId: w.services })),
  'an option edited to one already there': async (w) => {
    await addOptions(w);
    return editItem(w, {
      itemId: w.black,
      name: 'Uji',
      values: { m: ['Robot'], w: ['Putih'] },
    });
  },
  'a product moved to another category with its options': async (w) => {
    await addOptions(w);
    const { categoryId } = await as('addCategory')(w, {
      name: 'Tali baru',
      isPart: true,
      fields: [{ id: 'c', label: 'Warna', kind: 'one', options: [], stocked: true }],
      nameFormat: 'Tali baru {Warna}',
    });
    const { rows } = await w
      .inventory('owner')
      .query('productOptions', { productIds: [w.productId] });
    await moveOptions(w, {
      categoryId,
      options: (rows as { id: string; values: { w: string[] } }[]).map((row) => ({
        itemId: row.id,
        nameAuto: true,
        values: { c: row.values.w },
        archived: false,
      })),
    });
    return options(w);
  },
  'items of two products moved as one': over(moveOptions, (w) => ({
    options: [w.black, w.screen].map((itemId) => ({ itemId, name: 'Uji', archived: false })),
  })),
  'an option edited stays one': then(
    over(editItem, (w) => ({ itemId: w.black, name: 'Uji', values: { w: ['Biru'] } })),
    options,
  ),
  'an option off the list frees its value': then(
    over(editItem, (w) => ({
      itemId: w.black,
      name: 'Uji',
      values: { w: ['Hitam'] },
      archived: true,
    })),
    over(addOptions, (w) => ({ joinItemId: w.black, options: [{ value: 'Hitam' }] })),
  ),
  'items added in a run': over(addItems),
  'items added in a run, one in a category that is not there': over(addItems, {
    items: [{ name: 'Satu' }, { name: 'Dua', categoryId: NOBODY }],
  }),
  'items added in a run, a Jasa counted': over(addItems, (w) => ({
    items: [{ name: 'Satu' }, { name: 'Dua', categoryId: w.services, counted: 2 }],
  })),
  'items added in a run as one option twice': over(addItems, (w) => ({
    items: ['Biru', 'biru'].map((colour) => ({
      name: colour,
      categoryId: w.parts,
      productId: w.productId,
      values: { w: [colour] },
    })),
  })),
  'items added in a run, an option already listed': then(
    over(addItems, (w) => ({ items: [oneOption(w.parts, 'Hijau')] })),
    over(addItems, (w) => ({
      items: [oneOption(w.parts, 'hijau'), oneOption(w.parts, 'Ungu')],
    })),
  ),
  'items added in a run by the counter': over(addItems, {}, 'counter'),
  'options added in a run with what they cost and their prices': async (w) => {
    const priced = (value: string, price: number) => ({
      ...oneOption(w.parts, value),
      counted: 2,
      unitCost: 21_000,
      prices: [{ categoryId: w.tenantId, price }],
    });
    const { itemIds } = await addItems(w, {
      items: [priced('Kuning', 61_000), priced('Abu', 61_000), priced('Emas', 75_000)],
    });
    const cost = await w.inventory('owner').query('itemCost', { itemId: itemIds[0] });
    const { rows } = await w.sales('owner').query('itemPrices', { itemIds });
    return told({
      average: cost.rows[0].average,
      prices: (rows as { prices: Fields[] }[]).map(({ prices: [umum] }) => [
        umum!['price'],
        umum!['listPrice'],
        umum!['optionList'],
      ]),
    });
  },
  'items priced many at once, and those left without a price': async (w) => {
    const { itemIds } = await addItems(w, { items: [{ name: 'Obeng A' }, { name: 'Obeng B' }] });
    const unpriced = async () =>
      (
        (await w.inventory('owner').query('listItems', { filter: 'unpriced', text: '' })).rows as {
          id: string;
        }[]
      )
        .filter((row) => itemIds.includes(row.id))
        .map((row) => itemIds.indexOf(row.id));
    const before = await unpriced();
    await w.sales('owner').run('setManyPrices', {
      prices: [{ itemId: itemIds[0], categoryId: w.tenantId, price: 30_000 }],
    });
    return told({ before, after: await unpriced() });
  },
  'options added to a product': then(over(addOptions), options),
  'options added with a sell price': then(
    over(addOptions, (w) => ({
      joinItemId: null,
      values: { m: ['Kawat'] },
      prices: [{ categoryId: w.tenantId, price: 35_000 }],
    })),
    options,
  ),
  'an option added that is already there': over(addOptions, { options: [{ value: 'HITAM' }] }),
  'one option added twice': over(addOptions, { options: [{ value: 'Biru' }, { value: 'biru' }] }),
  'options added to an item that had none': then(
    over(addOptions, (w) => ({ joinItemId: w.named })),
    showing((w) => w.named),
  ),
  'options added to an item with a price of its own': async (w) => {
    await w.sales('owner').run('setPrices', {
      itemId: w.named,
      prices: [{ categoryId: w.tenantId, price: 50_000 }],
    });
    const { itemIds } = await addOptions(w, { joinItemId: w.named });
    const { rows } = await w.sales('owner').query('itemPrices', { itemIds: [w.named, ...itemIds] });
    return told((rows as { prices: Fields[] }[]).map((row) => row.prices[0]!['price']));
  },
  'options added to an item that names none': over(addOptions, (w) => ({ joinItemId: w.screen })),
  'options added in a category without them': over(addOptions, (w) => ({
    categoryId: w.services,
    joinItemId: null,
  })),
  'options added without a category': over(addOptions, { categoryId: null, name: 'Bebas' }),
  'options added to an item that is not there': over(addOptions, { joinItemId: NOBODY }),

  // ── the Olsera list ──
  'an item imported': (w) => imported(w),
  'an item imported with its prices': (w) =>
    imported(w, {}, { listPrice: 45_000, storePrice: 47_000 }),
  'an item imported with none here': (w) => imported(w, {}, { counted: 0 }),
  'a Jasa imported': (w) => imported(w, { categoryId: w.services }, { listPrice: 20_000 }),
  'options imported as a product': (w) =>
    imported(w, { categoryId: w.parts, asOptions: true }, { label: 'Biru' }),
  'an option imported into a product here': async (w) => {
    await importing(
      w,
      { categoryId: null, asOptions: true, joinProductId: w.productId },
      { label: 'Biru' },
    );
    return options(w);
  },
  'an option imported that is already there': (w) =>
    importing(w, { asOptions: true, joinProductId: w.productId }, { label: 'Hitam' }),
  'options imported into a product that is not there': (w) =>
    importing(w, { asOptions: true, joinProductId: NOBODY }, { label: 'Biru' }),
  'options imported into a category without them': (w) =>
    importing(w, { asOptions: true, categoryId: w.services }, { label: 'Biru' }),
  'an item here imported again with a cost': async (w) =>
    imported(w, {}, { itemId: w.named, counted: 5 }),
  'an item with a cost here imported again': async (w) => {
    const { itemIds } = await importing(w);
    return importing(w, {}, { itemId: itemIds[0] });
  },
  'an item imported that is not there': (w) => importing(w, {}, { itemId: NOBODY }),

  // ── barcodes and packs ──
  "the shop's barcode given": then(
    over(assignBarcodes),
    showing((w) => w.screen),
  ),
  "the shop's barcode given twice": async (w) => {
    await assignBarcodes(w);
    return told((await assignBarcodes(w)).assigned);
  },
  'barcodes given, one part named twice and one not there': async (w) =>
    told((await assignBarcodes(w, { itemIds: [w.screen, w.screen, NOBODY, w.named] })).assigned),
  'barcodes given by a technician': over(assignBarcodes, {}, 'technician'),
  'a pack set': then(
    over(setItemPack),
    showing((w) => w.screen),
  ),
  'a pack taken off': then(
    over(setItemPack),
    over(setItemPack, { pack: null }),
    showing((w) => w.screen),
  ),
  'a pack set on a part that is not there': over(setItemPack, { itemId: NOBODY }),

  // ── reordering ──
  'a minimum set': then(over(setMinimum), reorder),
  'a minimum taken off': then(over(setMinimum), over(setMinimum, { minimum: null }), reorder),
  'a minimum set on a Jasa': over(setMinimum, (w) => ({ itemId: w.service })),
  'a minimum set on a part that is not there': over(setMinimum, { itemId: NOBODY }),
  'Pesan tiap set': then(over(setOrderEvery), reorder),
  'Pesan tiap set back': then(over(setOrderEvery), over(setOrderEvery, { days: null }), reorder),
  'where a part comes from set': then(over(setReorderSource), reorder),
  'where a part comes from set back': then(
    over(setReorderSource),
    over(setReorderSource, { source: null }),
    reorder,
  ),
  'where a Jasa comes from set': over(setReorderSource, (w) => ({ itemId: w.service })),
  'a part set to come from this store': over(setReorderSource, (w) => ({
    source: { kind: 'store', id: w.storeId },
  })),
  'where a part that is not there comes from set': over(setReorderSource, { itemId: NOBODY }),
  'days on the way set': then(over(setArrivalDays), over(setReorderSource), reorder),
  'days on the way set back': then(
    over(setArrivalDays),
    over(setArrivalDays, { days: null }),
    over(setReorderSource),
    reorder,
  ),
  'days on the way from this store set': over(setArrivalDays, (w) => ({
    source: { kind: 'store', id: w.storeId },
  })),

  // ── glue and tools for work ──
  'taken for work': async (w) => {
    await forWork(w);
    return showing((one) => one.screen)(w);
  },
  'more taken for work than there is': (w) => forWork(w, { qty: 40 }),
  'a part that is not there taken for work': (w) => forWork(w, { itemId: NOBODY }),
  'taken for work, one put back': async (w) => {
    await unused(w);
    return showing((one) => one.screen)(w);
  },
  'taken for work, put back by an owner': (w) => unused(w, {}, 'owner'),
  'taken for work, put back by the counter': (w) => unused(w, {}, 'counter'),
  'more put back than taken for work': (w) => unused(w, { qty: 3 }),
  'a take for work that is not there put back': (w) => unused(w, { takeId: NOBODY }),

  // ── parts on a servisan ──
  'parts taken for a servisan': onUse(take),
  'parts taken before the work starts': async (w) => take(await servisan(w, false)),
  'more parts taken than there are': onUse((u) => take(u, { qty: 40 })),
  'parts taken for a servisan by its number, wrongly': onUse((u) =>
    take(u, { use: { ...u.use, label: USE_LABEL } }),
  ),
  'a part off the list taken': onUse((u) => take(u, { itemId: u.archived })),
  'a Jasa taken from the shelf': onUse((u) => take(u, { itemId: u.service })),
  'a part that is not there taken': onUse((u) => take(u, { itemId: NOBODY })),
  'a part out of a phone given to the shop': onGivenPhone(fromPhone),
  'the same part out of it twice': onGivenPhone(fromPhone, fromPhone),
  'a part out of it by the wrong number': onGivenPhone((u) =>
    fromPhone(u, { phone: { id: u.use['id'], label: 'LAIN-0001' } }),
  ),
  'a Jasa out of it': onGivenPhone((u) => fromPhone(u, { itemId: u.service })),
  'a part for another phone out of it': onGivenPhone((u) => fromPhone(u, { itemId: u.black })),
  'a part off the list out of it': onGivenPhone((u) => fromPhone(u, { itemId: u.archived })),
  'a part out of a phone still being worked on': onUse(fromPhone),
  'parts taken for a cancelled servisan by an owner': onUse(
    (u) => u.repair('owner').run('cancelTicket', { ticketId: u.ticketId, reason: 'Batal', fee: 0 }),
    (u) => take(u, {}, 'owner'),
  ),
  'parts put back from a cancelled servisan by an owner': onUse(
    take,
    (u) => u.repair('owner').run('cancelTicket', { ticketId: u.ticketId, reason: 'Batal', fee: 0 }),
    (u) => putBack(u, {}, 'owner'),
  ),
  'a part put back once the start is taken back': onUse(
    take,
    (u) =>
      u
        .repair('technician')
        .run('undoChange', { ticketId: u.ticketId, change: 'repair.work_started' }),
    putBack,
  ),
  'a part put back': onUse(
    take,
    putBack,
    history((w) => w.screen),
  ),
  'more put back than taken': onUse(take, (u) => putBack(u, { qty: 3 })),
  'a part put back damaged': onUse(
    take,
    (u) => putBack(u, DAMAGED),
    history((w) => w.screen),
  ),
  'a part put back damaged with nothing said of it': onUse(take, (u) =>
    putBack(u, { ...DAMAGED, note: null }),
  ),
  'a damaged part put back that was never taken, nothing said': onUse((u) =>
    putBack(u, { ...DAMAGED, note: null }),
  ),
  'a part put back under a wrong number': onUse(take, (u) =>
    putBack(u, { use: { ...u.use, label: USE_LABEL } }),
  ),
  'a part put back that is not there': onUse((u) => putBack(u, { itemId: NOBODY })),

  // ── counts and Rusak ──
  'stock counted lower': over(count),
  'stock counted lower with no reason': over(count, { note: null }),
  'a Jasa counted': over(count, (w) => ({ counts: [{ itemId: w.service, counted: 3 }] })),
  'parts set aside': over(intoRusak),
  'more parts set aside than there are': over(intoRusak, { qty: 11 }),
  'a Jasa set aside': over(intoRusak, (w) => ({ itemId: w.service })),
  'parts brought back from Rusak': over(outOfRusak),
  'more brought back than Rusak holds': over(outOfRusak, { qty: 3 }),
  'why a part broke changed': then(
    over(intoRusak),
    changeCause,
    history((w) => w.screen),
  ),
  'why a part put back broke changed': onUse(
    take,
    (u) => putBack(u, DAMAGED),
    changeCause,
    history((w) => w.screen),
  ),
  'why a count broke changed': then(over(count), changeCause),
  'why a part brought back broke changed': then(over(outOfRusak), changeCause),
  'why a movement that is not there broke changed': (w) => changeCause(w, { movementId: NOBODY }),
  'why a part broke changed by a manager': then(over(intoRusak), (w) =>
    changeCause(w, {}, 'manager'),
  ),

  // ── Kiriman received ──
  'a Kiriman counted in': then(
    over(receive),
    road((w) => w.incoming),
  ),
  'a Kiriman counted in: its history': async (w) => {
    await receive(w);
    return told(((await itemOf(w, w.first)).movements as Fields[]).slice(0, 1).map(moved));
  },
  'the rest of a Kiriman counted in': then(
    over(receive),
    over(receive, (w) => ({ lines: [{ itemId: w.second, qty: 2 }] })),
    road((w) => w.incoming),
  ),
  'more counted in than was sent': over(receive, (w) => ({
    lines: [{ itemId: w.first, qty: 3 }],
  })),
  'a part counted in that is not on the Kiriman': over(receive, (w) => ({
    lines: [{ itemId: w.screen, qty: 1 }],
  })),
  'nothing counted in': over(receive, (w) => ({ lines: [{ itemId: w.first, qty: 0 }] })),
  'a Kiriman of this store counted in here': over(receive, (w) => ({
    transferId: w.short.id,
    lines: [{ itemId: w.short.missing, qty: 1 }],
  })),
  'a Kiriman that is not there counted in': over(receive, { transferId: NOBODY }),
  'a Kiriman counted in by the counter': over(receive, {}, 'counter'),
  'a Kiriman counted in by a technician': over(receive, {}, 'technician'),
  'an arrival voided': then(over(receive), voidArrival, async (w) => {
    const row = await transferOf(w, w.incoming);
    return told([row.stage, row.can, row.arrivals[0].voidReason]);
  }),
  'an arrival voided twice': async (w) => {
    const { arrivalId } = await receive(w);
    await voidArrival(w);
    return voidArrival(w, { arrivalId });
  },
  'an arrival voided once its parts moved on': then(
    over(receive),
    over(count, (w) => ({ counts: [{ itemId: w.first, counted: 1 }] })),
    voidArrival,
  ),
  'an arrival at the other store voided here': async (w) =>
    voidArrival(w, {
      transferId: w.short.id,
      arrivalId: (await transferOf(w, w.short.id)).arrivals[0].id,
    }),
  'an arrival that is not there voided': (w) => voidArrival(w, { arrivalId: NOBODY }),
  'an arrival voided by a manager': then(over(receive), (w) => voidArrival(w, {}, 'manager')),

  // ── Kiriman sent ──
  'a Kiriman sent': over(send),
  'a Kiriman of more than there is sent': over(send, (w) => ({
    lines: [{ itemId: w.screen, qty: 40 }],
  })),
  'a Kiriman of a part off the list sent': over(send, (w) => ({
    lines: [{ itemId: w.archived, qty: 1 }],
  })),
  'a Kiriman of a Jasa sent': over(send, (w) => ({ lines: [{ itemId: w.service, qty: 1 }] })),
  'a Kiriman of one part twice sent': over(send, (w) => ({
    lines: [
      { itemId: w.screen, qty: 1 },
      { itemId: w.screen, qty: 2 },
    ],
  })),
  'a Kiriman to this store sent': over(send, (w) => ({ toStoreId: w.storeId })),
  'a Kiriman cancelled': onSent(
    async (w, transferId) => (await cancel(w, { transferId }), await road(() => transferId)(w)),
  ),
  'a Kiriman cancelled: its history': onSent(
    async (w, transferId) => (await cancel(w, { transferId }), await history(() => w.screen)(w)),
  ),
  'a Kiriman cancelled with no reason': onSent(
    async (w, transferId) => (
      await cancel(w, { transferId, reason: null }),
      await road(() => transferId)(w)
    ),
  ),
  'a Kiriman cancelled twice': onSent(
    async (w, transferId) => (await cancel(w, { transferId }), await cancel(w, { transferId })),
  ),
  'a Kiriman cancelled once some arrived': over(cancel),
  'a Kiriman to this store cancelled here': over(cancel, (w) => ({ transferId: w.incoming })),
  'a Kiriman that is not there cancelled': over(cancel, { transferId: NOBODY }),
  'what never arrived written off': then(
    over(settle),
    road((w) => w.short.id),
  ),
  'what never arrived written off with no reason': over(settle, { reason: null }),
  'what never arrived taken back': then(
    over(settle, (w) => ({
      reason: null,
      lines: [{ itemId: w.short.missing, outcome: 'back', qty: 1 }],
    })),
    road((w) => w.short.id),
  ),
  'what never arrived taken back: its history': async (w) => {
    await settle(w, { lines: [{ itemId: w.short.missing, outcome: 'back', qty: 1 }] });
    return told(((await itemOf(w, w.short.missing)).movements as Fields[]).slice(0, 1).map(moved));
  },
  'more written off than is missing': over(settle, (w) => ({
    lines: [{ itemId: w.short.missing, outcome: 'lost', qty: 2 }],
  })),
  'a part written off that all arrived': over(settle, (w) => ({
    lines: [{ itemId: w.short.whole, outcome: 'lost', qty: 1 }],
  })),
  'a part written off that is not on the Kiriman': over(settle, (w) => ({
    lines: [{ itemId: w.screen, outcome: 'lost', qty: 1 }],
  })),
  'a part settled one way twice': over(settle, (w) => ({
    lines: [1, 1].map((qty) => ({ itemId: w.short.missing, outcome: 'lost', qty })),
  })),
  'nothing settled': over(settle, (w) => ({
    lines: [{ itemId: w.short.missing, outcome: 'lost', qty: 0 }],
  })),
  'a Kiriman to this store settled here': over(settle, (w) => ({
    transferId: w.incoming,
    lines: [{ itemId: w.first, outcome: 'lost', qty: 1 }],
  })),
  'what arrived after all settled': then(
    settleOver,
    road((w) => w.over.id),
  ),
  'more settled as arrived than is over': (w) =>
    settleOver(w, { lines: [{ itemId: w.over.itemId, outcome: 'arrived', qty: 2 }] }),
  'what is over written off': (w) =>
    settleOver(w, { reason: 'X', lines: [{ itemId: w.over.itemId, outcome: 'lost', qty: 1 }] }),
  'all of a Kiriman written off': onSent(async (w, transferId) => {
    await settle(w, { transferId, lines: [{ itemId: w.screen, outcome: 'lost', qty: 4 }] });
    return road(() => transferId)(w);
  }),
  'a Kiriman settled by a manager': over(settle, {}, 'manager'),
  'some of a Kiriman reported broken': then(
    over(receiveBroken),
    road((w) => w.incoming),
  ),
  'all that came of a Kiriman reported broken': then(
    over(receiveBroken, (w) => ({ lines: [{ itemId: w.first, qty: 0 }] })),
    road((w) => w.incoming),
  ),
  'more reported broken than is still to come': over(receiveBroken, (w) => ({
    broken: { lines: [{ itemId: w.first, qty: 3 }], photo: BROKEN_PHOTO, note: null },
  })),
  'broken pieces reported by the counter': over(receiveBroken, {}, 'counter'),
  'a report of broken pieces taken back': then(
    over(receiveBroken),
    withdrawDamage,
    road((w) => w.incoming),
  ),
  'a report of broken pieces taken back twice': async (w) => {
    await receiveBroken(w);
    const damageId = await damageOf(w);
    await withdrawDamage(w, { damageId });
    return withdrawDamage(w, { damageId });
  },
  'broken pieces this store pays for': then(
    over(decide),
    road((w) => w.broken.id),
  ),
  'broken pieces the other store pays for': then(
    over(decide, (w) => ({
      note: null,
      lines: [{ itemId: w.broken.itemId, qty: 1, payer: 'receiver' }],
    })),
    road((w) => w.broken.id),
  ),
  'broken pieces decided twice': then(over(decide), over(decide)),
  'more decided than was reported broken': over(decide, (w) => ({
    lines: [{ itemId: w.broken.itemId, qty: 2, payer: 'sender' }],
  })),
  'broken pieces decided by a manager': over(decide, {}, 'manager'),
  'broken pieces written off as missing': (w) =>
    settle(w, {
      transferId: w.broken.id,
      lines: [{ itemId: w.broken.itemId, outcome: 'lost', qty: 1 }],
    }),
  'Rusak sent to a Gudang': async (w) => {
    const { transferId } = await sendRusak(w);
    return road(() => transferId)(w);
  },
  'more than Rusak holds sent to a Gudang': over(sendRusak, (w) => ({
    lines: [{ itemId: w.screen, qty: 3 }],
  })),
  'Rusak sent to a shop': over(sendRusak, (w) => ({ toStoreId: w.otherStoreId })),
  'a Kiriman of Rusak cancelled': async (w) => {
    const { transferId } = await sendRusak(w);
    await cancel(w, { transferId });
    return road(() => transferId)(w);
  },
  'a Kiriman tracked': over(track),
  'a Kiriman tracked to arrive before it was sent': over(track, (w) => ({
    expectedOn: storeDayBounds(w.now()).start - 30 * DAY,
  })),
  'a Kiriman tracked once cancelled': onSent(
    async (w, transferId) => (await cancel(w, { transferId }), await track(w, { transferId })),
  ),

  // ── requests between stores ──
  'parts asked of another store': async (w) => {
    const { requestId } = await ask(w);
    return requested(() => requestId)(w);
  },
  'parts asked of this store': over(ask, (w) => ({ fromStoreId: w.storeId })),
  'nothing asked': over(ask, (w) => ({ lines: [{ itemId: w.screen, qty: 0 }] })),
  'one part asked twice': over(ask, (w) => ({
    lines: [1, 2].map((qty) => ({ itemId: w.screen, qty })),
  })),
  'a part off the list asked': over(ask, (w) => ({ lines: [{ itemId: w.archived, qty: 1 }] })),
  'a part asked that is not there': over(ask, { lines: [{ itemId: NOBODY, qty: 1 }] }),
  'parts asked by a technician': over(ask, {}, 'technician'),
  'a request declined': then(
    over(decline),
    requested((w) => w.asked),
  ),
  'a request declined twice': then(over(decline), over(decline)),
  "this store's own request declined": async (w) => decline(w, await ask(w)),
  'a request that is not there declined': over(decline, { requestId: NOBODY }),
  'a request taken back': async (w) => {
    const asked = await ask(w);
    await withdraw(w, asked);
    return requested(() => asked.requestId)(w);
  },
  'a request taken back twice': async (w) => {
    const asked = await ask(w);
    await withdraw(w, asked);
    return withdraw(w, asked);
  },
  "another store's request taken back here": (w) => withdraw(w, { requestId: w.asked }),
  'a request answered with a Kiriman': then(
    answer,
    requested((w) => w.asked),
  ),
  'a request answered twice': then(answer, answer),
  'a request answered once declined': then(over(decline), answer),
  'a request answered with more than was asked': (w) =>
    answer(w, { lines: [{ itemId: w.first, qty: 3 }] }),
  'a request answered with a part not asked': (w) =>
    answer(w, { lines: [{ itemId: w.screen, qty: 1 }] }),

  // ── harga kirim ──
  'a markup set': then(over(setMarkup), markups),
  'a markup taken off': then(over(setMarkup), over(setMarkup, { percent: null }), markups),
  'a markup on a category that is not there': over(setMarkup, { categoryId: NOBODY }),
  'a markup set by a manager': over(setMarkup, {}, 'manager'),
  'a price set on a Kiriman': onSent(
    async (w, transferId) => (await priceLine(w, { transferId }), await shipping(w, transferId)),
  ),
  'a price taken off a Kiriman': onSent(async (w, transferId) => {
    await priceLine(w, { transferId });
    await priceLine(w, { transferId, unitPrice: null });
    return shipping(w, transferId);
  }),
  'a price on a part not on the Kiriman': onSent((w, transferId) =>
    priceLine(w, { transferId, itemId: w.first }),
  ),
  'a price on a cancelled Kiriman': onSent(
    async (w, transferId) => (await cancel(w, { transferId }), await priceLine(w, { transferId })),
  ),
  'a price on a Kiriman to this store': (w) =>
    priceLine(w, { transferId: w.incoming, itemId: w.first }),
  'a price on a Kiriman that is not there': (w) => priceLine(w, { transferId: NOBODY }),
  'a second price once the part arrived': async (w) => {
    const line = { transferId: w.short.id, itemId: w.short.whole };
    await priceLine(w, line);
    return priceLine(w, { ...line, unitPrice: 60_000 });
  },

  // ── stock opname ──
  'an opname started': onOpname(opnamed),
  'a second opname started': then(over(start), over(start)),
  'an opname started of a category that is not there': over(start, { categoryIds: [NOBODY] }),
  'an opname of the whole store started': async (w) => {
    const { opnameId } = await start(w, { categoryIds: null });
    const [sheet] = (await w.inventory('owner').query('opnameSheet', { opnameId })).rows;
    const ours = new Map([
      [w.service, 'service'],
      [w.screen, 'screen'],
      [w.black, 'black'],
      [w.named, 'named'],
      [w.archived, 'archived'],
    ]);
    return told(
      (sheet.lines as { itemId: string }[]).flatMap((line) => ours.get(line.itemId) ?? []),
    );
  },
  'a count sheet printed': onOpname(printSheet()),
  'two count sheets printed, the last one first': onOpname(printSheet(), async (w, opnameId) => {
    const { sheetId } = await printSheet()(w, opnameId);
    const { rows } = await w.inventory('owner').query('opnameSheets', { opnameId });
    return told((rows as { sheetId: string }[]).map((row) => row.sheetId === sheetId));
  }),
  'a count sheet printed by a technician': onOpname(printSheet({}, 'technician')),
  'a count sheet printed once counting ended': onOpname(counted(), submit(), printSheet()),
  'a count sheet printed of a cancelled opname': onOpname(reject(), printSheet()),
  'a count sheet printed of an opname that is not there': onOpname(
    printSheet({ opnameId: NOBODY }),
  ),
  'parts counted': onOpname(counted(), opnamed),
  'parts counted from a sheet': onOpname(async (w, opnameId) => {
    const { sheetId } = await printSheet()(w, opnameId);
    await counted({ sheetId })(w, opnameId);
    return opnamed(w, opnameId);
  }),
  'parts counted from a sheet that is not there': onOpname(counted({ sheetId: NOBODY })),
  'a part counted that is not in the opname': onOpname(
    counted((w) => ({ counts: [{ itemId: w.first, counted: 1 }] })),
  ),
  'a part counted that is not there': onOpname(
    counted({ counts: [{ itemId: NOBODY, counted: 1 }] }),
  ),
  'parts counted once counting ended': onOpname(counted(), submit(), counted()),
  'counting ended': onOpname(counted(), submit(), opnamed),
  'counting ended twice': onOpname(counted(), submit(), submit()),
  'a recount asked': onOpname(counted(), recount(), opnamed),
  'a recount asked of a part not counted': onOpname(recount(), opnamed),
  'a recount asked of a part not in the opname': onOpname(
    counted(),
    recount((w) => ({ itemIds: [w.first] })),
  ),
  'a recount asked once approved': onOpname(counted(), submit(), approve(), recount()),
  'a recount by who counted it': onOpname(counted(), recount(), counted(), opnamed),
  'a recount by someone else': onOpname(counted(), recount(), counted({}, 'manager'), opnamed),
  'a second count after the recount by who counted first': onOpname(
    counted(),
    recount(),
    counted({}, 'manager'),
    counted(),
    opnamed,
  ),
  'counting ended with a recount waiting': onOpname(counted(), recount(), submit()),
  'an opname approved with a recount waiting': onOpname(counted(), submit(), recount(), approve()),
  'an opname approved': onOpname(counted(), submit(), approve(), opnamed),
  'an opname approved with the rest as none': onOpname(
    counted(),
    submit(),
    approve({ missingAsZero: true }),
    opnamed,
  ),
  'an opname approved while counted': onOpname(counted(), approve()),
  'an opname approved by a manager who counted': onOpname(
    counted({}, 'manager'),
    submit(),
    approve({}, 'manager'),
  ),
  'an opname approved by a manager, its loss without a cost': onOpname(
    counted(),
    submit(),
    approve({}, 'manager'),
  ),
  'an opname applied again': onOpname(counted(), submit(), approve(), async (w, opnameId) =>
    told((await apply()(w, opnameId)).adjusted),
  ),
  'an opname applied that is not approved': onOpname(counted(), submit(), apply()),
  'an opname applied that is not there': onOpname(apply({ opnameId: NOBODY })),
  'an opname cancelled': onOpname(counted(), reject(), opnamed),
  'an opname cancelled once approved': onOpname(counted(), submit(), approve(), reject()),
};

function moved(m: Fields) {
  return [m['kind'], m['qty'], m['place'], m['useKind'], m['note']];
}

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const real = await ending(
    noted(await realInventory(Object.keys(STEPS).indexOf(name) + 1)),
    step,
    read,
  );
  expect(await ending(noted(await madeUpInventory()), step, read)).toBe(real);
});

/** Their own steps are in the purchasing and approvals twins. */
const ELSEWHERE = ['priceStock', 'setOpeningCost', 'setConsignment'];

test('every command of Barang is done in both stores', () => {
  expect([...ran, ...ELSEWHERE].sort()).toEqual(Object.keys(inventoryModule.commands).sort());
});
