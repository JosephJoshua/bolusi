// An izin may be for part of a day (docs/product-scope.md "Attendance"): from which minute of the day
// until which, both or neither. Mirrors client migration 149.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE pay_leaves
      ADD COLUMN from_minutes integer,
      ADD COLUMN to_minutes integer
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pay_leaves DROP COLUMN from_minutes, DROP COLUMN to_minutes`.execute(db);
}
