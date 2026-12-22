// The choices of a question Tanya AI asked back (docs/ai.md, "Asking back"), its best guess first:
// `[{label, why?}]`, empty for an answer.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns ADD COLUMN choices jsonb NOT NULL DEFAULT '[]'::jsonb`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns DROP COLUMN choices`.execute(db);
}
