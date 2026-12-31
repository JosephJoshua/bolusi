// AI budgets over HTTP (docs/ai.md): the main owner alone sets the business's one monthly limit
// and reads what AI cost; every change is audited.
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
  const [storeA] = p.storeIds as [string, string];
  return {
    p,
    storeA,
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
  expect(before.body).toMatchObject({
    limitRp: 500_000,
    spentRp: 2,
    // Only what cost something: not the other store, nor a feature nobody used.
    stores: [{ name: 'A', spentRp: 2 }],
    features: [{ feature: 'scan', spentRp: 2 }],
    users: [{ name: 'O', spentRp: 2 }],
  });

  expect((await put(owner, { monthlyRp: 300_000 })).status).toBe(200);
  expect((await put(owner, { monthlyRp: 200_000 })).status).toBe(200);
  expect((await usage(owner)).body).toMatchObject({ limitRp: 200_000, spentRp: 2 });
  // Removing it returns to the default.
  expect((await put(owner, { monthlyRp: null })).status).toBe(200);
  expect((await usage(owner)).body).toMatchObject({ limitRp: 500_000 });
  // A limit of one store, person or feature is no more.
  expect((await put(owner, { scope: 'store', scopeId: storeA, monthlyRp: 1 })).status).toBe(422);

  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select(['before', 'after'])
    .where('action', '=', 'ai_limits.changed')
    .execute();
  expect(audit).toHaveLength(3);
  expect(audit).toContainEqual({
    before: { monthlyRp: 300_000 },
    after: { monthlyRp: 200_000 },
  });
});

test('nobody but the main owner sees or sets it, and another business is not touched', async () => {
  const { p, storeA, owner } = await setup();
  for (const role of ['store_owner', 'cashier']) {
    const userId = await seedUser(h, {
      tenantId: p.tenantId,
      name: role,
      storeIds: [storeA],
      roleKeys: [role],
    });
    const token = await seedControlSession(h, { tenantId: p.tenantId, userId });
    expect((await usage(token)).status).toBe(403);
    expect((await put(token, { monthlyRp: 1 })).status).toBe(403);
  }
  const other = await setup();
  expect((await put(owner, { monthlyRp: 100_000 })).status).toBe(200);
  expect((await usage(other.owner)).body).toMatchObject({ limitRp: 500_000 });
});
