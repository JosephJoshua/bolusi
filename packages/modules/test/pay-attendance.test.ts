// Attendance ("Absen", owner decision 2026-12-10): a clock in or out with one's own photo, the place
// the device signed onto the op kept as evidence and judged against the store's spot (far is flagged,
// never refused), and who came late counted on read from the store's start time and a 10-minute grace.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { NO_HOURS_SET } from '../src/repair/store-hours.js';
import { DEFAULT_STORE_WEEK, STORE_UTC_OFFSET_MS, type SignedOperation } from '@bolusi/schemas';

import { PAY_OP, PAY_PERMISSION } from '../src/pay/index.js';
import { leaveRecordedPayload } from '../src/pay/operations.js';
import {
  DEMO_FAR_CLOCK_ID,
  DEMO_TIME_OFF_CLOCK_ID,
  demoAttendance,
  demoTimeOffReached,
} from '../src/pay/attendance-demo.js';
import { tpay } from '../src/pay/i18n.js';
import {
  CORRECTION_MAX_DAYS,
  clockDistance,
  inIndonesia,
  lateMinutes,
  parseSpot,
  parseStartTime,
  spotText,
} from '../src/pay/attendance.js';
import { attendanceDays, lateTallies } from '../src/pay/attendance-days.js';
import { dayNotes, parseGrace, spotMapUrl } from '../src/pay/attendance-view.js';
import type { AttendanceRead, ClockRow } from '../src/pay/attendance-queries.js';
import {
  STORE_WEEK,
  isDayOff,
  startFor,
  zWorkWeek,
  type WorkDay,
  type WorkWeek,
} from '../src/pay/schedule.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

initI18n({ locale: 'id' });

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

/** A moment on 2026-12-10 at hh.mm, store time (WIT). */
function at(hours: number, minutes: number): number {
  return Date.UTC(2026, 11, 10, hours, minutes) - STORE_UTC_OFFSET_MS;
}

const STORE = { latE6: -861_453, lngE6: 134_062_042 };

