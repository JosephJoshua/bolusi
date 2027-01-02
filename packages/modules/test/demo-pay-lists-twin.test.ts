/**
 * What Gaji and Absensi show in the made-up store (Latihan and the previews) is worked out there a
 * second time (pay/demo.tsx, pay/attendance-demo.ts). A month of pay is done in both stores here,
 * and every list and record of Gaji must change the same way at each step.
 */
import { storeClock, storeDayBounds, storeDayOf, storeTime } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { addMonths } from '../src/pay/payday.js';
import { payModule } from '../src/index.js';
import { monthOf } from '../src/pay/queries.js';
import { holidayFrom } from '../src/pay/thr.js';
import { madeUpStore, realStore, type TwinStore } from './support/twin-stores.js';
import {
  ANSWERS,
  levelled,
  shownBy,
  soon,
  type Said,
  type Shown,
  type Steps,
  type Watched,
} from './support/twin-reads.js';

const DAY = 86_400_000;
const owner = (w: TwinStore) => w.pay('owner');
const VOID = { reason: 'Salah catat' };
const worker = (w: TwinStore) => w.userOf('technician');
const seller = (w: TwinStore) => w.userOf('counter');
const month = (w: TwinStore, back: number): string => {
  const { year, month: now } = storeClock(w.now());
  return monthOf(storeTime(year, now - back, 15));
};

const kasbon = (w: TwinStore, more: object = {}) =>
  owner(w).run('giveAdvance', {
    userId: worker(w),
    amount: 600_000,
    account: 'cash',
    reason: 'Sewa kamar',
    installment: 200_000,
    ...more,
  });
const pays = (w: TwinStore, back: number, more: object = {}) =>
  owner(w).run('payMonth', {
    userId: worker(w),
    month: month(w, back),
    salary: 2_000_000,
    deduction: 0,
    account: 'cash',
    note: null,
    at: w.now(),
    ...more,
  });
/** The payout and the kasbon installment it took, as its page cancels them. */
type Row = Record<string, unknown>;
const cancelOf = async (w: TwinStore, payoutId: string, userId = worker(w)) => {
  const { rows } = await owner(w).query('kasbon', { userId });
  const { payouts } = (await owner(w).query('payPerson', { userId, at: w.now() })).rows[0];
  return {
    payoutId,
    paid: payouts.find((row: Row) => row.id === payoutId).paid,
    repaymentId: rows[0].repayments.find((row: Row) => row.payoutId === payoutId)?.id ?? null,
    ...VOID,
  };
};
const EVERY_DAY = [null, null, null, null, null, null, null];
const clocks = (w: TwinStore, kind: 'in' | 'out') =>
  w
    .pay('technician')
    .run('clock', { kind, photo: { ...(w.receipt() as object), userId: worker(w) } });
/**
 * Both stores as they are at the first step: everyone's terms set, no kasbon owed, the two months
 * before this one paid, commission off, and the technician seen at work before. The made-up store
 * opens in the middle of its story, a new business with nothing.
 */
const level = async <W extends TwinStore>(world: W): Promise<W> => {
  const w = await levelled(world);
  await w.money('owner').run('moveCash', { kind: 'float', amount: 20_000_000, reason: 'Gaji' });
  for (const userId of [worker(w), seller(w)]) {
    await owner(w).run('setTerms', { userId, salary: 1_000_000, commissionPercent: 5 });
    await owner(w).run('setBpjsTerms', { userId, programmes: [], wage: null });
    await owner(w).run('setTaxTerms', { userId, ptkp: 'TK/0' });
    // What they were paid before is taken back, so each was paid the same in both.
    const now = async () =>
      (await owner(w).query('payPerson', { userId, at: w.now() })).rows[0] as Row;
    for (const row of (await now())['payouts'] as Row[]) {
      if (row['voidedAt'] !== null) continue;
      await owner(w).run('voidPayout', await cancelOf(w, String(row['id']), userId));
    }
    const { owed } = (await now())['commission'] as { owed: number };
    if (owed !== 0) await owner(w).run('adjustCommission', { userId, amount: -owed, ...VOID });
    for (const back of [2, 1]) await pays(w, back, { userId, salary: 1_000_000 });
  }
  await owner(w).run('setStoreCommission', { commissionPercent: null });
  await owner(w).run('setAttendance', { startMinutes: 7 * 60, graceMinutes: 0, spot: null });
  // The list keeps every schedule set, so a person stands in it more than once.
  for (const week of [EVERY_DAY, EVERY_DAY]) {
    await owner(w).run('setSchedule', { userId: worker(w), week });
  }
  await clocks(w, 'in');
  await clocks(w, 'out');
  return w;
};
const servisan = (w: TwinStore, step: 'counter' | 'technician', name: string, input: object) =>
  w.repair(step).run(name, input as never);

