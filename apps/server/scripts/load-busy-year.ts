// Loads a year of a busy store into a real server's database, for timing a new device's setup
// against it (the ready copy, then the background check):
//
//   DATABASE_URL=postgres://bolusi_app:...@127.0.0.1:5432/bolusi \
//     pnpm --filter @bolusi/server exec tsx scripts/load-busy-year.ts --tenant <id>
//
// Provision the business first with `provision-tenant` (one store) and pass its tenant id. The
// history is written by the same commands as the first-sync benchmark (50 servisan and 120 sales a
// day, 5,000 items, weekly deliveries, a Kas day close; DAYS, TICKETS_PER_DAY, SALES_PER_DAY,
// CATALOG_ITEMS change it), by one counter device of the store, signed with that device's key and
// dated a year back. The changes go straight into the op log as accepted, in the order the device
// made them, without the server's rules, so this is for timing, not for checking them. With
// `FOLD=1` each change is also folded into the server's read models, as an accepted push does, for
// timing Beranda and Laporan over the year. The device and its five staff are added to the business.
import { parseArgs } from 'node:util';

import { registerModules, signedCoreJcsOf } from '@bolusi/core';
import { createServerProjectionEngine, forTenant } from '@bolusi/db-server';
import { opensslPort } from '@bolusi/test-support';

import { writeStoreHistory } from '../../../packages/modules/scripts/store-history.js';
import { SERVER_MODULES } from '../src/deps.js';
import { uuidv7 } from '../src/uuidv7.js';

const STAFF = [
  ['Maria Kambu', 'cashier'],
  ['Yosep Rumbiak', 'technician'],
  ['Natalis Wenda', 'technician'],
  ['Debora Mandacan', 'staff'],
  ['Agustina Mayor', 'store_owner'],
] as const;

