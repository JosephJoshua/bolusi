// Migration 0202: an account name is one name however it is capitalised, and accounts that already
// differed only by capitals keep signing in with the name exactly as typed.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0204_login_names_any_case.js';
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

async function account(loginIdentifier: string): Promise<string> {
  const id = uuid();
  await testDb.db
    .insertInto('users')
    .values({ id, tenantId: world.tenantId, name: 'Akun', loginIdentifier, createdAt: 1n })
    .execute();
  return id;
}

async function found(name: string): Promise<string[]> {
  const { rows } = await sql<{
    userId: string;
  }>`SELECT * FROM auth_find_login_credential(${name})`.execute(testDb.db);
  return rows.map((row) => row.userId);
}

test('finds the account in any capitals and refuses a second one', async () => {
  const manager = await account('lane-manajer');
  expect(await found('Lane-Manajer')).toEqual([manager]);
  expect(await found('lane-manajer')).toEqual([manager]);
  expect(await found('lane-manaje')).toEqual([]);
  // A Turkish dotted capital I is not one of its capitals, whatever the database's locale says.
  await account('rina');
  expect(await found('RINA')).toHaveLength(1);
  expect(await found('R\u0130NA')).toEqual([]);
  await expect(account('LANE-MANAJER')).rejects.toThrow(/uq_users_login_identifier_lower/);
});

test('accounts that already differ only by capitals each keep their own sign-in', async () => {
  await down(testDb.db as never);
  const upper = await account("Toko'Satu");
  const lower = await account("toko'satu");
  await up(testDb.db as never);

  expect(await found("Toko'Satu")).toEqual([upper]);
  expect(await found("toko'satu")).toEqual([lower]);
  // Neither, rather than a guess at which was meant.
  expect(await found("TOKO'SATU")).toEqual([]);
  // Every other name is still held to one account.
  await expect(account('Lane-Manajer')).rejects.toThrow(/uq_users_login_identifier_lower/);
});
