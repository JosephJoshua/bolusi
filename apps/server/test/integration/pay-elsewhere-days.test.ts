// Whether someone at two stores was at the other one (product-scope.md, "Attendance"): the store's
// Absensi asks the server, which tells whoever keeps that Absensi only the days, and only of its own
// people. Real Postgres and the real route.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { ElsewhereDays } from '@bolusi/modules/pay';

import { uuidv7 } from '../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

/** Store time (UTC+9). */
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+09:00`);

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Toko A', 'Toko B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const person = (name: string, storeIds: string[]) =>
    seedUser(h, { tenantId: p.tenantId, name, storeIds, roleKeys: ['technician'] });
  const budi = await person('Budi', [storeA, storeB]);
  const ani = await person('Ani', [storeB]);
  const clock = (userId: string, storeId: string, kind: 'in' | 'out', moment: number) =>
    h.idb.db
      .insertInto('payAttendance')
      .values({
        id: uuidv7(h.clock.now()),
        tenantId: p.tenantId,
        storeId,
        userId,
        kind,
        at: BigInt(moment),
        photoJson: '{}',
        latE6: null,
        lngE6: null,
        accuracyM: null,
      })
      .execute();
  const leave = (fromDay: string, toDay: string, more: object = {}) =>
    h.idb.db
      .insertInto('payLeaves')
      .values({
        id: uuidv7(h.clock.now()),
        tenantId: p.tenantId,
        storeId: storeB,
        userId: budi,
        kind: 'sakit',
        fromDay,
        toDay,
        fromMinutes: null,
        toMinutes: null,
        note: 'Demam',
        createdBy: p.ownerUserId,
        createdAt: BigInt(h.clock.now()),
        voidedAt: null,
        voidedBy: null,
        ...more,
      })
      .execute();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const ask = async (userId: string, storeId = storeA, month = '2026-12') =>
    h.app.request(`http://srv.test/v1/pay/elsewhere-days?storeId=${storeId}&month=${month}`, {
      headers: {
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
    });
  return { p, storeA, storeB, budi, ani, clock, leave, ask };
}

test('the days this store’s people came in or had leave at another store, and nobody else’s', async () => {
  const { p, storeA, storeB, budi, ani, clock, leave, ask } = await setup();
  await clock(budi, storeB, 'in', at('2026-12-10', '14:00'));
  // Home after midnight: still the 10th, not a day at work on the 11th.
  await clock(budi, storeB, 'out', at('2026-12-11', '01:00'));
  await clock(budi, storeA, 'in', at('2026-12-12', '08:00'));
  await clock(budi, storeB, 'in', at('2026-11-30', '08:00'));
  await clock(ani, storeB, 'in', at('2026-12-10', '08:00'));
  await leave('2026-12-30', '2027-01-02');
  await leave('2026-12-14', '2026-12-14', { fromMinutes: 480, toMinutes: 600 });
  await leave('2026-12-15', '2026-12-15', { voidedAt: 1n, voidedBy: p.ownerUserId });
  const res = await ask(p.ownerUserId);
  expect(res.status).toBe(200);
  const body = (await res.json()) as ElsewhereDays;
  const there = { userId: budi, store: 'Toko B' };
  expect(body).toEqual({
    userIds: [budi],
    days: [
      { ...there, day: '2026-12-10', inAt: at('2026-12-10', '14:00'), leave: null },
      { ...there, day: '2026-12-30', inAt: null, leave: 'sakit' },
      { ...there, day: '2026-12-31', inAt: null, leave: 'sakit' },
    ],
  });
});

test('nothing of the days before someone joined the store', async () => {
  const { p, storeA, storeB, budi, clock, leave, ask } = await setup();
  await h.idb.db
    .updateTable('userStores')
    .set({ joinedAt: BigInt(at('2026-12-10', '09:00')) })
    .where('userId', '=', budi)
    .where('storeId', '=', storeA)
    .execute();
  await clock(budi, storeB, 'in', at('2026-12-09', '08:00'));
  await clock(budi, storeB, 'in', at('2026-12-11', '08:00'));
  await leave('2026-12-02', '2026-12-03');
  const body = (await (await ask(p.ownerUserId)).json()) as ElsewhereDays;
  expect(body.days.map(({ day }) => day)).toEqual(['2026-12-11']);
});

test('only whoever keeps that store’s Absensi may ask, for a month', async () => {
  const { p, storeB, budi, ask } = await setup();
  expect((await ask(budi)).status).toBe(403);
  expect((await ask(budi, storeB)).status).toBe(403);
  expect((await ask(p.ownerUserId, storeB, '2026-13')).status).toBe(422);
});
