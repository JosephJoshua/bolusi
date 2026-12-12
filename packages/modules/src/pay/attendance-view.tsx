// What the attendance screens read and do, the same on the phone and the PC ("Absen", owner
// decision 2026-12-10): clocking in and out with a photo, today's clocks at the store, a month's
// late list in Gaji, and the owner's start time and store spot. Each app only draws them.
import { formatDate, formatNumber, formatTime, keepNumbersWhole, t } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, storeMonth } from '@bolusi/schemas';
import { useMemo, useRef, useState } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';
import { listDownload, type ListDownload, type Sheet } from '../screen-kit/sheet.js';

import {
  LATE_GRACE_MAX,
  lateMinutes,
  startAt,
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
import type { AttendanceRead, AttendanceSetting, ClockRow } from './attendance-queries.js';
import { setsAttendance } from './access.js';
import { tpay } from './i18n.js';
import { usePayQuery, usePayRuntime } from './runtime.js';
import { monthText } from './statement-view.js';

// ── one person's day ───────────────────────────────────────────────────────────────────────────

/** One person's clocks on one store day. */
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
}

/** One store day of clocks, its people in the order they came in. */
export interface AttendanceDay {
  /** `2026-12-10`, store time. */
  readonly day: string;
  /** The day's first moment, store time. */
  readonly start: number;
  readonly people: readonly PersonDay[];
}

const DAY_MS = 86_400_000;

function storeDayKey(at: number): string {
  return new Date(at + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/** How late a first clock in was, by the start time in force when it was made. */
function lateOf(firstIn: ClockRow | null, starts: AttendanceRead['starts']): number {
  if (firstIn === null) return 0;
  const start = startAt(starts, firstIn.at);
  return start === null ? 0 : lateMinutes(firstIn.at, start);
}

function personDay(
  userId: string,
  name: string,
  clocks: readonly ClockRow[],
  starts: AttendanceRead['starts'],
  open: ReadonlyMap<string, FarClock>,
): PersonDay {
  const firstIn = clocks.find((clock) => clock.kind === 'in') ?? null;
  const last = clocks[clocks.length - 1];
  const lastOut = last?.kind === 'out' && (firstIn === null || last.at >= firstIn.at) ? last : null;
  return {
    userId,
    name,
    firstIn,
    lastOut,
    inNow: last?.kind === 'in',
    late: lateOf(firstIn, starts),
    far: clocks.filter((clock) => clock.distance?.far === true),
    open: clocks.flatMap((clock) => {
      const flag = open.get(clock.id);
      return flag === undefined ? [] : [flag];
    }),
    clocks,
  };
}

/**
 * The clocks read, by store day (newest first) and person (first in first), with the flags still to
 * be checked among them.
 */
export function attendanceDays(
  read: AttendanceRead,
  nameOf: (userId: string) => string | null,
  flags: readonly FarClock[] = [],
): readonly AttendanceDay[] {
  const open = new Map(flags.map((flag) => [flag.clock.id, flag]));
  const byDay = new Map<string, Map<string, ClockRow[]>>();
  for (const clock of read.clocks) {
    const day = storeDayKey(clock.at);
    const people = byDay.get(day) ?? new Map<string, ClockRow[]>();
    byDay.set(day, people);
    const clocks = people.get(clock.userId) ?? [];
    people.set(clock.userId, clocks);
    clocks.push(clock);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, people]) => ({
      day,
      start: Date.parse(`${day}T00:00:00Z`) - STORE_UTC_OFFSET_MS,
      people: [...people.entries()]
        .map(([userId, clocks]) =>
          personDay(
            userId,
            nameOf(userId) ?? clocks[0]?.name ?? tpay('pay.attendance.someone'),
            clocks,
            read.starts,
            open,
          ),
        )
        .sort((a, b) => (a.clocks[0]?.at ?? 0) - (b.clocks[0]?.at ?? 0)),
    }));
}

/** How often each person came late in the days read, most often first. */
export interface LateTally {
  readonly userId: string;
  readonly name: string;
  readonly times: number;
  readonly minutes: number;
}

export function lateTallies(days: readonly AttendanceDay[]): readonly LateTally[] {
  const tallies = new Map<string, LateTally>();
  for (const day of days) {
    for (const person of day.people) {
      if (person.late === 0) continue;
      const tally = tallies.get(person.userId);
      tallies.set(person.userId, {
        userId: person.userId,
        name: person.name,
        times: (tally?.times ?? 0) + 1,
        minutes: (tally?.minutes ?? 0) + person.late,
      });
    }
  }
  return [...tallies.values()].sort(
    (a, b) => b.times - a.times || b.minutes - a.minutes || a.name.localeCompare(b.name, 'id'),
  );
}

