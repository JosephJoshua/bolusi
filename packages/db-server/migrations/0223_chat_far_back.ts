// Long chats: the first message of a day (`chatDay`) and the answers to a message that is changed or
// deleted are looked up without reading the whole conversation.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE INDEX idx_chat_messages_received ON chat_messages (conversation_id, received_at, seq)
    WHERE event IS NULL
  `.execute(db);
  await sql`
    CREATE INDEX idx_chat_messages_reply ON chat_messages (reply_to) WHERE reply_to IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_chat_messages_reply`.execute(db);
  await sql`DROP INDEX idx_chat_messages_received`.execute(db);
}
