// What a Tanya AI answer was worded from (docs/ai.md, "Answering a question"): the figures, reports
// and records shown beside it (`sources`), the permissions and stores it was read with, checked
// again when the conversation is opened (`reads`), and what the assistant looked up, so a follow-up
// goes on from it (`trace`). An answer kept before this has no `reads` and is not shown again.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE ai_turns
      DROP COLUMN queries,
      DROP COLUMN results,
      ADD COLUMN sources jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN reads jsonb,
      ADD COLUMN trace jsonb
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE ai_turns
      DROP COLUMN sources,
      DROP COLUMN reads,
      DROP COLUMN trace,
      ADD COLUMN queries jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN results jsonb NOT NULL DEFAULT '[]'::jsonb
  `.execute(db);
}
