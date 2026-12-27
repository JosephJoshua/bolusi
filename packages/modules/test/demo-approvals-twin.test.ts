/**
 * The made-up store (Latihan and the previews) asks and answers on the real kinds, but reads what a
 * request comes to from its own servisan, Kas, sales and kasbon. Each step here is done in both
 * stores, by the same people: they refuse for the same reason, or both let it through, and what was
 * asked, who may answer it, and what it did end the same.
 */
import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeDayOf } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { approvalKinds } from '../src/index.js';
import enPayCatalog from '../src/pay/i18n/en.json' with { type: 'json' };
import idPayCatalog from '../src/pay/i18n/id.json' with { type: 'json' };
import { registerPayCatalog } from '../src/pay/i18n.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import { ending, madeUpStore, NOBODY, realStore, type TwinStore } from './support/twin-stores.js';

// A forgotten clock's request says the day's other clocks in words.
initI18n({ locale: 'id' });
registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });

type Fields = Readonly<Record<string, unknown>>;
type Step = (w: World) => Promise<unknown>;

interface World extends TwinStore {
  /** A Galaxy A14 taken in at Rp 750.000. */
  readonly ticketId: string;
  readonly document: { readonly kind: string; readonly id: string; readonly label: string };
  /** Ten on the shelf at Rp 35.000. */
  readonly glass: string;
  readonly bank: string;
  /** Every request made, oldest first. */
  readonly asked: string[];
}

const PRICE = 750_000;
const GLASS = 35_000;
const CART = '01920000-0000-7000-8000-00000000abcd';
const MOVE = '01920000-0000-7000-8000-00000000abce';
const REASON = { reason: 'Permintaan pelanggan' };

async function opened(store: TwinStore): Promise<World> {
  await store
    .repair('owner')
    .run('setCancelFees', { beforeWork: 10_000, afterWork: 100_000, unrepairable: 0 });
  const inventory = store.inventory('owner');
  const { categoryId } = await inventory.run('addCategory', {
    name: 'Uji',
    isPart: false,
    fields: [],
    nameFormat: 'Uji',
  });
  const { itemId: glass } = await inventory.run('addItem', {
    name: 'Kaca uji',
    code: null,
    fits: [],
    categoryId,
  });
  await store
    .inventory('storeOwner')
    .run('countStock', { counts: [{ itemId: glass, counted: 10 }] });
  await store.sales('owner').run('setPrices', {
    itemId: glass,
    prices: [{ categoryId: store.tenantId, price: GLASS }],
  });
  const bank = `account:${
    (await store.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }))
      .accountId as string
  }`;
  return { ...(await takenIn(store, PRICE)), glass, bank, asked: [] };
}

const PHONE = { brand: 'Samsung', model: 'Galaxy A14' };
/** One the made-up price list does not have yet. */
const UNLISTED = { brand: 'Oppo', model: 'A57' };

async function takenIn(store: TwinStore, amount: number, phone = PHONE) {
  const ref = store.receipt();
  const { ticketId, ticketNumber } = await store.repair('counter').run('openTicket', {
    customer: { name: 'Uji Coba', phone: '0812-9900-1122' },
    device: { ...phone, color: 'Hitam', imei: '356789104455660' },
    complaint: 'Layar retak',
    peripherals: [],
    quoteLines: [{ kind: 'labour', description: 'Pasang LCD', amount }],
    photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
      slot,
      label: null,
      ref,
    })),
    repairTypes: ['screen'],
    grades: { screen: 'original' },
  });
  return {
    ...store,
    ticketId: ticketId as string,
    document: { kind: 'repair.ticket', id: ticketId as string, label: ticketNumber as string },
  };
}

const OUTCOMES = ['received', 'in_repair', 'waiting_for_parts', 'repaired', 'cancelled'];
const LOCATIONS = ['in_store', 'returned', 'released', 'lost'];
const READERS: readonly DemoRepairRole[] = ['owner', 'manager', 'counter', 'technician'];

const moneyOf = async (w: World) =>
  (await w.money('owner').query('documentMoney', { kind: w.document.kind, id: w.document.id }))
    .rows[0];

async function read(w: World) {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const [drawer] = (await w.money('owner').query('cashDrawer', {})).rows;
  const money = await moneyOf(w);
  const [item] = (await w.inventory('owner').query('getItem', { itemId: w.glass })).rows;
  const seen: Record<string, number> = {};
  for (const role of READERS) {
    const port = w.approvals(role);
    seen[`${role} lists`] = (await port.query('approvalRequests', {})).rows.length;
    seen[`${role} asked`] = (await port.query('approvalRequests', { mine: true })).rows.length;
  }
  return {
    outcome: OUTCOMES.indexOf(ticket.outcome),
    location: LOCATIONS.indexOf(ticket.location),
    price: ticket.quoteTotal,
    proposals: ticket.pendingProposals,
    fee: ticket.cancelFee ?? 0,
    owed: money?.balance ?? 0,
    cash: drawer.expected,
    shelf: item.onHand,
    ...seen,
  };
}

