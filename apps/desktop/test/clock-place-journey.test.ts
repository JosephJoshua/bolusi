// @vitest-environment node
// "Absen" from a phone's browser: the page says where the phone is and the core signs that place onto
// the clock, so the server can flag one made far from the store. A place an earlier page left behind,
// and one that is no place at all, are never signed. A real offline core over a real server.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { act, expectNothingRefused, JourneyRig, photo, settle, signIn } from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

test('a clock carries the place the page just read, and none when it read none', async () => {
  const { lane, running } = rig;
  const phone = await rig.openDevice('Chrome di Android');
  await signIn(phone, lane.ownerUserId, lane.pin);
  await settle(phone);
  const clock = async (kind: 'in' | 'out') =>
    act(phone, 'pay')('clock', { kind, photo: await photo(phone) });

  await clock('in');
  await expect(phone.call('device.place', { lat: 'Jayapura', lng: 0 })).rejects.toThrow();
  await phone.call('device.place', { lat: -2.5916, lng: 140.669, accuracyMeters: 20 });
  await clock('out');
  await settle(phone);
  await expectNothingRefused(phone);

  const { rows } = await sql<{ kind: string; location: unknown }>`
    select payload->>'kind' as kind, location from operations
    where type = 'pay.attendance_clocked' order by seq`.execute(running.server.db);
  expect(rows).toEqual([
    { kind: 'in', location: null },
    { kind: 'out', location: { lat: -2.5916, lng: 140.669, accuracyMeters: 20 } },
  ]);
}, 120_000);
