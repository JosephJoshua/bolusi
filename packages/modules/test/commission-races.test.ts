// Every pair of steps two offline devices can take on one servisan, what it earns its technician
// and the technician's pay, from every situation they can be in (support/races.ts).
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { monthOf } from '../src/pay/index.js';
import type { DocumentMoney } from '../src/money/queries.js';
import type { PayStatement } from '../src/pay/queries.js';
import { intake, paidHandover, type RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const SALARY = 3_000_000;
const PERCENT = 40;
const TOTAL = 750_000;
const LCD_COST = 300_000;
const DEARER = 400_000;
const BY_HAND = 50_000;
const FLOAT = 50_000_000;
const REASON = 'Salah catat';

interface Job {
  readonly ticketId: string;
  /** The delivery its LCD came from, whose price the owner corrects. */
  readonly movementId: string;
}

/** A servisan repaired with one LCD and not yet handed over, at a store that pays commission. */
async function start(h: RepairHarness): Promise<Job> {
  await h.money('moveCash', { kind: 'float', amount: FLOAT, reason: 'Modal' }, h.cashierId);
  await h.pay('setTerms', { userId: h.technicianId, salary: SALARY }, h.ownerId);
  await h.pay('setStoreCommission', { commissionPercent: PERCENT }, h.ownerId);
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty: 5 }], place: true },
    h.ownerId,
  )) as { orderId: string };
  await h.purchasing(
    'receiveOrder',
    { orderId, lines: [{ itemId, qty: 5, unitCost: LCD_COST }] },
    h.ownerId,
  );
  const [receipt] = (await h.purchasingQuery('orderCosts', { orderId }, h.ownerId)).rows as {
    movementId: string;
  }[];
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  await h.runInventory(
    'takePart',
    { itemId, qty: 1, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } },
    h.technicianId,
  );
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
  return { ticketId, movementId: receipt!.movementId };
}

/** Now, but after all the device holds, as its clock reads once it has synced (core AnchoredClock). */
async function nowOn(h: RepairHarness): Promise<number> {
  const newest = await h.db
    .selectFrom('operations')
    .select((eb) => eb.fn.max<number>('timestampMs').as('at'))
    .executeTakeFirstOrThrow();
  return Math.max(h.now(), newest.at + 1);
}

const payOf = async (h: RepairHarness, at: number): Promise<PayStatement> =>
  (await h.payQuery('payPerson', { userId: h.technicianId, at }, h.ownerId))
    .rows[0] as PayStatement;

const billOf = async (h: RepairHarness, ticketId: string): Promise<DocumentMoney> =>
  ((await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.ownerId))
    .rows[0] as DocumentMoney | undefined) ??
  ({ charged: 0, reduced: 0, paid: 0, balance: 0 } as DocumentMoney);

const monthsBefore = (at: number, months: number): string => {
  const [year, month] = monthOf(at).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 7);
};

const payMonth = async (h: RepairHarness, back: number, at: number): Promise<unknown> =>
  h.pay(
    'payMonth',
    {
      userId: h.technicianId,
      month: monthsBefore(at, back),
      salary: SALARY,
      deduction: 0,
      account: 'cash',
      note: null,
      at,
    },
    h.ownerId,
  );

