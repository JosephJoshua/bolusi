// Calendar-day ranges for date filters on any list (received, paid, ordered), on the store's clock
// (WIT, whatever the device's own time zone), with the quick choices every date filter offers.
import { storeDayOf, storeTime } from '@bolusi/schemas';

/** A date range as calendar days (yyyy-mm-dd, the store's local time), either end open. */
export interface DayRange {
  readonly from: string | null;
  readonly to: string | null;
}

/** The store's midnight at the start of a yyyy-mm-dd day, as epoch ms. */
export function dayStart(day: string, plusDays = 0): number {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return storeTime(year, month, date + plusDays);
}

/** The epoch-ms bounds of a day range: from the first day's start to the day after the last. */
export function dayRangeBounds(range: DayRange): {
  readonly from: number | undefined;
  readonly before: number | undefined;
} {
  const before = range.to === null ? undefined : dayStart(range.to, 1);
  return { from: range.from === null ? undefined : dayStart(range.from), before };
}

/** The store's calendar day `at` falls on, as yyyy-mm-dd. */
export function dayOf(at: number): string {
  return storeDayOf(at);
}

/** The start of the store day `days` days from the one `at` falls in. */
export function shiftDay(at: number, days: number): number {
  return dayStart(dayOf(at), days);
}

export const DAY_PRESETS = ['today', 'last7', 'last30', 'thisMonth'] as const;
export type DayPreset = (typeof DAY_PRESETS)[number];

/**
 * The quick choices each held by the next, for a phone's filter step where several may be ticked:
 * the widest ticked is the one that counts.
 */
export const NESTED_DAY_PRESETS = ['today', 'last7', 'last30'] as const satisfies DayPreset[];

export function widestPreset(picked: readonly string[]): DayPreset | null {
  return [...NESTED_DAY_PRESETS].reverse().find((preset) => picked.includes(preset)) ?? null;
}

/** The day range a quick choice stands for, counted from `now`. */
export function presetRange(preset: DayPreset, now: number): DayRange {
  const today = dayOf(now);
  const daysAgo = (n: number): string => dayOf(dayStart(today, -n));
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'last7':
      return { from: daysAgo(6), to: today };
    case 'last30':
      return { from: daysAgo(29), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

/** What a phone filter's quick day choices narrow to: the widest picked, counted from `now`. */
export function pickedDayBounds(
  picked: readonly string[] | undefined,
  now: number,
): ReturnType<typeof dayRangeBounds> {
  const preset = widestPreset(picked ?? []);
  return dayRangeBounds(preset === null ? { from: null, to: null } : presetRange(preset, now));
}
