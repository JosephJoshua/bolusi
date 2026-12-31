// What the server says of a bank account's statement, told apart for this device: its own store, the
// others, and whether it may do without the server (`othersOf`).
import { replaceDeviceRegistry } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { nodeColumnAead } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../../test/better-sqlite3-driver.js';
import { lateDevicesHere, othersOf } from './runtime-adapter.js';

const ASK = { bankId: 'bank', qrisIds: [], cardIds: [], from: 0, before: 1 };
const HERE = { storeId: 'here', deviceId: 'phone' };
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
afterEach(() => closeClientDb());

test("this store's own records are kept apart from the other stores'", async () => {
  const store = (id: string, reportedUntil: number | null) => ({
    id,
    name: id,
    reportedUntil,
    lateDevice: null,
    bank: [],
    qris: [],
  });
  const stores = [store('there', null), store('here', 5)];
  const ledger = { started: false, since: null, balance: 0, bank: [], qris: [], cards: [] };
  const read = othersOf(
    () => Promise.resolve({ kind: 'listed', res: { stores, ledger } }),
    db.db,
    HERE,
  );
  expect(await read!(ASK)).toEqual({ kind: 'listed', own: stores[1], others: [stores[0]], ledger });
});

test('offline, it says whether another device of the store is in use', async () => {
  const device = (id: string, over: object = {}) => ({
    id,
    storeId: 'here',
    kind: 'member' as const,
    signingKeyPublic: id,
    status: 'active' as const,
    revokedAt: null,
    ...over,
  });
  const read = othersOf(() => Promise.resolve({ kind: 'offline' }), db.db, HERE)!;
  await replaceDeviceRegistry(db.db, [
    device('phone'),
    device('gone', { status: 'revoked', revokedAt: 1 }),
    device('elsewhere', { storeId: 'there' }),
    device('server', { kind: 'system' }),
  ]);
  expect(await read(ASK)).toEqual({ kind: 'offline', alone: true });
  await replaceDeviceRegistry(db.db, [device('phone'), device('counter')]);
  expect(await read(ASK)).toEqual({ kind: 'offline', alone: false });
});

test('a count without internet warns only where another device may have sold', async () => {
  const device = (id: string) => ({
    id,
    storeId: 'here',
    kind: 'member' as const,
    signingKeyPublic: id,
    status: 'active' as const,
    revokedAt: null,
  });
  const read = lateDevicesHere(() => Promise.resolve({ kind: 'offline' }), db.db, HERE)!;
  await replaceDeviceRegistry(db.db, [device('phone')]);
  expect(await read()).toEqual({ kind: 'listed', names: [] });
  await replaceDeviceRegistry(db.db, [device('phone'), device('counter')]);
  expect(await read()).toEqual({ kind: 'offline' });
});
