// Each person's own week at the store ("Jadwal karyawan", owner decision 2026-12-24): the weekdays
// they are off, and the time they start on the others where it is not the store's. Someone without
// one is expected every day the store is open, from the store's start time. One day alone may differ
// from that week: a swapped day off, or another start time. A store that works in shifts also says
// when each goes home (owner decision 2027-01-01); the others leave that out. NODE-SAFE.
import { z } from 'zod';

import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import { openingShiftOn, openingShifts, type StoreHoursRecord } from '../repair/store-hours.js';
import { LATE_GRACE_MINUTES, zStartMinutes, type StartTime } from './attendance.js';

/** Monday first, as a week is read here. */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** A shift: when they start, the store's time where null, and when they go home. */
export interface Shift {
  readonly start: number | null;
  readonly end: number;
}

/**
 * Off that weekday, their own start time in minutes after midnight, or null: the store's. A shift
 * where it is also set when they go home.
 */
export type WorkDay = 'off' | number | null | Shift;
export type WorkWeek = readonly WorkDay[];

const zStartDay = z.union([z.literal('off'), zStartMinutes, z.null()]);
const zShift = z
  .object({ start: zStartMinutes.nullable(), end: zStartMinutes })
  .strict()
  .refine(({ start, end }) => start === null || end > start, 'goes home before the start');
const zWorkDay = z.union([zStartDay, zShift]) satisfies z.ZodType<WorkDay>;

const weekOf = <T extends z.ZodType<WorkDay>>(day: T) =>
  z
    .array(day)
    .length(WEEKDAYS.length)
    .refine((week) => week.some((one) => one !== 'off'), 'no working day');

/** A week as set: a day for each weekday, Monday first, and at least one worked. */
export const zWorkWeek = weekOf(zWorkDay);
/** The same as it was recorded before a day could say when someone goes home. */
export const zWorkWeekV1 = weekOf(zStartDay);

/** Their own start time that day; null for the store's, and on a day off. */
export const ownStart = (day: WorkDay | undefined): number | null =>
  typeof day === 'number' ? day : typeof day === 'object' ? (day?.start ?? null) : null;

/** When they go home that day, where it is set. */
export const endOf = (day: WorkDay | undefined): number | null =>
  typeof day === 'object' ? (day?.end ?? null) : null;

/** A worked day from its two times, each null where it is not set. */
export const workedDay = (start: number | null, end: number | null): WorkDay =>
  end === null ? start : { start, end };

export const sameDay = (a: WorkDay, b: WorkDay): boolean =>
  (a === 'off') === (b === 'off') && ownStart(a) === ownStart(b) && endOf(a) === endOf(b);

/** Every day, at the store's start time: what someone without a schedule works. */
export const STORE_WEEK: WorkWeek = WEEKDAYS.map(() => null);

/** One day on its own: off, their own start time, the store's (null), or back to their week. */
export type DayWork = WorkDay | 'usual';
export const zDayWork = z.union([zWorkDay, z.literal('usual')]) satisfies z.ZodType<DayWork>;

/** A week set for someone, from when. */
export interface WeekSet {
  readonly userId: string;
  readonly from: number;
  readonly week: WorkWeek;
}

/** One store day set for someone, whatever their week says of it. */
export interface DaySet {
  readonly userId: string;
  readonly from: number;
  readonly day: string;
  readonly work: DayWork;
}

/** What was set of people's schedules, oldest first. */
export type ScheduleSet = WeekSet | DaySet;

const isWeek = (set: ScheduleSet): set is WeekSet => 'week' in set;
/** What was set of people's weeks, without the days apart from them. */
export const weeksOnly = (schedules: readonly ScheduleSet[]): readonly WeekSet[] =>
  schedules.filter(isWeek);

const weeksOf = (schedules: readonly ScheduleSet[], userId: string): readonly WeekSet[] =>
  schedules.filter(isWeek).filter((set) => set.userId === userId);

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

/** What was set for that day alone by `at`; undefined where their week stands. */
export function dayChange(
  schedules: readonly ScheduleSet[],
  userId: string,
  day: string,
  at: number = Infinity,
): WorkDay | undefined {
  const sets = schedules.filter(
    (set): set is DaySet => !isWeek(set) && set.userId === userId && set.day === day,
  );
  const work = inForce(sets, at)?.work;
  return work === 'usual' ? undefined : work;
}

/**
 * What a store day is to someone, by the schedule in force at that day's end, so one set in the
 * morning counts for that day. Days before the first one was set go by the first: nobody had said
 * anything else about them. What was set for that day alone comes first.
 */
export function workOn(schedules: readonly ScheduleSet[], userId: string, day: string): WorkDay {
  const end = storeDayBounds(Date.parse(`${day}T00:00:00Z`)).end;
  const change = dayChange(schedules, userId, day, end - 1);
  if (change !== undefined) return change;
  const own = weeksOf(schedules, userId);
  return (inForce(own, end - 1) ?? own[0])?.week[weekdayIndex(day)] ?? null;
}

export const isDayOff = (schedules: readonly ScheduleSet[], userId: string, day: string): boolean =>
  workOn(schedules, userId, day) === 'off';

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
  const change = dayChange(schedules, userId, day, at);
  const own =
    change === undefined
      ? inForce(weeksOf(schedules, userId), at)?.week[weekdayIndex(day)]
      : change;
  if (own === 'off') return null;
  const store = inForce(starts, at);
  const ofStore = store?.startMinutes ?? null;
  const startMinutes =
    ownStart(own) ?? (ofStore === null ? null : shifted(ofStore, openingShiftOn(hours, day)));
  return startMinutes === null
    ? null
    : { startMinutes, graceMinutes: store?.graceMinutes ?? LATE_GRACE_MINUTES };
}

/** The schedule someone has now; every day at the store's time without one. */
export function weekNow(schedules: readonly ScheduleSet[], userId: string): WorkWeek {
  return weeksOf(schedules, userId).at(-1)?.week ?? STORE_WEEK;
}

/** Whether this store works in shifts: someone's schedule says when they go home. */
export const worksInShifts = (schedules: readonly ScheduleSet[]): boolean =>
  [...new Set(schedules.map((set) => set.userId))].some((userId) =>
    weekNow(schedules, userId).some((day) => endOf(day) !== null),
  ) || schedules.some((set) => !isWeek(set) && set.work !== 'usual' && endOf(set.work) !== null);

/** The dates from `from` on that stand apart from someone's week, in order, and what each is. */
export const changedDays = (
  schedules: readonly ScheduleSet[],
  userId: string,
  from: string,
): readonly { readonly day: string; readonly work: WorkDay }[] =>
  [
    ...new Set(
      schedules.flatMap((set) =>
        !isWeek(set) && set.userId === userId && set.day >= from ? [set.day] : [],
      ),
    ),
  ]
    .sort()
    .flatMap((day) => {
      const work = dayChange(schedules, userId, day);
      return work === undefined ? [] : [{ day, work }];
    });