describe('late and far', () => {
  test('late counts from the start time, after a 10-minute grace, in store time', () => {
    const eight = { startMinutes: 8 * 60, graceMinutes: 10 };
    expect(lateMinutes(at(7, 55), eight)).toBe(0);
    expect(lateMinutes(at(8, 10), eight)).toBe(0);
    expect(lateMinutes(at(8, 11), eight)).toBe(11);
    expect(lateMinutes(at(9, 30), eight)).toBe(90);
  });

  test('the owner’s grace decides when late starts; none makes a minute late', () => {
    const strict = { startMinutes: 8 * 60, graceMinutes: 0 };
    expect(lateMinutes(at(8, 0), strict)).toBe(0);
    expect(lateMinutes(at(8, 1), strict)).toBe(1);
    const easy = { startMinutes: 8 * 60, graceMinutes: 30 };
    expect(lateMinutes(at(8, 30), easy)).toBe(0);
    expect(lateMinutes(at(8, 31), easy)).toBe(31);
    expect(parseGrace('15')).toBe(15);
    expect(parseGrace(' 0 ')).toBe(0);
    expect(parseGrace('121')).toBeNull();
    expect(parseGrace('5.5')).toBeNull();
    expect(parseGrace('')).toBeNull();
  });

  test('a spot outside Indonesia is refused as mistyped', () => {
    expect(inIndonesia(STORE)).toBe(true);
    // Merauke, Sabang.
    expect(inIndonesia(parseSpot('-8.4932, 140.4018')!)).toBe(true);
    expect(inIndonesia(parseSpot('5.8926, 95.3238')!)).toBe(true);
    // The minus sign lost: the Pacific north of the equator, still fine; 0,0 and a swapped pair are not.
    expect(inIndonesia(parseSpot('0, 0')!)).toBe(false);
    expect(inIndonesia(parseSpot('-0.861453, 34.062042')!)).toBe(false);
    expect(spotMapUrl(STORE)).toBe('https://maps.google.com/?q=-0.861453,134.062042');
  });

  test('far is beyond 300 m once the fix’s own doubt is taken off; no fix or no spot is never far', () => {
    const near = { spot: { latE6: -861_453, lngE6: 134_063_042 }, accuracyMeters: 10 };
    expect(clockDistance(near, STORE)).toEqual({ meters: 111, far: false });
    const away = { spot: { latE6: -861_453, lngE6: 134_072_042 }, accuracyMeters: 20 };
    expect(clockDistance(away, STORE)?.far).toBe(true);
    // A rough fix indoors whose circle reaches the store is not flagged.
    expect(clockDistance({ ...away, accuracyMeters: 900 }, STORE)?.far).toBe(false);
    expect(clockDistance(null, STORE)).toBeNull();
    expect(clockDistance(near, null)).toBeNull();
  });

  test('times and spots are read as people type and paste them', () => {
    expect(parseStartTime('08.00')).toBe(480);
    expect(parseStartTime('8:30')).toBe(510);
    expect(parseStartTime('9')).toBe(540);
    expect(parseStartTime('24.00')).toBeNull();
    expect(parseStartTime('pagi')).toBeNull();
    expect(parseSpot('-0.861453, 134.062042')).toEqual(STORE);
    expect(spotText(STORE)).toBe('-0.861453, 134.062042');
    expect(parseSpot('-0.86 134.06')).toBeNull();
    expect(parseSpot('95, 10')).toBeNull();
  });

  test('a day per person: first in, last out, late on the first in; tallies count the late days', () => {
    const clock = (id: string, userId: string, kind: 'in' | 'out', when: number): ClockRow => ({
      id,
      userId,
      name: userId,
      kind,
      at: when,
      photo: null,
      place: null,
      distance: null,
      added: null,
    });
    const read: AttendanceRead = {
      setting: { startMinutes: 8 * 60, graceMinutes: 10, spot: null },
      starts: [{ from: 0, startMinutes: 8 * 60, graceMinutes: 10 }],
      clocks: [
        clock('a', 'Ani', 'in', at(8, 25)),
        clock('b', 'Budi', 'in', at(7, 58)),
        clock('c', 'Ani', 'out', at(12, 0)),
        clock('d', 'Ani', 'in', at(13, 0)),
        clock('e', 'Budi', 'out', at(17, 0)),
        clock('f', 'Ani', 'in', at(8, 40) + 86_400_000),
      ],
      schedules: [],
      hours: NO_HOURS_SET,
      leaves: [],
      firstClocks: [],
    };
    const days = attendanceDays(read, () => null);
    expect(days.map((day) => day.day)).toEqual(['2026-12-11', '2026-12-10']);
    // First in first.
    const [budi, ani] = days[1]!.people;
    expect(ani?.name).toBe('Ani');
    expect(ani?.late).toBe(25);
    expect(ani?.inNow).toBe(true);
    expect(ani?.lastOut).toBeNull();
    expect(budi?.late).toBe(0);
    expect(budi?.lastOut?.id).toBe('e');
    expect(lateTallies(days)).toEqual([
      {
        userId: 'Ani',
        name: 'Ani',
        times: 2,
        minutes: 65,
        absent: 0,
        leave: { cuti: 0, izin: 0, sakit: 0, libur: 0 },
      },
    ]);
  });

  test('a day the store opened counts someone missing unless they had leave; closed days and days before they started never', () => {
    const day = 86_400_000;
    const clock = (id: string, userId: string, when: number): ClockRow => ({
      id,
      userId,
      name: userId,
      kind: 'in',
      at: when,
      photo: null,
      place: null,
      distance: null,
      added: null,
    });
    // Ani clocks every day from the 8th; Budi started on the 9th, was sick on the 10th and 11th, and
    // did not come on the 12th; nobody came on the 13th (the store was shut). Cici never clocked.
    const read: AttendanceRead = {
      setting: { startMinutes: null, graceMinutes: 10, spot: null },
      starts: [],
      clocks: [
        clock('a8', 'Ani', at(8, 0) - 2 * day),
        clock('a9', 'Ani', at(8, 0) - day),
        clock('b9', 'Budi', at(8, 0) - day),
        clock('a10', 'Ani', at(8, 0)),
        clock('a11', 'Ani', at(8, 0) + day),
        clock('a12', 'Ani', at(8, 0) + 2 * day),
        clock('a14', 'Ani', at(8, 0) + 4 * day),
      ],
      schedules: [],
      hours: NO_HOURS_SET,
      leaves: [
        {
          id: 'l1',
          userId: 'Budi',
          kind: 'sakit',
          fromDay: '2026-12-10',
          toDay: '2026-12-11',
          note: 'Demam',
          createdBy: 'Owner',
          createdAt: at(9, 0),
        },
      ],
      firstClocks: [
        { userId: 'Ani', at: at(8, 0) - 2 * day },
        { userId: 'Budi', at: at(8, 0) - day },
      ],
    };
    const staff = [
      { id: 'Ani', name: 'Ani' },
      { id: 'Budi', name: 'Budi' },
      { id: 'Cici', name: 'Cici' },
    ];
    const days = attendanceDays(read, () => null, [], {
      firstDay: '2026-12-01',
      lastDay: '2026-12-31',
      // The 14th is today: not over, so nobody is missing on it yet.
      today: '2026-12-14',
      staff,
    });
    const byDay = new Map(days.map((one) => [one.day, one.people]));
    expect(byDay.has('2026-12-13')).toBe(false);
    expect(byDay.get('2026-12-08')?.map((one) => one.userId)).toEqual(['Ani']);
    const sick = byDay.get('2026-12-10')?.find((one) => one.userId === 'Budi');
    expect(sick).toMatchObject({ absent: false, leave: { kind: 'sakit' } });
    const missed = byDay.get('2026-12-12')?.find((one) => one.userId === 'Budi');
    expect(missed).toMatchObject({ absent: true, leave: null, clocks: [] });
    expect(dayNotes(missed!)).toEqual([tpay('pay.attendance.absent')]);
    expect(byDay.get('2026-12-14')?.map((one) => one.userId)).toEqual(['Ani']);
    expect(lateTallies(days)).toEqual([
      {
        userId: 'Budi',
        name: 'Budi',
        times: 0,
        minutes: 0,
        absent: 1,
        leave: { cuti: 0, izin: 0, sakit: 2, libur: 0 },
      },
    ]);
    // Without the month (today's screen) nobody is listed away.
    expect(
      attendanceDays(read, () => null).every((one) => one.people.every((p) => !p.absent)),
    ).toBe(true);
  });

  test('flagged clocks still to check stay on the day until checked; the distance is said once', () => {
    const far: ClockRow = {
      id: 'far',
      userId: 'Ani',
      name: 'Ani',
      kind: 'out',
      at: at(17, 0),
      photo: null,
      place: { spot: STORE, accuracyMeters: 10 },
      distance: { meters: 2_400, far: true },
      added: null,
    };
    const read: AttendanceRead = {
      setting: { startMinutes: null, graceMinutes: 10, spot: STORE },
      starts: [],
      clocks: [far],
      schedules: [],
      hours: NO_HOURS_SET,
      leaves: [],
      firstClocks: [],
    };
    const flag = {
      conflictId: 'c1',
      clock: far,
      why: 'far' as const,
      detectedAt: 0,
      syncedAt: null,
    };
    const [open] = attendanceDays(read, () => null, [flag])[0]!.people;
    expect(open?.open.map((one) => one.conflictId)).toEqual(['c1']);
    expect(dayNotes(open!)).toEqual([tpay('pay.attendance.farOut')]);
    // Once checked the flag is gone from the read: the day keeps its note but leaves "Belum dicek".
    const [checked] = attendanceDays(read, () => null, [])[0]!.people;
    expect(checked?.open).toEqual([]);
  });

  test('a clock in is judged by the start time in force then, so a later change never rewrites it', () => {
    const clock = (id: string, when: number): ClockRow => ({
      id,
      userId: 'Ani',
      name: 'Ani',
      kind: 'in',
      at: when,
      photo: null,
      place: null,
      distance: null,
      added: null,
    });
    const day = 86_400_000;
    const read: AttendanceRead = {
      // Now 09.00; it was 08.00 from the morning of the 10th, and nothing before that.
      setting: { startMinutes: 9 * 60, graceMinutes: 30, spot: null },
      starts: [
        { from: at(6, 0), startMinutes: 8 * 60, graceMinutes: 10 },
        { from: at(6, 0) + 2 * day, startMinutes: 9 * 60, graceMinutes: 30 },
      ],
      clocks: [
        clock('before', at(8, 40) - day),
        clock('eight', at(8, 40)),
        clock('nine', at(9, 25) + 2 * day),
      ],
      schedules: [],
      hours: NO_HOURS_SET,
      leaves: [],
      firstClocks: [],
    };
    const late = attendanceDays(read, () => null).map((one) => one.people[0]?.late);
    // Newest day first: 09.25 under 09.00 with 30 minutes' grace is on time; 08.40 under 08.00 with
    // 10 is 40 minutes late (the later grace does not reach back); before any start time, nobody is.
    expect(late).toEqual([0, 40, 0]);
    expect(startFor(read.starts, [], 'Ani', at(5, 0))).toBeNull();
  });
});

