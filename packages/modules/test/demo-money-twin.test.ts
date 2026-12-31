/**
 * The made-up store (Latihan and the previews) keeps its own ledger, so what the real Kas refuses is
 * written there a second time (money/demo-rules.ts). Each step here is done in both, by the same
 * person: they refuse for the same reason, or both let it through and the drawer moves the same.
 */
import { addStoreDays, monthAfter, storeDayOf, storeMonth } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { moneyModule } from '../src/index.js';
import { addMonths } from '../src/money/recurring-machine.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import { intake } from './support/repair-harness.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  noting,
  realStore,
  Told,
  type TwinPort,
} from './support/twin-stores.js';

interface World {
  readonly money: (role: DemoRepairRole) => TwinPort;
  readonly sales: (role: DemoRepairRole) => TwinPort;
  readonly inventory: (role: DemoRepairRole) => TwinPort;
  readonly repair: (role: DemoRepairRole) => TwinPort;
  readonly purchasing: (role: DemoRepairRole) => TwinPort;
  readonly storeId: string;
  readonly tenantId: string;
  readonly receipt: () => unknown;
  readonly now: () => number;
  readonly bank: string;
  readonly edc: string;
  readonly second: string;
  /** The role of whoever repairs phones: a drawer of theirs is not the counter's. */
  readonly technicians: string;
  readonly ticket: { readonly kind: string; readonly id: string; readonly label: string };
  readonly close: () => Promise<void>;
}

const settle = (w: World, by: DemoRepairRole, other: Record<string, unknown> = {}) =>
  w
    .money(by)
    .run('settleCards', { account: w.edc, amount: 50_000, receipt: w.receipt(), ...other });
const fixSlip = (w: World, by: DemoRepairRole, entryId: string) =>
  w.money(by).run('correctCardSettlement', { entryId, amount: 55_000, receipt: w.receipt() });

const ran = new Set<string>();
const note = noting(ran);

/** The store's accounts, made by its owner in both. */
async function accounts(money: World['money']) {
  const saved = async (kind: string, name: string) =>
    `account:${(await money('owner').run('saveAccount', { kind, name })).accountId as string}`;
  return {
    bank: await saved('transfer', 'BRI uji'),
    edc: await saved('edc', 'EDC uji'),
    second: (await money('owner').run('saveDrawer', { name: 'Laci 2' })).drawer as string,
  };
}

async function realWorld(seed: number): Promise<World> {
  const { store: made, harness } = await realStore(seed);
  const store = { ...made, money: (role: DemoRepairRole) => note(made.money(role)) };
  const { ticketId, ticketNumber } = (await harness.run(
    'openTicket',
    intake(harness),
    harness.cashierId,
  )) as { ticketId: string; ticketNumber: string };
  return {
    ...store,
    ...(await accounts(store.money)),
    ticket: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
  };
}

async function madeUpWorld(): Promise<World> {
  const made = await madeUpStore();
  const store = { ...made, money: (role: DemoRepairRole) => note(made.money(role)) };
  return {
    ...store,
    ...(await accounts(store.money)),
    ticket: { kind: 'repair.ticket', id: 't-1', label: 'K7Q-0001' },
  };
}

const drawerOf = async (w: World) =>
  (await w.money('owner').query('cashDrawer', { drawer: 'cash' })).rows[0];
const held = async (w: World): Promise<number> => (await drawerOf(w)).expected;
const latest = async (w: World) => (await drawerOf(w)).counts[0];
const move = (w: World, role: DemoRepairRole, input: object) =>
  w.money(role).run('moveCash', { reason: 'Uji', ...input });
/** A DP of 10.000 in cash on the ticket, by the counter; its entry's id. */
const dp = async (w: World): Promise<string> => {
  const before = new Set((await onTicket(w)).map((e) => e.id));
  await w.money('counter').run('receivePayments', {
    document: w.ticket,
    payments: [{ account: 'cash', amount: 10_000 }],
  });
  return (await onTicket(w)).find((e) => !before.has(e.id))!.id;
};
/** The second drawer kept for the technicians, with change money in it. */
const theirs = async (w: World): Promise<void> => {
  await w
    .money('owner')
    .run('saveDrawer', { drawer: w.second, name: 'Laci 2', roleIds: [w.technicians] });
  await move(w, 'owner', { kind: 'float', amount: 100_000, drawer: w.second });
};
const onTicket = async (w: World): Promise<readonly { readonly id: string }[]> =>
  (await w.money('owner').query('documentMoney', { kind: w.ticket.kind, id: w.ticket.id })).rows[0]
    .entries;

const central = (w: World, over: object = {}, role: DemoRepairRole = 'owner') =>
  w.money(role).run('saveCentralAccount', {
    kind: 'transfer',
    name: 'BCA pusat',
    storeIds: [w.storeId],
    ...over,
  });
const fromBank = (w: World, over: object) =>
  w.money('owner').run('moveBankMoney', { from: w.bank, amount: 200_000, fee: 0, ...over });
const accountOf = (ref: string) => ref.replace('account:', '');
const qrisOf = async (w: World): Promise<string> =>
  (await w.money('owner').run('saveAccount', { kind: 'qris', name: 'QRIS baru' })).accountId;
const fee = (
  w: World,
  over: object,
  command: 'setMethodFee' | 'setCentralMethodFee' = 'setMethodFee',
) =>
  w
    .money('owner')
    .run(command, { percent: 70, freeUpTo: 100_000, from: storeDayOf(w.now()), ...over });
const accountsNow = async (w: World) =>
  new Told(
    (await w.money('owner').query('paymentAccounts', {})).rows
      .filter((row) => row.name.includes('pusat') || row.name.includes('uji'))
      .map((row) => [row.name, row.kind, row.active, row.central]),
  );
