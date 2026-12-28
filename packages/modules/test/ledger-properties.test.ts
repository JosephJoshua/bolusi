// Properties of the pure money and stock arithmetic, checked over generated inputs rather than a
// few hand-picked ones: every money record balances, a void cancels it exactly, the average cost
// never leaves the range of what was paid, landed costs add back up to what the bills charged, and
// commission never exceeds the profit it is taken from.
import fc from 'fast-check';
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import {
  CASH_ACCOUNT,
  CASH_MOVE_KINDS,
  ENTRY_KINDS,
  MAX_AMOUNT,
  SYSTEM_ACCOUNT,
  type CashMoveKind,
} from '../src/money/constants.js';
import { postingsFor, reversalOf, type Posting } from '../src/money/postings.js';
import {
  changeLooksWrong,
  changeToCheck,
  digitsOf,
  digitsText,
  rupiah as typedRupiah,
} from '../src/money/payment-entry.js';
import { costOnUse, foldCost, OWN_ITEM, type CostMovement } from '../src/inventory/cost.js';
import { MAX_UNIT_COST, STOCK_PLACES } from '../src/inventory/constants.js';
import { landedCosts, landedTotals, type LandedBill } from '../src/purchasing/bills/landed.js';
import { commissionOn } from '../src/pay/commission.js';
import { groupedRupiah, parseRupiah } from '../src/shared/rupiah.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

/** Net debit per account. */
function net(postings: readonly Posting[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of postings) out.set(p.account, (out.get(p.account) ?? 0) + p.debit - p.credit);
  return out;
}

const amount = fc.integer({ min: 1, max: MAX_AMOUNT });
const drawer = fc.constantFrom(CASH_ACCOUNT, 'account:drawer-2', 'account:drawer-3');
const account = fc.option(fc.constantFrom(CASH_ACCOUNT, 'account:bank', 'account:qris'), {
  nil: null,
});

const postingInput = fc.record({
  kind: fc.constantFrom(...ENTRY_KINDS),
  amount,
  account,
  subKind: fc.constantFrom(...CASH_MOVE_KINDS),
  drawer: fc.option(drawer, { nil: null }),
});

describe('posting rules', () => {
  test('every record balances, with each line on one side and never negative', () => {
    fc.assert(
      fc.property(postingInput, fc.integer({ min: -MAX_AMOUNT, max: MAX_AMOUNT }), (input, n) => {
        // An adjustment is the one record that may be negative.
        const lines = postingsFor(input.kind === 'cash_adjusted' ? { ...input, amount: n } : input);
        const debit = lines.reduce((sum, p) => sum + p.debit, 0);
        const credit = lines.reduce((sum, p) => sum + p.credit, 0);
        expect(debit).toBe(credit);
        for (const p of lines) {
          expect(p.debit).toBeGreaterThanOrEqual(0);
          expect(p.credit).toBeGreaterThanOrEqual(0);
          expect(p.debit === 0 || p.credit === 0).toBe(true);
        }
      }),
    );
  });

  test('a void cancels every account exactly', () => {
    fc.assert(
      fc.property(postingInput, (input) => {
        const lines = postingsFor(input);
        for (const [, value] of net([...lines, ...reversalOf(lines)])) expect(value).toBe(0);
      }),
    );
  });

  test('a count moves no money; an adjustment moves the drawer by exactly its amount', () => {
    fc.assert(
      // An adjustment is never zero (its schema refuses one).
      fc.property(
        drawer,
        fc.integer({ min: -MAX_AMOUNT, max: MAX_AMOUNT }).filter((n) => n !== 0),
        (place, n) => {
          expect(
            postingsFor({
              kind: 'cash_counted',
              amount: n,
              account: null,
              subKind: null,
              drawer: place,
            }),
          ).toEqual([]);
          const adjusted = net(
            postingsFor({
              kind: 'cash_adjusted',
              amount: n,
              account: null,
              subKind: null,
              drawer: place,
            }),
          );
          expect(adjusted.get(place) ?? 0).toBe(n);
          expect(adjusted.get(SYSTEM_ACCOUNT.cashOverShort) ?? 0).toBe(-n);
        },
      ),
    );
  });

  // What each cash move does to the drawer it names, as the counter reads it.
  const drawerEffect: Record<CashMoveKind, -1 | 1> = {
    withdrawal: -1,
    expense: -1,
    deposit: -1,
    transfer: -1,
    float: 1,
    income: 1,
  };

  test('a cash move changes its drawer by its amount, and a transfer adds it to the other drawer', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CASH_MOVE_KINDS),
        amount,
        drawer,
        drawer,
        (kind, value, from, to) => {
          // The rules refuse a deposit or transfer into the drawer it leaves (`sameDrawer`).
          fc.pre((kind !== 'transfer' && kind !== 'deposit') || from !== to);
          const moved = net(
            postingsFor({
              kind: 'cash_moved',
              amount: value,
              account: to,
              subKind: kind,
              drawer: from,
            }),
          );
          expect(moved.get(from)).toBe(drawerEffect[kind] * value);
          if (kind === 'transfer' || kind === 'deposit') expect(moved.get(to)).toBe(value);
        },
      ),
    );
  });

  test('payments and refunds move their account by the amount, against what the customer owes', () => {
    fc.assert(
      fc.property(amount, account, (value, via) => {
        const paid = net(
          postingsFor({ kind: 'payment_received', amount: value, account: via, subKind: null }),
        );
        const refunded = net(
          postingsFor({ kind: 'refund_paid', amount: value, account: via, subKind: null }),
        );
        expect(paid.get(via ?? CASH_ACCOUNT)).toBe(value);
        expect(paid.get(SYSTEM_ACCOUNT.receivable)).toBe(-value);
        expect(refunded.get(via ?? CASH_ACCOUNT)).toBe(-value);
        expect(refunded.get(SYSTEM_ACCOUNT.receivable)).toBe(value);
      }),
    );
  });
});

