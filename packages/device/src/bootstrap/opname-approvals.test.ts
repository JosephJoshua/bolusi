// An opname's page says where its approval stands with the server, read from a REAL op log.
import { insertOpLogRow, markSyncResult } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { ChainBuilder, makeWorld, noblePort, nodeColumnAead, opRowOf } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { readOpnameApprovals } from './opname-approvals.js';

const OPNAME = '01920000-0000-7000-8000-0000000d0b01';
const REFUSED = { kind: 'rejected', rejectionCode: 'PERMISSION_DENIED', rejectionReason: 'x' };
let db: ClientDb;

beforeEach(async () => {
  await closeClientDb();
  db = await openClientDb({
    driverFactory: openBetterSqlite3Driver,
    keyStore: { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) },
    aead: nodeColumnAead,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => 1 });
});
afterEach(async () => {
  await closeClientDb();
});

test('an approval waits, is refused to the one who gave it, and is old news once sent on again', async () => {
  const builder = new ChainBuilder(makeWorld(4410, noblePort), noblePort);
  builder.genesis();
  const add = async (type: string) => {
    const op = builder.append({
      type,
      entityType: 'opname',
      entityId: OPNAME,
      payload: {},
    });
    await insertOpLogRow(db.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    return op;
  };
  const read = (viewer: string) => readOpnameApprovals(db.db, [OPNAME], viewer);

  const approval = await add('inventory.opname_approved');
  const { userId } = await db.db
    .selectFrom('operations')
    .select('userId')
    .where('id', '=', approval.id)
    .executeTakeFirstOrThrow();
  expect(await read(userId)).toEqual({ [OPNAME]: { state: 'waiting' } });

  await markSyncResult(db.db as unknown as Parameters<typeof markSyncResult>[0], {
    id: approval.id,
    currentStatus: 'local',
    event: REFUSED as Parameters<typeof markSyncResult>[1]['event'],
  });
  expect(await read(userId)).toEqual({
    [OPNAME]: { state: 'refused', code: 'PERMISSION_DENIED', reason: 'x' },
  });
  expect(await read('someone-else')).toEqual({});

  await add('inventory.opname_submitted');
  expect(await read(userId)).toEqual({});
  expect(await readOpnameApprovals(db.db, [], userId)).toEqual({});
});
