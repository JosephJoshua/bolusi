/**
 * The made-up store (Latihan and the previews) pays people with rules of its own beside the real
 * commands: whose pay someone may touch, what a kasbon and a month's pay are held to, and the
 * drawer they leave. Each step here is done in both stores, by the same person: they refuse for the
 * same reason, or both let it through and the drawer, the kasbon and what is owed move the same.
 */
import { storeClock, storeTime } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { monthOf } from '../src/pay/queries.js';
import type { DemoRepairRole } from '../src/repair/demo.js';
import {
  ending,
  madeUpStore,
  NOBODY,
  realStore,
  settledCount,
  type TwinStore,
} from './support/twin-stores.js';

type Fields = Readonly<Record<string, unknown>>;

interface World extends TwinStore {
  /** A technician on Rp 2.000.000 a month, with no kasbon and no commission waiting. */
  readonly worker: string;
  readonly bank: string;
  readonly month: string;
}

/** The month `back` before this one. */
function monthBack(at: number, back: number): string {
  const { year, month } = storeClock(at);
  return monthOf(storeTime(year, month - back, 15));
}

async function staffed(store: TwinStore): Promise<World> {
  const worker = store.userOf('technician');
  const owner = store.pay('owner');
  await store.money('owner').run('moveCash', { kind: 'float', amount: 3_000_000, reason: 'Gaji' });
  await owner.run('setStoreCommission', { commissionPercent: null });
  await owner.run('setTerms', { userId: worker, salary: 2_000_000, commissionPercent: null });
  const { accountId } = await store
    .money('owner')
    .run('saveAccount', { kind: 'transfer', name: 'BRI uji' });
  return {
    ...store,
    worker,
    bank: `account:${accountId as string}`,
    month: monthBack(store.now(), 0),
  };
}

async function read(w: World) {
  const [drawer] = (await w.money('owner').query('cashDrawer', {})).rows;
  const [kasbon] = (await w.pay('owner').query('kasbon', { userId: w.worker })).rows;
  const [person] = (await w.pay('owner').query('payPerson', { userId: w.worker, at: w.now() }))
    .rows;
  return {
    cash: drawer.expected,
    kasbon: kasbon.balance,
    commission: person.commission.owed,
    paid: person.paidThisMonth ? 1 : 0,
  };
}

const as =
  (name: string, fields: (w: World) => Fields) =>
  (w: World, over: Fields = {}, role: DemoRepairRole = 'owner') =>
    w.pay(role).run(name, { ...fields(w), ...over });

const give = as('giveAdvance', (w) => ({
  userId: w.worker,
  amount: 600_000,
  account: 'cash',
  reason: 'Sewa kamar',
  installment: 200_000,
}));
const repay = as('repayAdvance', (w) => ({
  userId: w.worker,
  amount: 100_000,
  account: 'cash',
  note: null,
}));
const writeOff = as('writeOffAdvance', (w) => ({ userId: w.worker, reason: 'Akan keluar' }));
const payMonth = as('payMonth', (w) => ({
  userId: w.worker,
  month: w.month,
  salary: 2_000_000,
  deduction: 0,
  account: 'cash',
  note: null,
  at: w.now(),
}));
const adjust = as('adjustCommission', (w) => ({
  userId: w.worker,
  amount: 50_000,
  reason: 'Bonus',
}));
const leave = as('recordLeave', (w) => ({
  userId: w.worker,
  kind: 'cuti',
  fromDay: `${w.month}-15`,
  days: 2,
  note: null,
}));
const REASON = { reason: 'Salah catat' };

/** The month's pay, and how to cancel it as its screen does. */
async function paid(w: World, over: Fields = {}) {
  const { payoutId, paid: amount } = await payMonth(w, over);
  const [{ repayments }] = (await w.pay('owner').query('kasbon', { userId: w.worker })).rows;
  const repaymentId =
    repayments.find((row: { payoutId: string | null }) => row.payoutId === payoutId)?.id ?? null;
  return { payoutId, paid: amount, repaymentId };
}

/** Does the same twice; how the second ended is the step's. */
async function twice(step: () => Promise<unknown>): Promise<unknown> {
  await step();
  return step();
}

