// Reactions in chat (product-scope.md, "Internal chat"): a person's one reaction to a message.
// A reaction is changed or taken back in place; the message's `change_seq` moves with it, so
// every device hears of it the way it hears of an edit.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_message_reactions (
      message_id uuid NOT NULL REFERENCES chat_messages(id),
      user_id    uuid NOT NULL REFERENCES users(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      emoji      text NOT NULL,
      reacted_at bigint NOT NULL,
      PRIMARY KEY (message_id, user_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_message_reactions');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_message_reactions`.execute(db);
}
