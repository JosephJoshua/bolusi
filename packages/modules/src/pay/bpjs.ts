// BPJS in Bayar gaji (owner decision 2026-12-09): optional for the business, off unless the main
// owner turns it on. Each employee is in the programmes the owner ticks for them; each month the
// worker's share is held back from their pay and the store's share is what the store adds. Bolusi
// shows the month's total to pay BPJS and does not pay it: the owner records that payment in Kas.
//
// Rates are kept in hundredths of a percent (0,24% = 24), prefilled with the official rates and
// editable, since they change by regulation. Platform-free and pure: the rule, the queries and both
// apps' forms work out the same figures here.
import { z } from 'zod';

import { hundredthsFromText, hundredthsText } from '../shared/percent.js';

/** The programmes, in the order they are shown. */
export const BPJS_PROGRAMMES = ['kesehatan', 'jht', 'jp', 'jkk', 'jkm'] as const;
export type BpjsProgramme = (typeof BPJS_PROGRAMMES)[number];

/** One programme's rates: the worker's and the store's share, and the wage cap (null: none). */
export interface BpjsRate {
  /** Hundredths of a percent of the wage, held back from the worker's pay. */
  readonly worker: number;
  /** Hundredths of a percent of the wage, added by the store. */
  readonly store: number;
  /** The highest wage counted, integer IDR; null when the programme has none. */
  readonly cap: number | null;
}

export type BpjsRates = Readonly<Record<BpjsProgramme, BpjsRate>>;

/**
 * The official rates as of 2026, filled in when an owner first turns BPJS on:
 * - Kesehatan 5% (store 4%, worker 1%) up to a wage of Rp 12.000.000 (Perpres 64/2020).
 * - JHT 5,7% (store 3,7%, worker 2%) (PP 46/2015).
 * - JP 3% (store 2%, worker 1%) up to the yearly cap, Rp 11.086.300 from March 2026.
 * - JKK 0,24% for the lowest-risk work (PP 44/2015) and JKM 0,3%, both the store's.
 */
export const BPJS_DEFAULT_RATES: BpjsRates = {
  kesehatan: { worker: 100, store: 400, cap: 12_000_000 },
  jht: { worker: 200, store: 370, cap: null },
  jp: { worker: 100, store: 200, cap: 11_086_300 },
  jkk: { worker: 0, store: 24, cap: null },
  jkm: { worker: 0, store: 30, cap: null },
};

/** The highest rate one share may carry: 20%. */
export const MAX_BPJS_RATE = 2_000;
const MAX_BPJS_WAGE = 1_000_000_000;

const zRate = z
  .object({
    worker: z.number().int().min(0).max(MAX_BPJS_RATE),
    store: z.number().int().min(0).max(MAX_BPJS_RATE),
    cap: z.number().int().min(1).max(MAX_BPJS_WAGE).nullable(),
  })
  .strict();

export const zBpjsRates = z
  .object({ kesehatan: zRate, jht: zRate, jp: zRate, jkk: zRate, jkm: zRate })
  .strict();

export const zBpjsProgrammes = z
  .array(z.enum(BPJS_PROGRAMMES))
  .max(BPJS_PROGRAMMES.length)
  .refine((list) => new Set(list).size === list.length, 'each programme once');

export const zBpjsWage = z.number().int().min(1).max(MAX_BPJS_WAGE).nullable();

/** The business's BPJS setting in force: off, or on with its rates. */
export type BpjsSetting = { readonly on: false } | { readonly on: true; readonly rates: BpjsRates };

/** One person's BPJS at a store: their programmes, and the wage reported (null: their salary). */
export interface BpjsTerms {
  readonly programmes: readonly BpjsProgramme[];
  readonly wage: number | null;
}

export interface BpjsLine {
  readonly programme: BpjsProgramme;
  readonly worker: number;
  readonly store: number;
}

/** A month's BPJS for one person: each programme, and the worker's and the store's totals. */
export interface BpjsFigures {
  readonly lines: readonly BpjsLine[];
  readonly worker: number;
  readonly store: number;
}

export const NO_BPJS: BpjsFigures = { lines: [], worker: 0, store: 0 };

/** A share of a wage, rounded to the rupiah as BPJS bills it. */
function share(wage: number, rate: number): number {
  return Math.round((wage * rate) / 10_000);
}

/**
 * A month's BPJS for someone on `salary`: nothing while BPJS is off or they are in no programme.
 * The wage counted is the one reported for them, else their salary, up to each programme's cap.
 * `counted` is the wage another store already paid the month's BPJS on: only the rest is due here.
 */
export function bpjsFigures(
  setting: BpjsSetting,
  terms: BpjsTerms | null,
  salary: number,
  counted = 0,
): BpjsFigures {
  if (!setting.on || terms === null || terms.programmes.length === 0) return NO_BPJS;
  const wage = terms.wage ?? counted + salary;
  const lines = BPJS_PROGRAMMES.filter((programme) => terms.programmes.includes(programme))
    .map((programme) => {
      const rate = setting.rates[programme];
      const due = (part: number): number => {
        const upTo = (of: number): number => share(Math.min(of, rate.cap ?? of), part);
        return Math.max(0, upTo(wage) - upTo(counted));
      };
      return { programme, worker: due(rate.worker), store: due(rate.store) };
    })
    .filter((line) => counted === 0 || line.worker + line.store > 0);
  return {
    lines,
    worker: lines.reduce((sum, line) => sum + line.worker, 0),
    store: lines.reduce((sum, line) => sum + line.store, 0),
  };
}

/** The worker's BPJS share held back from a month's pay: all of it, as far as the pay goes. */
export function heldBpjs(worker: number, gross: number): number {
  return Math.max(0, Math.min(worker, gross));
}

/** A rate as typed: "0,24" or "4" percent to hundredths of a percent; null when not a rate. */
export const bpjsRateFromText = (text: string): number | null =>
  hundredthsFromText(text, MAX_BPJS_RATE);

/** A rate for a field or a line: 24 → "0,24", 400 → "4". */
export const bpjsRateText = hundredthsText;
