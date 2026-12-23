// Every pair of steps two offline devices can take on one person's kasbon and pay, from every
// situation it can be in (support/races.ts). Commission is left out: the server lets a payout made
// before the device heard of a change stand by when each op reached it, which only its own log says
// (pay/rules.ts `heardLess`).
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { monthOf } from '../src/pay/index.js';
import type { KasbonStatement, PayStatement } from '../src/pay/queries.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const SALARY = 3_000_000;
const KASBON = 600_000;
const INSTALLMENT = 200_000;
const FLOAT = 50_000_000;
const REASON = 'Salah catat';

type Paid = string;

async function start(h: RepairHarness): Promise<Paid> {
  await h.money('moveCash', { kind: 'float', amount: FLOAT, reason: 'Modal' }, h.cashierId);
  await h.pay('setTerms', { userId: h.technicianId, salary: SALARY }, h.ownerId);
  return h.technicianId;
}

const kasbonOf = async (h: RepairHarness, userId: Paid): Promise<KasbonStatement> =>
  (await h.payQuery('kasbon', { userId }, h.ownerId)).rows[0] as KasbonStatement;

const payOf = async (h: RepairHarness, userId: Paid): Promise<PayStatement> =>
  (await h.payQuery('payPerson', { userId, at: h.now() }, h.ownerId)).rows[0] as PayStatement;

/** The newest one that still stands; there is nothing to cancel when none does. */
function newest<T extends { readonly voidedAt: number | null }>(rows: readonly T[]): T {
  const row = rows.find((each) => each.voidedAt === null);
  if (row === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
  return row;
}

const monthBefore = (at: number): string => {
  const [year, month] = monthOf(at).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
};

const payMonth = (monthAt: (at: number) => string): RaceStep<Paid> => ({
  run: async (h, userId) =>
    h.pay(
      'payMonth',
      {
        userId,
        month: monthAt(h.now()),
        salary: SALARY,
        deduction: (await kasbonOf(h, userId)).installment,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.ownerId,
    ),
});

const repay = (amountOf: (balance: number) => number): RaceStep<Paid> => ({
  run: async (h, userId) => {
    const amount = amountOf((await kasbonOf(h, userId)).balance);
    return h.pay('repayAdvance', { userId, amount, account: 'cash', note: null }, h.ownerId);
  },
});

const STEPS: Readonly<Record<string, RaceStep<Paid>>> = {
  'give a kasbon': {
    run: (h, userId) =>
      h.pay(
        'giveAdvance',
        {
          userId,
          amount: KASBON,
          account: 'cash',
          reason: 'Sekolah anak',
          installment: INSTALLMENT,
        },
        h.ownerId,
      ),
  },
  'cancel the last kasbon': {
    run: async (h, userId) => {
      const { id } = newest((await kasbonOf(h, userId)).advances);
      return h.pay('voidAdvance', { id, reason: REASON }, h.ownerId);
    },
  },
  'pay some back': repay(() => 100_000),
  'pay it all back': repay((balance) => balance),
  'cancel the last money back': {
    run: async (h, userId) => {
      const { id } = newest((await kasbonOf(h, userId)).repayments);
      return h.pay('voidRepayment', { id, reason: REASON }, h.ownerId);
    },
  },
  'write it off': {
    run: (h, userId) => h.pay('writeOffAdvance', { userId, reason: 'Keluar' }, h.ownerId),
  },
  'pay last month': payMonth(monthBefore),
  'pay this month': payMonth(monthOf),
  'cancel the last pay': {
    run: async (h, userId) => {
      const { id, paid } = newest((await payOf(h, userId)).payouts);
      const { repaymentId } = await h.db
        .selectFrom('payPayouts')
        .select('repaymentId')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      return h.pay('voidPayout', { payoutId: id, repaymentId, paid, reason: REASON }, h.ownerId);
    },
  },
};

const sum = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((total, row) => total + Number(row.amount), 0);

async function standing(h: RepairHarness, userId: Paid) {
  const { balance, installment } = await kasbonOf(h, userId);
  const advances = await h.db
    .selectFrom('payAdvances')
    .select('amount')
    .where('voidedAt', 'is', null)
    .execute();
  const repaid = await h.db
    .selectFrom('payRepayments')
    .select(['amount', 'via', 'payoutId'])
    .where('voidedAt', 'is', null)
    .execute();
  const payouts = await h.db
    .selectFrom('payPayouts')
    .select(['id', 'month', 'paid', 'deduction'])
    .where('voidedAt', 'is', null)
    .execute();
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  const of = (via: string) => repaid.filter((row) => row.via === via);
  return {
    balance,
    installment,
    given: sum(advances),
    cashBack: sum(of('cash')),
    fromPay: sum(of('salary')),
    writtenOff: sum(of('written_off')),
    held: payouts.reduce((total, row) => total + Number(row.deduction), 0),
    strayInstallments: of('salary').filter(
      (row) => !payouts.some((payout) => payout.id === row.payoutId),
    ).length,
    months: payouts.map((row) => row.month).sort(),
    paidOut: payouts.reduce((total, row) => total + Number(row.paid), 0),
    drawer: drawer.expected,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: amounts only matter by their sign. */
const situation = (s: Standing): string =>
  JSON.stringify([
    Math.sign(s.balance),
    s.balance < s.given,
    s.given > KASBON,
    s.cashBack > 0,
    s.fromPay > 0,
    s.writtenOff > 0,
    s.months,
  ]);

function wrongWith(s: Standing, before: Standing, step: string): string[] {
  return [
    s.drawer !== FLOAT - s.given + s.cashBack - s.paidOut ? `the drawer holds ${s.drawer}` : '',
    s.balance !== s.given - s.cashBack - s.fromPay - s.writtenOff ? `owes ${s.balance}` : '',
    s.held !== s.fromPay ? `${s.held} held back, ${s.fromPay} off the kasbon` : '',
    // Money paid back unheard may pass what is owed; a write-off only ever takes what is left.
    step === 'write it off' && s.balance < Math.min(0, before.balance)
      ? `written off below nothing: ${s.balance}`
      : '',
    s.strayInstallments > 0 ? 'an installment without its pay' : '',
    s.paidOut + s.held !== s.months.length * SALARY ? `paid ${s.paidOut}` : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a kasbon and pay, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5501,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: ['pay_advances', 'pay_repayments', 'pay_payouts', 'money_entries', 'money_lines'],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(15);
  },
);
