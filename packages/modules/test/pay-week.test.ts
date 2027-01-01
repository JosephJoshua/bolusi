// Jadwal: a day set apart from someone's week, shifts, and who is there for the repairs and the sales.
import { refusalKeyOf } from '@bolusi/core';
import { DEFAULT_STORE_WEEK, storeDayOf, addStoreDays } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import type { AttendanceRead } from '../src/pay/attendance-queries.js';
import {
  isDayOff,
  startFor,
  STORE_WEEK,
  worksInShifts,
  workOn,
  zWorkWeek,
  zWorkWeekV1,
  type ScheduleSet,
  type WorkDay,
  type WorkWeek,
} from '../src/pay/schedule.js';
import { mondayOf, sidesOf, weekBoard, type DaySide } from '../src/pay/week-board.js';
import { NO_HOURS_SET } from '../src/repair/store-hours.js';
import { openRepairHarness } from './support/repair-harness.js';

// 2026-12-07 is a Monday.
const MONDAY = '2026-12-07';
const noon = (day: string): number => Date.parse(`${day}T03:00:00Z`);
const week = (over: Readonly<Record<number, WorkDay>>): WorkWeek =>
  STORE_WEEK.map((one, index) => over[index] ?? one);

describe('one day apart from the week', () => {
  const starts = [{ from: 0, startMinutes: 480, graceMinutes: 0 }];
  const schedules: readonly ScheduleSet[] = [
    { userId: 'Ani', from: 0, week: week({ 6: 'off' }) },
    // The Sunday worked from ten, the Monday before it off.
    { userId: 'Ani', from: 1, day: '2026-12-13', work: 600 },
    { userId: 'Ani', from: 1, day: '2026-12-07', work: 'off' },
    { userId: 'Ani', from: 1, day: '2026-12-14', work: 'off' },
    { userId: 'Ani', from: 2, day: '2026-12-14', work: 'usual' },
  ];
  const start = (day: string, userId = 'Ani') =>
    startFor(starts, schedules, NO_HOURS_SET, userId, noon(day))?.startMinutes ?? null;

  test('the day set goes before the week, and only that day', () => {
    expect(isDayOff(schedules, 'Ani', '2026-12-13')).toBe(false);
    expect(start('2026-12-13')).toBe(600);
    expect(isDayOff(schedules, 'Ani', '2026-12-20')).toBe(true);
    expect(isDayOff(schedules, 'Ani', '2026-12-07')).toBe(true);
    expect(start('2026-12-07')).toBeNull();
    expect(isDayOff(schedules, 'Budi', '2026-12-07')).toBe(false);
  });

  test('"usual" gives the day back to the week', () => {
    expect(isDayOff(schedules, 'Ani', '2026-12-14')).toBe(false);
    expect(start('2026-12-14')).toBe(480);
  });
});

describe('shifts', () => {
  test('an end comes after the start; weeks recorded before shifts still read', () => {
    const ok = (day: unknown) => zWorkWeek.safeParse([day, ...STORE_WEEK.slice(1)]).success;
    expect(ok({ start: 480, end: 960 })).toBe(true);
    expect(ok({ start: null, end: 960 })).toBe(true);
    expect(ok({ start: 960, end: 960 })).toBe(false);
    expect(ok({ start: 480, end: 1440 })).toBe(false);
    expect(ok({ start: 480 })).toBe(false);
    expect(zWorkWeekV1.safeParse(week({ 0: 'off', 1: 600 })).success).toBe(true);
    expect(zWorkWeekV1.safeParse(week({ 0: { start: 480, end: 960 } })).success).toBe(false);
  });

  test('lateness goes by the shift’s start, the store’s where it has none', () => {
    const set = (day: WorkDay): readonly ScheduleSet[] => [
      { userId: 'Ani', from: 0, week: week({ 0: day }) },
    ];
    const start = (day: WorkDay) =>
      startFor(
        [{ from: 0, startMinutes: 480, graceMinutes: 0 }],
        set(day),
        NO_HOURS_SET,
        'Ani',
        noon(MONDAY),
      )?.startMinutes;
    expect(start({ start: 840, end: 1320 })).toBe(840);
    expect(start({ start: null, end: 960 })).toBe(480);
  });

  test('a store works in shifts while someone’s schedule has an end now', () => {
    const shift = week({ 0: { start: 480, end: 960 } });
    expect(worksInShifts([{ userId: 'Ani', from: 0, week: week({ 0: 600 }) }])).toBe(false);
    expect(worksInShifts([{ userId: 'Ani', from: 0, week: shift }])).toBe(true);
    expect(
      worksInShifts([
        { userId: 'Ani', from: 0, week: shift },
        { userId: 'Ani', from: 1, week: STORE_WEEK },
      ]),
    ).toBe(false);
  });
});

