// PPh 21 in Bayar gaji (owner decision 2026-12-09): optional for the business, off unless the main
// owner turns it on. Each employee has a PTKP status; each month the tax is the TER rate on the
// month's gross (PP 58/2023, PMK 168/2023), and December (or a leaver's last payout) settles the
// year: Pasal 17 on the year's taxable income less what was held back Januari to November. The
// year's figures are what the A1 slip reports. Bolusi does not file e-Bupot or pay the tax.
//
// Platform-free and pure: the rule, the queries and both apps' forms work out the same figures here.
import { z } from 'zod';

import { NO_BPJS, type BpjsFigures } from './bpjs.js';

/** PTKP statuses: single (TK) or married (K), with 0 to 3 dependants. */
export const PTKP_STATUSES = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'] as const;
export type PtkpStatus = (typeof PTKP_STATUSES)[number];
export const zPtkpStatus = z.enum(PTKP_STATUSES);

/** Someone without a status set is counted as TK/0, which never holds back too little. */
export const DEFAULT_PTKP: PtkpStatus = 'TK/0';

/** The yearly PTKP (PMK 101/2016): Rp 54 juta, Rp 4,5 juta more if married and per dependant. */
export function ptkpAmount(status: PtkpStatus): number {
  const [kind, dependants] = status.split('/') as [string, string];
  return 54_000_000 + (kind === 'K' ? 4_500_000 : 0) + Number(dependants) * 4_500_000;
}

/** The TER category for a status (PP 58/2023 Pasal 2). */
export function terCategory(status: PtkpStatus): 'A' | 'B' | 'C' {
  if (status === 'TK/0' || status === 'TK/1' || status === 'K/0') return 'A';
  if (status === 'K/3') return 'C';
  return 'B';
}

/**
 * The monthly TER tables (PP 58/2023 Lampiran): each row is the highest gross (in thousands of
 * rupiah, inclusive) and its rate in hundredths of a percent; above the last row the rate is 34%.
 */
// prettier-ignore
const TER: Readonly<Record<'A' | 'B' | 'C', readonly (readonly [number, number])[]>> = {
  A: [
    [5_400, 0], [5_650, 25], [5_950, 50], [6_300, 75], [6_750, 100], [7_500, 125], [8_550, 150],
    [9_650, 175], [10_050, 200], [10_350, 225], [10_700, 250], [11_050, 300], [11_600, 350],
    [12_500, 400], [13_750, 500], [15_100, 600], [16_950, 700], [19_750, 800], [24_150, 900],
    [26_450, 1_000], [28_000, 1_100], [30_050, 1_200], [32_400, 1_300], [35_400, 1_400],
    [39_100, 1_500], [43_850, 1_600], [47_800, 1_700], [51_400, 1_800], [56_300, 1_900],
    [62_200, 2_000], [68_600, 2_100], [77_500, 2_200], [89_000, 2_300], [103_000, 2_400],
    [125_000, 2_500], [157_000, 2_600], [206_000, 2_700], [337_000, 2_800], [454_000, 2_900],
    [550_000, 3_000], [695_000, 3_100], [910_000, 3_200], [1_400_000, 3_300],
  ],
  B: [
    [6_200, 0], [6_500, 25], [6_850, 50], [7_300, 75], [9_200, 100], [10_750, 150], [11_250, 200],
    [11_600, 250], [12_600, 300], [13_600, 400], [14_950, 500], [16_400, 600], [18_450, 700],
    [21_850, 800], [26_000, 900], [27_700, 1_000], [29_350, 1_100], [31_450, 1_200],
    [33_950, 1_300], [37_100, 1_400], [41_100, 1_500], [45_800, 1_600], [49_500, 1_700],
    [53_800, 1_800], [58_500, 1_900], [64_000, 2_000], [71_000, 2_100], [80_000, 2_200],
    [93_000, 2_300], [109_000, 2_400], [129_000, 2_500], [163_000, 2_600], [211_000, 2_700],
    [374_000, 2_800], [459_000, 2_900], [555_000, 3_000], [704_000, 3_100], [957_000, 3_200],
    [1_405_000, 3_300],
  ],
  C: [
    [6_600, 0], [6_950, 25], [7_350, 50], [7_800, 75], [8_850, 100], [9_800, 125], [10_950, 150],
    [11_200, 175], [12_050, 200], [12_950, 300], [14_150, 400], [15_550, 500], [17_050, 600],
    [19_500, 700], [22_700, 800], [26_600, 900], [28_100, 1_000], [30_100, 1_100],
    [32_600, 1_200], [35_400, 1_300], [38_900, 1_400], [43_000, 1_500], [47_400, 1_600],
    [51_200, 1_700], [55_800, 1_800], [60_400, 1_900], [66_700, 2_000], [74_500, 2_100],
    [83_200, 2_200], [95_600, 2_300], [110_000, 2_400], [134_000, 2_500], [169_000, 2_600],
    [221_000, 2_700], [390_000, 2_800], [463_000, 2_900], [561_000, 3_000], [709_000, 3_100],
    [965_000, 3_200], [1_419_000, 3_300],
  ],
};

