// Which working day each clock belongs to. A shift may run past midnight: going home in the small
// hours closes the day that was started before it, for the screens, the rules and Tanya AI alike.
// NODE-SAFE.
import { addStoreDays, storeDayBounds, storeDayOf } from '@bolusi/schemas';

import type { AttendanceKind } from './attendance.js';

const HOUR_MS = 3_600_000;

/** Until 04.00 store time, going home closes the day before. */
export const NIGHT_END_MS = 4 * HOUR_MS;

/** A shift is never this long: a clock in still open after it was forgotten, not still running. */
export const SHIFT_MAX_MS = 16 * HOUR_MS;

/** What a clock's working day is read from. */
export interface ShiftClock {
  readonly kind: AttendanceKind;
  readonly at: number;
}

/** Whether a moment is in the small hours, when the day before may still be running. */
export function inNight(at: number): boolean {
  return at - storeDayBounds(at).start < NIGHT_END_MS;
}

/** Whether going home at `outAt` ends the day started at `inAt`. */
export function closesShift(inAt: number, outAt: number): boolean {
  if (outAt <= inAt) return false;
  const day = storeDayOf(inAt);
  return (
    storeDayOf(outAt) === day ||
    (inNight(outAt) && storeDayOf(outAt) === addStoreDays(day, 1) && outAt - inAt < SHIFT_MAX_MS)
  );
}

/** One person's clocks by working day, oldest day and clock first. */
export function workDays<T extends ShiftClock>(
  clocks: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const days = new Map<string, T[]>();
  let lastIn: number | null = null;
  for (const clock of [...clocks].sort((a, b) => a.at - b.at)) {
    if (clock.kind === 'in') lastIn = clock.at;
    const day = storeDayOf(
      clock.kind === 'out' && lastIn !== null && closesShift(lastIn, clock.at) ? lastIn : clock.at,
    );
    const of = days.get(day) ?? [];
    days.set(day, of);
    of.push(clock);
  }
  return days;
}

/** Everyone's clocks with the working day of each. */
export function withWorkDay<T extends ShiftClock & { readonly userId: string }>(
  clocks: readonly T[],
): readonly { readonly clock: T; readonly day: string }[] {
  return byPerson(clocks).flatMap((own) =>
    [...workDays(own)].flatMap(([day, of]) => of.map((clock) => ({ clock, day }))),
  );
}

/**
 * The clocks of the working days from `from` until `to`, out of clocks read from the day before to
 * the small hours after (`shiftRange`).
 */
export function clocksWithin<T extends ShiftClock & { readonly userId: string }>(
  clocks: readonly T[],
  { from, to }: { readonly from: number; readonly to: number },
): readonly T[] {
  const firstDay = storeDayOf(from);
  const lastDay = storeDayOf(to - 1);
  return withWorkDay(clocks)
    .filter(({ clock, day }) =>
      clock.at < to
        ? clock.at >= from && day >= firstDay
        : storeDayOf(clock.at) > lastDay && day <= lastDay,
    )
    .map(({ clock }) => clock)
    .sort((a, b) => a.at - b.at);
}

/** What has to be read to tell the working day of every clock from `from` until `to`. */
export function shiftRange({ from, to }: { readonly from: number; readonly to: number }): {
  readonly from: number;
  readonly to: number;
} {
  return { from: from - 24 * HOUR_MS, to: to + NIGHT_END_MS };
}

/**
 * The clocks of the working day at `at`: that store day's, and in the small hours those of whoever
 * is still on the shift started the day before, or went home from it after midnight.
 */