describe('what each record books', () => {
  const A = SYSTEM_ACCOUNT;
  // Net debit per account for 1.000 of each kind, through an account when it names one and
  // through the drawer when it names none. A record that books nothing, or books the wrong
  // account, balances just the same, so balancing alone does not catch it.
  const cases: [string, Parameters<typeof postingsFor>[0], Record<string, number>][] = [
    [
      'charge',
      { kind: 'charge_recorded', amount: 1_000, account: null, subKind: null },
      { [A.receivable]: 1_000, [A.serviceRevenue]: -1_000 },
    ],
    [
      'charge to its revenue',
      { kind: 'charge_recorded', amount: 1_000, account: 'sales', subKind: null },
      { [A.receivable]: 1_000, sales: -1_000 },
    ],
    [
      'charge reduced',
      { kind: 'charge_reduced', amount: 1_000, account: null, subKind: null },
      { [A.revenueAdjustment]: 1_000, [A.receivable]: -1_000 },
    ],
    [
      'cash payment',
      { kind: 'payment_received', amount: 1_000, account: null, subKind: null },
      { [CASH_ACCOUNT]: 1_000, [A.receivable]: -1_000 },
    ],
    [
      'cash refund',
      { kind: 'refund_paid', amount: 1_000, account: null, subKind: null },
      { [A.receivable]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'withdrawal',
      { kind: 'cash_moved', amount: 1_000, account: null, subKind: 'withdrawal' },
      { [A.ownerDraw]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'expense',
      { kind: 'cash_moved', amount: 1_000, account: null, subKind: 'expense' },
      { [A.expense]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'float',
      { kind: 'cash_moved', amount: 1_000, account: null, subKind: 'float' },
      { [CASH_ACCOUNT]: 1_000, [A.ownerCapital]: -1_000 },
    ],
    [
      'income',
      { kind: 'cash_moved', amount: 1_000, account: null, subKind: 'income' },
      { [CASH_ACCOUNT]: 1_000, [A.otherIncome]: -1_000 },
    ],
    [
      'adjustment up',
      { kind: 'cash_adjusted', amount: 1_000, account: null, subKind: null },
      { [CASH_ACCOUNT]: 1_000, [A.cashOverShort]: -1_000 },
    ],
    [
      'adjustment down',
      { kind: 'cash_adjusted', amount: -1_000, account: null, subKind: null },
      { [A.cashOverShort]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'supplier paid from the drawer',
      { kind: 'supplier_paid', amount: 1_000, account: null, subKind: null },
      { [A.payable]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'supplier paid from a bank',
      { kind: 'supplier_paid', amount: 1_000, account: 'account:bank', subKind: null },
      { [A.payable]: 1_000, 'account:bank': -1_000 },
    ],
    [
      'kasbon from the drawer',
      { kind: 'kasbon_granted', amount: 1_000, account: null, subKind: null },
      { [A.staffAdvances]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'kasbon paid back into the drawer',
      { kind: 'kasbon_settled', amount: 1_000, account: null, subKind: null },
      { [CASH_ACCOUNT]: 1_000, [A.staffAdvances]: -1_000 },
    ],
    [
      'salary from the drawer',
      { kind: 'salary_paid', amount: 1_000, account: null, subKind: null },
      { [A.salaries]: 1_000, [CASH_ACCOUNT]: -1_000 },
    ],
    [
      'salary from a bank',
      { kind: 'salary_paid', amount: 1_000, account: 'account:bank', subKind: null },
      { [A.salaries]: 1_000, 'account:bank': -1_000 },
    ],
  ];
  test.each(cases)('%s', (_name, input, expected) => {
    expect(Object.fromEntries(net(postingsFor(input)))).toEqual(expected);
  });

  test('every kind but a count and a card machine’s settlement books something', () => {
    fc.assert(
      fc.property(postingInput, (input) => {
        fc.pre(!['cash_counted', 'card_settled'].includes(input.kind));
        // The rules refuse a deposit or transfer that names no account, or the drawer it leaves.
        fc.pre(
          input.kind !== 'cash_moved' ||
            !['deposit', 'transfer'].includes(input.subKind) ||
            (input.account !== null && input.account !== (input.drawer ?? CASH_ACCOUNT)),
        );
        const moved = [...net(postingsFor(input)).values()].filter((v) => v !== 0);
        expect(moved.length).toBeGreaterThan(0);
      }),
    );
  });
});

describe('change check', () => {
  test('asks exactly when some cash line hands back a largest note or more, and sums only those', () => {
    const line = fc.record({
      account: fc.constant(CASH_ACCOUNT),
      amount: fc.integer({ min: 1, max: 5_000_000 }),
      reference: fc.constant(null),
      tendered: fc.option(fc.integer({ min: 0, max: 10_000_000 }), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(line, { maxLength: 10 }), (payments) => {
        const flagged = payments.filter(
          (p) => p.tendered !== null && changeLooksWrong(p.tendered, p.amount),
        );
        const check = changeToCheck(payments);
        if (flagged.length === 0) {
          expect(check).toBeNull();
          return;
        }
        expect(check).toEqual({
          change: flagged.reduce((sum, p) => sum + p.tendered! - p.amount, 0),
          tendered: flagged.reduce((sum, p) => sum + p.tendered!, 0),
          amount: flagged.reduce((sum, p) => sum + p.amount, 0),
        });
      }),
    );
  });
});

describe('average cost', () => {
  const ids = fc.uniqueArray(fc.integer({ min: 0, max: 1_000_000 }), {
    minLength: 1,
    maxLength: 30,
  });

  /** Movements with unique ids; receipts only, priced or not, and takes of what is held. */
  const movements = ids.chain((idList) =>
    fc.tuple(
      ...idList.map((n) =>
        fc.oneof(
          fc.record({
            id: fc.constant(`m${String(n).padStart(7, '0')}`),
            at: fc.integer({ min: 0, max: 50 }),
            kind: fc.constant('received' as const),
            qty: fc.integer({ min: 1, max: 1_000 }),
            place: fc.constant('stock' as const),
            fromPlace: fc.constant(null),
            counted: fc.constant(null),
            unitCost: fc.option(fc.integer({ min: 0, max: MAX_UNIT_COST }), { nil: null }),
            useKind: fc.constantFrom(null, 'purchase_receipt', 'transfer_cancel'),
          }),
          fc.record({
            id: fc.constant(`m${String(n).padStart(7, '0')}`),
            at: fc.integer({ min: 0, max: 50 }),
            kind: fc.constantFrom('taken' as const, 'put_back' as const, 'sent' as const),
            qty: fc.integer({ min: -50, max: 50 }),
            place: fc.constant('stock' as const),
            fromPlace: fc.constant(null),
            counted: fc.constant(null),
            unitCost: fc.constant(null),
            useKind: fc.constant(null),
          }),
          fc.record({
            id: fc.constant(`m${String(n).padStart(7, '0')}`),
            at: fc.integer({ min: 0, max: 50 }),
            kind: fc.constant('counted' as const),
            qty: fc.constant(0),
            place: fc.constantFrom(...STOCK_PLACES),
            fromPlace: fc.constant(null),
            counted: fc.integer({ min: 0, max: 500 }),
            unitCost: fc.constant(null),
            useKind: fc.constant(null),
          }),
          fc.record({
            id: fc.constant(`m${String(n).padStart(7, '0')}`),
            at: fc.integer({ min: 0, max: 50 }),
            kind: fc.constant('moved' as const),
            qty: fc.integer({ min: 1, max: 20 }),
            place: fc.constant('rusak' as const),
            fromPlace: fc.constant('stock' as const),
            counted: fc.constant(null),
            unitCost: fc.constant(null),
            useKind: fc.constant(null),
          }),
        ),
      ),
    ),
  ) as fc.Arbitrary<CostMovement[]>;

  test('does not depend on the order movements are read in', () => {
    fc.assert(
      fc.property(
        movements.chain((list) =>
          fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length })),
        ),
        ([list, shuffled]) => {
          const a = foldCost(list, OWN_ITEM);
          const b = foldCost(shuffled, OWN_ITEM);
          expect(b.average).toBe(a.average);
          expect(b.unpriced).toBe(a.unpriced);
          expect([...b.at].sort()).toEqual([...a.at].sort());
        },
      ),
    );
  });

  test("the stock's worth is every rupiah that came in less every rupiah that left", () => {
    fc.assert(
      fc.property(movements, (list) => {
        const fold = foldCost(list, OWN_ITEM);
        const moved = [...fold.moved.values()].reduce<number>((sum, v) => sum + (v ?? 0), 0);
        expect(moved).toBe(fold.value);
        expect(Number.isInteger(fold.value)).toBe(true);
      }),
    );
  });

  test('a delivery an owner voided leaves everything as if it never came', () => {
    fc.assert(
      fc.property(
        movements,
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 1, max: 40 }),
        fc.option(fc.integer({ min: 0, max: 900_000 })),
        (list, a, b, qty, unitCost) => {
          const [came, left] = [Math.min(a, b), Math.max(a, b)];
          const source = { useKind: 'purchase_receipt', useId: 'wrong' };
          const wrong = (id: string, at: number, extra: Partial<CostMovement>): CostMovement => ({
            id,
            at,
            kind: 'received',
            qty,
            place: 'stock',
            fromPlace: null,
            counted: null,
            unitCost: null,
            ...source,
            ...extra,
          });
          // Whoever counted the shelf while the pieces were on it counted them too.
          const beside = list.map((one) =>
            one.kind === 'counted' && one.place === 'stock' && one.at >= came && one.at <= left
              ? { ...one, counted: one.counted! + qty }
              : one,
          );
          const without = foldCost(list, OWN_ITEM);
          const voided = foldCost(
            [
              ...beside,
              wrong('a', came, { unitCost }),
              wrong('z', left, { kind: 'reversed', qty: -qty }),
            ],
            OWN_ITEM,
          );
          expect(voided.average).toBe(without.average);
          expect(voided.value).toBe(without.value);
          expect(voided.unpriced).toBe(without.unpriced);
          for (const { id } of list) {
            expect(voided.moved.get(id)).toBe(without.moved.get(id));
            expect(voided.repriced.get(id)).toBe(without.repriced.get(id));
          }
          expect((voided.moved.get('a') ?? 0) + (voided.moved.get('z') ?? 0)).toBe(0);
        },
      ),
    );
  });

  test('a part bought at Rp 0 with the stock below zero is worth 0, not -0', () => {
    // The property above found it once: -4 pieces x Rp 0 is -0, and -0 is not 0.
    const base = { place: 'stock' as const, fromPlace: null, counted: null, useId: null };
    const fold = foldCost(
      [
        { ...base, id: 'a', at: 1, kind: 'taken', qty: -5, unitCost: null, useKind: null },
        {
          ...base,
          id: 'b',
          at: 2,
          kind: 'received',
          qty: 1,
          unitCost: 0,
          useKind: 'purchase_receipt',
        },
      ],
      OWN_ITEM,
    );
    expect(Object.is(fold.value, 0)).toBe(true);
    expect(Object.is(fold.moved.get('b'), 0)).toBe(true);
    expect(Object.is(fold.worth.get('b'), 0)).toBe(true);
  });

  test('never leaves the prices paid when pieces left at an average rounded up', () => {
    // The property below found it: 8 pieces for Rp 12 average Rp 2, so 7 of them leave with Rp 14.
    const base = { place: 'stock' as const, fromPlace: null, counted: null, useId: null };
    const bought = { ...base, kind: 'received' as const, useKind: 'purchase_receipt' };
    const fold = foldCost(
      [
        { ...bought, id: 'a', at: 1, qty: 2, unitCost: 0 },
        { ...bought, id: 'b', at: 2, qty: 6, unitCost: 2 },
        { ...base, id: 'c', at: 3, kind: 'taken', qty: -7, unitCost: null, useKind: null },
        { ...bought, id: 'd', at: 4, qty: 1, unitCost: 0 },
      ],
      OWN_ITEM,
    );
    expect(fold.average).toBe(0);
    // The worth itself stays exact: Rp 12 came in and Rp 14 left.
    expect(fold.value).toBe(-2);
  });

  test('stays a whole rupiah between the cheapest and dearest price paid', () => {
    fc.assert(
      fc.property(movements, (list) => {
        const prices = list.flatMap((m) =>
          m.kind === 'received' && m.unitCost !== null ? [m.unitCost] : [],
        );
        const { average, unpriced, at } = foldCost(list, OWN_ITEM);
        expect(unpriced).toBe(
          list.filter(
            (m) =>
              m.kind === 'received' &&
              m.unitCost === null &&
              ![
                'transfer_cancel',
                'transfer_settlement',
                'return_replacement',
                'return_refused',
                'return_cancelled',
              ].includes(m.useKind ?? ''),
          ).length,
        );
        if (prices.length === 0) {
          expect(average).toBeNull();
          return;
        }
        expect(Number.isInteger(average)).toBe(true);
        expect(average).toBeGreaterThanOrEqual(Math.min(...prices));
        expect(average).toBeLessThanOrEqual(Math.max(...prices));
        for (const value of at.values()) {
          if (value === null) continue;
          expect(value).toBeGreaterThanOrEqual(Math.min(...prices));
          expect(value).toBeLessThanOrEqual(Math.max(...prices));
        }
      }),
    );
  });

  test('runs by when movements happened, not by their ids', () => {
    const base = {
      place: 'stock' as const,
      fromPlace: null,
      counted: null,
      useKind: 'purchase_receipt',
      useId: null,
    };
    // Bought at 1.000, all used up, then bought at 3.000: the average is the new price. Read by
    // id instead, the dearer lot would come first and the cheaper one would set the average.
    const fold = foldCost(
      [
        { ...base, id: 'z', at: 1, kind: 'received', qty: 10, unitCost: 1_000 },
        { ...base, id: 'y', at: 2, kind: 'taken', qty: -10, unitCost: null, useKind: null },
        { ...base, id: 'a', at: 3, kind: 'received', qty: 10, unitCost: 3_000 },
      ],
      OWN_ITEM,
    );
    expect(fold.average).toBe(3_000);
    expect(fold.at.get('y')).toBe(1_000);
  });

  test('a count without a figure (an older record) moves stock by its change', () => {
    const base = {
      place: 'stock' as const,
      fromPlace: null,
      useKind: 'purchase_receipt',
      useId: null,
    };
    const fold = foldCost(
      [
        { ...base, id: 'a', at: 1, kind: 'counted', qty: 4, counted: null, unitCost: null },
        { ...base, id: 'b', at: 2, kind: 'received', qty: 4, counted: null, unitCost: 3_000 },
        { ...base, id: 'c', at: 0, kind: 'received', qty: 1, counted: null, unitCost: 1_000 },
      ],
      OWN_ITEM,
    );
    // 5 on hand at 1.000 (1 received, then 4 more counted), then 4 at 3.000: 17.000 / 9.
    expect(fold.average).toBe(Math.round(17_000 / 9));
  });

  test('a servisan’s parts cost nothing known while their price is not typed', () => {
    const base = { place: 'stock' as const, fromPlace: null, counted: null };
    const list = [
      {
        ...base,
        id: 'a',
        at: 1,
        kind: 'received' as const,
        qty: 3,
        unitCost: null,
        useKind: 'purchase_receipt',
        useId: null,
      },
      {
        ...base,
        id: 'b',
        at: 2,
        kind: 'taken' as const,
        qty: -1,
        unitCost: null,
        useKind: null,
        useId: 'u',
      },
    ];
    expect(costOnUse(list, foldCost(list, OWN_ITEM), 'u')).toEqual({ out: 1, cost: null });
  });

  test('parts bought at one price cost that price, however they arrive', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_UNIT_COST }),
        fc.array(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 20 }),
        (price, lots) => {
          const list: CostMovement[] = lots.map((qty, i) => ({
            id: `r${i}`,
            at: i,
            kind: 'received',
            qty,
            place: 'stock',
            fromPlace: null,
            counted: null,
            unitCost: price,
            useKind: 'purchase_receipt',
            useId: `rc${i}`,
          }));
          expect(foldCost(list, OWN_ITEM).average).toBe(price);
        },
      ),
    );
  });

  test('a servisan that put back all it took cost nothing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_UNIT_COST }),
        fc.integer({ min: 1, max: 100 }),
        fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 10 }),
        (price, stock, takes) => {
          const list: (CostMovement & { useId: string | null })[] = [
            {
              id: 'a0',
              at: 0,
              kind: 'received',
              qty: stock,
              place: 'stock',
              fromPlace: null,
              counted: null,
              unitCost: price,
              useKind: 'purchase_receipt',
              useId: null,
            },
          ];
          takes.forEach((qty, i) => {
            const base = {
              place: 'stock' as const,
              fromPlace: null,
              counted: null,
              unitCost: null,
              useKind: null,
            };
            list.push({
              ...base,
              id: `b${i}`,
              at: 1 + 2 * i,
              kind: 'taken',
              qty: -qty,
              useId: 'u',
            });
            list.push({ ...base, id: `c${i}`, at: 2 + 2 * i, kind: 'put_back', qty, useId: 'u' });
          });
          expect(costOnUse(list, foldCost(list, OWN_ITEM), 'u')).toEqual({ out: 0, cost: 0 });
        },
      ),
    );
  });
});

