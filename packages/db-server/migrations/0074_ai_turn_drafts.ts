// Tanya AI drafts (docs/ai.md, "Drafted actions"): work an answer filled in for the person to open
// on its usual screen, kept with the turn so a conversation opened again shows it again.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns ADD COLUMN drafts jsonb NOT NULL DEFAULT '[]'::jsonb`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns DROP COLUMN drafts`.execute(db);
}
