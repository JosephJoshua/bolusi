// Attendance ("Absen", owner decision 2026-12-10): a clock in or out with one's own photo, the place
// the device signed onto the op kept as evidence and judged against the store's spot (far is flagged,
// never refused), and who came late counted on read from the store's start time and a 10-minute grace.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, type SignedOperation } from '@bolusi/schemas';

import { PAY_OP } from '../src/pay/index.js';
import { tpay } from '../src/pay/i18n.js';
import {
  clockDistance,
  inIndonesia,
  lateMinutes,
  startAt,
  parseSpot,
  parseStartTime,
  spotText,
} from '../src/pay/attendance.js';
import {
  attendanceDays,
  dayNotes,
  lateTallies,
  parseGrace,
  spotMapUrl,
} from '../src/pay/attendance-view.js';
import type { AttendanceRead, ClockRow } from '../src/pay/attendance-queries.js';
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
    expect(lateTallies(days)).toEqual([{ userId: 'Ani', name: 'Ani', times: 2, minutes: 65 }]);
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
    };
    const read: AttendanceRead = {
      setting: { startMinutes: null, graceMinutes: 10, spot: STORE },
      starts: [],
      clocks: [far],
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
    };
    const late = attendanceDays(read, () => null).map((one) => one.people[0]?.late);
    // Newest day first: 09.25 under 09.00 with 30 minutes' grace is on time; 08.40 under 08.00 with
    // 10 is 40 minutes late (the later grace does not reach back); before any start time, nobody is.
    expect(late).toEqual([0, 40, 0]);
    expect(startAt(read.starts, at(5, 0))).toBeNull();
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