describe('leave', () => {
  test('a first day that is no date is refused, never an error the server would answer to its whole batch', () => {
    const payload = (fromDay: string) => ({
      userId: '01920000-0000-7000-8000-000000000001',
      kind: 'sakit',
      fromDay,
      days: 1,
      note: null,
    });
    expect(leaveRecordedPayload.safeParse(payload('2026-12-10')).success).toBe(true);
    for (const day of ['besok', '2026-13-45', '2026-02-31']) {
      expect(leaveRecordedPayload.safeParse(payload(day)).success).toBe(false);
    }
  });

  test('whoever keeps Absensi records leave for staff, never their own; it is read with the month and taken away', async () => {
    const h = await harness(9605);
    const leave = {
      userId: h.cashierId,
      kind: 'sakit',
      fromDay: '2026-12-10',
      days: 2,
      note: 'Demam',
    };
    // A cashier keeps no Absensi.
    await expect(
      h.pay('recordLeave', { ...leave, userId: h.technicianId }, h.cashierId),
    ).rejects.toBeInstanceOf(DomainError);
    // A Manajer does not excuse their own day.
    const own = await h.pay('recordLeave', { ...leave, userId: h.managerId }, h.managerId).then(
      () => null,
      (e: unknown) => refusalKeyOf(e),
    );
    expect(own).toBe('pay.refusal.ownLeave');
    await expect(h.pay('recordLeave', { ...leave, days: 32 }, h.managerId)).rejects.toBeInstanceOf(
      DomainError,
    );
    await expect(
      h.pay('recordLeave', { ...leave, fromDay: '2026-02-30' }, h.managerId),
    ).rejects.toBeInstanceOf(DomainError);
    const { leaveId } = (await h.pay('recordLeave', leave, h.managerId)) as { leaveId: string };
    const month = {
      from: Date.UTC(2026, 11, 1) - STORE_UTC_OFFSET_MS,
      to: Date.UTC(2027, 0, 1) - STORE_UTC_OFFSET_MS,
    };
    const read = (await h.payQuery('attendance', month, h.storeOwnerId)).rows[0] as AttendanceRead;
    expect(read.leaves).toMatchObject([
      {
        id: leaveId,
        userId: h.cashierId,
        kind: 'sakit',
        fromDay: '2026-12-10',
        toDay: '2026-12-11',
        note: 'Demam',
        createdBy: h.managerId,
      },
    ]);
    // A month it does not reach reads none.
    const november = { from: Date.UTC(2026, 10, 1) - STORE_UTC_OFFSET_MS, to: month.from };
    expect(
      ((await h.payQuery('attendance', november, h.storeOwnerId)).rows[0] as AttendanceRead).leaves,
    ).toEqual([]);
    await h.pay('voidLeave', { id: leaveId }, h.storeOwnerId);
    const after = (await h.payQuery('attendance', month, h.storeOwnerId)).rows[0] as AttendanceRead;
    expect(after.leaves).toEqual([]);
  });
});

