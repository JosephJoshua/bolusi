// Payouts: money moved for another module's record (a supplier payment, purchasing; a kasbon, its
// repayment or a month's pay, pay). That module keeps what the money was for and who it went to;
// the money ledger keeps how much moved and through which account (the drawer, a bank account, the
// owner's own money), so Kas reads "Bayar supplier" or "Kasbon", the account and an amount,
// nothing more.
//
// The ledger's side is recorded first, under the record's own id, and stands on its own: money
// out of a drawer its author uses or a bank account the store uses, with the record's own
// permission and limit; money into a bank only by the owners. The record follows it in the same
// command, and its rule requires this entry exactly as it says (the amount, the account, the same
// person), so no record says money moved that did not. A cancel goes the same way: the ledger's
// side first, then the record, which requires it. One exception: a kasbon installment held back
// from pay, and the month's pay itself, are recorded first, and their ledger side checks them.
// A kind whose record only the owners read (a supplier or Gudang payment) keeps its money through a
// bank account or the owner's own money in the owners' book (`ownerBook`): store devices, which
// hold Kas, never see what the owners paid from the bank. Out of a drawer it stays in Kas, which
// counts the drawer.
// The module list hands each payout kind's source in, as it does document sources (documents.ts),
// so dependencies point down.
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
  /** Who may cancel the ledger's side: the permission that cancels the record. */
  readonly voidPermission: string;
  /**
   * Its record is the owners' alone: money through anything but a drawer goes to the owners' book,
   * read with `money.record_account_money`, and the shared book refuses it.
   */
  readonly ownerBook?: true;
  /**
   * Who sees one record's amount in Kas, besides reading Kas: a month's pay is one person's salary.
   * Absent, whoever reads Kas does. The entry still syncs to every Kas reader, since the drawer's
   * figure counts it; `moneyEntries` reads its amount as hidden to anyone else (queries.ts).
   */
  readonly readsAmount?: string;
  /**
   * Accounts besides drawers and bank accounts this kind moves, each with the permission it also
   * needs (null: the kind's own permission is enough), such as the owner's capital for a supplier.
   */
  readonly otherAccounts?: Readonly<Record<string, string | null>>;
  /**
   * For a month's pay and the installment held back from it: the record goes first, and the
   * ledger's side for an account `follows` matches the record `find` reads.
   */
  /**
   * Who a record of this kind is for (a kasbon's person), or null when there is none: a deposit
   * found missing becomes a kasbon only for whoever deposited it (rules.ts).
   */
  readonly recipient?: (db: Kysely<never>, lookup: PayoutLookup) => Promise<string | null>;
  readonly recordFirst?: {
    follows(account: string): boolean;
    /** The record in this store, or null when there is none. */
    find(db: Kysely<never>, lookup: PayoutLookup): Promise<PayoutRecord | null>;
  };
}

/** Where each kind of payout's records live. */
export type MoneyPayoutSources = Readonly<Record<PayoutKind, MoneyPayoutSource>>;
