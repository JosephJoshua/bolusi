// Documents: what a customer can owe money for. A module that charges customers (repair now, POS
// later) declares a document source, so the money rules can check a charge against the module's
// own record without the money module knowing that module. Dependencies point down: the source
// imports from money, and the module list hands the sources to `createMoneyModule`.
//
// The server judges each pushed op on its own (a command's ops are not accepted or refused as a
// group), so every money op must be safe alone. A charge is what lets a cashier give money back
// without an owner (a refund may return what the customer paid beyond their charges), so a charge
// must never be lower than the document says. The source is what says it.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { zUuid } from '@bolusi/schemas';

import { MAX_DOCUMENT_LABEL, type ChargeAccount } from './constants.js';

/** A document reference, as money payloads carry it. */
export const zDocument = z
  .object({
    kind: z.string().min(1).max(40),
    id: zUuid,
    /** How a person reads it (a servisan number). Never a customer's name: lines are not encrypted. */
    label: z.string().trim().min(1).max(MAX_DOCUMENT_LABEL),
  })
  .strict();
export type MoneyDocument = z.output<typeof zDocument>;

export interface DocumentLookup {
  readonly tenantId: string;
  readonly storeId: string;
  readonly documentId: string;
}

export interface DocumentCharge {
  /** The total the customer is charged for the document, in integer IDR. */
  readonly amount: number;
  readonly account: ChargeAccount;
}

export interface MoneyDocumentSource {
  /** The record a document of this kind is (`repair_ticket`), so its screens can show money land. */
  readonly entityType: string;
  /** Whether the document exists in this store, so money can be taken for it. */
  exists(db: Kysely<never>, lookup: DocumentLookup): Promise<boolean>;
  /**
   * The full charge for the document as its module's records stand, or null while it cannot be
   * charged yet (a repair still being worked on).
   */
  charge(db: Kysely<never>, lookup: DocumentLookup): Promise<DocumentCharge | null>;
  /**
   * The ops on the document's own record that change what it charges once it can be charged. Money
   * given back by a phone that had not heard of one stands (rules.ts `refundPaidRule`). Absent for
   * a kind charged in full as it is recorded.
   */
  readonly chargeChangedBy?: readonly string[];
  /**
   * It is charged and paid in one go (a sale): the payments made by then paid it together, so any of
   * their accounts may give money back, cash first (rules.ts `overpaidByAccount`).
   */
  readonly paidAsCharged?: true;
  /**
   * What the document costs as its records stand now, even before it can be charged (a repair's
   * quoted price while it is worked on): a DP is never more than this, less what was paid. 0 when
   * there is no price yet.
   */
  price(db: Kysely<never>, lookup: DocumentLookup): Promise<number>;
  /**
   * Whether the customer has what the document is for (the phone went home). Money still on a
   * delivered document is then a debt or owed back, even when its charge was never recorded.
   */
  delivered(db: Kysely<never>, lookup: DocumentLookup): Promise<boolean>;
  /**
   * Since when a charged document's customer owes what is left on it; null while they do not have
   * what it is for (a phone whose handover was taken back). Absent: since it was charged.
   */
  owedSince?(db: Kysely<never>, lookup: DocumentLookup, chargedAt: number): Promise<number | null>;
  /**
   * Whether the document was called off (a cancelled servisan); absent for a kind that never is.
   * Money that arrives on it afterwards beyond its fee is flagged for an owner (`paidAfterCancel`).
   */
  calledOff?(db: Kysely<never>, lookup: DocumentLookup): Promise<boolean>;
  /**
   * The customer the document is for, whose deposit ("Titipan") may pay it; null, or absent, when
   * no deposit may (an anonymous sale, a cart before it is rung up).
   */
  customer?(db: Kysely<never>, lookup: DocumentLookup): Promise<string | null>;
  /**
   * Whether its charge may be taken down now; absent for a kind whose charge always may. A bon from
   * before Bolusi is only ever taken down by its own cancel, so its charge stands until that cancel
   * does: a cancel refused on the server (paid meanwhile) leaves the debt as it was.
   */
  reducible?(db: Kysely<never>, lookup: DocumentLookup): Promise<boolean>;
  /**
   * Whether goods of the document came back in the same step as this reduction (`by` this person, at
   * this moment, for this amount), so it records what already happened at the counter. Absent for a
   * kind whose goods never come back.
   */
  takenBack?(
    db: Kysely<never>,
    lookup: DocumentLookup,
    step: { readonly by: string; readonly at: number; readonly amount: number },
  ): Promise<boolean>;
  /**
   * "Tukar barang", on the document goods were brought back from: what its exchanges take off it.
   * Absent for a kind whose goods are never swapped.
   */
  exchangedOff?(db: Kysely<never>, lookup: DocumentLookup): Promise<number>;
  /**
   * "Tukar barang", on the document goods were brought back from: what they were worth beyond the
   * goods taken instead, over its exchanges. Handing that out as money is a refund.
   */
  exchangeRest?(db: Kysely<never>, lookup: DocumentLookup): Promise<number>;
  /**
   * "Tukar barang", on the document of the goods taken instead: the one the pieces came back from
   * and what they were worth there; null when it is no exchange.
   */
  exchangedFrom?(
    db: Kysely<never>,
    lookup: DocumentLookup,
  ): Promise<{ readonly documentId: string; readonly amount: number } | null>;
  /**
   * Every document its goods' value moved from or to by swaps ("Tukar barang"), itself left out, and
   * what those swaps carried over between them all. A refund limit counts them as one, so swapping
   * between small refunds does not get past it.
   */
  exchangeLinks?(
    db: Kysely<never>,
    lookup: DocumentLookup,
  ): Promise<{ readonly documentIds: readonly string[]; readonly carried: number }>;
  /**
   * Every document of this kind that is the same as this one, itself included: one customer saved
   * twice by two devices offline (the same number). Absent for a kind that cannot be.
   */
  sameAs?(db: Kysely<never>, lookup: DocumentLookup): Promise<readonly string[]>;
}

/** The registered sources, by document kind. */
export type MoneyDocumentSources = Readonly<Record<string, MoneyDocumentSource>>;