describe('a week of their own', () => {
  const day = 86_400_000;
  const clock = (id: string, userId: string, when: number, kind: 'in' | 'out' = 'in') =>
    ({
      id,
      userId,
      name: userId,
      kind,
      at: when,
      photo: null,
      place: null,
      distance: null,
      added: null,
    }) satisfies ClockRow;
  // 2026-12-10 is a Thursday.
  const week = (over: Readonly<Record<number, WorkDay>>): WorkWeek =>
    STORE_WEEK.map((one, index) => over[index] ?? one);

  test('a week needs a day worked, and seven of them', () => {
    expect(zWorkWeek.safeParse(STORE_WEEK).success).toBe(true);
    expect(zWorkWeek.safeParse(week({ 0: 'off', 5: 600 })).success).toBe(true);
    expect(zWorkWeek.safeParse(STORE_WEEK.map(() => 'off')).success).toBe(false);
    expect(zWorkWeek.safeParse(STORE_WEEK.slice(1)).success).toBe(false);
    expect(zWorkWeek.safeParse(week({ 0: 24 * 60 })).success).toBe(false);
  });

  test('their own start time comes before the store’s, with the store’s grace; a day off has none', () => {
    const starts = [{ from: 0, startMinutes: 480, graceMinutes: 5 }];
    const schedules = [{ userId: 'Ani', from: 0, week: week({ 3: 600, 4: 'off' }) }];
    expect(startFor(starts, schedules, 'Ani', at(8, 0))).toEqual({
      startMinutes: 600,
      graceMinutes: 5,
    });
    expect(startFor(starts, schedules, 'Budi', at(8, 0))?.startMinutes).toBe(480);
    expect(startFor(starts, schedules, 'Ani', at(8, 0) + day)).toBeNull();
    // Without a store start time their own still counts.
    expect(startFor([], schedules, 'Ani', at(8, 0))?.startMinutes).toBe(600);
  });

  test('a later schedule never rewrites the days before it', () => {
    const schedules = [
      { userId: 'Ani', from: at(12, 0) - 7 * day, week: week({ 3: 'off' }) },
      // Set at noon on Thursday the 10th: Thursdays are worked from that day on.
      { userId: 'Ani', from: at(12, 0), week: week({ 4: 'off' }) },
    ];
    expect(isDayOff(schedules, 'Ani', '2026-12-03')).toBe(true);
    expect(isDayOff(schedules, 'Ani', '2026-12-10')).toBe(false);
    expect(isDayOff(schedules, 'Ani', '2026-12-04')).toBe(false);
    expect(isDayOff(schedules, 'Ani', '2026-12-11')).toBe(true);
    // Before the first one: by the first. Someone else has none.
    expect(isDayOff(schedules, 'Ani', '2026-11-26')).toBe(true);
    expect(isDayOff(schedules, 'Budi', '2026-12-03')).toBe(false);
  });

  test('a day off is no missed day; a day never closed is said once it is over', () => {
    const read: AttendanceRead = {
      setting: { startMinutes: null, graceMinutes: 10, spot: null },
      starts: [],
      schedules: [{ userId: 'Ani', from: 0, week: week({ 4: 'off' }) }],
      hours: NO_HOURS_SET,
      leaves: [],
      clocks: [
        clock('a10', 'Ani', at(8, 0)),
        clock('b10', 'Budi', at(8, 0)),
        clock('b10o', 'Budi', at(17, 0), 'out'),
        clock('b11', 'Budi', at(8, 0) + day),
        clock('a12', 'Ani', at(8, 0) + 2 * day),
      ],
      firstClocks: [
        { userId: 'Ani', at: at(8, 0) },
        { userId: 'Budi', at: at(8, 0) },
      ],
    };
    const days = attendanceDays(read, () => null, [], {
      firstDay: '2026-12-01',
      lastDay: '2026-12-31',
      today: '2026-12-12',
      staff: ['Ani', 'Budi'].map((id) => ({ id, name: id })),
    });
    const person = (one: string, id: string) =>
      days.find((entry) => entry.day === one)?.people.find((entry) => entry.userId === id);
    expect(person('2026-12-10', 'Ani')).toMatchObject({ unclosed: true, inNow: false });
    expect(person('2026-12-10', 'Budi')).toMatchObject({ unclosed: false });
    expect(person('2026-12-11', 'Ani')).toMatchObject({ dayOff: true, absent: false });
    // Nothing to look into: the row says the day off in its own words.
    expect(dayNotes(person('2026-12-11', 'Ani')!)).toEqual([]);
    // Today is not over.
    expect(person('2026-12-12', 'Ani')).toMatchObject({ unclosed: false, inNow: true });
    expect(lateTallies(days).some((tally) => tally.absent > 0)).toBe(false);
  });

  test('nobody is missing or late on a day the store is closed; new hours leave earlier days alone', () => {
    const closedFridays = {
      from: at(8, 0) + day,
      week: DEFAULT_STORE_WEEK.map((o, i) => (i === 4 ? null : o)),
    };
    const read = (hours: AttendanceRead['hours']): AttendanceRead => ({
      setting: { startMinutes: 480, graceMinutes: 10, spot: null },
      starts: [{ from: 0, startMinutes: 480, graceMinutes: 10 }],
      schedules: [],
      hours,
      leaves: [],
      clocks: [
        clock('a10', 'Ani', at(8, 0)),
        clock('b10', 'Budi', at(8, 0)),
        clock('b11', 'Budi', at(9, 0) + day),
      ],
      firstClocks: [
        { userId: 'Ani', at: at(8, 0) },
        { userId: 'Budi', at: at(8, 0) },
      ],
    });
    const friday = (hours: AttendanceRead['hours']) => {
      const days = attendanceDays(read(hours), () => null, [], {
        firstDay: '2026-12-01',
        lastDay: '2026-12-31',
        today: '2026-12-14',
        staff: ['Ani', 'Budi'].map((id) => ({ id, name: id })),
      });
      const people = days.find((one) => one.day === '2026-12-11')!.people;
      return {
        missing: people.filter((one) => one.absent).map((one) => one.userId),
        late: people.find((one) => one.userId === 'Budi')!.late,
      };
    };
    expect(friday(NO_HOURS_SET)).toEqual({ missing: ['Ani'], late: 60 });
    const holiday = { id: 'c', fromDay: '2026-12-11', toDay: '2026-12-12', note: null, addedAt: 0 };
    expect(friday({ ...NO_HOURS_SET, closures: [holiday] })).toEqual({ missing: [], late: 0 });
    expect(friday({ ...NO_HOURS_SET, weeks: [closedFridays] })).toEqual({ missing: [], late: 0 });
    // Set the week after: that Friday the store was open.
    const later = { ...closedFridays, from: at(8, 0) + 4 * day };
    expect(friday({ ...NO_HOURS_SET, weeks: [later] })).toEqual({ missing: ['Ani'], late: 60 });
  });

  test('whoever keeps Absensi sets it for staff, never for themselves; anyone reads what they are judged by', async () => {
    const h = await harness(9606);
    const set = (userId: string, by: string) =>
      h.pay('setSchedule', { userId, week: week({ 0: 'off' }) }, by).then(
        () => null,
        (e: unknown) => refusalKeyOf(e) ?? 'refused',
      );
    expect(await set(h.technicianId, h.cashierId)).not.toBeNull();
    expect(await set(h.managerId, h.managerId)).toBe('pay.refusal.ownSchedule');
    expect(await set('0191e000-0000-7000-8000-0000000c9999', h.managerId)).toBe(
      'pay.refusal.notStaff',
    );
    expect(await set(h.cashierId, h.managerId)).toBeNull();
    const today = (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId))
      .rows[0] as AttendanceRead;
    expect(today.schedules).toMatchObject([{ userId: h.cashierId, week: week({ 0: 'off' }) }]);
    await expect(h.payQuery('schedules', {}, h.cashierId)).rejects.toBeInstanceOf(DomainError);
  });
});

