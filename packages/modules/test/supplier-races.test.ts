// Every pair of steps two offline devices can take on what a store owes one supplier: a bill for
// parts that came, what was paid on it, and parts sent back (support/races.ts). Each step is tried
// from every situation the account can be in.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { storeDayBounds } from '@bolusi/schemas';

import { storeBalances } from '../src/purchasing/payments/balances.js';
import type { BillDetailRow } from '../src/purchasing/bills/queries.js';
import type { ReturnDetailRow } from '../src/purchasing/returns/queries.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const PIECES = 2;
const PRICE = 100_000;
const DEARER = 120_000;
const FLOAT = 5_000_000;
const REASON = 'Salah catat';

interface Account {
  readonly supplierId: string;
  readonly itemId: string;
  readonly orderId: string;
  readonly billId: string;
}

async function start(h: RepairHarness): Promise<Account> {
  await h.money('moveCash', { kind: 'float', amount: FLOAT, reason: 'Modal' }, h.cashierId);
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  const lines = [{ itemId, qty: PIECES }];
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines, place: true },
    h.ownerId,
  )) as { orderId: string };
  await h.purchasing('receiveOrder', { orderId, lines }, h.ownerId);
  const account = { supplierId, itemId, orderId, billId: '' };
  const { billId } = (await h.purchasing('recordBill', bill(h, account, PRICE), h.ownerId)) as {
    billId: string;
  };
  return { ...account, billId };
}

const bill = (h: RepairHarness, { supplierId, orderId, itemId }: Account, unitPrice: number) => ({
  supplierId,
  orderId,
  supplierRef: 'A-1',
  billedOn: storeDayBounds(h.now()).start,
  lines: [{ itemId, qty: PIECES, unitPrice }],
});

const billOf = async (h: RepairHarness, { billId }: Account): Promise<BillDetailRow> =>
  (await h.purchasingQuery('getBill', { billId }, h.ownerId)).rows[0] as BillDetailRow;

const balancesOf = (h: RepairHarness, { supplierId }: Account) =>
  storeBalances({ db: h.db as never, tenantId: h.tenantId, storeId: h.storeId }, [supplierId]);

const missing = () => new DomainError('ENTITY_NOT_FOUND', {});

