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
import { changeLooksWrong, changeToCheck } from '../src/money/payment-entry.js';
import { costOnUse, foldCost, type CostMovement } from '../src/inventory/cost.js';
import { MAX_UNIT_COST, STOCK_PLACES } from '../src/inventory/constants.js';
import { landedCosts, type LandedBill } from '../src/purchasing/bills/landed.js';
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
          const a = foldCost(list);
          const b = foldCost(shuffled);
          expect(b.average).toBe(a.average);
          expect(b.unpriced).toBe(a.unpriced);
          expect([...b.at].sort()).toEqual([...a.at].sort());
        },
      ),
    );
  });

  test('stays a whole rupiah between the cheapest and dearest price paid', () => {
    fc.assert(
      fc.property(movements, (list) => {
        const prices = list.flatMap((m) =>
          m.kind === 'received' && m.unitCost !== null ? [m.unitCost] : [],
        );
        const { average, unpriced, at } = foldCost(list);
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
          }));
          expect(foldCost(list).average).toBe(price);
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
          expect(costOnUse(list, foldCost(list), 'u')).toEqual({ out: 0, cost: 0 });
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

  test('more ongkir never makes a part cheaper', () => {
    fc.assert(
      fc.property(bill, fc.integer({ min: 0, max: 10_000_000 }), (b, more) => {
        const before = landedCosts([b]);
        const after = landedCosts([{ ...b, charges: b.charges + more }]);
        for (const [item, cost] of before) expect(after.get(item)!).toBeGreaterThanOrEqual(cost);
      }),
    );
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
