// The reminders a person set with Tanya AI (docs/ai.md, "Reminders"): theirs alone to see, switch
// off and delete. One starts from the draft an answer of theirs keeps, never from what a device
// sends, so it is what they were shown.
import type { TenantDb } from '@bolusi/db-server';
import {
  nextReminderAt,
  Reminder,
  REMINDERS_MAX,
  ReminderWhen,
  type ReminderDraft,
  draftIdOf,
} from '@bolusi/schemas';
import { sql } from 'kysely';
import { z } from 'zod';

import { ApiError } from '../errors.js';
import { readDrafts } from './conversations.js';
import { uuidv7 } from '../uuidv7.js';

import { AskTrace, type Unattended } from './trace.js';

const StoredTurnIds = z.array(z.string());
export const StoredNames = AskTrace.shape.names;

/** The person's reminders, newest first. One kept in a shape no longer known is left out. */
export async function remindersOf(db: TenantDb, userId: string): Promise<Reminder[]> {
  const rows = await db
    .selectFrom('aiReminders as r')
    .leftJoin('aiConversations as c', (join) =>
      join.onRef('c.id', '=', 'r.conversationId').onRef('c.userId', '=', 'r.userId'),
    )
    .select(['r.id', 'r.turnId', 'r.title', 'r.ask', 'r.rule', 'r.stores', 'r.active'])
    .select(['r.nextAt', 'r.lastAt', 'r.seenAt', 'r.replaces', 'c.id as conversationId'])
    .where('r.userId', '=', userId)
    .orderBy('r.createdAt', 'desc')
    .orderBy('r.id', 'desc')
    .execute();
  return rows.flatMap((row) => {
    const when = ReminderWhen.safeParse(row.rule);
    if (!when.success) return [];
    const byClock = when.data.on !== 'record' && when.data.on !== 'figure';
    const reminder = Reminder.safeParse({
      id: row.id,
      turnId: row.turnId,
      replaces: row.replaces,
      title: row.title,
      ask: row.ask,
      when: when.data,
      stores: row.stores,
      active: row.active,
      nextAt: row.active && byClock ? Number(row.nextAt) : null,
      last:
        row.conversationId === null || row.lastAt === null
          ? null
          : {
              conversationId: row.conversationId,
              at: Number(row.lastAt),
              unseen: row.seenAt === null || Number(row.seenAt) < Number(row.lastAt),
            },
    });
    return reminder.success ? [reminder.data] : [];
  });
}

/** The customers the person's reminders name, which no model is sent. */
export async function namesInReminders(db: TenantDb, userId: string): Promise<readonly string[]> {
  const rows = await db
    .selectFrom('aiReminders')
    .select('names')
    .where('userId', '=', userId)
    .execute();
  return rows.flatMap((row) => Object.values(StoredNames.parse(row.names)));
}

/** The names among `names` that the reminder's own words hold, by their marks. */
function namesSaid(names: AskTrace['names'], { title, ask }: ReminderDraft): AskTrace['names'] {
  const said = `${title}\n${ask ?? ''}`;
  return Object.fromEntries(Object.entries(names).filter(([, name]) => said.includes(name)));
}

/**
 * The reminder filled in as this draft of the person's, with what its answer was made from; null
 * when there is none, or it is not theirs.
 */