const INSERT_BATCH = 1_000;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { tenant: { type: 'string' } } });
  const tenantId = values.tenant;
  if (tenantId === undefined) throw new Error('usage: load-busy-year --tenant <id>');

  const now = Date.now();
  const found = await forTenant(tenantId, async (db) => {
    const store = await db
      .selectFrom('stores')
      .select('id')
      .where('kind', '=', 'store')
      .orderBy('id')
      .executeTakeFirstOrThrow();
    const owner = await db
      .selectFrom('users')
      .select('id')
      .where('loginIdentifier', 'is not', null)
      .where('isSystem', '=', false)
      .orderBy('createdAt')
      .executeTakeFirstOrThrow();
    const roles = await db.selectFrom('roles').select(['id', 'name']).execute();
    return { storeId: store.id, ownerId: owner.id, roles };
  });
  const roleId = (name: string) => found.roles.find((role) => role.name === name)!.id;
  const staffIds = STAFF.map(() => uuidv7(now));

  const days = Number(process.env['DAYS'] ?? 365);
  const started = performance.now();
  const history = await writeStoreHistory({
    days,
    ticketsPerDay: Number(process.env['TICKETS_PER_DAY'] ?? 50),
    salesPerDay: Number(process.env['SALES_PER_DAY'] ?? 120),
    catalogItems: Number(process.env['CATALOG_ITEMS'] ?? 5_000),
    openTickets: 40,
    // Ids come from the seed: another business loaded on the same server needs another one.
    seed: Number(process.env['SEED'] ?? 1 + (now % 997)),
    // cashier, technician, technician, nobody, owner, store owner (openRepairHarness)
    shared: {
      tenantId,
      storeId: found.storeId,
      users: [...staffIds.slice(0, 4), found.ownerId, staffIds[4]!],
    },
    onDay: (day) => {
      if (day % 30 === 0) process.stderr.write(`  wrote day ${day}/${days}\n`);
    },
  });
  const { ops, writer } = history;
  process.stderr.write(
    `history: ${ops.length} changes, ${history.tickets} servisan, ${history.sales} sales in ` +
      `${((performance.now() - started) / 1000).toFixed(0)} s\n`,
  );

  await forTenant(tenantId, async (db) => {
    for (const [index, [name, role]] of STAFF.entries()) {
      const userId = staffIds[index]!;
      await db
        .insertInto('users')
        .values({
          id: userId,
          tenantId,
          name,
          loginIdentifier: null,
          passwordVerifier: null,
          status: 'active',
          isSystem: false,
          createdAt: BigInt(now),
          createdBy: found.ownerId,
        })
        .execute();
      await db
        .insertInto('userStores')
        .values({ userId, storeId: found.storeId, tenantId })
        .execute();
      await db
        .insertInto('userRoles')
        .values({ tenantId, userId, roleId: roleId(role), storeId: found.storeId })
        .execute();
    }
    const last = ops.at(-1)!;
    await db
      .insertInto('devices')
      .values({
        id: writer.deviceId,
        tenantId,
        storeId: found.storeId,
        kind: 'member',
        name: 'Kasir lama',
        signingKeyPublic: writer.signingKeyPublic,
        tokenHash: null,
        enrolledAt: BigInt(ops[0]!.timestamp),
        enrolledBy: found.ownerId,
        status: 'active',
        lastSeq: BigInt(last.seq),
        lastHash: last.hash,
      })
      .execute();
  });

  const counter = await forTenant(tenantId, (db) =>
    db
      .selectFrom('tenantOpCounters')
      .select('nextServerSeq')
      .where('tenantId', '=', tenantId)
      .executeTakeFirstOrThrow(),
  );
  let serverSeq = Number(counter.nextServerSeq);
  const fold = process.env['FOLD'] === '1';
  const { projections } = registerModules(SERVER_MODULES);
  const insertStarted = performance.now();
  for (let start = 0; start < ops.length; start += INSERT_BATCH) {
    const batch = ops.slice(start, start + INSERT_BATCH);
    await forTenant(tenantId, async (db) => {
      const row = (op: (typeof batch)[number]) => ({
        id: op.id,
        tenantId: op.tenantId,
        storeId: op.storeId,
        userId: op.userId,
        deviceId: op.deviceId,
        seq: op.seq,
        type: op.type,
        entityType: op.entityType,
        entityId: op.entityId,
        schemaVersion: op.schemaVersion,
        payload: JSON.stringify(op.payload),
        timestampMs: op.timestamp,
        location: op.location === null ? null : JSON.stringify(op.location),
        source: op.source,
        agentInitiated: op.agentInitiated,
        agentConversationId: op.agentConversationId,
        previousHash: op.previousHash,
        hash: op.hash,
        signature: op.signature,
        signedCoreJcs: signedCoreJcsOf(op, opensslPort),
        serverSeq: serverSeq++,
        receivedAt: op.timestamp,
        clockSkewFlagged: false,
        otherStoreId: null,
      });
      if (fold) {
        // One at a time, as an accepted push is: a fold may read the log, and must not see an op
        // it is yet to fold.
        const engine = createServerProjectionEngine(db as never, tenantId, projections, {
          batchWatermarks: true,
        });
        for (const op of batch) {
          await db.insertInto('operations').values(row(op)).execute();
          await engine.applyPulledOp(op);
        }
        await engine.advancePulledWatermarks(serverSeq - 1);
      } else {
        await db.insertInto('operations').values(batch.map(row)).execute();
      }
      await db
        .updateTable('tenantOpCounters')
        .set({ nextServerSeq: String(serverSeq) })
        .where('tenantId', '=', tenantId)
        .execute();
    });
    if ((start / INSERT_BATCH) % 50 === 0) {
      process.stderr.write(`  inserted ${start + batch.length}/${ops.length}\n`);
    }
  }
  process.stderr.write(
    `loaded ${ops.length} changes in ${((performance.now() - insertStarted) / 1000).toFixed(0)} s\n`,
  );
  await writer.close();
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