// ── copy ───────────────────────────────────────────────────────────────────────────────────────

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** "Kamis, 10/12/2026": a store day as a list's heading. */
export function dayHeading(day: AttendanceDay): string {
  const weekday = WEEKDAYS[new Date(day.start + STORE_UTC_OFFSET_MS).getUTCDay()] ?? WEEKDAYS[1];
  return keepNumbersWhole(
    `${t(`auth.overview.weekday.${weekday}`)}, ${formatDate(day.start + DAY_MS / 2)}`,
  );
}

/** "40 m" or "2,3 km". */
export function distanceText(meters: number): string {
  return meters < 1_000
    ? tpay('pay.attendance.meters', { count: formatNumber(meters) })
    : tpay('pay.attendance.km', { count: formatNumber(Math.round(meters / 100) / 10) });
}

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

/** "Terlambat 25 menit". */
export function lateText(minutes: number): string {
  return tpay('pay.clock.late', { duration: durationText(minutes) });
}

/** "3 kali, 1 jam 5 menit": how often someone came late in the month, and for how long in all. */
export function tallyText(tally: LateTally): string {
  return tpay('pay.attendance.tally', {
    count: tally.times,
    duration: durationText(tally.minutes),
  });
}

/**
 * What an owner checks on a day: late, each clock far from the store, and each clock whose time is
 * to be checked. Empty when none. How far stays with the clock itself (placeText).
 */
export function dayNotes(person: PersonDay): readonly string[] {
  return [...(person.late > 0 ? [lateText(person.late)] : []), ...flagNotes(person)];
}

/** A day's clocks far from the store, and those whose time is still to be checked. */
export function flagNotes(person: PersonDay): readonly string[] {
  const timeOff = person.open.filter((flag) => flag.why === 'timeOff');
  return [
    ...person.far.map((clock) =>
      tpay(clock.kind === 'in' ? 'pay.attendance.farIn' : 'pay.attendance.farOut'),
    ),
    ...timeOff.map((flag) =>
      tpay(flag.clock.kind === 'in' ? 'pay.attendance.timeOffIn' : 'pay.attendance.timeOffOut'),
    ),
  ];
}

/** Where one clock was: its distance from the store, or that it had no place. */
export function placeText(clock: ClockRow): string {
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

/** "Masuk 08.00 · toleransi 10 menit"; null while no start time is set. */
export function startLine(setting: AttendanceSetting): string | null {
  return setting.startMinutes === null
    ? null
    : tpay(
        setting.graceMinutes === 0 ? 'pay.attendance.startLineNoGrace' : 'pay.attendance.startLine',
        {
          time: startTimeText(setting.startMinutes),
          grace: setting.graceMinutes,
        },
      );
}

/** A spot on Google Maps, to check it is the store; the PC opens it outside the app. */
export function spotMapUrl(spot: Spot): string {
  return `https://maps.google.com/?q=${String(spot.latE6 / 1e6)},${String(spot.lngE6 / 1e6)}`;
}

// ── clocking ───────────────────────────────────────────────────────────────────────────────────

/** How long a clock waits for the device's place after the photo, at most. */
export const FIX_WAIT_MS = 8_000;

/** Where a clock stands: ready, finding the device's place, or saving. */
export type ClockPhase = 'idle' | 'camera' | 'locating' | 'saving';

/** Why a clock went without a place, said beside the button; null when it had one or no device. */
export type LocationNote = 'denied' | 'off' | null;

export interface Clock {
  readonly today: ReturnType<typeof usePayQuery<AttendanceRead>>;
  /** The signed-in person's day so far; null before their first clock. */
  readonly mine: PersonDay | null;
  /** Everyone's day at the store, first in first. */
  readonly people: readonly PersonDay[];
  /** The clock the button makes: in, or out once they are in. */
  readonly next: AttendanceKind;
  readonly phase: ClockPhase;
  readonly runner: ActionRunner;
  readonly locationNote: LocationNote;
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
    `pay.attendanceToday.${storeDayKey(at)}.${String(tries)}`,
  );
  const people = useMemo(
    () =>
      today.status === 'ready'
        ? (attendanceDays(today.data, (id) => runtime.nameOf(id))[0]?.people ?? [])
        : [],
    [today, runtime],
  );
  const mine = people.find((person) => person.userId === runtime.userId) ?? null;
  const next: AttendanceKind = mine?.inNow === true ? 'out' : 'in';
  const running = useRef(false);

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
        setPhase('camera');
        const captured = await runner.run(() =>
          runtime.capturePhoto({
            title: tpay(kind === 'in' ? 'pay.clock.photoIn' : 'pay.clock.photoOut'),
            facing: 'front',
          }),
        );
        if (captured === undefined || captured === null) return;
        if (found !== null) {
          setPhase('locating');
          await found;
        }
        setPhase('saving');
        const done = await runner.run(() =>
          runtime.run('clock', { kind, photo: captured.mediaRef }),
        );
        if (done === undefined) return;
        // The time is the page's own, read from the recorded clock; the note only confirms it.
        say(tpay(kind === 'in' ? 'pay.clock.doneIn' : 'pay.clock.doneOut'));
      } finally {
        running.current = false;
        setPhase('idle');
      }
    })();
  };

  const retry = (): void => setTries((n) => n + 1);
  return { today, mine, people, next, phase, runner, locationNote, clock, retry };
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
 * "Belum absen hari ini": asked once a store day of whoever signs in with their PIN (noteSignIn)
 * and has not clocked in yet, on the device they use. Not asked of whoever sets the attendance
 * rules (the owner runs payroll, not a shift). "Nanti" or clocking in both end it for the day;
 * the menu's Absen stays.
 */
