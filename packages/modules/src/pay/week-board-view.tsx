// "Jadwal", the same on the phone and the PC: the store's week read and stepped through, and one
// day of one person changed from it, for that date alone or for every such weekday. Each app only
// draws it.
import { formatDayInText, formatShortDate, keepNumbersWhole } from '@bolusi/i18n';
import { addStoreDays, storeDayBounds, storeDayOf, STORE_UTC_OFFSET_MS } from '@bolusi/schemas';
import { useMemo, useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';
import type { LeaveRow } from './attendance-queries.js';
import { parseStartTime, startTimeText } from './attendance.js';
import { everExpected, hoursText, leaveKindText } from './attendance-days.js';
import { expectedStaff } from './attendance-view.js';
import { PAY_PERMISSION } from './constants.js';
import { setsAttendance } from './access.js';
import { tpay } from './i18n.js';
import { usePayQuery, usePayRuntime } from './runtime.js';
import { endsAfter, weekText, type PersonSchedule } from './schedule-form.js';
import { weekdayText } from './schedule-text.js';
import {
  dayChange,
  endOf,
  ownStart,
  sameDay,
  storeStarts,
  WEEKDAYS,
  weekdayIndex,
  weekNow,
  workedDay,
  worksInShifts,
  type WorkDay,
  type WorkWeek,
} from './schedule.js';
import { awayOn } from './work-days.js';
import {
  mondayOf,
  sidesOf,
  weekBoard,
  type DaySide,
  type WeekCell,
  type WeekDay,
  type WeekRow,
} from './week-board.js';

export type { DaySide, WeekBoard, WeekCell, WeekDay, WeekRow } from './week-board.js';

/** A store day's moment, its noon on the store's clock. */
export const weekDayMoment = (day: string): number =>
  Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;

const weekdayOf = (day: string): string => weekdayText(WEEKDAYS[weekdayIndex(day)]!);

/** "Senin, 1 Des", or "Senin, hari ini" and "Selasa, besok". */
export const weekDayHeading = (day: string, now: number): string =>
  keepNumbersWhole(`${weekdayOf(day)}, ${formatDayInText(weekDayMoment(day), now)}`);

export const weekDayDate = (day: string, now: number): string =>
  formatShortDate(weekDayMoment(day), now);
export const weekDayName = weekdayOf;

export const sideText = (side: DaySide): string => tpay(`pay.week.side.${side}`);

/** What someone looks after here: "Servisan", "Servisan dan penjualan"; null for neither. */
export function sidesText(sides: readonly DaySide[]): string | null {
  if (sides.length === 0) return null;
  return sides.length === 1 ? sideText(sides[0]!) : tpay('pay.week.bothSides');
}

/** "08.00 – 16.00", breaking before the dash where there is no room; "Masuk, pulang 16.00". */
function shiftText(start: number | null, end: number | null): string {
  const from = start === null ? null : startTimeText(start);
  if (end === null) return from ?? tpay('pay.week.works');
  const to = startTimeText(end);
  return from === null ? tpay('pay.week.worksUntil', { time: to }) : `${from} –\u00a0${to}`;
}

/** "08.00", "Libur", "Sakit": what a day says of someone. */
export function cellText({ state, startMinutes, endMinutes, leave }: WeekCell): string {
  switch (state) {
    case 'off':
      return tpay('pay.week.off');
    case 'leave':
      return leave === null ? '' : leaveKindText(leave.kind);
    case 'none':
      return '–';
    case 'works':
      return shiftText(startMinutes, endMinutes);
  }
}

/** "Hanya 2 Des": what was set for that date alone; null where their week stands. */
export const cellChanged = ({ state, changed, day }: WeekCell, now: number): string | null =>
  changed && (state === 'works' || state === 'off')
    ? tpay('pay.week.changed', { date: weekDayDate(day, now) })
    : null;

/** The izin of some hours on a day they work: "Izin 10.00 sampai 12.00". */
export const cellNote = ({ state, leave }: WeekCell): string | null =>
  state === 'works' && leave?.hours != null
    ? `${leaveKindText(leave.kind)} ${hoursText(leave.hours)}`
    : null;

/** Nobody for a side on a day the store is open. */
export const uncovered = ({ closed, present }: WeekDay, side: DaySide): boolean =>
  !closed && present[side] === 0;

/** "17.00 – 22.00": the hours a side has nobody, on a day it has someone; empty without any. */
export const gapTexts = ({ gaps }: WeekDay, side: DaySide): readonly string[] =>
  (gaps[side] ?? []).map(({ from, to }) => shiftText(from, to));

/** Two dates of a week, the month said once where they share it; it never breaks. */
function periodText(from: string, to: string): string {
  const [day = from, ...month] = from.split(/\s/);
  const shared = month.join(' ') === to.split(/\s/).slice(1).join(' ');
  return keepNumbersWhole(`${shared ? day : from}\u00a0– ${to}`).replaceAll(' ', '\u00a0');
}

export function useWeekBoard(now: () => number) {
  const runtime = usePayRuntime();
  const today = storeDayOf(now());
  const thisWeek = mondayOf(today);
  const [monday, setMonday] = useState(thisWeek);
  const [tries, setTries] = useState(0);
  const key = `${monday}.${String(tries)}`;
  const read = usePayQuery(
    (rt) =>
      rt
        .query('attendance', {
          from: storeDayBounds(weekDayMoment(monday)).start,
          to: storeDayBounds(weekDayMoment(addStoreDays(monday, 6))).end,
        })
        .then((page) => page.rows[0]!),
    `pay.week.${key}`,
  );
  const staff = usePayQuery((rt) => expectedStaff(rt), `pay.week.staff.${String(tries)}`);
  // Whoever left still stands in the weeks they worked.
  const former = usePayQuery((rt) => rt.formerStaff(), 'pay.week.formerStaff');
  const people = useMemo(
    () =>
      staff.status !== 'ready'
        ? []
        : everExpected(staff.data, former.status === 'ready' ? former.data : []).filter(
            (person) =>
              !Array.from({ length: 7 }, (_, index) => addStoreDays(monday, index)).every((day) =>
                awayOn(person.away ?? [], day),
              ),
          ),
    [staff, former, monday],
  );
  const board = useMemo(
    () =>
      read.status === 'ready' && staff.status === 'ready'
        ? weekBoard(
            read.data,
            monday,
            people.map((person) => ({
              person,
              sides: sidesOf((permission) => runtime.colleagueHasPermission(person.id, permission)),
            })),
          )
        : null,
    [read, staff, people, monday, runtime],
  );
  const keeps = runtime.hasPermission(PAY_PERMISSION.attendance) && runtime.visiting !== true;
  const schedules = read.status === 'ready' ? read.data.schedules : [];
  const scheduleOf = (row: WeekRow): PersonSchedule => {
    const week = weekNow(schedules, row.person.id);
    return { person: row.person, week, text: weekText(week), shifts: worksInShifts(schedules) };
  };
  const sets = (row: WeekRow): boolean =>
    keeps &&
    row.person.id !== runtime.userId &&
    staff.status === 'ready' &&
    staff.data.some((person) => person.id === row.person.id);
  const at = (day: string): string => weekDayDate(day, now());
  return {
    /** What is not ready yet, the staff before the week; null once the board is. */
    read: staff.status === 'ready' ? read : staff,
    retry: () => setTries((n) => n + 1),
    board,
    today,
    /** "20 – 26 Jul", "30 Nov – 6 Des". */
    period: periodText(at(monday), at(addStoreDays(monday, 6))),
    isThisWeek: monday === thisWeek,
    previous: () => setMonday((current) => addStoreDays(current, -7)),
    next: () => setMonday((current) => addStoreDays(current, 7)),
    toThisWeek: () => setMonday(thisWeek),
    setting: read.status === 'ready' ? read.data.setting : null,
    hours: read.status === 'ready' ? read.data.hours : null,
    starts:
      read.status === 'ready'
        ? storeStarts(read.data.setting.startMinutes, read.data.hours)
        : storeStarts(null, { weeks: [] }),
    canSetStart: setsAttendance(runtime) && runtime.visiting !== true,
    /** Whom leave may be recorded for: staff, without the reader themself. */
    others:
      keeps && staff.status === 'ready'
        ? staff.data.filter((person) => person.id !== runtime.userId)
        : [],
    /** Whether this reader sets someone's week: never their own. */
    keeps: (row: WeekRow): boolean => sets(row),
    isOwn: (row: WeekRow): boolean => row.person.id === runtime.userId,
    /** Whether they change that day of it: one not over yet, on which the store is open. */
    changes: (row: WeekRow, cell: WeekCell): boolean =>
      sets(row) && cell.day >= today && cell.state !== 'none',
    scheduleOf,
    dayOf: (row: WeekRow, cell: WeekCell): DayPicked => ({
      ...scheduleOf(row),
      cell,
      change: dayChange(schedules, row.person.id, cell.day),
      storeStart: storeStarts(
        read.status === 'ready' ? read.data.setting.startMinutes : null,
        read.status === 'ready' ? read.data.hours : { weeks: [] },
      ).days[weekdayIndex(cell.day)]!,
    }),
  };
}

/** One person's day opened to be changed, with the week it stands in. */
export interface DayPicked extends PersonSchedule {
  readonly cell: WeekCell;
  /** What was set for that date alone; undefined where their week stands. */
  readonly change: WorkDay | undefined;
  /** When the store starts that weekday; null where it is not set. */
  readonly storeStart: number | null;
}

/** The day's whole leave, which is changed in place of the day itself. */
export const leaveOf = ({ cell }: DayPicked): LeaveRow | null =>
  cell.state === 'leave' ? cell.leave : null;

/** A change for that date alone, or for the weekday from now on. */
export type DayScope = 'day' | 'every';
export const DAY_SCOPES: readonly DayScope[] = ['day', 'every'];

/** "masuk 08.00", "libur". */
function workText(work: WorkDay, storeStart: number | null): string {
  if (work === 'off') return tpay('pay.week.usualOff');
  const start = ownStart(work) ?? storeStart;
  const end = endOf(work);
  return [
    start === null
      ? tpay('pay.week.usualWork')
      : tpay('pay.week.usualWorkAt', { time: startTimeText(start) }),
    ...(end === null ? [] : [tpay('pay.schedule.endAt', { time: startTimeText(end) })]),
  ].join(', ');
}

export function useDayForm(
  { person, week, cell, change, storeStart, shifts }: DayPicked,
  now: () => number,
  onDone: (notice: string) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const index = weekdayIndex(cell.day);
  const usual: WorkDay = week[index] ?? null;
  const current: WorkDay = change === undefined ? usual : change;
  const [scope, setScope] = useState<DayScope>('day');
  const [works, setWorks] = useState(current !== 'off');
  const started = current === 'off' ? usual : current;
  const first = ownStart(started) ?? storeStart;
  const [time, setTime] = useState(first === null ? '' : startTimeText(first));
  const firstEnd = endOf(started);
  const [asksEnd, setAsksEnd] = useState(shifts);
  const [end, setEnd] = useState(firstEnd === null ? '' : startTimeText(firstEnd));
  const typed = parseStartTime(time);
  // Left as it was, the time stays theirs or the store's; typed as the store's, it moves with it.
  const start = typed === ownStart(started) || typed !== storeStart ? typed : null;
  const picked: WorkDay = !works ? 'off' : workedDay(start, asksEnd ? parseStartTime(end) : null);
  const nextWeek: WorkWeek = week.map((day, at) => (at === index ? picked : day));
  const badTime = works && time.trim() !== '' && typed === null;
  const badEnd = works && asksEnd && end.trim() !== '' && !endsAfter(typed ?? storeStart, end);
  const problem = badTime
    ? tpay('pay.attendanceSet.badStart')
    : badEnd
      ? tpay('pay.schedule.badEnd')
      : scope === 'every' && nextWeek.every((day) => day === 'off')
        ? tpay('pay.schedule.noDay')
        : null;
  const dirty =
    problem !== null ||
    (scope === 'day' ? !sameDay(picked, current) : !sameDay(picked, usual) || change !== undefined);
  const submit = (): void => {
    if (problem !== null || !dirty) return;
    const userId = person.id;
    void runner
      .run(() =>
        scope === 'every'
          ? runtime.run('setSchedule', {
              userId,
              week: [...nextWeek],
              usualOn: change === undefined ? null : cell.day,
            })
          : runtime.run('setWorkDay', {
              userId,
              day: cell.day,
              work: sameDay(picked, usual) ? 'usual' : picked,
            }),
      )
      .then((result) => {
        if (result !== undefined) onDone(tpay('pay.schedule.done', { name: person.name }));
      });
  };
  return {
    runner,
    title: tpay('pay.schedule.titleFor', { name: person.name }),
    heading: weekDayHeading(cell.day, now()),
    works,
    setWorks,
    time,
    setTime,
    /** Whether the form asks when they go home: a store without shifts is not asked. */
    asksEnd,
    askEnd: (): void => setAsksEnd(true),
    end,
    setEnd,
    scope,
    setScope,
    scopeText: (one: DayScope): string =>
      one === 'day'
        ? tpay('pay.week.appliesDay', { date: weekDayDate(cell.day, now()) })
        : tpay('pay.week.appliesEvery', { weekday: weekdayOf(cell.day) }),
    /** What their week says, while this date differs from it. */
    usually:
      change === undefined ? null : tpay('pay.week.usually', { text: workText(usual, storeStart) }),
    problem,
    badTime,
    badEnd,
    dirty,
    submit,
  };
}
