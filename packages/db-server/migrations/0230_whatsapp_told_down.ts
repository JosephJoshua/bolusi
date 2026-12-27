// When an owner was last told that a number stopped sending: told again only a day later.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE whatsapp_connections ADD COLUMN told_down_at bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE whatsapp_connections DROP COLUMN told_down_at`.execute(db);
}
