// Each person's own week at the store ("Jadwal karyawan", owner decision 2026-12-24): the weekdays
// they are off, and the time they start on the others where it is not the store's. Someone without
// one is expected every day the store is open, from the store's start time. NODE-SAFE.
import { z } from 'zod';

import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import { openingShiftOn, openingShifts, type StoreHoursRecord } from '../repair/store-hours.js';
import { LATE_GRACE_MINUTES, zStartMinutes, type StartTime } from './attendance.js';

/** Monday first, as a week is read here. */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Off that weekday, their own start time in minutes after midnight, or null: the store's. */
export type WorkDay = 'off' | number | null;
export type WorkWeek = readonly WorkDay[];

/** A week as set: a day for each weekday, Monday first, and at least one worked. */
export const zWorkWeek = z
  .array(z.union([z.literal('off'), zStartMinutes, z.null()]))
  .length(WEEKDAYS.length)
  .refine((week) => week.some((day) => day !== 'off'), 'no working day');

/** Every day, at the store's start time: what someone without a schedule works. */
export const STORE_WEEK: WorkWeek = WEEKDAYS.map(() => null);

/** A schedule set for someone, from when. */
export interface ScheduleSet {
  readonly userId: string;
  readonly from: number;
  readonly week: WorkWeek;
}

/** A store start time set, as `startAt` reads it. */
type StartSet = {
  readonly from: number;
  readonly startMinutes: number | null;
  readonly graceMinutes: number;
};

/** Which weekday a store day (`2026-12-24`) is, counted from Monday. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** The last thing set at or before `at`; undefined before any was. Oldest first. */
function inForce<T extends { readonly from: number }>(
  sets: readonly T[],
  at: number,
): T | undefined {
  let found: T | undefined;
  for (const set of sets) {
    if (set.from > at) break;
    found = set;
  }
  return found;
}

/**
 * Whether a store day is someone's weekly day off, by the schedule in force at that day's end, so
 * one set in the morning counts for that day. Days before the first one was set go by the first:
 * nobody had said anything else about them.
 */
export function isDayOff(schedules: readonly ScheduleSet[], userId: string, day: string): boolean {
  const own = schedules.filter((set) => set.userId === userId);
  const end = storeDayBounds(Date.parse(`${day}T00:00:00Z`)).end;
  const set = inForce(own, end - 1) ?? own[0];
  return set?.week[weekdayIndex(day)] === 'off';
}

/** The store's start time on a day that opens `shift` minutes later than usual, within that day. */
function shifted(startMinutes: number, shift: number): number {
  return Math.min(Math.max(startMinutes + shift, 0), 24 * 60 - 1);
}

/** The store's start time, and as it is on each weekday, Monday first. */
export interface StoreStarts {
  readonly usual: number | null;
  readonly days: readonly (number | null)[];
}

/**
 * When the store starts on each weekday from now on: its start time, moved with its opening hours
 * on a day it opens later or earlier than usual ("Jam buka toko"). Null while no start time is set,
 * and on a weekday it is closed.
 */
export function storeStarts(
  startMinutes: number | null,
  { weeks }: Pick<StoreHoursRecord, 'weeks'>,
): StoreStarts {
  const week = weeks.at(-1)?.week;
  const shifts = week === undefined ? WEEKDAYS.map(() => 0) : openingShifts(week);
  return {
    usual: startMinutes,
    days: shifts.map((shift) =>
      startMinutes === null || shift === null ? null : shifted(startMinutes, shift),
    ),
  };
}

/**
 * When someone was to start on the store day of `at`, by what was set by then: their own time, or
 * the store's, which moves with that day's opening hours (`storeStarts`). Null when neither is set, and on their day off: whoever helps out that day is not
 * late. The grace is the store's.
 */
export function startFor(
  starts: readonly StartSet[],
  schedules: readonly ScheduleSet[],
  hours: Pick<StoreHoursRecord, 'weeks'>,
  userId: string,
  at: number,
): StartTime | null {
  const day = storeDayOf(at);
  const own = inForce(
    schedules.filter((set) => set.userId === userId),
    at,
  )?.week[weekdayIndex(day)];
  if (own === 'off') return null;
  const store = inForce(starts, at);
  const ofStore = store?.startMinutes ?? null;
  const startMinutes =
    own ?? (ofStore === null ? null : shifted(ofStore, openingShiftOn(hours, day)));
  return startMinutes === null
    ? null
    : { startMinutes, graceMinutes: store?.graceMinutes ?? LATE_GRACE_MINUTES };
}

/** The schedule someone has now; every day at the store's time without one. */
export function weekNow(schedules: readonly ScheduleSet[], userId: string): WorkWeek {
  return schedules.filter((set) => set.userId === userId).at(-1)?.week ?? STORE_WEEK;
}