describe('a forgotten clock', () => {
  const key = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (e: unknown) => refusalKeyOf(e) ?? 'refused',
    );

  test('added by whoever keeps Absensi, never for themselves, ahead of time or too long ago', async () => {
    const h = await harness(9607);
    const add = (over: object, by = h.managerId) =>
      h.pay(
        'correctClock',
        { userId: h.cashierId, kind: 'out', at: h.now() - 60_000, note: 'Lupa absen', ...over },
        by,
      );
    expect(await key(add({}, h.cashierId))).not.toBeNull();
    expect(await key(add({ userId: h.managerId }))).toBe('pay.refusal.ownClock');
    expect(await key(add({ at: h.now() + 3_600_000 }))).toBe('pay.refusal.clockTime');
    expect(await key(add({ at: h.now() - (CORRECTION_MAX_DAYS + 1) * 86_400_000 }))).toBe(
      'pay.refusal.clockTime',
    );
    const { correctionId } = (await add({})) as { correctionId: string };
    const month = { from: 0, to: h.now() + 1 };
    const read = async () =>
      (await h.payQuery('attendance', month, h.storeOwnerId)).rows[0] as AttendanceRead;
    expect((await read()).clocks).toMatchObject([
      {
        id: correctionId,
        userId: h.cashierId,
        kind: 'out',
        photo: null,
        added: { by: h.managerId, note: 'Lupa absen' },
      },
    ]);
    const remove = (by: string) => key(h.pay('voidClockCorrection', { id: correctionId }, by));
    expect(await remove(h.cashierId)).not.toBeNull();
    expect(await remove(h.storeOwnerId)).toBeNull();
    expect(await remove(h.storeOwnerId)).toBe('pay.refusal.alreadyVoided');
    expect((await read()).clocks).toEqual([]);
  });

  test('a day left open is asked about the next day, until its clock out is added', async () => {
    const h = await harness(9608);
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const inAt = h.now();
    const asked = async (days: number) =>
      (await h.payQuery('unclosedDay', { at: inAt + days * 86_400_000 }, h.cashierId)).rows;
    // The same day is still going on.
    expect(await asked(0)).toEqual([]);
    expect(await asked(1)).toHaveLength(1);
    expect(await asked(9)).toEqual([]);
    h.advance(3_600_000);
    await h.pay(
      'correctClock',
      { userId: h.cashierId, kind: 'out', at: h.now(), note: 'Lupa' },
      h.managerId,
    );
    expect(await asked(1)).toEqual([]);
  });
});

