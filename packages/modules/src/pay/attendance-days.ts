// Who was at a store each day, worked out from its clocks and leave ("Absen"): the days as Absensi
// lists them and each person's month. The screens and Tanya AI (server) read the same. NODE-SAFE.
import { formatDay, formatDayInText, formatTime } from '@bolusi/i18n';
import {
  STORE_UTC_OFFSET_MS,
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  type StaffAway,
} from '@bolusi/schemas';

import {
  LEAVE_KINDS,
  lateMinutes,
  startTimeText,
  type LeaveHours,
  type LeaveKind,
} from './attendance.js';
import type { FarClock } from './attendance-flags.js';
import type { AttendanceRead, ClockRow, LeaveRow } from './attendance-queries.js';
import { tpay } from './i18n.js';
import { wasClosed } from '../repair/store-hours.js';
import { isDayOff, startFor } from './schedule.js';
import { shiftRunning, withWorkDay } from './shifts.js';

// ── one person's day ───────────────────────────────────────────────────────────────────────────

/** One person's clocks of one working day, which may end after midnight (shifts.ts). */
export interface PersonDay {
  readonly userId: string;
  readonly name: string;
  /** Their first clock in; null when the day has only a clock out. */
  readonly firstIn: ClockRow | null;
  /** Their last clock out after it; null while they are still in. */
  readonly lastOut: ClockRow | null;
  /** Whether their latest clock is a clock in. */
  readonly inNow: boolean;
  /** Minutes their first clock in came after the start time (0: on time, or no start time). */
  readonly late: number;
  /** Their clocks made far from the store's spot. */
  readonly far: readonly ClockRow[];
  /**
   * Their clocks the server flagged (far, or stamped long before they arrived) that are still to be
   * checked by whoever reads this: empty for someone who cannot check them, and for one's own.
   */
  readonly open: readonly FarClock[];
  /** Every clock of theirs that day, oldest first. */
  readonly clocks: readonly ClockRow[];
  /** Their leave on that day; null without one. */
  readonly leave: LeaveRow | null;
  /**
   * Whether that leave counts in the month: a day already begun that they would have worked, so not
   * their weekly day off nor a date the store is closed.
   */
  readonly leaveCounts: boolean;
  /**
   * Missing: the store was open (someone came in), the day is over, they had clocked here before,
   * and they neither clocked nor had leave. Nothing comes off pay for it.
   */
  readonly absent: boolean;
  /** Not here, but at work or on leave that day by another store's Absensi; null otherwise. */
  readonly elsewhere: ElsewhereDay | null;
  /** Their weekly day off, and they did not come: neither missing nor leave. */
  readonly dayOff: boolean;
  /** The day is over and their last clock was coming in: they forgot to clock out. */
  readonly unclosed: boolean;
}

/** A day someone of this store came in, or had leave, at another store of the business. */
export interface ElsewhereDay {
  readonly userId: string;
  readonly day: string;
  /** The other store's name. */
  readonly store: string;
  /** When they first came in there; null on a day of leave. */
  readonly inAt: number | null;
  readonly leave: LeaveKind | null;
}

/**
 * Those days as the server tells them (its identity/elsewhere-days.ts), and whose it looked up. A
 * device holds no other store's clocks, so without a connection it says nothing of these people.
 */
export interface ElsewhereDays {
  readonly userIds: readonly string[];
  readonly days: readonly ElsewhereDay[];
}

/** One store day of clocks, its people in the order they came in. */
export interface AttendanceDay {
  /** `2026-12-10`, store time. */
  readonly day: string;
  /** The day's first moment, store time. */
  readonly start: number;
  readonly people: readonly PersonDay[];
}

/** What a day is judged by: the store's start times and closed days, and each person's own week. */
type Rules = Pick<AttendanceRead, 'starts' | 'schedules' | 'hours'>;

/** How late a first clock in was, by the person's start time in force when it was made. */
function lateOf(firstIn: ClockRow | null, rules: Rules, leave: LeaveRow | null): number {
  if (firstIn === null) return 0;
  // Whoever comes in on a day the store is closed, or on their day off, helps out and is not late.
  const day = storeDayOf(firstIn.at);
  if (wasClosed(rules.hours, day) || isDayOff(rules.schedules, firstIn.userId, day)) return 0;
  const start = startFor(rules.starts, rules.schedules, rules.hours, firstIn.userId, firstIn.at);
  return start === null
    ? 0
    : lateMinutes(
        firstIn.at - onLeaveBefore(firstIn.at, start.startMinutes, leave) * 60_000,
        start,
      );
}

