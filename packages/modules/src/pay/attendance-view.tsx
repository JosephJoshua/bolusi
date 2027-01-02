// What the attendance screens read and do, the same on the phone and the PC ("Absen", owner
// decision 2026-12-10): clocking in and out with a photo, today's clocks at the store, a month's
// late list in Gaji, and the owner's start time and store spot. Each app only draws them.
import { formatDayInText, formatNumber, formatTime, keepNumbersWhole, t } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, storeDayBounds, storeDayOf, storeMonth } from '@bolusi/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';
import { listDownload, type ListDownload, type Sheet } from '../screen-kit/sheet.js';

import {
  LATE_GRACE_MAX,
  inIndonesia,
  parseSpot,
  parseStartTime,
  spotOf,
  spotText,
  startTimeText,
  type AttendanceKind,
  type Spot,
} from './attendance.js';
import { readFarClocks, type FarClock } from './attendance-flags.js';
import type {
  AttendanceRead,
  AttendanceSetting,
  ClockRow,
  LeaveRow,
} from './attendance-queries.js';
import {
  attendanceDays,
  clockTimes,
  everExpected,
  lateTallies,
  workedMinutes,
  workTallies,
  lateText,
  elsewhereText,
  hoursText,
  leaveDaysText,
  leaveKindText,
  startAfterLeave,
  type AttendanceDay,
  type ElsewhereDays,
  type PersonDay,
} from './attendance-days.js';
import { setsAttendance } from './access.js';
import { useAskedIn } from './clock-correction.js';
import { tpay } from './i18n.js';
import { NO_HOURS_SET, wasClosed, type StoreHoursRecord } from '../repair/store-hours.js';
import { isDayOff, startFor, storeStarts, type StoreStarts } from './schedule.js';
import { otherStartsText } from './schedule-text.js';
import { inNight } from './shifts.js';
import { usePayQuery, usePayRuntime, type PayPerson, type PayRuntime } from './runtime.js';
import { PAY_PERMISSION } from './constants.js';
import { monthText } from './statement-view.js';

// ── copy ───────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** "Kamis, 10/12/2026": a store day as a list's heading. */
export function dayHeading(day: AttendanceDay): string {
  const weekday = WEEKDAYS[new Date(day.start + STORE_UTC_OFFSET_MS).getUTCDay()] ?? WEEKDAYS[1];
  return keepNumbersWhole(
    `${t(`auth.overview.weekday.${weekday}`)}, ${formatDayInText(day.start + DAY_MS / 2)}`,
  );
}

/** "40 m" or "2,3 km". */
export function distanceText(meters: number): string {
  return meters < 1_000
    ? tpay('pay.attendance.meters', { count: formatNumber(meters) })
    : tpay('pay.attendance.km', { count: formatNumber(Math.round(meters / 100) / 10) });
}

/** A day's leave as its row says it: "Sakit · demam", "Izin 08.00 sampai 10.00". */
export function leaveText(leave: LeaveRow): string {
  return [
    [leaveKindText(leave.kind), ...(leave.hours === null ? [] : [hoursText(leave.hours)])].join(
      ' ',
    ),
    ...(leave.note === null ? [] : [leave.note]),
  ].join(' · ');
}

/**
 * What an owner checks on a day: late, each clock far from the store, and each clock whose time is
 * to be checked, with why once the day is opened (`opened`). Empty when none. How far stays with the
 * clock itself (placeText).
 */
export function dayNotes(person: PersonDay, opened = false): readonly string[] {
  return [
    ...(person.absent ? [tpay('pay.attendance.absent')] : []),
    ...(person.unclosed ? [tpay('pay.attendance.unclosed')] : []),
    ...(person.late > 0 ? [lateText(person.late)] : []),
    ...flagNotes(person, opened),
  ];
}

/** A day's clocks far from the store, and those whose time is still to be checked. */
export function flagNotes(person: PersonDay, opened = false): readonly string[] {
  const timeOff = person.open.filter((flag) => flag.why === 'timeOff');
  return [
    ...person.far.map((clock) =>
      tpay(clock.kind === 'in' ? 'pay.attendance.farIn' : 'pay.attendance.farOut'),
    ),
    ...timeOff.map((flag) => {
      const what = tpay(
        flag.clock.kind === 'in' ? 'pay.attendance.timeOffIn' : 'pay.attendance.timeOffOut',
      );
      const why = timeOffWhy(flag);
      return opened ? `${what}: ${why.value}. ${why.note}` : what;
    }),
  ];
}

