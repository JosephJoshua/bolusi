// Migration 0210 reads from the audit log when people joined their stores, and says nothing where the
// log does not.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0211_user_stores_joined.js';
import { seedTenant, uuid, type TenantFixture } from './helpers/fixtures.js';
import { createTestDb, type TestDb } from './helpers/test-db.js';

let testDb: TestDb;
let world: TenantFixture;

beforeAll(async () => {
  testDb = await createTestDb();
  world = await seedTenant(testDb.db);
}, 120_000);

afterAll(async () => {
  await testDb?.close();
});

test('the last time someone was added to a store, before they left it, is when they joined', async () => {
  const { tenantId, userId, storeId } = world;
  const other = uuid();
  const { db } = testDb;
  const audit = (at: number, action: string, before: object | null, after: object) =>
    db
      .insertInto('identityAudit')
      .values({
        id: uuid(),
        tenantId,
        action,
        entityType: 'user',
        entityId: userId,
        before: before === null ? null : JSON.stringify(before),
        after: JSON.stringify(after),
        at: String(at),
      })
      .execute();
  await db.deleteFrom('userStores').where('userId', '=', userId).execute();
  await db.insertInto('userStores').values({ tenantId, userId, storeId }).execute();
  const joined = async () => {
    await down(db as never);
    await up(db as never);
    const now = await db
      .selectFrom('userStores')
      .select('joinedAt')
      .where('userId', '=', userId)
      .executeTakeFirstOrThrow();
    const left = await db
      .selectFrom('staffDepartures')
      .select('joinedAt')
      .where('userId', '=', userId)
      .execute();
    return [now, ...left].map((row) => (row.joinedAt === null ? null : Number(row.joinedAt)));
  };
  expect(await joined()).toEqual([null]);

  await audit(1_000, 'user.created', null, { storeIds: [storeId] });
  // Left at 3.000 and back at 4.000; a later change that keeps the store, or says none, is no joining.
  await audit(3_000, 'user.updated', { storeIds: [storeId] }, { storeIds: [other] });
  await audit(4_000, 'user.updated', { storeIds: [other] }, { storeIds: [storeId] });
  await audit(5_000, 'user.updated', { storeIds: [storeId] }, { storeIds: [other, storeId] });
  await audit(6_000, 'user.updated', {}, { name: 'Rina' });
  await db
    .insertInto('staffDepartures')
    .values({ tenantId, userId, storeId, leftAt: '3000', returnedAt: '4000', roleIds: [] })
    .execute();
  expect(await joined()).toEqual([4_000, 1_000]);
});
