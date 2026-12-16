// What a chat message was sent with (product-scope.md, "Internal chat"): its photos, in the order
// the person chose. The file is a `media` row, uploaded by the sender's device on its own, maybe
// after the message; `device_id` is the device the message came from, and only a file that device
// uploaded counts (server media/reads.ts), so naming someone else's photo opens nothing.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_message_media (
      message_id uuid NOT NULL REFERENCES chat_messages(id),
      position   integer NOT NULL,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      media_id   uuid NOT NULL,
      device_id  uuid NOT NULL,
      kind       text NOT NULL CHECK (kind IN ('image')),
      mime       text NOT NULL,
      sha256     text NOT NULL,
      size_bytes bigint NOT NULL,
      PRIMARY KEY (message_id, position)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_chat_message_media_media ON chat_message_media (tenant_id, media_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'chat_message_media', { grant: 'read-append' });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_message_media`.execute(db);
}