const STEPS: Readonly<Record<string, RaceStep<Job>>> = {
  'hand over': {
    run: async (h, { ticketId }) =>
      h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
  },
  'hand over unpaid': {
    run: async (h, { ticketId }) => {
      const unpaid = { payments: [], unpaidReason: 'Bayar Jumat' };
      return h.run('returnDevice', (await paidHandover(h, ticketId, unpaid)) as never, h.ownerId);
    },
  },
  'pay the debt': {
    stands: true,
    run: async (h, { ticketId }) => {
      if ((await billOf(h, ticketId)).balance <= 0) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.money(
        'receivePayments',
        {
          document: { kind: 'repair.ticket', id: ticketId, label: 'x' },
          payments: [{ account: 'cash', amount: TOTAL }],
        },
        h.cashierId,
      );
    },
  },
  'take the handover back': {
    run: (h, { ticketId }) => h.run('undoHandover', { ticketId, reason: REASON }, h.ownerId),
  },
  'correct the price of the LCD': {
    run: (h, { movementId }) =>
      h.runInventory('priceStock', { movementId, unitCost: DEARER }, h.ownerId),
  },
  // Work earns at the rate set when it was earned, so the clocks say which rate that was.
  'switch commission off': {
    dated: true,
    run: (h) => h.pay('setStoreCommission', { commissionPercent: null }, h.ownerId),
  },
  'take off by hand': {
    run: (h) =>
      h.pay(
        'adjustCommission',
        { userId: h.technicianId, amount: -BY_HAND, reason: REASON },
        h.ownerId,
      ),
  },
  // Pays what its device read as owed; the next pay brings the rest (`next` below).
  'pay last month': { stands: true, run: async (h) => payMonth(h, 1, await nowOn(h)) },
  'pay this month': { stands: true, run: async (h) => payMonth(h, 0, await nowOn(h)) },
  'cancel the last pay': {
    run: async (h) => {
      const last = (await payOf(h, await nowOn(h))).payouts.find(
        (payout) => payout.voidedAt === null,
      );
      if (last === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.pay(
        'voidPayout',
        { payoutId: last.id, repaymentId: null, paid: last.paid, reason: REASON },
        h.ownerId,
      );
    },
  },
};

/** What the technician is owed, and what they are once the next month is paid. */
async function standing(h: RepairHarness, { ticketId }: Job) {
  const at = await nowOn(h);
  const { commission, payouts } = await payOf(h, at);
  const standingPay = payouts.filter((payout) => payout.voidedAt === null);
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  const next = await h.attempt(async () => {
    try {
      await payMonth(h, 2, at);
      return (await payOf(h, at + 1000)).commission.owed;
    } catch (error) {
      if (error instanceof DomainError) return error.message;
      throw error;
    }
  });
  return {
    ...commission,
    next,
    months: standingPay.map((payout) => payout.month).sort(),
    paidOut: standingPay.reduce((sum, payout) => sum + payout.paid, 0),
    commissionPaid: standingPay.reduce((sum, payout) => sum + payout.commission, 0),
    billPaid: (await billOf(h, ticketId)).paid,
    drawer: drawer.expected,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: amounts only matter by their sign. */
const situation = (s: Standing): string =>
  JSON.stringify([
    Math.sign(s.owed),
    s.earned,
    s.adjusted < 0,
    s.commissionPaid > 0,
    s.billPaid > 0,
    s.months.length,
  ]);

/** What one servisan can have earned: nothing, or a share of its profit at either price. */
const EARNINGS = [0, LCD_COST, DEARER].map((cost) =>
  cost === 0 ? 0 : ((TOTAL - cost) * PERCENT) / 100,
);

function wrongWith(s: Standing): string[] {
  return [
    s.next !== 0 ? `the next pay leaves ${s.next}` : '',
    !EARNINGS.includes(s.earned) ? `earned ${s.earned}` : '',
    s.earned > 0 && s.billPaid < TOTAL ? `earned on ${s.billPaid} paid` : '',
    s.paid !== s.commissionPaid ? `${s.paid} read as paid of ${s.commissionPaid}` : '',
    s.paidOut !== s.months.length * SALARY + s.commissionPaid ? `paid ${s.paidOut}` : '',
    s.drawer !== FLOAT + s.billPaid - s.paidOut ? `the drawer holds ${s.drawer}` : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a servisan and its technician’s pay, the commission ends right',
  { timeout: 600_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5601,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: [
        'repair_tickets',
        'pay_adjustments',
        'pay_payouts',
        'inventory_costs',
        'money_lines',
      ],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(40);
  },
);
