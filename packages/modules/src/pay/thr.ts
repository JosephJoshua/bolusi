// THR and bonus (owner decision 2026-12-24). THR follows Permenaker 6/2016: a month's salary for
// someone who has worked a year by their religious holiday, a twelfth of it for each whole month
// before that, from one month on; paid in full at the latest seven days before the holiday. The
// owner picks each person's holiday and first day of work once, and may change the amount with a
// note. Someone who left is paid for a holiday within 30 days of their last day, on the months they
// worked. A bonus is an amount and a reason, paid on any day or with the next month's pay.
//
// Platform-free and pure: the rule, the queries and both apps' forms work out the same figures here.
import { addStoreDays, storeMonth } from '@bolusi/schemas';
import { z } from 'zod';

const DAY_MS = 86_400_000;

/** Whose holiday the THR goes with. */
export const THR_HOLIDAYS = ['natal', 'idulFitri', 'nyepi', 'waisak', 'imlek'] as const;
export type ThrHoliday = (typeof THR_HOLIDAYS)[number];
export const zThrHoliday = z.enum(THR_HOLIDAYS);

/** A THR, or a bonus. */
export const EXTRA_KINDS = ['thr', 'bonus'] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];
export const zExtraKind = z.enum(EXTRA_KINDS);

/** THR is due this many days before the holiday. */
export const THR_DEADLINE_DAYS = 7;
/** Owners are reminded from this many days before that. */
export const THR_REMIND_DAYS = 21;
/** A holiday this long past with no THR paid was paid outside Bolusi, or never will be. */
export const THR_PAST_DAYS = 30;
/** Someone who left is still owed the THR of a holiday within this many days of their last day. */
export const THR_LEAVER_DAYS = 30;
/** Two THR closer together than this are for one holiday, whichever date each device had for it. */
const SAME_HOLIDAY_DAYS = 180;
/** The holiday a THR names is at most this far from the day it is paid. */
const THR_AHEAD_DAYS = 200;
const THR_BEHIND_DAYS = 120;

/**
 * The first day of each holiday that moves. The government sets each year's by joint decree
 * (SKB 3 Menteri), so those up to `OFFICIAL_YEAR` are official and later ones are worked out from
 * the moon, a day or two off at most.
 */
const OFFICIAL_YEAR = 2027;
const MOVING: Readonly<Record<Exclude<ThrHoliday, 'natal'>, readonly string[]>> = {
  // prettier-ignore
  idulFitri: [
    '2026-03-21', '2027-03-10', '2028-02-26', '2029-02-14', '2030-02-04', '2031-01-24',
    '2032-01-14', '2033-01-02', '2033-12-23', '2034-12-12', '2035-12-01',
  ],
  // prettier-ignore
  nyepi: [
    '2026-03-19', '2027-03-08', '2028-03-26', '2029-03-15', '2030-03-05', '2031-03-24',
    '2032-03-12', '2033-03-31', '2034-03-21', '2035-03-10',
  ],
  // prettier-ignore
  waisak: [
    '2026-05-31', '2027-05-20', '2028-05-09', '2029-05-27', '2030-05-17', '2031-05-07',
    '2032-05-25', '2033-05-14', '2034-05-03', '2035-05-22',
  ],
  // prettier-ignore
  imlek: [
    '2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23',
    '2032-02-11', '2033-01-31', '2034-02-19', '2035-02-08',
  ],
};

/** The first of the holiday's days that is `from` or later; null past the last one known. */
export function holidayFrom(holiday: ThrHoliday, from: string): string | null {
  if (holiday === 'natal') {
    const year = Number(from.slice(0, 4));
    const day = `${year}-12-25`;
    return day >= from ? day : `${year + 1}-12-25`;
  }
  return MOVING[holiday].find((day) => day >= from) ?? null;
}

/** Whether the government may still set another date for the holiday on `day`. */
export function holidayEstimated(holiday: ThrHoliday, day: string): boolean {
  return holiday !== 'natal' && Number(day.slice(0, 4)) > OFFICIAL_YEAR;
}

/** The last day the THR for the holiday on `day` is on time. */
export function thrDeadline(day: string): string {
  return addStoreDays(day, -THR_DEADLINE_DAYS);
}

/** Whole months worked from `startDay` up to `day`: 0 before the first is full. */
export function monthsWorked(startDay: string, day: string): number {
  if (day < startDay) return 0;
  const months =
    (Number(day.slice(0, 4)) - Number(startDay.slice(0, 4))) * 12 +
    Number(day.slice(5, 7)) -
    Number(startDay.slice(5, 7));
  return Number(day.slice(8)) < Number(startDay.slice(8)) ? months - 1 : months;
}

/** The THR the rule gives: a month's salary after a year, a twelfth per month before (rounded up). */
export function thrAmount(salary: number, months: number): number {
  if (months < 1) return 0;
  return months >= 12 ? salary : Math.ceil((salary * months) / 12);
}

/**
 * What the rule gives for the holiday on `day`: on the months worked by then, or by `lastDay` for
 * who left, who is owed nothing for a holiday over `THR_LEAVER_DAYS` later.
 */
export function thrFor(input: {
  readonly salary: number;
  readonly startDay: string;
  readonly day: string;
  readonly lastDay: string | null;
}): { readonly months: number; readonly amount: number } {
  const { salary, startDay, day, lastDay } = input;
  if (lastDay !== null && day > addStoreDays(lastDay, THR_LEAVER_DAYS)) {
    return { months: 0, amount: 0 };
  }
  const months = monthsWorked(startDay, lastDay !== null && lastDay < day ? lastDay : day);
  return { months, amount: thrAmount(salary, months) };
}

