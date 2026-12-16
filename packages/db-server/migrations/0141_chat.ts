// Internal chat (product-scope.md, "Internal chat"). The server keeps every conversation; devices
// hold a cache. `chat_feeds.seq` is the tenant's one counter for everything that happens in chat:
// a message's place (`seq`) and the last change of a row (`change_seq`) are drawn from it under its
// row lock, so they commit in order and a device reading "everything after my cursor" misses nothing.
//
// A store's conversation and a one-to-one conversation have ids made from the store or the two
// people (schemas chat.ts), so they need nobody to create them first. `chat_members` lists the
// people of one-to-one and group conversations; a store's are whoever works there now.
// Messages are never removed: an edit or a delete keeps the earlier text in
// `chat_message_versions`, which the app role may only add to.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_feeds (
      tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
      seq       bigint NOT NULL DEFAULT 0
    )
  `.execute(db);
  await sql`
    CREATE TABLE chat_conversations (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      kind       text NOT NULL CHECK (kind IN ('store', 'direct', 'group')),
      store_id   uuid REFERENCES stores(id),
      title      text,
      created_by uuid NOT NULL REFERENCES users(id),
      created_at bigint NOT NULL,
      last_seq   bigint NOT NULL DEFAULT 0,
      change_seq bigint NOT NULL,
      CHECK ((kind = 'store') = (store_id IS NOT NULL)),
      CHECK ((kind = 'group') = (title IS NOT NULL))
    )
  `.execute(db);
  await sql`CREATE UNIQUE INDEX idx_chat_conversations_store ON chat_conversations (store_id) WHERE store_id IS NOT NULL`.execute(
    db,
  );
  await sql`CREATE INDEX idx_chat_conversations_change ON chat_conversations (tenant_id, change_seq)`.execute(
    db,
  );
  await sql`
    CREATE TABLE chat_members (
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      user_id         uuid NOT NULL REFERENCES users(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      admin           boolean NOT NULL DEFAULT false,
      joined_at       bigint NOT NULL,
      left_at         bigint,
      PRIMARY KEY (conversation_id, user_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_chat_members_user ON chat_members (tenant_id, user_id) WHERE left_at IS NULL`.execute(
    db,
  );
  await sql`
    CREATE TABLE chat_reads (
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      user_id         uuid NOT NULL REFERENCES users(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      read_seq        bigint NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    )
  `.execute(db);
  await sql`
    CREATE TABLE chat_messages (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      seq             bigint NOT NULL,
      author_id       uuid NOT NULL REFERENCES users(id),
      device_id       uuid,
      body            text NOT NULL,
      event           jsonb,
      reply_to        uuid,
      sent_at         bigint NOT NULL,
      received_at     bigint NOT NULL,
      edited_at       bigint,
      deleted_at      bigint,
      deleted_by      uuid REFERENCES users(id),
      change_seq      bigint NOT NULL,
      UNIQUE (tenant_id, seq)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_chat_messages_conversation ON chat_messages (conversation_id, seq)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_chat_messages_change ON chat_messages (tenant_id, change_seq)`.execute(
    db,
  );
  await sql`
    CREATE TABLE chat_message_versions (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      message_id  uuid NOT NULL REFERENCES chat_messages(id),
      body        text NOT NULL,
      replaced_at bigint NOT NULL,
      replaced_by uuid NOT NULL REFERENCES users(id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_chat_message_versions_message ON chat_message_versions (message_id, replaced_at)`.execute(
    db,
  );
  for (const table of [
    'chat_feeds',
    'chat_conversations',
    'chat_members',
    'chat_reads',
    'chat_messages',
  ]) {
    await secureTenantTable(db, table);
  }
  await secureTenantTable(db, 'chat_message_versions', { grant: 'read-append' });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'chat_message_versions',
    'chat_messages',
    'chat_reads',
    'chat_members',
    'chat_conversations',
    'chat_feeds',
  ]) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}
