/**
 * What Barang, Kiriman and Stock opname show in the made-up store (Latihan and the previews) is
 * worked out there a second time (inventory/demo.tsx). Stock moves the same way in both stores
 * here, and every list and record of Barang must change the same way at each step.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { inventoryModule } from '../src/index.js';
import { SLOW_DAYS } from '../src/inventory/slow-items.js';
import {
  madeUpInventory,
  PARTS,
  realInventory,
  type InventoryWorld as World,
} from './support/twin-inventory.js';
import {
  ANSWERS,
  shownBy,
  soon,
  type Said,
  type Shown,
  type Steps,
  type Watched,
} from './support/twin-reads.js';

const DAY = 86_400_000;
const owner = (w: World) => w.inventory('owner');
const today = (w: World) => storeDayBounds(w.now()).start;

const newest = async (w: World, itemId: string): Promise<string> =>
  (await owner(w).query('getItem', { itemId })).rows[0].movements[0].id;
const useOf = (s: Said) => ({
  kind: 'repair_ticket',
  id: s['servisan'].ticketId,
  label: s['servisan'].ticketNumber,
});

const STEPS: Steps<World> = {
  supplier: (w) =>
    w.purchasing('owner').run('addSupplier', { name: 'Toko uji', phone: null, note: null }),
  bare: (w) => owner(w).run('addItem', { name: 'Obeng uji', categoryId: null }),
  battery: (w) =>
    owner(w).run('addItem', {
      name: 'Baterai uji',
      categoryId: w.parts,
      code: 'BT-UJI',
      barcode: '8991234500017',
      values: { m: ['Vivan'] },
      fits: [{ brand: 'Oppo', model: 'Uji 57' }],
      tags: ['Laris'],
    }),
  'battery counted': (w, s) =>
    owner(w).run('countStock', { counts: [{ itemId: s['battery'].itemId, counted: 5 }] }),
  'battery cost': (w, s) =>
    owner(w).run('setOpeningCost', { itemId: s['battery'].itemId, unitCost: 80_000 }),
  'battery minimum': (w, s) =>
    owner(w).run('setMinimum', { itemId: s['battery'].itemId, minimum: 9 }),
  'black never ordered': (w) => owner(w).run('setMinimum', { itemId: w.black, minimum: 0 }),
  'screen cost': async (w) => {
    await owner(w).run('setOpeningCost', { itemId: w.screen, unitCost: 3_000_000 });
    return owner(w).run('setOpeningCost', { itemId: w.screen, unitCost: 300_000 });
  },
  order: (w, s) =>
    w.purchasing('owner').run('draftOrder', {
      supplierId: s['supplier'].supplierId,
      note: null,
      lines: [
        { itemId: w.screen, qty: 5 },
        { itemId: s['battery'].itemId, qty: 6 },
      ],
      place: true,
    }),
  received: (w, s) =>
    w.purchasing('owner').run('receiveOrder', {
      orderId: s['order'].orderId,
      note: 'Kurang dua',
      lines: [
        { itemId: w.screen, qty: 5, unitCost: 360_000 },
        { itemId: s['battery'].itemId, qty: 4, unitCost: null },
      ],
    }),
  'its movement': async (w, s) => ({ movementId: await newest(w, s['battery'].itemId) }),
  'battery priced': async (w, s) =>
    owner(w).run('priceStock', {
      movementId: await newest(w, s['battery'].itemId),
      unitCost: 200_000,
    }),
  servisan: (w) =>
    w.repair('counter').run('openTicket', {
      customer: { name: 'Uji Coba', phone: '0812-9900-1122' },
      device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '356789104455660' },
      complaint: 'Layar retak',
      peripherals: [],
      quoteLines: [{ kind: 'labour', description: 'Pasang LCD', amount: 750_000 }],
      photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
        slot,
        label: null,
        ref: w.receipt(),
      })),
      repairTypes: ['screen'],
      grades: { screen: 'original' },
    }),
  'servisan started': (w, s) =>
    w.repair('technician').run('startWork', {
      ticketId: s['servisan'].ticketId,
      beforePhotos: [w.receipt()],
    }),
  taken: (w, s) =>
    w.inventory('technician').run('takePart', { itemId: w.screen, qty: 2, use: useOf(s) }),
  'taken too': (w, s) =>
    w
      .inventory('technician')
      .run('takePart', { itemId: s['battery'].itemId, qty: 1, use: useOf(s) }),
  'put back': (w, s) =>
    w.inventory('technician').run('putBackPart', { itemId: w.screen, qty: 1, use: useOf(s) }),
  'put back broken': (w, s) =>
    w.inventory('technician').run('putBackPart', {
      itemId: s['battery'].itemId,
      qty: 1,
      use: useOf(s),
      rusak: true,
      cause: 'store',
      note: 'Patah',
    }),
  'taken below zero': (w, s) =>
    w.inventory('technician').run('takePart', { itemId: w.named, qty: 1, use: useOf(s) }),
  'taken off the list below zero': (w) =>
    owner(w).run('editItem', {
      itemId: w.named,
      name: 'Uji Vivan Hitam',
      categoryId: w.parts,
      values: { m: ['Vivan'], w: ['Hitam'] },
      archived: true,
    }),
  'back on the list': (w) =>
    owner(w).run('editItem', {
      itemId: w.named,
      nameAuto: true,
      categoryId: w.parts,
      values: { m: ['Vivan'], w: ['Hitam'] },
      archived: false,
    }),
  'waits for a part': (w, s) =>
    w.repair('technician').run('markWaitingForParts', {
      ticketId: s['servisan'].ticketId,
      note: 'Tunggu konektor',
      part: { itemId: w.second, name: 'Konektor' },
    }),
  booking: (w) =>
    w.repair('counter').run('makeBooking', {
      customerName: 'Uji Coba',
      customerPhone: '081299001122',
      device: { brand: 'Oppo', model: 'Uji 57' },
      repairTypes: [],
      problem: 'Baterai drop',
      at: today(w) + 2 * DAY + 10 * 3_600_000,
    }),
  'booking needs a part': (w, s) =>
    w.repair('counter').run('setBookingPart', {
      bookingId: s['booking'].bookingId,
      part: { itemId: s['battery'].itemId, name: 'Baterai uji' },
    }),
  'into Rusak': (w) =>
    owner(w).run('moveToRusak', { itemId: w.screen, qty: 3, cause: 'store', note: 'Retak' }),
  'cause changed': (w, s) =>
    owner(w).run('changeRusakCause', {
      movementId: s['into Rusak'].movementId,
      cause: 'supplier',
    }),
  'out of Rusak': (w) =>
    owner(w).run('moveFromRusak', { itemId: w.screen, qty: 1, note: 'Bisa dipakai' }),
  lost: (w) =>
    owner(w).run('countStock', { counts: [{ itemId: w.screen, counted: 6 }], note: 'Hilang' }),
  consigned: (w, s) =>
    owner(w).run('setConsignment', {
      itemId: s['bare'].itemId,
      terms: { supplierId: s['supplier'].supplierId, payout: 15_000 },
    }),
  'consigned came': (w, s) =>
    w.purchasing('owner').run('receiveConsignment', {
      supplierId: s['supplier'].supplierId,
      note: null,
      lines: [{ itemId: s['bare'].itemId, qty: 3 }],
    }),
  category: (w) =>
    owner(w).run('addCategory', {
      name: 'Kosong uji',
      isPart: false,
      fields: [],
      nameFormat: 'Kosong uji',
    }),
  'category taken off': (w, s) =>
    owner(w).run('editCategory', {
      categoryId: s['category'].categoryId,
      name: 'Kosong uji',
      isPart: false,
      fields: [],
      nameFormat: 'Kosong uji',
      archived: true,
    }),
  'format changed': (w) =>
    owner(w).run('editCategory', {
      ...PARTS,
      categoryId: w.parts,
      archived: false,
      nameFormat: '{Merek} uji {Warna}',
    }),
  white: (w) =>
    owner(w).run('addOptions', {
      nameAuto: true,
      categoryId: w.parts,
      values: { m: ['Robot'] },
      joinItemId: w.black,
      options: [{ value: 'Putih', counted: 2 }],
    }),
  barcodes: (w) => owner(w).run('assignBarcodes', { itemIds: [w.screen, w.black] }),
  pack: (w) => owner(w).run('setItemPack', { itemId: w.screen, pack: { name: 'Dus', size: 12 } }),
  'order every': (w) => owner(w).run('setOrderEvery', { days: 9 }),
  'arrival days': (w) =>
    owner(w).run('setArrivalDays', { source: { kind: 'store', id: w.otherStoreId }, days: 6 }),
  source: (w) =>
    owner(w).run('setReorderSource', {
      itemId: w.screen,
      source: { kind: 'store', id: w.otherStoreId },
    }),
  markup: (w) => owner(w).run('setMarkup', { categoryId: w.parts, percent: 20 }),
  sent: (w, s) =>
    owner(w).run('sendTransfer', {
      toStoreId: w.otherStoreId,
      note: 'Titip Budi',
      lines: [
        { itemId: w.screen, qty: 2 },
        { itemId: s['battery'].itemId, qty: 1 },
      ],
    }),
  'sent priced': (w, s) =>
    owner(w).run('priceTransferLine', {
      transferId: s['sent'].transferId,
      itemId: w.screen,
      unitPrice: 400_000,
    }),
  tracked: (w, s) =>
    owner(w).run('trackTransfer', { transferId: s['sent'].transferId, carrier: 'JNE' }),
  'sent wrong': (w) =>
    owner(w).run('sendTransfer', {
      toStoreId: w.otherStoreId,
      note: null,
      lines: [{ itemId: w.black, qty: 1 }],
    }),
  'sent wrong, cancelled': (w, s) =>
    owner(w).run('cancelTransfer', {
      transferId: s['sent wrong'].transferId,
      reason: 'Salah toko',
    }),
  arrived: (w) =>
    owner(w).run('receiveTransfer', {
      transferId: w.incoming,
      lines: [
        { itemId: w.first, qty: 2 },
        { itemId: w.second, qty: 3 },
      ],
      note: 'Kurang dua',
    }),
  'arrival voided': (w, s) =>
    owner(w).run('voidTransferArrival', {
      transferId: w.incoming,
      arrivalId: s['arrived'].arrivalId,
      reason: 'Salah hitung',
    }),
  'arrived again': (w) =>
    owner(w).run('receiveTransfer', {
      transferId: w.incoming,
      lines: [
        { itemId: w.first, qty: 2 },
        { itemId: w.second, qty: 5 },
      ],
      note: null,
    }),
  'short settled': (w) =>
    owner(w).run('settleTransfer', {
      transferId: w.short.id,
      reason: 'Hilang di kapal',
      lines: [{ itemId: w.short.missing, outcome: 'lost', qty: 1 }],
    }),
  'over settled': (w) =>
    owner(w).run('settleTransfer', {
      transferId: w.over.id,
      reason: null,
      lines: [{ itemId: w.over.itemId, outcome: 'arrived', qty: 1 }],
    }),
  asking: (w) =>
    owner(w).run('requestStock', {
      fromStoreId: w.otherStoreId,
      note: 'Untuk besok',
      lines: [{ itemId: w.screen, qty: 3 }],
    }),
  'asking taken back': (w, s) =>
    owner(w).run('withdrawStockRequest', { requestId: s['asking'].requestId }),
  answered: (w) =>
    owner(w).run('sendTransfer', {
      toStoreId: w.otherStoreId,
      requestId: w.asked,
      note: null,
      lines: [{ itemId: w.first, qty: 1 }],
    }),
  opname: (w) => owner(w).run('startOpname', { categoryIds: [w.parts], note: 'Akhir bulan' }),
  sheet: (w, s) => owner(w).run('printOpnameSheet', { opnameId: s['opname'].opnameId }),
  counted: (w, s) =>
    w.inventory('manager').run('countOpname', {
      opnameId: s['opname'].opnameId,
      sheetId: s['sheet'].sheetId,
      counts: [
        { itemId: w.screen, counted: 3 },
        { itemId: w.black, counted: 4 },
        { itemId: s['battery'].itemId, counted: 9 },
      ],
    }),
  'taken during the count': (w, s) =>
    w.inventory('technician').run('takePart', {
      itemId: s['battery'].itemId,
      qty: 1,
      use: useOf(s),
    }),
  recount: (w, s) =>
    owner(w).run('askOpnameRecount', {
      opnameId: s['opname'].opnameId,
      itemIds: [w.screen],
      note: 'Hitung lagi',
    }),
  recounted: (w, s) =>
    owner(w).run('countOpname', {
      opnameId: s['opname'].opnameId,
      counts: [{ itemId: w.screen, counted: 2 }],
    }),
  submitted: (w, s) =>
    w.inventory('manager').run('submitOpname', { opnameId: s['opname'].opnameId }),
  approved: (w, s) =>
    owner(w).run('approveOpname', {
      opnameId: s['opname'].opnameId,
      missingAsZero: true,
      note: null,
    }),
  'second opname': (w) => owner(w).run('startOpname', { categoryIds: [w.parts], note: null }),
  'second opname cancelled': (w, s) =>
    owner(w).run('rejectOpname', { opnameId: s['second opname'].opnameId, note: 'Batal' }),
  'battery taken off': (w, s) =>
    owner(w).run('editItem', {
      itemId: s['battery'].itemId,
      name: 'Baterai uji',
      categoryId: w.parts,
      archived: true,
    }),
  'phone called off': (w, s) =>
    w.repair('owner').run('cancelTicket', {
      ticketId: s['servisan'].ticketId,
      reason: 'Mati total',
      fee: 0,
    }),
  'phone given to the shop': (w, s) =>
    w.repair('owner').run('releaseDevice', {
      ticketId: s['servisan'].ticketId,
      reason: 'Diberikan ke toko',
      photo: w.receipt(),
      signature: w.receipt(),
    }),
  // The server prices it at nothing; here its owner says so.
  'a part out of it': async (w, s) => {
    const { movementId } = (await w.inventory('counter').run('takeFromPhone', {
      itemId: w.screen,
      phone: { id: useOf(s).id, label: useOf(s).label },
    })) as { movementId: string };
    return owner(w).run('priceStock', { movementId, unitCost: 0 });
  },
};

const of = 'inventory';
const listed = (more: (w: World, s: Said) => Readonly<Record<string, unknown>>) =>
  ({
    of,
    query: 'listItems',
    input: (w: World, s: Said) => ({ limit: 200, ...more(w, s) }),
  }) as const;
const ours = (w: World, s: Said) =>
  [
    w.screen,
    w.black,
    w.named,
    w.service,
    w.first,
    w.second,
    s['battery']?.itemId,
    s['bare']?.itemId,
  ].filter((id) => id !== undefined);
const about = (query: string, itemId: (w: World, s: Said) => string | undefined) =>
  ({
    of,
    query,
    input: (w: World, s: Said) => {
      const id = itemId(w, s);
      return id === undefined ? null : { itemId: id };
    },
  }) as const;
const during = (query: string, step: string, more: Readonly<Record<string, unknown>> = {}) =>
  ({
    of,
    query,
    input: (_: World, s: Said) => s[step] && { opnameId: s[step].opnameId, ...more },
  }) as const;
const battery = (_: World, s: Said) => s['battery']?.itemId;

/** Long enough after for what nobody touched since to be slow. */
const longAfter = (w: World): number => soon(w) + (SLOW_DAYS + 1) * DAY;

