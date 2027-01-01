/**
 * The made-up store (Latihan and the previews) keeps servisan with rules of its own beside the real
 * commands: what each state allows, who may do it, what a price and a handover are held to. Each
 * step here is done in both stores, by the same person: they refuse for the same reason, or both
 * let it through and the servisan and the drawer end the same.
 */
import { agreedRisks } from '../src/repair/agreed-risks.js';
import { DEFAULT_STORE_WEEK, storeDayBounds, storeDayOf } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import type { DemoRepairRole } from '../src/repair/demo.js';
import { collectedBy, otherPhone } from '../src/repair/flows.js';
import { repairModule } from '../src/repair/index.js';
import type { StoreHoursRecord } from '../src/repair/store-hours.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  realStore,
  settledCount,
  noting,
  Told,
  type TwinStore,
} from './support/twin-stores.js';

type Fields = Readonly<Record<string, unknown>>;

interface World extends TwinStore {
  /** A Galaxy A14 taken in at the counter: Rp 750.000, its screen, a charger with it. */
  readonly ticketId: string;
  readonly customerId: string;
}

const PRICE = 750_000;
const REASON = { reason: 'Permintaan pelanggan' };
const CHARGER = { item: 'charger', label: null };
const LABOUR = { kind: 'labour', description: 'Pasang LCD', amount: PRICE };

const photo = (w: TwinStore) => w.receipt();
const video = (w: TwinStore) => ({
  ...(w.receipt() as object),
  mime: 'video/mp4',
  type: 'video',
  sizeBytes: 9_000_000,
});

const open = (w: TwinStore, over: Fields = {}, role: DemoRepairRole = 'counter') =>
  w.repair(role).run('openTicket', {
    customer: { name: 'Uji Coba', phone: '0812-9900-1122' },
    device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '356789104455660' },
    complaint: 'Layar retak',
    peripherals: [CHARGER],
    quoteLines: [LABOUR],
    photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
      slot,
      label: null,
      ref: photo(w),
    })),
    repairTypes: ['screen'],
    grades: { screen: 'original' },
    ...over,
  });

async function taken(store: TwinStore): Promise<World> {
  // The made-up store has fees of its own set from the start.
  await store
    .repair('owner')
    .run('setCancelFees', { beforeWork: 10_000, afterWork: 40_000, unrepairable: 0 });
  const { ticketId, customerId } = await open(store);
  return { ...store, ticketId, customerId };
}

const ran = new Set<string>();
/** The store, noting each command its steps run. */
const noted = (store: TwinStore): TwinStore => {
  const note = noting(ran);
  return { ...store, repair: (role) => note(store.repair(role)) };
};

const OUTCOMES = ['received', 'in_repair', 'waiting_for_parts', 'repaired', 'cancelled'];
const LOCATIONS = ['in_store', 'returned', 'released', 'lost'];

async function read(w: World) {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const [drawer] = (await w.money('owner').query('cashDrawer', {})).rows;
  return {
    outcome: OUTCOMES.indexOf(ticket.outcome),
    location: LOCATIONS.indexOf(ticket.location),
    price: ticket.quoteTotal,
    proposals: ticket.pendingProposals,
    paid: ticket.downPayment ?? 0,
    fee: ticket.cancelFee ?? 0,
    technician: ['technician', 'manager', 'owner'].findIndex(
      (role) => w.userOf(role as DemoRepairRole) === ticket.technicianId,
    ),
    types: ticket.repairTypes.length,
    kw: ticket.repairTypes.filter(
      (type: { grade: { item: string } | null }) => type.grade?.item === 'kw',
    ).length,
    claims: ticket.claims.length,
    out: ticket.outAt === null ? 0 : 1,
    trips: ticket.outsideJobs.length,
    atStore: ticket.storeJob === null ? 0 : 1,
    theirBills: ticket.outsideJobs.filter((job: { theirBill: boolean }) => job.theirBill).length,
    outsidePrice: ticket.outsideJobs.reduce(
      (sum: number, job: { price: number | null }) => sum + (job.price ?? -1),
      0,
    ),
    with: String(ticket.outTo ?? '').length,
    withPhone: Number(ticket.outPhone ?? 0),
    waiting: ticket.waiting ? 1 : 0,
    promised: ticket.estimatedReadyAt === null ? 0 : 1,
    notes: ticket.events.filter((e: { kind: string }) => e.kind === 'repair.note_added').length,
    calls: ticket.events.filter((e: { kind: string }) => e.kind === 'repair.customer_called')
      .length,
    other: Number(otherPhone(ticket) ?? 0),
    agreed: agreedRisks(ticket)?.risks.length ?? -1,
    taker: String(collectedBy(ticket) ?? '').length,
    customer: ticket.customerId === w.customerId ? 1 : 0,
    named: String(ticket.customerName).length,
    phone: Number(ticket.customerPhone),
    cash: drawer.expected,
  };
}

/** A command on the servisan, by whoever does it by default. */
const does =
  (name: string, by: DemoRepairRole, fields: (w: World) => Fields = () => ({})) =>
  (w: World, over: Fields = {}, role: DemoRepairRole = by) =>
    w.repair(role).run(name, { ticketId: w.ticketId, ...fields(w), ...over });

const claim = does('claimTicket', 'technician');
const changeReason = does('changeClaimReason', 'owner', () => ({ claimReason: WORKMANSHIP }));
const assign = does('assignTechnician', 'counter', (w) => ({
  technicianId: w.userOf('technician'),
}));
const start = does('startWork', 'technician', (w) => ({ beforePhotos: [photo(w)] }));
const pause = does('markWaitingForParts', 'technician', () => ({ note: 'Tunggu LCD' }));
const finish = does('markRepaired', 'technician', (w) => ({ afterPhotos: [photo(w)] }));
const giveUp = does('markUnrepairable', 'technician', (w) => ({
  photos: [photo(w)],
  reason: 'water',
  note: 'Mesin berkarat',
}));
const sendOut = does('sendDeviceOut', 'counter', (w) => ({
  to: 'Pak Budi',
  phone: '0812-3456-7890',
  photo: photo(w),
}));
const comeBack = does('takeDeviceBack', 'counter');
/** Says what the first trip out costs. */
async function priceTrip(w: World, over: Fields = {}, role: DemoRepairRole = 'counter') {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const jobId = ticket.outsideJobs[0]?.id ?? '01890000-0000-7000-8000-000000000001';
  return w
    .repair(role)
    .run('priceOutsideJob', { ticketId: w.ticketId, jobId, price: 75_000, ...over });
}
const undo = does('undoChange', 'technician');
const cancel = does('cancelTicket', 'owner', () => REASON);
const cancelFee = does('changeCancelFee', 'owner', () => ({ fee: 10_000, ...REASON }));
const reopen = does('reopenCancelled', 'owner', () => REASON);
const change = does('changeQuote', 'counter', () => ({
  kind: 'labour',
  description: 'Tambahan',
  amount: 50_000,
  customerAgreed: true,
  ...REASON,
}));
/** Puts the servisan's first price right, whatever it reads now. */
async function putRight(w: World, over: Fields = {}, role: DemoRepairRole = 'counter') {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const line = ticket.quoteLines.find((one: { amount: number }) => one.amount > 0);
  return w.repair(role).run('correctPrice', {
    ticketId: w.ticketId,
    lineId: line.id,
    was: line.amount,
    amount: line.amount - 10_000,
    customerAgreed: false,
    ...REASON,
    ...over,
  });
}
const propose = does('proposeQuoteChange', 'technician', () => ({
  kind: 'part',
  description: 'Fleksibel',
  amount: 50_000,
  ...REASON,
}));
/** Prices offered to pick from. */
async function choices(w: World, role: DemoRepairRole = 'counter') {
  return w.repair(role).run('offerPriceChoices', {
    ticketId: w.ticketId,
    choices: [
      {
        description: 'Ganti layar (Original)',
        amount: 850_000,
        repairType: { item: 'screen', grade: 'original' },
      },
      {
        description: 'Ganti layar (KW)',
        amount: 450_000,
        repairType: { item: 'screen', grade: 'kw' },
      },
    ],
  });
}
/** The world with another servisan in its place, taken in at Rp 0 to be checked first. */
async function toCheck(w: World): Promise<World> {
  const { ticketId, customerId } = await open(w, {
    device: OTHER_PHONE,
    quoteLines: [{ ...LABOUR, amount: 0 }],
  });
  return Object.assign(w, { ticketId, customerId });
}
/** The waiting price of that name, for a pick or a no. */
async function offeredLine(w: World, description: string): Promise<Fields> {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const line = ticket.quoteLines.find(
    (one: { description: string }) => one.description === description,
  );
  return { ticketId: w.ticketId, lineId: line.id };
}
const types = does('setRepairTypes', 'counter', () => ({
  repairTypes: ['battery'],
  grades: { battery: 'original' },
}));
const waits = does('setCustomerWaiting', 'counter', () => ({ waiting: true }));
const moveReady = does('changeReadyBy', 'counter', () => ({ estimatedReadyAt: null }));
const note = does('addNote', 'technician', () => ({ note: 'Baut hilang' }));
const call = does('logCall', 'technician', () => ({
  phone: '081244556677',
  answered: false,
}));
const broke = does('setShopDamage', 'technician', () => ({
  damage: { what: 'Kabel layar putus', cost: null },
}));
const agree = does('agreeRisks', 'counter', () => ({
  agreed: { risks: ['dead', 'screen'], other: '', dataErase: false },
}));
const other = does('correctTicketDetails', 'counter', () => ({ otherPhone: '+62 812 3333 4444' }));
const downPayment = does('recordDownPayment', 'counter', () => ({ amount: 100_000 }));
const correctDownPayment = does('correctDownPayment', 'owner', () => ({
  amount: 60_000,
  ...REASON,
}));
const give = does('returnDevice', 'counter', (w) => ({
  handoverPhoto: photo(w),
  signature: photo(w),
  payments: [{ account: 'cash', amount: PRICE }],
  checklist: [{ ...CHARGER, kind: 'accessory', done: true }],
}));
const takeBack = does('undoHandover', 'owner', () => REASON);
const release = does('releaseDevice', 'owner', (w) => ({ photo: photo(w), ...REASON }));
const lose = does('markDeviceLost', 'owner', () => REASON);
const correct = does('correctTicketDetails', 'counter');
const remind = does('recordReminder', 'counter');
const slip = does('recordSlipPrinted', 'counter');