describe('the store’s week', () => {
  const rules = (over: Partial<AttendanceRead> = {}) => ({
    starts: [{ from: 0, startMinutes: 480, graceMinutes: 0 }],
    schedules: [],
    hours: NO_HOURS_SET,
    leaves: [],
    ...over,
  });
  const person = (name: string, ...sides: DaySide[]) => ({ person: { id: name, name }, sides });
  const leave = (userId: string, hours: { from: number; to: number } | null) => ({
    id: 'l',
    userId,
    name: userId,
    kind: 'izin' as const,
    fromDay: MONDAY,
    toDay: MONDAY,
    hours,
    note: null,
    createdBy: 'o',
    createdAt: 0,
  });
  const board = (
    over: Partial<AttendanceRead>,
    people = [person('Siti', 'sales'), person('Budi', 'repair')],
  ) => weekBoard(rules(over), MONDAY, people);

  test('a week runs from its Monday', () => {
    expect([MONDAY, '2026-12-13', '2026-12-14'].map(mondayOf)).toEqual([
      MONDAY,
      MONDAY,
      '2026-12-14',
    ]);
  });

  test('sides come from what someone may do', () => {
    expect(sidesOf((id) => id === 'repair.work')).toEqual(['repair']);
    expect(sidesOf(() => true)).toEqual(['repair', 'sales']);
    expect(sidesOf(() => false)).toEqual([]);
  });

  test('repairs come first, and a day off leaves that side with nobody', () => {
    const { rows, days } = board({
      schedules: [{ userId: 'Budi', from: 0, week: week({ 6: 'off' }) }],
    });
    expect(rows.map((row) => row.person.name)).toEqual(['Budi', 'Siti']);
    expect(days.map((one) => one.present.repair)).toEqual([1, 1, 1, 1, 1, 1, 0]);
    expect(days.map((one) => one.present.sales)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    // Without shifts nobody is said to leave early.
    expect(days.flatMap((one) => one.gaps.sales)).toEqual([]);
  });

  test('a side nobody here looks after is not asked for; a closed day asks for none', () => {
    const closed = DEFAULT_STORE_WEEK.map((one, index) => (index === 6 ? null : one));
    const { sides, days, rows } = board(
      { hours: { ...NO_HOURS_SET, weeks: [{ from: 0, week: closed }] } },
      [person('Budi', 'repair')],
    );
    expect(sides).toEqual(['repair']);
    expect(days[6]).toMatchObject({ closed: true, gaps: { repair: [] } });
    expect(rows[0]!.cells[6]!.state).toBe('none');
  });

  test('leave all day counts as away; an izin of some hours leaves those hours empty', () => {
    const all = board({ leaves: [leave('Budi', null)] });
    expect(all.rows[0]!.cells[0]).toMatchObject({ state: 'leave' });
    expect(all.days[0]!.present.repair).toBe(0);
    const some = board({ leaves: [leave('Budi', { from: 600, to: 720 })] });
    expect(some.rows[0]!.cells[0]).toMatchObject({ state: 'works', startMinutes: 480 });
    expect(some.days[0]!.gaps).toEqual({ repair: [{ from: 600, to: 720 }], sales: [] });
  });

  test('with shifts the hours from opening to closing with nobody are said', () => {
    const shifts = (ani: WorkDay, budi: WorkDay) =>
      weekBoard(
        rules({
          schedules: [
            { userId: 'Ani', from: 0, week: week({ 0: ani }) },
            { userId: 'Budi', from: 0, week: week({ 0: budi }) },
          ],
        }),
        MONDAY,
        [person('Ani', 'repair'), person('Budi', 'repair')],
      ).days[0]!.gaps.repair;
    // Open from 08.00 to 22.00.
    expect(shifts({ start: 480, end: 900 }, { start: 840, end: 1320 })).toEqual([]);
    expect(shifts({ start: 480, end: 720 }, { start: 840, end: 1200 })).toEqual([
      { from: 720, to: 840 },
      { from: 1200, to: 1320 },
    ]);
    expect(shifts({ start: 540, end: 720 }, 'off')).toEqual([
      { from: 480, to: 540 },
      { from: 720, to: 1320 },
    ]);
    // Whoever has no end stays until the store closes.
    expect(shifts({ start: 480, end: 720 }, 600)).toEqual([]);
    // The store opens later than someone's end now: nobody works those hours.
    expect(shifts({ start: null, end: 420 }, 'off')).toEqual([{ from: 480, to: 1320 }]);
  });

  test('a day before someone’s first week says neither its start nor its end', () => {
    const { rows } = board({
      schedules: [
        {
          userId: 'Budi',
          from: noon(addStoreDays(MONDAY, 2)),
          week: STORE_WEEK.map(() => ({ start: 600, end: 900 })),
        },
      ],
    });
    expect(rows[0]!.cells.slice(0, 3).map((one) => [one.startMinutes, one.endMinutes])).toEqual([
      [480, null],
      [480, null],
      [600, 900],
    ]);
  });
});

describe('setting one day', () => {
  test('whoever keeps Absensi sets it, for staff, not for themselves, and not once it is over', async () => {
    const h = await openRepairHarness(9611);
    const today = storeDayOf(h.now());
    const set = (userId: string, by: string, day = today, work: unknown = 'off') =>
      h.pay('setWorkDay', { userId, day, work }, by).then(
        () => null,
        (e: unknown) => refusalKeyOf(e) ?? 'refused',
      );
    expect(await set(h.technicianId, h.cashierId)).toBe('refused');
    expect(await set(h.managerId, h.managerId)).toBe('pay.refusal.ownSchedule');
    expect(await set('0191e000-0000-7000-8000-0000000c9999', h.managerId)).toBe(
      'pay.refusal.notStaff',
    );
    expect(await set(h.cashierId, h.managerId, addStoreDays(today, -1))).toBe(
      'pay.refusal.dayOver',
    );
    expect(await set(h.cashierId, h.managerId)).toBeNull();
    const read = async () =>
      (
        (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId))
          .rows[0] as AttendanceRead
      ).schedules;
    expect(workOn(await read(), h.cashierId, today)).toBe('off');
    expect(workOn(await read(), h.cashierId, addStoreDays(today, 7))).toBeNull();
    // A new week for that weekday takes the day set apart with it.
    h.advance(1000);
    await h.pay(
      'setSchedule',
      { userId: h.cashierId, week: [...STORE_WEEK], usualOn: today },
      h.managerId,
    );
    expect(workOn(await read(), h.cashierId, today)).toBeNull();
    await h.close();
  });
});