/** Why a clock's time is to be checked: "68 menit", "Jam di HP berbeda dengan waktu diterima". */
export function timeOffWhy({ clock, detectedAt }: Pick<FarClock, 'clock' | 'detectedAt'>): {
  readonly value: string;
  readonly note: string;
} {
  const minutes = Math.round(Math.abs(detectedAt - clock.at) / 60_000);
  return {
    value: tpay('pay.attendance.timeOffBy', { minutes }),
    note: tpay('pay.attendance.timeOffWhy'),
  };
}

/** The clocks of a day added afterwards: which, by whom and why. */
function addedNotes(
  person: PersonDay,
  nameOf: (userId: string) => string | null,
): readonly string[] {
  return person.clocks
    .filter((clock) => clock.added !== null)
    .map(
      (clock) =>
        `${tpay(clock.kind === 'in' ? 'pay.clock.inAt' : 'pay.clock.outAt', {
          time: formatTime(clock.at),
        })}: ${placeText(clock, nameOf)}`,
    );
}

/** What taking a leave away does, with every day it covers when there are more than one. */
export function leaveRemoveText(leave: LeaveRow): string {
  const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);
  const count = Math.round((at(leave.toDay) - at(leave.fromDay)) / DAY_MS) + 1;
  return count === 1
    ? tpay('pay.leave.removeMessage')
    : tpay('pay.leave.removeMessageDays', { count, dates: leaveDaysText(leave) });
}

/** The clock that a person's day still lacks, for whoever adds it: going home, once they came in. */
export function lackingKind(person: PersonDay): AttendanceKind {
  return person.firstIn !== null && person.lastOut === null ? 'out' : 'in';
}

/** Where one clock was: its distance from the store, or that it had no place; who added it. */
export function placeText(
  clock: ClockRow,
  nameOf: (userId: string) => string | null = () => null,
): string {
  if (clock.added !== null) {
    const by = tpay('pay.correction.addedBy', {
      name: nameOf(clock.added.by) ?? tpay('pay.attendance.someone'),
    });
    return `${by} · ${clock.added.note}`;
  }
  if (clock.place === null) return tpay('pay.attendance.noPlace');
  if (clock.distance === null) return tpay('pay.attendance.placeNoSpot');
  return tpay('pay.attendance.near', { distance: distanceText(clock.distance.meters) });
}

/** A flagged clock as Perlu dicek names it: who, how far, in or out, and where the device was. */
export function clockFarCopy(clock: ClockRow): {
  readonly name: string;
  readonly distance: string | null;
  readonly kind: string;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
} {
  return {
    name: clock.name ?? tpay('pay.attendance.someone'),
    distance: clock.distance === null ? null : distanceText(clock.distance.meters),
    kind: tpay(clock.kind === 'in' ? 'pay.clock.in' : 'pay.clock.out'),
    facts: [
      { label: tpay('pay.attendance.place'), value: placeText(clock) },
      ...(clock.place === null
        ? []
        : [
            {
              label: tpay('pay.attendance.accuracy'),
              value: distanceText(clock.place.accuracyMeters),
            },
          ]),
    ],
  };
}

/** "Masuk 08.00 · boleh terlambat 10 menit"; null while no start time is set. */
export function startLine(
  setting: Pick<AttendanceSetting, 'startMinutes' | 'graceMinutes'>,
  /** The store's own on every weekday, which the line names where one differs. */
  starts: StoreStarts | null = null,
): string | null {
  if (setting.startMinutes === null) return null;
  const others = starts === null ? null : otherStartsText(starts);
  const time = startTimeText(setting.startMinutes);
  return tpay(
    setting.graceMinutes === 0 ? 'pay.attendance.startLineNoGrace' : 'pay.attendance.startLine',
    { time: others === null ? time : `${time}, ${others}`, grace: setting.graceMinutes },
  );
}

/** A spot on Google Maps, to check it is the store; the PC opens it outside the app. */
export function spotMapUrl(spot: Spot): string {
  return `https://maps.google.com/?q=${String(spot.latE6 / 1e6)},${String(spot.lngE6 / 1e6)}`;
}

