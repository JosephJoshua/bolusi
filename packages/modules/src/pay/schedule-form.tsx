// "Jadwal karyawan", the same on the phone and the PC (owner decision 2026-12-24): each person's
// weekly days off and when they start, set by whoever keeps Absensi. Each app only draws it.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { parseStartTime, startTimeText } from './attendance.js';
import { tpay } from './i18n.js';
import { usePayRuntime, type PayPerson } from './runtime.js';
import { weekdayText } from './schedule-text.js';
import {
  endOf,
  ownStart,
  WEEKDAYS,
  workedDay,
  type StoreStarts,
  type Weekday,
  type WorkDay,
  type WorkWeek,
} from './schedule.js';

export { WEEKDAYS, type Weekday };
export { startPlaceholder, storeStartText, weekdayText } from './schedule-text.js';

/** How someone's start times are set: the store's, one of their own, or one for each day. */
export type StartMode = 'store' | 'own' | 'perDay';
export const START_MODES: readonly StartMode[] = ['store', 'own', 'perDay'];

function startMode(week: WorkWeek): StartMode {
  const worked = week.filter((day) => day !== 'off');
  const [first] = worked;
  const alike = worked.every(
    (day) => ownStart(day) === ownStart(first) && endOf(day) === endOf(first),
  );
  if (!alike) return 'perDay';
  return ownStart(first) === null ? 'store' : 'own';
}

/** The one time they go home on every worked day; null without one. */
function oneEnd(week: WorkWeek): number | null {
  return startMode(week) === 'perDay' ? null : endOf(week.find((day) => day !== 'off'));
}

/** "Libur Minggu · masuk 10.00": a week in one line. */
export function weekText(week: WorkWeek): string {
  const off = WEEKDAYS.filter((_, index) => week[index] === 'off').map(weekdayText);
  const mode = startMode(week);
  const own = ownStart(week.find((day) => day !== 'off'));
  const end = oneEnd(week);
  return [
    off.length === 0
      ? tpay('pay.schedule.noOff')
      : tpay('pay.schedule.offOn', { days: off.join(', ') }),
    mode === 'store'
      ? tpay('pay.schedule.startStore')
      : mode === 'own' && own !== null
        ? tpay('pay.schedule.startOwn', { time: startTimeText(own) })
        : tpay('pay.schedule.startPerDay'),
    ...(end === null ? [] : [tpay('pay.schedule.endAt', { time: startTimeText(end) })]),
  ].join(' · ');
}

/** Someone's schedule, as the list shows it. */
export interface PersonSchedule {
  readonly person: PayPerson;
  readonly week: WorkWeek;
  readonly text: string;
  /** Whether the store works in shifts, so the form asks when they go home. */
  readonly shifts: boolean;
}

/** Whether a typed time to go home reads, and comes after their own start where there is one. */
export function endsAfter(start: number | null, text: string): boolean {
  const end = parseStartTime(text);
  return end !== null && (start === null || end > start);
}

