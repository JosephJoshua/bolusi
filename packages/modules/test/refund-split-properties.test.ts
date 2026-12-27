// What the counter may hand back, and through which account, checked over generated payment
// histories: never more than the customer overpaid, never through an account more than overpaid
// through it, the drawer first, and every rupiah of credit accounted for.
import fc from 'fast-check';
import { expect, test } from 'vitest';

import { CASH_ACCOUNT } from '../src/money/constants.js';
import { overpaidByAccount, refundSplit, type OverpaymentEntry } from '../src/money/rules.js';

const accounts = [CASH_ACCOUNT, 'account:bank', 'account:qris'];
const entry: fc.Arbitrary<OverpaymentEntry> = fc.oneof(
  fc.record({
    kind: fc.constant('payment_received'),
    account: fc.constantFrom(...accounts),
    amount: fc.integer({ min: 1, max: 500 }).map((n) => n * 1_000),
    voidedBy: fc.option(fc.constant('owner'), { nil: null, freq: 4 }),
  }),
  fc.record({
    kind: fc.constant('refund_paid'),
    account: fc.constantFrom(...accounts),
    amount: fc.integer({ min: 1, max: 200 }).map((n) => n * 1_000),
    voidedBy: fc.constant(null),
  }),
);
const history = fc.array(entry, { maxLength: 12 });
const bill = fc.integer({ min: 0, max: 2_000 }).map((n) => n * 1_000);

test('each account gives back what is left of its own payments once the bill is covered', () => {
  fc.assert(
    fc.property(history, bill, (entries, charged) => {
      const overpaid = overpaidByAccount(entries, charged);
      const live = entries.filter((e) => e.kind === 'payment_received' && e.voidedBy === null);
      const paid = live.reduce((sum, e) => sum + e.amount, 0);
      const refunded = entries
        .filter((e) => e.kind === 'refund_paid')
        .reduce((sum, e) => sum + e.amount, 0);
      const total = [...overpaid.values()].reduce((sum, v) => sum + v, 0);
      // Every rupiah paid either covers the bill, went back, or is still over.
      expect(total).toBe(paid - Math.min(charged, paid) - refunded);
      // An account never shows more over than was paid through it.
      for (const [account, over] of overpaid) {
        const through = live
          .filter((e) => e.account === account)
          .reduce((sum, e) => sum + e.amount, 0);
        expect(over).toBeLessThanOrEqual(through);
      }
    }),
  );
});

test('payments made together give back up to what each took, bounded by what they are over', () => {
  fc.assert(
    fc.property(history, bill, fc.integer({ min: 0, max: 12 }), (entries, charged, first) => {
      const early = new Set(entries.slice(0, first));
      const overpaid = overpaidByAccount(entries, charged, (one) => early.has(one));
      const sum = (rows: readonly OverpaymentEntry[]) => rows.reduce((all, e) => all + e.amount, 0);
      const live = entries.filter((e) => e.kind === 'payment_received' && e.voidedBy === null);
      const atOnce = live.filter((e) => early.has(e));
      const over = Math.max(0, sum(atOnce) - charged);
      const later = overpaidByAccount(
        entries.filter((e) => !atOnce.includes(e)),
        Math.max(0, charged - sum(atOnce)),
      );
      for (const account of accounts) {
        const own = sum(atOnce.filter((e) => e.account === account));
        expect(overpaid.get(account) ?? 0).toBe(Math.min(own, over) + (later.get(account) ?? 0));
      }
      // None made together: the bill is covered in the order it was paid.
      expect(overpaidByAccount(entries, charged, () => false)).toEqual(
        overpaidByAccount(entries, charged),
      );
    }),
  );
});

test('the counter hands back at most the credit, through accounts that overpaid, drawer first', () => {
  fc.assert(
    fc.property(
      history,
      bill,
      fc.integer({ min: 0, max: 3_000 }).map((n) => n * 1_000),
      (entries, charged, credit) => {
        const overpaid = overpaidByAccount(entries, charged);
        const refunds = refundSplit(entries, credit, charged);
        const available = [...overpaid.values()].reduce((sum, v) => sum + Math.max(0, v), 0);
        const total = refunds.reduce((sum, r) => sum + r.amount, 0);
        expect(total).toBe(Math.min(credit, available));
        expect(new Set(refunds.map((r) => r.account)).size).toBe(refunds.length);
        for (const r of refunds) {
          expect(r.amount).toBeGreaterThan(0);
          expect(r.amount).toBeLessThanOrEqual(overpaid.get(r.account)!);
        }
        // The drawer gives back first: another account only once the drawer has nothing more.
        const fromDrawer = refunds.find((r) => r.account === CASH_ACCOUNT)?.amount ?? 0;
        if (refunds.some((r) => r.account !== CASH_ACCOUNT)) {
          expect(fromDrawer).toBe(Math.max(0, overpaid.get(CASH_ACCOUNT) ?? 0));
        }
      },
    ),
  );
});
