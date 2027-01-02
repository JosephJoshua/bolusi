// Attendance in the browser preview and the PC demo: this month's clocks at the store, with someone
// often late and one clock out made far from the store, so the late list, the day table and Perlu
// dicek show what an owner sees. The same figures as the module's: distance and late on read.
import { DomainError } from '@bolusi/core';
import { STORE_UTC_OFFSET_MS, storeDayBounds, storeDayOf, type MediaRef } from '@bolusi/schemas';

import {
  LATE_GRACE_MINUTES,
  clockDistanceThen,
  spotOf,
  correctableAt,
  leaveLastDay,
  type AttendanceKind,
  type ClockPlace,
  type LeaveKind,
  type Spot,
  type SpotSet,
} from './attendance.js';
import type { ElsewhereDay, ElsewhereDays } from './attendance-days.js';
import type {
  AttendanceRead,
  AttendanceSetting,
  ClockRow,
  LeaveRow,
  StartTimeSet,
} from './attendance-queries.js';
import { PAY_PERMISSION } from './constants.js';
import { PAY_REFUSALS } from './rules.js';
import { NO_HOURS_SET, type StoreHoursRecord } from '../repair/store-hours.js';
import type { WorkRules } from './work-days.js';
import { STORE_WEEK, type DayWork, type ScheduleSet, type WorkWeek } from './schedule.js';
import { clockProblem, clocksNow, clocksWithin, openDays, shiftRange } from './shifts.js';

/** The demo's clock out made far from the store, which its Perlu dicek flags. */
export const DEMO_FAR_CLOCK_ID = 'att-far';
/** Yesterday Siti's phone said 07.58 for her clock in; it reached the server at 09.06. */
export const DEMO_TIME_OFF_CLOCK_ID = 'att-time-off';
/** When that clock reached the server: 09.06 on the store's last open day. */
export function demoTimeOffReached(now: number): number {
  return openDayBefore(storeDayBounds(now).start, 1) + (9 * 60 + 6) * MINUTE;
}
/** When Siti went home that day, as she asks to have it added: 17.10. */
export function demoForgottenOut(now: number): number {
  return openDayBefore(storeDayBounds(now).start, 1) + (17 * 60 + 10) * MINUTE;
}

const DAY = 86_400_000;
const MINUTE = 60_000;

/** The start of the day the store was open `back` open days before `from` (it shuts on Sundays). */
function openDayBefore(from: number, back: number): number {
  let day = from;
  for (let left = back; left > 0;) {
    day -= DAY;
    if (new Date(day + STORE_UTC_OFFSET_MS).getUTCDay() !== 0) left -= 1;
  }
  return day;
}

/** Toko Sorong Kota's spot in the demo. */
const STORE_SPOT: Spot = { latE6: -876_512, lngE6: 131_254_190 };

interface DemoClock {
  readonly id: string;
  readonly userId: string;
  readonly kind: AttendanceKind;
  readonly at: number;
  readonly photo: MediaRef | null;
  readonly place: ClockPlace | null;
}

/** Each person's usual day: when they come (minutes after 08.00, store time), and when they go. */
const HABITS: readonly { userId: string; came: readonly number[]; left: number }[] = [
  { userId: 'u-siti', came: [-8, -5, -10, 2, -6], left: 17 * 60 },
  { userId: 'u-budi', came: [4, 25, 8, 17, 40], left: 17 * 60 + 15 },
  { userId: 'u-yosua', came: [-2, 6, 14, -4, 3], left: 16 * 60 + 50 },
  { userId: 'u-maria', came: [-15, -12, -20, -10, -14], left: 18 * 60 },
];