export function useScheduleForm(
  { person, week: current, shifts }: Omit<PersonSchedule, 'text'>,
  /** The store's own start on each weekday, which a day without one of their own goes by. */
  storeStarts: StoreStarts,
  onDone: (notice: string) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const initialMode = startMode(current);
  const textOf = (minutes: number | null): string =>
    minutes === null ? '' : startTimeText(minutes);
  const initialTime =
    initialMode === 'own' ? textOf(ownStart(current.find((day) => day !== 'off'))) : '';
  const [off, setOff] = useState<ReadonlySet<Weekday>>(
    () => new Set(WEEKDAYS.filter((_, index) => current[index] === 'off')),
  );
  const [mode, setMode] = useState<StartMode>(initialMode);
  const [time, setTime] = useState(initialTime);
  const [times, setTimes] = useState<readonly string[]>(() =>
    current.map((day) => textOf(ownStart(day))),
  );
  const [asksEnd, setAsksEnd] = useState(shifts);
  const [end, setEnd] = useState(() => textOf(oneEnd(current)));
  const [ends, setEnds] = useState<readonly string[]>(() =>
    current.map((day) => textOf(endOf(day))),
  );
  /** Which of the whole week's times were typed since a time for each day was last shown. */
  const [typedFor, setTypedFor] = useState({ time: false, end: false });
  const shared = (each: readonly string[]): string => {
    const worked = each.filter((_, index) => !off.has(WEEKDAYS[index]!));
    return worked.every((one) => one === worked[0]) ? (worked[0] ?? '') : '';
  };
  const typed = (index: number): string => (mode === 'own' ? time : (times[index] ?? ''));
  const typedEnd = (index: number): string =>
    !asksEnd ? '' : mode === 'perDay' ? (ends[index] ?? '') : end;
  const startOf = (index: number): number | null =>
    mode === 'store' ? null : parseStartTime(typed(index));
  /** The day as set: null where its time cannot be read, or is left to the store. */
  const dayOf = (day: Weekday, index: number): WorkDay =>
    off.has(day) ? 'off' : workedDay(startOf(index), parseStartTime(typedEnd(index)));
  const week = WEEKDAYS.map(dayOf);
  // One time of their own must be typed; a day of its own may be left to the store's.
  const unread = (day: Weekday, index: number): boolean =>
    !off.has(day) &&
    (mode === 'own' || (mode === 'perDay' && typed(index).trim() !== '')) &&
    parseStartTime(typed(index)) === null;
  // When they go home may be left empty; one typed is after the start.
  const badEnd = (day: Weekday, index: number): boolean =>
    !off.has(day) &&
    typedEnd(index).trim() !== '' &&
    !endsAfter(startOf(index) ?? storeStarts.days[index] ?? null, typedEnd(index));
  const problem =
    off.size === WEEKDAYS.length
      ? tpay('pay.schedule.noDay')
      : WEEKDAYS.some(unread)
        ? tpay('pay.attendanceSet.badStart')
        : WEEKDAYS.some(badEnd)
          ? tpay('pay.schedule.badEnd')
          : null;
  // The part that line is about: the days off, the one time, or the first day whose time is wrong.
  const wrongStart = WEEKDAYS.find(unread);
  const wrongEnd = WEEKDAYS.find(badEnd);
  const asks: 'off' | 'time' | 'end' | Weekday | null =
    off.size === WEEKDAYS.length
      ? 'off'
      : wrongStart !== undefined
        ? mode === 'own'
          ? 'time'
          : wrongStart
        : wrongEnd !== undefined
          ? mode === 'perDay'
            ? wrongEnd
            : 'end'
          : null;
  // Said under the field it is about; a field still empty is only asked for.
  const startError =
    wrongStart !== undefined && typed(WEEKDAYS.indexOf(wrongStart)).trim() !== ''
      ? tpay('pay.attendanceSet.badStart')
      : undefined;
  const endError =
    wrongStart === undefined && wrongEnd !== undefined ? tpay('pay.schedule.badEnd') : undefined;
  const submit = (): void => {
    if (problem !== null) return;
    void runner
      .run(() => runtime.run('setSchedule', { userId: person.id, week }))
      .then((result) => {
        if (result !== undefined) onDone(tpay('pay.schedule.done', { name: person.name }));
      });
  };
  return {
    runner,
    title: tpay('pay.schedule.titleWeek', { name: person.name }),
    isOff: (day: Weekday): boolean => off.has(day),
    toggleOff: (day: Weekday): void =>
      setOff((before) => {
        const next = new Set(before);
        if (!next.delete(day)) next.add(day);
        return next;
      }),
    mode,
    setMode: (next: StartMode): void => {
      // A time typed for the whole week is where a time for each day starts from; without one the
      // days keep their own.
      if (next === 'perDay' && mode !== 'perDay') {
        const spread = (whole: string, retyped: boolean) => (each: readonly string[]) =>
          each.map((one) => (retyped || one === '' ? whole : one));
        if (mode === 'own') setTimes(spread(time, typedFor.time));
        setEnds(spread(end, typedFor.end));
        setTypedFor({ time: false, end: false });
      }
      // Back from a time for each day, one they all share stays.
      if (mode === 'perDay' && next !== 'perDay') {
        setTime(shared(times));
        setEnd(shared(ends));
      }
      setMode(next);
    },
    time,
    setTime: (text: string): void => {
      setTypedFor((before) => ({ ...before, time: true }));
      setTime(text);
    },
    /** Whether the form asks when they go home: a store without shifts is not asked. */
    asksEnd,
    askEnd: (): void => setAsksEnd(true),
    end,
    setEnd: (text: string): void => {
      setTypedFor((before) => ({ ...before, end: true }));
      setEnd(text);
    },
    /** The worked days with a time each, in `perDay`. */
    days: WEEKDAYS.flatMap((day, index) =>
      off.has(day)
        ? []
        : [
            {
              day,
              index,
              timeError: day === wrongStart ? startError : undefined,
              endError: day === wrongEnd ? endError : undefined,
              time: times[index] ?? '',
              setTime: (text: string): void =>
                setTimes((before) => before.map((one, at) => (at === index ? text : one))),
              end: ends[index] ?? '',
              setEnd: (text: string): void =>
                setEnds((before) => before.map((one, at) => (at === index ? text : one))),
            },
          ],
    ),
    problem,
    /** What is still wrong, unless a field says it. */
    hint: off.size < WEEKDAYS.length && (startError ?? endError) !== undefined ? null : problem,
    timeError: startError,
    endError,
    asks,
    dirty: JSON.stringify(week) !== JSON.stringify(current) || mode !== initialMode,
    submit,
  };
}
