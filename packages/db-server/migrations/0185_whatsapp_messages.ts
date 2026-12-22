// What people write on a connected WhatsApp number, both ways (apps/server/src/whatsapp/incoming.ts).
// Server only: devices never hold a WhatsApp message.
//
// `customer` is the other side of the one-to-one chat: their number, country code first and digits
// only, or WhatsApp's own id for them when they hide their number.
// `kind` is WhatsApp's own word for it (text, image, audio...); `words` is the text or the caption,
// and `about_message_id` the message it answers or reacts to.
// A message its writer deleted for everyone keeps its row, so a late copy is not stored, and loses
// its words. `search_text` is the words as they are searched (normalizeText).
//
// A contact has the name saved on the phone, null once removed there, and the one they gave
// themselves, each with when it was last said, so an old event never undoes a newer one.
//
// `webhook_secret_sealed` on a connection is the end of the address its events are sent to, which
// only WhatsApp's side is told. It is encrypted like a payment provider's key (qris/seal.ts), never
// stored readable. `health_at` is when
// WhatsApp last said whether the number works.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE whatsapp_connections
    ADD COLUMN webhook_secret_sealed text,
    ADD COLUMN health_at bigint
  `.execute(db);
  await sql`
    CREATE TABLE whatsapp_messages (
      id                  uuid PRIMARY KEY,
      tenant_id           uuid NOT NULL REFERENCES tenants(id),
      connection_id       uuid NOT NULL REFERENCES whatsapp_connections(id),
      provider_message_id text NOT NULL,
      customer            text NOT NULL,
      from_customer       boolean NOT NULL,
      kind                text NOT NULL,
      words               text NOT NULL,
      search_text         text NOT NULL,
      media_id            text,
      about_message_id    text,
      sent_at             bigint NOT NULL,
      edited_at           bigint,
      deleted_at          bigint,
      received_at         bigint NOT NULL,
      CONSTRAINT whatsapp_messages_deleted CHECK
        (deleted_at IS NULL OR (words = '' AND search_text = '' AND media_id IS NULL))
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_whatsapp_messages_provider
      ON whatsapp_messages (connection_id, provider_message_id)
  `.execute(db);
  await sql`
    CREATE INDEX idx_whatsapp_messages_chat
      ON whatsapp_messages (connection_id, customer, sent_at)
  `.execute(db);
  await sql`
    CREATE INDEX idx_whatsapp_messages_sent
      ON whatsapp_messages (connection_id, sent_at)
  `.execute(db);
  await sql`
    CREATE INDEX idx_whatsapp_messages_search
      ON whatsapp_messages USING gin (search_text gin_trgm_ops)
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_messages');

  await sql`
    CREATE TABLE whatsapp_contacts (
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      connection_id uuid NOT NULL REFERENCES whatsapp_connections(id),
      customer      text NOT NULL,
      saved_name    text,
      saved_at      bigint,
      own_name      text,
      own_at        bigint,
      PRIMARY KEY (connection_id, customer)
    )
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_contacts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE whatsapp_contacts`.execute(db);
  await sql`DROP TABLE whatsapp_messages`.execute(db);
  await sql`ALTER TABLE whatsapp_connections
    DROP COLUMN webhook_secret_sealed,
    DROP COLUMN health_at
  `.execute(db);
}
