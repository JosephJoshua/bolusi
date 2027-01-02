// Migration 0246: whoever sells may send an order to the cashier, and every business gets a role
// that sends orders and takes no money, unless it already has one by that name.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0246_sales_counter_orders.js';
import { seedTenant, uuid, type TenantFixture } from './helpers/fixtures.js';
import { createTestDb, type TestDb } from './helpers/test-db.js';

let testDb: TestDb;
let world: TenantFixture;

beforeAll(async () => {
  testDb = await createTestDb();
  world = await seedTenant(testDb.db);
  await down(testDb.db as never);
}, 120_000);

afterAll(async () => {
  await testDb?.close();
});

const role = async (name: string, permissions: readonly string[]): Promise<string> => {
  const id = uuid();
  const { tenantId } = world;
  await testDb.db
    .insertInto('roles')
    .values({ id, tenantId, name, scopeType: 'store', isSystemDefault: true, createdAt: 1n })
    .execute();
  await testDb.db
    .insertInto('rolePermissions')
    .values(permissions.map((permissionId) => ({ roleId: id, permissionId, tenantId })))
    .execute();
  return id;
};
const permissionsOf = async (roleId: string) =>
  (
    await testDb.db
      .selectFrom('rolePermissions')
      .select('permissionId')
      .where('roleId', '=', roleId)
      .orderBy('permissionId')
      .execute()
  ).map((row) => row.permissionId);

test('whoever sells may send orders; the new role sends them and takes no money', async () => {
  const cashier = await role('cashier', ['sales.sell', 'sales.read']);
  const technician = await role('technician', ['sales.read']);
  await up(testDb.db as never);
  expect(await permissionsOf(cashier)).toStrictEqual(['sales.prepare', 'sales.read', 'sales.sell']);
  expect(await permissionsOf(technician)).toStrictEqual(['sales.read']);

  const made = await testDb.db
    .selectFrom('roles')
    .select(['id', 'scopeType', 'isSystemDefault', 'limited'])
    .where('tenantId', '=', world.tenantId)
    .where('name', '=', 'sales')
    .execute();
  expect(made).toMatchObject([{ scopeType: 'store', isSystemDefault: true, limited: false }]);
  const may = await permissionsOf(made[0]!.id);
  expect(may).toContain('sales.prepare');
  expect(may.filter((id) => /^(money|repair|purchasing)\.|sales\.sell/.test(id))).toStrictEqual([]);
});