// ── clocking ───────────────────────────────────────────────────────────────────────────────────

/** How long a clock waits for the device's place after the photo, at most. */
export const FIX_WAIT_MS = 8_000;
/** How long a place found stands for the clock it was looked for: well inside the minute it is kept. */
const FIX_STANDS_MS = 30_000;

/** Where a clock stands: ready, finding the device's place, or saving. */
export type ClockPhase = 'idle' | 'camera' | 'locating' | 'saving';

/** Why a clock went without a place, said beside the button; null when it had one or no device. */
export type LocationNote = 'denied' | 'off' | null;

export interface Clock {
  readonly today: ReturnType<typeof usePayQuery<AttendanceRead>>;
  /** The signed-in person's day so far; null before their first clock. */
  readonly mine: PersonDay | null;
  /** Their day so far in words: when they came and went, or that they are off or not in yet. */
  readonly status: string;
  /** When they are to start today, until they clocked in; null off duty or with no start time. */
  readonly start: string | null;
  /** Everyone's day at the store, first in first. */
  readonly people: readonly PersonDay[];
  /** The clock the button makes: in, or out once they are in. */
  readonly next: AttendanceKind;
  readonly phase: ClockPhase;
  readonly runner: ActionRunner;
  readonly locationNote: LocationNote;
  /** A clock was just recorded: the page has done its work, so its button closes it. */
  readonly done: boolean;
  readonly clock: () => void;
  /** Reads today again after a failed read. */
  readonly retry: () => void;
}

/**
 * Clocking in or out: where the device can tell its place, ask for it (in context, the first time)
 * and start finding it, take the photo of whoever clocks, give the place a few more seconds, then
 * record it. The place is never required: without one the clock is recorded all the same.
 */
export function useClock(now: () => number): Clock {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const [phase, setPhase] = useState<ClockPhase>('idle');
  const [locationNote, setLocationNote] = useState<LocationNote>(null);
  const [tries, setTries] = useState(0);
  const at = now();
  const today = usePayQuery(
    (rt) => rt.query('attendanceToday', { at }).then((page) => page.rows[0]!),
    `pay.attendanceToday.${todayKey(at)}.${String(tries)}`,
  );
  const people = useMemo(
    () =>
      today.status === 'ready'
        ? // In the small hours the day before may still be running, so its people are in it too.
          attendanceDays(today.data, (id) => runtime.nameOf(id))
            .flatMap((day) => day.people)
            .sort((a, b) => (a.clocks[0]?.at ?? 0) - (b.clocks[0]?.at ?? 0))
        : [],
    [today, runtime],
  );
  const asked = useAskedIn(at);
  const mine = ownDay(people, runtime.userId, asked.inAt);
  const lastAt = mine?.clocks.at(-1)?.at ?? null;
  const next: AttendanceKind =
    mine?.inNow === true || (asked.inAt !== null && (lastAt === null || lastAt < asked.inAt))
      ? 'out'
      : 'in';
  const running = useRef(false);
  const [done, setDone] = useState(false);

  const clock = (): void => {
    if (running.current) return;
    running.current = true;
    const kind = next;
    void (async () => {
      try {
        runner.clearError();
        let found: Promise<unknown> | null = null;
        const location = runtime.location;
        if (location !== undefined) {
          setPhase('locating');
          const access = await location.ask();
          setLocationNote(access === 'granted' ? null : access);
          // The fix is looked for while the photo is taken.
          if (access === 'granted') found = location.fix(FIX_WAIT_MS);
        }
        const lookedAt = Date.now();
        setPhase('camera');
        const captured = await runner.run(() =>
          runtime.capturePhoto({
            title: tpay(kind === 'in' ? 'pay.clock.photoIn' : 'pay.clock.photoOut'),
            facing: 'front',
            otherwise: tpay('pay.clock.noCamera'),
          }),
        );
        if (captured === undefined || captured === null) return;
        if (found !== null) {
          setPhase('locating');
          await found;
          // A place found before a slow photo is no longer kept: it is looked for again.
          if (Date.now() - lookedAt > FIX_STANDS_MS) await location?.fix(FIX_WAIT_MS);
        }
        setPhase('saving');
        const recorded = await runner.run(() =>
          runtime.run('clock', { kind, photo: captured.mediaRef }),
        );
        if (recorded === undefined) return;
        setDone(true);
        // The time is the page's own, read from the recorded clock; the note only confirms it.
        say(tpay(kind === 'in' ? 'pay.clock.doneIn' : 'pay.clock.doneOut'));
      } finally {
        running.current = false;
        setPhase('idle');
      }
    })();
  };

  const retry = (): void => setTries((n) => n + 1);
  const { status, start } = todayInWords(today, runtime.userId, at, mine, asked.inAt);
  return {
    today,
    mine,
    status,
    start,
    people,
    next,
    phase,
    runner,
    locationNote,
    done,
    clock,
    retry,
  };
}