async function draftOf(
  db: TenantDb,
  userId: string,
  draftId: string,
): Promise<{ readonly draft: ReminderDraft; readonly from: Unattended } | null> {
  const row = await db
    .selectFrom('aiTurns as t')
    .innerJoin('aiConversations as c', 'c.id', 't.conversationId')
    .select(['t.id', 't.drafts', 't.trace'])
    .where((eb) =>
      eb.or([
        eb('t.id', '=', draftId),
        sql<boolean>`t.drafts @> ${JSON.stringify([{ id: draftId }])}::jsonb`,
      ]),
    )
    .where('c.userId', '=', userId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const { drafts, dropped } = readDrafts(row.id, row.drafts);
  const draft = drafts.find((one) => draftIdOf(row.id, one) === draftId);
  if (draft?.kind !== 'assistant.reminder' || dropped.includes(draftId)) return null;
  const trace = AskTrace.safeParse(row.trace);
  return {
    draft,
    from: trace.success
      ? { names: namesSaid(trace.data.names, draft), private: trace.data.private === true }
      : // What it was made from is not known: as if it held what only a paid key may read.
        { names: {}, private: true },
  };
}

/**
 * Switches on what an answer filled in; pressed again, or on a second device, it is the same one.
 * One it corrects or takes the place of goes. `storeId` is the pressing device's.
 */
export async function startReminder(
  db: TenantDb,
  at: {
    readonly tenantId: string;
    readonly userId: string;
    readonly storeId: string;
    readonly turnId: string;
    readonly now: number;
  },
): Promise<void> {
  // One at a time for a person, so the most they may keep holds.
  await sql`SELECT 1 FROM users WHERE id = ${at.userId}::uuid FOR UPDATE`.execute(db);
  const filledIn = await draftOf(db, at.userId, at.turnId);
  if (filledIn === null) throw new ApiError('NOT_FOUND');
  const { draft, from } = filledIn;
  const mine = (
    await db
      .selectFrom('aiReminders')
      .select(['id', 'turnId', 'replaces'])
      .where('userId', '=', at.userId)
      .execute()
  ).map((one) => ({ ...one, replaces: StoredTurnIds.parse(one.replaces) }));
  // On already, or another that is took its place: it is not put on beside it.
  if (mine.some((one) => one.turnId === at.turnId || one.replaces.includes(at.turnId))) return;
  const nextAt = nextReminderAt(draft.when, at.now);
  const byClock = draft.when.on !== 'record' && draft.when.on !== 'figure';
  if (byClock && nextAt === null) throw new ApiError('REMINDER_OVER');
  const replaced = mine.filter(
    (one) => one.id === draft.instead || draft.replaces?.includes(one.turnId) === true,
  );
  const replaces = [
    ...(draft.replaces ?? []),
    ...replaced.flatMap((one) => [one.turnId, ...one.replaces]),
  ];
  if (mine.length - replaced.length >= REMINDERS_MAX) throw new ApiError('REMINDERS_FULL');
  if (replaced.length > 0) {
    await db
      .deleteFrom('aiReminders')
      .where(
        'id',
        'in',
        replaced.map((one) => one.id),
      )
      .execute();
  }
  await db
    .insertInto('aiReminders')
    .values({
      tenantId: at.tenantId,
      id: uuidv7(at.now),
      userId: at.userId,
      storeId: at.storeId,
      turnId: at.turnId,
      title: draft.title,
      ask: draft.ask,
      rule: JSON.stringify(draft.when),
      stores: draft.stores === null ? null : JSON.stringify(draft.stores),
      names: JSON.stringify(from.names),
      private: from.private === true,
      replaces: JSON.stringify([...new Set(replaces)]),
      activeSince: String(at.now),
      lookedAt: String(at.now),
      nextAt: String(nextAt ?? at.now),
      createdAt: String(at.now),
    })
    .execute();
}

/** Switches one of the person's reminders on or off; false when it is not theirs. */
export async function switchReminder(
  db: TenantDb,
  userId: string,
  id: string,
  active: boolean,
  now: number,
): Promise<boolean> {
  const row = await db
    .selectFrom('aiReminders')
    .select(['active', 'rule'])
    .where('id', '=', id)
    .where('userId', '=', userId)
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return false;
  if (row.active === active) return true;
  const when = ReminderWhen.parse(row.rule);
  const nextAt = nextReminderAt(when, now);
  if (active && when.on === 'once' && nextAt === null) throw new ApiError('REMINDER_OVER');
  await db
    .updateTable('aiReminders')
    .set({
      active,
      tries: 0,
      // On again, only what happens from now on is news.
      ...(active
        ? {
            activeSince: String(now),
            lookedAt: String(now),
            nextAt: String(nextAt ?? now),
            fired: null,
          }
        : {}),
    })
    .where('id', '=', id)
    .execute();
  return true;
}

/** Removes one of the person's reminders; what it told stays in its conversation. */
export async function deleteReminder(db: TenantDb, userId: string, id: string): Promise<boolean> {
  const removed = await db
    .deleteFrom('aiReminders')
    .where('id', '=', id)
    .where('userId', '=', userId)
    .executeTakeFirst();
  return Number(removed.numDeletedRows) > 0;
}

/** The person opened the conversation a reminder told them in. */
export async function sawReminder(
  db: TenantDb,
  userId: string,
  conversationId: string,
  now: number,
): Promise<void> {
  await db
    .updateTable('aiReminders')
    .set({ seenAt: String(now) })
    .where('userId', '=', userId)
    .where('conversationId', '=', conversationId)
    .execute();
}
