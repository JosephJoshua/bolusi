// The evening summary in Tanya AI (docs/ai.md, "Evening summary"): a person's summary of a store day
// is one conversation of theirs, opened again rather than counted twice, its figures kept with the
// turn that shows them so follow-up questions read them.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_conversations ADD COLUMN summary_day text`.execute(db);
  await sql`
    CREATE UNIQUE INDEX ai_conversations_summary_day
      ON ai_conversations (tenant_id, user_id, summary_day)
      WHERE summary_day IS NOT NULL
  `.execute(db);
  await sql`ALTER TABLE ai_turns ADD COLUMN summary jsonb`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns DROP COLUMN summary`.execute(db);
  await sql`DROP INDEX ai_conversations_summary_day`.execute(db);
  await sql`ALTER TABLE ai_conversations DROP COLUMN summary_day`.execute(db);
}
