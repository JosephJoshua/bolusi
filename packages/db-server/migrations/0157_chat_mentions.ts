// Mentions in a chat message (product-scope.md, "Internal chat"): the people a message names,
// kept beside it so a named person hears of it even in a conversation they muted.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_message_mentions (
      message_id uuid NOT NULL REFERENCES chat_messages(id),
      user_id    uuid NOT NULL REFERENCES users(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      PRIMARY KEY (message_id, user_id)
    )
  `.execute(db);
  await sql`CREATE INDEX chat_message_mentions_user ON chat_message_mentions (user_id)`.execute(db);
  await secureTenantTable(db, 'chat_message_mentions');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_message_mentions`.execute(db);
}
