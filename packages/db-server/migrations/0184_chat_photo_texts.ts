// What each photo sent in Chat shows, as AI described it once (docs/ai.md, "Photos in Chat"), so
// Tanya AI can find a photo by it. A description belongs to a file of one device: a message naming
// a file another device took gets nothing. `photo_text` of a message holds its photos'
// descriptions as they are searched, apart from `search_text`, which Chat's own search reads.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_photo_texts (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      media_id  uuid NOT NULL,
      device_id uuid NOT NULL,
      state     text NOT NULL CHECK (state IN ('reading', 'again', 'done', 'unread')),
      tries     integer NOT NULL DEFAULT 0,
      text      text NOT NULL DEFAULT '',
      at        bigint NOT NULL,
      PRIMARY KEY (tenant_id, media_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_photo_texts');
  await sql`ALTER TABLE chat_messages ADD COLUMN photo_text text NOT NULL DEFAULT ''`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE chat_messages DROP COLUMN photo_text`.execute(db);
  await sql`DROP TABLE chat_photo_texts`.execute(db);
}