/** What today's clocks are read by: the store day, and whether the one before may still run. */
function todayKey(at: number): string {
  return `${storeDayOf(at)}${inNight(at) ? '.night' : ''}`;
}

type TodayRead = ReturnType<typeof usePayQuery<AttendanceRead>>;

/** The signed-in person's day, not late while their ask to have come earlier waits. */
function ownDay(
  people: readonly PersonDay[],
  userId: string,
  askedIn: number | null,
): PersonDay | null {
  const mine = people.find((person) => person.userId === userId);
  if (mine === undefined) return null;
  const excused = askedIn !== null && mine.firstIn !== null && askedIn <= mine.firstIn.at;
  return excused ? { ...mine, late: 0 } : mine;
}

function todayInWords(
  today: TodayRead,
  userId: string,
  at: number,
  mine: PersonDay | null,
  askedIn: number | null,
): { readonly status: string; readonly start: string | null } {
  const times = mine === null ? '' : clockTimes(mine);
  if (times !== '') return { status: times, start: null };
  if (askedIn !== null) {
    return { status: tpay('pay.clock.inAsked', { time: formatTime(askedIn) }), start: null };
  }
  if (today.status !== 'ready') return { status: tpay('pay.clock.notYet'), start: null };
  const { hours, schedules, starts, leaves } = today.data;
  const day = storeDayOf(at);
  if (wasClosed(hours, day)) return { status: tpay('pay.clock.closedToday'), start: null };
  if (isDayOff(schedules, userId, day)) {
    return { status: tpay('pay.schedule.todayOff'), start: null };
  }
  const own = startFor(starts, schedules, hours, userId, at);
  const izin = leaves.find((leave) => leave.userId === userId) ?? null;
  return {
    status: tpay('pay.clock.notYet'),
    start: own === null ? null : startLine(startAfterLeave(own, izin)),
  };
}

/** Whether a leave of the store day `at` falls in covers that moment: all day, or its hours. */
function onLeaveAt({ hours }: LeaveRow, at: number): boolean {
  if (hours === null) return true;
  const minutes = Math.floor((at - storeDayBounds(at).start) / 60_000);
  return minutes >= hours.from && minutes < hours.to;
}

// ── the ask after signing in ───────────────────────────────────────────────────────────────────

/** Who was asked today on this device, by person and store day: asked once, whatever the answer. */
const askedToday = new Set<string>();
/** Who signed in with their PIN since the app started: only they are asked, not a kept session. */
const signedIn = new Set<string>();

/** Called by the shell when someone's PIN opens the app for them. */
export function noteSignIn(userId: string): void {
  signedIn.add(userId);
}

/**
 * Whether the person signed in should still clock in today. Not whoever sets the attendance rules
 * (the owner runs payroll, not a shift), nor on a day off, on leave, on a date the store is closed,
 * or while their ask to have come in waits.
 */
function useNotClockedIn(now: () => number): {
  readonly missing: boolean;
  readonly loading: boolean;
} {
  const runtime = usePayRuntime();
  const at = now();
  const today = usePayQuery(
    (rt) => rt.query('attendanceToday', { at }).then((page) => page.rows[0]!),
    `pay.attendanceToday.${todayKey(at)}`,
  );
  const asked = useAskedIn(at);
  return {
    missing:
      !setsAttendance(runtime) &&
      today.status === 'ready' &&
      !asked.loading &&
      !isDayOff(today.data.schedules, runtime.userId, storeDayOf(at)) &&
      !wasClosed(today.data.hours, storeDayOf(at)) &&
      !today.data.leaves.some((leave) => onLeaveAt(leave, at)) &&
      asked.inAt === null &&
      !today.data.clocks.some((clock) => clock.userId === runtime.userId),
    loading: today.status === 'loading' || asked.loading,
  };
}

