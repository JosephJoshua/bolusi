// Every pair of steps two offline devices can take on one person's THR, bonus and pay, from every
// situation it can be in (support/races.ts). Kasbon and pay are in pay-races.test.ts.
import { storeDayOf } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { addMonths } from '../src/pay/payday.js';
import { monthOf } from '../src/pay/index.js';
import type { PayStatement } from '../src/pay/queries.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const SALARY = 3_000_000;
const BONUS = 250_000;
const FLOAT = 50_000_000;
const REASON = 'Salah catat';
const DAY = 86_400_000;

type Paid = string;

async function start(h: RepairHarness): Promise<Paid> {
  const userId = h.technicianId;
  await h.money('moveCash', { kind: 'float', amount: FLOAT, reason: 'Modal' }, h.cashierId);
  await h.pay('setTerms', { userId, salary: SALARY }, h.ownerId);
  const startDay = storeDayOf(h.now() - 800 * DAY);
  await h.pay('setThrTerms', { userId, holiday: 'natal', startDay }, h.ownerId);
  return userId;
}

const payOf = async (h: RepairHarness, userId: Paid): Promise<PayStatement> =>
  (await h.payQuery('payPerson', { userId, at: h.now() }, h.ownerId)).rows[0] as PayStatement;

/** The newest one that still stands; there is nothing to cancel when none does. */
function newest<T extends { readonly voidedAt: number | null }>(rows: readonly T[]): T {
  const row = rows.find((each) => each.voidedAt === null);
  if (row === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
  return row;
}

const payMonth = (back: number): RaceStep<Paid> => ({
  stands: true,
  // It takes with it what was given by its own clock; the rest waits for the next pay.
  dated: true,
  run: (h, userId) =>
    h.pay(
      'payMonth',
      {
        userId,
        month: addMonths(monthOf(h.now()), -back),
        salary: SALARY,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.ownerId,
    ),
});

const bonus = (account: string | null): RaceStep<Paid> => ({
  stands: true,
  run: (h, userId) =>
    h.pay('giveBonus', { userId, amount: BONUS, account, reason: 'Penjualan bagus' }, h.ownerId),
});

const STEPS: Readonly<Record<string, RaceStep<Paid>>> = {
  'pay the THR': {
    stands: true,
    run: (h, userId) =>
      h.pay(
        'payThr',
        {
          userId,
          amount: SALARY,
          account: 'cash',
          holiday: 'natal',
          holidayDay: storeDayOf(h.now() + 30 * DAY),
          note: null,
        },
        h.ownerId,
      ),
  },
  'give a bonus now': bonus('cash'),
  'give a bonus with the next pay': bonus(null),
  'cancel the last of them': {
    run: async (h, userId) => {
      const { id, account } = newest((await payOf(h, userId)).given);
      const input = { extraId: id, handed: account !== null, reason: REASON };
      return h.pay('voidExtra', input, h.ownerId);
    },
  },
  'pay last month': payMonth(1),
  'pay this month': payMonth(0),
  'cancel the last pay': {
    run: async (h, userId) => {
      const { id, paid } = newest((await payOf(h, userId)).payouts);
      const input = { payoutId: id, repaymentId: null, paid, reason: REASON };
      return h.pay('voidPayout', input, h.ownerId);
    },
  },
};

const sum = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((total, row) => total + row.amount, 0);

async function standing(h: RepairHarness, userId: Paid) {
  const pay = await payOf(h, userId);
  const payouts = pay.payouts.filter((row) => row.voidedAt === null);
  const given = pay.given.filter((row) => row.voidedAt === null);
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  return {
    handed: sum(given.filter((row) => row.account !== null)),
    thr: given.filter((row) => row.kind === 'thr').length,
    // What waits, and what a standing payout settled.
    waiting: sum(given.filter((row) => row.account === null && row.settledIn === null)),
    settled: sum(given.filter((row) => row.account === null && row.settledIn !== null)),
    settledHanded: given.filter((row) => row.account !== null && row.settledIn !== null).length,
    offered: pay.paidThisMonth ? pay.unpaid.map((month) => month.extras.bonus) : [pay.extras.bonus],
    months: payouts.map((row) => row.month).sort(),
    bonusPaid: payouts.reduce((total, row) => total + row.bonus, 0),
    paidOut: payouts.reduce((total, row) => total + row.paid, 0),
    drawer: drawer.expected,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

const situation = (s: Standing): string =>
  JSON.stringify([
    s.thr > 0,
    s.handed > s.thr * SALARY,
    Math.min(2, s.waiting / BONUS),
    s.settled > 0,
    s.settledHanded > 0,
    s.months,
  ]);

function wrongWith(s: Standing): string[] {
  return [
    s.drawer !== FLOAT - s.handed - s.paidOut ? `the drawer holds ${s.drawer}` : '',
    s.paidOut !== s.months.length * SALARY + s.bonusPaid ? `paid ${s.paidOut}` : '',
    // A bonus handed over twice or cancelled meanwhile stays paid; one never paid is never settled.
    s.bonusPaid < s.settled ? `${s.settled} settled by ${s.bonusPaid} paid` : '',
    s.offered.some((amount) => amount !== s.waiting) ? `offers ${String(s.offered)}` : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to THR, bonus and pay, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5601,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: ['pay_extras', 'pay_payouts', 'money_entries', 'money_lines'],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(15);
  },
);
