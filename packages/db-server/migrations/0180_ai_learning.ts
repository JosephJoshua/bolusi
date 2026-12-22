// What Tanya AI learns by itself (docs/ai.md, "What it remembers"). A remembered note is one
// person's own or the business's (`shared`); it was told, or is a habit seen in their questions
// (`topic`, `times`). Notes made at night have no answer they came from (`turn_id`), are new until
// shown (`seen_at`), may end on a day (`until`), and a business one waits for its owner (`proposed`).
// `ai_learning` holds how far a person's questions were read, whether they are learned from, and the
// habits not to guess at for a while. `ai_turns.offered` marks a question Tanya AI offered, tapped.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE ai_memories
      ALTER COLUMN turn_id DROP NOT NULL,
      ADD COLUMN shared   boolean NOT NULL DEFAULT false,
      ADD COLUMN proposed boolean NOT NULL DEFAULT false,
      ADD COLUMN topic    text CHECK (topic IN ('store', 'period', 'figure', 'style')),
      ADD COLUMN times    integer,
      ADD COLUMN until    text,
      ADD COLUMN seen_at  bigint,
      ADD CONSTRAINT ai_memories_habit CHECK (topic IS NULL OR (NOT shared AND times IS NOT NULL)),
      ADD CONSTRAINT ai_memories_proposed CHECK (shared OR NOT proposed)
  `.execute(db);
  await sql`ALTER TABLE ai_turns ADD COLUMN offered boolean NOT NULL DEFAULT false`.execute(db);
  await sql`CREATE INDEX ai_memories_shared ON ai_memories (tenant_id) WHERE shared`.execute(db);
  await sql`
    CREATE TABLE ai_learning (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      user_id     uuid NOT NULL,
      learns      boolean NOT NULL DEFAULT true,
      learns_from bigint NOT NULL DEFAULT 0,
      read_to     bigint NOT NULL DEFAULT 0,
      quiet       jsonb NOT NULL DEFAULT '{}'::jsonb,
      PRIMARY KEY (tenant_id, user_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_learning');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_learning`.execute(db);
  await sql`ALTER TABLE ai_turns DROP COLUMN offered`.execute(db);
  await sql`DELETE FROM ai_memories WHERE turn_id IS NULL`.execute(db);
  await sql`DROP INDEX ai_memories_shared`.execute(db);
  await sql`
    ALTER TABLE ai_memories
      DROP CONSTRAINT ai_memories_habit,
      DROP CONSTRAINT ai_memories_proposed,
      DROP COLUMN shared,
      DROP COLUMN proposed,
      DROP COLUMN topic,
      DROP COLUMN times,
      DROP COLUMN until,
      DROP COLUMN seen_at,
      ALTER COLUMN turn_id SET NOT NULL
  `.execute(db);
}
