// The cancel table for kasbon, money paid back and payouts (src/pay/machine.ts): what the rules
// refuse and what the screens offer, from one place.
import { describe, expect, test } from 'vitest';

import { SALARY_REPAYMENT, WRITTEN_OFF } from '../src/pay/constants.js';
import { payCancelRefusal } from '../src/pay/machine.js';
import { payoutUndo } from '../src/pay/statement-view.js';
import type { PayStatement, PayoutRow } from '../src/pay/queries.js';

const standing = { voidedAt: null, drawerSettled: false };
const CAN = { view: true, kasbon: true, givesKasbon: true, pay: true, manage: true, bpjs: true };

describe('pay cancels', () => {
  test('anything cancelled or settled in a later count stays', () => {
    for (const kind of ['advance', 'repayment', 'payout'] as const) {
      const base = { amount: 1, balance: 1, via: 'cash', newerStanding: false };
      expect(payCancelRefusal(kind, { ...base, ...standing })).toBeNull();
      expect(payCancelRefusal(kind, { ...base, ...standing, voidedAt: 5 })).toBe('alreadyVoided');
      expect(payCancelRefusal(kind, { ...base, ...standing, drawerSettled: true })).toBe(
        'drawerSettled',
      );
    }
  });

  test('a kasbon only while all of it is still owed', () => {
    expect(payCancelRefusal('advance', { ...standing, amount: 500, balance: 500 })).toBeNull();
    expect(payCancelRefusal('advance', { ...standing, amount: 500, balance: 900 })).toBeNull();
    expect(payCancelRefusal('advance', { ...standing, amount: 500, balance: 400 })).toBe(
      'advanceSettled',
    );
  });

  test('an installment goes with its payout and a write-off stands', () => {
    expect(payCancelRefusal('repayment', { ...standing, via: 'cash' })).toBeNull();
    expect(payCancelRefusal('repayment', { ...standing, via: SALARY_REPAYMENT })).toBe(
      'repaymentNotAsPayout',
    );
    expect(payCancelRefusal('repayment', { ...standing, via: WRITTEN_OFF })).toBe('writeOffStands');
  });

  test('payouts are cancelled newest first', () => {
    const row = (id: string, createdAt: number): PayoutRow =>
      ({ id, createdAt, voidedAt: null, drawerSettled: false, paid: 1 }) as PayoutRow;
    const older = row('a', 1);
    const newer = row('b', 2);
    const statement = { payouts: [newer, older], kasbon: undefined } as unknown as PayStatement;
    expect(payoutUndo(statement, newer, CAN)).not.toBeNull();
    expect(payoutUndo(statement, older, CAN)).toBeNull();
    const afterUndo = {
      payouts: [{ ...newer, voidedAt: 3 }, older],
      kasbon: undefined,
    } as unknown as PayStatement;
    expect(payoutUndo(afterUndo, older, CAN)).not.toBeNull();
  });
});
