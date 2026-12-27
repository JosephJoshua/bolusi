// What someone's other stores of the business set and paid of what counts once per person: PPh 21,
// BPJS and THR (product-scope.md, "Staff pay"). A store's devices hold only its own pay, so the
// server tells it to those that may read this store's (`PullResponse.paidElsewhere`).
import { z } from 'zod';

import { zMsEpoch } from './primitives.js';

const zAmount = z.number().int();

/** One month's pay, or THR or bonus taxed as it was handed over, at another store. */
const zPaidThere = z.object({
  /** `2026-11`. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** A month's pay; else a THR or bonus. */
  pay: z.boolean(),
  /** The wage its BPJS was counted on; 0 when none was. */
  wage: zAmount,
  /** What its PPh 21 was counted on; 0 while PPh 21 was off. */
  gross: zAmount,
  /** The worker's own JHT and JP held back. */
  pension: zAmount,
  /** The PPh 21 held back, negative when paid back. */
  held: zAmount,
});

export const PaidElsewhereSchema = z.object({
  /** Their salary now at the other stores they work at, for their THR; 0 while they have none set. */
  salary: zAmount,
  /** Every PTKP status, BPJS and THR term set for them there: whichever was set last counts. */
  ptkp: z.array(z.object({ ptkp: z.string(), setAt: zMsEpoch })),
  bpjs: z.array(
    z.object({ programmes: z.array(z.string()), wage: zAmount.nullable(), setAt: zMsEpoch }),
  ),
  thr: z.array(z.object({ holiday: z.string(), startDay: z.string(), setAt: zMsEpoch })),
  paid: z.array(zPaidThere),
  /** What an owner there entered as earned before their PPh 21 was counted, by when it was set. */
  openings: z.array(
    z.object({
      year: z.string(),
      months: z.number().int().min(0).max(11),
      gross: zAmount,
      pension: zAmount,
      held: zAmount,
      setAt: zMsEpoch,
    }),
  ),
  /** The holidays a THR was paid for there, as days. */
  thrDays: z.array(z.string()),
});
export type PaidElsewhere = z.infer<typeof PaidElsewhereSchema>;
