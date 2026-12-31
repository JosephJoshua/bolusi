// What a store's people used today of the limit on discounts, refunds and Bayar nanti (core
// authz/limits.ts), told to every device of the store (`PullResponse.limitUses`): each person's
// total is one across all of them.
import { z } from 'zod';

import { zUuid } from './primitives.js';

export const LimitUseSchema = z.object({
  opId: zUuid,
  storeId: zUuid,
  userId: zUuid,
  /** The store day it counts in, `2026-12-31`. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The servisan, sale or deposit. */
  record: zUuid,
  use: z.enum(['priceDrop', 'refund', 'credit']),
  /** Everything taken off that record by then, in rupiah. */
  amount: z.number().int().min(0),
});
export type LimitUse = z.infer<typeof LimitUseSchema>;
