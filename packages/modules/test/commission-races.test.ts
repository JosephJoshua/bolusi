// Every pair of steps two offline devices can take on one servisan or one sale, what it earns whoever
// did it and their pay, from every situation they can be in (support/races.ts).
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

interface Earner {
  /** Whose commission it is. */
  readonly staffId: string;
  /** The delivery its LCD came from, whose price the owner corrects. */
  readonly movementId: string;
}
interface Job extends Earner {
  readonly ticketId: string;
}
interface Sold extends Earner {
  readonly itemId: string;
  readonly saleId: string;
}

/** Cash in the drawer, a salary for `staffId` and five LCDs from a supplier. */
async function shop(h: RepairHarness, staffId: string): Promise<Earner & { itemId: string }> {
  await h.money('moveCash', { kind: 'float', amount: FLOAT, reason: 'Modal' }, h.cashierId);
  await h.pay('setTerms', { userId: staffId, salary: SALARY }, h.ownerId);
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
  return { staffId, itemId, movementId: receipt!.movementId };
}

/** A servisan repaired with one LCD and not yet handed over, at a store that pays commission. */
async function start(h: RepairHarness): Promise<Job> {
  await h.pay('setStoreCommission', { commissionPercent: PERCENT }, h.ownerId);
  const { itemId, ...earner } = await shop(h, h.technicianId);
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
  return { ticketId, ...earner };
}

const sell = async (h: RepairHarness, itemId: string) =>
  (await h.sales(
    'recordSale',
    {
      customerId: null,
      lines: [{ itemId, qty: 1 }],
      payments: [{ account: 'cash', amount: TOTAL }],
    },
    h.cashierId,
  )) as { saleId: string };

/** An LCD sold and paid, at a store that pays commission on sales. */
async function startSale(h: RepairHarness): Promise<Sold> {
  await h.pay('setStoreSalesCommission', { commissionPercent: PERCENT }, h.ownerId);
  const { itemId, ...earner } = await shop(h, h.cashierId);
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: TOTAL }] },
    h.ownerId,
  );
  const { saleId } = await sell(h, itemId);
  return { ...earner, itemId, saleId };
}

/** Now, but after all the device holds, as its clock reads once it has synced (core AnchoredClock). */
async function nowOn(h: RepairHarness): Promise<number> {
  const newest = await h.db
    .selectFrom('operations')
    .select((eb) => eb.fn.max<number>('timestampMs').as('at'))
    .executeTakeFirstOrThrow();
  return Math.max(h.now(), newest.at + 1);
}

const payOf = async (h: RepairHarness, userId: string, at: number): Promise<PayStatement> =>
  (await h.payQuery('payPerson', { userId, at }, h.ownerId)).rows[0] as PayStatement;

const billOf = async (h: RepairHarness, kind: string, id: string): Promise<DocumentMoney> =>
  ((await h.moneyQuery('documentMoney', { kind, id }, h.ownerId)).rows[0] as
    DocumentMoney | undefined) ??
  ({ charged: 0, reduced: 0, paid: 0, balance: 0 } as DocumentMoney);

const monthsBefore = (at: number, months: number): string => {
  const [year, month] = monthOf(at).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 7);
};

const payMonth = async (h: RepairHarness, userId: string, back: number, at: number) =>
  h.pay(
    'payMonth',
    {
      userId,
      month: monthsBefore(at, back),
      salary: SALARY,
      deduction: 0,
      account: 'cash',
      note: null,
      at,
    },
    h.ownerId,
  );

