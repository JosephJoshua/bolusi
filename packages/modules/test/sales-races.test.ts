// Every pair of steps two offline devices can take on one sale, from every situation it can be in
// (support/races.ts). The random walks in sales-walk-model.test.ts go further than two steps apart.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { MONEY_CONFLICT_KEY } from '../src/money/constants.js';
import type { DocumentMoney } from '../src/money/queries.js';
import {
  priceCategoriesBasisOf,
  type PriceCategoryRow,
  type SaleRow,
} from '../src/sales/queries.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';
import { refundedTwice } from './support/refunded-twice.js';

const PIECES = 5;
const PRICE = { case: 35_000, cable: 20_000 };
/** What the customer pays at the counter for two cases; the rest is on bon. */
const PAID = 40_000;
const REASON = 'Salah tipe HP';
const LOWERED = 'Pelanggan lama';
const LOWERED_BY = 10_000;

interface Sold {
  readonly saleId: string;
  readonly label: string;
  readonly caseId: string;
  readonly cableId: string;
}

async function start(h: RepairHarness): Promise<Sold> {
  const categories = (await h.salesQuery('priceCategories', {}, h.ownerId)).rows;
  await h.sales(
    'setPriceCategories',
    {
      basis: priceCategoriesBasisOf(categories as unknown as PriceCategoryRow[]),
      umum: { name: 'Umum', bonLimit: 1_000_000 },
      others: [],
    },
    h.ownerId,
  );
  const add = async (name: string, price: number): Promise<string> => {
    const item = { name, code: null, fits: [] };
    const { itemId } = (await h.runInventory('addItem', item, h.storeOwnerId)) as {
      itemId: string;
    };
    await h.runInventory('countStock', { counts: [{ itemId, counted: PIECES }] }, h.storeOwnerId);
    await h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);
    return itemId;
  };
  const caseId = await add('Softcase iPhone 13', PRICE.case);
  const cableId = await add('Kabel USB-C', PRICE.cable);
  const { customerId } = (await h.sales(
    'addSaleCustomer',
    { name: 'Yakob', phone: '081299990000' },
    h.cashierId,
  )) as { customerId: string };
  const sold = (await h.sales(
    'recordSale',
    {
      customerId,
      lines: [{ itemId: caseId, qty: 2 }],
      payments: [{ account: 'cash', amount: PAID }],
      bon: 2 * PRICE.case - PAID,
    },
    h.cashierId,
  )) as { saleId: string; saleNumber: string };
  return { saleId: sold.saleId, label: sold.saleNumber, caseId, cableId };
}

const saleOf = async (h: RepairHarness, { saleId }: Sold): Promise<SaleRow> =>
  (await h.salesQuery('sale', { saleId }, h.ownerId)).rows[0] as SaleRow;

const moneyOf = async (h: RepairHarness, { saleId }: Sold): Promise<DocumentMoney> =>
  (await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: saleId }, h.ownerId))
    .rows[0] as DocumentMoney;

const documentOf = (sold: Sold) => ({ kind: 'sales.sale', id: sold.saleId, label: sold.label });

const pay = (share: (owed: number) => number) => async (h: RepairHarness, sold: Sold) =>
  h.money(
    'receivePayments',
    {
      document: documentOf(sold),
      payments: [{ account: 'cash', amount: share((await moneyOf(h, sold)).balance) }],
    },
    h.cashierId,
  );

const back = (sold: Sold, qty: number) => ({
  saleId: sold.saleId,
  reason: REASON,
  lines: [{ itemId: sold.caseId, qty, damaged: false }],
});

const GIVE_BACK = 'give back what is over';