/** A deposit of 50.000 by the counter that never reached the bank. */
const missing = async (w: World, outcome: string | null = 'missing'): Promise<string> => {
  const { entryId } = await move(w, 'counter', {
    kind: 'deposit',
    account: w.bank,
    amount: 50_000,
  });
  if (outcome !== null) await w.money('owner').run('checkPayment', { entryId, outcome });
  return entryId;
};
/** 50.000 out of the drawer for the owner, answered by an owner unless `outcome` is null. */
const handed = async (
  w: World,
  outcome: string | null = 'missing',
  by: DemoRepairRole = 'counter',
): Promise<string> => {
  const { entryId } = await move(w, by, { kind: 'withdrawal', amount: 50_000 });
  if (outcome !== null) await w.money('owner').run('checkPayment', { entryId, outcome });
  return entryId;
};
const OFF_OWNER = { account: 'owner_draw' };
const writeOff = (w: World, depositId: string, over: object = {}, role: DemoRepairRole = 'owner') =>
  w.money(role).run('writeOffDeposit', {
    depositId,
    amount: 50_000,
    account: w.bank,
    reason: 'Hilang',
    ...over,
  });
const customer = async (
  w: World,
  phone: string | null = '081234567890',
  name = 'Uji Coba',
): Promise<string> => (await w.sales('counter').run('addSaleCustomer', { name, phone })).customerId;
/** Two customers with a Titipan of 80.000 each, the first joined into the second. */
const joinedDeposits = async (w: World) => {
  const joined = await customer(w);
  const kept = await customer(w, '081234567891', 'Uji Dua');
  const entryId = await oldDeposit(w, joined);
  await oldDeposit(w, kept);
  await w.repair('owner').run('joinCustomers', { customerId: joined, into: kept });
  return { joined, kept, entryId };
};
const separate = (w: World, customerId: string) =>
  w.repair('owner').run('separateCustomer', { customerId });
/** An account shared with another store only. */
const elsewhere = (w: World) => central(w, { storeIds: [NOBODY] });
const oldDeposit = async (
  w: World,
  customerId: string,
  over: object = {},
  role: DemoRepairRole = 'owner',
): Promise<string> =>
  (
    await w
      .money(role)
      .run('openDeposit', { customerId, amount: 80_000, note: 'Titip lama', ...over })
  ).entryId;
const voidDeposit = (w: World, entryId: string, role: DemoRepairRole = 'owner') =>
  w.money(role).run('voidDepositOpening', { entryId, reason: 'Salah catat' });
/** What the store holds for a customer, and the old deposits written for them. */
const depositNow = async (w: World, customerId: string) => {
  const [terms] = (await w.sales('owner').query('customerTerms', { customerIds: [customerId] }))
    .rows;
  const written = (await w.sales('owner').query('openingCustomers', {})).rows.filter(
    (row) => row.customerId === customerId,
  );
  return new Told([
    terms.deposit,
    written.map((row) => [row.kind, row.amount, row.left, row.note, row.voidedAt !== null]),
  ]);
};

type Document = { readonly kind: string; readonly id: string };
const lowered = (w: World, document: Document, amount: number, role: DemoRepairRole = 'owner') =>
  w.money(role).run('reduceCharge', {
    document: { ...document, label: 'Uji' },
    amount,
    reason: 'Potongan',
  });
const loweredBon = async (w: World) => {
  const { bonId } = await w.sales('owner').run('recordOpeningBon', {
    customerId: await customer(w),
    amount: 80_000,
    dueOn: w.now() + 86_400_000,
    note: null,
  });
  return lowered(w, { kind: 'sales.opening_bon', id: bonId }, 20_000);
};
/** One thing of 40.000 sold to a customer: on bon, or paid from their Titipan. */
const sold = async (w: World, customerId: string, by: 'bon' | 'deposit'): Promise<Document> => {
  const { itemId } = await w.inventory('owner').run('addItem', { name: 'Kabel uji', fits: [] });
  await w.inventory('owner').run('countStock', { counts: [{ itemId, counted: 2 }] });
  await w
    .sales('owner')
    .run('setPrices', { itemId, prices: [{ categoryId: w.tenantId, price: 40_000 }] });
  const { saleId } = await w.sales('counter').run('recordSale', {
    customerId,
    lines: [{ itemId, qty: 1 }],
    ...(by === 'bon'
      ? { payments: [], bon: 40_000 }
      : { payments: [{ account: 'customer_deposits', amount: 40_000, depositOf: customerId }] }),
  });
  return { kind: 'sales.sale', id: saleId };
};
const onBon = async (w: World): Promise<Document> => {
  const customerId = await customer(w);
  await w.sales('owner').run('setCustomerBonLimit', { customerId, bonLimit: 100_000 });
  return sold(w, customerId, 'bon');
};
const givenBack = (w: World, customerId: string, amount: number, role: DemoRepairRole = 'owner') =>
  w.money(role).run('refund', {
    document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
    account: 'cash',
    amount,
    reason: 'Diminta',
  });
