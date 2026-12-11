// Migration 0126 fills the category bon limit history from the log: the server never re-folds, so
// this is what lets it judge a late sale on bon by the limit the selling phone knew.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0126_sales_category_bon_limits.js';
import { seedOperation, seedTenant, uuid, type TenantFixture } from './helpers/fixtures.js';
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

test('every list save keeps Umum and each other category with its limit and time', async () => {
  const reseller = uuid();
  const first = await seedOperation(testDb.db, world, 1n, {
    type: 'sales.price_categories_set',
    entityId: world.tenantId,
    timestampMs: 1_000n,
    payload: {
      umum: { name: 'Umum', bonLimit: 0 },
      others: [{ id: reseller, name: 'Reseller', bonLimit: 500_000 }],
    },
  });
  const lowered = await seedOperation(testDb.db, world, 2n, {
    type: 'sales.price_categories_set',
    entityId: world.tenantId,
    timestampMs: 2_000n,
    payload: {
      basis: 1_000,
      umum: { name: 'Umum', bonLimit: 50_000 },
      others: [{ id: reseller, name: 'Reseller', bonLimit: 100_000 }],
    },
  });

  await down(testDb.db as never);
  await up(testDb.db as never);

  const rows = await testDb.db
    .selectFrom('salesCategoryBonLimits')
    .select(['id', 'categoryId', 'bonLimit', 'setBy', 'setAt'])
    .where('tenantId', '=', world.tenantId)
    .execute();
  const key = (row: { setAt: number; categoryId: string }) =>
    `${String(row.setAt)}:${row.categoryId}`;
  expect(
    rows
      .map((row) => ({ ...row, bonLimit: Number(row.bonLimit), setAt: Number(row.setAt) }))
      .sort((a, b) => key(a).localeCompare(key(b))),
  ).toEqual(
    [
      { id: first, categoryId: world.tenantId, bonLimit: 0, setAt: 1_000 },
      { id: first, categoryId: reseller, bonLimit: 500_000, setAt: 1_000 },
      { id: lowered, categoryId: world.tenantId, bonLimit: 50_000, setAt: 2_000 },
      { id: lowered, categoryId: reseller, bonLimit: 100_000, setAt: 2_000 },
    ]
      .map((row) => ({ ...row, setBy: world.userId }))
      .sort((a, b) => key(a).localeCompare(key(b))),
  );
});
