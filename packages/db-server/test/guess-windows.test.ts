// The server's wrong-guess counters on real Postgres (migration 0135): a window counts, ends,
// refunds, and is the same window for two hits that race.
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { guessWindowStoreOn, type GuessWindowStore } from '../src/guess-windows.js';

import { createTestDb, type TestDb } from './helpers/test-db.js';

let testDb: TestDb;
let store: GuessWindowStore;
beforeAll(async () => {
  testDb = await createTestDb();
  store = guessWindowStoreOn(testDb.db as unknown as Kysely<unknown>);
});
afterAll(async () => {
  await testDb.close();
});

const MIN = 60_000;

test('hits count within a window and start over once it ends', async () => {
  expect(await store.hit('login-fail:rina', 15 * MIN, 1_000)).toEqual({
    count: 1,
    startedAt: 1_000,
  });
  expect((await store.hit('login-fail:rina', 15 * MIN, 2_000)).count).toBe(2);
  expect((await store.hit('login-fail:other', 15 * MIN, 2_000)).count).toBe(1);
  expect(await store.hit('login-fail:rina', 15 * MIN, 1_000 + 15 * MIN)).toEqual({
    count: 1,
    startedAt: 1_000 + 15 * MIN,
  });
});

test('a refund takes back one hit of an open window only', async () => {
  await store.hit('approval-pin-fail:u1', MIN, 10_000);
  await store.hit('approval-pin-fail:u1', MIN, 10_000);
  await store.refund('approval-pin-fail:u1', 10_500);
  expect((await store.hit('approval-pin-fail:u1', MIN, 11_000)).count).toBe(2);
  await store.refund('approval-pin-fail:u1', 10_000 + MIN);
  expect((await store.hit('approval-pin-fail:u1', MIN, 10_000 + MIN - 1)).count).toBe(3);
});

test('hits that race all count', async () => {
  const counts = await Promise.all(
    Array.from({ length: 12 }, () => store.hit('person-pin-fail:d:u', MIN, 50_000)),
  );
  expect(counts.map((c) => c.count).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 12 }, (_, i) => i + 1),
  );
});

test('the key is kept only as a hash', async () => {
  await store.hit('login-ip:203.0.113.9', MIN, 1);
  const { rows } = await sql<{
    kind: string;
    keyHash: string;
  }>`SELECT kind, key_hash AS "keyHash" FROM guess_windows WHERE kind = 'login-ip'`.execute(
    testDb.db,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.keyHash).toMatch(/^[0-9a-f]{64}$/);
});

test('a sweep drops ended windows', async () => {
  await store.hit('sweep:a', 100, 1_000);
  await store.hit('sweep:b', 10_000, 1_000);
  await store.sweep(1_100);
  const { rows } = await sql<{
    n: string;
  }>`SELECT count(*) AS n FROM guess_windows WHERE kind = 'sweep'`.execute(testDb.db);
  expect(Number(rows[0]!.n)).toBe(1);
});

test('the app role, which request handlers connect as, may count, refund and sweep', async () => {
  await testDb.db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
    const asApp = guessWindowStoreOn(trx as unknown as Kysely<unknown>);
    expect((await asApp.hit('role:x', MIN, 1)).count).toBe(1);
    await asApp.refund('role:x', 2);
    await asApp.sweep(1 + MIN);
  });
});
