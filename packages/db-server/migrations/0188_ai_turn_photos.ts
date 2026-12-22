// The photos a person sent with a question to Tanya AI (docs/ai.md, "Photos in a question"): the
// file itself is in the media store under the tenant's own `ask` key. Reached only through the
// person's own conversation, and gone with it. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_turn_photos (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      id        uuid NOT NULL,
      turn_id   uuid NOT NULL,
      position  smallint NOT NULL,
      PRIMARY KEY (tenant_id, id),
      UNIQUE (tenant_id, turn_id, position),
      FOREIGN KEY (tenant_id, turn_id) REFERENCES ai_turns (tenant_id, id) ON DELETE CASCADE
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_turn_photos');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_turn_photos`.execute(db);
}
