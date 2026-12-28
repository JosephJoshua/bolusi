// "Jadwal karyawan", the same on the phone and the PC (owner decision 2026-12-24): each person's
// weekly days off and when they start, set by whoever keeps Absensi. Each app only draws it.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { parseStartTime, startTimeText } from './attendance.js';
import { tpay } from './i18n.js';
import { usePayQuery, usePayRuntime, type PayPerson } from './runtime.js';
import { weekdayText } from './schedule-text.js';
import { WEEKDAYS, weekNow, type Weekday, type WorkDay, type WorkWeek } from './schedule.js';

export { WEEKDAYS, type Weekday };
export { startPlaceholder, storeStartText, weekdayText } from './schedule-text.js';

/** How someone's start times are set: the store's, one of their own, or one for each day. */
export type StartMode = 'store' | 'own' | 'perDay';
export const START_MODES: readonly StartMode[] = ['store', 'own', 'perDay'];

function startMode(week: WorkWeek): StartMode {
  const worked = week.filter((day) => day !== 'off');
  if (worked.every((day) => day === null)) return 'store';
  return worked.every((day) => day === worked[0]) ? 'own' : 'perDay';
}

/** "Libur Minggu · masuk 10.00": a week in one line. */
export function weekText(week: WorkWeek): string {
  const off = WEEKDAYS.filter((_, index) => week[index] === 'off').map(weekdayText);
  const mode = startMode(week);
  const own = week.find((day) => typeof day === 'number');
  return [
    off.length === 0
      ? tpay('pay.schedule.noOff')
      : tpay('pay.schedule.offOn', { days: off.join(', ') }),
    mode === 'store'
      ? tpay('pay.schedule.startStore')
      : mode === 'own' && typeof own === 'number'
        ? tpay('pay.schedule.startOwn', { time: startTimeText(own) })
        : tpay('pay.schedule.startPerDay'),
  ].join(' · ');
}

/** Someone's schedule, as the list shows it. */
export interface PersonSchedule {
  readonly person: PayPerson;
  readonly week: WorkWeek;
  readonly text: string;
}

/** The week of everyone given, for whoever keeps Absensi. */
export function useSchedules(people: readonly PayPerson[]) {
  const [tries, setTries] = useState(0);
  const read = usePayQuery(
    async (rt) => (await rt.query('schedules', {})).rows,
    `pay.schedules.${String(tries)}`,
  );
  const rows: readonly PersonSchedule[] =
    read.status === 'ready'
      ? people.map((person) => {
          const week = weekNow(read.data, person.id);
          return { person, week, text: weekText(week) };
        })
      : [];
  return { read, rows, retry: () => setTries((n) => n + 1) };
}

export function useScheduleForm(
  { person, week: current }: Pick<PersonSchedule, 'person' | 'week'>,
  onDone: (notice: string) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const initialMode = startMode(current);
  const textOf = (day: WorkDay | undefined): string =>
    typeof day === 'number' ? startTimeText(day) : '';
  const initialTime = initialMode === 'own' ? textOf(current.find((day) => day !== 'off')) : '';
  const [off, setOff] = useState<ReadonlySet<Weekday>>(
    () => new Set(WEEKDAYS.filter((_, index) => current[index] === 'off')),
  );
  const [mode, setMode] = useState<StartMode>(initialMode);
  const [time, setTime] = useState(initialTime);
  const [times, setTimes] = useState<readonly string[]>(() => current.map(textOf));
  const typed = (index: number): string => (mode === 'own' ? time : (times[index] ?? ''));
  /** The day as set: null where its time cannot be read, or is left to the store. */
  const dayOf = (day: Weekday, index: number): WorkDay =>
    off.has(day) ? 'off' : mode === 'store' ? null : parseStartTime(typed(index));
  const week = WEEKDAYS.map(dayOf);
  // One time of their own must be typed; a day of its own may be left to the store's.
  const unread = (day: Weekday, index: number): boolean =>
    !off.has(day) &&
    (mode === 'own' || (mode === 'perDay' && typed(index).trim() !== '')) &&
    parseStartTime(typed(index)) === null;
  const problem =
    off.size === WEEKDAYS.length
      ? tpay('pay.schedule.noDay')
      : WEEKDAYS.some(unread)
        ? tpay('pay.attendanceSet.badStart')
        : null;
  // The part that line is about: the days off, the one time, or the first day whose time is wrong.
  const asks: 'off' | 'time' | Weekday | null =
    off.size === WEEKDAYS.length
      ? 'off'
      : mode === 'own' && problem !== null
        ? 'time'
        : (WEEKDAYS.find(unread) ?? null);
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
    title: tpay('pay.schedule.titleFor', { name: person.name }),
    isOff: (day: Weekday): boolean => off.has(day),
    toggleOff: (day: Weekday): void =>
      setOff((before) => {
        const next = new Set(before);
        if (!next.delete(day)) next.add(day);
        return next;
      }),
    mode,
    setMode: (next: StartMode): void => {
      // The one time typed is where a time for each day starts from.
      if (next === 'perDay' && mode === 'own') setTimes(WEEKDAYS.map(() => time));
      setMode(next);
    },
    time,
    setTime,
    /** The worked days with a time each, in `perDay`. */
    days: WEEKDAYS.flatMap((day, index) =>
      off.has(day)
        ? []
        : [
            {
              day,
              index,
              time: times[index] ?? '',
              setTime: (text: string): void =>
                setTimes((before) => before.map((one, at) => (at === index ? text : one))),
            },
          ],
    ),
    problem,
    asks,
    dirty: JSON.stringify(week) !== JSON.stringify(current) || mode !== initialMode,
    submit,
  };
}