export function clocksNow<T extends ShiftClock & { readonly userId: string }>(
  clocks: readonly T[],
  at: number,
): readonly T[] {
  const start = storeDayBounds(at).start;
  const today = storeDayOf(at);
  const yesterday = addStoreDays(today, -1);
  return byPerson(clocks)
    .flatMap((own) => {
      const days = workDays(own);
      const now = days.get(today);
      if (now !== undefined || !inNight(at)) return now ?? [];
      const before = days.get(yesterday) ?? [];
      const last = before.at(-1);
      return last !== undefined && (last.at >= start || shiftRunning(last, at)) ? before : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** Whether someone whose last clock this is, is still at work at `at`. */
export function shiftRunning(last: ShiftClock, at: number): boolean {
  return last.kind === 'in' && (last.at === at || closesShift(last.at, at));
}

/** One person's working days that began before today and were never closed, oldest first. */
export function openDays(clocks: readonly ShiftClock[], at: number): readonly number[] {
  const today = storeDayOf(at);
  return [...workDays(clocks)].flatMap(([day, of]) => {
    const last = of.at(-1);
    return day < today && last?.kind === 'in' && !shiftRunning(last, at) ? [last.at] : [];
  });
}

/**
 * What stops a clock being added beside the person's others: the same one is there already, or it
 * says they went home before that day's clock in.
 */
export function clockProblem(
  clocks: readonly ShiftClock[],
  added: ShiftClock,
): 'clockAlready' | 'clockBeforeIn' | null {
  if (clocks.some((clock) => sameClock(clock, added))) return 'clockAlready';
  const day = storeDayOf(added.at);
  if (added.kind === 'in') {
    // Coming in after a clock out that no clock in explains, with none after it: the times are swapped.
    const own = workDays(clocks).get(day) ?? [];
    const out = own.find((clock) => clock.kind === 'out' && clock.at < added.at);
    return out !== undefined &&
      !own.some((clock) => (clock.kind === 'in' ? clock.at < out.at : clock.at > added.at))
      ? 'clockBeforeIn'
      : null;
  }
  const ins = clocks.filter((clock) => clock.kind === 'in');
  if (ins.some((clock) => closesShift(clock.at, added.at))) return null;
  return ins.some((clock) => storeDayOf(clock.at) === day) ? 'clockBeforeIn' : null;
}

/** The working day a clock is, or would be, part of beside the person's others. */
export function workDayOf(clocks: readonly ShiftClock[], asked: ShiftClock): string {
  const days = workDays([...clocks.filter((clock) => !sameClock(clock, asked)), asked]);
  return [...days].find(([, of]) => of.includes(asked))?.[0] ?? storeDayOf(asked.at);
}

/** The other clocks of the working day of the one asked about, oldest first. */
export function besideClock(
  clocks: readonly ShiftClock[],
  asked: ShiftClock,
): readonly ShiftClock[] {
  const others = clocks.filter((clock) => !sameClock(clock, asked));
  const day = [...workDays([...others, asked]).values()].find((of) => of.includes(asked)) ?? [];
  return day.filter((clock) => clock !== asked);
}

/** The same way in the same minute, which is all a typed clock says. */
function sameClock(a: ShiftClock, b: ShiftClock): boolean {
  return a.kind === b.kind && Math.floor(a.at / 60_000) === Math.floor(b.at / 60_000);
}

/**
 * When a clock said to be at a time of a working day was: going home in the small hours is the
 * night after that day's clock in.
 */
export function clockMoment(
  dayStart: number,
  minutes: number,
  kind: AttendanceKind,
  dayClocks: readonly ShiftClock[],
): number {
  const at = dayStart + minutes * 60_000;
  const next = at + 24 * HOUR_MS;
  return kind === 'out' &&
    minutes * 60_000 < NIGHT_END_MS &&
    dayClocks.some((clock) => clock.kind === 'in' && closesShift(clock.at, next)) &&
    !dayClocks.some((clock) => clock.kind === 'in' && closesShift(clock.at, at))
    ? next
    : at;
}

function byPerson<T extends { readonly userId: string }>(clocks: readonly T[]): readonly T[][] {
  const people = new Map<string, T[]>();
  for (const clock of clocks) {
    const own = people.get(clock.userId) ?? [];
    people.set(clock.userId, own);
    own.push(clock);
  }
  return [...people.values()];
}
