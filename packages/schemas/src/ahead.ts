// Perkiraan uang (owner decision 2026-12-23): the money the business is likely to hold at the end of
// each of the next 30 days, what brings it lowest, and what the owner can do about it. Counted on
// the server from the records, for owners only, and never kept on a device.
import { z } from 'zod';

import { zStoreDay } from './ai.js';

/** What money goes out for, in the forecast. */
export const AHEAD_OUTS = [
  'bill',
  'salary',
  'thr',
  'recurring',
  'loan',
  'tax',
  'outside',
  'stock',
  'costs',
  'owner',
] as const;
export type AheadOut = (typeof AHEAD_OUTS)[number];

/** The steps an owner is offered. */
export const AHEAD_STEPS = ['pickup', 'owing', 'bill', 'owner', 'stock', 'idle'] as const;
export type AheadStep = (typeof AHEAD_STEPS)[number];

const zRupiah = z.number().int();
const zNamed = z.object({ id: z.string(), name: z.string() });

/** The highest "Batas aman", and so the longest amount its field takes. */
export const AHEAD_SAFE_MAX = 10_000_000_000;

/**
 * What an owner sets: the day pay goes out (31 is the last day of any month; null until set, and
 * then the last day is taken), and the least money they want to keep (null: none).
 */
export const AheadSettings = z
  .object({
    payday: z.number().int().min(1).max(31).nullable(),
    safe: z.number().int().min(1).max(AHEAD_SAFE_MAX).nullable(),
  })
  .strict();
export type AheadSettings = z.infer<typeof AheadSettings>;

/** One store, or every store the person keeps the books of. */
export const AheadReq = z.object({ storeId: z.string().uuid().optional() }).strict();
export type AheadReq = z.infer<typeof AheadReq>;

/**
 * Money about to go out, asked before it does: what the forecast becomes. An order carries its parts,
 * priced on the server at what each last cost.
 */
export const AheadSpendReq = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.enum(['costs', 'owner']),
      amount: z.number().int().min(1).max(AHEAD_SAFE_MAX),
    })
    .strict(),
  z
    .object({
      kind: z.literal('order'),
      orders: z
        .array(
          z
            .object({
              supplierId: z.string().uuid(),
              lines: z
                .array(
                  z
                    .object({
                      itemId: z.string().uuid(),
                      qty: z.number().int().min(1).max(1_000_000),
                    })
                    .strict(),
                )
                .min(1)
                .max(500),
            })
            .strict(),
        )
        .min(1)
        .max(100),
    })
    .strict(),
]);
export type AheadSpendReq = z.infer<typeof AheadSpendReq>;

export const AheadSpendRes = z.object({
  /** What it comes to: as asked, or the order's parts at their last buy prices. */
  amount: zRupiah,
  /** Parts of the order never bought before, so not in `amount`. */
  unpriced: z.number().int(),
  /**
   * What it leads to, when it brings the money below nothing (`empty`) or under "Batas aman"
   * (`safe`), or further below; null when there is nothing to warn of, or too few records to say.
   */
  warning: z
    .object({
      kind: z.enum(['empty', 'safe']),
      /** The lowest day, and what is left then. */
      day: zStoreDay,
      left: zRupiah,
      safe: zRupiah,
      /** What can still be spent now without it; 0 when nothing can. */
      spare: zRupiah,
      /** The largest payment to come by then; null when there is none. */
      next: z
        .object({
          kind: z.enum(['bill', 'salary', 'thr', 'recurring', 'loan', 'tax', 'outside']),
          dueOn: zStoreDay,
          amount: zRupiah,
          name: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
});
export type AheadSpendRes = z.infer<typeof AheadSpendRes>;

export const AheadRes = z.object({
  today: zStoreDay,
  stores: z.array(zNamed),
  /** The store this device belongs to: its own lists open on it. */
  deviceStoreId: z.string().nullable(),
  /** Enough whole weeks of records to estimate; else only what is known is counted. */
  ready: z.boolean(),
  weeks: z.number().int(),
  /** The money there is now, as Bolusi has it recorded. */
  money: z.object({ drawers: zRupiah, accounts: zRupiah }),
  /** Accounts recorded below nothing, so not true yet: counted as nothing. */
  unset: z.array(zNamed),
  /** What is left at the end of today, then of each day after it. */
  days: z.array(z.object({ day: zStoreDay, income: zRupiah, out: zRupiah, left: zRupiah })),
  lowest: z.object({ day: zStoreDay, left: zRupiah }),
  /** The first day under "Batas aman" and what is missing on the lowest; null when it holds. */
  short: z.object({ day: zStoreDay, gap: zRupiah }).nullable(),
  /** What could be used without going under "Batas aman". */
  spare: zRupiah,
  /** What the money goes to until the lowest day, the largest first. */
  causes: z.array(z.object({ kind: z.enum(AHEAD_OUTS), amount: zRupiah })),
  /** A usual week, as estimated; null before `ready`. */
  week: z.object({ income: zRupiah, costs: zRupiah, stock: zRupiah, owner: zRupiah }).nullable(),
  /** Bills, pay, THR and Biaya rutin to pay, in the order they fall due. */
  coming: z.array(
    z.object({
      kind: z.enum(['bill', 'salary', 'thr', 'recurring', 'loan', 'tax', 'outside']),
      dueOn: zStoreDay,
      amount: zRupiah,
      /** The supplier or the cost; null for pay and THR, which are everyone's of that day. */
      name: z.string().nullable(),
      /** Bills of one supplier on one day, or people paid. */
      count: z.number().int(),
      /** Null for PPh final, which the business pays as one. */
      storeId: z.string().nullable(),
    }),
  ),
  /** What customers owe, never counted as money to come. */
  owing: z.object({ amount: zRupiah, /** Servisan and sales. */ count: z.number().int() }),
  steps: z.array(
    z.object({
      kind: z.enum(AHEAD_STEPS),
      amount: zRupiah,
      /** Alone it covers what is missing on the lowest day: to Rp 0, or above it to "Batas aman". */
      closes: z.boolean(),
      /** Phones, servisan and sales owed on, or kinds of parts. */
      count: z.number().int().optional(),
      /** `bill`: the supplier. */
      name: z.string().optional(),
      until: zStoreDay.optional(),
      /** The stores it is about, the largest part first. */
      storeIds: z.array(z.string()),
    }),
  ),
  settings: AheadSettings,
  /** Whether the person may change them: they are the whole business's. */
  canChange: z.boolean(),
  /** Every store is counted, so "Batas aman" holds. */
  whole: z.boolean(),
  /** A "Batas aman" to offer while none is set. */
  suggestedSafe: zRupiah.nullable(),
});
export type AheadRes = z.infer<typeof AheadRes>;