export function useClockAsk(now: () => number): {
  readonly ask: boolean;
  readonly answered: () => void;
} {
  const runtime = usePayRuntime();
  const at = now();
  const key = `${runtime.userId}:${storeDayKey(at)}`;
  const [, setAnswers] = useState(0);
  const today = usePayQuery(
    (rt) => rt.query('attendanceToday', { at }).then((page) => page.rows[0]!),
    `pay.attendanceToday.${storeDayKey(at)}`,
  );
  const clockedIn =
    today.status === 'ready' && today.data.clocks.some((clock) => clock.userId === runtime.userId);
  const ask =
    signedIn.has(runtime.userId) &&
    !setsAttendance(runtime) &&
    today.status === 'ready' &&
    !clockedIn &&
    !askedToday.has(key);
  const answered = (): void => {
    askedToday.add(key);
    setAnswers((n) => n + 1);
  };
  return { ask, answered };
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
 * Which days a month's list shows: every one, those someone came late, or those with a flagged clock
 * still to be checked (only for whoever checks them).
 */
export type AttendanceFilter = 'all' | 'late' | 'open';

/** A day whose flagged clocks are being marked checked, and how it went. */
export interface DayCheck {
  readonly runner: ActionRunner;
  /**
   * Marks every flagged clock of this day checked, then `onDone`; null for someone who checks none
   * of them.
   */
  readonly check: (person: PersonDay, onDone: () => void) => (() => void) | null;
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
  const days = useMemo(
    () =>
      read.status === 'ready'
        ? attendanceDays(
            read.data,
            (id) => runtime.nameOf(id),
            flags.status === 'ready' ? (flags.data ?? []) : [],
          )
        : [],
    [read, flags, runtime],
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
                shownFilter === 'late' ? person.late > 0 : person.open.length > 0,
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
                  await conflicts.run('acknowledgeConflict', {
                    conflictId: flag.conflictId,
                    note: null,
                  });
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
    /** Earlier months go back as far as there are; a later one stops at this month. */
    earlier: () => setMonth((current) => shiftMonth(current, -1)),
    later: month < thisMonth ? () => setMonth((current) => shiftMonth(current, 1)) : null,
    filter: shownFilter,
    setFilter,
    /** The filters offered: "Belum dicek" only for whoever checks flagged clocks. */
    filters: checks ? (['all', 'late', 'open'] as const) : (['all', 'late'] as const),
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
        attendanceSheet(`${tpay('pay.attendance.download')} · ${monthText(month)}`),
        () => Promise.resolve(rows),
      ),
    tallies: lateTallies(days),
    setting: read.status === 'ready' ? read.data.setting : null,
    canSet: setsAttendance(runtime),
  };
}

const FILTER_LABEL = {
  all: 'pay.attendance.filterAll',
  late: 'pay.attendance.filterLate',
  open: 'pay.attendance.filterOpen',
} as const;

const FILTER_EMPTY = {
  all: 'pay.attendance.empty',
  late: 'pay.attendance.emptyLate',
  open: 'pay.attendance.emptyOpen',
} as const;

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
export function attendanceSheet(title: string): Sheet<AttendanceRow> {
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
        kind: 'text',
        header: tpay('pay.attendance.col.notes'),
        value: (row) => {
          const notes = flagNotes(row.person);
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
export function useAttendanceForm(current: AttendanceSetting, onDone: () => void) {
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