/** What each person reads of the requests a step made, once it ended. */
async function requests(w: World): Promise<string> {
  const rows = [];
  for (const requestId of w.asked) {
    for (const role of READERS) {
      const [row] = await w
        .approvals(role)
        .query('approvalRequest', { requestId })
        .then(
          (result) => result.rows,
          (error: unknown) => {
            if (!(error instanceof DomainError) || error.code !== 'ENTITY_NOT_FOUND') throw error;
            return [];
          },
        );
      if (row === undefined) {
        rows.push(`${role} may not read it`);
        continue;
      }
      const pieces = row.subject?.lines
        .map((line: { name: string; qty: number }) => `${line.name} ${String(line.qty)}`)
        .join('+');
      rows.push(
        [
          role,
          row.status,
          `amount ${String(row.amount)}`,
          `counted ${String(row.counted)}`,
          row.limitedBy,
          row.targetType,
          ...(row.mine ? ['mine'] : []),
          ...(row.canDecide ? ['decides'] : []),
          ...(row.openPermit ? ['permit'] : []),
          ...(row.held === null ? [] : [row.held]),
          ...(row.subject === null
            ? []
            : [
                `about ${pieces} of ${row.subject.customer ?? 'nobody'} ${row.subject.owed}`,
                JSON.stringify([row.subject.total, row.subject.cancel]),
              ]),
          ...(row.note === null ? [] : [row.note]),
        ].join(' '),
      );
    }
  }
  return rows.join('\n');
}

const sum = async (w: World, step: Step): Promise<string> => {
  let seen = '';
  const end = await ending(
    { ...w, close: () => Promise.resolve() },
    async (world) => {
      try {
        return await step(world);
      } finally {
        seen = await requests(world);
      }
    },
    read,
  );
  await w.close();
  return `${end}\n${seen}`;
};

// ── asking and answering ─────────────────────────────────────────────────────────────────────

/** Every kind a step may ask. */
const asksOf = new Set(['money.voidPayment', 'sales.cancel', 'sales.return']);

async function ask(
  w: World,
  kind: string,
  input: Fields,
  role: DemoRepairRole = 'counter',
): Promise<string> {
  const { requestId } = await w
    .approvals(role)
    .run('requestApproval', { kind, input, reason: 'Tolong dicek' });
  w.asked.push(requestId);
  return requestId;
}
const answer =
  (name: string, by: DemoRepairRole, more: Fields = {}) =>
  (w: World, role: DemoRepairRole = by) =>
    w.approvals(role).run(name, { requestId: w.asked.at(-1) ?? NOBODY, ...more });
const approve = answer('approveRequest', 'owner', { note: 'Boleh' });
const reject = answer('rejectRequest', 'owner', { note: 'Tidak' });
const withdraw = answer('withdrawRequest', 'counter');

type Ask = (w: World, over?: Fields, role?: DemoRepairRole) => Promise<string>;
const asks = (kind: string, by: DemoRepairRole, fields: (w: World) => Fields): Ask => {
  asksOf.add(kind);
  return (w, over = {}, role = by) => ask(w, kind, { ...fields(w), ...over }, role);
};

const onTicket = (w: World) => ({ ticketId: w.ticketId, ...REASON });
const askDiscount = asks('repair.discount', 'counter', (w) => ({
  ...onTicket(w),
  kind: 'discount',
  description: 'Potongan',
  amount: -25_000,
  customerAgreed: true,
}));
/** Asks to put the servisan's first price right, whatever it reads now. */
const askCorrection: Ask = async (w, over = {}, role = 'counter') => {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const line = ticket.quoteLines.find((one: { amount: number }) => one.amount > 0);
  return asks('repair.correctPrice', 'counter', onTicket)(
    w,
    {
      lineId: line.id,
      was: line.amount,
      amount: line.amount - 25_000,
      customerAgreed: false,
      ...over,
    },
    role,
  );
};
const askWaiting = (w: World) => askDiscount(w, { customerAgreed: false });
const askCancel = asks('repair.cancel', 'counter', onTicket);
const askFee = asks('repair.cancelFee', 'manager', (w) => ({ ...onTicket(w), fee: 0 }));
const askChargedFee = asks('repair.cancelFeeCharged', 'manager', (w) => ({
  ...onTicket(w),
  fee: 50_000,
}));
const askUndo = asks('repair.undoHandover', 'manager', onTicket);
const askLater = asks('repair.payLater', 'counter', ({ ticketId }) => ({ ticketId }));
const askFree = asks('repair.freeHandover', 'counter', ({ ticketId }) => ({ ticketId }));
const askDp = asks('repair.downPayment', 'counter', (w) => ({ ...onTicket(w), amount: 80_000 }));
const askVoid = async (w: World, over: Fields = {}, role: DemoRepairRole = 'counter') =>
  ask(
    w,
    'money.voidPayment',
    {
      entryId: (await payments(w)).at(-1),
      document: { kind: w.document.kind, id: w.document.id },
      ...REASON,
      ...over,
    },
    role,
  );
const askRefund = asks('money.refund', 'manager', (w) => ({
  document: w.document,
  account: 'cash',
  methodLabel: 'Tunai',
  amount: 50_000,
  reference: null,
  ...REASON,
}));
const askReduce = asks('money.reduceCharge', 'manager', (w) => ({
  document: w.document,
  amount: 50_000,
  ...REASON,
}));
const askCashOut = asks('money.cashOut', 'counter', () => ({
  entryId: MOVE,
  kind: 'expense',
  amount: 600_000,
  ...REASON,
}));
const askSaleDiscount = asks('sales.discount', 'counter', () => ({
  saleId: CART,
  total: 2 * GLASS,
  discount: 20_000,
}));
const askSaleCancel = (w: World, saleId: string, role: DemoRepairRole = 'counter') =>
  ask(w, 'sales.cancel', { saleId, reason: 'Batal beli' }, role);
const askReturn = (w: World, saleId: string, qty = 1, role: DemoRepairRole = 'counter') =>
  ask(
    w,
    'sales.return',
    { saleId, lines: [{ itemId: w.glass, qty, damaged: false }], reason: 'Salah beli' },
    role,
  );
