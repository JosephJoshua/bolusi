// The files (PDF, Excel, CSV) a person sent with a question to Tanya AI (docs/ai.md, "Files in a
// question"): what was read of each is in the media store under the tenant's own `ask` key. Reached
// only through the person's own conversation, and gone with it. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_turn_files (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      id         uuid NOT NULL,
      turn_id    uuid NOT NULL,
      position   smallint NOT NULL,
      name       text NOT NULL,
      kind       text NOT NULL,
      size_bytes integer NOT NULL,
      PRIMARY KEY (tenant_id, id),
      UNIQUE (tenant_id, turn_id, position),
      FOREIGN KEY (tenant_id, turn_id) REFERENCES ai_turns (tenant_id, id) ON DELETE CASCADE
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_turn_files');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_turn_files`.execute(db);
}
