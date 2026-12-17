// Muting a conversation (product-scope.md, "Internal chat"): a person's own choice per
// conversation, kept on the server so every device of theirs agrees. A row means muted.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_mutes (
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      user_id         uuid NOT NULL REFERENCES users(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      muted_at        bigint NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_mutes');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_mutes`.execute(db);
}