const STEPS: Readonly<Record<string, (w: World) => Promise<unknown>>> = {
  // ── what someone is paid ──
  'terms set by a manager': (w) =>
    w.pay('manager').run('setTerms', { userId: w.worker, salary: 1_000_000 }),
  'their own terms set by an owner': (w) =>
    w.pay('owner').run('setTerms', { userId: w.userOf('owner'), salary: 1_000_000 }),
  'terms of someone who does not work here': (w) =>
    w.pay('owner').run('setTerms', { userId: NOBODY, salary: 1_000_000 }),
  'BPJS terms of someone who does not work here': (w) =>
    w.pay('owner').run('setBpjsTerms', { userId: NOBODY, programmes: ['jkk'], wage: null }),
  'PTKP of someone who does not work here': (w) =>
    w.pay('owner').run('setTaxTerms', { userId: NOBODY, ptkp: 'TK/0' }),
  'commission added by hand': (w) => adjust(w),
  'commission of nothing added by hand': (w) => adjust(w, { amount: 0 }),
  'commission added by a manager': (w) => adjust(w, {}, 'manager'),
  'commission added for someone who does not work here': (w) => adjust(w, { userId: NOBODY }),
  'their own commission added by an owner': (w) => adjust(w, { userId: w.userOf('owner') }),

  // ── kasbon ──
  'a kasbon': (w) => give(w),
  'a kasbon by a manager within the limit': (w) => give(w, {}, 'manager'),
  'a kasbon by a manager above the limit': (w) => give(w, { amount: 1_500_000 }, 'manager'),
  'two kasbon by a manager, above the limit together': (w) => twice(() => give(w, {}, 'manager')),
  'a kasbon by the counter': (w) => give(w, {}, 'counter'),
  'a kasbon for themselves': (w) => give(w, { userId: w.userOf('manager') }, 'manager'),
  'a kasbon for someone who does not work here': (w) => give(w, { userId: NOBODY }),
  'a kasbon with an installment above it': (w) => give(w, { installment: 700_000 }),
  'a kasbon of more than the drawer holds': (w) => give(w, { amount: 90_000_000 }),
  'a kasbon from a bank': (w) => give(w, { account: w.bank }),
  'a kasbon from a bank by a manager': (w) => give(w, { account: w.bank }, 'manager'),
  'a kasbon from an account that is not there': (w) => give(w, { account: `account:${NOBODY}` }),
  "a kasbon from the owner's own money": (w) => give(w, { account: 'owner_capital' }),
  "a kasbon from the owner's own money by a manager": (w) =>
    give(w, { account: 'owner_capital' }, 'manager'),
  'a kasbon from before Bolusi': (w) => give(w, { account: 'opening_balance' }),
  'a kasbon from before Bolusi by a manager': (w) =>
    give(w, { account: 'opening_balance' }, 'manager'),
  'a second kasbon from before Bolusi': (w) => twice(() => give(w, { account: 'opening_balance' })),
  'a kasbon cancelled': async (w) =>
    w.pay('owner').run('voidAdvance', { id: (await give(w)).advanceId, ...REASON }),
  'a kasbon cancelled twice': async (w) => {
    const { advanceId } = await give(w);
    return twice(() => w.pay('owner').run('voidAdvance', { id: advanceId, ...REASON }));
  },
  'a kasbon cancelled by a manager': async (w) =>
    w.pay('manager').run('voidAdvance', { id: (await give(w)).advanceId, ...REASON }),
  'a kasbon cancelled after some came back': async (w) => {
    const { advanceId } = await give(w);
    await repay(w);
    return w.pay('owner').run('voidAdvance', { id: advanceId, ...REASON });
  },
  'a kasbon cancelled after its drawer was settled': async (w) => {
    const { advanceId } = await give(w);
    await settledCount(w);
    return w.pay('owner').run('voidAdvance', { id: advanceId, ...REASON });
  },
  'a kasbon that is not there cancelled': (w) =>
    w.pay('owner').run('voidAdvance', { id: NOBODY, ...REASON }),

  // ── kasbon paid back ──
  'a kasbon paid back in part': async (w) => (await give(w), repay(w)),
  'more paid back than is owed': async (w) => (await give(w), repay(w, { amount: 900_000 })),
  'paid back with no kasbon': (w) => repay(w),
  'paid back into a bank': async (w) => (await give(w), repay(w, { account: w.bank })),
  'paid back into a bank by a manager': async (w) => (
    await give(w),
    repay(w, { account: w.bank }, 'manager')
  ),
  'paid back to a manager': async (w) => (await give(w), repay(w, {}, 'manager')),
  'paid back to the counter': async (w) => (await give(w), repay(w, {}, 'counter')),
  'their own kasbon paid back by a manager': async (w) => {
    await give(w, { userId: w.userOf('manager') });
    return repay(w, { userId: w.userOf('manager') }, 'manager');
  },
  'a repayment cancelled': async (w) => {
    await give(w);
    return w.pay('owner').run('voidRepayment', { id: (await repay(w)).repaymentId, ...REASON });
  },
  'a repayment cancelled by a manager': async (w) => {
    await give(w);
    return w.pay('manager').run('voidRepayment', { id: (await repay(w)).repaymentId, ...REASON });
  },
  'a repayment cancelled twice': async (w) => {
    await give(w);
    const { repaymentId } = await repay(w);
    return twice(() => w.pay('owner').run('voidRepayment', { id: repaymentId, ...REASON }));
  },
  'a repayment cancelled after its drawer was settled': async (w) => {
    await give(w);
    const { repaymentId } = await repay(w);
    await settledCount(w);
    return w.pay('owner').run('voidRepayment', { id: repaymentId, ...REASON });
  },
  'a repayment that is not there cancelled': (w) =>
    w.pay('owner').run('voidRepayment', { id: NOBODY, ...REASON }),
  'a kasbon written off': async (w) => (await give(w), writeOff(w)),
  'a kasbon written off by a manager': async (w) => (await give(w), writeOff(w, {}, 'manager')),
  'nothing written off': (w) => writeOff(w),
  'a write-off cancelled': async (w) => {
    await give(w);
    return w.pay('owner').run('voidRepayment', { id: (await writeOff(w)).repaymentId, ...REASON });
  },

  // ── a month's pay ──
  "a month's pay": (w) => payMonth(w),
  "a month's pay by a manager": (w) => payMonth(w, {}, 'manager'),
  "a month's pay twice": (w) => twice(() => payMonth(w)),
  'an owner paying themselves': (w) => payMonth(w, { userId: w.userOf('owner') }),
  'pay for someone who does not work here': (w) => payMonth(w, { userId: NOBODY }),
  'pay above the salary': (w) => payMonth(w, { salary: 2_500_000 }),
  'pay below the salary with no note': (w) => payMonth(w, { salary: 1_500_000 }),
  'pay below the salary with a note': (w) =>
    payMonth(w, { salary: 1_500_000, note: 'Masuk pertengahan bulan' }),
  'pay for next month': (w) => payMonth(w, { month: monthBack(w.now(), -1) }),
  'pay for two months ago': (w) => payMonth(w, { month: monthBack(w.now(), 2) }),
  'pay for three months ago': (w) => payMonth(w, { month: monthBack(w.now(), 3) }),
  'pay from a bank': (w) => payMonth(w, { account: w.bank }),
  "pay from the owner's own money": (w) => payMonth(w, { account: 'owner_capital' }),
  'pay from an account that is not there': (w) => payMonth(w, { account: `account:${NOBODY}` }),
  'more pay than the drawer holds': async (w) => {
    await w.pay('owner').run('setTerms', { userId: w.worker, salary: 90_000_000 });
    return payMonth(w, { salary: 90_000_000 });
  },
  'pay with commission': async (w) => (await adjust(w), payMonth(w)),
  'pay with commission taken back': async (w) => (
    await adjust(w, { amount: -50_000 }),
    payMonth(w)
  ),
  'pay less an installment': async (w) => (await give(w), payMonth(w, { deduction: 200_000 })),
  'pay less more than the kasbon': async (w) => (
    await give(w),
    payMonth(w, { deduction: 900_000 })
  ),
  'pay that all goes to the kasbon': async (w) => {
    await give(w, { amount: 2_500_000, installment: 2_500_000 });
    return payMonth(w, { deduction: 2_500_000 });
  },
  'pay with BPJS': async (w) => {
    const owner = w.pay('owner');
    const [{ rates }] = (await owner.query('bpjsSetting', { at: w.now() })).rows;
    await owner.run('setBpjs', { on: true, rates });
    await owner.run('setBpjsTerms', {
      userId: w.worker,
      programmes: ['kesehatan', 'jht'],
      wage: null,
    });
    return payMonth(w);
  },
  "a month's pay cancelled": async (w) => {
    await give(w);
    const cancel = await paid(w, { deduction: 200_000 });
    return w.pay('owner').run('voidPayout', { ...cancel, ...REASON });
  },
  "a month's pay cancelled twice": async (w) => {
    const cancel = await paid(w);
    return twice(() => w.pay('owner').run('voidPayout', { ...cancel, ...REASON }));
  },
  "a month's pay cancelled after its drawer was settled": async (w) => {
    const cancel = await paid(w);
    await settledCount(w);
    return w.pay('owner').run('voidPayout', { ...cancel, ...REASON });
  },
  "a month's pay cancelled with a newer one standing": async (w) => {
    const cancel = await paid(w, { month: monthBack(w.now(), 2) });
    await payMonth(w);
    return w.pay('owner').run('voidPayout', { ...cancel, ...REASON });
  },
  'an installment cancelled without its pay': async (w) => {
    await give(w);
    const { repaymentId } = await paid(w, { deduction: 200_000 });
    return w.pay('owner').run('voidRepayment', { id: repaymentId, ...REASON });
  },
  'pay that is not there cancelled': (w) =>
    w.pay('owner').run('voidPayout', { payoutId: NOBODY, repaymentId: null, paid: 1, ...REASON }),

  // ── leave ──
  'leave recorded by a manager': (w) => leave(w, {}, 'manager'),
  'leave recorded by the counter': (w) => leave(w, {}, 'counter'),
  'their own leave recorded by a manager': (w) =>
    leave(w, { userId: w.userOf('manager') }, 'manager'),
  'leave of someone who does not work here': (w) => leave(w, { userId: NOBODY }),
  'leave cancelled twice': async (w) => {
    const { leaveId } = await leave(w);
    return twice(() => w.pay('owner').run('voidLeave', { id: leaveId }));
  },
  'leave that is not there cancelled': (w) => w.pay('owner').run('voidLeave', { id: NOBODY }),
};

test.each(Object.entries(STEPS))('%s', async (name, step) => {
  const { store } = await realStore(Object.keys(STEPS).indexOf(name) + 1);
  const real = await ending(await staffed(store), step, read);
  expect(await ending(await staffed(await madeUpStore(true)), step, read)).toBe(real);
});