describe('landed cost', () => {
  const items = ['p1', 'p2', 'p3', 'p4'];
  const bill = fc.record({
    charges: fc.integer({ min: 0, max: 50_000_000 }),
    lines: fc.array(
      fc.record({
        itemId: fc.constantFrom(...items),
        qty: fc.integer({ min: 1, max: 1_000 }),
        unitPrice: fc.integer({ min: 0, max: 50_000_000 }),
      }),
      { minLength: 1, maxLength: 6 },
    ),
  });

  test('adds back up to what the bills charged, within rounding to whole rupiah', () => {
    fc.assert(
      fc.property(fc.array(bill, { minLength: 1, maxLength: 4 }), (bills: LandedBill[]) => {
        const costs = landedCosts(bills);
        const pieces = new Map<string, number>();
        for (const b of bills)
          for (const line of b.lines)
            pieces.set(line.itemId, (pieces.get(line.itemId) ?? 0) + line.qty);
        const charged = bills.reduce(
          (sum, b) => sum + b.charges + b.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0),
          0,
        );
        let landed = 0;
        let slack = 0;
        for (const [item, n] of pieces) {
          const cost = costs.get(item)!;
          expect(Number.isInteger(cost)).toBe(true);
          expect(cost).toBeGreaterThanOrEqual(0);
          landed += cost * n;
          // Each part's total rounds to a rupiah, then its per-piece price to half a piece's rupiah.
          slack += 1 + n / 2;
        }
        expect(Math.abs(landed - charged)).toBeLessThanOrEqual(slack);
      }),
    );
  });

  test('with no charges a part costs what the nota says', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_UNIT_COST }),
        fc.array(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 5 }),
        (price, qtys) => {
          const costs = landedCosts([
            { charges: 0, lines: qtys.map((qty) => ({ itemId: 'p', qty, unitPrice: price })) },
          ]);
          expect(costs.get('p')).toBe(price);
        },
      ),
    );
  });

  // Each line takes a share cut between two whole-rupiah marks so the parts add up to the nota, so
  // more ongkir can move a rupiah from one line to its neighbour, and no more than that.
  const noCheaperThanRounding = (b: LandedBill, more: number): void => {
    const before = landedTotals([b]);
    const after = landedTotals([{ ...b, charges: b.charges + more }]);
    for (const [item, was] of before) {
      const now = after.get(item)!;
      const lines = b.lines.filter((line) => line.itemId === item).length;
      expect(was.cost - now.cost).toBeLessThanOrEqual(lines);
      expect(was.unitCost - now.unitCost).toBeLessThanOrEqual(1);
    }
    const sum = (totals: typeof before) => [...totals.values()].reduce((n, t) => n + t.cost, 0);
    expect(sum(after) - sum(before)).toBe(more);
  };

  test('more ongkir makes a part cheaper by its rounding at most', () => {
    fc.assert(fc.property(bill, fc.integer({ min: 0, max: 10_000_000 }), noCheaperThanRounding));
  });

  test('one rupiah more ongkir may move a rupiah between parts', () => {
    const nota: LandedBill = {
      charges: 4_687_195,
      lines: [
        { itemId: 'p1', qty: 426, unitPrice: 7_317_482 },
        { itemId: 'p2', qty: 1, unitPrice: 58_321 },
        { itemId: 'p1', qty: 191, unitPrice: 9_671_351 },
      ],
    };
    noCheaperThanRounding(nota, 1);
    expect(landedCosts([nota]).get('p2')).toBe(58_377);
    expect(landedCosts([{ ...nota, charges: nota.charges + 1 }]).get('p2')).toBe(58_376);
  });
});