const askKasbon = asks('pay.advance', 'manager', (w) => ({
  userId: w.userOf('technician'),
  amount: 1_200_000,
  account: 'cash',
  reason: 'Sewa kamar',
  installment: 200_000,
}));
const askClock = asks('pay.clockCorrection', 'technician', (w) => ({
  userId: w.userOf('technician'),
  kind: 'out',
  at: w.now() - 60_000,
  note: 'Lupa absen',
}));

const askLeave = asks('pay.leave', 'technician', (w) => ({
  userId: w.userOf('technician'),
  kind: 'izin',
  fromDay: storeDayOf(w.now()),
  days: 2,
  note: 'Keluarga',
}));
const recordLeave = (w: World, days: number) =>
  w.pay('owner').run('recordLeave', {
    userId: w.userOf('technician'),
    kind: 'izin',
    fromDay: storeDayOf(w.now()),
    days,
    note: null,
  });

// ── the store's own work ─────────────────────────────────────────────────────────────────────

const does =
  (name: string, by: DemoRepairRole, fields: (w: World) => Fields = () => ({})) =>
  (w: World, over: Fields = {}, role: DemoRepairRole = by) =>
    w.repair(role).run(name, { ticketId: w.ticketId, ...fields(w), ...over });
const start = does('startWork', 'technician', (w) => ({ beforePhotos: [w.receipt()] }));
const finish = does('markRepaired', 'technician', (w) => ({ afterPhotos: [w.receipt()] }));
const change = does('changeQuote', 'counter', () => ({
  kind: 'labour',
  description: 'Tambahan',
  amount: 50_000,
  customerAgreed: true,
  ...REASON,
}));
const discount = (w: World, amount: number) =>
  change(w, { kind: 'discount', amount: -amount }, 'owner');
const agree = async (w: World, over: Fields = {}) => {
  const [ticket] = (await w.repair('owner').query('getTicket', { ticketId: w.ticketId })).rows;
  const lineId = ticket.quoteLines.at(-1).id as string;
  return does('applyProposal', 'counter', () => ({ lineId, customerAgreed: true }))(w, over);
};
const sendOut = does('sendDeviceOut', 'counter', (w) => ({ to: 'Pak Budi', photo: w.receipt() }));
const comeBack = does('takeDeviceBack', 'counter', () => ({ note: '' }));
const cancel = does('cancelTicket', 'owner', () => REASON);
const dp = does('recordDownPayment', 'counter', () => ({ amount: 100_000 }));
const give = does('returnDevice', 'counter', (w) => ({
  handoverPhoto: w.receipt(),
  signature: w.receipt(),
  payments: [{ account: 'cash', amount: PRICE }],
  checklist: [],
}));
const unpaid = (w: World, over: Fields = {}, role?: DemoRepairRole) =>
  give(w, { payments: [], unpaidReason: 'Bayar minggu depan', ...over }, role);
const takeBack = does('undoHandover', 'owner', () => REASON);
const repaired = async (w: World) => (await start(w), await finish(w));
const collected = async (w: World) => (await repaired(w), await give(w));
const cancelledHome = async (w: World) => (
  await cancel(w, { fee: 90_000 }),
  await give(w, { payments: [{ account: 'cash', amount: 90_000 }] })
);

const payments = async (w: World): Promise<readonly string[]> => {
  const money = await moneyOf(w);
  return [...money.entries]
    .filter((e: { kind: string }) => e.kind === 'payment_received')
    .sort((a: { createdAt: number }, b: { createdAt: number }) => a.createdAt - b.createdAt)
    .map((e: { id: string }) => e.id);
};
const voided = async (w: World, role: DemoRepairRole = 'owner') =>
  w.money(role).run('voidPayment', { entryId: (await payments(w)).at(-1), ...REASON });
const refund = (w: World, amount: number, role: DemoRepairRole = 'owner') =>
  w.money(role).run('refund', { document: w.document, account: 'cash', amount, ...REASON });
const reduce = (w: World, amount: number, role: DemoRepairRole = 'owner') =>
  w.money(role).run('reduceCharge', { document: w.document, amount, ...REASON });
const cashOut = (w: World, over: Fields = {}, role: DemoRepairRole = 'counter') =>
  w.money(role).run('moveCash', {
    kind: 'expense',
    amount: 600_000,
    entryId: MOVE,
    ...REASON,
    ...over,
  });

/** Glasses rung up for cash; the sale's id. */
const sell = async (w: World, qty: number, over: Fields = {}, role: DemoRepairRole = 'counter') =>
  (
    await w.sales(role).run('recordSale', {
      customerId: null,
      lines: [{ itemId: w.glass, qty }],
      payments: [{ account: 'cash', amount: qty * GLASS }],
      ...over,
    })
  ).saleId as string;
const discounted = (w: World, amount: number, over: Fields = {}, role?: DemoRepairRole) =>
  sell(
    w,
    2,
    {
      saleId: CART,
      discount: { amount, reason: 'Langganan' },
      payments: [{ account: 'cash', amount: 2 * GLASS - amount }],
      ...over,
    },
    role,
  );
const returned = (w: World, saleId: string, qty = 1, role: DemoRepairRole = 'owner') =>
  w.sales(role).run('returnSale', {
    saleId,
    lines: [{ itemId: w.glass, qty, damaged: false }],
    reason: 'Salah beli',
  });
const kasbon = (w: World, amount: number, role: DemoRepairRole = 'owner') =>
  w.pay(role).run('giveAdvance', {
    userId: w.userOf('technician'),
    amount,
    account: 'cash',
    reason: 'Sewa kamar',
    installment: 100_000,
  });