export function demoAttendance(options: {
  readonly now: number;
  readonly actor: () => { readonly userId: string; readonly permissions: readonly string[] };
  readonly notify: () => void;
  readonly storeHours?: (() => StoreHoursRecord) | undefined;
  readonly worksHere?: ((userId: string) => boolean) | undefined;
  readonly nameOf?: ((userId: string) => string | null) | undefined;
  /** Whoever has not clocked in today. */
  readonly notInYet?: readonly string[] | undefined;
  /** Latihan: Siti clocked out yesterday, so no lesson opens on a clock out to add. */
  readonly practising?: boolean | undefined;
}) {
  const { now, actor, notify, storeHours, worksHere, notInYet = ['u-siti', 'u-yosua'] } = options;
  let photos = 0;
  const photoOf = (userId: string, at: number): MediaRef => {
    photos += 1;
    const hex = (0xa77e00 + photos).toString(16).padStart(12, '0');
    return {
      mediaId: `01920000-0000-7000-8000-${hex}`,
      sha256: hex.padStart(64, 'c'),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 90_000,
      capturedAt: at,
      location: null,
      userId,
      deviceId: 'd-demo',
    };
  };
  const near = (n: number): ClockPlace => ({
    spot: { latE6: STORE_SPOT.latE6 + (n % 7) * 40, lngE6: STORE_SPOT.lngE6 - (n % 5) * 30 },
    accuracyMeters: 12 + (n % 4) * 6,
  });
  let setting: AttendanceSetting = {
    startMinutes: 8 * 60,
    graceMinutes: LATE_GRACE_MINUTES,
    spot: STORE_SPOT,
  };
  // Set long before the demo's month, so every demo day is judged by it.
  const spots: SpotSet[] = [{ from: 0, spot: setting.spot }];
  const starts: StartTimeSet[] = [
    { from: 0, startMinutes: setting.startMinutes, graceMinutes: setting.graceMinutes },
  ];
  const clocks: DemoClock[] = [];
  const today = storeDayBounds(now).start;
  const monthStart =
    Date.UTC(
      new Date(today + STORE_UTC_OFFSET_MS).getUTCFullYear(),
      new Date(today + STORE_UTC_OFFSET_MS).getUTCMonth(),
      1,
    ) - STORE_UTC_OFFSET_MS;
  let n = 0;
  let ticks = 0;
  // Budi was sick two days last week, with leave recorded; Maria did not come three days ago and
  // nobody recorded why, so Absensi counts her missing.
  // Days the store opened (it shuts on Sundays), counted back from today.
  // "Yesterday" in the demo is the last day the store was open: on a Monday, Saturday.
  const lastOpen = openDayBefore(today, 1);
  const missedDay = openDayBefore(today, 3);
  const sickFrom = openDayBefore(missedDay, 3);
  // Siti works at two stores, and was at the other one the open day before the last.
  const elsewhereDay = openDayBefore(today, 2);
  const elsewhere: ElsewhereDay | null =
    options.practising === true || elsewhereDay < monthStart
      ? null
      : {
          userId: 'u-siti',
          day: storeDayOf(elsewhereDay),
          store: 'Toko Sanggeng',
          inAt: elsewhereDay + (7 * 60 + 55) * MINUTE,
          leave: null,
        };
  const away = (userId: string, day: number): boolean =>
    (userId === elsewhere?.userId && day === elsewhereDay) ||
    (userId === 'u-budi' && day >= sickFrom && day <= sickFrom + DAY) ||
    (userId === 'u-maria' && day === missedDay);
  const leaves: LeaveRow[] = [
    {
      id: 'leave-budi',
      userId: 'u-budi',
      kind: 'sakit',
      fromDay: storeDayOf(sickFrom),
      toDay: storeDayOf(sickFrom + DAY),
      hours: null,
      note: 'Demam, ada surat dokter',
      createdBy: 'u-andi',
      createdAt: sickFrom + 9 * 60 * MINUTE,
    },
  ];
  for (let day = monthStart; day <= today; day += DAY) {
    // Sundays the store opens late with fewer people; the demo leaves them out.
    if (new Date(day + STORE_UTC_OFFSET_MS).getUTCDay() === 0) continue;
    const isToday = day === today;
    for (const habit of HABITS) {
      n += 1;
      if (away(habit.userId, day)) continue;
      // Today only the early ones are in yet (the counter clocks in in the demo), and nobody has
      // gone home.
      const came = day + 8 * 60 * MINUTE + (habit.came[n % habit.came.length] ?? 0) * MINUTE;
      if (isToday && (came > now || notInYet.includes(habit.userId))) {
        continue;
      }
      // Yesterday Siti's clock in was stamped by a phone set back (below).
      if (day !== lastOpen || habit.userId !== 'u-siti') {
        clocks.push({
          id: `att-${String(n)}-in`,
          userId: habit.userId,
          kind: 'in',
          at: came,
          photo: photoOf(habit.userId, came),
          place: near(n),
        });
      }
      const left = day + habit.left * MINUTE + (n % 9) * MINUTE;
      // Yesterday Yosua clocked out from home (below).
      // Siti went home yesterday without clocking out, so her Absen asks when.
      const forgot = options.practising !== true && day === lastOpen && habit.userId === 'u-siti';
      if (isToday || left > now || forgot || (day === lastOpen && habit.userId === 'u-yosua')) {
        continue;
      }
      clocks.push({
        id: `att-${String(n)}-out`,
        userId: habit.userId,
        kind: 'out',
        at: left,
        photo: photoOf(habit.userId, left),
        place: near(n + 1),
      });
    }
  }
  // Yesterday Yosua clocked out from home, 2,4 km away.
  const yesterday = lastOpen;
  const farAt = yesterday + 17 * 60 * MINUTE + 40 * MINUTE;
  clocks.push({
    id: DEMO_FAR_CLOCK_ID,
    userId: 'u-yosua',
    kind: 'out',
    at: farAt,
    photo: photoOf('u-yosua', farAt),
    place: { spot: spotOf({ lat: -0.8869, lng: 131.2735 }), accuracyMeters: 18 },
  });
  // Yesterday Siti's phone, set back an hour, stamped 07.58 on her clock in; it reached the server
  // at 09.06.
  const timeOffAt = yesterday + (7 * 60 + 58) * MINUTE;
  clocks.push({
    id: DEMO_TIME_OFF_CLOCK_ID,
    userId: 'u-siti',
    kind: 'in',
    at: timeOffAt,
    photo: photoOf('u-siti', timeOffAt),
    place: near(3),
  });
  clocks.sort((a, b) => a.at - b.at);
  // Maria starts at ten on Saturdays, and Budi is off on Sundays.
  const schedules: ScheduleSet[] = [
    { userId: 'u-maria', from: 0, week: STORE_WEEK.map((own, day) => (day === 5 ? 10 * 60 : own)) },
    { userId: 'u-budi', from: 0, week: STORE_WEEK.map((own, day) => (day === 6 ? 'off' : own)) },
  ];
  /** Clocks added afterwards for who forgot; one taken away keeps its id in `cancelled`. */
  const corrections: ClockRow[] = [];

  const can = (permission: string): boolean => actor().permissions.includes(permission);
  const require = (permission: string): void => {
    if (!can(permission)) throw new DomainError('PERMISSION_DENIED', { permission });
  };
  /** Nobody records or cancels their own leave. */
  const requireOther = (userId: string): void => {
    if (userId !== actor().userId) return;
    throw PAY_REFUSALS.refuse('ownLeave', { code: 'PERMISSION_DENIED' });
  };
  const cancelled = new Set<string>();
  const rowOf = (clock: DemoClock): ClockRow => ({
    ...clock,
    name: options.nameOf?.(clock.userId) ?? null,
    distance: clockDistanceThen(clock.place, spots, clock.at),
    added: null,
  });
  const allClocks = (): readonly ClockRow[] =>
    [...clocks.map(rowOf), ...corrections].sort((a, b) => a.at - b.at);
  const between = (from: number, to: number, withLeave = false): AttendanceRead => {
    const firstDay = storeDayOf(from);
    const lastDay = storeDayOf(to - 1);
    const firsts = new Map<string, number>();
    for (const clock of clocks) {
      if (clock.at < to && !firsts.has(clock.userId)) firsts.set(clock.userId, clock.at);
    }
    return {
      setting,
      starts,
      schedules,
      hours: storeHours?.() ?? NO_HOURS_SET,
      clocks: clocksWithin(allClocks(), { from, to }),
      leaves: withLeave
        ? leaves.filter((leave) => leave.fromDay <= lastDay && leave.toDay >= firstDay)
        : [],
      firstClocks: withLeave ? [...firsts].map(([userId, at]) => ({ userId, at })) : [],
    };
  };

  const queries: Record<string, (input: Record<string, unknown>) => unknown[]> = {
    attendanceSetting: () => {
      require(PAY_PERMISSION.clock);
      return [setting];
    },
    attendanceToday: (input) => {
      require(PAY_PERMISSION.clock);
      const at = Number(input['at']);
      const bounds = storeDayBounds(at);
      const read = between(bounds.start, bounds.end, true);
      return [
        {
          ...read,
          clocks: clocksNow(allClocks(), at),
          leaves: read.leaves.filter((leave) => leave.userId === actor().userId),
          firstClocks: [],
        },
      ];
    },
    attendance: (input) => {
      require(PAY_PERMISSION.attendance);
      return [between(Number(input['from']), Number(input['to']), true)];
    },
    clocksById: (input) => {
      require(PAY_PERMISSION.attendance);
      const ids = new Set(input['ids'] as string[]);
      return [
        {
          setting,
          starts,
          schedules,
          hours: storeHours?.() ?? NO_HOURS_SET,
          clocks: clocks.filter((clock) => ids.has(clock.id)).map(rowOf),
          leaves: [],
          firstClocks: [],
        },
      ];
    },
  };
  queries['schedules'] = () => {
    require(PAY_PERMISSION.attendance);
    return schedules;
  };
  queries['unclosedDay'] = (input) => {
    require(PAY_PERMISSION.clock);
    const at = Number(input['at']);
    const from = storeDayBounds(at).start - 7 * DAY;
    return openDays(
      allClocks().filter((clock) => clock.userId === actor().userId && clock.at >= from),
      at,
    ).map((inAt) => ({ inAt }));
  };
  queries['personClocks'] = (input) => {
    require(PAY_PERMISSION.clock);
    const { start, end } = storeDayBounds(Number(input['at']));
    const { from, to } = shiftRange({ from: start, to: end });
    return allClocks()
      .filter((clock) => clock.userId === input['userId'] && clock.at >= from && clock.at < to)
      .map(({ kind, at }) => ({ kind, at }));
  };
  queries['leaveUntil'] = (input) => {
    require(PAY_PERMISSION.attendance);
    const toDay = leaves
      .map((leave) => leave.toDay)
      .sort()
      .at(-1);
    return toDay === undefined || toDay <= String(input['after']) ? [] : [{ toDay }];
  };
  /** Every clock of someone's, their own and those added. */
  const clocksOf = (userId: string): readonly ClockRow[] =>
    allClocks().filter((clock) => clock.userId === userId);
  const requireStaff = (userId: string): void => {
    if (worksHere?.(userId) !== false) return;
    throw PAY_REFUSALS.refuse('notStaff', { code: 'VALIDATION_FAILED' });
  };
  const requireSchedule = (userId: string): void => {
    require(PAY_PERMISSION.attendance);
    if (userId === actor().userId) {
      throw PAY_REFUSALS.refuse('ownSchedule', { code: 'PERMISSION_DENIED' });
    }
    requireStaff(userId);
  };
  const requireOtherClock = (userId: string): void => {
    if (userId !== actor().userId) return;
    throw PAY_REFUSALS.refuse('ownClock', { code: 'PERMISSION_DENIED' });
  };
  const commands: Record<string, (input: Record<string, unknown>) => unknown> = {
    setSchedule: (input) => {
      const userId = input['userId'] as string;
      requireSchedule(userId);
      const from = now + (ticks += 1) * MINUTE;
      schedules.push({ userId, from, week: input['week'] as WorkWeek });
      const usualOn = (input['usualOn'] ?? null) as string | null;
      if (usualOn !== null) schedules.push({ userId, from, day: usualOn, work: 'usual' });
      notify();
      return null;
    },
    setWorkDay: (input) => {
      const userId = input['userId'] as string;
      const day = input['day'] as string;
      requireSchedule(userId);
      if (day < storeDayOf(now)) {
        throw PAY_REFUSALS.refuse('dayOver', { code: 'VALIDATION_FAILED' });
      }
      const from = now + (ticks += 1) * MINUTE;
      schedules.push({ userId, from, day, work: input['work'] as DayWork });
      notify();
      return null;
    },
    correctClock: (input) => {
      require(PAY_PERMISSION.attendance);
      const userId = input['userId'] as string;
      const at = Number(input['at']);
      requireOtherClock(userId);
      if (!correctableAt(at, now + ticks * MINUTE)) {
        throw PAY_REFUSALS.refuse('clockTime', { code: 'VALIDATION_FAILED' });
      }
      // Whoever left still gets a clock of a day they worked here.
      if (
        !clocks.some((clock) => clock.userId === userId && clock.at >= storeDayBounds(at).start)
      ) {
        requireStaff(userId);
      }
      const kind = input['kind'] as AttendanceKind;
      const problem = clockProblem(clocksOf(userId), { kind, at });
      if (problem !== null) throw PAY_REFUSALS.refuse(problem, { code: 'VALIDATION_FAILED' });
      const id = `corr-new-${String((n += 1))}`;
      corrections.push({
        id,
        userId,
        name: options.nameOf?.(userId) ?? null,
        kind,
        at,
        photo: null,
        place: null,
        distance: null,
        added: { by: actor().userId, note: String(input['note']).trim() },
      });
      notify();
      return { correctionId: id };
    },
    voidClockCorrection: (input) => {
      require(PAY_PERMISSION.attendance);
      const id = input['id'] as string;
      if (cancelled.has(id)) throw PAY_REFUSALS.refuse('alreadyVoided');
      const at = corrections.findIndex((clock) => clock.id === id);
      if (at === -1) throw PAY_REFUSALS.refuse('clockNotFound', { code: 'ENTITY_NOT_FOUND' });
      requireOtherClock(corrections[at]!.userId);
      corrections.splice(at, 1);
      cancelled.add(id);
      notify();
      return null;
    },
    clock: (input) => {
      require(PAY_PERMISSION.clock);
      const photo = input['photo'] as MediaRef;
      if (clocks.some((clock) => clock.photo?.mediaId === photo.mediaId)) {
        throw PAY_REFUSALS.refuse('stalePhoto', { code: 'VALIDATION_FAILED' });
      }
      const id = `att-new-${String((n += 1))}`;
      clocks.push({
        id,
        userId: actor().userId,
        kind: input['kind'] as AttendanceKind,
        // The demo's own clock, so the clock lands on the day its screens read.
        at: now + (ticks += 1) * MINUTE,
        photo,
        // The demo device stands in the store.
        place: near(0),
      });
      notify();
      return { clockId: id };
    },
    setAttendance: (input) => {
      require(PAY_PERMISSION.manage);
      setting = {
        startMinutes: (input['startMinutes'] as number | null) ?? null,
        graceMinutes: (input['graceMinutes'] as number | undefined) ?? LATE_GRACE_MINUTES,
        spot: (input['spot'] as Spot | null) ?? null,
      };
      const from = now + (ticks += 1) * MINUTE;
      spots.push({ from, spot: setting.spot });
      starts.push({
        from,
        startMinutes: setting.startMinutes,
        graceMinutes: setting.graceMinutes,
      });
      notify();
      return null;
    },
    recordLeave: (input) => {
      require(PAY_PERMISSION.attendance);
      const userId = input['userId'] as string;
      requireOther(userId);
      requireStaff(userId);
      const fromDay = input['fromDay'] as string;
      const toDay = leaveLastDay({ fromDay, days: input['days'] as number });
      if (
        leaves.some(
          (leave) => leave.userId === userId && leave.fromDay <= toDay && leave.toDay >= fromDay,
        )
      ) {
        throw PAY_REFUSALS.refuse('leaveOverlap', { code: 'VALIDATION_FAILED' });
      }
      const id = `leave-new-${String((n += 1))}`;
      leaves.push({
        id,
        userId,
        kind: input['kind'] as LeaveKind,
        fromDay,
        toDay,
        hours:
          input['fromMinutes'] == null || input['toMinutes'] == null
            ? null
            : { from: Number(input['fromMinutes']), to: Number(input['toMinutes']) },
        note: (input['note'] as string | null | undefined) ?? null,
        createdBy: actor().userId,
        createdAt: now + (ticks += 1) * MINUTE,
      });
      notify();
      return { leaveId: id };
    },
    changeLeave: (input) => {
      const at = leaves.findIndex((leave) => leave.id === input['id']);
      const old = leaves[at];
      commands['voidLeave']!({ id: input['id'] });
      try {
        return commands['recordLeave']!(input['leave'] as Record<string, unknown>);
      } catch (cause) {
        // Refused as one: the old record stands as it did.
        if (old !== undefined) leaves.splice(at, 0, old);
        cancelled.delete(String(input['id']));
        throw cause;
      }
    },
    voidLeave: (input) => {
      require(PAY_PERMISSION.attendance);
      const id = input['id'] as string;
      if (cancelled.has(id)) throw PAY_REFUSALS.refuse('alreadyVoided');
      const at = leaves.findIndex((leave) => leave.id === id);
      if (at === -1) throw PAY_REFUSALS.refuse('leaveNotFound', { code: 'ENTITY_NOT_FOUND' });
      requireOther(leaves[at]!.userId);
      leaves.splice(at, 1);
      cancelled.add(id);
      notify();
      return null;
    },
  };
  /** When each clock of `kind` was added for someone, as an ask for one counts them. */
  const addedOn = (userId: string, kind: AttendanceKind): readonly number[] =>
    corrections
      .filter((clock) => clock.userId === userId && clock.kind === kind)
      .map((clock) => clock.at);
  const leavesOf = (userId: string): readonly LeaveRow[] =>
    leaves.filter((leave) => leave.userId === userId);
  /** Who also works at another store, and since when: always. */
  const worksElsewhere = (userId: string): boolean => userId === elsewhere?.userId;
  /** Their days there in a month, as the server tells them. */
  const elsewhereDays = (month: string): ElsewhereDays => ({
    userIds: elsewhere === null ? [] : [elsewhere.userId],
    days: elsewhere?.day.startsWith(month) === true ? [elsewhere] : [],
  });
  /** What working days are read from (`workRulesOf`). */
  const workRules = (): WorkRules => ({ schedules, hours: storeHours?.() ?? NO_HOURS_SET });
  return {
    queries,
    commands,
    addedOn,
    clocksOf,
    leavesOf,
    worksElsewhere,
    elsewhereDays,
    workRules,
  };
}
