// "Gaji saya" (product-scope.md, "Staff pay"): each person reads their own pay from the server, as
// themselves, at the store of the device they are signed in to. Real Postgres and the real route:
// the figures are theirs only, and nobody is read without the server's proof of who is asking.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { PayStatement } from '@bolusi/modules/pay';

import { uuidv7 } from '../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedControlSession,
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

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const people = async (name: string) =>
    seedUser(h, { tenantId: p.tenantId, name, storeIds: [storeA], roleKeys: ['technician'] });
  const budi = await people('Budi');
  const ani = await people('Ani');
  const now = BigInt(h.clock.now());
  const base = { tenantId: p.tenantId, storeId: storeA, createdBy: p.ownerUserId, createdAt: now };
  for (const [userId, salary] of [
    [budi, 3_000_000],
    [ani, 4_500_000],
  ] as const) {
    await h.idb.db
      .insertInto('payTerms')
      .values({
        id: uuidv7(h.clock.now()),
        tenantId: p.tenantId,
        storeId: storeA,
        userId,
        salary: BigInt(salary),
        commissionPercent: null,
        setBy: p.ownerUserId,
        setAt: now,
      })
      .execute();
  }
  await h.idb.db
    .insertInto('payAdvances')
    .values({
      ...base,
      id: uuidv7(h.clock.now()),
      userId: budi,
      amount: 600_000n,
      account: 'cash',
      reason: 'Biaya sekolah',
      installment: 200_000n,
    })
    .execute();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  return { p, storeA, storeB, budi, ani, device };
}

async function own(token: string, headers: Record<string, string>, at = h.clock.now()) {
  return h.app.request(`http://srv.test/v1/pay/own?at=${at}`, {
    headers: { Authorization: `Bearer ${token}`, ...headers },
  });
}

test('a person reads their own salary and kasbon, and nobody else’s', async () => {
  const { budi, ani, device } = await setup();
  const res = await own(device.token, await asPerson(h, device.token, budi));
  expect(res.status).toBe(200);
  const { statement } = (await res.json()) as { statement: PayStatement };
  expect(statement.userId).toBe(budi);
  expect(statement.terms).toEqual({ salary: 3_000_000, commissionPercent: null });
  expect(statement.kasbon).toMatchObject({ balance: 600_000, installment: 200_000 });

  const theirs = (await (await own(device.token, await asPerson(h, device.token, ani))).json()) as {
    statement: PayStatement;
  };
  expect(theirs.statement.userId).toBe(ani);
  expect(theirs.statement.terms?.salary).toBe(4_500_000);
  expect(theirs.statement.kasbon?.balance).toBe(0);
});

test('early in a month, last month’s pay is the one shown until it is paid, as the owner sees it', async () => {
  h.clock.set(Date.parse('2026-11-20T03:00:00Z'));
  const { budi, device } = await setup();
  const january = Date.parse('2027-01-02T03:00:00Z');
  h.clock.set(january);
  const res = await own(device.token, await asPerson(h, device.token, budi), january);
  const { statement } = (await res.json()) as { statement: PayStatement };
  expect(statement).toMatchObject({ month: '2026-12', paidThisMonth: false });
});

test('a shared device names nobody it has not proven', async () => {
  const { budi, device } = await setup();
  // The device token alone, naming Budi without his session: refused, never his figures.
  const res = await own(device.token, { 'X-Acting-User': budi });
  expect(res.status).toBe(403);
  expect(JSON.stringify(await res.json())).not.toContain('3000000');
});

test('read only at a store of the device, and never from an owner’s browser session', async () => {
  const { p, storeB, budi } = await setup();
  // Budi does not work at store B, so a device there cannot act as him.
  const deviceB = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  expect((await own(deviceB.token, { 'X-Acting-User': budi })).status).toBe(403);
  const control = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  expect((await own(control, {})).status).toBe(403);
});

test('the moment asked for is a number', async () => {
  const { budi, device } = await setup();
  const res = await h.app.request('http://srv.test/v1/pay/own?at=soon', {
    headers: {
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, budi)),
    },
  });
  expect(res.status).toBe(422);
});
