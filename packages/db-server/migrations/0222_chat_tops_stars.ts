// A person's own chats at the top of their list, and the messages they starred (product-scope.md,
// "Internal chat"): both kept on the server so every device of theirs agrees. A row means at the
// top, or starred.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_tops (
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      user_id         uuid NOT NULL REFERENCES users(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      topped_at       bigint NOT NULL,
      PRIMARY KEY (user_id, conversation_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_tops');
  await sql`
    CREATE TABLE chat_stars (
      message_id uuid NOT NULL REFERENCES chat_messages(id),
      user_id    uuid NOT NULL REFERENCES users(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      starred_at bigint NOT NULL,
      PRIMARY KEY (user_id, message_id)
    )
  `.execute(db);
  // A deleted message takes its stars with it, everyone's.
  await sql`CREATE INDEX chat_stars_message ON chat_stars (message_id)`.execute(db);
  await secureTenantTable(db, 'chat_stars');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_stars`.execute(db);
  await sql`DROP TABLE chat_tops`.execute(db);
}
