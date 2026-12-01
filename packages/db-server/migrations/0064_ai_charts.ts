// Saved Tanya AI charts (docs/ai.md, "Saved charts"): what each person keeps, as a spec over the
// business catalog. Opening one counts it again on the server; no figure is stored here, and no
// model is called. Server-only: a device reads them live, never syncs them.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_charts (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      id         uuid NOT NULL,
      user_id    uuid NOT NULL,
      spec       jsonb NOT NULL,
      position   integer NOT NULL,
      created_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, id)
    )
  `.execute(db);
  await sql`CREATE INDEX ai_charts_user ON ai_charts (tenant_id, user_id, position)`.execute(db);
  await secureTenantTable(db, 'ai_charts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_charts`.execute(db);
}
