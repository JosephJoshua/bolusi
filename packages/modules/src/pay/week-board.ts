// "Jadwal": the whole store's week, each person's seven days beside each other, and for each day
// whether someone is there for the repairs and someone for the sales. NODE-SAFE.
import { addStoreDays, storeDayBounds, type OpenHours } from '@bolusi/schemas';

import { REPAIR_PERMISSION } from '../repair/constants.js';
import { hoursOn, wasClosed } from '../repair/store-hours.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import type { AttendanceRead, LeaveRow } from './attendance-queries.js';
import type { LeaveHours as DayHours } from './attendance.js';
import { dayChange, endOf, startFor, weekdayIndex, workOn } from './schedule.js';
import { awayOn } from './work-days.js';

/** A store's two sides, each in the hands of its own people. */
export const DAY_SIDES = ['repair', 'sales'] as const;
export type DaySide = (typeof DAY_SIDES)[number];

const SIDE_PERMISSION: Readonly<Record<DaySide, string>> = {
  repair: REPAIR_PERMISSION.work,
  sales: SALES_PERMISSION.sell,
};

/** Which sides someone can look after, by what they may do here. */
export function sidesOf(holds: (permission: string) => boolean): readonly DaySide[] {
  return DAY_SIDES.filter((side) => holds(SIDE_PERMISSION[side]));
}

/** Someone of the store, as the roster gives them. */
interface WeekPerson {
  readonly id: string;
  readonly name: string;
  /** When they were not with this store. */
  readonly away?: Parameters<typeof awayOn>[0] | undefined;
}

/** One person's store day as planned. */
export interface WeekCell {
  readonly day: string;
  /** `none`: the store is closed, or they were not with it yet. */
  readonly state: 'works' | 'off' | 'leave' | 'none';
  /** When they start; null off work, and where no start time is set. */
  readonly startMinutes: number | null;
  /** When they go home, in a store that works in shifts. */
  readonly endMinutes: number | null;
  /** Leave that day: all of it (`leave`), or some hours of a day they work. */
  readonly leave: LeaveRow | null;
  /** Set for this date alone. */
  readonly changed: boolean;
}

export interface WeekRow {
  readonly person: WeekPerson;
  readonly sides: readonly DaySide[];
  /** Monday first. */
  readonly cells: readonly WeekCell[];
}

export interface WeekDay {
  readonly day: string;
  readonly closed: boolean;
  /** How many people each side has; only the sides someone here looks after. */
  readonly present: Readonly<Partial<Record<DaySide, number>>>;
  /** The hours a side with people that day still has nobody, between shifts or during an izin. */
  readonly gaps: Readonly<Partial<Record<DaySide, readonly DayHours[]>>>;
}

export interface WeekBoard {
  readonly days: readonly WeekDay[];
  readonly rows: readonly WeekRow[];
  readonly sides: readonly DaySide[];
}

/** The Monday of a store day's week. */
export const mondayOf = (day: string): string => addStoreDays(day, -weekdayIndex(day));

type Rules = Pick<AttendanceRead, 'starts' | 'schedules' | 'hours' | 'leaves'>;

function cellOf(
  { starts, schedules, hours, leaves }: Rules,
  person: WeekPerson,
  day: string,
): WeekCell {
  const at = storeDayBounds(Date.parse(`${day}T00:00:00Z`)).end - 1;
  const leave =
    leaves.find((one) => one.userId === person.id && one.fromDay <= day && day <= one.toDay) ??
    null;
  const cell = {
    day,
    startMinutes: null,
    endMinutes: null,
    leave,
    changed: dayChange(schedules, person.id, day) !== undefined,
  };
  if (wasClosed(hours, day) || awayOn(person.away ?? [], day)) return { ...cell, state: 'none' };
  if (leave !== null && leave.hours === null) return { ...cell, state: 'leave' };
  const work = workOn(schedules, person.id, day);
  if (work === 'off') return { ...cell, state: 'off' };
  const start = startFor(starts, schedules, hours, person.id, at);
  // Like the start, by what was set by then: a shift set later was nobody's before.
  const then = workOn(
    schedules.filter((set) => set.from <= at),
    person.id,
    day,
  );
  return {
    ...cell,
    state: 'works',
    startMinutes: start?.startMinutes ?? null,
    endMinutes: endOf(then),
  };
}

/** What is left of some hours without the ones given. */
const without = (hours: readonly DayHours[], { from, to }: DayHours): readonly DayHours[] =>
  hours.flatMap((one) =>
    [
      { from: one.from, to: Math.min(one.to, from) },
      { from: Math.max(one.from, to), to: one.to },
    ].filter((part) => part.from < part.to),
  );

/**
 * The hours of a day with nobody of these who work it. Where nobody's end is set they stay until
 * the store closes, and the day starts with the first of them; with shifts it runs from opening to
 * closing. Empty where a start is not known.
 */
export function gapsOf(cells: readonly WeekCell[], open: OpenHours): readonly DayHours[] {
  const works = cells.flatMap(({ state, startMinutes, endMinutes, leave }) =>
    state === 'works' ? [{ startMinutes, endMinutes, izin: leave?.hours ?? null }] : [],
  );
  const shifts = works.some((one) => one.endMinutes !== null);
  const starts = works.map((one) => one.startMinutes ?? (shifts ? open.open : null));
  if (works.length === 0 || starts.some((start) => start === null)) return [];
  const first = Math.min(...starts.map((start) => start ?? open.open));
  const day = { from: shifts ? Math.min(open.open, first) : first, to: open.close };
  return works.reduce<readonly DayHours[]>(
    (left, { endMinutes, izin }, index) => {
      const shift = { from: starts[index] ?? day.from, to: endMinutes ?? open.close };
      // The store's start moved past their end: not a shift anyone works.
      if (shift.to <= shift.from) return left;
      return (izin === null ? [shift] : without([shift], izin)).reduce(without, left);
    },
    [day],
  );
}

/** Repairs first, then sales, then whoever does both, then the others; by name within each. */
function sideOrder(sides: readonly DaySide[]): number {
  return sides.length === 2 ? 2 : sides[0] === 'repair' ? 0 : sides[0] === 'sales' ? 1 : 3;
}

/** The week from `monday`, as planned. */
export function weekBoard(
  rules: Rules,
  monday: string,
  people: readonly { readonly person: WeekPerson; readonly sides: readonly DaySide[] }[],
): WeekBoard {
  const days = Array.from({ length: 7 }, (_, index) => addStoreDays(monday, index));
  const rows = people
    .map(({ person, sides }) => ({
      person,
      sides,
      cells: days.map((day) => cellOf(rules, person, day)),
    }))
    .sort(
      (a, b) =>
        sideOrder(a.sides) - sideOrder(b.sides) || a.person.name.localeCompare(b.person.name, 'id'),
    );
  const sides = DAY_SIDES.filter((side) => rows.some((row) => row.sides.includes(side)));
  const cellsOf = (side: DaySide, index: number): readonly WeekCell[] =>
    rows.flatMap((row) => (row.sides.includes(side) ? [row.cells[index]!] : []));
  return {
    rows,
    sides,
    days: days.map((day, index) => ({
      day,
      closed: wasClosed(rules.hours, day),
      present: Object.fromEntries(
        sides.map((side) => [
          side,
          cellsOf(side, index).filter((cell) => cell.state === 'works').length,
        ]),
      ),
      gaps: Object.fromEntries(
        sides.map((side) => {
          const open = hoursOn(rules.hours, day);
          return [side, open === null ? [] : gapsOf(cellsOf(side, index), open)];
        }),
      ),
    })),
  };
}
