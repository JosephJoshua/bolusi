// A blind count is saved when it is checked, and the count after it names it and keeps its figure,
// so the owner sees both and leaving the form hides nothing; a count that skips an open check, or
// an older app's count that knows no checks, is refused. Real Postgres, the production modules.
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

test('a checked count is followed by the next, which keeps its figure; skipping it is refused', async () => {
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
  const push = async (ops: Parameters<typeof processPushBatch>[2]) =>
    (await processPushBatch(pipeline, await provenIdentity(db, world), ops)).results;
  const none = { firstCounted: null, checkedCount: null };

  // Checked at Cek: the drawer's book is empty, so 90.000 is off and the check stays open.
  const check = count(10, 3, { ...none, counted: 90_000 });
  // Back in the form, the book's figure typed as a fresh count: refused, so is an older app's.
  const skipping = count(11, 3, { ...none, counted: 0 });
  expect(await push([check, skipping])).toEqual([
    expect.objectContaining({ status: 'accepted' }),
    expect.objectContaining({ status: 'rejected', reason: 'money.refusal.checkSkipped' }),
  ]);
  const old = count(12, 2, { counted: 0, firstCounted: null });
  expect(await push([old])).toEqual([
    expect.objectContaining({ status: 'rejected', code: 'SCHEMA_INVALID' }),
  ]);
  // Counted again, naming the check: the owner sees both figures.
  const recount = count(13, 3, {
    counted: 98_000,
    firstCounted: 90_000,
    checkedCount: id(10),
    note: 'Dihitung ulang',
  });
  expect(await push([recount])).toEqual([expect.objectContaining({ status: 'accepted' })]);

  const rows = await db
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'firstCounted', 'relatedEntryId'])
    .where('kind', '=', 'cash_counted')
    .orderBy('id')
    .execute();
  expect(
    rows.map((row) => [row.id, Number(row.amount), row.firstCounted, row.relatedEntryId]),
  ).toEqual([
    [id(10), 90_000, null, null],
    [id(13), 98_000, '90000', id(10)],
  ]);
});
