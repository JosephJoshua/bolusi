// Migration 0242: the amounts per kind a limited role had become one per servisan or sale and one
// per day, never further than the role could go before, and approving a stock opname is an owner's.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0242_one_limit_per_role.js';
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

async function role(
  name: string,
  permissions: readonly string[],
  limits: Readonly<Record<string, number>> = {},
  isSystemDefault = false,
): Promise<string> {
  const id = uuid();
  const { tenantId, storeId } = world;
  await testDb.db
    .insertInto('roles')
    .values({
      id,
      tenantId,
      name,
      scopeType: 'store',
      isSystemDefault,
      limited: true,
      createdAt: 1n,
    })
    .execute();
  await testDb.db
    .insertInto('rolePermissions')
    .values(permissions.map((permissionId) => ({ roleId: id, permissionId, tenantId })))
    .execute();
  for (const [kind, amount] of Object.entries(limits)) {
    await testDb.db
      .insertInto('roleLimits')
      .values({
        tenantId,
        roleId: id,
        storeId,
        kind,
        amount: BigInt(amount),
        updatedBy: uuid(),
        updatedAt: 1n,
      })
      .execute();
  }
  return id;
}

async function amounts(roleId: string): Promise<Record<string, number>> {
  const rows = await testDb.db
    .selectFrom('roleLimits')
    .select(['kind', 'amount'])
    .where('roleId', '=', roleId)
    .execute();
  return Object.fromEntries(rows.map((row) => [row.kind, Number(row.amount)]));
}

async function approvesOpname(roleId: string): Promise<boolean> {
  const { rows } = await sql`
    SELECT 1 FROM role_permissions
    WHERE role_id = ${roleId} AND permission_id = 'inventory.approve_opname'
  `.execute(testDb.db);
  return rows.length > 0;
}

test('a role keeps the lowest amount it had for what it may do, and no opname', async () => {
  const everything = ['repair.discount', 'money.refund', 'money.extend_credit'];
  const manager = await role('manajer', [...everything, 'inventory.approve_opname'], {
    priceDrop: 50_000,
    refund: 30_000,
    credit: 100_000,
    stockLoss: 1_000,
    advance: 1_000_000,
  });
  // An amount for something the role may not do does not lower the rest.
  const discounts = await role('diskon', ['repair.discount'], { priceDrop: 50_000, refund: 0 });
  // Something it may do with no amount set was Rp 0, and stays so.
  const unset = await role('separuh', everything, { priceDrop: 50_000 });
  // Only kasbon and opname had an amount, both an owner's now.
  const kasbon = await role('kasbon', ['pay.advances'], { advance: 500_000 });
  const owner = await role('store_owner', ['inventory.approve_opname'], {}, true);

  await up(testDb.db as never);

  expect(await amounts(manager)).toEqual({ perRecord: 30_000, perDay: 30_000 });
  expect(await amounts(discounts)).toEqual({ perRecord: 50_000, perDay: 50_000 });
  expect(await amounts(unset)).toEqual({ perRecord: 0, perDay: 0 });
  expect(await amounts(kasbon)).toEqual({});
  expect(await approvesOpname(manager)).toBe(false);
  expect(await approvesOpname(owner)).toBe(true);
});