const STEPS: Readonly<Record<string, RaceStep<Sold>>> = {
  'pay part of the bon': { run: pay(() => 10_000) },
  'pay the bon': { run: pay((owed) => owed) },
  'void the last payment': {
    run: async (h, sold) => {
      const paid = (await moneyOf(h, sold)).entries.filter(
        (entry) => entry.kind === 'payment_received' && entry.voidedBy === null,
      );
      if (paid.length === 0) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.money('voidPayment', { entryId: paid.at(-1)!.id, reason: REASON }, h.ownerId);
    },
  },
  'return one': { run: (h, sold) => h.sales('returnSale', back(sold, 1), h.ownerId) },
  'return both': { run: (h, sold) => h.sales('returnSale', back(sold, 2), h.ownerId) },
  exchange: {
    run: (h, sold) =>
      h.sales(
        'exchangeSale',
        {
          back: back(sold, 1),
          sale: { customerId: null, lines: [{ itemId: sold.cableId, qty: 1 }], payments: [] },
        } as never,
        h.ownerId,
      ),
  },
  'lower the bill': {
    run: (h, sold) =>
      h.money(
        'reduceCharge',
        { document: documentOf(sold), amount: LOWERED_BY, reason: LOWERED },
        h.ownerId,
      ),
  },
  [GIVE_BACK]: {
    run: async (h, sold) =>
      h.money(
        'refund',
        {
          document: documentOf(sold),
          account: 'cash',
          amount: -(await moneyOf(h, sold)).balance,
          reason: REASON,
          reference: null,
        },
        h.cashierId,
      ),
  },
  cancel: {
    run: (h, sold) => h.sales('cancelSale', { saleId: sold.saleId, reason: REASON }, h.ownerId),
  },
};

async function standing(h: RepairHarness, sold: Sold) {
  const sale = await saleOf(h, sold);
  const money = await moneyOf(h, sold);
  const onHand = async (itemId: string): Promise<number> =>
    ((await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as { onHand: number })
      .onHand;
  const drawer = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.ownerId)).rows[0] as {
    expected: number;
  };
  return {
    cancelled: sale.cancelled !== null,
    returned: sale.lines[0]!.returned,
    returnedAmount: sale.returnedAmount,
    lowered: money.entries
      .filter((entry) => entry.kind === 'charge_reduced' && entry.reason === LOWERED)
      .reduce((sum, entry) => sum + entry.amount, 0),
    bill: money.charged - money.reduced,
    paid: money.paid,
    refundedTwice: await refundedTwice(h, money),
    balance: money.balance,
    cases: await onHand(sold.caseId),
    cables: await onHand(sold.cableId),
    drawer: drawer.expected,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

const situation = (s: Standing): string =>
  JSON.stringify([
    s.cancelled,
    s.returned,
    s.cables,
    s.lowered > 0,
    Math.sign(s.balance),
    Math.sign(s.paid),
  ]);

function wrongWith(
  s: Standing,
  before: Standing,
  step: string,
  flagged: ReadonlySet<string>,
): string[] {
  // Two refunds unheard of each other, or one of a payment cancelled unheard: the cash is gone.
  const told = s.refundedTwice || flagged.has(MONEY_CONFLICT_KEY.refundedTooMuch);
  const back = s.cancelled ? 2 : s.returned;
  const bill = s.cancelled ? 0 : 2 * PRICE.case - s.returnedAmount - s.lowered;
  // Goods back over the counter before their phone heard the bill was lowered: taken off twice, and
  // flagged for the owner (MONEY_CONFLICT_KEY.takenOffTwice).
  const unheard = s.cancelled && step === 'cancel' && s.lowered > 0 ? LOWERED_BY : 0;
  return [
    s.returned > 2 ? `${s.returned} of 2 pieces came back` : '',
    s.cases !== PIECES - 2 + back ? `${s.cases} cases in stock with ${back} back` : '',
    s.bill !== bill && s.bill !== bill - unheard ? `bills ${s.bill}` : '',
    // A swap moves the goods' value on, no money: with the payment cancelled meanwhile they owe it.
    s.paid < 0 && step !== 'exchange' && !told ? 'more given back than came in' : '',
    step === GIVE_BACK && s.paid < before.paid && s.balance > 0 && !told
      ? `the counter gave back ${s.balance} the customer still owes`
      : '',
    s.balance !== s.bill - s.paid ? `the balance is ${s.balance}` : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a sale, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5101,
      start,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: [
        'sales_sales',
        'sales_sale_lines',
        'sales_returns',
        'sales_return_lines',
        'money_entries',
        'money_lines',
        'inventory_items',
        'inventory_movements',
      ],
    });
    expect(problems).toEqual([]);
    // Fewer means steps stopped working, and the races above no longer reach what they should.
    expect(situations).toBeGreaterThan(15);
  },
);
