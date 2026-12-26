// The cash forecast ("Perkiraan uang"): the money there is now, and what it comes to at the end of
// each of the next 30 days. Pure: the server gathers what is known (reports/ahead.ts) and both the
// owner's page and Tanya AI read what comes out of here.
//
// - What is known is taken on its day: supplier bills, pay, THR, Biaya rutin and loan
//   instalments. What should have been paid already is taken today.
// - What is usual is estimated from the last whole weeks, from tomorrow on: money in per weekday,
//   leaning to a weak week; day-to-day costs; stock buying; what the owners take out.
// - Bills are stock buying already done, so only usual buying beyond them is estimated, spread evenly.
// - Before `FORECAST_WEEKS_MIN` whole weeks of records nothing is estimated (`ready` false).

export const FORECAST_DAYS = 30;
/** Whole weeks of records before anything is estimated, and the most looked back on. */
export const FORECAST_WEEKS_MIN = 4;
export const FORECAST_WEEKS_MAX = 8;
/** However uneven the weeks, at least this share of a normal week's money in is expected. */
const WEAK_WEEK_MIN = 0.5;

/** What money goes out for, as the forecast tells it. */
export const FORECAST_OUTS = [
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
export type ForecastOut = (typeof FORECAST_OUTS)[number];

/** Something known to be paid: a supplier's bill, pay, THR, a Biaya rutin, a loan's instalment, PPh final, or an outside
 * technician. */
export interface KnownOut {
  readonly id: string;
  readonly kind: 'bill' | 'salary' | 'thr' | 'recurring' | 'loan' | 'tax' | 'outside';
  /** The store day it is due, `2026-12-31`; before today it should have been paid already. */
  readonly dueOn: string;
  readonly amount: number;
  /** How many months a Biaya rutin pays for; one when absent. */
  readonly months?: number;
}

/** One past store day's money, each amount as it moved: in or out, both positive. */
export interface PastDay {
  readonly day: string;
  readonly income: number;
  readonly costs: number;
  readonly stock: number;
  readonly owner: number;
}

/** Money about to be spent on what a usual week already holds some of. */
export interface Spend {
  readonly kind: 'costs' | 'stock' | 'owner';
  readonly dueOn: string;
  readonly amount: number;
}

export interface ForecastInput {
  readonly today: string;
  /** In every drawer and account now. */
  readonly money: number;
  /** The least the owner wants to keep ("Batas aman"). */
  readonly safe: number;
  readonly known: readonly KnownOut[];
  /** The days before today that had any record, in any order. */
  readonly past: readonly PastDay[];
  /** The first day with any record; null with none. */
  readonly recordsFrom: string | null;
  /**
   * What the person is about to spend. It takes the place of the usual spending on the same thing
   * until that is used up, so an order of a usual size changes little.
   */
  readonly spend?: Spend;
}

export interface ForecastDay {
  readonly day: string;
  readonly income: number;
  readonly outs: Readonly<Record<ForecastOut, number>>;
  /** What is left at the end of the day. */
  readonly left: number;
}

export interface Forecast {
  /** Enough records to estimate; else only what is known is counted. */
  readonly ready: boolean;
  /** Whole weeks of records there are, up to `FORECAST_WEEKS_MAX`. */
  readonly weeks: number;
  /** Today, then each day after it. */
  readonly days: readonly ForecastDay[];
  readonly lowest: { readonly day: string; readonly left: number };
  /** The first day the money is under "Batas aman", and how much is missing at the lowest. */
  readonly short: { readonly day: string; readonly gap: number } | null;
  /** What could be used without going under "Batas aman" on any day. */
  readonly spare: number;
  /** What the money goes to until the lowest day, the largest first. */
  readonly causes: readonly { readonly kind: ForecastOut; readonly amount: number }[];
  /** A usual week, as estimated; null before `ready`. */
  readonly week: {
    readonly income: number;
    readonly costs: number;
    readonly stock: number;
    readonly owner: number;
  } | null;
}

const DAY_MS = 86_400_000;

/** `2026-12-31` moved `by` days. */
export function addDays(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`. */
export function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

const sumOf = (values: Iterable<number>): number => {
  let sum = 0;
  for (const value of values) sum += value;
  return sum;
};

/** The value a quarter of the way up from the lowest. */
function lowerQuarter(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) / 4;
  const below = sorted[Math.floor(at)] ?? 0;
  const above = sorted[Math.ceil(at)] ?? below;
  return below + (above - below) * (at - Math.floor(at));
}

interface Usual {
  /** By weekday, Sunday first. */
  readonly income: readonly number[];
  readonly costs: number;
  readonly stock: number;
  readonly owner: number;
}

/** What a day usually brings and costs, from the `weeks` whole weeks before today. */
function usualDay(input: ForecastInput, weeks: number): Usual {
  const income = Array.from({ length: 7 }, () => 0);
  const byWeek = Array.from({ length: weeks }, () => 0);
  let [costs, stock, owner] = [0, 0, 0];
  for (const one of input.past) {
    const back = daysFrom(one.day, input.today);
    if (back < 1 || back > weeks * 7) continue;
    income[weekdayOf(one.day)]! += one.income;
    byWeek[Math.floor((back - 1) / 7)]! += one.income;
    costs += one.costs;
    stock += one.stock;
    owner += one.owner;
  }
  const mean = sumOf(byWeek) / weeks;
  const weak = mean <= 0 ? 0 : Math.min(1, Math.max(WEAK_WEEK_MIN, lowerQuarter(byWeek) / mean));
  const daily = (total: number) => Math.max(0, total) / (weeks * 7);
  return {
    income: income.map((total) => (Math.max(0, total) / weeks) * weak),
    costs: daily(costs),
    stock: daily(stock),
    owner: daily(owner),
  };
}

const NO_OUTS: Readonly<Record<ForecastOut, number>> = {
  bill: 0,
  salary: 0,
  thr: 0,
  recurring: 0,
  loan: 0,
  tax: 0,
  outside: 0,
  stock: 0,
  costs: 0,
  owner: 0,
};

export function cashForecast(input: ForecastInput): Forecast {
  const { today } = input;
  const recorded = input.recordsFrom === null ? 0 : Math.max(0, daysFrom(input.recordsFrom, today));
  const weeks = Math.min(FORECAST_WEEKS_MAX, Math.floor(recorded / 7));
  const ready = weeks >= FORECAST_WEEKS_MIN;
  const usual = ready ? usualDay(input, weeks) : null;

  const known = new Map<string, Record<KnownOut['kind'], number>>();
  for (const one of input.known) {
    const day = one.dueOn < today ? today : one.dueOn;
    const sums = known.get(day) ?? { ...NO_OUTS };
    sums[one.kind] += one.amount;
    known.set(day, sums);
  }

  const days: ForecastDay[] = [];
  let left = input.money;
  const until = addDays(today, FORECAST_DAYS);
  const billed = sumOf(
    input.known
      .filter((one) => one.kind === 'bill' && one.dueOn > today && one.dueOn <= until)
      .map((one) => one.amount),
  );
  const buying = Math.max(0, (usual?.stock ?? 0) - billed / FORECAST_DAYS);
  const { spend } = input;
  let instead = spend?.amount ?? 0;
  for (let index = 0; index <= FORECAST_DAYS; index += 1) {
    const day = addDays(today, index);
    const outs = { ...NO_OUTS, ...known.get(day) };
    let income = 0;
    if (usual !== null && index > 0) {
      outs.stock = buying;
      outs.costs = usual.costs;
      outs.owner = usual.owner;
      income = usual.income[weekdayOf(day)] ?? 0;
      if (spend !== undefined) {
        const covered = Math.min(instead, outs[spend.kind]);
        outs[spend.kind] -= covered;
        instead -= covered;
      }
    }
    if (spend !== undefined && day === (spend.dueOn < today ? today : spend.dueOn)) {
      outs[spend.kind] += spend.amount;
    }
    left += income - sumOf(Object.values(outs));
    days.push({ day, income, outs, left });
  }

  const lowest = days.reduce((low, one) => (one.left < low.left ? one : low));
  const under = days.find((one) => Math.round(one.left) < input.safe);
  const toLowest = days.slice(0, days.indexOf(lowest) + 1);
  return {
    ready,
    weeks,
    days: days.map((one) => ({
      day: one.day,
      income: Math.round(one.income),
      outs: Object.fromEntries(
        FORECAST_OUTS.map((kind) => [kind, Math.round(one.outs[kind])]),
      ) as Record<ForecastOut, number>,
      left: Math.round(one.left),
    })),
    lowest: { day: lowest.day, left: Math.round(lowest.left) },
    short:
      under === undefined ? null : { day: under.day, gap: Math.round(input.safe - lowest.left) },
    spare: Math.max(0, Math.round(lowest.left - input.safe)),
    causes: FORECAST_OUTS.map((kind) => ({
      kind,
      amount: Math.round(sumOf(toLowest.map((one) => one.outs[kind]))),
    }))
      .filter((one) => one.amount > 0)
      .sort((a, b) => b.amount - a.amount),
    week:
      usual === null
        ? null
        : {
            income: Math.round(sumOf(usual.income)),
            costs: Math.round(usual.costs * 7),
            stock: Math.round(usual.stock * 7),
            owner: Math.round(usual.owner * 7),
          },
  };
}

/** Rounded up so that it is easy to say: to the next Rp 500.000. */
const SAFE_STEP = 500_000;

/** A "Batas aman" to offer: what a usual week costs, pay and Biaya rutin included. */
export function suggestedSafe(forecast: Forecast, known: readonly KnownOut[] = []): number | null {
  if (forecast.week === null) return null;
  // Rent paid a year ahead is a twelfth of it each month.
  const forLater = sumOf(
    known.map((one) => (one.kind === 'recurring' ? one.amount * (1 - 1 / (one.months ?? 1)) : 0)),
  );
  const monthly =
    sumOf(forecast.days.map((one) => one.outs.salary + one.outs.recurring)) - forLater;
  const week = forecast.week.costs + forecast.week.stock + (monthly * 7) / FORECAST_DAYS;
  return Math.max(1, Math.ceil(week / SAFE_STEP)) * SAFE_STEP;
}

/**
 * An estimate said to the rupiah would look like a count, so it is said in steps of Rp 10.000: money
 * there or coming in rounded down, money missing or going out rounded up.
 */
const SAID_STEP = 10_000;
export const saidAtLeast = (amount: number): number => Math.floor(amount / SAID_STEP) * SAID_STEP;
export const saidAtMost = (amount: number): number => Math.ceil(amount / SAID_STEP) * SAID_STEP;
