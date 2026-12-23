// What is noted of Latihan, through the real runtime: each person's own lessons, once, seen by
// themselves and by whoever manages Karyawan.
import { afterEach, expect, test } from 'vitest';

import { PRACTICE_LATER, PRACTICE_LATER_OWN_PHONE } from '@bolusi/core';

import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

test('a lesson is noted once for whoever did it; staff see their own, the owner everyone’s', async () => {
  const h = await openRepairHarness(7201);
  open.push(h);
  const marks = async (userId: string) =>
    (await h.queryPlatform('practiceMarks', {}, userId)).rows.map((row) => {
      const { userId: by, mark } = row as { userId: string; mark: string };
      return [by, mark];
    });
  await h.platform('markPractice', { mark: PRACTICE_LATER }, h.cashierId);
  await h.platform('markPractice', { mark: 'receive' }, h.cashierId);
  await h.platform('markPractice', { mark: 'receive' }, h.cashierId);
  await h.platform('markPractice', { mark: 'take' }, h.technicianId);

  expect(await marks(h.cashierId)).toEqual([
    [h.cashierId, PRACTICE_LATER],
    [h.cashierId, 'receive'],
  ]);
  expect(await marks(h.technicianId)).toEqual([[h.technicianId, 'take']]);
  expect(await marks(h.storeOwnerId)).toEqual([
    [h.cashierId, PRACTICE_LATER],
    [h.cashierId, 'receive'],
    [h.technicianId, 'take'],
  ]);
});

test('whoever manages Karyawan starts someone’s Latihan over; staff cannot, not even their own', async () => {
  const h = await openRepairHarness(7202);
  open.push(h);
  const marks = async () =>
    (await h.queryPlatform('practiceMarks', {}, h.storeOwnerId)).rows.map((row) => {
      const { userId, mark } = row as { userId: string; mark: string };
      return [userId, mark];
    });
  for (const mark of [PRACTICE_LATER, PRACTICE_LATER_OWN_PHONE, 'receive']) {
    await h.platform('markPractice', { mark }, h.cashierId);
  }
  await h.platform('markPractice', { mark: 'take' }, h.technicianId);

  for (const by of [h.cashierId, h.technicianId]) {
    await expect(h.platform('restartPractice', { userId: h.cashierId }, by)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  }
  expect(await marks()).toHaveLength(4);

  await h.platform('restartPractice', { userId: h.cashierId }, h.storeOwnerId);
  expect(await marks()).toEqual([[h.technicianId, 'take']]);
  await h.platform('markPractice', { mark: 'sell' }, h.cashierId);
  expect(await marks()).toContainEqual([h.cashierId, 'sell']);
});
