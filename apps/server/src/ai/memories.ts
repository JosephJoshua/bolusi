// What Tanya AI remembers (docs/ai.md, "What it remembers"): a person's own notes, read with every
// question of theirs, and the business's, read with everyone's. A person sees and deletes their own;
// owners keep the business's. Another person's own notes are never found.
import { AI_HABIT_QUIET_DAYS, storeDayOf, type AiHabitTopic, type AiMemory } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';
import { z } from 'zod';

import { uuidv7 } from '../uuidv7.js';
import type { MemoryChange } from './notes.js';

const DAY_MS = 86_400_000;

/** One remembered thing, as the person may use it. */
export interface Memory {
  readonly id: string;
  readonly text: string;
  /** The business's: read with everyone's questions, kept by its owners. */
  readonly shared: boolean;
  /** A business note waiting for the owner who said it to agree. */
  readonly proposed: boolean;
  /** What a habit is about; null for what was told. */
  readonly topic: AiHabitTopic | null;
  /** In how many questions a habit was seen. */
  readonly times: number | null;
  /** The last store day it holds. */
  readonly until: string | null;
  readonly keptAt: number;
  /** Learned at night and not shown to them yet. */
  readonly fresh: boolean;
}

/** Whose notes: a person, and whether they keep the business's. */
export interface Keeper {
  readonly userId: string;
  readonly owner: boolean;
}

/** Whether they may change or delete it. */
export const keeps = (keeper: Pick<Keeper, 'owner'>, memory: Pick<Memory, 'shared'>): boolean =>
  !memory.shared || keeper.owner;

/** What is remembered for the person and for the business, oldest first; what is over is not. */
export async function memoriesOf(db: TenantDb, keeper: Keeper, now: number): Promise<Memory[]> {
  const rows = await db
    .selectFrom('aiMemories')
    .select(['id', 'text', 'shared', 'proposed', 'topic', 'times', 'until', 'createdAt'])
    .select(['turnId', 'seenAt', 'userId'])
    .where((eb) =>
      eb.or([
        // A proposal is its owner's alone: it was found in what they asked.
        eb.and([eb('shared', '=', true), eb('proposed', '=', false)]),
        eb.and([eb('userId', '=', keeper.userId), eb('shared', '=', false)]),
        ...(keeper.owner ? [eb('userId', '=', keeper.userId)] : []),
      ]),
    )
    .where((eb) => eb.or([eb('until', 'is', null), eb('until', '>=', storeDayOf(now))]))
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    shared: row.shared,
    proposed: row.proposed,
    topic: row.topic as AiHabitTopic | null,
    times: row.times,
    until: row.until,
    keptAt: Number(row.createdAt),
    fresh: row.turnId === null && row.seenAt === null && row.userId === keeper.userId,
  }));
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
    .select(['id', 'text', 'turnId', 'shared', 'proposed'])
    .where('userId', '=', userId)
    .where('turnId', 'in', [...turnIds])
    .orderBy('id')
    .execute();
  for (const { turnId, id, text, shared, proposed } of rows) {
    if (turnId === null) continue;
    found.set(turnId, [
      ...(found.get(turnId) ?? []),
      { id, text, ...(shared ? { shared } : {}), ...(proposed ? { proposed } : {}) },
    ]);
  }
  return found;
}

// ── learning ───────────────────────────────────────────────────────────────────────────────────

const Quiet = z.record(z.string(), z.number()).catch({});

export interface Learning {
  readonly learns: boolean;
  /** Only questions asked after this are learned from. */
  readonly learnsFrom: number;
  /** The newest question already read at night. */
  readonly readTo: number;
  /** Until when a kind of habit is not guessed at. */
  readonly quiet: Readonly<Record<string, number>>;
}

/** How the person's questions are learned from; `lock` holds it until the transaction ends. */
export async function learningOf(db: TenantDb, userId: string, lock = false): Promise<Learning> {
  const row = await db
    .selectFrom('aiLearning')
    .select(['learns', 'learnsFrom', 'readTo', 'quiet'])
    .where('userId', '=', userId)
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();
  return {
    learns: row?.learns ?? true,
    learnsFrom: Number(row?.learnsFrom ?? 0),
    readTo: Number(row?.readTo ?? 0),
    quiet: Quiet.parse(row?.quiet ?? {}),
  };
}

export async function setLearning(
  db: TenantDb,
  tenantId: string,
  userId: string,
  change: Partial<Learning>,
): Promise<void> {
  const values = {
    ...(change.learns === undefined ? {} : { learns: change.learns }),
    ...(change.learnsFrom === undefined ? {} : { learnsFrom: String(change.learnsFrom) }),
    ...(change.readTo === undefined ? {} : { readTo: String(change.readTo) }),
    ...(change.quiet === undefined ? {} : { quiet: JSON.stringify(change.quiet) }),
  };
  await db
    .insertInto('aiLearning')
    .values({ tenantId, userId, ...values })
    .onConflict((oc) => oc.columns(['tenantId', 'userId']).doUpdateSet({ userId, ...values }))
    .execute();
}