describe('clocking', () => {
  test('anyone at the store clocks with their own photo; Absensi is the owners’ and Manajer’s', async () => {
    const h = await harness(9601);
    const photo = h.photo(1);
    await h.pay('clock', { kind: 'in', photo }, h.cashierId);
    const today = (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId))
      .rows[0] as AttendanceRead;
    expect(today.clocks).toHaveLength(1);
    expect(today.clocks[0]).toMatchObject({
      userId: h.cashierId,
      kind: 'in',
      photo: { mediaId: photo.mediaId },
      // The harness device has no fix: recorded without a place, never judged.
      place: null,
      distance: null,
      added: null,
    });
    await expect(
      h.payQuery('attendance', { from: 0, to: h.now() + 1 }, h.cashierId),
    ).rejects.toBeInstanceOf(DomainError);
    const month = (await h.payQuery('attendance', { from: 0, to: h.now() + 1 }, h.storeOwnerId))
      .rows[0] as AttendanceRead;
    expect(month.clocks).toHaveLength(1);
    // Manajer runs the store day to day: Absensi is theirs too (Joseph 2026-12-11).
    const managed = (await h.payQuery('attendance', { from: 0, to: h.now() + 1 }, h.managerId))
      .rows[0] as AttendanceRead;
    expect(managed.clocks).toHaveLength(1);
    await expect(
      h.payQuery('attendance', { from: 0, to: h.now() + 1 }, h.technicianId),
    ).rejects.toBeInstanceOf(DomainError);
  });

  test('a photo someone else took, or taken on another device, is refused', async () => {
    const h = await harness(9602);
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const op = (await h.ownOps()).filter((o) => o.type === PAY_OP.clocked).at(-1)!;
    const refusal = (payload: Record<string, unknown>) =>
      h
        .checkRule({
          ...op,
          entityId: '0191e000-0000-7000-8000-0000000c1001',
          payload: { ...(op.payload as object), ...payload },
        } as SignedOperation)
        .then(
          () => null,
          (e: unknown) => refusalKeyOf(e),
        );
    const photo = {
      ...(op.payload as { photo: Record<string, unknown> }).photo,
      mediaId: '0191e000-0000-7000-8000-0000000c2001',
    };
    expect(await refusal({ photo })).toBeNull();
    expect(await refusal({ photo: { ...photo, userId: h.technicianId } })).toBe(
      'pay.refusal.notOwnPhoto',
    );
    expect(
      await refusal({ photo: { ...photo, deviceId: '0191e000-0000-7000-8000-00000000d0d0' } }),
    ).toBe('pay.refusal.notOwnPhoto');
  });

  test('a clock takes a new photo: not one an earlier clock used, nor one taken long before', async () => {
    const h = await harness(9604);
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const op = (await h.ownOps()).filter((o) => o.type === PAY_OP.clocked).at(-1)!;
    const used = (op.payload as { photo: { capturedAt: number } & Record<string, unknown> }).photo;
    const refusal = (photo: Record<string, unknown>) =>
      h
        .checkRule({
          ...op,
          entityId: '0191e000-0000-7000-8000-0000000c1002',
          payload: { ...(op.payload as object), photo },
        } as SignedOperation)
        .then(
          () => null,
          (e: unknown) => refusalKeyOf(e),
        );
    // The morning's selfie, used again to clock out (or by a friend who knows the PIN).
    expect(await refusal(used)).toBe('pay.refusal.stalePhoto');
    const fresh = { ...used, mediaId: '0191e000-0000-7000-8000-0000000c2002' };
    expect(await refusal(fresh)).toBeNull();
    expect(await refusal({ ...fresh, capturedAt: used.capturedAt - 6 * 60_000 })).toBe(
      'pay.refusal.stalePhoto',
    );
    expect(await refusal({ ...fresh, capturedAt: used.capturedAt + 2 * 60_000 })).toBe(
      'pay.refusal.stalePhoto',
    );
  });

  test('only an owner sets the start time and spot; the place on the op is judged against it', async () => {
    const h = await harness(9603);
    await expect(
      h.pay('setAttendance', { startMinutes: 480, graceMinutes: 5, spot: STORE }, h.cashierId),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      h.pay('setAttendance', { startMinutes: 480, graceMinutes: 121, spot: STORE }, h.storeOwnerId),
    ).rejects.toBeInstanceOf(DomainError);
    await h.pay(
      'setAttendance',
      { startMinutes: 480, graceMinutes: 5, spot: STORE },
      h.storeOwnerId,
    );
    const setting = (await h.payQuery('attendanceSetting', {}, h.cashierId)).rows[0];
    expect(setting).toEqual({ startMinutes: 480, graceMinutes: 5, spot: STORE });

    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const op = (await h.ownOps()).filter((o) => o.type === PAY_OP.clocked).at(-1)!;
    // The same clock as another phone 2 km away would have signed it.
    const far = {
      ...op,
      id: '0191e000-0000-7000-8000-0000000c2001',
      deviceId: '0191e000-0000-7000-8000-0000000c2003',
      seq: 1,
      entityId: '0191e000-0000-7000-8000-0000000c2002',
      location: { lat: -0.861453, lng: 134.080042, accuracyMeters: 25 },
    } as SignedOperation;
    await h.deliverPulled(far, 9000);
    const read = (await h.payQuery('attendance', { from: 0, to: h.now() + 1 }, h.storeOwnerId))
      .rows[0] as AttendanceRead;
    const flagged = read.clocks.find((clock) => clock.id === far.entityId);
    expect(flagged?.place).toEqual({
      spot: { latE6: -861_453, lngE6: 134_080_042 },
      accuracyMeters: 25,
    });
    expect(flagged?.distance?.far).toBe(true);
    expect(read.clocks.find((clock) => clock.id === op.entityId)?.distance).toBeNull();
  });
});

