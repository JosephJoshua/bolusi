// While another store is open for a visit, its people are the ones named: who repairs there, who is
// paid there and who left it, never this device's own staff.
import { replaceUsersDirectory } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { nodeColumnAead } from '@bolusi/test-support';
import { sql } from 'kysely';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../../test/better-sqlite3-driver.js';
import { createRepairRuntime, type RepairRuntimeDeps } from './runtime-adapter.js';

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
  await replaceUsersDirectory(db.db, [
    { id: 'budi', name: 'Budi', photoMediaId: null, status: 'active' },
    { id: 'joko', name: 'Joko', photoMediaId: null, status: 'deactivated' },
  ]);
  for (const [id, name, status] of [
    ['sari', 'Sari', 'active'],
    ['kasir', 'Dewi', 'active'],
    ['anton', 'Anton', 'deactivated'],
  ] as const) {
    await sql`
      INSERT INTO visited_people (id, name, status, grants, whereabouts)
      VALUES (${id}, ${name}, ${status}, '[]', '{"excused":[{"from":1,"to":5}]}')
    `.execute(db.db);
  }
});
afterEach(() => closeClientDb());

const runtime = (visiting: boolean, asked: unknown[] = []) =>
  createRepairRuntime({
    db: db.db,
    identity: { userId: 'u', storeId: 's', tenantId: 't', deviceId: 'd' },
    invalidation: { subscribeTables: () => () => undefined },
    media: {},
    visiting,
    runtime: {
      commands: {
        offers: () => true,
        createContext: () => ({}),
        enforcementPoint: {
          hasPermission: ({ userId }: { readonly userId: string }) => userId !== 'kasir',
        },
      },
      queries: {
        execute: (_query: unknown, input: unknown) => {
          asked.push(input);
          return Promise.resolve({ rows: [], nextCursor: null });
        },
      },
    },
  } as unknown as RepairRuntimeDeps);

test("a visited store's technicians, staff and leavers are its own", async () => {
  const visit = runtime(true);
  expect(await visit.technicians()).toEqual([{ id: 'sari', name: 'Sari' }]);
  expect(await visit.pay?.staff()).toEqual([
    { id: 'sari', name: 'Sari', excused: [{ from: 1, to: 5 }] },
  ]);
  expect(await visit.pay?.formerStaff()).toEqual([
    { id: 'anton', name: 'Anton', excused: [{ from: 1, to: 5 }] },
  ]);

  const home = runtime(false);
  expect(await home.technicians()).toEqual([{ id: 'budi', name: 'Budi' }]);
  expect(await home.pay?.formerStaff()).toEqual([{ id: 'joko', name: 'Joko' }]);
});

test("nobody's servisan there are asked for with who repairs there", async () => {
  const asked: unknown[] = [];
  await runtime(true, asked).query('listTickets', {
    filter: { unassigned: true },
    sort: 'board',
    limit: 1,
  } as never);
  expect(asked).toEqual([
    { filter: { unassigned: true, staffIds: ['sari'] }, sort: 'board', limit: 1 },
  ]);
});