/** The TER rate for a month's gross, in hundredths of a percent. */
export function terRate(status: PtkpStatus, gross: number): number {
  const row = TER[terCategory(status)].find(([upTo]) => gross <= upTo * 1_000);
  return row === undefined ? 3_400 : row[1];
}

/** Pasal 17 (UU HPP) on a year's taxable income. */
export function pasal17(taxable: number): number {
  const layers: readonly (readonly [number, number])[] = [
    [60_000_000, 5],
    [250_000_000, 15],
    [500_000_000, 25],
    [5_000_000_000, 30],
    [Number.POSITIVE_INFINITY, 35],
  ];
  let tax = 0;
  let from = 0;
  for (const [upTo, percent] of layers) {
    if (taxable <= from) break;
    tax += Math.floor(((Math.min(taxable, upTo) - from) * percent) / 100);
    from = upTo;
  }
  return tax;
}

/** What a year's payouts so far add up to, for the year's tax (A1). */
export interface TaxYearSoFar {
  /** The months paid with PPh 21 counted. */
  readonly months: number;
  readonly gross: number;
  /** The worker's own JHT and JP shares, which the year's income is counted after. */
  readonly pension: number;
  /** PPh 21 held back so far (a refund counts negative). */
  readonly withheld: number;
}

/** What someone earned in the first `months` months of a year, before their PPh 21 was counted. */
export interface TaxOpening {
  readonly months: number;
  readonly gross: number;
  /** Their own JHT and JP held back. */
  readonly pension: number;
  readonly held: number;
}

/** An opening as one share for each of its months, so one paid with PPh 21 counted is not in twice. */
export function openingMonths(year: string, opening: TaxOpening) {
  const share = (total: number, index: number): number =>
    Math.floor((total * (index + 1)) / opening.months) -
    Math.floor((total * index) / opening.months);
  return Array.from({ length: opening.months }, (_, index) => ({
    month: `${year}-${String(index + 1).padStart(2, '0')}`,
    gross: share(opening.gross, index),
    pension: share(opening.pension, index),
    held: share(opening.held, index),
  }));
}

/** What an owner may still enter of a year that PPh 21 counts only from a later month on. */
export interface TaxOpeningAsk {
  readonly year: string;
  /** The months worked before the first one PPh 21 counts. */
  readonly months: number;
  /** What Bolusi recorded as paid for them. */
  readonly gross: number;
  /** What an owner entered before; null until then. */
  readonly set: TaxOpening | null;
}

/** The months whose years to ask about: `month`'s, and last year's while its December is unpaid. */
export function openingMonthsAsked(month: string, unpaid: readonly string[]): readonly string[] {
  const december = `${Number(month.slice(0, 4)) - 1}-12`;
  return unpaid.includes(december) ? [month, december] : [month];
}

/**
 * The months of `month`'s year before PPh 21 was first counted, for someone here since `startDay`.
 * Null when it counted them all, or once December's pay settled the year.
 */
