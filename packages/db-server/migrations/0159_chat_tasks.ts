// A task made from a chat message (product-scope.md, "Internal chat"): who it is for, who asked,
// an optional day it is due, and when it was done. One per message; the message stays the words.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_tasks (
      message_id      uuid PRIMARY KEY REFERENCES chat_messages(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      assignee_id     uuid NOT NULL REFERENCES users(id),
      created_by      uuid NOT NULL REFERENCES users(id),
      due_day         text,
      created_at      bigint NOT NULL,
      done_at         bigint,
      done_by         uuid REFERENCES users(id)
    )
  `.execute(db);
  await sql`CREATE INDEX chat_tasks_assignee ON chat_tasks (tenant_id, assignee_id)`.execute(db);
  await sql`CREATE INDEX chat_tasks_creator ON chat_tasks (tenant_id, created_by)`.execute(db);
  await secureTenantTable(db, 'chat_tasks');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_tasks`.execute(db);
}
