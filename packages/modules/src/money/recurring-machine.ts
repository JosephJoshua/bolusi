// A month of a store's monthly cost ("Biaya rutin"): its state machine. One table, read by the
// server's rule (recurring.ts), by the reminder list that Perlu dicek and the demo show, and by the
// owner's "Lewati bulan ini", so a month is offered exactly when the rule takes the step.
//
// A month is upcoming until its due day, then due until a store cost is recorded for it or an owner
// skips it. A cost cancelled later makes the month due again (its stage is read from what stands).
// Months it does not fall due in (rent paid every 12), before the cost was listed (or last switched on again), or older than the reminder window, were paid outside Bolusi;
// a stopped cost reminds of nothing.
import { storeDayOf, storeMonth } from '@bolusi/schemas';

/** How many months back an unpaid month still waits: older ones were paid outside Bolusi. */
export const RECURRING_MONTHS_BACK = 2;

/** Where a month of a monthly cost stands. */
export type RecurringMonthStage =
  'upcoming' | 'due' | 'recorded' | 'skipped' | 'stopped' | 'outside';

/** The steps a month's stage decides. */
export type RecurringMonthStep = 'record' | 'skip';

/** How a month was settled, from what stands: a cost not cancelled, or an owner's skip. */
export type RecurringSettled = 'recorded' | 'skipped';

const EVERY_STAGE: readonly RecurringMonthStage[] = [
  'upcoming',
  'due',
  'recorded',
  'skipped',
  'stopped',
  'outside',
];

/**
 * The stages each step is taken from. A record carries money already paid, so it stands from any
 * stage (two counters paying the same bill both stay in Kas); a skip moves no money and only ends a
 * month that is due.
 */
const STEP_FROM: Readonly<Record<RecurringMonthStep, readonly RecurringMonthStage[]>> = {
  record: EVERY_STAGE,
  skip: ['due'],
};

/** `month` moved `by` months, `2026-12` + 1 = `2027-01`. */
export function addMonths(month: string, by: number): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, index - 1 + by, 1));
  return `${String(date.getUTCFullYear())}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The cost's due day in `month`, `2026-12-05`. */
export function recurringDueOn(month: string, dueDay: number): string {
  return `${month}-${String(dueDay).padStart(2, '0')}`;
}

/** How many months may lie from one payment to the next. */
export const RECURRING_EVERY = [1, 3, 6, 12] as const;
export type RecurringEveryMonths = (typeof RECURRING_EVERY)[number];

/** How often a cost is paid: how many months apart, and one of the months it falls due in. */
export interface RecurringEvery {
  readonly everyMonths: RecurringEveryMonths;
  /** Null when every month is one. */
  readonly dueMonth: string | null;
}

/** Whole months from one month to another. */
function monthsBetween(from: string, to: string): number {
  const index = (month: string): number => {
    const [year = 0, of = 1] = month.split('-').map(Number);
    return year * 12 + of;
  };
  return index(to) - index(from);
}

/** Whether a cost falls due in `month` at all. */
export function recurringFallsIn(
  { everyMonths, dueMonth }: RecurringEvery,
  month: string,
): boolean {
  return dueMonth === null || monthsBetween(dueMonth, month) % everyMonths === 0;
}

/**
 * The cost's next month to pay at `at`: of the months it falls due in, the first whose due day has
 * not come yet.
 */
export function recurringNextMonth(
  cost: RecurringEvery & { readonly dueDay: number },
  at: number,
): string {
  let month = storeMonth(at);
  if (recurringDueOn(month, cost.dueDay) <= storeDayOf(at)) month = addMonths(month, 1);
  while (!recurringFallsIn(cost, month)) month = addMonths(month, 1);
  return month;
}

/**
 * Whether a save switches a stopped cost on again on a later store day than it was stopped: it is
 * then listed as of that save, so no month it was off is asked for.
 */
export function restartsRecurring(
  before: { readonly active: boolean; readonly updatedAt: number },
  save: { readonly active: boolean; readonly at: number },
): boolean {
  return !before.active && save.active && storeDayOf(before.updatedAt) !== storeDayOf(save.at);
}

/** Where `month` of `cost` stands at `at`. */
export function recurringMonthStage(input: {
  readonly cost: RecurringEvery & {
    readonly active: boolean;
    readonly dueDay: number;
    readonly createdAt: number;
  };
  readonly month: string;
  readonly settled: RecurringSettled | null;
  readonly at: number;
}): RecurringMonthStage {
  const { cost, month, settled, at } = input;
  if (settled !== null) return settled;
  if (!cost.active) return 'stopped';
  if (!recurringFallsIn(cost, month)) return 'outside';
  const day = recurringDueOn(month, cost.dueDay);
  if (day > storeDayOf(at)) return 'upcoming';
  if (day < storeDayOf(cost.createdAt)) return 'outside';
  if (month < addMonths(storeMonth(at), -RECURRING_MONTHS_BACK)) return 'outside';
  return 'due';
}

/** Why a month in `stage` cannot take `step`; null when it can. */
export function recurringMonthStepRefusal(
  stage: RecurringMonthStage,
  step: RecurringMonthStep,
): 'recurringSettled' | 'recurringNotDue' | null {
  if (STEP_FROM[step].includes(stage)) return null;
  return stage === 'recorded' || stage === 'skipped' ? 'recurringSettled' : 'recurringNotDue';
}

/** Whether a month in `stage` can take `step`. */
export function recurringMonthAllows(
  stage: RecurringMonthStage,
  step: RecurringMonthStep,
): boolean {
  return recurringMonthStepRefusal(stage, step) === null;
}