/** What moves commission and pay, whatever earned it. */
const PAY_STEPS: Readonly<Record<string, RaceStep<Earner>>> = {
  'correct the price of the LCD': {
    run: (h, { movementId }) =>
      h.runInventory('priceStock', { movementId, unitCost: DEARER }, h.ownerId),
  },
  'take off by hand': {
    run: (h, { staffId }) =>
      h.pay('adjustCommission', { userId: staffId, amount: -BY_HAND, reason: REASON }, h.ownerId),
  },
  // Pays what its device read as owed; the next pay brings the rest (`next` below).
  'pay last month': {
    stands: true,
    run: async (h, { staffId }) => payMonth(h, staffId, 1, await nowOn(h)),
  },
  'pay this month': {
    stands: true,
    run: async (h, { staffId }) => payMonth(h, staffId, 0, await nowOn(h)),
  },
  'cancel the last pay': {
    run: async (h, { staffId }) => {
      const last = (await payOf(h, staffId, await nowOn(h))).payouts.find(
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
      if ((await billOf(h, 'repair.ticket', ticketId)).balance <= 0)
        throw new DomainError('ENTITY_NOT_FOUND', {});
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
  // Work earns at the rate set when it was earned, so the clocks say which rate that was.
  'switch commission off': {
    dated: true,
    run: (h) => h.pay('setStoreCommission', { commissionPercent: null }, h.ownerId),
  },
  ...PAY_STEPS,
};

const SALE_STEPS: Readonly<Record<string, RaceStep<Sold>>> = {
  'cancel the sale': {
    run: (h, { saleId }) => h.sales('cancelSale', { saleId, reason: REASON }, h.ownerId),
  },
  'void the payment': {
    run: async (h, { saleId }) => {
      const paid = (await billOf(h, 'sales.sale', saleId)).entries.find(
        (entry) => entry.kind === 'payment_received' && entry.voidedBy === null,
      );
      if (paid === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.money('voidPayment', { entryId: paid.id, reason: REASON }, h.ownerId);
    },
  },
  'switch commission off': {
    dated: true,
    run: (h) => h.pay('setStoreSalesCommission', { commissionPercent: null }, h.ownerId),
  },
  ...PAY_STEPS,
};

/** What the earner is owed, and what they are once the next month is paid. */
async function standing(h: RepairHarness, staffId: string, bill: DocumentMoney) {
  const at = await nowOn(h);
  // What stands from before the last payout is only said, and it goes by when each was recorded.
  const { commission: read, payouts } = await payOf(h, staffId, at);
  const commission = { ...read, before: undefined };
  const standingPay = payouts.filter((payout) => payout.voidedAt === null);
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  const next = await h.attempt(async () => {
    try {
      await payMonth(h, staffId, 2, at);
      return (await payOf(h, staffId, at + 1000)).commission.owed;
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
    billPaid: bill.paid,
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

/** What the servisan or the sale can have earned: nothing, or a share of its profit at either price. */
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

const TABLES = ['pay_adjustments', 'pay_payouts', 'inventory_costs', 'money_lines'];

test(
  'whatever two offline devices do to a servisan and its technician’s pay, the commission ends right',
  { timeout: 600_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5601,
      start,
      steps: STEPS,
      standing: async (h, { staffId, ticketId }) =>
        standing(h, staffId, await billOf(h, 'repair.ticket', ticketId)),
      situation,
      wrongWith,
      tables: [...TABLES, 'repair_tickets'],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(40);
  },
);

test(
  'whatever two offline devices do to a sale and its seller’s pay, the commission ends right',
  { timeout: 600_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5611,
      start: startSale,
      steps: SALE_STEPS,
      standing: async (h, { staffId, saleId }) =>
        standing(h, staffId, await billOf(h, 'sales.sale', saleId)),
      situation,
      wrongWith,
      tables: [...TABLES, 'sales_sales'],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(20);
  },
);

test('a sale and pay made before a new commission rate was heard of both stand', async () => {
  const { problems } = await runRaces({
    seed: 5621,
    start: startSale,
    steps: {
      'switch commission off': SALE_STEPS['switch commission off']!,
      'sell another, then pay': {
        stands: true,
        dated: true,
        run: async (h, { staffId, itemId }) => {
          await sell(h, itemId);
          await payMonth(h, staffId, 0, await nowOn(h));
        },
      },
    },
    standing: async (h, { staffId }) => (await payOf(h, staffId, await nowOn(h))).commission,
    situation: ({ owed }) => String(Math.sign(owed)),
    wrongWith: () => [],
    tables: TABLES,
  });
  expect(problems).toEqual([]);
});
