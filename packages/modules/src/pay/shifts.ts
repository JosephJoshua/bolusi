// Which working day each clock belongs to. A shift may run past midnight: going home in the small
// hours closes the day that was started before it, and coming back in them after going home that
// evening is still that day, for the screens, the rules and Tanya AI alike.
// NODE-SAFE.
import { addStoreDays, storeDayBounds, storeDayOf } from '@bolusi/schemas';

import type { AttendanceKind } from './attendance.js';

const HOUR_MS = 3_600_000;

/** Until 04.00 store time, going home closes the day before. */
export const NIGHT_END_MS = 4 * HOUR_MS;

/** Until 06.00 store time, whoever came back after midnight goes home from the day before. */
const BACK_END_MS = 6 * HOUR_MS;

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
  return stillOn(storeDayOf(inAt), inAt, outAt);
}

/** Whether a moment after the clock at `from`, which is of the working day `day`, is still that day. */
function stillOn(day: string, from: number, at: number): boolean {
  if (at <= from) return false;
  return (
    storeDayOf(at) === day ||
    (inNight(at) && storeDayOf(at) === addStoreDays(day, 1) && at - from < SHIFT_MAX_MS)
  );
}

/**
 * Whether going home at `outAt` ends the working day of the clock in before it. Whoever came back
 * after midnight still ends that day until 06.00: later, they forgot, and the day begins anew.
 */
function goesHomeFrom(day: string, inAt: number, outAt: number): boolean {
  const cameBack = storeDayOf(inAt) > day && storeDayOf(inAt) === storeDayOf(outAt);
  return (
    stillOn(day, inAt, outAt) ||
    (cameBack && outAt > inAt && outAt - storeDayBounds(outAt).start < BACK_END_MS)
  );
}

/** One person's clocks by working day, oldest day and clock first. */
export function workDays<T extends ShiftClock>(
  clocks: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const days = new Map<string, T[]>();
  type Dated = ShiftClock & { readonly day: string };
  let last: Dated | null = null;
  let lastIn: Dated | null = null;
  for (const clock of [...clocks].sort((a, b) => a.at - b.at)) {
    // Going home belongs with the clock in before it, coming back with the going home before it.
    const before: Dated | null = clock.kind === 'out' ? lastIn : last?.kind === 'out' ? last : null;
    const day: string =
      before !== null &&
      (clock.kind === 'out' ? goesHomeFrom : stillOn)(before.day, before.at, clock.at)
        ? before.day
        : storeDayOf(clock.at);
    last = { kind: clock.kind, at: clock.at, day };
    if (clock.kind === 'in') lastIn = last;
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
 * the early morning after (`shiftRange`).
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
  return { from: from - 24 * HOUR_MS, to: to + BACK_END_MS };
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
      if (now !== undefined) return now;
      const before = days.get(yesterday) ?? [];
      const last = before.at(-1);
      return last !== undefined &&
        ((inNight(at) && last.at >= start) || shiftRunning(last, at, yesterday))
        ? before
        : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** Whether someone whose last clock this is, of the working day `day`, is still at work at `at`. */
export function shiftRunning(last: ShiftClock, at: number, day = storeDayOf(last.at)): boolean {
  return last.kind === 'in' && (last.at === at || goesHomeFrom(day, last.at, at));
}

/** One person's working days that began before today and were never closed, oldest first. */
export function openDays(clocks: readonly ShiftClock[], at: number): readonly number[] {
  const today = storeDayOf(at);
  return [...workDays(clocks)].flatMap(([day, of]) => {
    const last = of.at(-1);
    return day < today && last?.kind === 'in' && !shiftRunning(last, at, day) ? [last.at] : [];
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
  const ins = [...workDays(clocks)].flatMap(([of, own]) =>
    own.filter((clock) => clock.kind === 'in').map((clock) => ({ of, at: clock.at })),
  );
  if (ins.some((clock) => goesHomeFrom(clock.of, clock.at, added.at))) return null;
  return ins.some((clock) => clock.of === day) ? 'clockBeforeIn' : null;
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
 * When a clock said to be at a time of a day was, by the person's clocks around it: going home in
 * the small hours is the night after that day's clock in, unless that night is still to come or it
 * is the day before that was left open.
 */
export function clockMoment(
  dayStart: number,
  minutes: number,
  kind: AttendanceKind,
  clocks: readonly ShiftClock[],
  now: number,
): number {
  const at = dayStart + minutes * 60_000;
  const next = at + 24 * HOUR_MS;
  if (kind === 'in' || !inNight(at) || next > now) return at;
  const day = storeDayOf(dayStart);
  const closes = (out: number): boolean =>
    clocks.some(
      (clock) => clock.kind === 'in' && storeDayOf(clock.at) === day && closesShift(clock.at, out),
    );
  const leftOpen = (out: number): boolean => {
    const last = clocks.filter((clock) => clock.at < out).at(-1);
    return last?.kind === 'in' && closesShift(last.at, out);
  };
  return closes(next) && !closes(at) && (leftOpen(next) || !leftOpen(at)) ? next : at;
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
