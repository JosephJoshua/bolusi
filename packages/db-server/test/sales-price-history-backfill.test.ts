// Migration 0100 fills the sell price history from the log: the server never re-folds, so this is
// what lets it judge a late sale at the prices in force when it was made.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0100_sales_price_history.js';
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

test('every price set and cleared is kept with its time, a store price only under its store', async () => {
  const itemId = uuid();
  const reseller = uuid();
  const set = await seedOperation(testDb.db, world, 1n, {
    type: 'sales.prices_set',
    entityId: itemId,
    timestampMs: 1_000n,
    payload: {
      prices: [
        { categoryId: world.tenantId, price: 35_000 },
        { categoryId: reseller, price: 25_000 },
      ],
    },
  });
  const cleared = await seedOperation(testDb.db, world, 2n, {
    type: 'sales.prices_set',
    entityId: itemId,
    timestampMs: 2_000n,
    payload: { prices: [{ categoryId: reseller, price: null }] },
  });
  const ownStore = await seedOperation(testDb.db, world, 3n, {
    type: 'sales.store_prices_set',
    entityId: world.storeId,
    timestampMs: 3_000n,
    payload: { prices: [{ itemId, categoryId: world.tenantId, price: 38_000 }] },
  });
  // Named for another store's entity: the applier keeps nothing for it, and neither does this.
  await seedOperation(testDb.db, world, 4n, {
    type: 'sales.store_prices_set',
    entityId: uuid(),
    timestampMs: 4_000n,
    payload: { prices: [{ itemId, categoryId: world.tenantId, price: 1 }] },
  });

  await down(testDb.db as never);
  await up(testDb.db as never);

  const list = await testDb.db
    .selectFrom('salesPriceHistory')
    .select(['id', 'itemId', 'categoryId', 'price', 'setBy', 'setAt'])
    .where('tenantId', '=', world.tenantId)
    .orderBy('setAt')
    .orderBy('categoryId')
    .execute();
  expect(
    list.map((row) => ({
      ...row,
      price: row.price === null ? null : Number(row.price),
      setAt: Number(row.setAt),
    })),
  ).toEqual(
    [
      { id: set, categoryId: world.tenantId, price: 35_000, setAt: 1_000 },
      { id: set, categoryId: reseller, price: 25_000, setAt: 1_000 },
      { id: cleared, categoryId: reseller, price: null, setAt: 2_000 },
    ]
      .sort((a, b) => a.setAt - b.setAt || a.categoryId.localeCompare(b.categoryId))
      .map((row) => ({ ...row, itemId, setBy: world.userId })),
  );

  const store = await testDb.db
    .selectFrom('salesStorePriceHistory')
    .select(['id', 'storeId', 'itemId', 'price'])
    .where('tenantId', '=', world.tenantId)
    .execute();
  expect(store.map((row) => ({ ...row, price: Number(row.price) }))).toEqual([
    { id: ownStore, storeId: world.storeId, itemId, price: 38_000 },
  ]);
});
