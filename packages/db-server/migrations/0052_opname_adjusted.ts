// An approved opname records how many stock changes it makes, so one whose changes did not all
// arrive shows in Perlu dicek. Mirrors client migration 46. Opnames approved before it have none.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_opnames ADD COLUMN adjusted integer`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_opnames DROP COLUMN adjusted`.execute(db);
}