/** Whether someone who left may still be owed a THR on `today`: never by the store they moved from. */
export function thrStillOwed(
  departed: { readonly lastDay: string; readonly elsewhere: boolean } | null,
  today: string,
): boolean {
  if (departed === null || departed.elsewhere) return false;
  return today <= addStoreDays(departed.lastDay, THR_LEAVER_DAYS + THR_PAST_DAYS);
}

/** Whether two THR are for the same holiday. */
export function sameHoliday(a: string, b: string): boolean {
  return Math.abs(Date.parse(a) - Date.parse(b)) < SAME_HOLIDAY_DAYS * DAY_MS;
}

/** Whether a THR paid on `today` may be for the holiday on `day`. */
export function thrDayInRange(day: string, today: string): boolean {
  return day <= addStoreDays(today, THR_AHEAD_DAYS) && day >= addStoreDays(today, -THR_BEHIND_DAYS);
}

/** A person's holiday and first day of work, as an owner set them. */
export interface ThrTerms {
  readonly holiday: ThrHoliday;
  /** Their first day of work, `2026-01-05`. */
  readonly startDay: string;
}

/** The next THR someone is to be paid. */
export interface ThrDue extends ThrTerms {
  /** The holiday it is for. */
  readonly day: string;
  /** The holiday's date may still move (`holidayEstimated`). */
  readonly estimated: boolean;
  readonly deadline: string;
  /** Whole months worked by the holiday, or by their last day. */
  readonly months: number;
  /** The last day of someone who left, which their months are counted to; null while they work here. */
  readonly lastDay: string | null;
  /** What the rule gives on their salary now. */
  readonly amount: number;
  /** Counted on the salary of every store they work at, more than one. */
  readonly allStores: boolean;
  /** Near enough, or past, to remind an owner. */
  readonly remind: boolean;
  /** The deadline is past. */
  readonly late: boolean;
}

/**
 * The next THR someone is to be paid on `today`: for the first holiday not longer past than
 * `THR_PAST_DAYS` with none paid, by which they have worked a month. `since` is the day their
 * holiday was first set: a deadline before it is not one Bolusi reminds of, and a holiday before it
 * was paid outside Bolusi. Null with no salary set, or past the dates known.
 */
export function thrDue(input: {
  readonly terms: ThrTerms;
  readonly since: string;
  readonly salary: number;
  /** What the business's other stores they work at pay them. */
  readonly salaryElsewhere?: number;
  readonly today: string;
  /** The holidays their THR that stand were for. */
  readonly paidFor: readonly string[];
  /** The last day of someone who left; null while they work here. */
  readonly lastDay?: string | null;
}): ThrDue | null {
  const { terms, since, today, paidFor, lastDay = null, salaryElsewhere = 0 } = input;
  const salary = input.salary + salaryElsewhere;
  if (salary <= 0) return null;
  const earliest = addStoreDays(today, -THR_PAST_DAYS);
  const of = (day: string) => thrFor({ salary, startDay: terms.startDay, day, lastDay });
  const until = lastDay === null ? null : addStoreDays(lastDay, THR_LEAVER_DAYS);
  let day = holidayFrom(terms.holiday, earliest > since ? earliest : since);
  while (
    day !== null &&
    (until === null || day <= until) &&
    (of(day).months < 1 || paidFor.some((paid) => sameHoliday(paid, day!)))
  ) {
    day = holidayFrom(terms.holiday, addStoreDays(day, 1));
  }
  if (day === null || (until !== null && day > until)) return null;
  const deadline = thrDeadline(day);
  return {
    ...terms,
    day,
    estimated: holidayEstimated(terms.holiday, day),
    deadline,
    ...of(day),
    lastDay,
    allStores: salaryElsewhere > 0 && input.salary > 0,
    remind: deadline >= since && today >= addStoreDays(deadline, -THR_REMIND_DAYS),
    late: today > deadline,
  };
}

/** What a month's payout takes with it of the THR and bonus given since the last one. */
export interface PayoutExtras {
  /** The records it settles: each is counted in one payout only. */
  readonly ids: readonly string[];
  /** Bonus paid out with this pay. */
  readonly bonus: number;
  /** THR and bonus already handed over, which this month's PPh 21 is counted on too. */
  readonly handed: number;
}

export const NO_EXTRAS: PayoutExtras = { ids: [], bonus: 0, handed: 0 };

/**
 * What a payout for `month` takes with it out of the standing THR and bonus no payout settled yet:
 * every bonus waiting for a month's pay (no account), and the THR and bonus handed over by the end
 * of that month, which its PPh 21 is counted on too. One handed over later waits for its own month.
 */
export function extrasFor(
  month: string,
  open: readonly {
    readonly id: string;
    readonly amount: number;
    readonly account: string | null;
    readonly createdAt: number;
  }[],
): PayoutExtras {
  const rows = open.filter((row) => row.account === null || storeMonth(row.createdAt) <= month);
  const sum = (some: typeof open) => some.reduce((total, row) => total + row.amount, 0);
  return {
    ids: rows.map((row) => row.id),
    bonus: sum(rows.filter((row) => row.account === null)),
    handed: sum(rows.filter((row) => row.account !== null)),
  };
}
