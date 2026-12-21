// Tenant policies read the request's tenant once per query: the setting sits in a sub-select, which
// Postgres plans as one value, not a call and a cast for each row a report scans (migration 0164).
// A new table gets the form from `enableTenantRls`; this sweep refuses any policy that does not.
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0164_tenant_policy_once.js';
import { createTestDb, type TestDb } from './helpers/test-db.js';

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
}, 120_000);

afterAll(async () => {
  await testDb?.close();
});

/** Every policy expression that reads the tenant setting, as Postgres prints it back. */
async function tenantExpressions(): Promise<string[]> {
  const { rows } = await sql<{ expression: string }>`
    SELECT e AS "expression"
      FROM pg_policy p
      CROSS JOIN LATERAL unnest(ARRAY[pg_get_expr(p.polqual, p.polrelid),
                                      pg_get_expr(p.polwithcheck, p.polrelid)]) AS e
     WHERE e LIKE '%app.tenant_id%'
  `.execute(testDb.db);
  return rows.map((row) => row.expression);
}

const once = (expression: string) =>
  /\(\s*SELECT \(current_setting\('app\.tenant_id'/.test(expression);

test('every tenant policy reads the tenant once per query', async () => {
  const expressions = await tenantExpressions();
  // A sweep that looked at nothing would pass.
  expect(expressions.length).toBeGreaterThan(100);
  expect(expressions.filter((expression) => !once(expression))).toEqual([]);
});

test('the migration turns the per-row form back and forth without touching anything else', async () => {
  // A migration runs on the schema-level handle.
  const schema = testDb.db as unknown as Kysely<unknown>;
  const before = await tenantExpressions();
  await down(schema);
  const perRow = await tenantExpressions();
  expect(perRow.filter(once)).toEqual([]);
  expect(perRow).toHaveLength(before.length);
  await up(schema);
  // Applying it twice changes nothing more.
  await up(schema);
  expect((await tenantExpressions()).sort()).toEqual([...before].sort());
});