export function openingAsk(input: {
  readonly month: string;
  readonly startDay: string | null;
  /** The oldest month still to be paid. While no pay stands, PPh 21 is first counted for it. */
  readonly unpaid: string | null;
  /** The year's pay that stands, here and at other stores. */
  readonly paid: readonly {
    readonly month: string;
    readonly taxed: boolean;
    readonly gross: number;
  }[];
  readonly set: TaxOpening | null;
}): TaxOpeningAsk | null {
  const year = input.month.slice(0, 4);
  const numberOf = (month: string): number => Number(month.slice(5, 7));
  const paid = input.paid.filter((row) => row.month.startsWith(`${year}-`));
  if (paid.some((row) => numberOf(row.month) === 12)) return null;
  const taxed = paid.filter((row) => row.taxed).map((row) => numberOf(row.month));
  const untaxed = paid.filter((row) => !row.taxed);
  const { unpaid } = input;
  const next =
    unpaid !== null && unpaid < input.month && unpaid.startsWith(`${year}-`)
      ? numberOf(unpaid)
      : numberOf(input.month);
  const first =
    taxed.length > 0
      ? Math.min(...taxed)
      : untaxed.length > 0
        ? Math.max(...untaxed.map((row) => numberOf(row.month))) + 1
        : next;
  const start = input.startDay?.slice(0, 7) ?? '';
  const from = start > `${year}-01` ? (start.startsWith(year) ? numberOf(start) : 13) : 1;
  const months = Math.min(first, 12) - from;
  if (months <= 0) return null;
  return {
    year,
    months,
    gross: untaxed
      .filter((row) => numberOf(row.month) < first)
      .reduce((sum, row) => sum + row.gross, 0),
    set: input.set,
  };
}

export const NO_TAX_YEAR: TaxYearSoFar = { months: 0, gross: 0, pension: 0, withheld: 0 };

/** The year's tax as the A1 slip reports it. */
export interface TaxYear {
  /** The months recorded in Bolusi that it counts. */
  readonly months: number;
  readonly gross: number;
  /** Biaya jabatan: 5% of gross, at most Rp 500.000 a month counted. */
  readonly jabatan: number;
  readonly pension: number;
  readonly ptkp: number;
  /** Penghasilan kena pajak, rounded down to the thousand. */
  readonly taxable: number;
  readonly tax: number;
  readonly withheld: number;
}

/** A year's tax on `sofar`, for someone of `status`. */
export function taxYear(status: PtkpStatus, sofar: TaxYearSoFar): TaxYear {
  const jabatan = Math.min(Math.floor(sofar.gross / 20), 500_000 * Math.max(1, sofar.months));
  const ptkp = ptkpAmount(status);
  const net = sofar.gross - jabatan - sofar.pension;
  const taxable = Math.max(0, Math.floor((net - ptkp) / 1_000) * 1_000);
  return {
    months: sofar.months,
    gross: sofar.gross,
    jabatan,
    pension: sofar.pension,
    ptkp,
    taxable,
    tax: pasal17(taxable),
    withheld: sofar.withheld,
  };
}

/** What was already taxed of a month's income: at another store, or as it was handed over. */
export interface TaxedBefore {
  readonly gross: number;
  readonly held: number;
}

const NOT_TAXED_BEFORE: TaxedBefore = { gross: 0, held: 0 };

/** How a month's PPh 21 is worked out: the TER rate, or the year settled (December, a leaver). */
export type TaxMethod = 'ter' | 'year';

/** A month's PPh 21 for one person. */
export interface TaxFigures {
  /** The gross the tax is on: pay plus the store's Kesehatan, JKK and JKM shares. */
  readonly gross: number;
  /** The worker's own JHT and JP shares this month. */
  readonly pension: number;
  readonly method: TaxMethod;
  /** The rate used, in hundredths of a percent; null when the year is settled. */
  readonly rate: number | null;
  /** The tax due this month; negative when the year was held back too much (paid back). */
  readonly due: number;
}

export const NO_TAX: TaxFigures = { gross: 0, pension: 0, method: 'ter', rate: null, due: 0 };

/** The month whose payout settles the year: December. */
export function settlesYear(month: string): boolean {
  return month.endsWith('-12');
}

/**
 * A month's PPh 21: nothing while it is off. `gross` is the month's pay and the store's BPJS shares
 * that count as income; `pension` the worker's JHT and JP. A year settled counts this month in.
 */
