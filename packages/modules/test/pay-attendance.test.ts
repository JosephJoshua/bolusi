// Attendance ("Absen", owner decision 2026-12-10): a clock in or out with one's own photo, the place
// the device signed onto the op kept as evidence and judged against the store's spot (far is flagged,
// never refused), and who came late counted on read from the store's start time and a 10-minute grace.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { NO_HOURS_SET } from '../src/repair/store-hours.js';
import {
  DEFAULT_STORE_WEEK,
  STORE_UTC_OFFSET_MS,
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  type SignedOperation,
} from '@bolusi/schemas';

import { PAY_APPROVAL_KIND } from '../src/pay/constants.js';
import { PAY_OP, PAY_PERMISSION } from '../src/pay/index.js';
import { leaveRecordedPayload } from '../src/pay/operations.js';
import {
  DEMO_FAR_CLOCK_ID,
  DEMO_TIME_OFF_CLOCK_ID,
  demoAttendance,
  demoTimeOffReached,
} from '../src/pay/attendance-demo.js';
import { registerPayCatalog, tpay } from '../src/pay/i18n.js';
import enPayCatalog from '../src/pay/i18n/en.json' with { type: 'json' };
import idPayCatalog from '../src/pay/i18n/id.json' with { type: 'json' };
import {
  CORRECTION_MAX_DAYS,
  clockDistance,
  clockDistanceThen,
  inIndonesia,
  lateMinutes,
  parseSpot,
  parseStartTime,
  spotText,
} from '../src/pay/attendance.js';
import {
  attendanceDays,
  elsewhereText,
  everExpected,
  lateTallies,
  workTallies,
  workNotes,
  type ElsewhereDays,
} from '../src/pay/attendance-days.js';
import {
  attendanceRows,
  attendanceSheet,
  dayNotes,
  leaveRemoveText,
  leaveText,
  parseGrace,
  spotMapUrl,
} from '../src/pay/attendance-view.js';
import { describePayApproval } from '../src/pay/approval-copy.js';
import { readFarClocks } from '../src/pay/attendance-flags.js';
import { clockMoment, clockProblem, clocksNow, closesShift, openDays } from '../src/pay/shifts.js';
import type { AttendanceRead, ClockRow, LeaveRow } from '../src/pay/attendance-queries.js';
import {
  STORE_WEEK,
  isDayOff,
  startFor,
  storeStarts,
  zWorkWeek,
  type WorkDay,
  type WorkWeek,
} from '../src/pay/schedule.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

