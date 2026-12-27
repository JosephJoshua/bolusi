// A store that has closed (owner decision 2026-12-27): when, and by whom. Null while it is open.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE stores
      ADD COLUMN closed_at bigint,
      ADD COLUMN closed_by uuid REFERENCES users(id),
      ADD CONSTRAINT stores_closed_by_someone CHECK ((closed_at IS NULL) = (closed_by IS NULL))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE stores
      DROP CONSTRAINT stores_closed_by_someone,
      DROP COLUMN closed_by,
      DROP COLUMN closed_at
  `.execute(db);
}
