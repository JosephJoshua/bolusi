// A blind count counted again keeps the first figure the counter checked, so the owner sees both:
// the server stores it with the count, and an older device's count without it still folds. Real
// Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { ChainBuilder, makeWorld } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, provenIdentity, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

const NOW = 1_726_100_000_000;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

test('a count keeps its first checked figure, and an older count without one still folds', async () => {
  const world = makeWorld(7201, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 60_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash, grants: 'none' });
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.countCash],
  });
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const pipeline: OplogPipelineDeps = {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
  const count = (n: number, schemaVersion: number, payload: object) =>
    builder.append({
      type: 'money.cash_counted',
      entityType: 'money_entry',
      entityId: id(n),
      schemaVersion,
      payload: { counted: 98_000, note: '', ...payload } as Record<string, unknown>,
    });
  const ops = [
    count(10, 2, { firstCounted: 90_000 }),
    count(11, 2, { firstCounted: null }),
    count(12, 1, {}),
  ];
  const results = (await processPushBatch(pipeline, await provenIdentity(db, world), ops)).results;
  expect(results).toEqual(ops.map(() => expect.objectContaining({ status: 'accepted' })));

  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'firstCounted'])
    .where('id', 'in', [id(10), id(11), id(12)])
    .orderBy('id')
    .execute();
  expect(rows.map((row) => [row.id, Number(row.amount), row.firstCounted])).toEqual([
    [id(10), 98_000, '90000'],
    [id(11), 98_000, null],
    [id(12), 98_000, null],
  ]);
});
