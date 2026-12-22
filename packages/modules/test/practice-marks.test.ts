// What is noted of Latihan, through the real runtime: each person's own lessons, once, seen by
// themselves and by whoever manages Karyawan.
import { afterEach, expect, test } from 'vitest';

import { PRACTICE_LATER } from '@bolusi/core';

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