/** Turns learning on or off. What was asked while it was off is never learned from. */
export async function switchLearning(
  db: TenantDb,
  tenantId: string,
  userId: string,
  learns: boolean,
  now: number,
): Promise<void> {
  const was = (await learningOf(db, userId)).learns;
  if (was === learns) return;
  await setLearning(db, tenantId, userId, { learns, ...(learns ? { learnsFrom: now } : {}) });
}

// ── changing ───────────────────────────────────────────────────────────────────────────────────

/** One they may change; undefined when there is no such thing for them. */
function own(db: TenantDb, keeper: Keeper, id: string) {
  return db
    .selectFrom('aiMemories')
    .select(['id', 'userId', 'topic'])
    .where('id', '=', id)
    .where((eb) =>
      eb.or([
        eb.and([eb('userId', '=', keeper.userId), eb('shared', '=', false)]),
        ...(keeper.owner
          ? [
              eb.and([
                eb('shared', '=', true),
                eb.or([eb('proposed', '=', false), eb('userId', '=', keeper.userId)]),
              ]),
            ]
          : []),
      ]),
    )
    .executeTakeFirst();
}

/**
 * Forgets one thing; false when there is no such thing for them. What was asked before is not
 * learned from again, or the same note would be back the next morning, and a habit forgotten is not
 * guessed at for a while.
 */
export async function forgetMemory(
  db: TenantDb,
  tenantId: string,
  keeper: Keeper,
  id: string,
  now: number,
): Promise<boolean> {
  const memory = await own(db, keeper, id);
  if (memory === undefined) return false;
  // Held before the note goes, as the night does: one forgetting, or the night, at a time.
  await setLearning(db, tenantId, memory.userId, {});
  const { quiet } = await learningOf(db, memory.userId, true);
  await db.deleteFrom('aiMemories').where('id', '=', id).execute();
  await setLearning(db, tenantId, memory.userId, {
    learnsFrom: now,
    ...(memory.topic === null
      ? {}
      : { quiet: { ...quiet, [memory.topic]: now + AI_HABIT_QUIET_DAYS * DAY_MS } }),
  });
  return true;
}

/** The owner says a note found in their questions is for the whole business; false when not theirs. */
export async function shareMemory(db: TenantDb, keeper: Keeper, id: string): Promise<boolean> {
  if (!keeper.owner) return false;
  const shared = await db
    .updateTable('aiMemories')
    .set({ proposed: false })
    .where('id', '=', id)
    .where('userId', '=', keeper.userId)
    .where('proposed', '=', true)
    .executeTakeFirst();
  return Number(shared.numUpdatedRows) > 0;
}

/** The person was shown what was learned at night. */
export async function sawMemories(
  db: TenantDb,
  userId: string,
  ids: readonly string[],
  now: number,
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .updateTable('aiMemories')
    .set({ seenAt: String(now) })
    .where('userId', '=', userId)
    .where('id', 'in', [...ids])
    .where('seenAt', 'is', null)
    .execute();
}

/** Lets go of every note that is over. */
export async function dropOver(db: TenantDb, now: number): Promise<void> {
  await db
    .deleteFrom('aiMemories')
    .where('until', '<', sql<string>`${storeDayOf(now)}`)
    .execute();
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
    readonly keeper: Keeper;
    readonly turnId: string;
    readonly memory: readonly MemoryChange[];
    readonly now: number;
  },
): Promise<MemoriesChanged> {
  const { tenantId, keeper, now } = answer;
  const remembered: AiMemory[] = [];
  const forgot: string[] = [];
  for (const change of answer.memory) {
    if (change.kind === 'forget') {
      await forgetMemory(db, tenantId, keeper, change.id, now);
      forgot.push(change.id);
      continue;
    }
    const shared = change.shared === true;
    // Someone who stopped being an owner while it was answered shares nothing.
    if (shared && !keeper.owner) continue;
    if (change.replaces !== undefined) {
      if ((await own(db, keeper, change.replaces)) !== undefined) {
        await db.deleteFrom('aiMemories').where('id', '=', change.replaces).execute();
      }
      forgot.push(change.replaces);
    }
    const memory = { id: uuidv7(now), text: change.text };
    await db
      .insertInto('aiMemories')
      .values({
        ...memory,
        tenantId,
        userId: keeper.userId,
        turnId: answer.turnId,
        shared,
        // Heard in a chat that also holds the books' words: the owner's tap makes it everyone's.
        proposed: shared,
        createdAt: String(now),
      })
      .execute();
    remembered.push({ ...memory, ...(shared ? { shared, proposed: true } : {}) });
  }
  return { remembered, forgot };
}
