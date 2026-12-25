// A bank statement of an account several stores share (2026-12-24): a line on it may be another
// store's money, which this device does not hold. The server answers with what those stores recorded
// through the account: when and how much, never for whom or by whom. Nothing of it is kept on a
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
    /** The QRIS methods paid into it. */
    qrisIds: z.array(zUuidV7).max(50),
    from: z.number().int().nonnegative(),
    before: z.number().int().nonnegative(),
  })
  .strict()
  .refine(({ from, before }) => from < before && before - from <= MAX_STATEMENT_DAYS * DAY_MS);
export type StatementElsewhereReq = z.infer<typeof StatementElsewhereReq>;

const zMoneyIn = z
  .object({ id: z.string(), at: z.number().int(), amount: z.number().int() })
  .strict();

export const StatementElsewhereRes = z
  .object({
    stores: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          /** Until when every other device in use there has reported (ms); null when it has none. */
          reportedUntil: z.number().int().nullable(),
          /** Money it recorded into the bank account itself. */
          bank: z.array(zMoneyIn),
          /** Payments through each QRIS asked about. */
          qris: z.array(z.object({ accountId: z.string(), claims: z.array(zMoneyIn) }).strict()),
        })
        .strict(),
    ),
  })
  .strict();
export type StatementElsewhereRes = z.infer<typeof StatementElsewhereRes>;