/** The line on Mulai that says so and opens Absen, for as long as it holds. */
export function useClockReminder(now: () => number): boolean {
  return useNotClockedIn(now).missing;
}

/**
 * "Belum absen hari ini": asked once a store day of whoever signs in with their PIN (noteSignIn)
 * and has not clocked in yet, on the device they use. "Nanti" or clocking in both end it for the
 * day; the menu's Absen and the line on Mulai stay.
 */
export function useClockAsk(now: () => number): {
  readonly ask: boolean;
  /** It is not asked, or not any more, so something else may be. */
  readonly settled: boolean;
  readonly answered: () => void;
} {
  const runtime = usePayRuntime();
  const key = `${runtime.userId}:${storeDayOf(now())}`;
  const [, setAnswers] = useState(0);
  const { missing, loading } = useNotClockedIn(now);
  const ask = missing && signedIn.has(runtime.userId) && !askedToday.has(key);
  const answered = (): void => {
    askedToday.add(key);
    setAnswers((n) => n + 1);
  };
  return { ask, settled: !ask && !loading, answered };
}

// ── the month's late list ──────────────────────────────────────────────────────────────────────

/** A store month's first moment and the next month's. */
export function monthBounds(month: string): { readonly from: number; readonly to: number } {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return {
    from: Date.UTC(year, index - 1, 1) - STORE_UTC_OFFSET_MS,
    to: Date.UTC(year, index, 1) - STORE_UTC_OFFSET_MS,
  };
}

