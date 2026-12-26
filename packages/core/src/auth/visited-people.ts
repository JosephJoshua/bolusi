// Who works at a store someone here is visiting (sync/person-store.ts). The visit's pull brings them
// and the visit drops them: this device's own directory, which decides who signs in here, never
// lists them.
import type { VisitPerson } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { encryptColumnValue } from '../crypto/column-cipher.js';

/** The table of a visited store's people: the device's own is empty, a visit's holds them. */
export const VISITED_PEOPLE_TABLE = 'visited_people';

/** The people of the store being visited, by name; none while nobody visits one. */
export async function readVisitedPeople<DB>(db: Kysely<DB>): Promise<readonly VisitPerson[]> {
  const rows = await sql<{
    id: string;
    name: string;
    status: VisitPerson['status'];
    grants: string;
    whereabouts: string;
  }>`SELECT id, name, status, grants, whereabouts FROM visited_people`.execute(db);
  return rows.rows
    .map(({ id, name, status, grants, whereabouts }) => ({
      id,
      name,
      status,
      grants: JSON.parse(grants) as VisitPerson['grants'],
      ...(JSON.parse(whereabouts) as Pick<VisitPerson, 'away' | 'elsewhereUntil'>),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Replace the people of the store being visited, in the visit's own table. */
export async function replaceVisitedPeople<DB>(
  db: Kysely<DB>,
  people: readonly VisitPerson[],
): Promise<void> {
  const table = sql.table(`temp.${VISITED_PEOPLE_TABLE}`);
  await sql`DELETE FROM ${table}`.execute(db);
  for (const { id, name, status, grants, away, elsewhereUntil } of people) {
    await sql`
      INSERT INTO ${table} (id, name, status, grants, whereabouts)
      VALUES (${id}, ${encryptColumnValue(db, name)}, ${status}, ${JSON.stringify(grants)},
        ${JSON.stringify({ away, elsewhereUntil })})
    `.execute(db);
  }
}
