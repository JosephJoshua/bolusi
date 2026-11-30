// Payouts: money moved for another module's record (a supplier payment, purchasing; a kasbon, its
// repayment or a month's pay, pay). That module keeps what the money was for and who it went to;
// the money ledger keeps how much moved and through which account (the drawer, a bank account, the
// owner's own money), so Kas reads "Bayar supplier" or "Kasbon", the account and an amount,
// nothing more.
//
// The ledger's side is recorded under the record's own id and only as that record says: the same
// account, the same amount, by the same person, still standing. So nobody takes money out this way
// without the record behind it, and one record takes money out once. The module list hands each
// payout kind's source in, as it does document sources (documents.ts), so dependencies point down.
import type { Kysely } from 'kysely';

import type { PAYOUT_KINDS } from './constants.js';

export type PayoutKind = (typeof PAYOUT_KINDS)[number];

export interface PayoutLookup {
  readonly tenantId: string;
  readonly storeId: string;
  /** The record's id, which is also the money entry's. */
  readonly id: string;
}

export interface PayoutRecord {
  readonly amount: number;
  /**
   * The ledger account it moves: `cash`, `account:<uuid>`, the owner's capital, or for a kasbon
   * held back from pay or written off, the salaries or expense account.
   */
  readonly account: string;
  readonly userId: string;
  readonly voided: boolean;
}

export interface MoneyPayoutSource {
  /**
   * Who may record the ledger's side, and cancel it: the paying module's own permission for the
   * record, so whoever may make the record moves its money with it.
   */
  readonly permission: string;
  /** The record in this store, or null when there is none. */
  find(db: Kysely<never>, lookup: PayoutLookup): Promise<PayoutRecord | null>;
}

/** Where each kind of payout's records live. */
export type MoneyPayoutSources = Readonly<Record<PayoutKind, MoneyPayoutSource>>;