describe('the Absensi demo', () => {
  // A Monday: the store shut yesterday (Sunday), so the demo's "yesterday" is Saturday.
  for (const [name, now] of [
    ['a Monday', Date.UTC(2026, 11, 21, 3)],
    ['a Wednesday', Date.UTC(2026, 11, 16, 3)],
  ] as const) {
    test(`on ${name} only Maria's one missed day is missing`, () => {
      const demo = demoAttendance({
        now,
        actor: () => ({ userId: 'u-andi', permissions: [PAY_PERMISSION.attendance] }),
        notify: () => undefined,
      });
      const day = (at: number) => new Date(at + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10);
      const today = day(now);
      const read = demo.queries['attendance']!({
        from: Date.UTC(2026, 11, 1) - STORE_UTC_OFFSET_MS,
        to: now,
      })[0] as AttendanceRead;
      const staff = ['u-siti', 'u-budi', 'u-yosua', 'u-maria'].map((id) => ({ id, name: id }));
      const days = attendanceDays(read, () => null, [], {
        firstDay: '2026-12-01',
        lastDay: '2026-12-31',
        today,
        staff,
      });
      const absent = days.flatMap((one) =>
        one.people.filter((person) => person.absent).map((person) => `${one.day} ${person.userId}`),
      );
      expect(absent).toHaveLength(1);
      expect(absent[0]).toMatch(/ u-maria$/);
      // The far clock out and the late-reaching clock in are on the last open day, never a Sunday.
      const marked = read.clocks.filter((clock) =>
        [DEMO_FAR_CLOCK_ID, DEMO_TIME_OFF_CLOCK_ID].includes(clock.id),
      );
      expect(
        marked.map((clock) => new Date(clock.at + STORE_UTC_OFFSET_MS).getUTCDay()),
      ).not.toContain(0);
      expect(day(demoTimeOffReached(now))).toBe(day(marked[0]!.at));
    });
  }
});