const WATCHED: Readonly<Record<string, Watched<World>>> = {
  listItems: listed(() => ({})),
  'listItems, by the counter': { ...listed(() => ({})), by: 'counter' },
  ...Object.fromEntries(
    (['low', 'belowZero', 'outOfStock', 'archived', 'slow', 'notOrdered'] as const).map(
      (filter) => [`listItems, ${filter}`, listed((w) => ({ filter, now: soon(w) }))],
    ),
  ),
  'listItems, own goods': listed(() => ({ owner: 'own' })),
  'listItems, of a category': listed((w) => ({ categoryId: w.parts, sort: 'stock.desc' })),
  countItems: { of, query: 'countItems' },
  'countItems, parts': { of, query: 'countItems', input: () => ({ partsOnly: true }) },
  countBelowZero: { of, query: 'countBelowZero' },
  'getItem, the screen': about('getItem', (w) => w.screen),
  'getItem, the screen by the counter': { ...about('getItem', (w) => w.screen), by: 'counter' },
  'getItem, the battery': about('getItem', battery),
  'getItem, Titip jual': about('getItem', (_, s) => s['bare']?.itemId),
  'getItem, sent here': about('getItem', (w) => w.second),
  'getItem, short': about('getItem', (w) => w.short.missing),
  'getItem, too many': about('getItem', (w) => w.over.itemId),
  'itemCost, the screen': about('itemCost', (w) => w.screen),
  'itemCost, the battery': about('itemCost', battery),
  averageCosts: { of, query: 'averageCosts', input: (w, s) => ({ itemIds: ours(w, s) }) },
  // Not the parts on their way here: made up, they come with a price of their own.
  lastCosts: {
    of,
    query: 'lastCosts',
    input: (w, s) => ({
      itemIds: ours(w, s).filter((itemId) => itemId !== w.first && itemId !== w.second),
    }),
  },
  oddCosts: {
    of,
    query: 'oddCosts',
    input: (_, s) => {
      const ids = [s['its movement']?.movementId].filter((id) => id !== undefined);
      return ids.length === 0 ? null : { movementIds: ids };
    },
  },
  productOptions: { of, query: 'productOptions', input: (w) => ({ productIds: [w.productId] }) },
  importMatches: { of, query: 'importMatches' },
  sameItems: {
    of,
    query: 'sameItems',
    input: () => ({ names: ['BATERAI UJI'], barcodes: ['8991234500017', 'tidak ada'] }),
  },
  itemReorders: {
    of,
    query: 'itemReorders',
    input: (w, s) => ({ itemIds: ours(w, s), now: soon(w) }),
  },
  slowParts: {
    of,
    query: 'slowParts',
    input: (w, s) => ({ itemIds: ours(w, s), now: longAfter(w) }),
  },
  reorderSources: { of, query: 'reorderSources', input: (w) => ({ now: soon(w) }) },
  waitedItems: { of, query: 'waitedItems', input: (w) => ({ now: soon(w) }) },
  receivedStock: {
    of,
    query: 'receivedStock',
    input: (_, s) => s['its movement'] ?? null,
  },
  movementsById: {
    of,
    query: 'movementsById',
    input: (_, s) => {
      const ids = [
        s['its movement']?.movementId,
        s['into Rusak']?.movementId,
        s['lost']?.movementIds[0],
      ].filter((id) => id !== undefined);
      return ids.length === 0 ? null : { ids };
    },
  },
  partsForUse: {
    of,
    query: 'partsForUse',
    input: (_, s) => s['servisan'] && { useKind: 'repair_ticket', useId: s['servisan'].ticketId },
  },
  partsFromPhone: {
    of,
    query: 'partsFromPhone',
    input: (_, s) => s['servisan'] && { phoneId: s['servisan'].ticketId },
  },
  useCost: {
    of,
    query: 'useCost',
    input: (_, s) => s['servisan'] && { useKind: 'repair_ticket', useId: s['servisan'].ticketId },
  },
  takenFieldValues: {
    of,
    query: 'takenFieldValues',
    input: (w) => ({ useKind: 'repair_ticket', fieldLabel: 'Merek', since: today(w) }),
  },
  itemsFitting: { of, query: 'itemsFitting', input: () => ({ brand: 'Oppo', model: 'Uji 57' }) },
  listCategories: { of, query: 'listCategories' },
  'listCategories, taken off too': {
    of,
    query: 'listCategories',
    input: () => ({ includeArchived: true }),
  },
  facetValues: { of, query: 'facetValues', input: (w) => ({ categoryId: w.parts }) },
  'findByCode, the code': { of, query: 'findByCode', input: () => ({ code: 'bt-uji' }) },
  'findByCode, the barcode': { of, query: 'findByCode', input: () => ({ code: '8991234500017' }) },
  itemsInCategory: { of, query: 'itemsInCategory', input: (w) => ({ categoryId: w.parts }) },
  consignors: { of, query: 'consignors' },
  markups: { of, query: 'markups' },
  listTransfers: { of, query: 'listTransfers' },
  'listTransfers, all of them': { of, query: 'listTransfers', input: () => ({ filter: 'all' }) },
  'listTransfers, sent here': {
    of,
    query: 'listTransfers',
    input: () => ({ filter: 'all', direction: 'in' }),
    by: 'counter',
  },
  'getTransfer, to this store': {
    of,
    query: 'getTransfer',
    input: (w) => ({ transferId: w.incoming }),
  },
  'getTransfer, short': { of, query: 'getTransfer', input: (w) => ({ transferId: w.short.id }) },
  'getTransfer, too many': { of, query: 'getTransfer', input: (w) => ({ transferId: w.over.id }) },
  'getTransfer, sent': {
    of,
    query: 'getTransfer',
    input: (_, s) => s['sent'] && { transferId: s['sent'].transferId },
  },
  'getTransfer, cancelled': {
    of,
    query: 'getTransfer',
    input: (_, s) => s['sent wrong'] && { transferId: s['sent wrong'].transferId },
  },
  shippingPrices: {
    of,
    query: 'shippingPrices',
    input: (_, s) => s['sent'] && { transferId: s['sent'].transferId },
  },
  listStockRequests: { of, query: 'listStockRequests', input: (w) => ({ now: soon(w) }) },
  requestedParts: { of, query: 'requestedParts' },
  'getStockRequest, asked of us': {
    of,
    query: 'getStockRequest',
    input: (w) => ({ requestId: w.asked }),
  },
  'getStockRequest, ours': {
    of,
    query: 'getStockRequest',
    input: (_, s) => s['asking'] && { requestId: s['asking'].requestId },
  },
  flaggedTransferRecords: {
    of,
    query: 'flaggedTransferRecords',
    input: (_, s) => ({
      ids: [s['arrived']?.arrivalId, s['short settled']?.settlementId].filter(
        (id) => id !== undefined,
      ),
    }),
  },
  currentOpname: { of, query: 'currentOpname' },
  listOpnames: { of, query: 'listOpnames' },
  opnameSheet: during('opnameSheet', 'opname'),
  'opnameSheet, the second': during('opnameSheet', 'second opname'),
  opnameSheets: during('opnameSheets', 'opname'),
  opnameSheetPrint: {
    of,
    query: 'opnameSheetPrint',
    input: (_, s) => s['sheet'] && { sheetId: s['sheet'].sheetId },
  },
  opnameReview: during('opnameReview', 'opname'),
  'opnameReview, the rest as none': during('opnameReview', 'opname', { missingAsZero: true }),
  opnameApprovalPlan: during('opnameApprovalPlan', 'opname', { missingAsZero: true }),
};

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const store = await realInventory(7101);
  const now = store.now();
  real = await shownBy(store, STEPS, WATCHED);
  madeUp = await shownBy(await madeUpInventory(now), STEPS, WATCHED);
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

/**
 * The numbers a device writes next, which only its own commands ask for, and what Windows tells of,
 * which a practice never does.
 */
const NOT_SHOWN = ['nextTransferNumber', 'nextOpnameNumber', 'goodsReached'];

test('every read of Barang is watched, and shows something', () => {
  const shown = new Set([...NOT_SHOWN, ...Object.keys(real).map((read) => WATCHED[read]?.query)]);
  expect(Object.keys(inventoryModule.queries).filter((query) => !shown.has(query))).toEqual([]);
});
