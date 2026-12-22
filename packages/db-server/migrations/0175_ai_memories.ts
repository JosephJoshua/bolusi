// What Tanya AI remembers for a person (docs/ai.md, "What it remembers"): short notes in the
// person's own words that every later question of theirs is answered with. Theirs alone, server-only,
// kept until they delete it. `turn_id` is the answer that kept it, so that answer can show it.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_memories (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      id         uuid NOT NULL,
      user_id    uuid NOT NULL,
      text       text NOT NULL,
      turn_id    uuid NOT NULL,
      created_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, id)
    )
  `.execute(db);
  await sql`CREATE INDEX ai_memories_user ON ai_memories (tenant_id, user_id, created_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'ai_memories');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_memories`.execute(db);
}
