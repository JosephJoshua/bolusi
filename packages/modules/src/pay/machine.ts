// When a kasbon, a kasbon paid back, a payout, a THR or a bonus may still be cancelled. The server rules
// (rules.ts) and every screen that offers "Batalkan" (statement-view.tsx, the opening kit) ask
// this one table, so a screen never offers a cancel the server refuses.
//
// What only the server can know stays in the rules: whether the author is the person paid, and
// whether the money's drawer was counted and that count settled after it (`drawerSettled`, which
// the rows carry from the same drawer lock the rules use).

import { SALARY_REPAYMENT } from './constants.js';

interface Standing {
  readonly voidedAt: number | null;
  /** Its drawer was counted after it and that count settled: the cash is final. */
  readonly drawerSettled: boolean;
}

/** The facts each cancel looks at, on top of whether it still stands. */
export interface PayCancelFacts {
  /** A kasbon: whole while nothing came back off the person's kasbon since. */
  readonly advance: Standing & { readonly amount: number; readonly balance: number };
  /** Money paid back, or a kasbon written off: an installment goes with its payout. */
  readonly repayment: Standing & { readonly via: string };
  /** A month's pay: taken back newest first, as they were paid. */
  readonly payout: Standing & { readonly newerStanding: boolean };
  /** A THR or bonus: while no month's pay that stands paid it or counted its PPh 21. */
  readonly extra: Standing & { readonly settled: boolean };
  /** A commission correction: until a payout that stands counted it. */
  readonly adjustment: Pick<Standing, 'voidedAt'> & { readonly paid: boolean };
}

export type PayCancel = keyof PayCancelFacts;

export type PayCancelRefusal =
  | 'alreadyVoided'
  | 'drawerSettled'
  | 'advanceSettled'
  | 'repaymentNotAsPayout'
  | 'newerPayout'
  | 'extraSettled'
  | 'adjustmentPaid';

const CHECKS: {
  readonly [K in PayCancel]: (facts: PayCancelFacts[K]) => PayCancelRefusal | null;
} = {
  advance: (facts) => (facts.balance < facts.amount ? 'advanceSettled' : null),
  repayment: (facts) => (facts.via === SALARY_REPAYMENT ? 'repaymentNotAsPayout' : null),
  payout: (facts) => (facts.newerStanding ? 'newerPayout' : null),
  extra: (facts) => (facts.settled ? 'extraSettled' : null),
  adjustment: (facts) => (facts.paid ? 'adjustmentPaid' : null),
};

/** Why this cannot be cancelled now; null when it can. */
export function payCancelRefusal<K extends PayCancel>(
  kind: K,
  facts: PayCancelFacts[K],
): PayCancelRefusal | null {
  if (facts.voidedAt !== null) return 'alreadyVoided';
  if ('drawerSettled' in facts && facts.drawerSettled) return 'drawerSettled';
  return CHECKS[kind](facts);
}

export function payCancelAllowed<K extends PayCancel>(kind: K, facts: PayCancelFacts[K]): boolean {
  return payCancelRefusal(kind, facts) === null;
}