initI18n({ locale: 'id' });
registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(
  seed: number,
  options?: Parameters<typeof openRepairHarness>[2],
): Promise<RepairHarness> {
  const h = await openRepairHarness(seed, undefined, options);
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
        partDays: 0,
      },
    ]);
    // Their hours are between each coming in and going home, without the time away at noon; one
    // still in counts none for it.
    expect(workTallies(days)).toEqual([
      { userId: 'Ani', name: 'Ani', days: 2, minutes: 215, unclosed: 0 },
      { userId: 'Budi', name: 'Budi', days: 1, minutes: 542, unclosed: 0 },
    ]);
    expect(workNotes({ userId: 'Ani', name: 'Ani', days: 2, minutes: 215, unclosed: 1 })).toEqual([
      '2 hari',
      '1 hari belum dihitung: lupa absen pulang',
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
          hours: null,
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
        partDays: 0,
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
      conflictIds: ['c1'],
      clock: far,
      why: 'far' as const,
      detectedAt: 0,
      syncedAt: null,
    };
    const [open] = attendanceDays(read, () => null, [flag])[0]!.people;
    expect(open?.open.flatMap((one) => one.conflictIds)).toEqual(['c1']);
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
    expect(startFor(read.starts, [], NO_HOURS_SET, 'Ani', at(5, 0))).toBeNull();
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
      fromMinutes: null,
      toMinutes: null,
      replaces: null,
    });
    expect(leaveRecordedPayload.safeParse(payload('2026-12-10')).success).toBe(true);
    for (const day of ['besok', '2026-13-45', '2026-02-31']) {
      expect(leaveRecordedPayload.safeParse(payload(day)).success).toBe(false);
    }
  });

  test('an izin may be for some hours of one day; nothing else may', () => {
    const fits = (over: object): boolean =>
      leaveRecordedPayload.safeParse({
        userId: '01920000-0000-7000-8000-000000000001',
        kind: 'izin',
        fromDay: '2026-12-10',
        days: 1,
        note: null,
        fromMinutes: 480,
        toMinutes: 600,
        replaces: null,
        ...over,
      }).success;
    expect(fits({})).toBe(true);
    expect(fits({ kind: 'sakit' })).toBe(false);
    expect(fits({ days: 2 })).toBe(false);
    expect(fits({ toMinutes: 480 })).toBe(false);
    expect(fits({ toMinutes: null })).toBe(false);
  });

  test('an izin of some hours moves the start, and leaves the rest of the day to come in', async () => {
    const h = await harness(9612);
    const izin = {
      userId: h.cashierId,
      kind: 'izin',
      fromDay: '2026-12-10',
      days: 1,
      note: null,
      fromMinutes: 480,
      toMinutes: 600,
    };
    await h.pay('recordLeave', izin, h.managerId);
    const month = {
      from: Date.UTC(2026, 11, 1) - STORE_UTC_OFFSET_MS,
      to: Date.UTC(2027, 0, 1) - STORE_UTC_OFFSET_MS,
    };
    const { leaves } = (await h.payQuery('attendance', month, h.storeOwnerId))
      .rows[0] as AttendanceRead;
    expect(leaves).toMatchObject([{ hours: { from: 480, to: 600 } }]);
    const DAY = 86_400_000;
    const ofDay = (clocks: readonly (readonly [string, number])[], start = 480) =>
      attendanceDays(
        {
          setting: { startMinutes: start, graceMinutes: 10, spot: null },
          starts: [{ from: 0, startMinutes: start, graceMinutes: 10 }],
          schedules: [],
          hours: NO_HOURS_SET,
          clocks: clocks.map(([userId, when], n) => ({
            id: String(n),
            userId,
            name: null,
            kind: 'in' as const,
            at: when,
            photo: null,
            place: null,
            distance: null,
            added: null,
          })),
          leaves,
          firstClocks: [{ userId: h.cashierId, at: at(8, 0) - 9 * DAY }],
        },
        () => 'Ani',
        [],
        {
          firstDay: '2026-12-01',
          lastDay: '2026-12-31',
          today: '2026-12-12',
          staff: [{ id: h.cashierId, name: 'Ani' }],
        },
      )
        .find(({ day }) => day === '2026-12-10')!
        .people.find(({ userId }) => userId === h.cashierId)!;
    // Late only from ten o'clock, when the izin ends.
    expect(ofDay([[h.cashierId, at(10, 5)]]).late).toBe(0);
    expect(ofDay([[h.cashierId, at(10, 30)]]).late).toBe(30);
    // One later in the day does not excuse a late start.
    expect(ofDay([[h.cashierId, at(7, 40)]], 420).late).toBe(40);
    // Come in only as it ended: late for the hour before it, not for the izin; within the grace, not at all.
    expect(ofDay([[h.cashierId, at(10, 0)]], 420).late).toBe(60);
    expect(ofDay([[h.cashierId, at(10, 0)]], 475).late).toBe(0);
    // Never came in, though the store was open: missing, with the izin still shown.
    const never = ofDay([[h.managerId, at(8, 0)]]);
    expect(never).toMatchObject({ absent: true, leave: { kind: 'izin' } });
    const [tally] = lateTallies([{ day: '2026-12-10', start: at(0, 0), people: [never] }]);
    expect(tally).toMatchObject({ absent: 1, partDays: 1, leave: { izin: 0 } });
    // Whole days stay as they were.
    expect(leaveText({ ...leaves[0]! })).toBe('Izin 08.00 sampai 10.00');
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
        hours: null,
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
    expect(startFor(starts, schedules, NO_HOURS_SET, 'Ani', at(8, 0))).toEqual({
      startMinutes: 600,
      graceMinutes: 5,
    });
    expect(startFor(starts, schedules, NO_HOURS_SET, 'Budi', at(8, 0))?.startMinutes).toBe(480);
    expect(startFor(starts, schedules, NO_HOURS_SET, 'Ani', at(8, 0) + day)).toBeNull();
    // Without a store start time their own still counts.
    expect(startFor([], schedules, NO_HOURS_SET, 'Ani', at(8, 0))?.startMinutes).toBe(600);
  });

  test('the store’s start time moves with a day it opens later or earlier than usual', () => {
    const starts = [{ from: 0, startMinutes: 465, graceMinutes: 10 }];
    // Eight o'clock most days; ten on Thursdays, seven on Fridays, closed on Saturdays.
    const opens = DEFAULT_STORE_WEEK.map((one, index) =>
      index === 5 ? null : { ...one!, open: index === 3 ? 600 : index === 4 ? 420 : one!.open },
    );
    const hours = { ...NO_HOURS_SET, weeks: [{ from: at(12, 0) - 7 * day, week: opens }] };
    const start = (days: number, schedules: Parameters<typeof startFor>[1] = []) =>
      startFor(starts, schedules, hours, 'Ani', at(9, 0) + days * day)?.startMinutes;
    expect([start(-1), start(0), start(1)]).toEqual([465, 585, 405]);
    // The week before it was set, the store opened at the same time every day.
    expect(start(-14)).toBe(465);
    // Their own time stays as it is.
    expect(start(0, [{ userId: 'Ani', from: 0, week: week({ 3: 540 }) }])).toBe(540);
    expect(storeStarts(465, hours)).toEqual({
      usual: 465,
      days: [465, 465, 465, 585, 405, null, 465],
    });
    expect(storeStarts(465, NO_HOURS_SET).days).toEqual(Array.from({ length: 7 }, () => 465));
    // Whoever came at half past eight that Thursday was early, and late the day before.
    const late = (days: number) =>
      attendanceDays(
        {
          setting: { startMinutes: 465, graceMinutes: 10, spot: null },
          starts,
          schedules: [],
          hours,
          clocks: [clock('c1', 'Ani', at(8, 30) + days * day)],
          leaves: [],
          firstClocks: [],
        },
        (id) => id,
      )[0]!.people[0]!.late;
    expect([late(-1), late(0)]).toEqual([45, 0]);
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
    // Someone in at 15.00 the day before is still at work at 00.30, and forgot by noon.
    const night = (now: number) =>
      attendanceDays(
        {
          ...read,
          clocks: [{ ...read.clocks[0]!, userId: 'Ani', kind: 'in', at: at(15, 0) }],
        },
        () => null,
        [],
        {
          firstDay: '2026-12-01',
          lastDay: '2026-12-31',
          today: storeDayOf(now),
          now,
          staff: [],
        },
      )[0]!.people[0]!;
    expect(night(at(24, 30))).toMatchObject({ unclosed: false, inNow: true });
    expect(night(at(36, 0))).toMatchObject({ unclosed: true, inNow: false });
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

  test('on a shared device it takes the approval PIN, added or approved; turning one down does not', async () => {
    let proven = false;
    const h = await harness(9617, { decisionProven: () => proven });
    const input = { userId: h.cashierId, kind: 'in', at: h.now() - 60_000, note: 'Lupa absen' };
    const ask = () =>
      h.approvals(
        'requestApproval',
        { kind: PAY_APPROVAL_KIND.clockCorrection, input, reason: 'Lupa absen' },
        h.cashierId,
      );
    const waiting = async () =>
      (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows.find(
        (row) => row.status === 'waiting',
      )!.id;
    const answer = async (command: 'approveRequest' | 'rejectRequest') =>
      key(h.approvals(command, { requestId: await waiting() }, h.managerId));
    const needsPin = 'platform.refusal.decisionNeedsPin';
    expect(await key(h.pay('correctClock', input, h.managerId))).toBe(needsPin);
    // Asking for it is no decision, nor is leaving the day as it was.
    await ask();
    expect(await answer('approveRequest')).toBe(needsPin);
    expect(await answer('rejectRequest')).toBeNull();
    // Nothing else of Absensi asks for it.
    const leave = { userId: h.cashierId, kind: 'izin', fromDay: '2026-12-10', days: 1, note: null };
    expect(await key(h.pay('recordLeave', leave, h.managerId))).toBeNull();
    await ask();
    proven = true;
    expect(await answer('approveRequest')).toBeNull();
  });

  test('leave is asked for by its own person, and approving records it', async () => {
    const h = await harness(9630);
    const today = storeDayOf(h.now());
    const input = {
      userId: h.cashierId,
      kind: 'cuti',
      fromDay: addStoreDays(today, 3),
      days: 2,
      note: 'Pulang kampung',
      fromMinutes: null,
      toMinutes: null,
    };
    const ask = (over: object, by: string) =>
      key(
        h.approvals(
          'requestApproval',
          { kind: PAY_APPROVAL_KIND.leave, input: { ...input, ...over }, reason: 'Pulang kampung' },
          by,
        ),
      );
    expect(await ask({}, h.managerId)).toBe('approvals.refusal.cannotAsk');
    expect(await ask({}, h.cashierId)).toBeNull();
    expect(await ask({ kind: 'izin' }, h.cashierId)).toBe('approvals.refusal.alreadyAsked');
    const waiting = async () =>
      (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows.filter(
        (row: { status: string }) => row.status === 'waiting',
      );
    const [asked] = await waiting();
    expect(describePayApproval(asked)).toMatchObject({ amount: '2 hari' });
    const answer = (by: string) =>
      key(h.approvals('approveRequest', { requestId: asked.id, note: null }, by));
    expect(await answer(h.cashierId)).not.toBeNull();
    expect(await answer(h.managerId)).toBeNull();
    const month = { from: 0, to: h.now() + 30 * 86_400_000 };
    const leaves = async () =>
      ((await h.payQuery('attendance', month, h.storeOwnerId)).rows[0] as AttendanceRead).leaves;
    expect(await leaves()).toMatchObject([
      {
        id: asked.id,
        userId: h.cashierId,
        kind: 'cuti',
        fromDay: input.fromDay,
        toDay: addStoreDays(today, 4),
        note: 'Pulang kampung',
        createdBy: h.managerId,
      },
    ]);
    // Days it covers already are not asked for again.
    expect(await ask({ days: 1 }, h.cashierId)).toBe('pay.refusal.leaveOverlap');
  });

  test('leave recorded meanwhile closes the ask it covers, and holds one it covers in part', async () => {
    const h = await harness(9631);
    const today = storeDayOf(h.now());
    const leave = { userId: h.cashierId, kind: 'izin', note: null };
    for (const [fromDay, days] of [
      [addStoreDays(today, 1), 1],
      [addStoreDays(today, 2), 3],
    ] as const) {
      await h.approvals(
        'requestApproval',
        { kind: PAY_APPROVAL_KIND.leave, input: { ...leave, fromDay, days }, reason: 'Keluarga' },
        h.cashierId,
      );
    }
    await h.pay('recordLeave', { ...leave, fromDay: addStoreDays(today, 1), days: 2 }, h.managerId);
    const rows = (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows as readonly {
      id: string;
      input: { days: number };
      held: { reason?: string } | string | null;
    }[];
    expect(rows.map((row) => row.input.days)).toEqual([3]);
    expect(rows[0]!.held).not.toBeNull();
    expect(
      await key(h.approvals('approveRequest', { requestId: rows[0]!.id, note: null }, h.managerId)),
    ).toBe('pay.refusal.leaveOverlap');
  });

  test('a request for leave is read by its asker and who keeps Absensi, not by a colleague', async () => {
    const h = await harness(9634);
    const leave = {
      userId: h.cashierId,
      kind: 'sakit',
      fromDay: storeDayOf(h.now()),
      days: 1,
      note: 'Demam',
    };
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: PAY_APPROVAL_KIND.leave, input: leave, reason: 'Demam' },
      h.cashierId,
    )) as { requestId: string };
    const read = async (by: string) => [
      (await h.approvalsQuery('approvalRequests', { targetId: h.cashierId }, by)).rows.length,
      await key(h.approvalsQuery('approvalRequest', { requestId }, by)),
    ];
    expect(await read(h.cashierId)).toEqual([1, null]);
    expect(await read(h.managerId)).toEqual([1, null]);
    const [rows, refusal] = await read(h.technicianId);
    expect(rows).toBe(0);
    expect(refusal).not.toBeNull();
  });

  test('recorded leave is changed as one step, never one’s own', async () => {
    const h = await harness(9632);
    const today = storeDayOf(h.now());
    const leave = { userId: h.cashierId, kind: 'sakit', fromDay: today, days: 3, note: 'Demam' };
    const { leaveId } = (await h.pay('recordLeave', leave, h.managerId)) as { leaveId: string };
    const other = { ...leave, fromDay: addStoreDays(today, 5), days: 1 };
    await h.pay('recordLeave', other, h.managerId);
    const change = (over: object, by: string) =>
      key(h.pay('changeLeave', { id: leaveId, leave: { ...leave, ...over } }, by));
    const month = { from: 0, to: h.now() + 30 * 86_400_000 };
    const days = async () =>
      (
        (await h.payQuery('attendance', month, h.storeOwnerId)).rows[0] as AttendanceRead
      ).leaves.map((one) => [one.fromDay, one.toDay]);
    const before = await days();
    // Over the other record: refused whole, and the first still stands.
    expect(await change({ days: 7 }, h.managerId)).toBe('pay.refusal.leaveOverlap');
    expect(await days()).toEqual(before);
    expect(await change({ days: 1 }, h.cashierId)).not.toBeNull();
    expect(await change({ days: 1 }, h.managerId)).toBeNull();
    expect(await days()).toEqual([
      [today, today],
      [other.fromDay, other.fromDay],
    ]);
    // The one it replaced is gone for good.
    expect(await change({ days: 2 }, h.managerId)).toBe('pay.refusal.alreadyVoided');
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
        elsewhere: demo.elsewhereDays('2026-12'),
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

const DAY = 86_400_000;
const row = (
  id: string,
  userId: string,
  kind: 'in' | 'out',
  when: number,
  added: ClockRow['added'] = null,
): ClockRow => ({
  id,
  userId,
  name: userId,
  kind,
  at: when,
  photo: null,
  place: null,
  distance: null,
  added,
});
const leaveRow = (userId: string, fromDay: string, toDay = fromDay): LeaveRow => ({
  id: `${userId}-${fromDay}`,
  userId,
  kind: 'cuti',
  fromDay,
  toDay,
  hours: null,
  note: null,
  createdBy: 'Owner',
  createdAt: 0,
});
const readOf = (clocks: readonly ClockRow[], over: Partial<AttendanceRead> = {}) =>
  ({
    setting: { startMinutes: 480, graceMinutes: 10, spot: null },
    starts: [{ from: 0, startMinutes: 480, graceMinutes: 10 }],
    schedules: [],
    hours: NO_HOURS_SET,
    clocks,
    leaves: [],
    firstClocks: ['Ani', 'Budi'].map((userId) => ({ userId, at: at(8, 0) - 9 * DAY })),
    ...over,
  }) satisfies AttendanceRead;
const december = (read: AttendanceRead, today = '2026-12-14') =>
  attendanceDays(read, () => null, [], {
    firstDay: '2026-12-01',
    lastDay: '2026-12-31',
    today,
    staff: ['Ani', 'Budi'].map((id) => ({ id, name: id })),
  });

describe('a shift past midnight', () => {
  test('going home before 04.00 ends the day it began on, within 16 hours', () => {
    expect(closesShift(at(15, 0), at(0, 30) + DAY)).toBe(true);
    expect(closesShift(at(15, 0), at(3, 59) + DAY)).toBe(true);
    expect(closesShift(at(15, 0), at(4, 0) + DAY)).toBe(false);
    // Sixteen hours after 08.00 they forgot; they are not still at work.
    expect(closesShift(at(8, 0), at(0, 30) + DAY)).toBe(false);
    expect(closesShift(at(15, 0), at(14, 0))).toBe(false);
  });

  test('the late clock out is on the day before, and opens no day of its own', () => {
    const days = december(
      readOf([row('i', 'Ani', 'in', at(15, 0)), row('o', 'Ani', 'out', at(0, 30) + DAY)]),
    );
    expect(days.map((one) => one.day)).toEqual(['2026-12-10']);
    expect(days[0]!.people.find((one) => one.userId === 'Ani')).toMatchObject({
      unclosed: false,
      lastOut: { id: 'o' },
    });
  });

  test('in the small hours the day before is still today’s for whoever is on it', () => {
    const clocks = [
      row('i', 'Ani', 'in', at(15, 0)),
      row('b', 'Budi', 'in', at(9, 0)),
      row('bo', 'Budi', 'out', at(17, 0)),
    ];
    const ids = (when: number, more: readonly ClockRow[] = []) =>
      clocksNow([...clocks, ...more], when).map((one) => one.id);
    expect(ids(at(0, 30) + DAY)).toEqual(['i']);
    // Gone home: it stays said until the small hours are over.
    const home = [row('o', 'Ani', 'out', at(0, 40) + DAY)];
    expect(ids(at(1, 0) + DAY, home)).toEqual(['i', 'o']);
    expect(ids(at(8, 0) + DAY, home)).toEqual([]);
    expect(openDays([row('i', 'Ani', 'in', at(15, 0))], at(0, 30) + DAY)).toEqual([]);
    expect(openDays([row('i', 'Ani', 'in', at(15, 0))], at(8, 0) + DAY)).toEqual([at(15, 0)]);
  });

  test('today, the month and the open days read it so from the store’s records', async () => {
    const h = await harness(9610);
    // To 15.00 store time, then 9½ hours on.
    const today = Date.parse(
      `${new Date(h.now() + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    const three = today - STORE_UTC_OFFSET_MS + DAY + 15 * 3_600_000;
    h.advance(three - h.now());
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    h.advance(9.5 * 3_600_000);
    const now = async () =>
      (
        (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId))
          .rows[0] as AttendanceRead
      ).clocks;
    expect((await now()).map((one) => one.kind)).toEqual(['in']);
    expect((await h.payQuery('unclosedDay', { at: h.now() }, h.cashierId)).rows).toEqual([]);
    await h.pay('clock', { kind: 'out', photo: h.photo(2) }, h.cashierId);
    expect((await now()).map((one) => one.kind)).toEqual(['in', 'out']);
    h.advance(9 * 3_600_000);
    expect(await now()).toEqual([]);
    expect((await h.payQuery('unclosedDay', { at: h.now() }, h.cashierId)).rows).toEqual([]);
    const midnight = today - STORE_UTC_OFFSET_MS + 2 * DAY;
    const between = async (from: number, to: number) =>
      ((await h.payQuery('attendance', { from, to }, h.storeOwnerId)).rows[0] as AttendanceRead)
        .clocks.length;
    expect(await between(midnight - DAY, midnight)).toBe(2);
    expect(await between(midnight, midnight + DAY)).toBe(0);
  });

  test('a time typed for that day after midnight is the night after its clock in', () => {
    const start = at(0, 0);
    const later = at(12, 0) + DAY;
    const day = [{ kind: 'in' as const, at: at(15, 0) }];
    expect(clockMoment(start, 30, 'out', day, later)).toBe(at(0, 30) + DAY);
    expect(clockMoment(start, 17 * 60, 'out', day, later)).toBe(at(17, 0));
    expect(clockMoment(start, 30, 'in', day, later)).toBe(at(0, 30));
    expect(clockMoment(start, 30, 'out', [], later)).toBe(at(0, 30));
    // "Hari ini" at 01.00, asked at noon: this morning's, not tonight's.
    expect(clockMoment(start, 60, 'out', [{ kind: 'in', at: at(10, 0) }], at(12, 0))).toBe(
      at(1, 0),
    );
    // The day itself was closed, and the evening before it was not: the evening before is meant.
    const eveningLeftOpen = [
      { kind: 'in' as const, at: at(17, 0) - DAY },
      { kind: 'in' as const, at: at(10, 0) },
      { kind: 'out' as const, at: at(17, 0) },
    ];
    expect(clockMoment(start, 60, 'out', eveningLeftOpen, later)).toBe(at(1, 0));
    // Every evening the same shift, both left open: the one of the day picked.
    const everyEvening = [
      { kind: 'in' as const, at: at(17, 0) - DAY },
      { kind: 'in' as const, at: at(17, 0) },
    ];
    expect(clockMoment(start, 60, 'out', everyEvening, later)).toBe(at(1, 0) + DAY);
  });

  test('coming back in the small hours after going home is still that evening', () => {
    const back = [
      row('i', 'Ani', 'in', at(8, 0)),
      row('o', 'Ani', 'out', at(23, 50)),
      row('b', 'Ani', 'in', at(0, 5) + DAY),
    ];
    const morning = row('m', 'Ani', 'in', at(9, 0) + DAY);
    const over = {
      starts: [{ from: 0, startMinutes: 480, graceMinutes: 10 }],
    };
    // It opens no day, so nobody is missing from one, and leaves the evening not closed.
    const alone = december(readOf(back, over));
    expect(alone.map((one) => one.day)).toEqual(['2026-12-10']);
    expect(alone[0]!.people[0]).toMatchObject({ userId: 'Ani', unclosed: true, inNow: false });
    const home = row('h', 'Ani', 'out', at(2, 0) + DAY);
    const both = december(readOf([...back, home, morning], over));
    const ani = (day: string) =>
      both.find((one) => one.day === day)!.people.find((one) => one.userId === 'Ani')!;
    expect(ani('2026-12-10')).toMatchObject({ unclosed: false, late: 0, lastOut: { id: 'h' } });
    expect(ani('2026-12-11')).toMatchObject({ firstIn: { id: 'm' }, late: 60 });
    // On the clock screen: at work that night, not in yet the next morning.
    const ids = (when: number) => clocksNow(back, when).map((one) => one.id);
    expect(ids(at(0, 10) + DAY)).toEqual(['i', 'o', 'b']);
    expect(ids(at(8, 0) + DAY)).toEqual([]);
    expect(openDays(back, at(0, 10) + DAY)).toEqual([]);
    expect(openDays(back, at(8, 0) + DAY)).toEqual([at(0, 5) + DAY]);
    // Going home at 05.00 still ends the evening, and nothing opens the day after.
    const early = december(readOf([...back, row('e', 'Ani', 'out', at(5, 0) + DAY)], over));
    expect(early.map((one) => one.day)).toEqual(['2026-12-10']);
    expect(early[0]!.people[0]).toMatchObject({ unclosed: false, lastOut: { id: 'e' } });
    expect(ids(at(5, 0) + DAY)).toEqual(['i', 'o', 'b']);
    // Going home before that morning's clock in, and after the small hours, fits neither day.
    expect(clockProblem([...back, morning], { kind: 'out', at: at(7, 0) + DAY })).toBe(
      'clockBeforeIn',
    );
    expect(clockProblem([...back, morning], { kind: 'out', at: at(2, 0) + DAY })).toBeNull();
    // From 04.00 on it is the next day's own.
    const four = row('f', 'Ani', 'in', at(4, 0) + DAY);
    expect(december(readOf([...back.slice(0, 2), four])).map((one) => one.day)).toEqual([
      '2026-12-11',
      '2026-12-10',
    ]);
  });
});

describe('what a day counts', () => {
  test('a clock out alone does not say the store was open', () => {
    const lone = december(readOf([row('o', 'Ani', 'out', at(17, 0))]));
    expect(lone[0]!.people.map((one) => [one.userId, one.absent])).toEqual([['Ani', false]]);
    const open = december(readOf([row('i', 'Ani', 'in', at(8, 0))]));
    expect(open[0]!.people.map((one) => [one.userId, one.absent])).toEqual([
      ['Ani', false],
      ['Budi', true],
    ]);
  });

  test('nobody is missing on a day they may have worked at another store', () => {
    const read = readOf([row('i', 'Ani', 'in', at(8, 0)), row('j', 'Ani', 'in', at(8, 0) + DAY)]);
    const missing = (budi: object) =>
      attendanceDays(read, () => null, [], {
        firstDay: '2026-12-01',
        lastDay: '2026-12-31',
        today: '2026-12-14',
        staff: [{ id: 'Budi', name: 'Budi', ...budi }],
      }).flatMap((one) => (one.people.some((person) => person.absent) ? [one.day] : []));
    expect(missing({})).toEqual(['2026-12-11', '2026-12-10']);
    expect(missing({ excused: [{ from: 0, to: null }] })).toEqual([]);
    expect(missing({ excused: [{ from: 0, to: at(9, 0) }] })).toEqual(['2026-12-11']);
    // A second store from the 11th on says nothing of the 10th.
    expect(missing({ excused: [{ from: at(8, 0) + DAY, to: null }] })).toEqual(['2026-12-10']);
    expect(missing({ away: [{ from: at(8, 0) - 5 * DAY, to: at(9, 0) }] })).toEqual(['2026-12-11']);
  });

  test('someone at two stores is judged by both, once the server says where they were', () => {
    const read = readOf(
      [0, 1, 2, 3].map((n) => row(`i${n}`, 'Ani', 'in', at(8, 0) + n * DAY)),
      {
        starts: [{ from: 0, startMinutes: 480, graceMinutes: 0 }],
      },
    );
    const late = { ...read, clocks: [...read.clocks, row('b', 'Budi', 'in', at(13, 0) + 3 * DAY)] };
    const there = { userId: 'Budi', store: 'Toko Wosi' };
    const month = (elsewhere: ElsewhereDays | null) =>
      attendanceDays(late, () => null, [], {
        firstDay: '2026-12-01',
        lastDay: '2026-12-31',
        today: '2026-12-14',
        staff: [{ id: 'Budi', name: 'Budi', excused: [{ from: 0, to: null }] }],
        elsewhere,
      }).flatMap((one) =>
        one.people
          .filter((person) => person.userId === 'Budi')
          .map((person) => [
            one.day,
            person.absent,
            person.elsewhere === null ? null : elsewhereText(person.elsewhere),
            person.late,
          ]),
      );
    // Unasked, nothing is said of the days they were not here.
    expect(month(null)).toEqual([['2026-12-13', false, null, 300]]);
    expect(
      month({
        userIds: ['Budi'],
        days: [
          { ...there, day: '2026-12-10', inAt: at(8, 0), leave: null },
          { ...there, day: '2026-12-11', inAt: null, leave: 'sakit' },
          { ...there, day: '2026-12-13', inAt: at(8, 0) + 3 * DAY, leave: null },
        ],
      }),
    ).toEqual([
      // Came on from the other store: that one judges when their day began.
      ['2026-12-13', false, null, 0],
      // At neither store.
      ['2026-12-12', true, null, 0],
      ['2026-12-11', false, 'Sakit, dicatat di Toko Wosi', 0],
      ['2026-12-10', false, 'Masuk di Toko Wosi', 0],
    ]);
  });

  test('who left is judged up to that day, and nothing of theirs counts after it', () => {
    const read = readOf(
      [0, 1, 2, 3].map((n) => row(`i${String(n)}`, 'Ani', 'in', at(8, 0) + n * DAY)),
      { leaves: [leaveRow('Budi', '2026-12-11', '2026-12-13')] },
    );
    const left = { from: at(9, 0) + 2 * DAY, to: null };
    const month = (former: Parameters<typeof everExpected>[1]) =>
      attendanceDays(read, () => null, [], {
        firstDay: '2026-12-01',
        lastDay: '2026-12-31',
        today: '2026-12-14',
        staff: everExpected([{ id: 'Ani', name: 'Ani' }], former),
      });
    const days = month([{ id: 'Budi', name: 'Budi', away: [left] }]);
    // Missing the 10th; on leave the 11th and the day they left, the 12th.
    expect(lateTallies(days).find((one) => one.userId === 'Budi')).toMatchObject({
      absent: 1,
      leave: { cuti: 2 },
    });
    const listed = attendanceRows(days).filter((one) => one.person.userId === 'Budi');
    expect(listed.map((one) => one.day.day)).toEqual(['2026-12-12', '2026-12-11', '2026-12-10']);
    // An owner who left, and one gone with no leaving known, are not accused of anything.
    const others = [{ away: [left], excused: [{ from: 0, to: null }] }, {}];
    for (const other of others) {
      expect(month([{ id: 'Budi', name: 'Budi', ...other }]).at(-1)!.people).toHaveLength(1);
    }
  });

  test('a day set as a day off after they came in is not late', () => {
    const read = readOf([row('i', 'Ani', 'in', at(10, 0))], {
      starts: [{ from: 0, startMinutes: 480, graceMinutes: 10 }],
      schedules: [
        { userId: 'Ani', from: 1, week: STORE_WEEK },
        // The 10th is a Thursday; set at 11.00 that day.
        {
          userId: 'Ani',
          from: at(11, 0),
          week: STORE_WEEK.map((one, i) => (i === 3 ? 'off' : one)),
        },
      ],
    });
    expect(december(read)[0]!.people[0]!.late).toBe(0);
    expect(december({ ...read, schedules: [] })[0]!.people[0]!.late).toBe(120);
  });

  test('a clock is judged by the spot when it was made, or the present one when nearer', () => {
    const place = { spot: STORE, accuracyMeters: 10 };
    const moved = { ...STORE, latE6: STORE.latE6 + 50_000 };
    const spots = [
      { from: at(6, 0), spot: STORE },
      { from: at(12, 0), spot: moved },
    ];
    expect(clockDistanceThen(place, spots, at(8, 0))).toEqual({ meters: 0, far: false });
    expect(clockDistanceThen(place, spots, at(13, 0))?.far).toBe(true);
    // Typed wrong first, then corrected: the old clocks are cleared.
    const corrected = [
      { from: at(6, 0), spot: moved },
      { from: at(12, 0), spot: STORE },
    ];
    expect(clockDistanceThen(place, corrected, at(8, 0))?.far).toBe(false);
    // Before any spot was set nothing is far, whatever is set later.
    expect(clockDistanceThen(place, [{ from: at(12, 0), spot: moved }], at(8, 0))).toBeNull();
    // Taken away again: judged as it stood then.
    expect(
      clockDistanceThen(
        place,
        [
          { from: at(6, 0), spot: moved },
          { from: at(12, 0), spot: null },
        ],
        at(8, 0),
      )?.far,
    ).toBe(true);
  });

  test('leave counts only on days begun that they would have worked, and nobody is late on it', () => {
    // Thursday the 10th to Tuesday the 15th; Fridays off, the 12th closed, the 14th today.
    const read = readOf([row('i', 'Ani', 'in', at(10, 0))], {
      leaves: [leaveRow('Ani', '2026-12-10', '2026-12-15')],
      schedules: [
        { userId: 'Ani', from: 0, week: STORE_WEEK.map((one, i) => (i === 4 ? 'off' : one)) },
      ],
      hours: {
        weeks: [],
        closures: [{ id: 'c', fromDay: '2026-12-12', toDay: '2026-12-12', note: null, addedAt: 0 }],
        removed: [],
      },
    });
    const days = december(read);
    expect(lateTallies(days).find((one) => one.userId === 'Ani')).toMatchObject({
      times: 0,
      minutes: 0,
      // The 10th, 13th and 14th.
      leave: { cuti: 3 },
    });
    // It is still said on every day it covers.
    expect(days.filter((one) => one.people.some((of) => of.leave !== null))).toHaveLength(6);
  });

  test('taking away leave of several days says how many', () => {
    expect(leaveRemoveText(leaveRow('Ani', '2026-12-10'))).toBe(tpay('pay.leave.removeMessage'));
    expect(leaveRemoveText(leaveRow('Ani', '2026-12-10', '2026-12-14'))).toContain(
      'Catatan 5 hari',
    );
  });

  test('Unduh Excel says which clock was added, by whom and why', () => {
    const days = december(
      readOf([
        row('i', 'Ani', 'in', at(8, 0)),
        row('o', 'Ani', 'out', at(17, 5), { by: 'u-owner', note: 'HP mati' }),
      ]),
    );
    const sheet = attendanceSheet('Absensi', (id) => (id === 'u-owner' ? 'Yosua' : null));
    const notes = sheet.columns.at(-1)!;
    const ani = attendanceRows(days).find((one) => one.person.userId === 'Ani')!;
    expect(notes.value(ani)).toBe('Pulang 17.05: Ditambahkan oleh Yosua · HP mati');
  });
});

describe('leave and added clocks that do not fit', () => {
  const key = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (e: unknown) => refusalKeyOf(e) ?? 'refused',
    );

  test('days that already have leave take no other, until it is taken away', async () => {
    const h = await harness(9611);
    const leave = {
      userId: h.cashierId,
      kind: 'sakit',
      fromDay: '2026-12-10',
      days: 3,
      note: null,
    };
    const { leaveId } = (await h.pay('recordLeave', leave, h.managerId)) as { leaveId: string };
    const again = (over: object) => key(h.pay('recordLeave', { ...leave, ...over }, h.managerId));
    expect(await again({})).toBe('pay.refusal.leaveOverlap');
    expect(await again({ fromDay: '2026-12-12', days: 5 })).toBe('pay.refusal.leaveOverlap');
    expect(await again({ fromDay: '2026-12-08', days: 2 })).toBeNull();
    expect(await again({ userId: h.technicianId })).toBeNull();
    const until = async () =>
      (await h.payQuery('leaveUntil', { after: '2026-12-01' }, h.managerId)).rows;
    expect(await until()).toEqual([{ toDay: '2026-12-12' }]);
    await h.pay('voidLeave', { id: leaveId }, h.managerId);
    expect(await again({ fromDay: '2027-02-01', days: 1 })).toBeNull();
    expect(await until()).toEqual([{ toDay: '2027-02-01' }]);
  });

  test('today reads the reader’s own leave, nobody else’s', async () => {
    const h = await harness(9612);
    const today = new Date(h.now() + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10);
    for (const userId of [h.cashierId, h.technicianId]) {
      await h.pay(
        'recordLeave',
        { userId, kind: 'izin', fromDay: today, days: 1, note: null },
        h.managerId,
      );
    }
    const read = (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId))
      .rows[0] as AttendanceRead;
    expect(read.leaves.map((one) => one.userId)).toEqual([h.cashierId]);
  });

  test('the same clock twice, and going home before coming in, are told apart from what fits', () => {
    const day = [
      { kind: 'in' as const, at: at(8, 0) + 20_000 },
      { kind: 'out' as const, at: at(17, 0) },
    ];
    expect(clockProblem(day, { kind: 'in', at: at(8, 0) })).toBe('clockAlready');
    expect(clockProblem(day, { kind: 'in', at: at(7, 59) })).toBeNull();
    expect(clockProblem(day, { kind: 'out', at: at(7, 30) })).toBe('clockBeforeIn');
    // Only a clock out at 17.00: coming in at 18.00 is the times swapped, at 08.00 it is not.
    const outOnly = [{ kind: 'out' as const, at: at(17, 0) }];
    expect(clockProblem(outOnly, { kind: 'in', at: at(18, 0) })).toBe('clockBeforeIn');
    expect(clockProblem(outOnly, { kind: 'in', at: at(8, 0) })).toBeNull();
    expect(clockProblem(day, { kind: 'out', at: at(18, 0) })).toBeNull();
    // A day with no clock in yet: which of the two is added first does not matter.
    expect(clockProblem(day, { kind: 'out', at: at(17, 0) + DAY })).toBeNull();
  });

  test('an added clock out before the clock in, or one there already, is refused', async () => {
    const h = await harness(9613);
    const today = Date.parse(
      `${new Date(h.now() + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    const noon = today - STORE_UTC_OFFSET_MS + DAY + 12 * 3_600_000;
    h.advance(noon - h.now());
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const inAt = h.now();
    h.advance(6 * 3_600_000);
    const add = (kind: 'in' | 'out', when: number) =>
      key(
        h.pay(
          'correctClock',
          { userId: h.cashierId, kind, at: when, note: 'Lupa absen' },
          h.managerId,
        ),
      );
    expect(await add('out', inAt - 3_600_000)).toBe('pay.refusal.clockBeforeIn');
    expect(await add('in', inAt)).toBe('pay.refusal.clockAlready');
    const out = inAt + 5 * 3_600_000;
    expect(await add('out', out)).toBeNull();
    expect(await add('out', out)).toBe('pay.refusal.clockAlready');
  });

  test('every day of the last week left open is asked about, oldest first', async () => {
    const h = await harness(9614);
    const ins: number[] = [];
    for (const n of [1, 2]) {
      await h.pay('clock', { kind: 'in', photo: h.photo(n) }, h.cashierId);
      ins.push(
        (await h.payQuery('attendanceToday', { at: h.now() }, h.cashierId)).rows[0].clocks[0].at,
      );
      h.advance(DAY);
    }
    await h.pay('clock', { kind: 'in', photo: h.photo(3) }, h.cashierId);
    const open = async () =>
      (await h.payQuery('unclosedDay', { at: h.now() }, h.cashierId)).rows.map(
        (one: { inAt: number }) => one.inAt,
      );
    expect(await open()).toEqual(ins);
    await h.pay(
      'correctClock',
      { userId: h.cashierId, kind: 'out', at: ins[0]! + 60_000, note: 'Lupa' },
      h.managerId,
    );
    expect(await open()).toEqual(ins.slice(1));
  });

  test('going home after midnight and the evening after are two asks', async () => {
    const h = await harness(9617);
    // 15.00 one day and 14.00 the next, neither closed.
    h.advance(storeDayBounds(h.now()).end + 15 * 3_600_000 - h.now());
    const night = h.now() + 9.5 * 3_600_000;
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    h.advance(23 * 3_600_000);
    const evening = h.now() + 8 * 3_600_000;
    await h.pay('clock', { kind: 'in', photo: h.photo(2) }, h.cashierId);
    h.advance(DAY);
    for (const at of [night, evening]) {
      const input = { userId: h.cashierId, kind: 'out', at, note: 'Lupa' };
      await h.approvals(
        'requestApproval',
        { kind: 'pay.clockCorrection', input, reason: 'Lupa' },
        h.cashierId,
      );
    }
    const waiting = async () =>
      (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows.filter(
        (row: { status: string }) => row.status === 'waiting',
      ).length;
    expect(await waiting()).toBe(2);
    await h.pay(
      'correctClock',
      { userId: h.cashierId, kind: 'out', at: night, note: 'Lupa' },
      h.managerId,
    );
    expect(await waiting()).toBe(1);
  });

  test('a night with both clocks forgotten is two asks, and approving one leaves the other', async () => {
    for (const first of ['in', 'out']) {
      const h = await harness(first === 'in' ? 9618 : 9619);
      const evening = storeDayBounds(h.now()).end + 17 * 3_600_000;
      h.advance(evening + DAY - h.now());
      for (const [kind, when] of [
        ['in', evening],
        ['out', evening + 8 * 3_600_000],
      ]) {
        await h.approvals(
          'requestApproval',
          {
            kind: 'pay.clockCorrection',
            input: { userId: h.cashierId, kind, at: when, note: 'Lupa' },
            reason: 'Lupa',
          },
          h.cashierId,
        );
      }
      const waiting = async (): Promise<readonly { id: string; input: { kind: string } }[]> =>
        (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows;
      const asked = await waiting();
      expect(asked).toHaveLength(2);
      const one = asked.find((row) => row.input.kind === first)!;
      await h.approvals('approveRequest', { requestId: one.id, note: null }, h.managerId);
      const [left, ...none] = await waiting();
      expect(none).toEqual([]);
      await h.approvals('approveRequest', { requestId: left!.id, note: null }, h.managerId);
      expect(await waiting()).toEqual([]);
    }
  });

  test('a forgotten clock of someone who has since left is added for when they worked here', async () => {
    const h = await harness(9620);
    const input = { userId: h.cashierId, kind: 'in', at: h.now() - 3_600_000, note: 'Lupa' };
    await h.approvals(
      'requestApproval',
      { kind: 'pay.clockCorrection', input, reason: 'Lupa' },
      h.cashierId,
    );
    h.advance(3 * DAY);
    h.deactivate(h.cashierId);
    const [asked] = (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows;
    expect(asked).toMatchObject({ canDecide: true, held: null });
    await h.approvals('approveRequest', { requestId: asked.id, note: null }, h.managerId);
    expect((await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows).toEqual([]);
    // Any other time says nothing of having worked here.
    const add = (when: number) => key(h.pay('correctClock', { ...input, at: when }, h.managerId));
    expect(await add(h.now() - DAY)).toBe('pay.refusal.notStaff');
  });

  test('whoever keeps Absensi still adds the clock out of the last day someone worked', async () => {
    const h = await harness(9621);
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    const inAt = h.now();
    h.advance(3 * DAY);
    h.deactivate(h.cashierId);
    const add = (when: number) =>
      key(
        h.pay(
          'correctClock',
          { userId: h.cashierId, kind: 'out', at: when, note: 'Lupa' },
          h.managerId,
        ),
      );
    expect(await add(inAt + DAY)).toBe('pay.refusal.notStaff');
    expect(await add(inAt + 60_000)).toBeNull();
  });

  test('whoever approves a forgotten clock sees that day’s other clocks', async () => {
    const h = await harness(9615);
    await h.pay('clock', { kind: 'in', photo: h.photo(1) }, h.cashierId);
    h.advance(2 * 3_600_000);
    const input = { userId: h.cashierId, kind: 'out', at: h.now() - 60_000, note: 'Lupa' };
    await h.approvals(
      'requestApproval',
      { kind: 'pay.clockCorrection', input, reason: 'Lupa' },
      h.cashierId,
    );
    const [asked] = (await h.approvalsQuery('approvalRequests', {}, h.managerId)).rows;
    expect(describePayApproval(asked).notes[0]).toMatch(
      /^Sudah tercatat hari itu: Masuk \d\d\.\d\d\.$/,
    );
  });
});

test('a clock both far and late to arrive is one flag to check, with both conflicts', async () => {
  const clock = row('k1', 'Ani', 'in', at(8, 0));
  const conflicts = {
    hasPermission: () => true,
    query: (_: string, input: { conflictKey: string }) =>
      Promise.resolve({
        rows: [
          {
            id: `c-${input.conflictKey}`,
            conflictKey: input.conflictKey,
            entityId: 'k1',
            detectedAt: at(10, 0),
            deviceSyncedAt: null,
            authors: ['Ani'],
          },
        ],
      }),
  };
  const pay = {
    hasPermission: () => true,
    query: () => Promise.resolve({ rows: [readOf([clock])] }),
  };
  const flags = await readFarClocks(pay as never, conflicts as never);
  expect(flags).toHaveLength(1);
  expect(flags![0]!.why).toBe('timeOff');
  expect(flags![0]!.conflictIds).toHaveLength(2);
});