const repaired = async (w: World) => (await start(w), await finish(w));
const collected = async (w: World) => (await repaired(w), await give(w));

/** Does the same twice; how the second ended is the step's. */
async function twice(step: () => Promise<unknown>): Promise<unknown> {
  await step();
  return step();
}

/** A warranty claim on the servisan, on the same phone by the same customer. */
const claimOn = (w: World, over: Fields = {}, role?: DemoRepairRole) =>
  open(
    w,
    {
      customer: { customerId: w.customerId },
      claimOf: w.ticketId,
      repairTypes: [],
      grades: {},
      quoteLines: [{ ...LABOUR, amount: 0 }],
      ...over,
    },
    role,
  );

const OTHER_PHONE = { brand: 'Oppo', model: 'A57', color: 'Hitam', imei: '356789104455678' };
const secondPhone = (w: World) => open(w, { device: OTHER_PHONE });

/** The screen of the other phone stands on the price list at Rp 900.000. */
const listed = (w: World) =>
  w.repair('owner').run('savePrices', {
    rows: [
      {
        repairType: 'screen',
        models: [{ brand: 'Oppo', model: 'A57' }],
        grade: 'original',
        amount: 900_000,
      },
    ],
  });

/** Cancelled at Rp 25.000 and collected for it. */
const cancelledHome = async (w: World) => (
  await cancel(w, { fee: 25_000 }),
  await give(w, { payments: [{ account: 'cash', amount: 25_000 }] })
);

const WORKMANSHIP = { reason: 'work', part: null };
/** A claim in work, and what follows on it. */
async function claimInWork(w: World, then: (on: World) => Promise<unknown>) {
  await collected(w);
  const { ticketId } = await claimOn(w);
  const on = { ...w, ticketId };
  await start(on);
  return then(on);
}

/** A claim repaired and collected for nothing. */
async function sendHome(w: World, claim: { readonly ticketId: string }, role: DemoRepairRole) {
  const on = { ...w, ticketId: claim.ticketId };
  await start(on);
  await finish(on, { claimReason: WORKMANSHIP });
  return give(on, { payments: [] }, role);
}

/** Another customer joined to the servisan's own, and what follows. */
async function joined(
  w: World,
  then?: (join: () => Promise<unknown>, customerId: string) => Promise<unknown>,
) {
  const { customerId } = await open(w, {
    device: OTHER_PHONE,
    customer: { name: 'Orang Lain', phone: '0812-1111-2222' },
  });
  const join = () => w.repair('owner').run('joinCustomers', { customerId, into: w.customerId });
  await join();
  return then?.(join, customerId);
}

const HOUR = 3_600_000;
const SUNDAYS_CLOSED = DEFAULT_STORE_WEEK.map((day, index) => (index === 6 ? null : day));
/** 10.00 at the store, `days` from now. */
const hourOn = (w: World, days: number) => storeDayBounds(w.now()).start + (days * 24 + 10) * HOUR;
const book = async (w: World, over: Fields = {}) =>
  w.repair('counter').run('makeBooking', {
    customerName: 'Uji Coba',
    customerPhone: '081299001122',
    device: { brand: 'Samsung', model: 'Galaxy A14' },
    repairTypes: [],
    problem: 'Layar retak',
    at: hourOn(w, 2),
    ...over,
  });
const onBooking = async (w: World, name: string, more: Fields = {}) => {
  const { bookingId } = await book(w);
  return w.repair('counter').run(name, { bookingId, ...more });
};

/** What a setting of the store reads once `name` ran. */
const setting = async (
  w: World,
  [name, input]: readonly [string, Fields],
  query: string,
  role: DemoRepairRole = 'owner',
) => {
  await w.repair(role).run(name, input);
  return new Told((await w.repair('owner').query(query, {})).rows);
};

/** A row of the price list for the screen of an Oppo A57, saved; its id. */
const priced = async (w: World, over: Fields = {}, role: DemoRepairRole = 'owner') =>
  (
    await w.repair(role).run('savePrices', {
      rows: [
        {
          repairType: 'screen',
          models: [{ brand: 'Oppo', model: 'Uji 57' }],
          grade: 'original',
          amount: 900_000,
          ...over,
        },
      ],
    })
  ).priceIds[0] as string;
/** That phone's prices now: the list's and the store's own. */
const pricesNow = async (w: World) =>
  new Told(
    (
      await w.repair('owner').query('pricesForModels', {
        models: [{ brand: 'Oppo', model: 'Uji 57' }],
        repairType: null,
      })
    ).rows.map((row) => [row.repairType, row.grade, row.listAmount, row.storeAmount, row.amount]),
  );
/** A part of the store's, on its list or since taken off. */
const part = async (w: World, archived = false): Promise<string> => {
  const { itemId } = await w.inventory('owner').run('addItem', { name: 'LCD Uji 57', fits: [] });
  if (archived) await takenOff(w, itemId);
  return itemId;
};
const takenOff = (w: World, itemId: string) =>
  w.inventory('owner').run('editItem', { itemId, name: 'LCD Uji 57', fits: [], archived: true });
/** A part the store has a piece of, at Rp 800.000. */
const bought = async (w: World): Promise<string> => {
  const itemId = await part(w);
  await w.inventory('owner').run('countStock', { counts: [{ itemId, counted: 1 }] });
  await w.inventory('owner').run('setOpeningCost', { itemId, unitCost: 800_000 });
  return itemId;
};
/** A price of Rp 900.000 watching that part, with a margin of 30% to keep. */
const costly = async (w: World): Promise<string> => {
  const priceId = await priced(w);
  await w.repair('owner').run('setPriceMargin', { percent: 30 });
  await w.repair('owner').run('setPricePart', { priceId, itemId: await bought(w) });
  return priceId;
};
const marginNow = async (w: World, priceId: string) =>
  new Told(
    (await w.repair('owner').query('priceMargins', { since: 0 })).rows
      .filter((row) => row.id === priceId)
      .map((row) => [row.cost, row.margin, row.suggested]),
  );
/** The part a row watches. */
const partNow = async (w: World, priceId: string) =>
  new Told(
    (await w.repair('owner').query('pricePart', { priceId, since: 0 })).rows.map((row) => [
      row.partName,
      row.uses,
    ]),
  );

/** A booking as its row reads: its phone, its hour, its part and what was answered. */
const bookingNow = async (w: World, bookingId: string) =>
  new Told(
    (await w.repair('counter').query('getBooking', { bookingId })).rows.map((row) => [
      row.customerName,
      row.customerPhone,
      row.deviceModel,
      row.at === hourOn(w, 2),
      row.part?.name ?? null,
      row.confirmedAt !== null,
      row.proposedAt !== null,
      row.remindedAt !== null,
    ]),
  );
/** The booking changed by `more`, the rest as `book` wrote it. */
const rebook = (w: World, bookingId: string, more: Fields = {}) =>
  w.repair('counter').run('changeBooking', {
    bookingId,
    customerName: 'Uji Coba',
    customerPhone: '081299001122',
    device: { brand: 'Samsung', model: 'Galaxy A14' },
    repairTypes: [],
    problem: 'Layar retak',
    at: hourOn(w, 2),
    ...more,
  });

const NAMED = { id: null, label: 'Uji' };
/** One list of the intake as the store has it, with what it hides. */
const listNow = async (w: World, list: string) => {
  const [{ lists, hidden }] = (await w.repair('owner').query('intakeOptionSettings', {})).rows;
  return new Told([
    lists[list].map(({ label, id }: { label: string; id: string }) => label ?? id),
    hidden[list],
  ]);
};
const relist = (w: World, list: string, items: readonly Fields[], role: DemoRepairRole = 'owner') =>
  w.repair(role).run('changeIntakeOptions', { list, items });
const CHARGER_ONLY = [{ id: 'charger', label: null }];
const hide = (w: World, list: string, hidden: readonly string[], role?: DemoRepairRole) =>
  w.repair(role ?? 'owner').run('hideIntakeOptions', { list, hidden });

const PRINT = {
  name: ' Toko Uji ',
  address: 'Jl. Uji',
  phone: '0812',
  logoOnDotMatrix: true,
  intakeTerms: ' ',
  handoverTerms: 'Garansi 30 hari',
  receiptNote: null,
};
const REMINDERS = { pickupDays: [3, 9], reviewDays: 4, reviewLink: 'https://uji.id/ulas' };

