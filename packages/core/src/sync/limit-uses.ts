// What a limited role's people used of their day's limit at each store (authz/limits.ts): one row
// per change that lowered a price, gave money back or let a phone go unpaid, with the record's
// amount as the change was judged. The device writes its own as it saves them, and every pull
// replaces the ones the server names, which has the other devices' too. Not a projection: an amount
// is what the rule weighed, which the change itself does not say.
import { storeDayOf, type LimitUse } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import type { LimitedUse, RecordUse } from '../authz/limits.js';

const DAY_MS = 86_400_000;

/** A use as this device made it. */
export interface OwnLimitUse {
  readonly opId: string;
  readonly storeId: string;
  readonly userId: string;
  readonly at: number;
  readonly record: string;
  readonly use: LimitedUse;
  readonly amount: number;
}

/** What one person used on one record in one store day. */
export interface PersonDayUse extends RecordUse {
  readonly storeId: string;
  readonly userId: string;
  readonly day: string;
}

/** Note a change this device is saving, in its transaction. */
export async function recordLimitUse<DB>(db: Kysely<DB>, one: OwnLimitUse): Promise<void> {
  await sql`
    INSERT INTO limit_uses (op_id, kind, record_id, store_id, user_id, day, amount, heard)
    VALUES (${one.opId}, ${one.use}, ${one.record}, ${one.storeId}, ${one.userId},
      ${storeDayOf(one.at)}, ${one.amount}, 0)
    ON CONFLICT (op_id, kind, record_id) DO UPDATE SET amount = max(amount, excluded.amount)
  `.execute(db);
}

/** Every use this device knows of; a change the server refused never happened. */
export async function readLimitUses<DB>(db: Kysely<DB>): Promise<readonly PersonDayUse[]> {
  const { rows } = await sql<{
    storeId: string;
    userId: string;
    day: string;
    record: string;
    use: LimitedUse;
    amount: number;
  }>`
    SELECT store_id AS "storeId", user_id AS "userId", day, record_id AS "record", kind AS "use", amount FROM limit_uses
    WHERE NOT EXISTS (
      SELECT 1 FROM main.operations o WHERE o.id = op_id AND o.sync_status = 'rejected'
    )
  `.execute(db);
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** What each of these changes used. */
export async function limitUsesOfOps<DB>(
  db: Kysely<DB>,
  opIds: readonly string[],
): Promise<readonly (RecordUse & { readonly opId: string; readonly day: string })[]> {
  if (opIds.length === 0) return [];
  const { rows } = await sql<{
    opId: string;
    day: string;
    record: string;
    use: LimitedUse;
    amount: number;
  }>`
    SELECT op_id AS "opId", day, record_id AS "record", kind AS "use", amount FROM limit_uses
    WHERE op_id IN (${sql.join(opIds)}) ORDER BY op_id, kind
  `.execute(db);
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** One person's uses at a store in the store day of `at`. */
export function usesOfDay(
  uses: readonly PersonDayUse[],
  storeId: string,
  userId: string,
  at: number,
): readonly RecordUse[] {
  const day = storeDayOf(at);
  return uses.filter((one) => one.storeId === storeId && one.userId === userId && one.day === day);
}

/**
 * Take the server's list over what it said before; whether anything changed.
 * This device's own that the server has settled and no longer names are over with: their day is past,
 * or the server refused them.
 */
export async function replaceHeardLimitUses<DB>(
  db: Kysely<DB>,
  uses: readonly LimitUse[],
  now: number,
): Promise<boolean> {
  const over = await sql<{ opId: string }>`
    SELECT op_id AS "opId" FROM limit_uses
    WHERE heard = 0 AND day < ${storeDayOf(now - DAY_MS)} AND NOT EXISTS (
      SELECT 1 FROM main.operations o WHERE o.id = op_id AND o.sync_status = 'local'
    )
  `.execute(db);
  for (const { opId } of over.rows) {
    await sql`DELETE FROM limit_uses WHERE op_id = ${opId}`.execute(db);
  }
  const held = await sql<{ opId: string; kind: string; recordId: string }>`
    SELECT op_id AS "opId", kind, record_id AS "recordId" FROM limit_uses WHERE heard = 1
  `.execute(db);
  const keyOf = (opId: string, kind: string, record: string) => `${opId}:${kind}:${record}`;
  const before = new Set(held.rows.map((row) => keyOf(row.opId, row.kind, row.recordId)));
  // A change never changes, so neither does what it used.
  if (
    before.size === uses.length &&
    uses.every((one) => before.has(keyOf(one.opId, one.use, one.record)))
  ) {
    return false;
  }
  await sql`DELETE FROM limit_uses WHERE heard = 1`.execute(db);
  for (const one of uses) {
    await sql`
      INSERT INTO limit_uses (op_id, kind, record_id, store_id, user_id, day, amount, heard)
      VALUES (${one.opId}, ${one.use}, ${one.record}, ${one.storeId}, ${one.userId}, ${one.day},
        ${one.amount}, 1)
      ON CONFLICT (op_id, kind, record_id) DO UPDATE SET amount = excluded.amount, heard = 1
    `.execute(db);
  }
  return true;
}