/** The minutes of an izin between their start time and when they came in, which are not late. */
function onLeaveBefore(at: number, startMinutes: number, leave: LeaveRow | null): number {
  const hours = leave?.hours ?? null;
  if (hours === null) return 0;
  const cameAt = Math.floor((at - storeDayBounds(at).start) / 60_000);
  return Math.max(0, Math.min(hours.to, cameAt) - Math.max(hours.from, startMinutes));
}

/** Their start time moved to the end of an izin that covers it; as it is for one later in the day. */
export function startAfterLeave<T extends { readonly startMinutes: number }>(
  start: T,
  leave: Pick<LeaveRow, 'hours'> | null,
): T {
  const hours = leave?.hours ?? null;
  return hours !== null && hours.from <= start.startMinutes && hours.to > start.startMinutes
    ? { ...start, startMinutes: hours.to }
    : start;
}

/** Whether they had come in at another store before they first did here. */
function cameFrom(elsewhere: ElsewhereDay | null, firstIn: ClockRow | null): boolean {
  return firstIn !== null && (elsewhere?.inAt ?? firstIn.at) < firstIn.at;
}

function personDay(
  userId: string,
  name: string,
  clocks: readonly ClockRow[],
  rules: Rules,
  open: ReadonlyMap<string, FarClock>,
  leave: LeaveRow | null,
  leaveCounts: boolean,
  /** The day is over: whoever is still in went home without clocking out. */
  over: boolean,
  elsewhere: ElsewhereDay | null,
): PersonDay {
  const firstIn = clocks.find((clock) => clock.kind === 'in') ?? null;
  const last = clocks[clocks.length - 1];
  const lastOut = last?.kind === 'out' && (firstIn === null || last.at >= firstIn.at) ? last : null;
  return {
    userId,
    name,
    firstIn,
    lastOut,
    inNow: !over && last?.kind === 'in',
    // Whoever comes in on a day they have leave is not late; after an izin of some hours they may be.
    // Nor is whoever came from another store: that one judges when their day began.
    late:
      (leave === null || leave.hours !== null) && !cameFrom(elsewhere, firstIn)
        ? lateOf(firstIn, rules, leave)
        : 0,
    far: clocks.filter((clock) => clock.distance?.far === true),
    open: clocks.flatMap((clock) => {
      const flag = open.get(clock.id);
      return flag === undefined ? [] : [flag];
    }),
    clocks,
    leave,
    leaveCounts,
    absent: false,
    elsewhere: null,
    dayOff: false,
    unclosed: over && last?.kind === 'in',
  };
}

/**
 * Someone away on a day: on leave, on their day off, or missing. An izin of some hours leaves the
 * rest of the day to come in: whoever never did (`missed`) is missing all the same.
 */
function awayDay(
  userId: string,
  name: string,
  leave: LeaveRow | null,
  {
    dayOff = false,
    leaveCounts = false,
    missed,
    elsewhere = null,
  }: {
    readonly dayOff?: boolean;
    readonly leaveCounts?: boolean;
    readonly missed?: boolean;
    readonly elsewhere?: ElsewhereDay | null;
  } = {},
): PersonDay {
  return {
    userId,
    name,
    firstIn: null,
    lastOut: null,
    inNow: false,
    late: 0,
    far: [],
    open: [],
    clocks: [],
    leave,
    leaveCounts,
    absent: missed ?? (leave === null && !dayOff && elsewhere === null),
    elsewhere,
    dayOff,
    unclosed: false,
  };
}

/**
 * The month a list covers, and who is expected to come: the store's staff (without its owners), with
 * whoever left (`everExpected`), and today's store day, before which a day is over.
 */
export interface AttendanceMonth {
  readonly firstDay: string;
  readonly lastDay: string;
  readonly today: string;
  /** The moment it is read at: in the small hours whoever is still at work has not forgotten. */
  readonly now?: number;
  readonly staff: readonly ExpectedPerson[];
  /** What another store's Absensi has of them; null while it cannot be asked. */
  readonly elsewhere?: ElsewhereDays | null;
}

/** Someone expected to come, and when they were not. */
export interface ExpectedPerson {
  readonly id: string;
  readonly name: string;
  /** When they did not work at this store. */
  readonly away?: readonly StaffAway[] | undefined;
  /** When nothing is asked of them here, as they worked at another store too. */
  readonly excused?: readonly StaffAway[] | undefined;
}

/**
 * Everyone whose days a list judges: the staff now, and whoever left, up to when they did. Someone
 * gone with no leaving known is not judged.
 */