const STEPS: Steps<TwinStore> = {
  bank: (w) => w.money('owner').run('saveAccount', { kind: 'transfer', name: 'BRI uji' }),
  terms: (w) =>
    owner(w).run('setTerms', { userId: worker(w), salary: 2_000_000, commissionPercent: null }),
  "seller's terms": (w) =>
    owner(w).run('setTerms', { userId: seller(w), salary: 1_500_000, commissionPercent: null }),
  'commission on': (w) => owner(w).run('setStoreCommission', { commissionPercent: 10 }),
  'commission on sales': (w) => owner(w).run('setStoreSalesCommission', { commissionPercent: 3 }),
  'commission on installing': (w) =>
    owner(w).run('setStoreInstallCommission', { commissionPercent: 50 }),
  'taken in': (w) =>
    servisan(w, 'counter', 'openTicket', {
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
  begun: async (w, s) => {
    const { ticketId } = s['taken in'];
    await servisan(w, 'technician', 'claimTicket', { ticketId });
    return servisan(w, 'technician', 'startWork', { ticketId, beforePhotos: [w.receipt()] });
  },
  screen: async (w) => {
    const inventory = w.inventory('owner');
    const { itemId } = await inventory.run('addItem', { name: 'LCD uji', fits: [] });
    await inventory.run('countStock', { counts: [{ itemId, counted: 5 }] });
    await w.sales('owner').run('setPrices', {
      itemId,
      prices: [{ categoryId: w.tenantId, price: 200_000 }],
    });
    return { itemId };
  },
  'part used': (w, s) =>
    w.inventory('technician').run('takePart', {
      itemId: s['screen'].itemId,
      qty: 1,
      use: {
        kind: 'repair_ticket',
        id: s['taken in'].ticketId,
        label: s['taken in'].ticketNumber,
      },
    }),
  repaired: (w, s) =>
    servisan(w, 'technician', 'markRepaired', {
      ticketId: s['taken in'].ticketId,
      afterPhotos: [w.receipt()],
    }),
  collected: (w, s) =>
    servisan(w, 'counter', 'returnDevice', {
      ticketId: s['taken in'].ticketId,
      handoverPhoto: w.receipt(),
      signature: w.receipt(),
      payments: [{ account: 'cash', amount: 750_000 }],
      checklist: [],
    }),
  sold: (w, s) =>
    w.sales('counter').run('recordSale', {
      customerId: null,
      lines: [{ itemId: s['screen'].itemId, qty: 1 }],
      payments: [{ account: 'cash', amount: 200_000 }],
    }),
  'part priced': (w, s) =>
    w.inventory('owner').run('setOpeningCost', { itemId: s['screen'].itemId, unitCost: 120_000 }),
  'own commission': (w) =>
    owner(w).run('setTerms', { userId: worker(w), salary: 2_000_000, commissionPercent: 20 }),
  bonus: (w) =>
    owner(w).run('adjustCommission', { userId: worker(w), amount: 50_000, reason: 'Bonus' }),
  'kasbon from before Bolusi': (w) => kasbon(w, { account: 'opening_balance', amount: 300_000 }),
  kasbon: (w) => kasbon(w),
  'kasbon from the bank': (w, s) =>
    kasbon(w, { account: `account:${s['bank'].accountId}`, reason: 'Obat' }),
  'kasbon cancelled': (w, s) =>
    owner(w).run('voidAdvance', { id: s['kasbon from the bank'].advanceId, ...VOID }),
  'some paid back': (w) =>
    owner(w).run('repayAdvance', {
      userId: worker(w),
      amount: 100_000,
      account: 'cash',
      note: 'Titip',
    }),
  'more paid back': (w) =>
    owner(w).run('repayAdvance', {
      userId: worker(w),
      amount: 50_000,
      account: 'cash',
      note: null,
    }),
  'more paid back cancelled': (w, s) =>
    owner(w).run('voidRepayment', { id: s['more paid back'].repaymentId, ...VOID }),
  'half a month paid': (w) =>
    pays(w, 0, { salary: 1_500_000, deduction: 200_000, note: 'Masuk pertengahan bulan' }),
  'half a month cancelled': async (w, s) =>
    owner(w).run('voidPayout', await cancelOf(w, s['half a month paid'].payoutId)),
  'BPJS on': async (w) => {
    const { rows } = await owner(w).query('bpjsSetting', { at: w.now() });
    return owner(w).run('setBpjs', { on: true, rates: rows[0].rates });
  },
  'BPJS programmes': (w) =>
    owner(w).run('setBpjsTerms', { userId: worker(w), programmes: ['kesehatan'], wage: null }),
  'PPh 21 on': (w) => owner(w).run('setTax', { on: true }),
  PTKP: (w) => owner(w).run('setTaxTerms', { userId: worker(w), ptkp: 'K/1' }),
  'salary raised': (w) =>
    owner(w).run('setTerms', { userId: worker(w), salary: 9_000_000, commissionPercent: 20 }),
  'holiday set': (w) =>
    owner(w).run('setThrTerms', { userId: worker(w), holiday: 'natal', startDay: '2024-01-08' }),
  THR: (w) =>
    owner(w).run('payThr', {
      userId: worker(w),
      amount: 8_000_000,
      account: 'cash',
      holiday: 'natal',
      holidayDay: storeDayOf(w.now() + 30 * DAY),
      note: 'Sebagian sudah dibayar',
    }),
  'bonus to a bank': (w, s) =>
    owner(w).run('giveBonus', {
      userId: worker(w),
      amount: 150_000,
      account: `account:${s['bank'].accountId}`,
      reason: 'Lembur',
    }),
  'bonus with the pay': (w) =>
    owner(w).run('giveBonus', {
      userId: worker(w),
      amount: 250_000,
      account: null,
      reason: 'Penjualan bagus',
    }),
  'bonus taken back': (w, s) =>
    owner(w).run('voidExtra', {
      extraId: s['bonus to a bank'].extraId,
      handed: true,
      ...VOID,
    }),
  'this month paid': (w) => pays(w, 0, { salary: 9_000_000, deduction: 100_000 }),
  'bonus after it': (w) =>
    owner(w).run('adjustCommission', { userId: worker(w), amount: 25_000, reason: 'Lembur' }),
  'the rest written off': (w) =>
    owner(w).run('writeOffAdvance', { userId: worker(w), reason: 'Akan keluar' }),
  'work starts at eight': (w) =>
    owner(w).run('setAttendance', {
      startMinutes: 8 * 60,
      graceMinutes: 10,
      spot: { latE6: -876_300, lngE6: 131_255_000 },
    }),
  'clocked in': (w) => clocks(w, 'in'),
  'clocked out': (w) => clocks(w, 'out'),
  leave: (w) =>
    owner(w).run('recordLeave', {
      userId: worker(w),
      kind: 'cuti',
      fromDay: storeDayOf(w.now()),
      days: 2,
      note: 'Pulang kampung',
    }),
  schedule: (w) =>
    owner(w).run('setSchedule', {
      userId: worker(w),
      week: ['off', null, null, { start: 540, end: 960 }, null, 600, null],
    }),
  'day swapped': (w) =>
    owner(w).run('setWorkDay', { userId: worker(w), day: storeDayOf(w.now()), work: 'off' }),
  'day swapped back': (w) =>
    owner(w).run('setSchedule', {
      userId: worker(w),
      week: EVERY_DAY,
      usualOn: storeDayOf(w.now()),
    }),
  'clock added': (w) =>
    owner(w).run('correctClock', {
      userId: worker(w),
      kind: 'in',
      at: w.now() - 60_000,
      note: 'Lupa absen',
    }),
  'clock taken away': (w, s) =>
    owner(w).run('voidClockCorrection', { id: s['clock added'].correctionId }),
  'leave cancelled': (w, s) => owner(w).run('voidLeave', { id: s['leave'].leaveId }),
};

const nextNatal = (w: TwinStore) =>
  // Past the one a THR was just paid for, wherever in the year the stores stand.
  holidayFrom('natal', storeDayOf(w.now() + 250 * DAY))!;
type Read = Watched<TwinStore>;
const of = 'pay';
const both = (w: TwinStore) => ({ userIds: [worker(w), seller(w)] });
const ids =
  (field: string, ...steps: readonly string[]) =>
  (s: Said) => ({ ids: steps.flatMap((step) => s[step]?.[field] ?? []) });

const WATCHED: Readonly<Record<string, Read>> = {
  payMonthDue: {
    of,
    query: 'payMonthDue',
    // Read on the 2nd of next month: whether this month was paid moves the month to pay.
    input: (w) => ({
      userIds: [worker(w)],
      former: [seller(w)],
      at: Date.parse(`${addMonths(month(w, 0), 1)}-02T03:00:00Z`),
    }),
  },
  payPeople: { of, query: 'payPeople', input: (w) => ({ ...both(w), at: soon(w) }) },
  payPerson: { of, query: 'payPerson', input: (w) => ({ userId: worker(w), at: soon(w) }) },
  'payPerson, who sells': {
    of,
    query: 'payPerson',
    input: (w) => ({ userId: seller(w), at: soon(w) }),
  },
  kasbon: { of, query: 'kasbon', input: (w) => ({ userId: worker(w) }) },
  kasbonBalances: { of, query: 'kasbonBalances', input: both },
  openingKasbons: { of, query: 'openingKasbons' },
  advancesById: {
    of,
    query: 'advancesById',
    input: (_, s) => ids('advanceId', 'kasbon', 'kasbon from the bank')(s),
  },
  kasbonPeople: {
    of,
    query: 'kasbonPeople',
    input: (_, s) => ({
      ids: [
        ...ids('advanceId', 'kasbon', 'kasbon from the bank')(s).ids,
        ...ids('repaymentId', 'some paid back', 'more paid back')(s).ids,
      ],
    }),
  },
  paidPeople: {
    of,
    query: 'paidPeople',
    input: (_, s) => ({
      ids: [
        ...ids('payoutId', 'half a month paid', 'this month paid')(s).ids,
        ...ids('extraId', 'THR', 'bonus with the pay', 'bonus taken back')(s).ids,
      ],
    }),
  },
  extrasById: {
    of,
    query: 'extrasById',
    input: (_, s) => ids('extraId', 'THR', 'bonus with the pay', 'bonus taken back')(s),
  },
  repaymentsById: {
    of,
    query: 'repaymentsById',
    input: (_, s) => ids('repaymentId', 'some paid back', 'more paid back')(s),
  },
  payoutsById: {
    of,
    query: 'payoutsById',
    input: (w, s) => ({
      ...ids('payoutId', 'half a month paid', 'this month paid')(s),
      at: soon(w),
    }),
  },
  // Read as the holiday nears, so the reminder shows.
  thrToPay: {
    of,
    query: 'thrToPay',
    input: (w) => ({ at: Date.parse(`${nextNatal(w)}T03:00:00Z`) - 10 * DAY }),
  },
  bpjsSetting: { of, query: 'bpjsSetting', input: (w) => ({ at: soon(w) }) },
  attendanceSetting: { of, query: 'attendanceSetting' },
  attendanceToday: { of, query: 'attendanceToday', input: (w) => ({ at: soon(w) }) },
  attendance: {
    of,
    query: 'attendance',
    input: (w) => {
      const today = storeDayBounds(w.now());
      return { from: today.start, to: today.end + DAY };
    },
  },
  schedules: { of, query: 'schedules' },
  leaveUntil: {
    of,
    query: 'leaveUntil',
    input: (w) => ({ after: storeDayOf(w.now()) }),
  },
  unclosedDay: {
    of,
    query: 'unclosedDay',
    // Read the day after, as the person who clocked.
    by: 'technician',
    input: (w) => ({ at: soon(w) + DAY }),
  },
  personClocks: {
    of,
    query: 'personClocks',
    // As the form reads them, by the person who clocked.
    by: 'technician',
    input: (w) => ({ userId: worker(w), at: soon(w) }),
  },
  clocksById: {
    of,
    query: 'clocksById',
    input: (_, s) => ids('clockId', 'clocked in', 'clocked out')(s),
  },
};

let real: Readonly<Record<string, Shown>>;
let madeUp: Readonly<Record<string, Shown>>;
beforeAll(async () => {
  const { store } = await realStore(7401);
  const now = store.now();
  real = await shownBy(await level(store), STEPS, WATCHED);
  madeUp = await shownBy(await level(await madeUpStore(true, now)), STEPS, WATCHED);
}, 120_000);

test.each([ANSWERS, ...Object.keys(WATCHED)])('%s', (read) => {
  expect(madeUp[read] ?? {}).toEqual(real[read] ?? {});
});

test('every read of Gaji is watched, and shows something', () => {
  const shown = new Set(Object.keys(real).map((read) => WATCHED[read]?.query));
  expect(Object.keys(payModule.queries).filter((query) => !shown.has(query))).toEqual([]);
});
