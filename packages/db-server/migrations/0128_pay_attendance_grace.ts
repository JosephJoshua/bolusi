// The grace an owner gives with a store's start time ("Aturan absen"): minutes after it before a
// clock in counts as late. Start times set before it could be set keep the old fixed 10. Mirrors
// client migration 96.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pay_store_attendance ADD COLUMN grace_minutes integer NOT NULL DEFAULT 10`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pay_store_attendance DROP COLUMN grace_minutes`.execute(db);
}