export function everExpected(
  staff: readonly ExpectedPerson[],
  former: readonly ExpectedPerson[],
): readonly ExpectedPerson[] {
  return [...staff, ...former.filter(({ away = [] }) => away.some(({ to }) => to === null))];
}

/**
 * Whether they may have been at work in another store on `day`, or had left this one. Where the
 * other stores' days are known (`known`), only having left counts.
 */
function maybeElsewhere(
  { away = [], excused = [] }: ExpectedPerson,
  day: string,
  known: boolean,
): boolean {
  return [...away, ...(known ? [] : excused)].some(
    ({ from, to }) => day >= storeDayOf(from) && (to === null || day <= storeDayOf(to)),
  );
}

/** Whether they did not work here all of `day`: leave recorded for it earlier says nothing. */
function gone({ away = [] }: ExpectedPerson, day: string): boolean {
  return away.some(
    ({ from, to }) => day > storeDayOf(from) && (to === null || day < storeDayOf(to)),
  );
}

/** The leave standing for someone on a day: the one recorded last, where two cover it. */
function leaveOn(leaves: readonly LeaveRow[], userId: string, day: string): LeaveRow | null {
  let found: LeaveRow | null = null;
  for (const leave of leaves) {
    if (leave.userId !== userId || leave.fromDay > day || leave.toDay < day) continue;
    if (found === null || leave.createdAt >= found.createdAt) found = leave;
  }
  return found;
}

/**
 * The clocks read, by store day (newest first) and person (first in first), with the flags still to
 * be checked among them. With the month, each day also lists who was away: on leave, or missing on a
 * day the store was open; and days with only leave are listed too.
 */
export function attendanceDays(
  read: AttendanceRead,
  nameOf: (userId: string) => string | null,
  flags: readonly FarClock[] = [],
  month: AttendanceMonth | null = null,
): readonly AttendanceDay[] {
  const open = new Map(flags.map((flag) => [flag.clock.id, flag]));
  const byDay = new Map<string, Map<string, ClockRow[]>>();
  for (const { clock, day } of withWorkDay(read.clocks)) {
    const people = byDay.get(day) ?? new Map<string, ClockRow[]>();
    byDay.set(day, people);
    const clocks = people.get(clock.userId) ?? [];
    people.set(clock.userId, clocks);
    clocks.push(clock);
  }
  // Without a month nobody is listed for being away; leave still says who came in late.
  const leaves = month === null ? [] : read.leaves;
  const days = new Set(byDay.keys());
  if (month !== null) {
    for (const leave of leaves) {
      const from = leave.fromDay < month.firstDay ? month.firstDay : leave.fromDay;
      const to = leave.toDay > month.lastDay ? month.lastDay : leave.toDay;
      for (let day = from; day <= to; day = addStoreDays(day, 1)) days.add(day);
    }
  }
  const firstClock = new Map(read.firstClocks.map((first) => [first.userId, first.at]));
  const known = new Set(month?.elsewhere?.userIds ?? []);
  const others = new Map(
    (month?.elsewhere?.days ?? []).map((one) => [`${one.userId}|${one.day}`, one]),
  );
  const elsewhereOn = (userId: string, day: string): ElsewhereDay | null =>
    others.get(`${userId}|${day}`) ?? null;
  const expected = new Map((month?.staff ?? []).map((person) => [person.id, person]));
  const named = (userId: string, fallback: string | null | undefined): string =>
    nameOf(userId) ?? fallback ?? tpay('pay.attendance.someone');
  return [...days]
    .sort((a, b) => b.localeCompare(a))
    .map((day) => {
      const clocked = byDay.get(day) ?? new Map<string, ClockRow[]>();
      const leaveCounts = (userId: string): boolean =>
        month !== null &&
        day <= month.today &&
        !isDayOff(read.schedules, userId, day) &&
        !wasClosed(read.hours, day);
      const people = [...clocked.entries()]
        .map(([userId, clocks]) =>
          personDay(
            userId,
            named(userId, clocks[0]?.name),
            clocks,
            read,
            open,
            leaveOn(read.leaves, userId, day),
            leaveCounts(userId),
            month !== null &&
              day < month.today &&
              !(month.now !== undefined && shiftRunning(clocks.at(-1)!, month.now, day)),
            elsewhereOn(userId, day),
          ),
        )
        .sort((a, b) => (a.clocks[0]?.at ?? 0) - (b.clocks[0]?.at ?? 0));
      const here = new Set(clocked.keys());
      const away: PersonDay[] = [];
      // Missing only on a day that is over and that the store was open, which a clock in says and a
      // clock out alone does not, for someone who had started clocking here before it.
      const opened = [...clocked.values()].flat().some((clock) => clock.kind === 'in');
      const judged =
        month !== null && opened && day < month.today && !wasClosed(read.hours, day)
          ? month.staff.filter((person) => {
              const first = firstClock.get(person.id);
              return (
                first !== undefined &&
                storeDayOf(first) < day &&
                !maybeElsewhere(person, day, known.has(person.id))
              );
            })
          : [];
      const missed = (userId: string): boolean =>
        judged.some((person) => person.id === userId) &&
        !isDayOff(read.schedules, userId, day) &&
        elsewhereOn(userId, day) === null;
      for (const leave of leaves) {
        if (here.has(leave.userId) || leave.fromDay > day || leave.toDay < day) continue;
        const person = expected.get(leave.userId);
        if (person !== undefined && gone(person, day)) continue;
        here.add(leave.userId);
        const last = leaveOn(leaves, leave.userId, day);
        away.push(
          awayDay(leave.userId, named(leave.userId, null), last, {
            leaveCounts: leaveCounts(leave.userId),
            missed: last !== null && last.hours !== null && missed(leave.userId),
          }),
        );
      }
      for (const person of judged) {
        if (here.has(person.id)) continue;
        away.push(
          awayDay(person.id, person.name, null, {
            elsewhere: elsewhereOn(person.id, day),
            dayOff:
              elsewhereOn(person.id, day) === null && isDayOff(read.schedules, person.id, day),
          }),
        );
      }
      away.sort(
        (a, b) =>
          Number(a.absent) - Number(b.absent) ||
          Number(a.dayOff) - Number(b.dayOff) ||
          a.name.localeCompare(b.name, 'id'),
      );
      return {
        day,
        start: Date.parse(`${day}T00:00:00Z`) - STORE_UTC_OFFSET_MS,
        people: [...people, ...away],
      };
    })
    .filter((day) => day.people.length > 0);
}