const moneyOf = async (w: World, { kind, id }: Document) => {
  const [{ balance, charged, reduced, paid }] = (
    await w.money('owner').query('documentMoney', { kind, id })
  ).rows;
  return new Told([balance, charged, reduced, paid]);
};

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  'cost small counter': (w) =>
    move(w, 'counter', { kind: 'expense', amount: 20_000, receipt: w.receipt() }),
  'cost no receipt big': (w) => move(w, 'counter', { kind: 'expense', amount: 90_000 }),
  'cost big owner no receipt': (w) => move(w, 'owner', { kind: 'expense', amount: 400_000 }),
  'cost over limit counter with receipt': async (w) =>
    move(w, 'counter', { kind: 'expense', amount: 700_000, receipt: w.receipt() }),
  'draw over limit counter': (w) => move(w, 'counter', { kind: 'withdrawal', amount: 700_000 }),
  'draw by manager over limit': (w) => move(w, 'manager', { kind: 'withdrawal', amount: 700_000 }),
  'more than held counter': (w) =>
    move(w, 'counter', { kind: 'deposit', account: w.bank, amount: 50_000_000 }),
  'more than held owner': (w) =>
    move(w, 'owner', { kind: 'deposit', account: w.bank, amount: 50_000_000 }),
  'deposit no account': (w) => move(w, 'owner', { kind: 'deposit', amount: 10_000 }),
  'deposit to unknown': (w) =>
    move(w, 'owner', { kind: 'deposit', account: 'account:' + NOBODY + '', amount: 10_000 }),
  'transfer same drawer': (w) =>
    move(w, 'owner', { kind: 'transfer', account: 'cash', amount: 10_000 }),
  'transfer to second': (w) =>
    move(w, 'owner', { kind: 'transfer', account: w.second, amount: 10_000 }),
  'transfer to bank': (w) =>
    move(w, 'owner', { kind: 'transfer', account: w.bank, amount: 10_000 }),
  'income counter': (w) => move(w, 'counter', { kind: 'income', amount: 10_000 }),
  'income owner': (w) => move(w, 'owner', { kind: 'income', amount: 10_000 }),
  'cost from bank counter': (w) =>
    move(w, 'counter', { kind: 'expense', amount: 10_000, drawer: w.bank, receipt: w.receipt() }),
  'cost from bank owner': (w) =>
    move(w, 'owner', { kind: 'expense', amount: 10_000, drawer: w.bank, receipt: w.receipt() }),
  'unknown category': (w) =>
    move(w, 'owner', {
      kind: 'expense',
      amount: 10_000,
      category: 'nothing',
      receipt: w.receipt(),
    }),
  'receipt twice': async (w) => {
    const receipt = w.receipt();
    await move(w, 'owner', { kind: 'expense', amount: 10_000, receipt });
    return move(w, 'owner', { kind: 'expense', amount: 10_000, receipt });
  },
  'count right': async (w) => w.money('counter').run('countCash', { counted: await held(w) }),
  'count short no note': async (w) =>
    w.money('counter').run('countCash', { counted: (await held(w)) - 50_000 }),
  'count checked': async (w) => {
    const e = await held(w);
    const { entryId } = await w.money('counter').run('countCash', { counted: e - 50_000 });
    return w.money('counter').run('countCash', { counted: e - 50_000, checkedCount: entryId });
  },
  'count unknown drawer': (w) => w.money('owner').run('countCash', { counted: 0, drawer: w.bank }),
  settle: async (w) => {
    await w.money('owner').run('countCash', { counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    return w
      .money('owner')
      .run('adjustCash', { countId: c.id, amount: c.difference, reason: 'Hilang' });
  },
  'settle by manager': async (w) => {
    await w.money('owner').run('countCash', { counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    return w
      .money('manager')
      .run('adjustCash', { countId: c.id, amount: c.difference, reason: 'Hilang' });
  },
  'settle twice': async (w) => {
    await w.money('owner').run('countCash', { counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    const go = () =>
      w.money('owner').run('adjustCash', { countId: c.id, amount: c.difference, reason: 'Hilang' });
    await go();
    return go();
  },
  'settle wrong amount': async (w) => {
    await w.money('owner').run('countCash', { counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    return w.money('owner').run('adjustCash', { countId: c.id, amount: -1, reason: 'Hilang' });
  },
  'settle superseded': async (w) => {
    await w.money('owner').run('countCash', { note: 'Kurang', counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    await w.money('owner').run('countCash', { counted: (await held(w)) - 60_000 });
    return w
      .money('owner')
      .run('adjustCash', { countId: c.id, amount: c.difference, reason: 'Hilang' });
  },
  'settle a count that is not there': (w) =>
    w.money('owner').run('adjustCash', { countId: NOBODY, amount: -5_000, reason: 'Hilang' }),
  'void move': async (w) => {
    const { entryId } = await move(w, 'owner', { kind: 'float', amount: 10_000 });
    return w.money('owner').run('voidCashMove', { entryId, reason: 'Salah' });
  },
  'void move by counter': async (w) => {
    const { entryId } = await move(w, 'counter', { kind: 'float', amount: 10_000 });
    return w.money('counter').run('voidCashMove', { entryId, reason: 'Salah' });
  },
  'void twice': async (w) => {
    const { entryId } = await move(w, 'owner', { kind: 'float', amount: 10_000 });
    const go = () => w.money('owner').run('voidCashMove', { entryId, reason: 'Salah' });
    await go();
    return go();
  },
  'void move settled': async (w) => {
    const { entryId } = await move(w, 'owner', { kind: 'float', amount: 10_000 });
    await w.money('owner').run('countCash', { counted: (await held(w)) - 50_000 });
    const c = await latest(w);
    await w
      .money('owner')
      .run('adjustCash', { countId: c.id, amount: c.difference, reason: 'Hilang' });
    return w.money('owner').run('voidCashMove', { entryId, reason: 'Salah' });
  },
  'void unknown move': (w) =>
    w.money('owner').run('voidCashMove', { entryId: NOBODY, reason: 'Salah' }),
  'void unknown payment': (w) =>
    w.money('owner').run('voidPayment', { entryId: NOBODY, reason: 'Salah' }),
  'check own deposit': async (w) => {
    const { entryId } = await move(w, 'owner', {
      kind: 'deposit',
      account: w.bank,
      amount: 10_000,
    });
    return w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
  },
  'check other deposit': async (w) => {
    const { entryId } = await move(w, 'counter', {
      kind: 'deposit',
      account: w.bank,
      amount: 10_000,
    });
    return w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
  },
  'check twice': async (w) => {
    const { entryId } = await move(w, 'counter', {
      kind: 'deposit',
      account: w.bank,
      amount: 10_000,
    });
    const go = () => w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
    await go();
    return go();
  },
  'check payments together': async (w) => {
    const ids: string[] = [];
    for (const amount of [10_000, 20_000]) {
      ids.push((await move(w, 'counter', { kind: 'deposit', account: w.bank, amount })).entryId);
    }
    const go = (entryIds: readonly string[]) =>
      w.money('owner').run('checkPayments', { entryIds, outcome: 'matched' });
    await go(ids);
    return go(ids);
  },
  'check a cost': async (w) => {
    const { entryId } = await move(w, 'counter', {
      kind: 'expense',
      amount: 10_000,
      receipt: w.receipt(),
    });
    return w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
  },
  'void matched deposit': async (w) => {
    const { entryId } = await move(w, 'counter', {
      kind: 'deposit',
      account: w.bank,
      amount: 10_000,
    });
    await w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
    return w.money('owner').run('voidCashMove', { entryId, reason: 'x' });
  },
  'an account for more stores': async (w) => {
    await central(w);
    return accountsNow(w);
  },
  'an account for another store only': async (w) => {
    await elsewhere(w);
    return accountsNow(w);
  },
  'an account for another store only, in the settings': async (w) => {
    await elsewhere(w);
    const all = await w.money('owner').query('paymentAccounts', { everyStore: true });
    return new Told(all.rows.filter((row) => row.name === 'BCA pusat').length);
  },
  'an account for another store only, asked for every store by a manager': async (w) => {
    await elsewhere(w);
    const all = await w.money('manager').query('paymentAccounts', { everyStore: true });
    return new Told(all.rows.filter((row) => row.name === 'BCA pusat').length);
  },
  'an account for another store only, where money stands': async (w) => {
    await elsewhere(w);
    const range = { from: w.now() - 3_600_000, to: w.now() + 3_600_000 };
    const all = await w.money('owner').query('moneyPositions', range);
    return new Told(all.rows.filter((row) => row.name === 'BCA pusat').length);
  },
  'an account for another store only, to pay a supplier from': async (w) => {
    await elsewhere(w);
    const all = await w.purchasing('owner').query('paymentSources', {});
    return new Told(all.rows.filter((row) => row.name === 'BCA pusat').length);
  },
  'one payment over several bills': (w) =>
    w.money('counter').run('receiveDebts', {
      receipts: [10_000, 5_000].map((amount) => ({
        document: w.ticket,
        payments: [{ account: 'cash', amount }],
      })),
    }),
  'one payment over several bills, the last of them refused': (w) =>
    w.money('counter').run('receiveDebts', {
      receipts: ['cash', `account:${NOBODY}`].map((account) => ({
        document: w.ticket,
        payments: [{ account, amount: 10_000, reference: '123' }],
      })),
    }),
  'money through an account for another store only': async (w) => {
    const { accountId } = await elsewhere(w);
    return w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: `account:${accountId}`, amount: 10_000, reference: '123' }],
    });
  },
  'money through an account for more stores': async (w) => {
    const { accountId } = await central(w);
    return w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: `account:${accountId}`, amount: 10_000, reference: '123' }],
    });
  },
  'money given back through an account for another store only': async (w) => {
    const { accountId } = await elsewhere(w);
    await dp(w);
    return w.money('owner').run('refund', {
      document: w.ticket,
      account: `account:${accountId}`,
      amount: 5_000,
      reason: 'Diminta',
    });
  },
  'money given back through the account it came in by, no longer shared': async (w) => {
    const { accountId } = await central(w);
    const account = `account:${accountId}`;
    await w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account, amount: 10_000, reference: '123' }],
    });
    await central(w, { accountId, storeIds: [NOBODY] });
    return w.money('owner').run('refund', {
      document: w.ticket,
      account,
      amount: 5_000,
      reason: 'Diminta',
    });
  },
  'an account for more stores by a manager': (w) => central(w, {}, 'manager'),
  "an account for more stores by the store's owner": (w) => central(w, {}, 'storeOwner'),
  'an account for more stores, its kind changed': async (w) => {
    const { accountId } = await central(w);
    return central(w, { accountId, kind: 'qris' });
  },
  'an account for more stores switched off': async (w) => {
    const { accountId } = await central(w);
    await central(w, { accountId, active: false });
    return accountsNow(w);
  },
  "a store's account saved for more stores": (w) => central(w, { accountId: w.bank.slice(8) }),
  "an account for more stores saved as one store's": async (w) => {
    const { accountId } = await central(w);
    return w.money('owner').run('saveAccount', { accountId, kind: 'transfer', name: 'BCA' });
  },
  'a missing deposit written off': async (w) => {
    await writeOff(w, await missing(w));
  },
  'a missing deposit written off twice': async (w) => {
    const depositId = await missing(w);
    await writeOff(w, depositId);
    return writeOff(w, depositId);
  },
  'a missing deposit written off for less': async (w) =>
    writeOff(w, await missing(w), { amount: 40_000 }),
  'a missing deposit written off from another account': async (w) =>
    writeOff(w, await missing(w), { account: w.edc }),
  'a missing deposit written off by a manager': async (w) =>
    writeOff(w, await missing(w), {}, 'manager'),
  "a missing deposit written off by the store's owner": async (w) =>
    writeOff(w, await missing(w), {}, 'storeOwner'),
  'a deposit not checked written off': async (w) => writeOff(w, await missing(w, null)),
  'a deposit that arrived written off': async (w) => writeOff(w, await missing(w, 'matched')),
  'a deposit that is not there written off': (w) => writeOff(w, NOBODY),
  'a deposit written off, then found': async (w) => {
    const depositId = await missing(w);
    await writeOff(w, depositId);
    return w.money('owner').run('checkPayment', { entryId: depositId, outcome: 'matched' });
  },
  'a deposit written off, then cancelled': async (w) => {
    const depositId = await missing(w);
    await writeOff(w, depositId);
    return w.money('owner').run('voidCashMove', { entryId: depositId, reason: 'x' });
  },
  'cash for the owner that never came written off': async (w) => {
    await writeOff(w, await handed(w), OFF_OWNER);
  },
  'cash for the owner that never came written off twice': async (w) => {
    const depositId = await handed(w);
    await writeOff(w, depositId, OFF_OWNER);
    return writeOff(w, depositId, OFF_OWNER);
  },
  'cash for the owner written off from the drawer': async (w) =>
    writeOff(w, await handed(w), { account: 'cash' }),
  'cash for the owner not answered written off': async (w) =>
    writeOff(w, await handed(w, null), OFF_OWNER),
  'cash for the owner that came written off': async (w) =>
    writeOff(w, await handed(w, 'matched'), OFF_OWNER),
  'cash for the owner answered twice alike': async (w) => {
    const entryId = await handed(w, 'matched');
    return w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
  },
  'cash for the owner answered by a manager': async (w) =>
    w.money('manager').run('checkPayment', { entryId: await handed(w, null), outcome: 'matched' }),
  'their own cash answered by an owner': (w) => handed(w, 'matched', 'owner'),
  'cash for the owner cancelled, then answered': async (w) => {
    const entryId = await handed(w, null);
    await w.money('owner').run('voidCashMove', { entryId, reason: 'x' });
    return w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
  },
  'cash for the owner written off, then cancelled': async (w) => {
    const entryId = await handed(w);
    await writeOff(w, entryId, OFF_OWNER);
    return w.money('owner').run('voidCashMove', { entryId, reason: 'x' });
  },
  'an old Titipan': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    return depositNow(w, customerId);
  },
  'an old Titipan twice': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    return oldDeposit(w, customerId);
  },
  'an old Titipan for the same number under two names': async (w) => {
    await oldDeposit(w, await customer(w));
    return oldDeposit(w, await customer(w, '+62 812-3456-7890', 'Orang Lain'));
  },
  'one customer written down twice': async (w) =>
    new Told((await customer(w)) === (await customer(w, '+62 812-3456-7890', ' uji  COBA '))),
  'two customers with one name and no number': async (w) =>
    new Told((await customer(w, null)) === (await customer(w, null))),
  'the Titipan of two joined customers': async (w) => depositNow(w, (await joinedDeposits(w)).kept),
  'an old Titipan of a joined customer cancelled, some of the other given back': async (w) => {
    const { kept, entryId } = await joinedDeposits(w);
    await givenBack(w, kept, 80_000);
    await voidDeposit(w, entryId);
    return depositNow(w, kept);
  },
  'more than one of two joined customers left given back': async (w) => {
    const { kept } = await joinedDeposits(w);
    await givenBack(w, kept, 120_000);
    return depositNow(w, kept);
  },
  'what giving back over two joined customers wrote down': async (w) => {
    const { kept } = await joinedDeposits(w);
    await givenBack(w, kept, 120_000);
    const [{ entries }] = (
      await w.money('owner').query('documentMoney', { kind: 'customer_deposit', id: kept })
    ).rows;
    return new Told(
      entries.map((e: { kind: string; amount: number }) => `${e.kind} ${String(e.amount)}`).sort(),
    );
  },
  'the Titipan held for everyone, two of them one customer': async (w) => {
    const heldNow = async () => (await w.money('owner').query('depositsHeld', {})).rows[0];
    const before = await heldNow();
    const { joined } = await joinedDeposits(w);
    await givenBack(w, joined, 120_000);
    const after = await heldNow();
    return new Told([after.total - before.total, after.customers - before.customers]);
  },
  'a joined customer separated once their own Titipan paid for the other': async (w) => {
    const { joined } = await joinedDeposits(w);
    await givenBack(w, joined, 120_000);
    return separate(w, joined);
  },
  'a customer who is not there separated': (w) => separate(w, NOBODY),
  'a joined customer written down again': async (w) => {
    const { kept } = await joinedDeposits(w);
    return new Told((await customer(w)) === kept);
  },
  'joined customers found at the till': async (w) => {
    await joinedDeposits(w);
    const { rows } = await w.sales('counter').query('saleCustomers', { text: 'Uji' });
    return new Told(
      rows.map((row) => [row.name, row.joined.map((one: { name: string }) => one.name)]),
    );
  },
  'a sale paid with more Titipan than is left': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId, { amount: 30_000 });
    return sold(w, customerId, 'deposit');
  },
  'a sale paid with the Titipan of a joined customer': async (w) => {
    const { joined, kept } = await joinedDeposits(w);
    await givenBack(w, kept, 50_000);
    await sold(w, kept, 'deposit');
    return new Told([kept === joined, (await depositNow(w, kept)).what]);
  },
  'money given back into Titipan that paid nothing': async (w) => {
    await dp(w);
    return w.money('owner').run('refund', {
      document: w.ticket,
      account: 'customer_deposits',
      amount: 5_000,
      reason: 'Diminta',
    });
  },
  'more than two joined customers left given back': async (w) =>
    givenBack(w, (await joinedDeposits(w)).kept, 170_000),
  'a joined customer separated, each Titipan whole': async (w) => {
    const { joined, kept } = await joinedDeposits(w);
    await separate(w, joined);
    return depositNow(w, kept);
  },
  'a joined customer separated once one Titipan paid for the other': async (w) => {
    const { joined, kept } = await joinedDeposits(w);
    await givenBack(w, kept, 120_000);
    return separate(w, joined);
  },
  'an old Titipan for two with no number': async (w) => {
    await oldDeposit(w, await customer(w, null)).catch(() => undefined);
    return oldDeposit(w, await customer(w, null));
  },
  'an old Titipan for a customer who is not there': (w) => oldDeposit(w, NOBODY),
  'an old Titipan by a manager': async (w) => oldDeposit(w, await customer(w), {}, 'manager'),
  'an old Titipan by the counter': async (w) => oldDeposit(w, await customer(w), {}, 'counter'),
  'an old Titipan cancelled': async (w) => {
    const customerId = await customer(w);
    await voidDeposit(w, await oldDeposit(w, customerId));
    return depositNow(w, customerId);
  },
  'an old Titipan cancelled, then written again': async (w) => {
    const customerId = await customer(w);
    await voidDeposit(w, await oldDeposit(w, customerId));
    await oldDeposit(w, customerId);
    return depositNow(w, customerId);
  },
  'an old Titipan cancelled twice': async (w) => {
    const entryId = await oldDeposit(w, await customer(w));
    await voidDeposit(w, entryId);
    return voidDeposit(w, entryId);
  },
  'an old Titipan that is not there cancelled': (w) => voidDeposit(w, NOBODY),
  'an old Titipan cancelled by a manager': async (w) =>
    voidDeposit(w, await oldDeposit(w, await customer(w)), 'manager'),
  'an old Titipan cancelled after some was given back': async (w) => {
    const customerId = await customer(w);
    const entryId = await oldDeposit(w, customerId);
    await givenBack(w, customerId, 10_000);
    return voidDeposit(w, entryId);
  },
  'an old Titipan given back': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    await givenBack(w, customerId, 30_000);
    return moneyOf(w, { kind: 'customer_deposit', id: customerId });
  },
  'an old Titipan given back past what is left': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    await givenBack(w, customerId, 30_000);
    return givenBack(w, customerId, 60_000);
  },
  'an old Titipan given back by the counter': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    return givenBack(w, customerId, 30_000, 'counter');
  },
  'an old Titipan given back by a manager': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    return givenBack(w, customerId, 30_000, 'manager');
  },
  'a Titipan taken in, then given back past what is left': async (w) => {
    const customerId = await customer(w);
    await w.money('counter').run('receivePayments', {
      document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
      payments: [{ account: 'cash', amount: 50_000 }],
    });
    return givenBack(w, customerId, 60_000);
  },
  'a Titipan from a customer with no number': async (w) =>
    w.money('counter').run('receivePayments', {
      document: { kind: 'customer_deposit', id: await customer(w, null), label: 'Titipan' },
      payments: [{ account: 'cash', amount: 50_000 }],
    }),
  'a Titipan that paid a sale, then given back past what is left': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    await sold(w, customerId, 'deposit');
    return givenBack(w, customerId, 60_000);
  },
  'what a Titipan reads as once it paid a sale': async (w) => {
    const customerId = await customer(w);
    await oldDeposit(w, customerId);
    await sold(w, customerId, 'deposit');
    return moneyOf(w, { kind: 'customer_deposit', id: customerId });
  },
  'an old bon that stands lowered': (w) => loweredBon(w),
  'a bill lowered': async (w) => {
    const document = await onBon(w);
    await lowered(w, document, 20_000);
    return moneyOf(w, document);
  },
  'a bill lowered past what it charged': async (w) => lowered(w, await onBon(w), 90_000),
  'a bill lowered by a manager': async (w) => lowered(w, await onBon(w), 20_000, 'manager'),
  'a bill lowered by the counter': async (w) => lowered(w, await onBon(w), 20_000, 'counter'),
  'a bill that is not there lowered': (w) =>
    w.money('owner').run('reduceCharge', {
      document: { ...w.ticket, id: NOBODY },
      amount: 1_000,
      reason: 'x',
    }),
  'a servisan not charged yet lowered': (w) =>
    w.money('owner').run('reduceCharge', { document: w.ticket, amount: 1_000, reason: 'Potongan' }),
  'account kind changed': (w) =>
    w.money('owner').run('saveAccount', { accountId: w.bank.slice(8), kind: 'qris', name: 'BRI' }),
  'main drawer off': (w) =>
    w.money('owner').run('saveDrawer', { drawer: 'cash', name: 'Laci', active: false }),
  'use drawer switched off': async (w) => {
    await w.money('owner').run('saveDrawer', { drawer: w.second, name: 'Laci 2', active: false });
    return move(w, 'owner', { kind: 'float', amount: 10_000, drawer: w.second });
  },
  'deposit to bank off': async (w) => {
    await w.money('owner').run('saveAccount', {
      accountId: w.bank.slice(8),
      kind: 'transfer',
      name: 'BRI',
      active: false,
    });
    return move(w, 'owner', { kind: 'deposit', amount: 10_000, account: w.bank });
  },
  'receive on nothing': (w) =>
    w.money('counter').run('receivePayments', {
      document: { kind: 'repair.ticket', id: NOBODY, label: 'X' },
      payments: [{ account: 'cash', amount: 10_000 }],
    }),
  'loan paid above': async (w) => {
    const { id } = await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_received', name: 'KUR', amount: 1_000_000, source: w.bank },
    });
    return w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_paid', loanId: id, amount: 2_000_000, interest: 0, source: w.bank },
    });
  },
  'loan void paid': async (w) => {
    const { id } = await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_received', name: 'KUR', amount: 1_000_000, source: w.bank },
    });
    await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_paid', loanId: id, amount: 200_000, interest: 0, source: w.bank },
    });
    return w.money('owner').run('voidBookEntry', { entryId: id, reason: 'x' });
  },
  'PPh final paid twice for one month': async (w) => {
    const pay = () =>
      w.money('owner').run('recordBookEntry', {
        entry: {
          kind: 'tax_paid',
          taxMonth: storeMonth(w.now()),
          amount: 50_000,
          source: w.bank,
        },
      });
    const { id } = await pay();
    await w.money('owner').run('voidBookEntry', { entryId: id, reason: 'x' });
    await pay();
    return pay();
  },
  'PPh final paid for a month still to come': (w) =>
    w.money('owner').run('recordBookEntry', {
      entry: {
        kind: 'tax_paid',
        taxMonth: monthAfter(storeMonth(w.now())),
        amount: 50_000,
        source: w.bank,
      },
    }),
  'a loan instalment set, on a loan cancelled': async (w) => {
    const { id } = await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_received', name: 'KUR', amount: 1_000_000, source: w.bank },
      due: { day: 5, installment: 100_000 },
    });
    const set = (due: object | null) => w.money('owner').run('setLoanDue', { loanId: id, due });
    await set(null);
    await set({ day: 7, installment: 200_000 });
    await w.money('owner').run('voidBookEntry', { entryId: id, reason: 'x' });
    return set(null);
  },
  'records entered late, on a day they may stand on': async (w) => {
    const ago = (days: number) => addStoreDays(storeDayOf(w.now()), -days);
    await move(w, 'owner', { kind: 'withdrawal', amount: 10_000, drawer: w.bank, on: ago(2) });
    const { id } = await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_received', name: 'KUR', amount: 90_000, source: w.bank, on: ago(5) },
    });
    return w.money('owner').run('recordBookEntry', {
      entry: {
        kind: 'loan_paid',
        loanId: id,
        amount: 10_000,
        interest: 0,
        source: w.bank,
        on: ago(6),
      },
    });
  },
  'a line of the bank’s file recorded, on the bank’s word': (w) =>
    move(w, 'owner', { kind: 'expense', amount: 15_000, drawer: w.bank, bankLine: 'BIAYA ADM' }),
  'a line of the bank’s file does not stand in for a receipt from the drawer': (w) =>
    move(w, 'owner', { kind: 'expense', amount: 15_000, bankLine: 'BIAYA ADM' }),
  'rent paid from the drawer for months to come': (w) =>
    move(w, 'owner', {
      kind: 'expense',
      amount: 12_000,
      receipt: w.receipt(),
      months: { from: addMonths(storeMonth(w.now()), 1), count: 12 },
    }),
  'months too far from the payment': (w) =>
    move(w, 'owner', {
      kind: 'expense',
      amount: 12_000,
      receipt: w.receipt(),
      months: { from: addMonths(storeMonth(w.now()), 13), count: 3 },
    }),
  'a drawer move entered late': (w) =>
    move(w, 'owner', { kind: 'float', amount: 10_000, on: storeDayOf(w.now() - 86_400_000) }),
  'a record from tomorrow': (w) =>
    move(w, 'owner', { kind: 'float', amount: 10_000, drawer: w.bank, on: '2099-01-01' }),
  'the owner takes money from the bank, and puts money in': async (w) => {
    await move(w, 'owner', { kind: 'float', amount: 50_000, drawer: w.bank });
    await move(w, 'owner', { kind: 'withdrawal', amount: 90_000_000, drawer: w.bank });
  },
  'a cashier takes money from the bank': (w) =>
    move(w, 'counter', { kind: 'withdrawal', amount: 10_000, drawer: w.bank }),
  'book void twice': async (w) => {
    const { id } = await w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_received', name: 'KUR', amount: 1_000_000, source: w.bank },
    });
    const go = () => w.money('owner').run('voidBookEntry', { entryId: id, reason: 'x' });
    await go();
    return go();
  },
  'costs that pass the limit together': async (w) => {
    await move(w, 'counter', { kind: 'expense', amount: 300_000, receipt: w.receipt() });
    const drawer = w.second;
    return move(w, 'counter', { kind: 'expense', amount: 300_000, drawer, receipt: w.receipt() });
  },
  'a cost above the limit the owner set': async (w) => {
    await w.money('owner').run('setCostLimit', { amount: 50_000 });
    return move(w, 'counter', { kind: 'expense', amount: 60_000, receipt: w.receipt() });
  },
  'the limit set by a manager': (w) => w.money('manager').run('setCostLimit', { amount: 50_000 }),
  'draw over limit by a store owner': (w) =>
    move(w, 'storeOwner', { kind: 'withdrawal', amount: 700_000 }),
  'a check left open': async (w) => {
    await w.money('counter').run('countCash', { counted: (await held(w)) - 50_000 });
    return w.money('counter').run('countCash', { counted: 1 });
  },
  'a check followed with a reason': async (w) => {
    const counted = (await held(w)) - 50_000;
    const { entryId } = await w.money('counter').run('countCash', { counted });
    return w.money('counter').run('countCash', { counted, checkedCount: entryId, note: 'Kurang' });
  },
  'an account cost over what the drawer holds': (w) =>
    move(w, 'owner', { kind: 'expense', amount: 90_000_000, drawer: w.bank, receipt: w.receipt() }),
  'a DP': (w) =>
    w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: 'cash', amount: 10_000 }],
    }),
  'a DP above the price': (w) =>
    w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: 'cash', amount: 90_000_000 }],
    }),
  'a DP with too little handed over': (w) =>
    w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: 'cash', amount: 10_000, tendered: 5_000 }],
    }),
  'a DP by card with no code': (w) =>
    w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: w.edc, amount: 10_000 }],
    }),
  'a DP cancelled twice': async (w) => {
    const entryId = await dp(w);
    const go = () => w.money('owner').run('voidPayment', { entryId, reason: 'Salah' });
    await go();
    return go();
  },
  'a DP cancelled by the counter': async (w) =>
    w.money('counter').run('voidPayment', { entryId: await dp(w), reason: 'Salah' }),
  'a DP cancelled as a cash move': async (w) =>
    w.money('owner').run('voidCashMove', { entryId: await dp(w), reason: 'Salah' }),
  'a DP given back, then cancelled': async (w) => {
    const entryId = await dp(w);
    await w
      .money('owner')
      .run('refund', { document: w.ticket, account: 'cash', amount: 10_000, reason: 'Batal' });
    return w.money('owner').run('voidPayment', { entryId, reason: 'Salah' });
  },
  'a cash DP checked on the statement': async (w) =>
    w.money('owner').run('checkPayment', { entryId: await dp(w), outcome: 'matched' }),
  'a card machine settled': (w) => settle(w, 'counter'),
  'a bank account settled as a card machine': (w) => settle(w, 'counter', { account: w.bank }),
  'an unknown card machine settled': (w) => settle(w, 'counter', { account: `account:${NOBODY}` }),
  'one slip on two settlements': async (w) => {
    const receipt = w.receipt();
    await settle(w, 'counter', { receipt });
    return settle(w, 'counter', { receipt });
  },
  'a slip put right': async (w) => fixSlip(w, 'counter', (await settle(w, 'counter')).entryId),
  'a slip put right by someone else': async (w) =>
    fixSlip(w, 'manager', (await settle(w, 'counter')).entryId),
  'a slip put right once checked': async (w) => {
    const { entryId } = await settle(w, 'counter');
    await w.money('owner').run('checkPayment', { entryId, outcome: 'matched' });
    return fixSlip(w, 'counter', entryId);
  },
  'a settlement that is not there put right': (w) => fixSlip(w, 'counter', NOBODY),
  'a settlement cancelled twice': async (w) => {
    const { entryId } = await settle(w, 'counter');
    const go = () => w.money('owner').run('voidCardSettlement', { entryId, reason: 'Salah' });
    await go();
    return go();
  },
  'a settlement cancelled by the counter': async (w) =>
    w.money('counter').run('voidCardSettlement', {
      entryId: (await settle(w, 'counter')).entryId,
      reason: 'Salah',
    }),
  'two categories of one name': async (w) => {
    await w.money('owner').run('saveCategory', { kind: 'expense', name: 'Galon' });
    return w.money('owner').run('saveCategory', { kind: 'expense', name: 'galon ' });
  },
  'cash into a drawer of another role': async (w) => {
    await theirs(w);
    return move(w, 'counter', { kind: 'float', amount: 10_000, drawer: w.second });
  },
  'cash moved to a drawer of another role': async (w) => {
    await theirs(w);
    return move(w, 'counter', { kind: 'transfer', amount: 10_000, account: w.second });
  },
  'a count of a drawer of another role': async (w) => {
    await theirs(w);
    return w.money('counter').run('countCash', { counted: 100_000, drawer: w.second });
  },
  'a DP into a drawer of another role': async (w) => {
    await theirs(w);
    return w.money('counter').run('receivePayments', {
      document: w.ticket,
      payments: [{ account: w.second, amount: 10_000 }],
    });
  },
  'the owner uses every drawer': async (w) => {
    await theirs(w);
    return move(w, 'owner', { kind: 'withdrawal', amount: 10_000, drawer: w.second });
  },
  'a month skipped twice': async (w) => {
    const go = async () =>
      w.money('owner').run('skipRecurringMonth', { id, month: storeMonth(w.now()) });
    const { id } = await w
      .money('owner')
      .run('saveRecurringCost', { name: 'Sewa', category: null, amount: 100_000, dueDay: 1 });
    await go();
    return go();
  },
  'a month recorded after it was skipped': async (w) => {
    const { id } = await w
      .money('owner')
      .run('saveRecurringCost', { name: 'Sewa', category: null, amount: 100_000, dueDay: 1 });
    const recurring = { id, month: storeMonth(w.now()) };
    await w.money('owner').run('skipRecurringMonth', recurring);
    return move(w, 'owner', { kind: 'expense', amount: 10_000, receipt: w.receipt(), recurring });
  },
  'a month of an unknown cost': (w) =>
    move(w, 'owner', {
      kind: 'expense',
      amount: 10_000,
      receipt: w.receipt(),
      recurring: { id: NOBODY, month: storeMonth(w.now()) },
    }),
  'a loan paid that is not there': (w) =>
    w.money('owner').run('recordBookEntry', {
      entry: { kind: 'loan_paid', loanId: NOBODY, amount: 2_000, interest: 0, source: w.bank },
    }),
  'a starting balance twice': async (w) => {
    const go = () =>
      w.money('owner').run('recordBookEntry', {
        entry: { kind: 'opening_balance', amount: 5_000_000, source: w.bank },
      });
    await go();
    return go();
  },
  'a fee of a bank account, which keeps none': (w) => fee(w, { accountId: accountOf(w.bank) }),
  'a fee of a method that is not there': (w) => fee(w, { accountId: NOBODY }),
  'a fee set for the store on a shared method': async (w) => {
    const { accountId } = await central(w, { kind: 'qris', name: 'QRIS pusat' });
    return fee(w, { accountId });
  },
  'a fee from too long ago': async (w) =>
    fee(w, { accountId: await qrisOf(w), from: storeDayOf(w.now() - 40 * 86_400_000) }),
  'a fee from tomorrow': async (w) =>
    fee(w, { accountId: await qrisOf(w), from: storeDayOf(w.now() + 86_400_000) }),
  'a fee set, and a shared one': async (w) => {
    await fee(w, { accountId: await qrisOf(w) });
    const { accountId } = await central(w, { kind: 'qris', name: 'QRIS pusat' });
    await fee(w, { accountId, percent: 30 }, 'setCentralMethodFee');
    const { rows } = await w.money('owner').query('methodFees', {});
    return rows.filter((row: { accountId: string }) => row.accountId === accountId)[0];
  },
  'money from a bank into the drawer': (w) => fromBank(w, { to: 'cash', fee: 6_500 }),
  'money from a QRIS into a bank': async (w) =>
    fromBank(w, { from: `account:${await qrisOf(w)}`, to: w.bank }),
  'money from a bank into the same one': (w) => fromBank(w, { to: w.bank }),
  'money from a bank into a QRIS': async (w) => fromBank(w, { to: `account:${await qrisOf(w)}` }),
  'money from the drawer as if a bank': (w) => fromBank(w, { from: w.second, to: w.bank }),
  'money from an unknown account': (w) => fromBank(w, { from: `account:${NOBODY}`, to: 'cash' }),
  'money from a bank taken back, twice': async (w) => {
    const { entryId } = await fromBank(w, { to: 'cash', fee: 6_500 });
    const go = () => w.money('owner').run('voidCashMove', { entryId, reason: 'x' });
    await go();
    return go();
  },
  'money between accounts taken back, twice': async (w) => {
    const from = `account:${await qrisOf(w)}`;
    const { entryId } = await fromBank(w, { from, to: w.bank, fee: 6_500 });
    const go = () => w.money('owner').run('voidBankMove', { entryId, reason: 'x' });
    await go();
    return go();
  },
  'a book entry that is not there': (w) =>
    w.money('owner').run('voidBookEntry', { entryId: NOBODY, reason: 'x' }),
};

const read = async (w: World) => ({ drawer: await held(w) });

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const real = await ending(await realWorld(Object.keys(STEPS).indexOf(name) + 1), step, read);
  expect(await ending(await madeUpWorld(), step, read)).toBe(real);
});

test('every command of Kas is done in both stores', () => {
  expect([...ran].sort()).toEqual(Object.keys(moneyModule.commands).sort());
});
