// AI budgets over HTTP (docs/ai.md): the main owner sets the business's, a feature's and a person's
// limits; a store owner only their store's; nobody else any; every change is audited.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import {
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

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
  return {
    p,
    storeA,
    storeB,
    owner: await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId }),
  };
}

const put = (token: string, body: Record<string, unknown>) =>
  h.app.request('http://srv.test/v1/ai/limits', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

async function usage(token: string) {
  const res = await h.app.request('http://srv.test/v1/ai/usage', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('the main owner sets the business limit and sees this month’s spending, default Rp 500.000', async () => {
  const { p, storeA, owner } = await setup();
  await h.idb.db
    .insertInto('aiCalls')
    .values({
      id: uuidv7(),
      tenantId: p.tenantId,
      storeId: storeA,
      userId: p.ownerUserId,
      feature: 'scan',
      model: 'gemini-3.5-flash-lite',
      status: 'settled',
      reservedMrp: '0',
      costMrp: '1500',
      createdAt: String(h.clock.now()),
    })
    .execute();

  const before = await usage(owner);
  expect(before.status).toBe(200);
  expect(before.body.business).toStrictEqual({ limitRp: 500_000, spentRp: 2 });
  expect(before.body.stores).toContainEqual({
    storeId: storeA,
    name: 'A',
    limitRp: null,
    spentRp: 2,
  });
  expect(before.body.features).toContainEqual({ feature: 'scan', limitRp: null, spentRp: 2 });
  // Everyone who may use AI is listed by name, so a limit can be set before they spend.
  expect(before.body.users).toContainEqual({
    userId: p.ownerUserId,
    name: 'O',
    limitRp: null,
    spentRp: 2,
  });

  expect((await put(owner, { scope: 'business', monthlyRp: 300_000 })).status).toBe(200);
  expect(
    (await put(owner, { scope: 'feature', scopeId: 'assistant', monthlyRp: 200_000 })).status,
  ).toBe(200);
  expect((await put(owner, { scope: 'store', scopeId: storeA, monthlyRp: 100_000 })).status).toBe(
    200,
  );
  const after = await usage(owner);
  expect(after.body.business).toStrictEqual({ limitRp: 300_000, spentRp: 2 });
  expect(after.body.features).toContainEqual({
    feature: 'assistant',
    limitRp: 200_000,
    spentRp: 0,
  });
  expect(after.body.stores).toContainEqual({
    storeId: storeA,
    name: 'A',
    limitRp: 100_000,
    spentRp: 2,
  });

  // Removing the business's own limit returns it to the default.
  expect((await put(owner, { scope: 'business', monthlyRp: null })).status).toBe(200);
  expect((await usage(owner)).body.business).toStrictEqual({ limitRp: 500_000, spentRp: 2 });

  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select('actorUserId')
    .where('action', '=', 'ai_limits.changed')
    .execute();
  expect(audit).toHaveLength(4);
});

test('a store owner sets and sees only their own store', async () => {
  const { p, storeA, storeB } = await setup();
  const storeOwner = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'SO',
    storeIds: [storeA],
    roleKeys: ['store_owner'],
  });
  const token = await seedControlSession(h, { tenantId: p.tenantId, userId: storeOwner });
  expect((await put(token, { scope: 'store', scopeId: storeA, monthlyRp: 50_000 })).status).toBe(
    200,
  );
  expect((await put(token, { scope: 'store', scopeId: storeB, monthlyRp: 50_000 })).status).toBe(
    403,
  );
  expect((await put(token, { scope: 'business', monthlyRp: 1 })).status).toBe(403);
  expect((await put(token, { scope: 'feature', scopeId: 'scan', monthlyRp: 1 })).status).toBe(403);
  const seen = await usage(token);
  expect(seen.status).toBe(200);
  expect(seen.body.business).toBeUndefined();
  expect(seen.body.stores).toStrictEqual([
    { storeId: storeA, name: 'A', limitRp: 50_000, spentRp: 0 },
  ]);
});

test('a cashier neither sees nor sets AI budgets, and another business’s store is refused', async () => {
  const { p, storeA, owner } = await setup();
  const cashier = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'K',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  const token = await seedControlSession(h, { tenantId: p.tenantId, userId: cashier });
  expect((await usage(token)).status).toBe(403);
  expect((await put(token, { scope: 'store', scopeId: storeA, monthlyRp: 1 })).status).toBe(403);

  const other = await provision(h, {
    tenantName: 'U',
    storeNames: ['X'],
    ownerName: 'P',
    ownerLogin: `p-${Math.random()}`,
  });
  expect(
    (await put(owner, { scope: 'store', scopeId: other.storeIds[0], monthlyRp: 1 })).status,
  ).toBe(403);
  expect(
    (await put(owner, { scope: 'user', scopeId: other.ownerUserId, monthlyRp: 1 })).status,
  ).toBe(403);
});
