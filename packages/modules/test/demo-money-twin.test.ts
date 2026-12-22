/**
 * The made-up store (Latihan and the previews) keeps its own ledger, so what the real Kas refuses is
 * written there a second time (money/demo-rules.ts). Each step here is done in both, by the same
 * person: they refuse for the same reason, or both let it through and the drawer moves the same.
 */
import { bindModulePort, refusalKeyOf } from '@bolusi/core';
import { storeMonth } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { moneyModule } from '../src/index.js';
import { demoRepairRuntime, demoMedia, type DemoRepairRole } from '../src/repair/demo.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- each step reads its own command's answer */
interface Port {
  run(name: string, input: unknown): Promise<any>;
  query(name: string, input: unknown): Promise<{ readonly rows: readonly any[] }>;
}

interface World {
  readonly money: (role: DemoRepairRole) => Port;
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

const NOBODY = '01920000-0000-7000-8000-0000000fffff';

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

async function realStore(seed: number): Promise<World> {
  const h: RepairHarness = await openRepairHarness(seed);
  const people: Record<DemoRepairRole, string> = {
    owner: h.ownerId,
    storeOwner: h.storeOwnerId,
    manager: h.managerId,
    counter: h.cashierId,
    technician: h.technicianId,
  };
  const money = (role: DemoRepairRole) =>
    bindModulePort(moneyModule, h.runtime, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      deviceId: h.deviceId,
      userId: people[role],
    }) as unknown as Port;
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.money('moveCash', { kind: 'float', amount: 2_000_000, reason: 'Modal' }, h.ownerId);
  return {
    money,
    receipt: () => h.photo(1),
    technicians: 'role-technician',
    now: h.now,
    ...(await accounts(money)),
    ticket: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
    close: h.close,
  };
}

async function madeUpStore(): Promise<World> {
  const now = Date.now();
  const demo = demoRepairRuntime('owner', { now }) as unknown as {
    readonly money: Port;
    actAs(role: DemoRepairRole): void;
  };
  const money = (role: DemoRepairRole): Port => ({
    run: (name, input) => (demo.actAs(role), demo.money.run(name, input)),
    query: (name, input) => (demo.actAs(role), demo.money.query(name, input)),
  });
  return {
    money,
    receipt: () => demoMedia(),
    technicians: 'role-teknisi',
    now: () => now,
    ...(await accounts(money)),
    ticket: { kind: 'repair.ticket', id: 't-1', label: 'K7Q-0001' },
    close: () => Promise.resolve(),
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
  'cost empty reason': (w) => move(w, 'owner', { kind: 'expense', amount: 10_000, reason: '  ' }),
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
  'settle no count': (w) =>
    w.money('owner').run('adjustCash', { countId: null, amount: -5_000, reason: 'Hilang' }),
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
    return move(w, 'counter', { kind: 'withdrawal', amount: 300_000 });
  },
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
  'a book entry that is not there': (w) =>
    w.money('owner').run('voidBookEntry', { entryId: NOBODY, reason: 'x' }),
};

/** How a step ended: why it was refused, or what it did to the main drawer. */
async function ending(w: World, step: (w: World) => Promise<unknown>): Promise<string> {
  const before = await held(w);
  try {
    await step(w);
    return `the drawer moved ${String((await held(w)) - before)}`;
  } catch (error) {
    return refusalKeyOf(error) ?? (error as { readonly code?: string }).code ?? String(error);
  } finally {
    await w.close();
  }
}

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const real = await ending(await realStore(Object.keys(STEPS).indexOf(name) + 1), step);
  expect(await ending(await madeUpStore(), step)).toBe(real);
});
