// A record entered late may name an earlier day, but not one in a month the owner closed, nor one
// before the business began: only the server knows the closes. Real Postgres, production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { ChainBuilder, makeWorld } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { booksOpenFrom } from '../../../src/reports/months.js';
import { provenIdentity, seedWorld } from '../oplog/helpers.js';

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
  `01920000-0000-7000-8000-0000000d${n.toString(16).padStart(4, '0')}`;
const BANK = `account:${id(0x70)}`;

test('a late record is refused in a closed month and before the business began', async () => {
  const world = makeWorld(7311, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  // The business began in July; it is 12 September now.
  const createdAt = Date.UTC(2024, 6, 5);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash, createdAt });
  await db
    .insertInto('reportMonthCloses')
    .values({
      id: id(0x60),
      tenantId: world.tenantId,
      month: '2024-07',
      closedAt: BigInt(NOW - 700_000),
      closedBy: world.userId,
      figures: JSON.stringify({}),
    })
    .execute();
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const pipeline: OplogPipelineDeps = {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
  let n = 0x100;
  const push = async (type: string, entityType: string, schemaVersion: number, payload: object) => {
    const op = builder.append({
      type,
      entityType,
      entityId: type === 'money.account_saved' ? id(0x70) : id((n += 1)),
      schemaVersion,
      payload: payload as Record<string, unknown>,
      timestamp: NOW - 500_000 + n * 100,
    });
    const { results } = await processPushBatch(pipeline, await provenIdentity(db, world), [op]);
    return results[0];
  };
  const accepted = expect.objectContaining({ status: 'accepted' });
  const refused = expect.objectContaining({
    status: 'rejected',
    reason: 'money.refusal.monthClosed',
  });
  expect(
    await push('money.account_saved', 'money_account', 1, {
      kind: 'transfer',
      name: 'BCA',
      active: true,
    }),
  ).toEqual(accepted);
  const takes = (on: string) =>
    push('money.cash_moved', 'money_entry', 6, {
      kind: 'withdrawal',
      amount: 50_000,
      reason: 'Pribadi',
      account: null,
      drawer: BANK,
      category: null,
      receipt: null,
      shippingOfReturn: null,
      outsideJob: null,
      on,
      bankLine: null,
    });
  const equipment = (on: string) =>
    push('money.book_recorded', 'money_owner_entry', 2, {
      kind: 'equipment_bought',
      name: 'Solder',
      amount: 900_000,
      source: BANK,
      lifeMonths: 12,
      on,
    });
  expect(await takes('2024-07-31')).toEqual(refused);
  expect(await equipment('2024-07-31')).toEqual(refused);
  // Before the first month there was no business to record it in.
  expect(await takes('2024-06-30')).toEqual(refused);
  expect(await takes('2024-08-01')).toEqual(accepted);
  // Devices are told, so their forms offer no closed day.
  expect(await forTenantOn(db)(world.tenantId, booksOpenFrom)).toBe('2024-08');
  expect(await equipment('2024-08-31')).toEqual(accepted);
  // Opened again, July takes records once more.
  await db
    .updateTable('reportMonthCloses')
    .set({ reopenedAt: BigInt(NOW), reopenedBy: world.userId, reopenReason: 'Bon tertinggal' })
    .execute();
  expect(await takes('2024-07-31')).toEqual(accepted);
  expect(await forTenantOn(db)(world.tenantId, booksOpenFrom)).toBe('2024-07');
});
