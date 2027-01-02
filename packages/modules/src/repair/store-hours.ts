// Reading a store's opening hours ("Jam buka toko", owner decision 2026-12-24): the week in force and
// the dates it is closed (@bolusi/schemas store-hours.ts).
//
// Platform-free.
import {
  DEFAULT_STORE_WEEK,
  storeDayBounds,
  storeDayOf,
  type ClosedDays,
  type OpenHours,
  type StoreHours,
  type StoreWeek,
} from '@bolusi/schemas';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** The most days one closure lasts: a long holiday. */
export const MAX_CLOSED_DAYS = 31;
export const MAX_CLOSED_NOTE = 80;

/** Dates the store is closed, and why, as recorded. */
export interface StoreClosure extends ClosedDays {
  readonly id: string;
  readonly note: string | null;
  readonly addedAt: number;
}

/** Dates that were closed until the store took them away. */
export interface RemovedClosure extends ClosedDays {
  readonly addedAt: number;
  readonly removedAt: number;
}

/** A week set, from when. */
export interface StoreWeekSet {
  readonly from: number;
  readonly week: StoreWeek;
}

/** Everything a store recorded of its hours: every week set, oldest first, and each closure, standing or taken away. */
export interface StoreHoursRecord {
  readonly weeks: readonly StoreWeekSet[];
  readonly closures: readonly StoreClosure[];
  readonly removed: readonly RemovedClosure[];
}

export const NO_HOURS_SET: StoreHoursRecord = { weeks: [], closures: [], removed: [] };

/** The hours the store keeps now, and from now on. */
export function currentHours({
  weeks,
  closures,
}: Pick<StoreHoursRecord, 'weeks' | 'closures'>): StoreHours {
  return { week: weeks.at(-1)?.week ?? DEFAULT_STORE_WEEK, closures };
}

/** Which weekday a store day (`2026-12-24`) is, counted from Monday. */
function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

const closedOn = (closures: readonly ClosedDays[], day: string): boolean =>
  closures.some((closed) => closed.fromDay <= day && day <= closed.toDay);

/** The dates recorded already that share a day with these; undefined when none do. */
export function closedAlready<T extends ClosedDays>(
  closures: readonly T[],
  days: ClosedDays,
): T | undefined {
  return closures.find((closed) => closed.fromDay <= days.toDay && days.fromDay <= closed.toDay);
}

/** The hours of the store day `at` falls on; null when the store is closed that day. */
export function openOn({ week, closures }: StoreHours, at: number): OpenHours | null {
  const day = storeDayOf(at);
  return closedOn(closures, day) ? null : (week[weekdayIndex(day)] ?? null);
}

/** The furthest ahead an open day is looked for: past the longest closures standing one after another. */
const OPEN_DAY_SEARCH = 366;

/** The start of the first day the store is open, from the day `at` falls on; that day itself when none is found. */
export function openDayFrom(hours: StoreHours, at: number): number {
  const { start } = storeDayBounds(at);
  for (let n = 0; n < OPEN_DAY_SEARCH; n += 1) {
    const day = start + n * 24 * HOUR_MS;
    if (openOn(hours, day) !== null) return day;
  }
  return start;
}

/** Whether the hour that starts at `at` falls within that day's opening hours. */
export function openForHour(hours: StoreHours, at: number): boolean {
  const open = openOn(hours, at);
  if (open === null) return false;
  const { start } = storeDayBounds(at);
  return at >= start + open.open * MINUTE_MS && at + HOUR_MS <= start + open.close * MINUTE_MS;
}

/** The week in force at a store day's end; undefined before the store ever set one. */
function weekOn(weeks: readonly StoreWeekSet[], day: string): StoreWeek | undefined {
  const { end } = storeDayBounds(Date.parse(`${day}T00:00:00Z`));
  return weeks.filter((one) => one.from < end).at(-1)?.week;
}

/** How many minutes later than usual each weekday opens (less than 0: earlier); null for a closed one. */
export function openingShifts(week: StoreWeek): readonly (number | null)[] {
  const opens = week.flatMap((day) => (day === null ? [] : [day.open]));
  const times = (open: number): number => opens.filter((one) => one === open).length;
  // The time most days open at, the earliest of those as common.
  const [usual = 0] = [...opens].sort((a, b) => times(b) - times(a) || a - b);
  return week.map((day) => (day === null ? null : day.open - usual));
}

/** `openingShifts` of one store day, by the week in force at its end; 0 while none was set. */
export function openingShiftOn({ weeks }: Pick<StoreHoursRecord, 'weeks'>, day: string): number {
  const week = weekOn(weeks, day);
  return week === undefined ? 0 : (openingShifts(week)[weekdayIndex(day)] ?? 0);
}

/**
 * Whether the store was closed on a store day, by the week in force at that day's end, so new hours
 * never change what a day before them was.
 */
export function wasClosed(
  { weeks, closures }: Pick<StoreHoursRecord, 'weeks' | 'closures'>,
  day: string,
): boolean {
  if (closedOn(closures, day)) return true;
  return weekOn(weeks, day)?.[weekdayIndex(day)] === null;
}

/** The hours of a store day, by the week in force at its end; null when the store was closed. */
export function hoursOn(
  record: Pick<StoreHoursRecord, 'weeks' | 'closures'>,
  day: string,
): OpenHours | null {
  if (closedOn(record.closures, day)) return null;
  return (weekOn(record.weeks, day) ?? DEFAULT_STORE_WEEK)[weekdayIndex(day)] ?? null;
}

/**
 * Whether the store is closed for the hour that starts at `at`, by the week in force then, so new
 * hours never change what an hour before them was. With `asOf`, by what was set at that moment.
 */
export function closedForHour(
  { weeks, closures, removed }: StoreHoursRecord,
  at: number,
  asOf = Infinity,
): boolean {
  return !openForHour(
    currentHours({
      weeks: weeks.filter((one) => one.from < at + HOUR_MS && one.from <= asOf),
      closures: [
        ...closures.filter((one) => one.addedAt <= asOf),
        ...removed
          .filter((one) => one.addedAt <= asOf && one.removedAt > asOf)
          .map((one) => ({ ...one, id: '', note: null })),
      ],
    }),
    at,
  );
}