function shiftMonth(month: string, by: number): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, index - 1 + by, 1));
  return `${String(date.getUTCFullYear())}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Which days a month's list shows: every one, those someone came late, those someone was away (on
 * leave or missing), or those with a flagged clock still to be checked (only for whoever checks
 * them).
 */
export type AttendanceFilter = 'all' | 'late' | 'away' | 'open';

/** A day whose flagged clocks are being marked checked, and how it went. */
export interface DayCheck {
  readonly runner: ActionRunner;
  /**
   * Marks every flagged clock of this day checked, then `onDone`; null for someone who checks none
   * of them.
   */
  readonly check: (person: PersonDay, onDone: () => void) => (() => void) | null;
}

/**
 * What other stores' Absensi has of this store's people in `month`, asked of the server when someone
 * works at two (`shared`). Null until it answers, and without a connection.
 */
function useElsewhereDays(
  runtime: PayRuntime,
  month: string,
  shared: boolean,
  tries: number,
): ElsewhereDays | null {
  const [read, setRead] = useState<{
    readonly month: string;
    readonly days: ElsewhereDays | null;
  } | null>(null);
  const ask = shared ? runtime.elsewhereDays : undefined;
  useEffect(() => {
    if (ask === undefined) return undefined;
    let current = true;
    void ask(month).then((days) => {
      if (current) setRead({ month, days });
    });
    return () => {
      current = false;
    };
  }, [ask, month, tries]);
  return shared && read?.month === month ? read.days : null;
}

/** A month of clocks for Gaji: the days, who came late how often, and the store's setting. */
export function useAttendance(now: () => number) {
  const runtime = usePayRuntime();
  const thisMonth = storeMonth(now());
  const [month, setMonth] = useState(thisMonth);
  const [filter, setFilter] = useState<AttendanceFilter>('all');
  const [tries, setTries] = useState(0);
  const bounds = monthBounds(month);
  const read = usePayQuery(
    (rt) => rt.query('attendance', bounds).then((page) => page.rows[0]!),
    `pay.attendance.${month}.${String(tries)}`,
  );
  // The flags this person may check; null for someone who checks none (no filter, no action).
  const flags = usePayQuery(
    (rt) => readFarClocks(rt, rt.conflicts),
    `pay.attendance.flags.${String(tries)}`,
  );
  const checks = flags.status === 'ready' && flags.data !== null;
  // Who is expected to come: the store's staff without its owners, who are not paid through Gaji.
  const staff = usePayQuery((rt) => expectedStaff(rt), 'pay.attendance.staff');
  // Whoever left is judged up to that day, so a month reads the same after they go.
  const former = usePayQuery((rt) => rt.formerStaff(), 'pay.attendance.formerStaff');
  // Leave recorded ahead is seen, and taken away, in its own month.
  const leaveUntil = usePayQuery(
    (rt) =>
      rt
        .query('leaveUntil', { after: storeDayOf(now()) })
        .then((page) => page.rows[0]?.toDay.slice(0, 7) ?? ''),
    `pay.attendance.leaveUntil.${storeDayOf(now())}`,
  );
  const elsewhere = useElsewhereDays(
    runtime,
    month,
    staff.status === 'ready' && staff.data.some((person) => person.excused !== undefined),
    tries,
  );
  const lastMonth =
    leaveUntil.status === 'ready' && leaveUntil.data > thisMonth ? leaveUntil.data : thisMonth;
  const today = storeDayOf(now());
  // While the day before may still run, read again each minute the screen is drawn; else by the day.
  const at = inNight(now()) ? Math.floor(now() / 60_000) * 60_000 : null;
  const days = useMemo(
    () =>
      read.status === 'ready'
        ? attendanceDays(
            read.data,
            (id) => runtime.nameOf(id),
            flags.status === 'ready' ? (flags.data ?? []) : [],
            {
              firstDay: `${month}-01`,
              lastDay: storeDayOf(bounds.to - 1),
              today,
              ...(at === null ? {} : { now: at }),
              elsewhere,
              staff: everExpected(
                staff.status === 'ready' ? staff.data : [],
                former.status === 'ready' ? former.data : [],
              ),
            },
          )
        : [],
    [read, flags, runtime, staff, former, month, bounds.to, today, at, elsewhere],
  );
  const shownFilter: AttendanceFilter = filter === 'open' && !checks ? 'all' : filter;
  const shown = useMemo(
    () =>
      shownFilter === 'all'
        ? days
        : days
            .map((day) => ({
              ...day,
              people: day.people.filter((person) =>
                shownFilter === 'late'
                  ? person.late > 0
                  : shownFilter === 'away'
                    ? person.absent ||
                      // Whoever came in around an izin of some hours was not away that day.
                      (person.leave !== null && person.leave.hours === null) ||
                      (person.elsewhere?.leave ?? null) !== null
                    : person.open.length > 0,
              ),
            }))
            .filter((day) => day.people.length > 0),
    [days, shownFilter],
  );
  const checkRunner = useActionRunner();
  const { say } = useDoneNote();
  const conflicts = runtime.conflicts;
  const dayCheck: DayCheck = {
    runner: checkRunner,
    check: (person, onDone) =>
      conflicts === undefined || person.open.length === 0
        ? null
        : () =>
            void checkRunner
              .run(async () => {
                for (const flag of person.open) {
                  for (const conflictId of flag.conflictIds) {
                    await conflicts.run('acknowledgeConflict', { conflictId, note: null });
                  }
                }
                return true;
              })
              .then((done) => {
                if (done !== true) return;
                onDone();
                say(tpay('pay.attendance.checked'));
              }),
  };
  return {
    read,
    retry: () => setTries((n) => n + 1),
    month,
    /** Earlier months go back as far as there are; later ones up to this month, or the last leave. */
    earlier: () => setMonth((current) => shiftMonth(current, -1)),
    later: month < lastMonth ? () => setMonth((current) => shiftMonth(current, 1)) : null,
    filter: shownFilter,
    setFilter,
    /** The filters offered: "Belum dicek" only for whoever checks flagged clocks. */
    filters: checks
      ? (['all', 'late', 'away', 'open'] as const)
      : (['all', 'late', 'away'] as const),
    /** How many people's days still have a flagged clock to check, this month. */
    openCount: days.reduce(
      (count, day) => count + day.people.filter((person) => person.open.length > 0).length,
      0,
    ),
    dayCheck,
    days: shown,
    rows: attendanceRows(shown),
    /** "Unduh Excel": the days shown, under the month's name. */
    download: (rows: readonly AttendanceRow[]): ListDownload =>
      listDownload(
        attendanceSheet(`${tpay('pay.attendance.download')} · ${monthText(month)}`, (id) =>
          runtime.nameOf(id),
        ),
        () => Promise.resolve(rows),
      ),
    tallies: lateTallies(days),
    /** Everyone's hours in the month, for "Jam kerja". */
    worked: workTallies(days),
    setting: read.status === 'ready' ? read.data.setting : null,
    /** The store's opening hours, which its start time moves with. */
    hours: read.status === 'ready' ? read.data.hours : NO_HOURS_SET,
    canSet: setsAttendance(runtime),
    /** The people leave may be recorded for: staff, without the reader themself. */
    leavePeople:
      staff.status === 'ready' ? staff.data.filter((person) => person.id !== runtime.userId) : [],
    readerId: runtime.userId,
    /**
     * Whether this reader records leave, missing clocks and schedules: whoever keeps Absensi, at
     * their own store. A store being visited takes only the decisions asked for from afar.
     */
    canRecordLeave: runtime.hasPermission(PAY_PERMISSION.attendance) && runtime.visiting !== true,
  };
}

/** The store's active staff, without its owners (who hold pay.manage and are not paid in Gaji). */
export async function expectedStaff(rt: PayRuntime): Promise<readonly PayPerson[]> {
  return (await rt.staff()).filter(
    (person) => !rt.colleagueHasPermission(person.id, PAY_PERMISSION.manage),
  );
}

const FILTER_LABEL = {
  all: 'pay.attendance.filterAll',
  late: 'pay.attendance.filterLate',
  away: 'pay.attendance.filterAway',
  open: 'pay.attendance.filterOpen',
} as const;

const FILTER_EMPTY = {
  all: 'pay.attendance.empty',
  late: 'pay.attendance.emptyLate',
  away: 'pay.attendance.emptyAway',
  open: 'pay.attendance.emptyOpen',
} as const;

export const attendanceFilterLabel = (filter: AttendanceFilter): string =>
  tpay(FILTER_LABEL[filter]);

/** The month's filters as a segmented control lists them; "Belum dicek" counts what is left. */
export function filterOptions(
  filters: readonly AttendanceFilter[],
  openCount: number,
): readonly { readonly value: AttendanceFilter; readonly label: string }[] {
  return filters.map((value) => ({
    value,
    label:
      value === 'open' && openCount > 0
        ? `${tpay(FILTER_LABEL[value])} (${formatNumber(openCount)})`
        : tpay(FILTER_LABEL[value]),
  }));
}

/** What a filter with no days says. */
export function filterEmpty(filter: AttendanceFilter): string {
  return tpay(FILTER_EMPTY[filter]);
}

// ── Unduh Excel ────────────────────────────────────────────────────────────────────────────────

/** One person's day, as a row of the month's table and sheet. */
export interface AttendanceRow {
  readonly key: string;
  readonly day: AttendanceDay;
  readonly person: PersonDay;
}

export function attendanceRows(days: readonly AttendanceDay[]): readonly AttendanceRow[] {
  return days.flatMap((day) =>
    day.people.map((person) => ({ key: `${day.day}.${person.userId}`, day, person })),
  );
}

/** The month's days as an Excel sheet ("Absensi - Desember 2026"). */
export function attendanceSheet(
  title: string,
  nameOf: (userId: string) => string | null,
): Sheet<AttendanceRow> {
  return {
    title,
    columns: [
      { kind: 'day', header: tpay('pay.attendance.col.day'), value: (row) => row.day.day },
      { kind: 'text', header: tpay('pay.attendance.col.person'), value: (row) => row.person.name },
      {
        kind: 'time',
        header: tpay('pay.attendance.col.in'),
        value: (row) => row.person.firstIn?.at ?? null,
      },
      {
        kind: 'time',
        header: tpay('pay.attendance.col.out'),
        value: (row) => row.person.lastOut?.at ?? null,
      },
      {
        kind: 'count',
        header: tpay('pay.attendance.col.late'),
        value: (row) => (row.person.late > 0 ? row.person.late : null),
      },
      {
        kind: 'count',
        header: tpay('pay.attendance.col.worked'),
        value: ({ person }) =>
          person.clocks.length === 0 || person.inNow ? null : workedMinutes(person.clocks),
      },
      {
        kind: 'text',
        header: tpay('pay.attendance.col.notes'),
        value: (row) => {
          const notes = [
            ...(row.person.absent ? [tpay('pay.attendance.absent')] : []),
            ...(row.person.leave === null ? [] : [leaveText(row.person.leave)]),
            ...(row.person.elsewhere === null ? [] : [elsewhereText(row.person.elsewhere)]),
            ...(row.person.dayOff ? [tpay('pay.schedule.dayOff')] : []),
            ...(row.person.unclosed ? [tpay('pay.attendance.unclosed')] : []),
            ...flagNotes(row.person),
            ...addedNotes(row.person, nameOf),
          ];
          return notes.length === 0 ? null : notes.join('; ');
        },
      },
    ],
  };
}

// ── the owner's setting ────────────────────────────────────────────────────────────────────────

/** What the setting form says is wrong, by key; null when it can be saved. */
type SettingProblem =
  | 'pay.attendanceSet.badStart'
  | 'pay.attendanceSet.badGrace'
  | 'pay.attendanceSet.badSpot'
  | 'pay.attendanceSet.spotAbroad'
  | null;

/** Typed minutes of grace ("10"), or null when they are no whole number from 0 to the most. */
export function parseGrace(text: string): number | null {
  if (!/^\s*\d{1,3}\s*$/.test(text)) return null;
  const minutes = Number(text.trim());
  return minutes <= LATE_GRACE_MAX ? minutes : null;
}

/**
 * The store's start time and spot. A spot is pasted from a map, or taken from where this device is
 * (on a phone at the store). Either may be left empty: no start time, nobody is late; no spot,
 * nothing is far.
 */
export function useAttendanceForm(
  current: AttendanceSetting,
  hours: StoreHoursRecord,
  onDone: () => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const initialStart = current.startMinutes === null ? '' : startTimeText(current.startMinutes);
  const initialSpot = current.spot === null ? '' : spotText(current.spot);
  const initialGrace = String(current.graceMinutes);
  const [start, setStart] = useState(initialStart);
  const [grace, setGrace] = useState(initialGrace);
  const [spot, setSpot] = useState(initialSpot);
  const [locating, setLocating] = useState(false);
  const [hereNote, setHereNote] = useState<
    'pay.attendanceSet.noFix' | 'pay.clock.locationDenied' | 'pay.clock.locationOff' | null
  >(null);
  const startMinutes = start.trim() === '' ? null : parseStartTime(start);
  const parsedSpot: Spot | null = spot.trim() === '' ? null : parseSpot(spot);
  const graceMinutes = parseGrace(grace);
  const problem: SettingProblem =
    start.trim() !== '' && startMinutes === null
      ? 'pay.attendanceSet.badStart'
      : graceMinutes === null
        ? 'pay.attendanceSet.badGrace'
        : spot.trim() !== '' && parsedSpot === null
          ? 'pay.attendanceSet.badSpot'
          : parsedSpot !== null && !inIndonesia(parsedSpot)
            ? 'pay.attendanceSet.spotAbroad'
            : null;
  const others = startMinutes === null ? null : otherStartsText(storeStarts(startMinutes, hours));
  const location = runtime.location;
  const useHere =
    location === undefined
      ? null
      : async (): Promise<void> => {
          setHereNote(null);
          setLocating(true);
          try {
            const access = await location.ask();
            if (access !== 'granted') {
              setHereNote(access === 'off' ? 'pay.clock.locationOff' : 'pay.clock.locationDenied');
              return;
            }
            const here = await location.fix(FIX_WAIT_MS);
            if (here === null) setHereNote('pay.attendanceSet.noFix');
            else setSpot(spotText(spotOf(here)));
          } finally {
            setLocating(false);
          }
        };
  const submit = (): void => {
    if (problem !== null || graceMinutes === null) return;
    void runner
      .run(() => runtime.run('setAttendance', { startMinutes, graceMinutes, spot: parsedSpot }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    start,
    setStart,
    /** Which weekdays start at another time, as the store opens then; null when none does. */
    startNote: others === null ? null : tpay('pay.attendanceSet.startOthers', { days: others }),
    grace,
    setGrace,
    spot,
    setSpot,
    /** The spot typed, on a map, once it reads as one. */
    mapUrl: parsedSpot === null ? null : spotMapUrl(parsedSpot),
    useHere: useHere === null ? null : () => void useHere(),
    locating,
    hereNote,
    problem,
    dirty: start !== initialStart || grace !== initialGrace || spot !== initialSpot,
    submit,
  };
}
