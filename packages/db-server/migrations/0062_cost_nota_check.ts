// The server's check of every store cost's nota (docs/ai.md, "Checking every Biaya toko nota"):
// which costs it has looked at, so each nota is read once, and what a flagged nota says, beside the
// conflict that shows it in Perlu dicek. Mirrors client migration 52 (the conflicts column only;
// the checks are the server's own bookkeeping).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE conflicts ADD COLUMN nota_json text`.execute(db);
  await sql`
    CREATE TABLE cost_nota_checks (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      entry_id   uuid NOT NULL,
      media_id   uuid NOT NULL,
      outcome    text NOT NULL CHECK (outcome IN ('reading', 'matches', 'flagged', 'unread')),
      checked_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, entry_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'cost_nota_checks');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE cost_nota_checks`.execute(db);
  await sql`ALTER TABLE conflicts DROP COLUMN nota_json`.execute(db);
}