describe('commission', () => {
  test('is whole rupiah, never negative and never more than the profit', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -MAX_AMOUNT, max: MAX_AMOUNT }),
        fc.integer({ min: 0, max: 100 }),
        (profit, percent) => {
          const c = commissionOn(profit, percent);
          expect(Number.isInteger(c)).toBe(true);
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThanOrEqual(Math.max(0, profit));
          if (profit > 0) expect(c).toBe(Math.floor((profit * percent) / 100));
        },
      ),
    );
  });
});

describe('typing rupiah', () => {
  test('what is shown grouped reads back as the same amount', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_AMOUNT }), (n) => {
        expect(parseRupiah(groupedRupiah(String(n)), MAX_AMOUNT)).toBe(n);
        expect(parseRupiah(`Rp ${groupedRupiah(String(n))}`, MAX_AMOUNT)).toBe(n);
      }),
    );
  });

  test('an amount field keeps only digits, drops leading zeros and refuses more than 13', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (text) => {
        const digits = text.replace(/\D/g, '');
        const kept = digitsOf(text);
        if (digits.replace(/^0+(?=\d)/, '').length > 13) {
          expect(kept).toBeNull();
          return;
        }
        expect(kept).toBe(digits.replace(/^0+(?=\d)/, ''));
        expect(typedRupiah(text)).toBe(digits === '' ? null : Number(digits));
        expect(digitsText(kept!)).toBe(kept === '' ? '' : groupedRupiah(kept!));
      }),
    );
    expect(digitsOf('Rp 0.650.000')).toBe('650000');
    expect(digitsOf('00')).toBe('0');
    expect(digitsOf('1'.repeat(13))).toBe('1'.repeat(13));
    expect(digitsOf('1'.repeat(14))).toBeNull();
  });

  test('an amount over the limit is refused, never cut down', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_AMOUNT }),
        fc.integer({ min: 1, max: 1_000 }),
        (max, over) => {
          expect(parseRupiah(String(max + over), max)).toBeNull();
        },
      ),
    );
  });
});
