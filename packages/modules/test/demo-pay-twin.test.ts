/**
 * The made-up store (Latihan and the previews) pays people with rules of its own beside the real
 * commands: whose pay someone may touch, what a kasbon and a month's pay are held to, and the
 * drawer they leave. Each step here is done in both stores, by the same person: they refuse for the
 * same reason, or both let it through and the drawer, the kasbon and what is owed move the same.
 */
import { storeClock, storeDayOf, storeTime } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { payModule } from '../src/index.js';
import { monthOf } from '../src/pay/queries.js';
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

const ran = new Set<string>();
const note = noting(ran);

async function staffed(from: TwinStore): Promise<World> {
  const store: TwinStore = { ...from, pay: (role) => note(from.pay(role)) };
  const worker = store.userOf('technician');
  const owner = store.pay('owner');
  await store.money('owner').run('moveCash', { kind: 'float', amount: 3_000_000, reason: 'Gaji' });
  await owner.run('setStoreCommission', { commissionPercent: null });
  await owner.run('setTerms', { userId: worker, salary: 2_000_000, commissionPercent: null });
  // The made-up store owes the worker commission already; a new business owes none.
  const [{ commission }] = (await owner.query('payPerson', { userId: worker, at: store.now() }))
    .rows;
  if (commission.owed !== 0) {
    await owner.run('adjustCommission', {
      userId: worker,
      amount: -commission.owed,
      reason: 'Disamakan',
    });
  }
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
    waiting: person.extras.bonus,
    given: person.given.filter((row: { voidedAt: number | null }) => row.voidedAt === null).length,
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
/** `by` days from today. */
const dayFrom = (w: World, by: number) => storeDayOf(w.now() + by * 86_400_000);
const thrTerms = as('setThrTerms', (w) => ({ holiday: 'natal', startDay: dayFrom(w, -800) }));
const thr = as('payThr', (w) => ({
  userId: w.worker,
  amount: 2_000_000,
  account: 'cash',
  holiday: 'natal',
  holidayDay: dayFrom(w, 30),
  note: null,
}));
const settled = async (w: World, over: Fields = {}) =>
  w.pay('owner').run('setThrTerms', {
    userId: w.worker,
    holiday: 'natal',
    startDay: dayFrom(w, -800),
    ...over,
  });
const bonus = as('giveBonus', (w) => ({
  userId: w.worker,
  amount: 250_000,
  account: 'cash',
  reason: 'Penjualan bagus',
}));
const unextra = async (w: World, given: Fields, handed = true, role: DemoRepairRole = 'owner') =>
  w.pay(role).run('voidExtra', { extraId: given['extraId'], handed, ...REASON });
const leave = as('recordLeave', (w) => ({
  userId: w.worker,
  kind: 'cuti',
  fromDay: `${w.month}-15`,
  days: 2,
  note: null,
}));
const changeLeave = (w: World, id: string, over: Fields) =>
  w.pay('owner').run('changeLeave', {
    id,
    leave: {
      userId: w.worker,
      kind: 'cuti',
      fromDay: `${w.month}-15`,
      days: 2,
      note: null,
      ...over,
    },
  });
const schedule = as('setSchedule', (w) => ({
  userId: w.worker,
  week: ['off', null, null, null, null, 600, null],
}));
const workDay = as('setWorkDay', (w) => ({
  userId: w.worker,
  day: storeDayOf(w.now()),
  work: 'off',
}));
const addClock = as('correctClock', (w) => ({
  userId: w.worker,
  kind: 'out',
  at: w.now() - 60_000,
  note: 'Lupa absen',
}));
const REASON = { reason: 'Salah catat' };
const adjusted = async (w: World): Promise<string> => {
  await adjust(w);
  const { adjustments } = await personOf(w, w.worker);
  return adjustments[0].id;
};
const cancelLast = (w: World, id: string, role: DemoRepairRole = 'owner') =>
  w.pay(role).run('voidAdjustment', { id, ...REASON });
const cut = as('setKasbonCut', (w) => ({ userId: w.worker, installment: 100_000 }));
const cutNow = async (w: World) =>
  (await w.pay('owner').query('kasbon', { userId: w.worker })).rows[0].installment as number;
const taxOpening = as('setTaxOpening', (w) => ({
  userId: w.worker,
  year: w.month.slice(0, 4),
  months: 3,
  gross: 6_000_000,
  pension: 0,
  held: 0,
}));
const salesCommission = as('setStoreSalesCommission', () => ({ commissionPercent: 3 }));
const installCommission = as('setStoreInstallCommission', () => ({ commissionPercent: 50 }));
const tax = as('setTax', () => ({ on: true }));
const personOf = async (w: World, userId: string) =>
  (await w.pay('owner').query('payPerson', { userId, at: w.now() })).rows[0];
const SPOT = { latE6: -876_300, lngE6: 131_255_000 };
const attendance = as('setAttendance', () => ({
  startMinutes: 8 * 60,
  graceMinutes: 10,
  spot: SPOT,
}));
const attendanceNow = async (w: World) => {
  const [{ startMinutes, graceMinutes, spot }] = (
    await w.pay('owner').query('attendanceSetting', {})
  ).rows;
  return new Told([startMinutes, graceMinutes, spot]);
};
/** Clocks in or out with a photo taken just now by whoever clocks. */
const clock = (
  w: World,
  kind: 'in' | 'out',
  role: DemoRepairRole = 'technician',
  photo: object = {},
) =>
  w.pay(role).run('clock', {
    kind,
    photo: { ...(w.receipt() as object), userId: w.userOf(role), ...photo },
  });
/** Whose clocks today has, and which way. */
const clocksToday = async (w: World) => {
  const people = [w.worker, w.userOf('counter')];
  const [{ clocks }] = (await w.pay('owner').query('attendanceToday', { at: w.now() })).rows;
  return new Told(
    clocks
      .filter((row: Fields) => people.includes(String(row['userId'])))
      .slice(-2)
      .map((row: Fields) => [people.indexOf(String(row['userId'])), row['kind']]),
  );
};
/** A deposit of 50.000 by the counter that never reached the bank. */
const missing = async (w: World, outcome: string | null = 'missing'): Promise<string> => {
  const { entryId } = await w
    .money('counter')
    .run('moveCash', { kind: 'deposit', account: w.bank, amount: 50_000, reason: 'Setor' });
  if (outcome !== null) await w.money('owner').run('checkPayment', { entryId, outcome });
  return entryId;
};
/** 50.000 the counter took out for the owner, who says it never came. */
const handed = async (w: World): Promise<string> => {
  const { entryId } = await w
    .money('counter')
    .run('moveCash', { kind: 'withdrawal', amount: 50_000, reason: 'Untuk pemilik' });
  await w.money('owner').run('checkPayment', { entryId, outcome: 'missing' });
  return entryId;
};
const asKasbon = async (
  w: World,
  depositId: string,
  over: Fields = {},
  role: DemoRepairRole = 'owner',
) =>
  w.pay(role).run('kasbonFromDeposit', {
    depositId,
    userId: w.userOf('counter'),
    amount: 50_000,
    account: w.bank,
    reason: 'Setoran hilang',
    ...over,
  });
const kasbonOf = async (w: World, role: DemoRepairRole) =>
  (await w.pay('owner').query('kasbon', { userId: w.userOf(role) })).rows[0].balance as number;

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

  'commission added by hand, then cancelled': async (w) => cancelLast(w, await adjusted(w)),
  'a commission correction cancelled by a manager': async (w) =>
    cancelLast(w, await adjusted(w), 'manager'),
  'a commission correction cancelled twice': async (w) => {
    const id = await adjusted(w);
    return twice(() => cancelLast(w, id));
  },
  'a commission correction cancelled once it was paid': async (w) => {
    const id = await adjusted(w);
    await payMonth(w);
    return cancelLast(w, id);
  },
  'a commission correction that is not there cancelled': (w) => cancelLast(w, NOBODY),

  // ── kasbon ──
  'a kasbon': (w) => give(w),
  'a kasbon by a manager within the limit': (w) => give(w, {}, 'manager'),
  'a kasbon by a manager above the limit': (w) => give(w, { amount: 1_500_000 }, 'manager'),
  'two kasbon by a manager, above the limit together': (w) => twice(() => give(w, {}, 'manager')),
  'a kasbon by the counter': (w) => give(w, {}, 'counter'),
  'a kasbon for themselves': (w) => give(w, { userId: w.userOf('manager') }, 'manager'),
  'a kasbon for an owner': (w) => give(w, { userId: w.userOf('owner') }, 'manager'),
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

  'the monthly cut changed for good': async (w) => {
    await give(w);
    await give(w, { amount: 300_000, installment: 50_000 });
    await cut(w);
    return cutNow(w);
  },
  'the monthly cut changed, then another kasbon': async (w) => {
    await give(w);
    await cut(w);
    await give(w, { amount: 300_000, installment: 50_000 });
    return cutNow(w);
  },
  'the monthly cut changed above what is owed': async (w) => {
    await give(w);
    await cut(w, { installment: 5_000_000 });
    return cutNow(w);
  },
  'the monthly cut changed by a manager': async (w) => (await give(w), cut(w, {}, 'manager')),
  'the monthly cut changed with no kasbon': (w) => cut(w),
  'their own monthly cut changed': (w) => cut(w, { userId: w.userOf('owner') }),

  // ── PPh 21 from part of the way through a year ──
  'pay from before PPh 21 entered': async (w) => {
    await tax(w);
    await w.pay('owner').run('setTaxTerms', { userId: w.worker, ptkp: 'TK/0' });
    await taxOpening(w);
    const { taxYear } = await personOf(w, w.worker);
    return [taxYear?.months, taxYear?.gross, taxYear?.withheld].join();
  },
  'pay from before PPh 21 entered by a manager': (w) => taxOpening(w, {}, 'manager'),
  'their own pay from before PPh 21 entered': (w) => taxOpening(w, { userId: w.userOf('owner') }),
  'pay from before PPh 21 of someone who does not work here': (w) =>
    taxOpening(w, { userId: NOBODY }),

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

  // ── THR and bonus ──
  'a holiday set by a manager': (w) => thrTerms(w, { userId: w.worker }, 'manager'),
  'their own holiday set by an owner': (w) => thrTerms(w, { userId: w.userOf('owner') }),
  'a holiday of someone who does not work here': (w) => thrTerms(w, { userId: NOBODY }),
  'a first day of work still ahead': (w) => settled(w, { startDay: dayFrom(w, 1) }),
  'a THR': async (w) => (await settled(w), thr(w)),
  'a THR by a manager': async (w) => (await settled(w), thr(w, {}, 'manager')),
  'a THR with no holiday set': (w) => thr(w),
  'a THR for themselves': (w) => thr(w, { userId: w.userOf('owner') }),
  'a THR for someone who does not work here': (w) => thr(w, { userId: NOBODY }),
  'a THR twice for one holiday': async (w) => (await settled(w), twice(() => thr(w))),
  'a THR of another amount with no note': async (w) => (
    await settled(w),
    thr(w, { amount: 1_500_000 })
  ),
  'a THR of another amount with a note': async (w) => (
    await settled(w),
    thr(w, { amount: 1_500_000, note: 'Sebagian sudah dibayar' })
  ),
  'a THR for part of a year': async (w) => {
    await settled(w, { startDay: dayFrom(w, 30 - 200) });
    return thr(w, { amount: 1_000_000 });
  },
  'a THR for a holiday too far off': async (w) => (
    await settled(w),
    thr(w, { holidayDay: dayFrom(w, 201) })
  ),
  'a THR from a bank': async (w) => (await settled(w), thr(w, { account: w.bank })),
  'a THR of more than the drawer holds': async (w) => (
    await settled(w),
    thr(w, { amount: 90_000_000, note: 'Lebih' })
  ),
  'a THR cancelled': async (w) => (await settled(w), unextra(w, await thr(w))),
  'a THR cancelled, then paid again': async (w) => {
    await settled(w);
    await unextra(w, await thr(w));
    return thr(w);
  },
  'a bonus': (w) => bonus(w),
  'a bonus by a manager': (w) => bonus(w, {}, 'manager'),
  'a bonus for themselves': (w) => bonus(w, { userId: w.userOf('owner') }),
  'a bonus for someone who does not work here': (w) => bonus(w, { userId: NOBODY }),
  "a bonus from the owner's own money": (w) => bonus(w, { account: 'owner_capital' }),
  'a bonus from an account that is not there': (w) => bonus(w, { account: `account:${NOBODY}` }),
  "a bonus with the next month's pay": (w) => bonus(w, { account: null }),
  "a bonus paid with the month's pay": async (w) => (
    await bonus(w, { account: null }),
    payMonth(w)
  ),
  'a waiting bonus cancelled': async (w) => unextra(w, await bonus(w, { account: null }), false),
  'a bonus cancelled twice': async (w) => {
    const given = await bonus(w);
    return twice(() => unextra(w, given));
  },
  'a bonus cancelled by a manager': async (w) => unextra(w, await bonus(w), true, 'manager'),
  'a bonus cancelled once a month was paid on it': async (w) => {
    const given = await bonus(w);
    await payMonth(w);
    return unextra(w, given);
  },
  'a bonus cancelled after that pay was': async (w) => {
    const given = await bonus(w, { account: null });
    await w.pay('owner').run('voidPayout', { ...(await paid(w)), ...REASON });
    return unextra(w, given, false);
  },
  'a bonus cancelled after its drawer was settled': async (w) => {
    const given = await bonus(w);
    await settledCount(w);
    return unextra(w, given);
  },
  'a bonus that is not there cancelled': (w) => unextra(w, { extraId: NOBODY }),

  // ── the store's settings ──
  'the sales commission set': async (w) => {
    await salesCommission(w);
    return new Told((await personOf(w, w.worker)).storeSalesCommission ?? null);
  },
  'the sales commission taken away': async (w) => {
    await salesCommission(w);
    await salesCommission(w, { commissionPercent: null });
  },
  'the installation commission set': (w) => installCommission(w),
  'the installation commission set again, then off': async (w) => {
    await installCommission(w);
    await installCommission(w, { commissionPercent: 30 });
    return installCommission(w, { commissionPercent: null });
  },
  'the installation commission set by a manager': (w) => installCommission(w, {}, 'manager'),
  "the installation commission set by the store's owner": (w) =>
    installCommission(w, {}, 'storeOwner'),
  'the installation commission set past all of it': (w) =>
    installCommission(w, { commissionPercent: 100 }),
  'the sales commission set by a manager': (w) => salesCommission(w, {}, 'manager'),
  "the sales commission set by the store's owner": (w) => salesCommission(w, {}, 'storeOwner'),
  'the sales commission set past all of it': (w) => salesCommission(w, { commissionPercent: 100 }),
  'PPh 21 switched on': (w) => tax(w),
  'PPh 21 switched off': async (w) => {
    await tax(w);
    await tax(w, { on: false });
  },
  'PPh 21 switched on by a manager': (w) => tax(w, {}, 'manager'),
  "PPh 21 switched on by the store's owner": (w) => tax(w, {}, 'storeOwner'),

  'a bonus with PPh 21 on, left to the next pay': async (w) => {
    await tax(w);
    return bonus(w);
  },
  'a bonus taxed on its own while pay is still to come': async (w) => {
    await tax(w);
    return bonus(w, { pph21: 10_000 });
  },

  // ── attendance ──
  'when work starts set': async (w) => {
    await attendance(w);
    return attendanceNow(w);
  },
  'when work starts taken away': async (w) => {
    await attendance(w);
    await attendance(w, { startMinutes: null, spot: null });
    return attendanceNow(w);
  },
  'when work starts set by a manager': (w) => attendance(w, {}, 'manager'),
  'when work starts set by the counter': (w) => attendance(w, {}, 'counter'),
  'clocked in': async (w) => {
    await clock(w, 'in');
    return clocksToday(w);
  },
  'clocked in, then out': async (w) => {
    await clock(w, 'in');
    await clock(w, 'out');
    return clocksToday(w);
  },
  'clocked in twice': async (w) => {
    await clock(w, 'in');
    await clock(w, 'in');
    return clocksToday(w);
  },
  'two people clocked in': async (w) => {
    await clock(w, 'in');
    await clock(w, 'in', 'counter');
    return clocksToday(w);
  },
  'clocked in and out with one photo': async (w) => {
    const photo = w.receipt() as object;
    await clock(w, 'in', 'technician', { ...photo, userId: w.worker });
    return clock(w, 'out', 'technician', { ...photo, userId: w.worker });
  },

  // ── a deposit that never reached the bank, owed by who took it ──
  'a missing deposit made a kasbon': async (w) => {
    const before = await kasbonOf(w, 'counter');
    await asKasbon(w, await missing(w));
    return new Told((await kasbonOf(w, 'counter')) - before);
  },
  'a missing deposit made a kasbon twice': async (w) => {
    const depositId = await missing(w);
    return twice(() => asKasbon(w, depositId));
  },
  'a missing deposit made a kasbon of someone else': async (w) =>
    asKasbon(w, await missing(w), { userId: w.worker }),
  'a missing deposit made a kasbon for less': async (w) =>
    asKasbon(w, await missing(w), { amount: 40_000 }),
  'a missing deposit made a kasbon from the drawer': async (w) =>
    asKasbon(w, await missing(w), { account: 'cash' }),
  'a missing deposit made a kasbon by a manager': async (w) =>
    asKasbon(w, await missing(w), {}, 'manager'),
  'a deposit not checked made a kasbon': async (w) => asKasbon(w, await missing(w, null)),
  'a deposit that arrived made a kasbon': async (w) => asKasbon(w, await missing(w, 'matched')),
  'a deposit that is not there made a kasbon': (w) => asKasbon(w, NOBODY),
  'a missing deposit made a kasbon again once cancelled': async (w) => {
    const depositId = await missing(w);
    const { advanceId } = await asKasbon(w, depositId);
    await w.pay('owner').run('voidAdvance', { id: advanceId, ...REASON });
    return asKasbon(w, depositId);
  },
  'cash an owner never got made a kasbon': async (w) => {
    const before = await kasbonOf(w, 'counter');
    await asKasbon(w, await handed(w), { account: 'owner_draw' });
    return new Told((await kasbonOf(w, 'counter')) - before);
  },
  'cash an owner never got made a kasbon from the drawer': async (w) =>
    asKasbon(w, await handed(w), { account: 'cash' }),
  'cash an owner never got made a kasbon again once cancelled': async (w) => {
    const depositId = await handed(w);
    const { advanceId } = await asKasbon(w, depositId, { account: 'owner_draw' });
    await w.pay('owner').run('voidAdvance', { id: advanceId, ...REASON });
    return asKasbon(w, depositId, { account: 'owner_draw' });
  },

  // ── days off and forgotten clocks ──
  'a schedule set by a manager': (w) => schedule(w, {}, 'manager'),
  'a schedule set by the counter': (w) => schedule(w, {}, 'counter'),
  'their own schedule set by a manager': (w) =>
    schedule(w, { userId: w.userOf('manager') }, 'manager'),
  'a schedule of someone who does not work here': (w) => schedule(w, { userId: NOBODY }),
  'a day swapped by the counter': (w) => workDay(w, {}, 'counter'),
  'their own day swapped by a manager': (w) =>
    workDay(w, { userId: w.userOf('manager') }, 'manager'),
  'a day swapped for someone who does not work here': (w) => workDay(w, { userId: NOBODY }),
  'a day swapped once it is over': (w) => workDay(w, { day: storeDayOf(w.now() - 86_400_000) }),
  'a clock added by the counter': (w) => addClock(w, {}, 'counter'),
  'their own clock added by a manager': (w) =>
    addClock(w, { userId: w.userOf('manager') }, 'manager'),
  'a clock added twice': (w) => twice(() => addClock(w)),
  'a clock out added before the clock in': async (w) => {
    await clock(w, 'in');
    return addClock(w, { at: w.now() - 3 * 60_000 });
  },
  'a clock added ahead of time': (w) => addClock(w, { at: w.now() + 3_600_000 }),
  'a clock added after too long': (w) => addClock(w, { at: w.now() - 63 * 86_400_000 }),
  'a clock added for someone who does not work here': (w) => addClock(w, { userId: NOBODY }),
  'an added clock taken away twice': async (w) => {
    const { correctionId } = await addClock(w);
    return twice(() => w.pay('owner').run('voidClockCorrection', { id: correctionId }));
  },
  'an added clock that is not there taken away': (w) =>
    w.pay('owner').run('voidClockCorrection', { id: NOBODY }),

  // ── leave ──
  'leave recorded by a manager': (w) => leave(w, {}, 'manager'),
  'leave recorded by the counter': (w) => leave(w, {}, 'counter'),
  'their own leave recorded by a manager': (w) =>
    leave(w, { userId: w.userOf('manager') }, 'manager'),
  'leave of someone who does not work here': (w) => leave(w, { userId: NOBODY }),
  'leave recorded over leave': (w) => twice(() => leave(w)),
  'leave changed': async (w) => {
    const { leaveId } = await leave(w);
    return changeLeave(w, leaveId as string, { days: 1 });
  },
  'leave changed over other leave': async (w) => {
    const { leaveId } = await leave(w);
    await leave(w, { fromDay: `${w.month}-20` });
    return changeLeave(w, leaveId as string, { fromDay: `${w.month}-20` });
  },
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

test('back after midnight, once home the evening before, is that same day in both stores', async () => {
  const night = storeTime(2024, 9, 12, 0, 11);
  const { store, harness } = await realStore(1);
  const until = (at: number) => harness.advance(at - harness.now());
  const real = await staffed(store);
  until(storeTime(2024, 9, 11, 8, 4));
  await clock(real, 'in');
  until(storeTime(2024, 9, 11, 17, 20));
  await clock(real, 'out');
  until(night);
  await clock(real, 'in');
  // The made-up store stamps its clock in a minute on.
  until(night + 120_000);
  const madeUp = await staffed(await madeUpStore(true, night));
  await clock(madeUp, 'in');
  const day = async (w: World, at: number) =>
    (await w.pay('owner').query('attendanceToday', { at })).rows[0].clocks
      .filter((row: Fields) => row['userId'] === w.worker)
      .map((row: Fields) => row['kind']);
  expect(await day(real, night + 120_000)).toEqual(['in', 'out', 'in']);
  expect(await day(madeUp, night + 120_000)).toEqual(['in', 'out', 'in']);
});

test('every command of Gaji is done in both stores', () => {
  expect([...ran].sort()).toEqual(Object.keys(payModule.commands).sort());
});