/** "Beli + pasang sparepart" on the business's list, and an item of Barang to sell. */
async function installs(w: World, price: number | null = 300_000): Promise<string> {
  const owner = w.repair('owner');
  const { lists } = (await owner.query('intakeOptionSettings', {})).rows[0];
  await owner.run('changeIntakeOptions', {
    list: 'repairTypes',
    items: [
      ...lists.repairTypes,
      { id: 'partInstall', label: null, warrantyDays: 0, needsVideo: false },
    ],
  });
  const { itemId } = await w.inventory('owner').run('addItem', { name: 'LCD Uji 58', fits: [] });
  if (price !== null) {
    await w
      .sales('owner')
      .run('setPrices', { itemId, prices: [{ categoryId: w.tenantId, price }] });
  }
  return itemId;
}
const install = (w: World, itemId: string | null, amount: number, over: Fields = {}) =>
  open(w, {
    customer: { customerId: w.customerId },
    device: OTHER_PHONE,
    repairTypes: ['partInstall'],
    grades: {},
    quoteLines: [
      { kind: 'part', description: 'LCD Uji 58', amount, itemId },
      { kind: 'labour', description: 'Ongkos pasang', amount: 50_000 },
    ],
    ...over,
  });

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  // ── a sparepart sold and fitted ──
  'a sparepart sold at its Jual price and fitted': async (w) =>
    install(w, await installs(w), 300_000),
  'a sparepart sold below its Jual price and fitted': async (w) =>
    install(w, await installs(w), 299_999),
  'a sparepart without a Jual price sold and fitted': async (w) =>
    install(w, await installs(w, null), 1_000),
  'a sparepart typed by hand, to be fitted': async (w) => (
    await installs(w),
    install(w, null, 300_000)
  ),
  'a sparepart that is not there, to be fitted': async (w) => (
    await installs(w),
    install(w, NOBODY, 300_000)
  ),
  'a fitting together with another repair': async (w) =>
    install(w, await installs(w), 300_000, {
      repairTypes: ['partInstall', 'screen'],
      grades: { screen: 'original' },
    }),
  'a fitting added to another repair': async (w) => (
    await installs(w),
    w.repair('counter').run('setRepairTypes', {
      ticketId: w.ticketId,
      repairTypes: ['screen', 'partInstall'],
      grades: { screen: 'original' },
    })
  ),
  'a sparepart without any price, to be fitted': async (w) =>
    install(w, await installs(w, null), 0),
  'a fitting its technician turns into another repair': async (w) => {
    const ticketId = await install(w, await installs(w), 300_000, {
      technicianId: w.userOf('technician'),
      waiting: true,
    });
    return w.repair('technician').run('setRepairTypes', {
      ticketId: (ticketId as { ticketId: string }).ticketId,
      repairTypes: ['chargingPort'],
      grades: {},
    });
  },
  'a fitting offered among the prices': async (w) => {
    await installs(w);
    const unpriced = (await open(w, {
      device: OTHER_PHONE,
      quoteLines: [{ ...LABOUR, amount: 0 }],
    })) as { ticketId: string };
    return w.repair('counter').run('offerPriceChoices', {
      ticketId: unpriced.ticketId,
      choices: [
        {
          description: 'Pasang',
          amount: 300_000,
          repairType: { item: 'partInstall', grade: 'original' },
        },
        { description: 'Bersihkan', amount: 200_000, repairType: null },
      ],
    });
  },
  // ── taking a phone in ──
  'a phone taken in by a technician': (w) => open(w, {}, 'technician'),
  'a phone taken in with a photo missing': (w) =>
    open(w, { photos: [{ slot: 'front', label: null, ref: photo(w) }] }),
  'a phone taken in with no grade picked': (w) => open(w, { grades: {} }),
  'a phone taken in for a repair not on the list': (w) => open(w, { repairTypes: [NOBODY] }),
  'a phone taken in for a customer who is not there': (w) =>
    open(w, { customer: { customerId: NOBODY } }),
  'a phone taken in with a DP': (w) => open(w, { downPayment: 100_000 }),
  'a phone taken in with a DP above its price': (w) => open(w, { downPayment: 900_000 }),
  'a phone taken in with a DP through an account that is not there': (w) =>
    open(w, { downPayment: 100_000, downPaymentAccount: `account:${NOBODY}` }),
  'a phone taken in at a price below nothing': (w) =>
    open(w, { quoteLines: [{ ...LABOUR, amount: -10_000 }] }),
  'a phone taken in with a discount by the counter': (w) =>
    open(w, {
      quoteLines: [LABOUR, { kind: 'discount', description: 'Potongan', amount: -10_000 }],
    }),
  'a phone taken in for a technician': (w) =>
    open(w, { technicianId: w.userOf('technician'), waiting: true }),
  'a phone taken in for someone who does not repair': (w) =>
    open(w, { technicianId: w.userOf('counter') }),
  'an unlock taken in with no ownership video': (w) =>
    open(w, { repairTypes: ['unlock'], grades: {} }),
  'an unlock taken in with its video': (w) =>
    open(w, { repairTypes: ['unlock'], grades: {}, ownershipVideo: video(w) }),
  'the same intake sent twice': async (w) => {
    const ticketId = NOBODY;
    return twice(() => open(w, { ticketId }));
  },

  'a phone taken in below the listed price': async (w) => {
    await listed(w);
    return open(w, { device: OTHER_PHONE });
  },
  'a phone taken in at the listed price': async (w) => {
    await listed(w);
    return open(w, { device: OTHER_PHONE, quoteLines: [{ ...LABOUR, amount: 900_000 }] });
  },
  'a second phone of the same customer, typed again': (w) => secondPhone(w),

  // ── who works on it ──
  taken: (w) => claim(w),
  'taken by the counter': (w) => claim(w, {}, 'counter'),
  'taken over': async (w) => (await claim(w), claim(w, {}, 'manager')),
  'taken after it was cancelled': async (w) => (await cancel(w), claim(w)),
  'taken after it went home': async (w) => (await collected(w), claim(w)),
  'a servisan that is not there taken': (w) => claim(w, { ticketId: NOBODY }),
  assigned: (w) => assign(w),
  'assigned by a technician': (w) => assign(w, {}, 'technician'),
  'assigned to someone who does not repair': (w) =>
    assign(w, { technicianId: w.userOf('counter') }),
  'assigned after it was cancelled': async (w) => (await cancel(w), assign(w)),

  // ── the work ──
  started: (w) => start(w),
  'started with no photo': (w) => start(w, { beforePhotos: [] }),
  'started twice': (w) => twice(() => start(w)),
  'started on one someone else holds': async (w) => (await claim(w), start(w, {}, 'manager')),
  'started by the counter': (w) => start(w, {}, 'counter'),
  'started again after a wait with no new photo': async (w) => (
    await start(w),
    await pause(w),
    start(w, { beforePhotos: [] })
  ),
  'started again after it was repaired': async (w) => (await repaired(w), start(w)),
  'started after it was cancelled': async (w) => (await cancel(w), start(w)),
  'waiting for a part': async (w) => (await start(w), pause(w)),
  'waiting for a part before the work': (w) => pause(w),
  'waiting for a part on one someone else holds': async (w) => (
    await start(w),
    pause(w, {}, 'manager')
  ),
  'waiting for a part twice': async (w) => (await start(w), twice(() => pause(w))),
  'waiting for a part after it was repaired': async (w) => (await repaired(w), pause(w)),
  finished: (w) => repaired(w),
  'finished before it was started': (w) => finish(w),
  'finished while it waits for a part': async (w) => (await start(w), await pause(w), finish(w)),
  'finished by someone else': async (w) => (await start(w), finish(w, {}, 'manager')),
  'finished twice': async (w) => (await start(w), twice(() => finish(w))),
  'the start undone': async (w) => (await start(w), undo(w, { change: 'repair.work_started' })),
  'the finish undone': async (w) => (
    await repaired(w),
    undo(w, { change: 'repair.marked_repaired' })
  ),
  'the finish undone by someone else': async (w) => (
    await repaired(w),
    undo(w, { change: 'repair.marked_repaired' }, 'counter')
  ),
  'the start undone after it was finished': async (w) => (
    await repaired(w),
    undo(w, { change: 'repair.work_started' })
  ),
  'the taking undone': async (w) => (await claim(w), undo(w, { change: 'repair.ticket_claimed' })),

  // ── what it costs ──
  'the price raised': (w) => change(w),
  'the price raised by a technician': (w) => change(w, {}, 'technician'),
  'the price raised before the customer agreed': (w) => change(w, { customerAgreed: false }),
  'a discount by the counter': (w) => change(w, { kind: 'discount', amount: -10_000 }),
  'a discount by a manager': (w) => change(w, { kind: 'discount', amount: -10_000 }, 'manager'),
  'a discount by a manager above the limit': (w) =>
    change(w, { kind: 'discount', amount: -400_000 }, 'manager'),
  'a discount by an owner': (w) => change(w, { kind: 'discount', amount: -400_000 }, 'owner'),
  'a discount above the price': (w) => change(w, { kind: 'discount', amount: -900_000 }, 'owner'),
  'a discount that adds': (w) => change(w, { kind: 'discount', amount: 10_000 }, 'owner'),
  'a labour line that takes off': (w) => change(w, { amount: -10_000 }, 'owner'),
  'a price put right lower by the counter': (w) => putRight(w),
  'a price put right lower by a manager': (w) => putRight(w, {}, 'manager'),
  'a price put right to nothing by a manager': (w) => putRight(w, { amount: 0 }, 'manager'),
  'a price put right to nothing by an owner': (w) => putRight(w, { amount: 0 }, 'owner'),
  'a price put right by a technician': (w) => putRight(w, { amount: 900_000 }, 'technician'),
  'a price put right higher': (w) => putRight(w, { amount: 900_000, customerAgreed: true }),
  'a price put right higher without the customer': (w) => putRight(w, { amount: 900_000 }),
  'a price put right to the same': (w) => putRight(w, { amount: LABOUR.amount }),
  'a price put right from another amount': (w) => putRight(w, { was: 1_000 }, 'owner'),
  'a price put right twice': async (w) => (
    await putRight(w, {}, 'owner'),
    putRight(w, { amount: 900_000, customerAgreed: true })
  ),
  'a manager puts a price right after an owner took most of the limit': async (w) => (
    await change(w, { kind: 'discount', amount: -45_000 }, 'owner'),
    putRight(w, {}, 'manager')
  ),
  'a manager discounts after a price was put right lower': async (w) => (
    await putRight(w, {}, 'manager'),
    change(w, { kind: 'discount', amount: -45_000 }, 'manager')
  ),
  'a discount put right': async (w) => {
    const { lineId } = await change(w, { kind: 'discount', amount: -10_000 }, 'owner');
    return putRight(w, { lineId, was: -10_000, amount: 5_000, customerAgreed: true }, 'owner');
  },
  'a proposed price put right': async (w) => {
    const { lineId } = await propose(w);
    return putRight(w, { lineId, was: 50_000, amount: 40_000 }, 'owner');
  },
  'a price put right after it was cancelled': async (w) => (
    await cancel(w),
    putRight(w, {}, 'owner')
  ),
  'a price put right after it went home': async (w) => (
    await collected(w),
    putRight(w, {}, 'owner')
  ),
  'a price put right below its bill': async (w) => (
    await collected(w),
    await takeBack(w),
    putRight(w, {}, 'owner')
  ),
  'the price changed after it was cancelled': async (w) => (await cancel(w), change(w)),
  'the price changed after it went home': async (w) => (await collected(w), change(w)),
  'prices offered to pick from': async (w) => (await toCheck(w), choices(w)),
  'prices offered by a technician': async (w) => (await toCheck(w), choices(w, 'technician')),
  'prices offered on a priced servisan': (w) => choices(w),
  'prices offered twice': async (w) => (await toCheck(w), await choices(w), choices(w)),
  'one of the prices offered picked': async (w) => {
    await toCheck(w);
    await choices(w);
    return w.repair('counter').run('applyProposal', {
      ...(await offeredLine(w, 'Ganti layar (KW)')),
      customerAgreed: true,
    });
  },
  'a second price picked': async (w) => {
    await toCheck(w);
    await choices(w);
    const other = await offeredLine(w, 'Ganti layar (Original)');
    const picked = await offeredLine(w, 'Ganti layar (KW)');
    await w.repair('counter').run('applyProposal', { ...picked, customerAgreed: true });
    return w.repair('counter').run('applyProposal', { ...other, customerAgreed: true });
  },
  'a price while one is still to be picked': async (w) => (
    await toCheck(w),
    await choices(w),
    change(w)
  ),
  'the repairs changed while a price is still to be picked': async (w) => (
    await toCheck(w),
    await choices(w),
    types(w)
  ),
  'a price proposed while one is still to be picked': async (w) => (
    await toCheck(w),
    await choices(w),
    propose(w)
  ),
  'every price offered declined': async (w) => {
    await toCheck(w);
    await choices(w);
    return w.repair('counter').run('declineProposal', await offeredLine(w, 'Ganti layar (KW)'));
  },
  'a price proposed': (w) => propose(w),
  'a price proposed by the counter': (w) => propose(w, {}, 'counter'),
  'a discount proposed': (w) => propose(w, { kind: 'discount', amount: -10_000 }),
  'a proposal agreed': async (w) => {
    const { lineId } = await propose(w);
    return w.repair('counter').run('applyProposal', {
      ticketId: w.ticketId,
      lineId,
      customerAgreed: true,
    });
  },
  'a proposal agreed at another price': async (w) => {
    const { lineId } = await propose(w);
    return w.repair('counter').run('applyProposal', {
      ticketId: w.ticketId,
      lineId,
      customerAgreed: true,
      amount: 30_000,
    });
  },
  'a proposal agreed twice': async (w) => {
    const { lineId } = await propose(w);
    return twice(() =>
      w.repair('counter').run('applyProposal', {
        ticketId: w.ticketId,
        lineId,
        customerAgreed: true,
      }),
    );
  },
  'a proposal declined': async (w) => {
    const { lineId } = await propose(w);
    return w.repair('counter').run('declineProposal', { ticketId: w.ticketId, lineId });
  },
  'a proposal declined after it was agreed': async (w) => {
    const { lineId } = await propose(w);
    const counter = w.repair('counter');
    await counter.run('applyProposal', { ticketId: w.ticketId, lineId, customerAgreed: true });
    return counter.run('declineProposal', { ticketId: w.ticketId, lineId });
  },
  'a proposal that is not there declined': (w) =>
    w.repair('counter').run('declineProposal', { ticketId: w.ticketId, lineId: NOBODY }),
  'other repair types': (w) => types(w),
  'the same repair types': (w) =>
    types(w, { repairTypes: ['screen'], grades: { screen: 'original' } }),
  'other repair types with no grade': (w) => types(w, { grades: {} }),
  'other repair types after it was cancelled': async (w) => (await cancel(w), types(w)),
  'an unlock picked with no video': (w) => types(w, { repairTypes: ['unlock'], grades: {} }),

  // ── its DP ──
  'a DP': (w) => downPayment(w),
  'a DP by a technician': (w) => downPayment(w, {}, 'technician'),
  'a DP above the price': (w) => downPayment(w, { amount: 900_000 }),
  'two DP above the price together': (w) => twice(() => downPayment(w, { amount: 500_000 })),
  'a DP through an account that is not there': (w) =>
    downPayment(w, { account: `account:${NOBODY}` }),
  'a DP after it was cancelled': async (w) => (await cancel(w), downPayment(w)),
  'a DP corrected': async (w) => (await downPayment(w), correctDownPayment(w)),
  'a DP corrected by the counter': async (w) => (
    await downPayment(w),
    correctDownPayment(w, {}, 'counter')
  ),
  'a DP corrected above the price': async (w) => (
    await downPayment(w),
    correctDownPayment(w, { amount: 900_000 })
  ),
  'a DP that was never taken corrected': (w) => correctDownPayment(w),

  // ── beyond repair ──
  'given up on': async (w) => (await start(w), giveUp(w)),
  'given up on while waiting for a part': async (w) => (await start(w), await pause(w), giveUp(w)),
  'given up on before it was started': (w) => giveUp(w),
  'given up on by the counter': async (w) => (await start(w), giveUp(w, {}, 'counter')),
  'given up on twice': async (w) => (await start(w), twice(() => giveUp(w))),
  'given up on, then opened again': async (w) => (await start(w), await giveUp(w), reopen(w)),
  'given up on, then its fee changed': async (w) => (await start(w), await giveUp(w), cancelFee(w)),

  // ── repaired elsewhere ──
  'sent out': (w) => sendOut(w),
  'sent out by a technician who takes it': (w) => sendOut(w, { takes: true }, 'technician'),
  'sent out by a technician who does not hold it': async (w) => (
    await claim(w, {}, 'owner'),
    sendOut(w, {}, 'technician')
  ),
  'sent out twice': (w) => twice(() => sendOut(w)),
  'sent out once repaired': async (w) => (await repaired(w), sendOut(w)),
  'sent out, then finished': async (w) => (await start(w), await sendOut(w), finish(w)),
  'sent out, then cancelled': async (w) => (await sendOut(w), cancel(w)),
  'sent out, then lost': async (w) => (await sendOut(w), lose(w)),
  'sent out, then back': async (w) => (await sendOut(w), comeBack(w, {}, 'technician')),
  'sent out, back, then finished': async (w) => (await sendOut(w), await comeBack(w), finish(w)),
  'back though it was here': (w) => comeBack(w),
  'sent out, back at a price': async (w) => (await sendOut(w), comeBack(w, { price: 90_000 })),
  'sent to another store': (w) => sendOut(w, { toStoreId: NOBODY }),
  'sent to this very store': (w) => sendOut(w, { toStoreId: w.storeId }),
  // What the other store charges is its own to say: a price typed here is not kept.
  'back from another store at a price': async (w) => (
    await sendOut(w, { toStoreId: NOBODY }),
    comeBack(w, { price: 90_000 })
  ),
  'back from another store, then priced': async (w) => (
    await sendOut(w, { toStoreId: NOBODY }),
    await comeBack(w),
    priceTrip(w)
  ),
  'sent to another store, then lost': async (w) => (
    await sendOut(w, { toStoreId: NOBODY }),
    lose(w)
  ),
  'taken in for another store that sent nothing': (w) =>
    open(w, { storeJob: { id: NOBODY, fromStoreId: NOBODY } }),
  'back, then priced': async (w) => (await sendOut(w), await comeBack(w), priceTrip(w)),
  'back, priced by a technician who does not hold it': async (w) => (
    await claim(w, {}, 'owner'),
    await sendOut(w),
    await comeBack(w),
    priceTrip(w, {}, 'technician')
  ),
  'priced though it never went out': (w) => priceTrip(w),

  // ── a cancel ──
  cancelled: (w) => cancel(w),
  'cancelled by the counter': (w) => cancel(w, {}, 'counter'),
  'cancelled by a manager': (w) => cancel(w, {}, 'manager'),
  'cancelled at no fee by a manager': async (w) => (
    await start(w),
    cancel(w, { fee: 0 }, 'manager')
  ),
  'cancelled after the work began': async (w) => (await start(w), cancel(w)),
  'cancelled twice': (w) => twice(() => cancel(w)),
  'cancelled after it went home': async (w) => (await collected(w), cancel(w)),
  'the cancel fee changed': async (w) => (await cancel(w), cancelFee(w)),
  'the cancel fee changed to the same': async (w) => (
    await cancel(w, { fee: 10_000 }),
    cancelFee(w)
  ),
  'the cancel fee changed on one not cancelled': (w) => cancelFee(w),
  'the cancel fee raised by a manager': async (w) => (
    await cancel(w),
    cancelFee(w, { fee: 30_000 }, 'manager')
  ),
  'the cancel fee lowered to nothing by a manager': async (w) => (
    await start(w),
    await cancel(w),
    cancelFee(w, { fee: 0 }, 'manager')
  ),
  'the cancel fee lowered after it went home': async (w) => (
    await cancelledHome(w),
    cancelFee(w, { fee: 10_000 })
  ),
  'the cancel fee raised after it went home': async (w) => (
    await cancelledHome(w),
    cancelFee(w, { fee: 40_000 })
  ),
  'the cancel fee lowered, then raised, after it went home': async (w) => (
    await cancelledHome(w),
    await cancelFee(w, { fee: 10_000 }),
    cancelFee(w, { fee: 40_000 })
  ),
  'the cancel taken back by a manager': async (w) => (await cancel(w), reopen(w, {}, 'manager')),
  'the cancel taken back': async (w) => (await cancel(w), reopen(w)),
  'the cancel taken back by the counter': async (w) => (await cancel(w), reopen(w, {}, 'counter')),
  'the cancel taken back on one repaired before': async (w) => (
    await repaired(w),
    await cancel(w),
    reopen(w)
  ),
  'a cancel taken back that was never made': (w) => reopen(w),

  // ── going home ──
  'handed over': (w) => collected(w),
  'handed over by a technician': async (w) => (await repaired(w), give(w, {}, 'technician')),
  'handed over before it was finished': async (w) => (await start(w), give(w)),
  'handed over twice': async (w) => (await repaired(w), twice(() => give(w))),
  'handed over with a price undecided': async (w) => (await propose(w), await repaired(w), give(w)),
  'handed over with nothing said of its charger': async (w) => (
    await repaired(w),
    give(w, { checklist: [] })
  ),
  'handed over without its charger and no note': async (w) => (
    await repaired(w),
    give(w, { checklist: [{ ...CHARGER, kind: 'accessory', done: false }] })
  ),
  'handed over with a part of the bill unpaid': async (w) => (
    await repaired(w),
    give(w, { payments: [{ account: 'cash', amount: 100_000 }] })
  ),
  'handed over unpaid by an owner with a reason': async (w) => (
    await repaired(w),
    give(w, { payments: [], unpaidReason: 'Bayar besok' }, 'owner')
  ),
  'handed over unpaid by the counter with a reason': async (w) => (
    await repaired(w),
    give(w, { payments: [], unpaidReason: 'Bayar besok' })
  ),
  'handed over on bon by the counter': async (w) => (
    await repaired(w),
    await w
      .sales('owner')
      .run('setCustomerBonLimit', { customerId: w.customerId, bonLimit: PRICE }),
    give(w, { payments: [], unpaidReason: 'Masuk bon' })
  ),
  'handed over past the bon limit by the counter': async (w) => (
    await repaired(w),
    await w
      .sales('owner')
      .run('setCustomerBonLimit', { customerId: w.customerId, bonLimit: PRICE - 1 }),
    give(w, { payments: [], unpaidReason: 'Masuk bon' })
  ),
  'handed over for more than the bill': async (w) => (
    await repaired(w),
    give(w, { payments: [{ account: 'cash', amount: 800_000 }] })
  ),
  'handed over with its DP counted': async (w) => (
    await downPayment(w),
    await repaired(w),
    give(w, { payments: [{ account: 'cash', amount: PRICE - 100_000 }] })
  ),
  'handed over cancelled, its DP given back': async (w) => (
    await downPayment(w),
    await cancel(w, { fee: 0 }),
    give(w, { payments: [] })
  ),
  'handed over cancelled, for its fee': async (w) => (
    await cancel(w, { fee: 25_000 }),
    give(w, { payments: [{ account: 'cash', amount: 25_000 }] })
  ),
  'the handover taken back': async (w) => (await collected(w), takeBack(w)),
  'the handover taken back by the counter': async (w) => (
    await collected(w),
    takeBack(w, {}, 'counter')
  ),
  'a handover taken back that never was': (w) => takeBack(w),
  'the handover taken back by a manager': async (w) => (
    await collected(w),
    takeBack(w, {}, 'manager')
  ),
  'handed over again, paid already': async (w) => (
    await collected(w),
    await takeBack(w),
    give(w, { payments: [] })
  ),
  'handed over again, paid twice': async (w) => (await collected(w), await takeBack(w), give(w)),
  'handed over again at a higher price': async (w) => (
    await collected(w),
    await takeBack(w),
    await change(w),
    give(w, { payments: [{ account: 'cash', amount: 50_000 }] })
  ),
  'handed over again at a higher price, unpaid': async (w) => (
    await collected(w),
    await takeBack(w),
    await change(w),
    give(w, { payments: [] })
  ),
  'a discount after its handover was taken back': async (w) => (
    await collected(w),
    await takeBack(w),
    change(w, { kind: 'discount', amount: -10_000 }, 'owner')
  ),
  'handed over unpaid by a manager with a reason': async (w) => (
    await repaired(w),
    give(w, { payments: [], unpaidReason: 'Bayar besok' }, 'manager')
  ),
  'handed over free by the counter': async (w) => (
    await collected(w),
    await sendHome(w, await claimOn(w), 'counter')
  ),
  'handed over free by an owner': async (w) => (
    await collected(w),
    await sendHome(w, await claimOn(w), 'owner')
  ),
  'cancelled after its handover was taken back': async (w) => (
    await collected(w),
    await takeBack(w),
    cancel(w)
  ),
  'let go before it waited long enough': async (w) => (await repaired(w), release(w)),
  'let go before it was finished': (w) => release(w),
  'given to the shop by its customer': async (w) => (
    await repaired(w),
    release(w, { signature: photo(w) })
  ),
  'given to the shop before it was finished': (w) => release(w, { signature: photo(w) }),
  lost: (w) => lose(w),
  'lost, said by the counter': (w) => lose(w, {}, 'counter'),
  'lost after it went home': async (w) => (await collected(w), lose(w)),
  'taken after it was lost': async (w) => (await lose(w), claim(w)),
  'the price changed after it was lost': async (w) => (await lose(w), change(w)),

  // ── a warranty claim ──
  'a claim': async (w) => (await collected(w), claimOn(w)),
  'a claim on one still here': (w) => claimOn(w),
  'a second claim while one is here': async (w) => (await collected(w), twice(() => claimOn(w))),
  'a claim on another phone': async (w) => (
    await collected(w),
    claimOn(w, { device: { brand: 'Oppo', model: 'A57', color: '', imei: '356789104455678' } })
  ),
  'a claim by another customer': async (w) => (
    await collected(w),
    claimOn(w, { customer: { name: 'Orang Lain', phone: '0812-1111-2222' } })
  ),
  'a claim with a price by the counter': async (w) => (
    await collected(w),
    claimOn(w, { quoteLines: [LABOUR] })
  ),
  'a claim with repair types': async (w) => (
    await collected(w),
    claimOn(w, { repairTypes: ['screen'], grades: { screen: 'original' } })
  ),
  'the handover taken back after a claim': async (w) => (
    await collected(w),
    await claimOn(w),
    takeBack(w)
  ),

  'a claim finished with no reason': (w) => claimInWork(w, (on) => finish(on)),
  'a claim finished with its reason': (w) =>
    claimInWork(w, (on) => finish(on, { claimReason: WORKMANSHIP })),
  'a claim blamed on a part never taken': (w) =>
    claimInWork(w, (on) =>
      finish(on, { claimReason: { reason: 'part', part: { itemId: NOBODY, name: 'LCD' } } }),
    ),
  'an ordinary servisan finished with a claim’s reason': async (w) => (
    await start(w),
    finish(w, { claimReason: WORKMANSHIP })
  ),
  'a claim’s reason changed': (w) =>
    claimInWork(
      w,
      async (on) => (await finish(on, { claimReason: WORKMANSHIP }), changeReason(on)),
    ),
  'a claim’s reason changed by a technician': (w) =>
    claimInWork(
      w,
      async (on) => (
        await finish(on, { claimReason: WORKMANSHIP }),
        changeReason(on, {}, 'technician')
      ),
    ),
  'a claim’s reason changed before it is finished': (w) => claimInWork(w, (on) => changeReason(on)),
  'a reason changed on an ordinary servisan': async (w) => (await collected(w), changeReason(w)),

  // ── its details ──
  'the complaint corrected': (w) => correct(w, { complaint: 'Layar hitam' }),
  'nothing corrected': (w) => correct(w, { complaint: 'Layar retak' }),
  'the phone corrected': (w) =>
    correct(w, { device: { brand: 'Samsung', model: 'Galaxy A15', color: 'Hitam', imei: null } }),
  'details corrected by a technician': (w) =>
    correct(w, { complaint: 'Layar hitam' }, 'technician'),
  'details corrected after it went home': async (w) => (
    await collected(w),
    correct(w, { complaint: 'Layar hitam' })
  ),
  'details corrected after it was cancelled': async (w) => (
    await cancel(w),
    correct(w, { complaint: 'Layar hitam' })
  ),
  'the phone corrected after a handover taken back': async (w) => (
    await collected(w),
    await takeBack(w),
    correct(w, { device: { brand: 'Samsung', model: 'Galaxy A15', color: 'Hitam', imei: null } })
  ),
  'moved to a customer who is not there': (w) => correct(w, { customer: { customerId: NOBODY } }),

  // ── around it ──
  'the promised day unknown': async (w) => (
    await moveReady(w, { estimatedReadyAt: 1_900_000_000_000 }),
    await moveReady(w)
  ),
  'the promised day moved twice to the same': (w) =>
    twice(() => moveReady(w, { estimatedReadyAt: 1_900_000_000_000 })),
  'the promised day moved by a technician': (w) =>
    moveReady(w, { estimatedReadyAt: 1_900_000_000_000 }, 'technician'),
  'the promised day of a finished one': async (w) => (
    await repaired(w),
    await moveReady(w, { estimatedReadyAt: 1_900_000_000_000 })
  ),
  'a note': (w) => note(w),
  'a note by the counter': (w) => note(w, {}, 'counter'),
  'a note on one already home': async (w) => (await collected(w), await note(w)),
  'a call nobody answered': (w) => call(w),
  'a call about one already home': async (w) => (await collected(w), await call(w)),
  'something the shop broke': (w) => broke(w),
  'something the shop broke, by an accountant': (w) => broke(w, {}, 'accountant'),
  'the same thing broken twice': (w) => twice(() => broke(w)),
  'its cost filled in': async (w) => (
    await broke(w),
    await broke(w, { damage: { what: 'Kabel layar putus', cost: 150_000 } }, 'counter')
  ),
  'what the shop broke taken away': async (w) => (await broke(w), await broke(w, { damage: null })),
  'something the shop broke on one already home': async (w) => (await collected(w), await broke(w)),
  'risks agreed': (w) => agree(w),
  'risks agreed with a technician': (w) => agree(w, {}, 'technician'),
  'the same risks agreed again': (w) => twice(() => agree(w)),
  'risks taken away': async (w) => (
    await agree(w),
    await agree(w, { agreed: { risks: [], other: '', dataErase: null } })
  ),
  'risks agreed on a finished one': async (w) => (await repaired(w), await agree(w)),
  'taken in with risks agreed': (w) =>
    open(w, {
      device: OTHER_PHONE,
      agreedRisks: { risks: ['water'], other: 'Baut aus', dataErase: true },
    }),
  'another number': (w) => other(w),
  'the same other number again': (w) => twice(() => other(w)),
  'handed over to someone else': async (w) => (
    await repaired(w),
    await give(w, { collectedBy: 'Maria' })
  ),
  'the customer waits': (w) => waits(w),
  'the customer waits twice': (w) => twice(() => waits(w)),
  'the customer waits for one already finished': async (w) => (await repaired(w), waits(w)),
  'a reminder to collect': async (w) => (await repaired(w), remind(w, { about: 'pickup' })),
  'a reminder to collect one not finished': (w) => remind(w, { about: 'pickup' }),
  'a review asked': async (w) => (await collected(w), remind(w, { about: 'review' })),
  'a review asked twice': async (w) => (
    await collected(w),
    twice(() => remind(w, { about: 'review' }))
  ),
  'a review asked before it went home': (w) => remind(w, { about: 'review' }),
  'a check-in twice': async (w) => (
    await collected(w),
    twice(() => remind(w, { about: 'checkIn' }))
  ),
  'the intake slip printed': (w) => slip(w, { slip: 'intake' }),
  'the handover slip printed before it was finished': (w) => slip(w, { slip: 'handover' }),
  'the slip printed after it went home': async (w) => (
    await collected(w),
    slip(w, { slip: 'handover' })
  ),
  'the shelf checked, one missing': (w) =>
    w.repair('counter').run('checkPhones', { found: [], missing: [w.ticketId], shelf: true }),
  'the shelf checked for nothing': (w) =>
    w.repair('counter').run('checkPhones', { found: [], missing: [], shelf: true }),
  'one phone both found and missing': (w) =>
    w
      .repair('counter')
      .run('checkPhones', { found: [w.ticketId], missing: [w.ticketId], shelf: false }),
  'a phone that is not there checked': (w) =>
    w.repair('counter').run('checkPhones', { found: [NOBODY], missing: [], shelf: false }),
  'a phone that went home checked': async (w) => (
    await collected(w),
    w.repair('counter').run('checkPhones', { found: [w.ticketId], missing: [], shelf: false })
  ),

  // ── customers ──
  'a customer added at the till, then a phone of theirs': async (w) => {
    const typed = { name: 'Dari Kasir', phone: '081377778888' };
    const added = await w.sales('counter').run('addSaleCustomer', typed);
    const { customerId } = await open(w, { device: OTHER_PHONE, customer: typed });
    return new Told(customerId === added.customerId);
  },
  'a phone of a customer picked who was added at the till': async (w) => {
    const typed = { name: 'Dari Kasir', phone: '081377778888' };
    const { customerId } = await w.sales('counter').run('addSaleCustomer', typed);
    await open(w, { device: OTHER_PHONE, customer: { customerId } });
    const { rows } = await w.repair('counter').query('searchCustomers', { text: 'Dari Kasir' });
    return new Told(rows.map((row) => [row.name, row.phone, row.joined]));
  },
  'a customer added at the till renamed': async (w) => {
    const typed = { name: 'Dari Kasir', phone: '081377778888' };
    const { customerId } = await w.sales('counter').run('addSaleCustomer', typed);
    await w
      .repair('owner')
      .run('editCustomer', { customerId, name: 'Kasir Baru', phone: '081377779999' });
    const { rows } = await w.sales('counter').query('saleCustomers', { text: 'Kasir Baru' });
    return new Told(rows.map((row) => [row.name, row.phone]));
  },
  'a joined customer looked for': (w) =>
    joined(w, async () => {
      const { rows } = await w.repair('counter').query('searchCustomers', { text: 'Orang Lain' });
      return new Told(
        rows.map((row) => [row.name, row.joined.map((one: { name: string }) => one.name)]),
      );
    }),
  'a customer renamed': (w) =>
    w.repair('owner').run('editCustomer', {
      customerId: w.customerId,
      name: 'Uji Coba Dua',
      phone: null,
    }),
  'a customer renamed by the counter': (w) =>
    w.repair('counter').run('editCustomer', {
      customerId: w.customerId,
      name: 'Uji Coba Dua',
      phone: null,
    }),
  'a customer renamed to the same': (w) =>
    w.repair('owner').run('editCustomer', {
      customerId: w.customerId,
      name: 'Uji Coba',
      phone: '0812-9900-1122',
    }),
  'a customer who is not there renamed': (w) =>
    w.repair('owner').run('editCustomer', { customerId: NOBODY, name: 'Siapa', phone: null }),
  'a customer of two servisan renamed from one': async (w) => (
    await secondPhone(w),
    correct(w, { customer: { name: 'Uji Coba Tiga', phone: '0812-9900-1122' } })
  ),
  'a customer of two servisan spelled another way from one': async (w) => (
    await secondPhone(w),
    correct(w, { customer: { name: 'UJI COBA', phone: '0812-9900-1122' } })
  ),
  'a servisan moved to a customer typed as another': async (w) => (
    await open(w, {
      device: OTHER_PHONE,
      customer: { name: 'Orang Lain', phone: '0812-1111-2222' },
    }),
    correct(w, { customer: { name: 'orang lain', phone: '+62 812 1111 2222' } })
  ),
  'a customer renamed from their only servisan': (w) =>
    correct(w, { customer: { name: 'Uji Coba Tiga', phone: '0812-9900-1122' } }),
  'a customer joined to another': (w) => joined(w),
  'a customer joined twice': (w) => joined(w, (join) => join()),
  'a joined customer separated': (w) =>
    joined(w, (_join, customerId) => w.repair('owner').run('separateCustomer', { customerId })),
  'a customer others were joined to joined to one more': (w) =>
    joined(w, async () => {
      const third = await open(w, { customer: { name: 'Orang Ketiga', phone: '0812-3333-4444' } });
      return w
        .repair('owner')
        .run('joinCustomers', { customerId: w.customerId, into: third.customerId });
    }),
  'a customer joined to themselves': (w) =>
    w.repair('owner').run('joinCustomers', { customerId: w.customerId, into: w.customerId }),
  'a customer joined to one who is not there': (w) =>
    w.repair('owner').run('joinCustomers', { customerId: w.customerId, into: NOBODY }),
  'a customer never joined separated': (w) =>
    w.repair('owner').run('separateCustomer', { customerId: w.customerId }),

  'a customer noted by a technician': (w) =>
    w.repair('technician').run('noteCustomer', { customerId: w.customerId, note: 'Suka menawar' }),
  'a customer noted': (w) =>
    w.repair('counter').run('noteCustomer', { customerId: w.customerId, note: 'Suka menawar' }),
  'a customer noted the same twice': async (w) => {
    const input = { customerId: w.customerId, note: 'Suka menawar' };
    await w.repair('counter').run('noteCustomer', input);
    return w.repair('counter').run('noteCustomer', input);
  },
  'nobody noted': (w) =>
    w.repair('counter').run('noteCustomer', { customerId: NOBODY, note: 'Suka menawar' }),

  // ── the price list ──
  'a price saved': async (w) => (await priced(w), pricesNow(w)),
  'a price saved by a manager': (w) => priced(w, {}, 'manager'),
  'a price for a repair never on the list': (w) => priced(w, { repairType: NOBODY }),
  'a price for a grade never on the list': (w) => priced(w, { grade: NOBODY }),
  'a price for a repair since taken off the list': async (w) => {
    await relist(w, 'repairTypes', [{ ...NAMED, warrantyDays: 7, needsVideo: false }]);
    await priced(w);
    return pricesNow(w);
  },
  'a price for a repair the owner added, then took off': async (w) => {
    const list = async () =>
      (await w.repair('owner').query('intakeOptionSettings', {})).rows[0].lists.repairTypes;
    const before = await list();
    await relist(w, 'repairTypes', [...before, { ...NAMED, warrantyDays: 7, needsVideo: false }]);
    const { id: repairType } = (await list()).at(-1);
    await relist(w, 'repairTypes', before);
    await priced(w, { repairType, grade: null });
    return new Told((await w.repair('owner').query('priceList', { repairType })).rows.length);
  },
  'a price that is not there changed': (w) => priced(w, { priceId: NOBODY }),
  'a price changed': async (w) => {
    await priced(w, { priceId: await priced(w), amount: 950_000 });
    return pricesNow(w);
  },
  'a price taken off': async (w) => {
    await w.repair('owner').run('removePrices', { priceIds: [await priced(w)] });
    return pricesNow(w);
  },
  'a price taken off twice': async (w) => {
    const priceIds = [await priced(w)];
    return twice(() => w.repair('owner').run('removePrices', { priceIds }));
  },
  'a price taken off by a manager': async (w) =>
    w.repair('manager').run('removePrices', { priceIds: [await priced(w)] }),
  'a price taken off, then changed': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('removePrices', { priceIds: [priceId] });
    await priced(w, { priceId });
    return pricesNow(w);
  },
  "the store's own price": async (w) => {
    const prices = [{ priceId: await priced(w), amount: 990_000 }];
    await w.repair('storeOwner').run('setStorePrices', { prices });
    return pricesNow(w);
  },
  "the store's own price given twice at once": async (w) => {
    const priceId = await priced(w);
    const prices = [990_000, 970_000].map((amount) => ({ priceId, amount }));
    await w.repair('owner').run('setStorePrices', { prices });
    return pricesNow(w);
  },
  "the store's own price taken back": async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('setStorePrices', { prices: [{ priceId, amount: 990_000 }] });
    await w.repair('owner').run('setStorePrices', { prices: [{ priceId, amount: null }] });
    return pricesNow(w);
  },
  "the store's own price by the counter": async (w) =>
    w.repair('counter').run('setStorePrices', {
      prices: [{ priceId: await priced(w), amount: 990_000 }],
    }),
  "the store's own price for a row that is not there": (w) =>
    w.repair('owner').run('setStorePrices', { prices: [{ priceId: NOBODY, amount: 990_000 }] }),
  "the store's own price for a row taken off": async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('removePrices', { priceIds: [priceId] });
    return w.repair('owner').run('setStorePrices', { prices: [{ priceId, amount: 990_000 }] });
  },
  'the margin set': (w) => setting(w, ['setPriceMargin', { percent: 40 }], 'priceMargin'),
  'the margin no longer kept': (w) =>
    setting(w, ['setPriceMargin', { percent: null }], 'priceMargin'),
  'the margin set by a manager': (w) =>
    setting(w, ['setPriceMargin', { percent: 40 }], 'priceMargin', 'manager'),
  'a cost kept': async (w) =>
    w.repair('owner').run('keepPriceCost', { priceId: await priced(w), cost: 500_000 }),
  'a cost kept for a row that is not there': (w) =>
    w.repair('owner').run('keepPriceCost', { priceId: NOBODY, cost: 500_000 }),
  'a cost kept for a row taken off': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('removePrices', { priceIds: [priceId] });
    return w.repair('owner').run('keepPriceCost', { priceId, cost: 500_000 });
  },
  'a cost kept by the counter': async (w) =>
    w.repair('counter').run('keepPriceCost', { priceId: await priced(w), cost: 500_000 }),
  'a part named for a price': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('setPricePart', { priceId, itemId: await part(w) });
    return partNow(w, priceId);
  },
  'a part named for a price, then none': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('setPricePart', { priceId, itemId: await part(w) });
    await w.repair('owner').run('setPricePart', { priceId, itemId: null });
    return partNow(w, priceId);
  },
  'a part named for a price, then no longer kept': async (w) => {
    const priceId = await priced(w);
    const itemId = await part(w);
    await w.repair('owner').run('setPricePart', { priceId, itemId });
    await takenOff(w, itemId);
    return partNow(w, priceId);
  },
  'a part named for a price since taken off': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('setPricePart', { priceId, itemId: await part(w) });
    await w.repair('owner').run('removePrices', { priceIds: [priceId] });
    return partNow(w, priceId);
  },
  'a part looked for by name': async (w) => {
    const priceId = await priced(w);
    await part(w);
    const { rows } = await w
      .repair('owner')
      .query('pricePartChoices', { priceId, text: 'LCD Uji 57' });
    return new Told(rows.map((row) => [row.name, row.cost]));
  },
  'a price below the margin over its part': async (w) => {
    const priceId = await costly(w);
    return marginNow(w, priceId);
  },
  'a price below the margin over a part never bought': async (w) => {
    const priceId = await priced(w);
    await w.repair('owner').run('setPriceMargin', { percent: 30 });
    await w.repair('owner').run('setPricePart', { priceId, itemId: await part(w) });
    return marginNow(w, priceId);
  },
  'a price below the margin, kept': async (w) => {
    const priceId = await costly(w);
    await w.repair('owner').run('keepPriceCost', { priceId, cost: 800_000 });
    return marginNow(w, priceId);
  },
  'a price below the margin, kept, then its part named again': async (w) => {
    const priceId = await costly(w);
    await w.repair('owner').run('keepPriceCost', { priceId, cost: 800_000 });
    await w.repair('owner').run('setPricePart', { priceId, itemId: await bought(w) });
    return marginNow(w, priceId);
  },
  'a part that is not there named for a price': async (w) =>
    w.repair('owner').run('setPricePart', { priceId: await priced(w), itemId: NOBODY }),
  'a part no longer kept named for a price': async (w) =>
    w
      .repair('owner')
      .run('setPricePart', { priceId: await priced(w), itemId: await part(w, true) }),
  'a part named for a price that is not there': async (w) =>
    w.repair('owner').run('setPricePart', { priceId: NOBODY, itemId: await part(w) }),
  'a part named for a price by a manager': async (w) =>
    w.repair('manager').run('setPricePart', { priceId: await priced(w), itemId: await part(w) }),

  // ── the store's settings ──
  'a list changed': async (w) => {
    await relist(w, 'accessories', [NAMED, ...CHARGER_ONLY]);
    return listNow(w, 'accessories');
  },
  'a list changed twice to the same': (w) => twice(() => relist(w, 'accessories', CHARGER_ONLY)),
  'a list with one name twice': (w) => relist(w, 'accessories', [NAMED, NAMED]),
  'a list left with nothing': (w) => relist(w, 'accessories', []),
  'the photo angles left with nothing': (w) => relist(w, 'photoAngles', []),
  'a list changed by a manager': (w) => relist(w, 'accessories', CHARGER_ONLY, 'manager'),
  "a list changed by the store's owner": (w) =>
    relist(w, 'accessories', CHARGER_ONLY, 'storeOwner'),
  'two items hidden, one of them not there': async (w) => {
    await hide(w, 'accessories', ['case', NOBODY, 'charger']);
    return listNow(w, 'accessories');
  },
  'an item hidden twice': (w) => twice(() => hide(w, 'accessories', ['charger'])),
  'an item hidden, then taken off the list': async (w) => {
    await hide(w, 'accessories', ['charger', 'case']);
    await relist(w, 'accessories', CHARGER_ONLY);
    return listNow(w, 'accessories');
  },
  'every photo angle hidden': (w) =>
    hide(w, 'photoAngles', ['front', 'back', 'left', 'right', 'top', 'bottom']),
  'an item hidden by a manager': (w) => hide(w, 'accessories', ['charger'], 'manager'),
  'an item hidden by the counter': (w) => hide(w, 'accessories', ['charger'], 'counter'),
  'a phone taken in with a hidden repair': async (w) => {
    await hide(w, 'repairTypes', ['screen']);
    return open(w, { device: OTHER_PHONE });
  },
  'the store hours set': async (w) => {
    await w.repair('owner').run('setStoreHours', { week: SUNDAYS_CLOSED });
    const { weeks, closures } = (await w.repair('owner').query('storeHours', {}))
      .rows[0] as StoreHoursRecord;
    // When it was set is each store's own moment.
    return new Told([
      weeks.map((set) => set.week),
      closures.map((one) => ({ ...one, addedAt: 0 })),
    ]);
  },
  'the store hours set by the counter': (w) =>
    w.repair('counter').run('setStoreHours', { week: SUNDAYS_CLOSED }),
  'closed dates taken away twice': async (w) => {
    const owner = w.repair('owner');
    const day = storeDayOf(w.now() + 3 * 86_400_000);
    const { closureId } = (await owner.run('addStoreClosure', {
      fromDay: day,
      toDay: day,
      note: 'Hari raya',
    })) as { closureId: string };
    await owner.run('cancelStoreClosure', { closureId });
    return owner.run('cancelStoreClosure', { closureId });
  },
  'the late days set': (w) => setting(w, ['setLateDays', { days: 9 }], 'lateDays'),
  'the late days set twice': (w) => twice(() => w.repair('owner').run('setLateDays', { days: 9 })),
  'the late days set by the counter': (w) =>
    setting(w, ['setLateDays', { days: 9 }], 'lateDays', 'counter'),
  'the uncollected days set': (w) =>
    setting(w, ['setUncollectedDays', { days: 21 }], 'uncollectedDays'),
  'the uncollected days set twice': (w) =>
    twice(() => w.repair('owner').run('setUncollectedDays', { days: 21 })),
  'the uncollected days set by the counter': (w) =>
    setting(w, ['setUncollectedDays', { days: 21 }], 'uncollectedDays', 'counter'),
  'the automatic messages set': (w) =>
    setting(w, ['setStoreMessages', { sends: true, monthlyLimit: 50_000 }], 'storeMessages'),
  'the automatic messages set twice': (w) =>
    twice(() => w.repair('owner').run('setStoreMessages', { sends: true, monthlyLimit: 50_000 })),
  'the automatic messages set by a manager': (w) =>
    setting(
      w,
      ['setStoreMessages', { sends: true, monthlyLimit: 50_000 }],
      'storeMessages',
      'manager',
    ),
  'the reminders set': (w) => setting(w, ['setReminderSettings', REMINDERS], 'reminderSettings'),
  'the reminders set twice': (w) =>
    twice(() => w.repair('owner').run('setReminderSettings', REMINDERS)),
  'the reminders set by the counter': (w) =>
    setting(w, ['setReminderSettings', REMINDERS], 'reminderSettings', 'counter'),
  'the print settings set': (w) => setting(w, ['setPrintSettings', PRINT], 'printSettings'),
  'the print settings set twice': (w) =>
    twice(() => w.repair('owner').run('setPrintSettings', PRINT)),
  'the print settings set by the counter': (w) =>
    setting(w, ['setPrintSettings', PRINT], 'printSettings', 'counter'),
  "a technician's repairs set": async (w) => {
    const technicians = [{ userId: w.userOf('technician'), repairTypes: ['screen', 'battery'] }];
    await w.repair('owner').run('setTechnicianSkills', { technicians });
    const { rows } = await w.repair('owner').query('technicianSkills', {});
    return new Told(rows.map((row) => row.repairTypes));
  },
  "a technician's repairs set twice, in another order": async (w) => {
    const userId = w.userOf('technician');
    const set = (repairTypes: readonly string[]) =>
      w.repair('owner').run('setTechnicianSkills', { technicians: [{ userId, repairTypes }] });
    await set(['screen', 'battery']);
    return set(['battery', 'screen']);
  },
  "a technician's repairs set by the counter": (w) =>
    w.repair('counter').run('setTechnicianSkills', {
      technicians: [{ userId: w.userOf('technician'), repairTypes: ['screen'] }],
    }),

  // ── messages to the customer ──
  'messages agreed': (w) =>
    w.repair('counter').run('setMessagesAgreed', { ticketId: w.ticketId, agreed: true }),
  'messages agreed twice': (w) =>
    twice(() =>
      w.repair('counter').run('setMessagesAgreed', { ticketId: w.ticketId, agreed: true }),
    ),
  'messages agreed once the phone went home': async (w) => {
    await collected(w);
    return w.repair('counter').run('setMessagesAgreed', { ticketId: w.ticketId, agreed: true });
  },
  'messages agreed on a servisan that is not there': (w) =>
    w.repair('counter').run('setMessagesAgreed', { ticketId: NOBODY, agreed: true }),
  'the customer asked about a price': async (w) => {
    await start(w);
    await propose(w);
    return w.repair('counter').run('recordPriceAsked', { ticketId: w.ticketId });
  },
  'the customer asked with no price waiting': (w) =>
    w.repair('counter').run('recordPriceAsked', { ticketId: w.ticketId }),
  'the customer asked about a price by a technician': async (w) => {
    await start(w);
    await propose(w);
    return w.repair('technician').run('recordPriceAsked', { ticketId: w.ticketId });
  },
  'the part grades checked': (w) =>
    w.repair('owner').run('markPartGradesChecked', { ticketId: w.ticketId }),
  'the part grades checked by the counter': (w) =>
    w.repair('counter').run('markPartGradesChecked', { ticketId: w.ticketId }),
  'the part grades checked on a servisan that is not there': (w) =>
    w.repair('owner').run('markPartGradesChecked', { ticketId: NOBODY }),

  // ── bookings ──
  'a booking moved to another hour once reminded': async (w) => {
    const { bookingId } = await book(w);
    await w.repair('counter').run('recordBookingReminder', { bookingId });
    await rebook(w, bookingId, { at: hourOn(w, 3) });
    return bookingNow(w, bookingId);
  },
  'a booking changed to the same': async (w) => rebook(w, (await book(w)).bookingId),
  'a booking moved to the past': async (w) =>
    rebook(w, (await book(w)).bookingId, { at: hourOn(w, -2) }),
  'a booking that is not there changed': (w) => rebook(w, NOBODY),
  'a cancelled booking changed': async (w) => {
    const { bookingId } = await book(w);
    await w.repair('counter').run('cancelBooking', { bookingId });
    return rebook(w, bookingId, { problem: 'Mati' });
  },
  'a part picked for a booking': async (w) => {
    const { bookingId } = await book(w);
    const needed = { itemId: await part(w), name: 'LCD Uji 57' };
    await w.repair('counter').run('setBookingPart', { bookingId, part: needed });
    return bookingNow(w, bookingId);
  },
  'a part picked for a booking, then another phone': async (w) => {
    const { bookingId } = await book(w);
    const needed = { itemId: await part(w), name: 'LCD Uji 57' };
    await w.repair('counter').run('setBookingPart', { bookingId, part: needed });
    await rebook(w, bookingId, { device: { brand: 'Oppo', model: 'A57' } });
    return bookingNow(w, bookingId);
  },
  'a part picked for a booking, then another problem': async (w) => {
    const { bookingId } = await book(w);
    const needed = { itemId: await part(w), name: 'LCD Uji 57' };
    await w.repair('counter').run('setBookingPart', { bookingId, part: needed });
    await rebook(w, bookingId, { problem: 'Mati' });
    return bookingNow(w, bookingId);
  },
  'a part that is not there picked for a booking': (w) =>
    onBooking(w, 'setBookingPart', { part: { itemId: NOBODY, name: 'LCD' } }),
  'a part no longer kept picked for a booking': async (w) =>
    onBooking(w, 'setBookingPart', { part: { itemId: await part(w, true), name: 'LCD Uji 57' } }),
  'a part picked for a cancelled booking': async (w) => {
    const { bookingId } = await book(w);
    await w.repair('counter').run('cancelBooking', { bookingId });
    return w.repair('counter').run('setBookingPart', { bookingId, part: null });
  },
  'another hour proposed for a booking the counter made': (w) =>
    onBooking(w, 'proposeBookingTime', { at: hourOn(w, 3) }),
  'a booking that is not there confirmed': (w) =>
    w.repair('counter').run('confirmBooking', { bookingId: NOBODY, at: hourOn(w, 2) }),
  'a cancelled booking reminded': async (w) => {
    const { bookingId } = await book(w);
    await w.repair('counter').run('cancelBooking', { bookingId });
    return w.repair('counter').run('recordBookingReminder', { bookingId });
  },
  'the booking page turned off': (w) =>
    setting(w, ['setBookingLink', { on: false }], 'bookingLink'),
  'the booking page turned on': async (w) => {
    const { code } = await w.repair('owner').run('setBookingLink', { on: true });
    const [link] = (await w.repair('owner').query('bookingLink', {})).rows;
    return new Told([typeof code, link.code === code]);
  },
  'the booking page turned on by the counter': (w) =>
    w.repair('counter').run('setBookingLink', { on: true }),
  'a booking': (w) => book(w),
  'a booking in the past': (w) => book(w, { at: hourOn(w, -2) }),
  'a booking cancelled': (w) => onBooking(w, 'cancelBooking'),
  'a booking agreed to already turned down': (w) =>
    onBooking(w, 'cancelBooking', { declines: true }),
  'a booking cancelled twice': async (w) => {
    const { bookingId } = await book(w);
    return twice(() => w.repair('counter').run('cancelBooking', { bookingId }));
  },
  'a booking reminded': (w) => onBooking(w, 'recordBookingReminder'),
  'a booking the counter made confirmed': (w) =>
    onBooking(w, 'confirmBooking', { at: hourOn(w, 2) }),
  'a booking that is not there cancelled': (w) =>
    w.repair('counter').run('cancelBooking', { bookingId: NOBODY }),
  'a booking that came in, refused, then taken in': async (w) => {
    const { bookingId } = await book(w);
    const refused = { bookingId, technicianId: w.userOf('counter') };
    await open(w, refused).catch(() => null);
    return open(w, { bookingId });
  },
  'a DP lowered after an owner settled a count': async (w) => {
    await downPayment(w);
    await settledCount(w);
    return correctDownPayment(w);
  },
  'a booking that came in': async (w) => {
    const { bookingId } = await book(w);
    return open(w, { bookingId });
  },
  'a cancelled booking that came in': async (w) => {
    const { bookingId } = await book(w);
    await w.repair('counter').run('cancelBooking', { bookingId });
    return open(w, { bookingId });
  },
};

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const { store } = await realStore(Object.keys(STEPS).indexOf(name) + 1);
  const real = await ending(await taken(noted(store)), step, read);
  expect(await ending(await taken(noted(await madeUpStore())), step, read)).toBe(real);
});

/** Commands no screen sends: intake, Jual and a servisan's details write a customer themselves. */
const NO_SCREEN = ['correctCustomerDetails', 'registerCustomer'];

test('every command of Servisan is done in both stores', () => {
  expect([...ran, ...NO_SCREEN].sort()).toEqual(Object.keys(repairModule.commands).sort());
});
