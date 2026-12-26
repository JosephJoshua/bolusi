// Migration 0214 gives whoever joined a group before it the place their reading began, so what was
// written before they came is not told to its author as read by them.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { down, up } from '../migrations/0214_chat_forward_pins_presence.js';
import { seedTenant, uuid, type TenantFixture } from './helpers/fixtures.js';
import { createTestDb, type TestDb } from './helpers/test-db.js';

let testDb: TestDb;
let world: TenantFixture;
let groups = 0;

beforeAll(async () => {
  testDb = await createTestDb();
  world = await seedTenant(testDb.db);
}, 120_000);

afterAll(async () => {
  await testDb?.close();
});

/** A group with messages at 1, 2 and 3 of its own ten; answers those places as they are stored. */
async function group(joinedAt: bigint, read: number): Promise<{ id: string; from: number }> {
  const { tenantId, userId } = world;
  const conversationId = uuid();
  const from = groups * 10;
  groups += 1;
  await testDb.db
    .insertInto('chatConversations')
    .values({
      id: conversationId,
      tenantId,
      kind: 'group',
      title: 'Teknisi',
      createdBy: userId,
      createdAt: 1n,
      changeSeq: 1n,
    })
    .execute();
  await testDb.db
    .insertInto('chatMembers')
    .values({ conversationId, tenantId, userId, joinedAt })
    .execute();
  await testDb.db
    .insertInto('chatReads')
    .values({ conversationId, tenantId, userId, readSeq: BigInt(from + read) })
    .execute();
  for (const [at, receivedAt] of [
    [1, 1_000n],
    [2, 2_000n],
    [3, 3_000n],
  ] as const) {
    const seq = BigInt(from + at);
    await testDb.db
      .insertInto('chatMessages')
      .values({
        id: uuid(),
        tenantId,
        conversationId,
        authorId: userId,
        body: 'pagi',
        sentAt: receivedAt,
        receivedAt,
        seq,
        changeSeq: seq,
      })
      .execute();
  }
  return { id: conversationId, from };
}

test('reading began where the group stood when the person joined', async () => {
  const joined = await group(2_500n, 3);
  const fromTheStart = await group(500n, 3);
  const readLess = await group(2_500n, 1);

  await down(testDb.db as never);
  await up(testDb.db as never);

  const rows = await testDb.db
    .selectFrom('chatReads')
    .select(['conversationId', 'startSeq', 'readSeq'])
    .execute();
  const start = new Map(rows.map((row) => [row.conversationId, Number(row.startSeq)]));
  expect(start.get(joined.id)).toBe(joined.from + 2);
  expect(start.get(fromTheStart.id)).toBe(0);
  expect(start.get(readLess.id)).toBe(readLess.from + 1);
});
