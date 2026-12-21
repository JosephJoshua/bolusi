// The customer's status page explanation (docs/ai.md, "Status page explanation"): the technician's
// note for where a servisan stands, written once as a few plain sentences for the customer and kept
// here, so the page never pays for the same note twice. `source_hash` is the note it was written
// from: a changed note is written again. `text` is null when the note gave nothing fit to show.
// Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_status_texts (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      ticket_id   uuid NOT NULL,
      source_hash text NOT NULL,
      text        text,
      model       text NOT NULL,
      created_at  bigint NOT NULL,
      PRIMARY KEY (tenant_id, ticket_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_status_texts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE repair_status_texts`.execute(db);
}
