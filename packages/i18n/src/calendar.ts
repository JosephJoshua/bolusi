// The month a date picker shows, on the store's clock (WIT), whatever the device's own time zone:
// shared by the phone's `DateField` and the PC's, so both lay out the same weeks and refuse the same
// days. A day is the instant it starts on the store's clock, as every picked date in Bolusi is stored.
import { storeClock, storeDayBounds, storeTime } from '@bolusi/schemas';

import { t } from './t.js';

/** A month on the store's calendar; `month` is 1–12. */
export interface CalendarMonth {
  readonly year: number;
  readonly month: number;
}

export interface CalendarDay {
  /** The day's start on the store's clock: the value a picker gives. */
  readonly at: number;
  /** 1–31. */
  readonly day: number;
  readonly today: boolean;
  readonly selected: boolean;
  /** Outside `min`–`max`, or `closed`: shown, never chosen. */
  readonly disabled: boolean;
}

/** The days a picker may give: each the start of a store day, both ends included. */
export interface DayBounds {
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  /** Days between them that may not be given, by their start, such as when a store is closed. */
  readonly closed?: ((day: number) => boolean) | undefined;
}

const MONTH_KEYS = [
  'core.time.monthLong.m01',
  'core.time.monthLong.m02',
  'core.time.monthLong.m03',
  'core.time.monthLong.m04',
  'core.time.monthLong.m05',
  'core.time.monthLong.m06',
  'core.time.monthLong.m07',
  'core.time.monthLong.m08',
  'core.time.monthLong.m09',
  'core.time.monthLong.m10',
  'core.time.monthLong.m11',
  'core.time.monthLong.m12',
] as const;

/** Monday first, as Indonesian calendars print them. */
const WEEKDAY_KEYS = [
  'core.time.weekday.mon',
  'core.time.weekday.tue',
  'core.time.weekday.wed',
  'core.time.weekday.thu',
  'core.time.weekday.fri',
  'core.time.weekday.sat',
  'core.time.weekday.sun',
] as const;

/** The start of `at`'s store day. */
export function dayStart(at: number): number {
  return storeDayBounds(at).start;
}

/** The month `at` falls in. */
export function monthOf(at: number): CalendarMonth {
  const clock = storeClock(at);
  return { year: clock.year, month: clock.month };
}

/** `delta` months after `month`. */
export function shiftMonth(month: CalendarMonth, delta: number): CalendarMonth {
  const index = month.year * 12 + (month.month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** "Desember". */
export function monthName(month: CalendarMonth): string {
  return t(MONTH_KEYS[month.month - 1]!);
}

/** "Desember 2026". */
export function monthTitle(month: CalendarMonth): string {
  return `${monthName(month)} ${String(month.year)}`;
}

/** The column heads, Monday first: "Sen" … "Min". */
export function weekdayNames(): readonly string[] {
  return WEEKDAY_KEYS.map((key) => t(key));
}

/** Whether `at` (a day's start) may be chosen. */
export function dayAllowed(at: number, bounds: DayBounds): boolean {
  const min = bounds.min == null ? null : dayStart(bounds.min);
  const max = bounds.max == null ? null : dayStart(bounds.max);
  return (min === null || at >= min) && (max === null || at <= max) && bounds.closed?.(at) !== true;
}

/** Whether `month` has any day that may be chosen. */
export function monthAllowed(month: CalendarMonth, bounds: DayBounds): boolean {
  const first = storeTime(month.year, month.month, 1);
  const last = storeTime(month.year, month.month + 1, 0);
  const min = bounds.min == null ? null : dayStart(bounds.min);
  const max = bounds.max == null ? null : dayStart(bounds.max);
  return (min === null || last >= min) && (max === null || first <= max);
}

/**
 * The month's weeks, Monday first, each seven cells: a day of the month, or null before its first
 * and after its last (left empty, so no day of another month can be mistaken for this one's).
 */
export function calendarWeeks(
  month: CalendarMonth,
  options: DayBounds & { readonly value: number | null; readonly now: number },
): readonly (readonly (CalendarDay | null)[])[] {
  const today = dayStart(options.now);
  const selected = options.value === null ? null : dayStart(options.value);
  const first = storeTime(month.year, month.month, 1);
  const days = storeClock(storeTime(month.year, month.month + 1, 0)).day;
  // 0 Sunday – 6 Saturday, moved so Monday is the first column.
  const lead = (storeClock(first).weekday + 6) % 7;
  const cells: (CalendarDay | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= days; day += 1) {
    const at = storeTime(month.year, month.month, day);
    cells.push({
      at,
      day,
      today: at === today,
      selected: at === selected,
      disabled: !dayAllowed(at, options),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

const later = (at: number, days: number): number => {
  const clock = storeClock(at);
  return storeTime(clock.year, clock.month, clock.day + days);
};

/** A closed day gives way to the nearest open one past it, looked for no further than this. */
const LOOK_PAST_CLOSED = 366;

/**
 * The day a keyboard step from `at` lands on: `days` later, kept inside the bounds and past any day
 * that is closed; `at` again when there is none that way.
 */
export function stepDay(at: number, days: number, bounds: DayBounds): number {
  const kept = (next: number): number => {
    if (bounds.min != null && next < dayStart(bounds.min)) return dayStart(bounds.min);
    if (bounds.max != null && next > dayStart(bounds.max)) return dayStart(bounds.max);
    return next;
  };
  const next = kept(later(at, days));
  for (let past = 0; past < LOOK_PAST_CLOSED; past += 1) {
    const to = later(next, days < 0 ? -past : past);
    if (kept(to) !== to) break;
    if (bounds.closed?.(to) !== true) return to;
  }
  return at;
}