/**
 * Each person's month: how often they came late and for how long in all, the days they were missing,
 * and their days of each kind of leave that they would have worked. Those with most to look at first.
 */
export interface LateTally {
  readonly userId: string;
  readonly name: string;
  readonly times: number;
  readonly minutes: number;
  readonly absent: number;
  /** Days of each kind; an izin of some hours is no day of leave. */
  readonly leave: Readonly<Record<LeaveKind, number>>;
  /** How often they had an izin of some hours. */
  readonly partDays: number;
}

const NO_LEAVE: Readonly<Record<LeaveKind, number>> = { cuti: 0, izin: 0, sakit: 0, libur: 0 };

export function lateTallies(days: readonly AttendanceDay[]): readonly LateTally[] {
  const tallies = new Map<string, LateTally>();
  for (const day of days) {
    for (const person of day.people) {
      const leave = person.leaveCounts ? person.leave : null;
      if (person.late === 0 && !person.absent && leave === null) continue;
      const tally = tallies.get(person.userId) ?? {
        userId: person.userId,
        name: person.name,
        times: 0,
        minutes: 0,
        absent: 0,
        leave: NO_LEAVE,
        partDays: 0,
      };
      tallies.set(person.userId, {
        ...tally,
        times: tally.times + (person.late > 0 ? 1 : 0),
        minutes: tally.minutes + person.late,
        absent: tally.absent + (person.absent ? 1 : 0),
        partDays: tally.partDays + (leave !== null && leave.hours !== null ? 1 : 0),
        leave:
          leave === null || leave.hours !== null
            ? tally.leave
            : { ...tally.leave, [leave.kind]: tally.leave[leave.kind] + 1 },
      });
    }
  }
  return [...tallies.values()].sort(
    (a, b) =>
      b.absent - a.absent ||
      b.times - a.times ||
      b.minutes - a.minutes ||
      a.name.localeCompare(b.name, 'id'),
  );
}

/** The minutes between each coming in and going home of one day; a clock in left open counts none. */
export function workedMinutes(clocks: readonly ClockRow[]): number {
  let from: number | null = null;
  let worked = 0;
  for (const { kind, at } of clocks) {
    if (kind === 'in') from ??= at;
    else if (from !== null) {
      worked += at - from;
      from = null;
    }
  }
  return Math.floor(worked / 60_000);
}

/** One person's hours in a month. */
export interface WorkTally {
  readonly userId: string;
  readonly name: string;
  /** The days they clocked here. */
  readonly days: number;
  readonly minutes: number;
  /** Days they forgot to clock out, whose last hours are not in it. */
  readonly unclosed: number;
}

