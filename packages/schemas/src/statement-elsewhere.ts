// A bank account's statement (2026-12-24): a line on it may be the money of another device, or of
// another store on the same account, which this device does not hold. The server answers with what
// the stores using the account recorded through it: when and how much, never for whom or by whom. Nothing of it is kept on a
// device, and the statement itself never leaves it.
import { z } from 'zod';

import { zUuidV7 } from './primitives.js';

/** The longest period one read covers. */
export const MAX_STATEMENT_DAYS = 400;
const DAY_MS = 86_400_000;

export const StatementElsewhereReq = z
  .object({
    /** The bank account the statement is of. */
    bankId: zUuidV7,
    /** The QRIS methods paid into it, as far as the device knows. */
    qrisIds: z.array(zUuidV7).max(50),
    /**
     * The card machines paid into it. Absent from an app that knows no links: it kept card money
     * apart, and is answered for the methods it names alone.
     */
    cardIds: z.array(zUuidV7).max(50).optional(),
    from: z.number().int().nonnegative(),
    before: z.number().int().nonnegative(),
  })
  .strict()
  .refine(({ from, before }) => from < before && before - from <= MAX_STATEMENT_DAYS * DAY_MS);
export type StatementElsewhereReq = z.output<typeof StatementElsewhereReq>;

const zMoneyIn = z.object({ id: z.string(), at: z.number().int(), amount: z.number().int() });

export const StatementElsewhereRes = z.object({
  stores: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /**
       * Until when every device in use there has reported, but the one asking (ms); null when
       * all of them are in touch now, or it has none.
       */
      reportedUntil: z.number().int().nullable(),
      /**
       * The name of the device `reportedUntil` is of, for the asking store's own devices only;
       * null for another store's, for one without a name, and when all are in touch.
       */
      lateDevice: z.string().nullable(),
      /** Money it recorded into the bank account itself. */
      bank: z.array(zMoneyIn),
      /** Payments through each QRIS asked about. */
      qris: z.array(z.object({ accountId: z.string(), claims: z.array(zMoneyIn) })),
    }),
  ),
  /** The account in the books of every one of those stores together. */
  ledger: z.object({
    /** Whether a balance at the start was recorded for it. */
    started: z.boolean(),
    /** When the first money record of those stores was made (ms); null before one. */
    since: z.number().int().nullable(),
    /** What the account, its QRIS and its card machines hold by the books at `before`, the start included. */
    balance: z.number().int(),
    /** What each record moved in (or out, below zero) of the account from `from` on. */
    bank: z.array(zMoneyIn),
    /** The same for the QRIS paid into it, together. */
    qris: z.array(zMoneyIn),
    /** The same for its card machines. */
    cards: z.array(zMoneyIn),
  }),
});
export type StatementElsewhereRes = z.infer<typeof StatementElsewhereRes>;
/** A bank account by the books, to set beside its statement. */
export type StatementLedger = StatementElsewhereRes['ledger'];