async function returnOf(h: RepairHarness): Promise<ReturnDetailRow> {
  const sent = await h.db
    .selectFrom('purchasingReturns')
    .select('id')
    .orderBy('sentAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (sent === undefined) throw missing();
  return (await h.purchasingQuery('getReturn', { returnId: sent.id }, h.ownerId))
    .rows[0] as ReturnDetailRow;
}

const pay = (amountOf: (owed: number) => number): RaceStep<Account> => ({
  run: async (h, account) => {
    const { total, paid } = await billOf(h, account);
    const { supplierId, billId } = account;
    const amount = amountOf(total - paid);
    return h.purchasing('paySupplier', { supplierId, billId, amount, source: 'cash' }, h.ownerId);
  },
});

const settle = (
  outcome: 'replaced' | 'refused' | 'credited',
  pieces: number,
): RaceStep<Account> => ({
  run: async (h, { itemId, billId }) => {
    const { id } = await returnOf(h);
    const credit = outcome === 'credited' ? { amount: pieces * PRICE, billId } : null;
    const lines = [{ itemId, qty: pieces }];
    return h.purchasing('settleReturn', { returnId: id, outcome, lines, credit }, h.ownerId);
  },
});

const STEPS: Readonly<Record<string, RaceStep<Account>>> = {
  'correct the price': {
    run: (h, account) =>
      h.purchasing('editBill', { ...bill(h, account, DEARER), billId: account.billId }, h.ownerId),
  },
  'void the bill': {
    run: (h, { billId }) => h.purchasing('voidBill', { billId, reason: REASON }, h.ownerId),
  },
  'pay part': pay(() => 50_000),
  'pay the rest': pay((owed) => owed),
  'void the last payment': {
    run: async (h) => {
      const last = await h.db
        .selectFrom('purchasingPayments')
        .select('id')
        .where('voidedAt', 'is', null)
        .orderBy('createdAt', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      if (last === undefined) throw missing();
      return h.purchasing('voidSupplierPayment', { paymentId: last.id, reason: REASON }, h.ownerId);
    },
  },
  'send both back': {
    dated: true,
    run: (h, { supplierId, orderId, itemId }) => {
      const lines = [{ itemId, qty: PIECES, place: 'stock' as const }];
      return h.purchasing('sendReturn', { supplierId, orderId, reason: REASON, lines }, h.ownerId);
    },
  },
  'one is replaced': settle('replaced', 1),
  'one is refused': settle('refused', 1),
  'one is credited': settle('credited', 1),
  'both are credited': settle('credited', 2),
  'void the last credit': {
    run: async (h) => {
      const last = await h.db
        .selectFrom('purchasingCredits')
        .select('id')
        .where('voidedAt', 'is', null)
        .orderBy('createdAt', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      if (last === undefined) throw missing();
      return h.purchasing('voidSupplierCredit', { creditId: last.id, reason: REASON }, h.ownerId);
    },
  },
  'take the credit back in cash': {
    run: async (h, account) => {
      const amount = (await balancesOf(h, account)).credit.get(account.supplierId) ?? 0;
      return h.purchasing(
        'receiveSupplierRefund',
        { supplierId: account.supplierId, amount, account: 'cash' },
        h.ownerId,
      );
    },
  },
};

const sum = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((total, row) => total + Number(row.amount), 0);

async function standing(h: RepairHarness, account: Account) {
  const { status, total, paid } = await billOf(h, account);
  const balances = await balancesOf(h, account);
  const payments = await h.db
    .selectFrom('purchasingPayments')
    .select(['amount', 'voidedAt'])
    .execute();
  const credits = await h.db
    .selectFrom('purchasingCredits')
    .select(['amount', 'voidedAt'])
    .execute();
  const refunds = await h.db.selectFrom('purchasingRefunds').select('amount').execute();
  const returns = await h.db.selectFrom('purchasingReturns').select('id').execute();
  const parts = { out: 0, credited: 0 };
  for (const { id } of returns) {
    const { lines } = (await h.purchasingQuery('getReturn', { returnId: id }, h.ownerId))
      .rows[0] as ReturnDetailRow;
    parts.out += lines[0]!.open;
    parts.credited += lines[0]!.credited;
  }
  const item = (await h.queryInventory('getItem', { itemId: account.itemId }, h.ownerId))
    .rows[0] as { onHand: number };
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  return {
    status: status as string,
    total,
    paid: status === 'void' ? 0 : paid,
    credit: balances.credit.get(account.supplierId) ?? 0,
    paidOut: sum(payments.filter((row) => row.voidedAt === null)),
    creditNotes: sum(credits.filter((row) => row.voidedAt === null)),
    givenBack: sum(refunds),
    returns: returns.length,
    ...parts,
    onHand: item.onHand,
    drawer: drawer.expected,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: amounts only matter by their sign. */
const situation = (s: Standing): string =>
  JSON.stringify([
    s.status,
    s.total,
    s.paid > 0,
    s.paid < s.total,
    s.credit > 0,
    s.paidOut > 0,
    s.creditNotes > 0,
    s.givenBack > 0,
    s.out,
    s.onHand >= PIECES,
  ]);

function wrongWith(s: Standing, before: Standing): string[] {
  const came = s.paidOut + s.creditNotes - s.givenBack;
  return [
    s.drawer !== FLOAT - s.paidOut + s.givenBack ? `the drawer holds ${s.drawer}` : '',
    s.onHand + s.out + s.credited !== PIECES
      ? `${s.onHand} here, ${s.out} out, ${s.credited} credited`
      : '',
    // The same pieces sent back twice, each seen on the shelf, leave the shelf below zero to check.
    (s.onHand < 0 && s.returns < 2) || s.out < 0 ? 'fewer than no pieces' : '',
    s.creditNotes !== s.credited * PRICE ? `credit ${s.creditNotes} for ${s.credited} parts` : '',
    s.paid + s.credit !== Math.max(0, came) ? `${s.paid} paid and ${s.credit} left of ${came}` : '',
    before.status === 'void' && s.status !== 'void' ? 'a void bill came back' : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a supplier’s account, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5401,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: [
        'purchasing_bills',
        'purchasing_bill_lines',
        'purchasing_payments',
        'purchasing_returns',
        'purchasing_return_lines',
        'purchasing_return_settlements',
        'purchasing_return_settlement_lines',
        'purchasing_credits',
        'purchasing_refunds',
        'money_entries',
        'money_lines',
        'inventory_movements',
        'inventory_costs',
      ],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(15);
  },
);
