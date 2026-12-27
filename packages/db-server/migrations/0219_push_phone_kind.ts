// What a phone says of itself when it registers for notifications (product-scope.md, "Internal
// chat"): Android or iPhone, and the tone it plays for Chat. `chat_tone` is null for an app that
// does not say, which has only the older channels and is never sent a word of a message.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE push_tokens ADD COLUMN chat_tone text
      CHECK (chat_tone IN ('phone', 'ting', 'tetes', 'denting', 'ketuk', 'silent'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE push_tokens DROP COLUMN chat_tone`.execute(db);
}
