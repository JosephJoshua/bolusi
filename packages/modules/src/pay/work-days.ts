// Pay for part of a month (owner decision 2026-12-27): the month's salary times the days paid, over
// the days that person was to work in it by their own week ("Jadwal karyawan") and the days the store
// was open. NODE-SAFE.
import { storeDayOf, type StaffAway } from '@bolusi/schemas';

import { wasClosed, type StoreHoursRecord } from '../repair/store-hours.js';
import { addMonths } from './payday.js';
import { isDayOff, weeksOnly, type ScheduleSet } from './schedule.js';

/** One person's working days in a month. */
export interface WorkDays {
  readonly working: number;
  /** Those up to their last day at the store, or from when they came to it. */
  readonly worked: number;
  /** They left within the month: unless an owner says otherwise only `worked` is paid. */
  readonly left: boolean;
}

export interface WorkRules {
  readonly schedules: readonly ScheduleSet[];
  readonly hours: StoreHoursRecord;
}

const DAY_MS = 86_400_000;

function daysOf(month: string): readonly string[] {
  const end = Date.parse(`${addMonths(month, 1)}-01T00:00:00Z`);
  const days: string[] = [];
  for (let at = Date.parse(`${month}-01T00:00:00Z`); at < end; at += DAY_MS) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/** The day someone left or came back is one they worked. */
export const awayOn = (away: readonly StaffAway[], day: string): boolean =>
  away.some(({ from, to }) => storeDayOf(from) < day && (to === null || storeDayOf(to) > day));

export function workDaysOf(
  { schedules, hours }: WorkRules,
  userId: string,
  month: string,
  away: readonly StaffAway[] = [],
): WorkDays {
  // A day they were not with the store goes by their week alone: days set off one by one after
  // someone left would otherwise make a part of the month read as the whole of it.
  const weeks = weeksOnly(schedules);
  const working = daysOf(month).filter(
    (day) =>
      !wasClosed(hours, day) && !isDayOff(awayOn(away, day) ? weeks : schedules, userId, day),
  );
  const worked = working.filter((day) => !awayOn(away, day));
  return {
    working: working.length,
    worked: worked.length,
    left:
      worked.length < working.length &&
      away.some(({ from, to }) => to === null && storeDayOf(from).slice(0, 7) === month),
  };
}

/** The part of `salary` that `paid` of the `working` days come to, in whole rupiah. */
export function dayShare(salary: number, paid: number, working: number): number {
  return paid >= working ? salary : Math.round((salary * paid) / working);
}

/** What the month pays unless an owner says otherwise: for someone who left in it, their part. */
export function usualSalary(salary: number, days: WorkDays): number {
  return days.left ? dayShare(salary, days.worked, days.working) : salary;
}
