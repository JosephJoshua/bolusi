// What Tanya AI remembers for a person (docs/ai.md, "What it remembers"): read with every question of
// theirs, shown to them, and deleted by them. Another person's is never found.
import type { AiMemory, MemoriesRes } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';

import { uuidv7 } from '../uuidv7.js';
import type { MemoryChange } from './notes.js';

/** Everything remembered for the person, oldest first. */
export async function memoriesOf(db: TenantDb, userId: string): Promise<MemoriesRes['memories']> {
  const rows = await db
    .selectFrom('aiMemories')
    .select(['id', 'text', 'createdAt'])
    .where('userId', '=', userId)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return rows.map(({ id, text, createdAt }) => ({ id, text, keptAt: Number(createdAt) }));
}

/** What each of these answers remembered and still does, by answer. */
export async function rememberedIn(
  db: TenantDb,
  userId: string,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, AiMemory[]>> {
  const found = new Map<string, AiMemory[]>();
  if (turnIds.length === 0) return found;
  const rows = await db
    .selectFrom('aiMemories')
    .select(['id', 'text', 'turnId'])
    .where('userId', '=', userId)
    .where('turnId', 'in', [...turnIds])
    .orderBy('id')
    .execute();
  for (const { turnId, ...memory } of rows) {
    found.set(turnId, [...(found.get(turnId) ?? []), memory]);
  }
  return found;
}

/** Forgets one thing; false when the person has no such thing. */
export async function forgetMemory(db: TenantDb, userId: string, id: string): Promise<boolean> {
  const removed = await db
    .deleteFrom('aiMemories')
    .where('id', '=', id)
    .where('userId', '=', userId)
    .executeTakeFirst();
  return Number(removed.numDeletedRows) > 0;
}

export interface MemoriesChanged {
  readonly remembered: readonly AiMemory[];
  /** No longer remembered: forgotten, or remembered anew. */
  readonly forgot: readonly string[];
}

/** Makes the changes an answer came to, in order. */
export async function changeMemories(
  db: TenantDb,
  answer: {
    readonly tenantId: string;
    readonly userId: string;
    readonly turnId: string;
    readonly memory: readonly MemoryChange[];
    readonly now: number;
  },
): Promise<MemoriesChanged> {
  const remembered: AiMemory[] = [];
  const forgot: string[] = [];
  for (const change of answer.memory) {
    const gone = change.kind === 'forget' ? change.id : change.replaces;
    if (gone !== undefined) {
      await forgetMemory(db, answer.userId, gone);
      forgot.push(gone);
    }
    if (change.kind === 'forget') continue;
    const memory = { id: uuidv7(answer.now), text: change.text };
    await db
      .insertInto('aiMemories')
      .values({
        ...memory,
        tenantId: answer.tenantId,
        userId: answer.userId,
        turnId: answer.turnId,
        createdAt: String(answer.now),
      })
      .execute();
    remembered.push(memory);
  }
  return { remembered, forgot };
}