export function taxFigures(input: {
  readonly on: boolean;
  readonly status: PtkpStatus;
  readonly method: TaxMethod;
  readonly gross: number;
  readonly pension: number;
  readonly sofar: TaxYearSoFar;
  readonly before?: TaxedBefore | undefined;
}): TaxFigures {
  if (!input.on) return NO_TAX;
  const { gross, pension, method } = input;
  if (method === 'ter') {
    // One rate for all of the month's income, whichever store pays it.
    const before = input.before ?? NOT_TAXED_BEFORE;
    const total = before.gross + gross;
    const rate = terRate(input.status, total);
    const due = Math.max(0, Math.floor((total * rate) / 10_000) - before.held);
    return { gross, pension, method, rate, due };
  }
  const year = taxYear(input.status, {
    months: input.sofar.months + 1,
    gross: input.sofar.gross + gross,
    pension: input.sofar.pension + pension,
    withheld: input.sofar.withheld,
  });
  return { gross, pension, method, rate: null, due: year.tax - year.withheld };
}

/** The store's BPJS shares that count as the worker's income: Kesehatan, JKK and JKM. */
export function taxedBpjs(bpjs: BpjsFigures): number {
  return bpjs.lines
    .filter(
      (line) =>
        line.programme === 'kesehatan' || line.programme === 'jkk' || line.programme === 'jkm',
    )
    .reduce((sum, line) => sum + line.store, 0);
}

/** The worker's own JHT and JP shares, as far as they were held back (`held`). */
export function pensionOf(bpjs: BpjsFigures, held: number): number {
  const own = bpjs.lines
    .filter((line) => line.programme === 'jht' || line.programme === 'jp')
    .reduce((sum, line) => sum + line.worker, 0);
  return Math.min(own, held);
}

/**
 * What a month's PPh 21 is worked out from, besides the pay: whether it is on, the person's status
 * (null: none set, counted as TK/0), how (TER, or the year settled) and the year's payouts before.
 */
export interface TaxContext {
  readonly on: boolean;
  readonly ptkp: PtkpStatus | null;
  readonly method: TaxMethod;
  readonly sofar: TaxYearSoFar;
  /** Counted with the pay by the TER rate; the year has it in `sofar`. */
  readonly before?: TaxedBefore;
}

export const NO_TAX_CONTEXT: TaxContext = {
  on: false,
  ptkp: null,
  method: 'ter',
  sofar: NO_TAX_YEAR,
};

/** How `month` is taxed: the year settled in December or on someone's last payout, else TER. */
export function taxMethodOf(month: string, leaving: boolean): TaxMethod {
  return settlesYear(month) || leaving ? 'year' : 'ter';
}

/** A month's PPh 21 from its context, the pay, and the BPJS (`held`: the worker's share held). */
export function monthTax(
  context: TaxContext,
  pay: number,
  bpjs: BpjsFigures,
  held: number,
): TaxFigures {
  return taxFigures({
    on: context.on,
    status: context.ptkp ?? DEFAULT_PTKP,
    method: context.method,
    gross: pay + taxedBpjs(bpjs),
    pension: pensionOf(bpjs, held),
    sofar: context.method === 'year' ? context.sofar : NO_TAX_YEAR,
    before: context.before,
  });
}

/** The PPh 21 held back from a month's pay: as far as `room` goes; a refund is paid in full. */
export function heldTax(due: number, room: number): number {
  return due <= 0 ? due : Math.max(0, Math.min(due, room));
}

/**
 * The PPh 21 held back from a THR or bonus of `amount` handed over with no month's pay to count it:
 * the year settled again with it in, or for someone another store now pays, the TER rate. Null when a month's pay is still to count it (`context` null).
 */
export function handedOverTax(context: TaxContext | null, amount: number): number | null {
  if (context === null) return null;
  if (context.method === 'ter') return heldTax(monthTax(context, amount, NO_BPJS, 0).due, amount);
  const { sofar } = context;
  const year = taxYear(context.ptkp ?? DEFAULT_PTKP, { ...sofar, gross: sofar.gross + amount });
  return heldTax(year.tax - year.withheld, amount);
}
