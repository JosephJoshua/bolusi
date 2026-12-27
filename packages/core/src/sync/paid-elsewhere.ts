// What this store's people were set and paid at the business's other stores, of what counts once
// per person (schemas paid-elsewhere.ts). It comes with every pull that brings the store's pay and
// replaces what the last one said. A person store keeps its own copy in memory: an owner's on a
// shared device, or that of a store being visited.
import type { PaidElsewhere } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

export const PAID_ELSEWHERE_TABLE = 'paid_elsewhere';

/** Someone's; null for whoever was only ever paid here. */
export async function readPaidElsewhere<DB>(
  db: Kysely<DB>,
  userId: string,
): Promise<PaidElsewhere | null> {
  const rows = await sql<{ record: string }>`
    SELECT record FROM ${sql.table(PAID_ELSEWHERE_TABLE)} WHERE id = ${userId}
  `.execute(db);
  const row = rows.rows[0];
  return row === undefined ? null : (JSON.parse(row.record) as PaidElsewhere);
}

/** Replace what `schema` holds (`main`: the device's own); whether anything changed. */
export async function replacePaidElsewhere<DB>(
  db: Kysely<DB>,
  schema: 'main' | 'temp',
  people: Readonly<Record<string, PaidElsewhere>>,
): Promise<boolean> {
  const table = sql.table(`${schema}.${PAID_ELSEWHERE_TABLE}`);
  const held = await sql<{ id: string; record: string }>`SELECT id, record FROM ${table}`.execute(
    db,
  );
  const next = new Map(Object.entries(people).map(([id, one]) => [id, JSON.stringify(one)]));
  if (held.rows.length === next.size && held.rows.every((row) => next.get(row.id) === row.record)) {
    return false;
  }
  await sql`DELETE FROM ${table}`.execute(db);
  for (const [id, record] of next) {
    await sql`INSERT INTO ${table} (id, record) VALUES (${id}, ${record})`.execute(db);
  }
  return true;
}