/** Everyone who clocked in these days, by name. */
export function workTallies(days: readonly AttendanceDay[]): readonly WorkTally[] {
  const tallies = new Map<string, WorkTally>();
  for (const person of days.flatMap((day) => day.people)) {
    if (person.clocks.length === 0) continue;
    const { userId, name } = person;
    const tally = tallies.get(userId) ?? { userId, name, days: 0, minutes: 0, unclosed: 0 };
    tallies.set(userId, {
      ...tally,
      days: tally.days + 1,
      minutes: tally.minutes + workedMinutes(person.clocks),
      unclosed: tally.unclosed + (person.unclosed ? 1 : 0),
    });
  }
  return [...tallies.values()].sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

// ── in words ───────────────────────────────────────────────────────────────────────────────────

/** "Masuk 08.05 · Pulang 17.02", or what there is of it. */
export function clockTimes(person: PersonDay): string {
  const parts = [
    ...(person.firstIn === null
      ? []
      : [tpay('pay.clock.inAt', { time: formatTime(person.firstIn.at) })]),
    ...(person.lastOut === null
      ? []
      : [tpay('pay.clock.outAt', { time: formatTime(person.lastOut.at) })]),
  ];
  return parts.map((part) => part.replace(' ', ' ')).join(' · ');
}

/** "25 menit", or "4 jam 1 menit" from an hour on. */
export function durationText(minutes: number): string {
  if (minutes < 60) return tpay('pay.attendance.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? tpay('pay.attendance.hours', { hours })
    : tpay('pay.attendance.hoursMinutes', { hours, minutes: rest });
}

/** "22 hari", and "2 hari lupa absen pulang" for the days whose hours are not whole. */
export function workNotes({ days, unclosed }: WorkTally): readonly string[] {
  return [
    tpay('pay.leave.daysCount', { count: days }),
    ...(unclosed > 0 ? [tpay('pay.attendance.hoursUnclosed', { count: unclosed })] : []),
  ];
}

/** "Terlambat 25 menit". */
export function lateText(minutes: number): string {
  return tpay('pay.clock.late', { duration: durationText(minutes) });
}

/**
 * A person's month in lines: "Terlambat 3 kali, 1 jam 5 menit", "Tidak masuk 1 hari", then each kind
 * of leave they had ("Sakit 2 hari · Cuti 1 hari").
 */
export function tallyLines(
  tally: LateTally,
): readonly { readonly text: string; readonly warns: boolean }[] {
  const leave = LEAVE_KINDS.filter((kind) => tally.leave[kind] > 0).map((kind) =>
    tpay('pay.attendance.tallyLeave', { kind: leaveKindText(kind), count: tally.leave[kind] }),
  );
  if (tally.partDays > 0) {
    leave.push(tpay('pay.attendance.tallyPart', { count: tally.partDays }));
  }
  return [
    ...(tally.times > 0
      ? [
          {
            text: tpay('pay.attendance.tallyLate', {
              count: tally.times,
              duration: durationText(tally.minutes),
            }),
            warns: true,
          },
        ]
      : []),
    ...(tally.absent > 0
      ? [{ text: tpay('pay.attendance.tallyAbsent', { count: tally.absent }), warns: true }]
      : []),
    ...(leave.length > 0 ? [{ text: leave.join(' · '), warns: false }] : []),
  ];
}

/** "Masuk di Toko Sanggeng", or "Sakit, dicatat di Toko Sanggeng". */
export function elsewhereText({ store, leave }: ElsewhereDay): string {
  return leave === null
    ? tpay('pay.attendance.elsewhere', { store })
    : tpay('pay.attendance.elsewhereLeave', { kind: leaveKindText(leave), store });
}

/** "Sakit". */
export function leaveKindText(kind: LeaveKind): string {
  return tpay(`pay.leave.kind.${kind}`);
}

/** "14/12/2026", or "14/12/2026 sampai 16/12/2026" for more than one day. */
export function leaveDaysText(leave: { readonly fromDay: string; readonly toDay: string }): string {
  const at = (day: string): number => Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
  return leave.fromDay === leave.toDay
    ? formatDay(at(leave.fromDay))
    : tpay('pay.attendance.leaveDays', {
        from: formatDay(at(leave.fromDay)),
        to: formatDayInText(at(leave.toDay)),
      });
}

/** "08.00 sampai 10.00". */
export function hoursText(hours: LeaveHours): string {
  return tpay('pay.attendance.leaveDays', {
    from: startTimeText(hours.from),
    to: startTimeText(hours.to),
  });
}