/** A Rp 0 phone, repaired, in place of the priced one. */
async function free(w: World): Promise<World> {
  await w.repair('owner').run('savePrices', {
    rows: [
      {
        repairType: 'screen',
        models: [UNLISTED],
        grade: 'original',
        amount: 900_000,
      },
    ],
  });
  const other = { ...w, ...(await takenIn(w, 0, UNLISTED)) };
  await repaired(other);
  return other;
}

const then =
  (...steps: readonly Step[]): Step =>
  async (w) => {
    let last: unknown;
    for (const step of steps) last = await step(w);
    return last;
  };
const by =
  (step: (w: World, role: DemoRepairRole) => Promise<unknown>, role: DemoRepairRole): Step =>
  (w) =>
    step(w, role);
const over =
  (step: (w: World, over?: Fields, role?: DemoRepairRole) => Promise<unknown>, fields: Fields) =>
  (w: World) =>
    step(w, fields);

const STEPS: Readonly<Record<string, Step>> = {
  // ── a discount: the asking and answering every kind shares ──
  'a discount asked': (w) => askDiscount(w),
  'a discount asked by a technician': (w) => askDiscount(w, {}, 'technician'),
  'a discount asked by an owner': (w) => askDiscount(w, {}, 'owner'),
  'a discount asked twice': then(askDiscount, askDiscount),
  'a discount asked twice by two people': then(askDiscount, (w) => askDiscount(w, {}, 'manager')),
  'a discount and a cancel asked': then(askDiscount, askCancel),
  'a discount that raises the price': over(askDiscount, { kind: 'labour', amount: 25_000 }),
  'a discount of the wrong sign': over(askDiscount, { amount: 25_000 }),
  'a discount below nothing': over(askDiscount, { amount: -800_000 }),
  'a waiting discount approved, asked again': then(askWaiting, approve, askWaiting),
  'a waiting discount approved, agreed by the counter': then(askWaiting, approve, agree),
  'a waiting discount approved, agreed for more': then(askWaiting, approve, (w) =>
    agree(w, { amount: -30_000 }),
  ),
  'a waiting discount of an owner, agreed by the counter': then(
    (w) =>
      change(
        w,
        { kind: 'discount', description: 'Potongan', amount: -25_000, customerAgreed: false },
        'owner',
      ),
    agree,
  ),
  'a cancel asked, the phone out for repair': then(start, askCancel, sendOut),
  'a cancel approved with the phone out for repair': then(start, askCancel, sendOut, approve),
  'a cancel asked, the phone out and back': then(start, askCancel, sendOut, comeBack, approve),
  'a cancel asked with a DP on it': then(dp, askCancel),
  'a discount with no amount': over(askDiscount, { amount: undefined }),
  'a discount on nothing': over(askDiscount, { ticketId: NOBODY }),
  'a discount on a cancelled servisan': then(cancel, askDiscount),
  'a discount on one collected': then(collected, askDiscount),
  'a price correction asked': (w) => askCorrection(w),
  'a price correction asked by a technician': (w) => askCorrection(w, {}, 'technician'),
  'a price correction asked twice': then(askCorrection, askCorrection),
  'a price correction that raises': (w) => askCorrection(w, { amount: 900_000 }),
  'a price correction from another price': (w) => askCorrection(w, { was: 1_000_000 }),
  'a price correction below nothing': (w) => askCorrection(w, { amount: -1 }),
  'a price correction on a cancelled servisan': then(cancel, (w) => askCorrection(w)),
  'a price correction approved': then(askCorrection, approve),
  'a price correction approved, asked again': then(askCorrection, approve, askCorrection),
  'a price correction approved by a manager': then(askCorrection, by(approve, 'manager')),
  'a price correction beyond a manager': then(
    (w) => askCorrection(w, { amount: 0 }),
    by(approve, 'manager'),
  ),
  'a price correction past a manager with a discount': then(
    (w) => discount(w, 30_000),
    askCorrection,
    by(approve, 'manager'),
  ),
  'a price correction rejected': then(askCorrection, reject),
  'a price correction the price changed under': then(askCorrection, (w) => change(w), approve),
  'a decision nobody knows': (w) => ask(w, 'repair.unknown', { ticketId: w.ticketId }),
  'a discount approved': then(askDiscount, approve),
  'a discount approved by a manager': then(askDiscount, by(approve, 'manager')),
  'a discount approved by the store owner': then(askDiscount, by(approve, 'storeOwner')),
  'a discount approved by its asker': then(askDiscount, by(approve, 'counter')),
  'a discount approved by a technician': then(askDiscount, by(approve, 'technician')),
  'a discount a manager asked, approved by themselves': then(
    (w) => askDiscount(w, {}, 'manager'),
    by(approve, 'manager'),
  ),
  'a discount beyond a manager': then(
    over(askDiscount, { amount: -60_000 }),
    by(approve, 'manager'),
  ),
  'a discount beyond a manager with one before it': then(
    (w) => discount(w, 30_000),
    askDiscount,
    by(approve, 'manager'),
  ),
  'a discount approved twice': then(askDiscount, approve, approve),
  'a discount approved after the price moved': then(askDiscount, change, approve),
  'a discount the customer has not agreed to approved': then(
    over(askDiscount, { customerAgreed: false }),
    approve,
  ),
  'a discount asked again after the price moved': then(askDiscount, change, askDiscount),
  'a discount approved after a cancel': then(askDiscount, cancel, approve),
  'a discount rejected': then(askDiscount, reject),
  'a discount rejected by its asker': then(askDiscount, by(reject, 'counter')),
  'a discount rejected by a technician': then(askDiscount, by(reject, 'technician')),
  'a discount beyond a manager rejected by them': then(
    over(askDiscount, { amount: -60_000 }),
    by(reject, 'manager'),
  ),
  'a discount rejected, then approved': then(askDiscount, reject, approve),
  'a discount rejected after the price moved': then(askDiscount, change, reject),
  'a discount rejected, then asked again': then(askDiscount, reject, askDiscount),
  'a discount taken back': then(askDiscount, withdraw),
  'a discount taken back by someone else': then(askDiscount, by(withdraw, 'manager')),
  'a discount taken back twice': then(askDiscount, withdraw, withdraw),
  'a discount taken back once approved': then(askDiscount, approve, withdraw),
  'a discount taken back after the price moved': then(askDiscount, change, withdraw),
  'a request that is not there approved': (w) => approve(w),
  'a request that is not there rejected': (w) => reject(w),
  'a request that is not there taken back': (w) => withdraw(w),

  // ── a cancel and its fee ──
  'a cancel asked': (w) => askCancel(w),
  'a cancel asked by a technician': (w) => askCancel(w, {}, 'technician'),
  'a cancel asked below the fee': over(askCancel, { fee: 4_000 }),
  'a cancel asked on a repaired phone': then(repaired, askCancel),
  'a cancel asked on a cancelled servisan': then(cancel, askCancel),
  'a cancel asked on one collected': then(collected, askCancel),
  'a cancel asked on one taken back': then(collected, takeBack, askCancel),
  'a cancel asked again after the store changed its fee': then(
    over(askCancel, { fee: 4_000 }),
    (w) =>
      w
        .repair('owner')
        .run('setCancelFees', { beforeWork: 20_000, afterWork: 100_000, unrepairable: 0 }),
    over(askCancel, { fee: 4_000 }),
  ),
  'a cancel approved': then(askCancel, approve),
  'a cancel approved by a manager': then(askCancel, by(approve, 'manager')),
  'a cancel approved after the work started': then(askCancel, start, approve),
  'a cancel far below the fee approved by a manager': then(
    start,
    over(askCancel, { fee: 0 }),
    by(approve, 'manager'),
  ),
  'a cancel below the fee after a discount approved by a manager': then(
    start,
    (w) => discount(w, 30_000),
    over(askCancel, { fee: 70_000 }),
    by(approve, 'manager'),
  ),
  'a cancel of a repaired phone approved by a manager': then(
    repaired,
    askCancel,
    by(approve, 'manager'),
  ),
  'a cancel of a repaired phone approved': then(repaired, askCancel, approve),
  'a fee asked lower': then(start, cancel, askFee),
  'a fee asked lower by the counter': then(cancel, (w) => askFee(w, {}, 'counter')),
  'a fee asked lower on a servisan not cancelled': (w) => askFee(w),
  'a fee asked at what it is': then(cancel, over(askFee, { fee: 10_000 })),
  'a fee asked higher': then(cancel, over(askFee, { fee: 20_000 })),
  'a fee asked lower approved': then(start, cancel, askFee, approve),
  'a fee asked lower after it was changed': then(
    start,
    cancel,
    askFee,
    (w) => w.repair('owner').run('changeCancelFee', { ...onTicket(w), fee: 60_000 }),
    approve,
  ),
  'a fee asked lower after it was charged': then(start, cancelledHome, askFee),
  'a charged fee asked lower': then(start, cancelledHome, askChargedFee),
  'a charged fee asked lower before it is charged': then(start, cancel, askChargedFee),
  'a charged fee asked lower approved': then(start, cancelledHome, askChargedFee, approve),
  'a charged fee asked lower after money moved': then(
    start,
    cancelledHome,
    askChargedFee,
    (w) => reduce(w, 5_000),
    approve,
  ),
  'a charged fee asked lower by the counter': then(start, cancelledHome, (w) =>
    askChargedFee(w, {}, 'counter'),
  ),

  // ── a handover ──
  'a handover asked back': then(collected, askUndo),
  'a handover asked back by the counter': then(collected, (w) => askUndo(w, {}, 'counter')),
  'a handover asked back before it': (w) => askUndo(w),
  'a handover asked back approved': then(collected, askUndo, approve),
  'a handover asked back, then taken back': then(collected, askUndo, takeBack, approve),
  'a debt asked': then(repaired, askLater),
  'a debt asked by a technician': then(repaired, (w) => askLater(w, {}, 'technician')),
  'a debt asked before the phone is ready': (w) => askLater(w),
  'a debt asked after it went home': then(collected, askLater),
  'a debt asked with a DP': then(dp, repaired, askLater),
  'a debt asked on one paid up': then(over(dp, { amount: PRICE }), repaired, askLater),
  'a debt approved': then(repaired, askLater, approve),
  'a debt beyond a manager approved by them': then(repaired, askLater, by(approve, 'manager')),
  'a debt within a manager approved by them': then(
    over(dp, { amount: 700_000 }),
    repaired,
    askLater,
    by(approve, 'manager'),
  ),
  'a debt approved, then used': then(repaired, askLater, approve, unpaid),
  'a debt used before it is approved': then(repaired, askLater, unpaid),
  'a debt rejected, then used': then(repaired, askLater, reject, unpaid),
  'a debt approved, then part paid at the counter': then(
    repaired,
    askLater,
    approve,
    over(unpaid, { payments: [{ account: 'cash', amount: 100_000 }] }),
  ),
  'a debt asked with a part paid now, by a manager': then(
    repaired,
    over(askLater, { paidNow: PRICE - 80_000 }),
    by(approve, 'manager'),
  ),
  'a debt approved with a part paid now, none paid': then(
    repaired,
    over(askLater, { paidNow: 100_000 }),
    approve,
    unpaid,
  ),
  'a debt approved with a part paid now, then paid': then(
    repaired,
    over(askLater, { paidNow: 100_000 }),
    approve,
    over(unpaid, { payments: [{ account: 'cash', amount: 100_000 }] }),
  ),
  'a debt approved, a DP, then used': then(repaired, askLater, approve, dp, unpaid),
  'a debt approved, dearer since, then used': then(repaired, askLater, approve, change, unpaid),
  'a debt approved, then taken back': then(repaired, askLater, approve, withdraw),
  'a debt approved, taken back, then used': then(repaired, askLater, approve, withdraw, unpaid),
  'a debt approved, a DP, then taken back': then(repaired, askLater, approve, dp, withdraw),
  'a debt used, then taken back': then(repaired, askLater, approve, unpaid, withdraw),
  'a debt approved, taken back by another': then(
    repaired,
    askLater,
    approve,
    by(withdraw, 'manager'),
  ),
  'a debt asked, a DP since, approved': then(repaired, askLater, dp, approve),
  'a free handover asked': async (w) => askFree(await free(w)),
  'a free handover asked on a priced one': then(repaired, askFree),
  'a free handover approved by a manager': async (w) => {
    const other = await free(w);
    await askFree(other);
    return approve(other, 'manager');
  },
  'a free handover approved, then used': async (w) => {
    const other = await free(w);
    await askFree(other);
    await approve(other);
    return give(other, { payments: [] });
  },
  'a free handover used before it is approved': async (w) => {
    const other = await free(w);
    await askFree(other);
    return give(other, { payments: [] });
  },

  // ── a down payment ──
  'a DP fix asked': then(dp, askDp),
  'a DP fix asked by a technician': then(dp, (w) => askDp(w, {}, 'technician')),
  'a DP fix asked with no DP': (w) => askDp(w),
  'a DP fix asked higher': then(dp, over(askDp, { amount: 120_000 })),
  'a DP fix asked at what it is': then(dp, over(askDp, { amount: 100_000 })),
  'a DP fix asked above the price': then(dp, over(askDp, { amount: 800_000 })),
  'a DP fix asked to nothing': then(dp, over(askDp, { amount: 0 })),
  'a DP fix asked through another account': then(dp, (w) =>
    askDp(w, { account: w.bank, amount: 90_000, reference: 'TRX-1' }),
  ),
  'a DP fix asked after two payments': then(dp, over(dp, { amount: 40_000 }), askDp),
  'a DP fix approved': then(dp, askDp, approve),
  'a DP fix approved by a manager': then(dp, askDp, by(approve, 'manager')),
  'a DP fix beyond a manager': then(dp, over(askDp, { amount: 60_000 }), by(approve, 'manager')),
  'a DP fix to another account approved by a manager': then(
    dp,
    (w) => askDp(w, { account: w.bank, amount: 90_000, reference: 'TRX-1' }),
    by(approve, 'manager'),
  ),
  'a DP fix asked, then paid more': then(dp, askDp, dp, approve),
  'a DP lowered by a manager themselves': then(dp, (w) =>
    w.repair('manager').run('correctDownPayment', { ...onTicket(w), amount: 80_000 }),
  ),
  'a DP lowered beyond a manager by them': then(dp, (w) =>
    w.repair('manager').run('correctDownPayment', { ...onTicket(w), amount: 60_000 }),
  ),
  'a DP lowered to nothing by a manager within their limit': then(
    over(dp, { amount: 20_000 }),
    (w) => w.repair('manager').run('correctDownPayment', { ...onTicket(w), amount: 0 }),
  ),

  // ── Kas ──
  'a payment asked cancelled': then(dp, askVoid),
  'a payment asked cancelled by a technician': then(dp, (w) => askVoid(w, {}, 'technician')),
  'a payment that is not there asked cancelled': over(askVoid, { entryId: NOBODY }),
  'a payment of another record asked cancelled': then(
    dp,
    over(askVoid, { document: { kind: 'repair.ticket', id: NOBODY } }),
  ),
  'a cancelled payment asked cancelled': then(dp, voided, askVoid),
  'a payment asked cancelled approved': then(dp, askVoid, approve),
  'a payment beyond a manager asked cancelled': then(dp, askVoid, by(approve, 'manager')),
  'a small payment asked cancelled, approved by a manager': then(
    over(dp, { amount: 20_000 }),
    askVoid,
    by(approve, 'manager'),
  ),
  'a small payment asked cancelled after another, approved by a manager': then(
    over(dp, { amount: 20_000 }),
    voided,
    over(dp, { amount: 20_000 }),
    askVoid,
    by(approve, 'manager'),
  ),
  'a payment asked cancelled, another taken since': then(dp, askVoid, dp, approve),
  'the payment of a collected phone asked cancelled': then(collected, askVoid),
  'the payment of a collected phone asked cancelled, approved': then(collected, askVoid, approve),
  'money back asked': then(collected, askRefund),
  'money back asked by the counter': then(collected, (w) => askRefund(w, {}, 'counter')),
  'money back asked before any money': (w) => askRefund(w),
  'money back asked beyond what was paid': then(collected, over(askRefund, { amount: 800_000 })),
  'money back asked through the bank': then(collected, (w) =>
    askRefund(w, { account: w.bank, methodLabel: 'BRI uji', reference: 'TRX-2' }),
  ),
  'money back asked under another name': then(collected, (w) =>
    askRefund(w, { account: w.bank, methodLabel: 'BCA', reference: 'TRX-2' }),
  ),
  'money back asked approved': then(collected, askRefund, approve),
  'money back asked approved by a second manager': then(
    collected,
    (w) => askRefund(w, {}, 'owner'),
    by(approve, 'manager'),
  ),
  'a little money back asked, approved by a manager': then(
    collected,
    (w) => askRefund(w, { amount: 20_000 }, 'owner'),
    by(approve, 'manager'),
  ),
  'a little money back after some already went, approved by a manager': then(
    collected,
    (w) => refund(w, 20_000),
    (w) => askRefund(w, { amount: 20_000 }, 'owner'),
    by(approve, 'manager'),
  ),
  'money back asked, some went back since': then(
    collected,
    askRefund,
    (w) => refund(w, 10_000),
    approve,
  ),
  'money back by a manager beyond their limit': then(collected, (w) =>
    refund(w, 50_000, 'manager'),
  ),
  'money back beyond what was paid of a debt': then(
    repaired,
    (w) => unpaid(w, { payments: [{ account: 'cash', amount: 100_000 }] }, 'owner'),
    (w) => refund(w, 200_000),
  ),
  'money back by a manager within it': then(collected, (w) => refund(w, 20_000, 'manager')),
  'money back by a manager in two parts': then(
    collected,
    (w) => refund(w, 20_000, 'manager'),
    (w) => refund(w, 20_000, 'manager'),
  ),
  'a lower bill asked': then(collected, askReduce),
  'a lower bill asked by the counter': then(collected, (w) => askReduce(w, {}, 'counter')),
  'a lower bill asked before any': (w) => askReduce(w),
  'a lower bill asked beyond it': then(collected, over(askReduce, { amount: 800_000 })),
  'a lower bill asked beyond it, approved': then(
    collected,
    over(askReduce, { amount: 800_000 }),
    approve,
  ),
  'a lower bill asked approved': then(collected, askReduce, approve),
  'a lower bill approved by a manager': then(
    collected,
    (w) => askReduce(w, { amount: 20_000 }, 'owner'),
    by(approve, 'manager'),
  ),
  'a lower bill by a manager beyond their limit': then(collected, (w) =>
    reduce(w, 50_000, 'manager'),
  ),
  'a lower bill by a manager in two parts': then(
    collected,
    (w) => reduce(w, 20_000, 'manager'),
    (w) => reduce(w, 20_000, 'manager'),
  ),
  'cash out asked': (w) => askCashOut(w),
  'cash out asked by a technician': (w) => askCashOut(w, {}, 'technician'),
  'a deposit asked': (w) => askCashOut(w, { kind: 'deposit', account: w.bank }),
  'cash out asked twice': then(askCashOut, askCashOut),
  'cash out approved': then(askCashOut, approve),
  'cash out approved by a manager': then(askCashOut, by(approve, 'manager')),
  'cash out approved by the store owner': then(askCashOut, by(approve, 'storeOwner')),
  'cash out approved, then taken': then(askCashOut, approve, cashOut),
  'cash out taken before it is approved': then(askCashOut, cashOut),
  'cash out approved, more taken': then(askCashOut, approve, over(cashOut, { amount: 700_000 })),
  'cash out approved, less taken': then(askCashOut, approve, over(cashOut, { amount: 550_000 })),
  'cash out approved, taken by another': then(askCashOut, approve, (w) =>
    cashOut(w, {}, 'manager'),
  ),
  'cash out approved, taken under another id': then(
    askCashOut,
    approve,
    over(cashOut, { entryId: CART }),
  ),
  'cash out approved, then taken back': then(askCashOut, approve, withdraw),
  'cash out approved, taken back, then taken': then(askCashOut, approve, withdraw, cashOut),
  'cash out taken, then taken back': then(askCashOut, approve, cashOut, withdraw),
  'cash out asked once it was taken': then(askCashOut, approve, cashOut, askCashOut),

  // ── sales ──
  'a sale discount asked': (w) => askSaleDiscount(w),
  'a sale discount asked by a technician': (w) => askSaleDiscount(w, {}, 'technician'),
  'a sale discount of the whole cart': over(askSaleDiscount, { discount: 2 * GLASS }),
  'a sale discount approved by a manager': then(askSaleDiscount, by(approve, 'manager')),
  'a sale discount beyond a manager': then(
    over(askSaleDiscount, { discount: 60_000 }),
    by(approve, 'manager'),
  ),
  'a sale discount approved, then rung up': then(askSaleDiscount, approve, (w) =>
    discounted(w, 20_000),
  ),
  'a sale discount rung up before it is approved': then(askSaleDiscount, (w) =>
    discounted(w, 20_000),
  ),
  'a sale discount approved, more taken': then(askSaleDiscount, approve, (w) =>
    discounted(w, 30_000),
  ),
  'a sale discount approved, rung up by another': then(askSaleDiscount, approve, (w) =>
    discounted(w, 20_000, {}, 'technician'),
  ),
  'a sale discount taken back once rung up': then(
    askSaleDiscount,
    approve,
    (w) => discounted(w, 20_000),
    withdraw,
  ),
  'a sale discount asked, rung up at the list, approved': then(
    askSaleDiscount,
    (w) => sell(w, 2, { saleId: CART }),
    approve,
  ),
  'a sale asked cancelled': async (w) => askSaleCancel(w, await sell(w, 1)),
  'a sale that is not there asked cancelled': (w) => askSaleCancel(w, NOBODY),
  'a sale asked cancelled by a technician': async (w) =>
    askSaleCancel(w, await sell(w, 1), 'technician'),
  'a cancelled sale asked cancelled': async (w) => {
    const saleId = await sell(w, 1);
    await w.sales('owner').run('cancelSale', { saleId, reason: 'Batal beli' });
    return askSaleCancel(w, saleId);
  },
  'a sale asked cancelled approved': async (w) => {
    await askSaleCancel(w, await sell(w, 2));
    return approve(w);
  },
  'a sale beyond a manager asked cancelled': async (w) => {
    await askSaleCancel(w, await sell(w, 1));
    return approve(w, 'manager');
  },
  'a small sale asked cancelled, approved by a manager': async (w) => {
    const small = await discountedTo(w, 25_000);
    await askSaleCancel(w, small);
    return approve(w, 'manager');
  },
  'a sale asked cancelled, some returned since': async (w) => {
    const saleId = await sell(w, 2);
    await askSaleCancel(w, saleId);
    await returned(w, saleId);
    return approve(w);
  },
  'a sale asked cancelled after some was returned': async (w) => {
    const saleId = await sell(w, 2);
    await returned(w, saleId);
    await askSaleCancel(w, saleId);
    return approve(w);
  },
  'a sale cancelled by a manager beyond their limit': async (w) => {
    const saleId = await sell(w, 1);
    return w.sales('manager').run('cancelSale', { saleId, reason: 'Batal beli' });
  },
  'a sale returned by a manager beyond their limit': async (w) =>
    returned(w, await sell(w, 2), 1, 'manager'),
  'a return asked': async (w) => askReturn(w, await sell(w, 2)),
  'a return asked of more than was sold': async (w) => askReturn(w, await sell(w, 2), 3),
  'a return asked approved': async (w) => {
    await askReturn(w, await sell(w, 2));
    return approve(w);
  },
  'a return beyond a manager': async (w) => {
    await askReturn(w, await sell(w, 2));
    return approve(w, 'manager');
  },
  'a small return after another, approved by a manager': async (w) => {
    const saleId = await discountedTo(w, 40_000);
    await returned(w, saleId);
    await askReturn(w, saleId);
    return approve(w, 'manager');
  },
  'a return asked, another made since': async (w) => {
    const saleId = await sell(w, 3);
    await askReturn(w, saleId);
    await returned(w, saleId);
    return approve(w);
  },
  'a return and a cancel of one sale asked': async (w) => {
    const saleId = await sell(w, 2);
    await askReturn(w, saleId);
    return askSaleCancel(w, saleId);
  },

  // ── kasbon ──
  'a kasbon asked': (w) => askKasbon(w),
  'a kasbon asked by the counter': (w) => askKasbon(w, {}, 'counter'),
  'a kasbon asked beyond the drawer': over(askKasbon, { amount: 90_000_000 }),
  'a kasbon asked approved': then(askKasbon, approve),
  'a kasbon asked approved by its asker': then(askKasbon, by(approve, 'manager')),
  'a kasbon beyond a manager approved by them': then(
    (w) => askKasbon(w, {}, 'owner'),
    by(approve, 'manager'),
  ),
  'a small kasbon on top of one, approved by a manager': then(
    (w) => kasbon(w, 800_000),
    (w) => askKasbon(w, { amount: 300_000 }, 'owner'),
    by(approve, 'manager'),
  ),
  'a kasbon asked, another given since': then(askKasbon, (w) => kasbon(w, 100_000), approve),

  // ── leave ──
  'leave asked': (w) => askLeave(w),
  'leave asked for someone else': (w) => askLeave(w, {}, 'counter'),
  'leave asked twice': then(askLeave, (w) => askLeave(w, { kind: 'sakit' })),
  'leave asked, approved by a manager': then(askLeave, by(approve, 'manager')),
  'leave asked, approved by its asker': then(askLeave, by(approve, 'technician')),
  'leave asked, recorded since': then(askLeave, (w) => recordLeave(w, 3), approve),
  'leave asked, part of it recorded since': then(askLeave, (w) => recordLeave(w, 1), approve),
  'leave asked again once recorded': then(
    (w) => recordLeave(w, 2),
    (w) => askLeave(w, { days: 1 }),
  ),

  // ── a forgotten clock ──
  'a forgotten clock asked': (w) => askClock(w),
  'a forgotten clock asked for someone else': (w) => askClock(w, {}, 'counter'),
  'a forgotten clock asked twice': then(askClock, (w) => askClock(w, { note: 'Lupa lagi' })),
  'a forgotten clock asked, and the other way too': then(askClock, (w) =>
    askClock(w, { kind: 'in' }),
  ),
  'a forgotten clock asked ahead of time': (w) => askClock(w, { at: w.now() + 3_600_000 }),
  'a forgotten clock approved by a manager': then(askClock, by(approve, 'manager')),
  'a forgotten clock approved by its asker': then(askClock, by(approve, 'technician')),
  'a forgotten clock asked, added since': then(
    askClock,
    (w) =>
      w.pay('owner').run('correctClock', {
        userId: w.userOf('technician'),
        kind: 'out',
        at: w.now() - 60_000,
        note: 'Lupa',
      }),
    approve,
  ),
};

/** Two glasses at `total` in all. */
function discountedTo(w: World, total: number): Promise<string> {
  return discounted(w, 2 * GLASS - total, {}, 'owner');
}

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const { store } = await realStore(Object.keys(STEPS).indexOf(name) + 1);
  const real = await sum(await opened(store), step);
  expect(await sum(await opened(await madeUpStore(true)), step)).toBe(real);
});

test('every decision that can be asked is asked in both stores', () => {
  expect([...asksOf].sort()).toEqual(Object.keys(approvalKinds).sort());
});
