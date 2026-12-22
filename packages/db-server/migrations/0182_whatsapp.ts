// WhatsApp numbers connected to Bolusi, and the messages the server sent from them
// (apps/server/src/whatsapp). Server only: devices never hold a connection.
//
// A connection has its own id and one owner, a store or a person, and each has at most one that is
// not disconnected. `healthy` turns false when WhatsApp stops accepting messages from the number.
//
// A sent message keeps who it went to, its template and what became of it, never its words.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE whatsapp_connections (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      store_id        uuid REFERENCES stores(id),
      user_id         uuid REFERENCES users(id),
      phone_number    text NOT NULL,
      healthy         boolean NOT NULL,
      connected_by    uuid NOT NULL,
      connected_at    bigint NOT NULL,
      disconnected_at bigint,
      CONSTRAINT whatsapp_connections_one_owner CHECK (num_nonnulls(store_id, user_id) = 1)
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_whatsapp_connections_store ON whatsapp_connections (store_id)
    WHERE disconnected_at IS NULL
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_whatsapp_connections_user ON whatsapp_connections (user_id)
    WHERE disconnected_at IS NULL
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_connections');

  await sql`
    CREATE TABLE whatsapp_sends (
      id                  uuid PRIMARY KEY,
      tenant_id           uuid NOT NULL REFERENCES tenants(id),
      connection_id       uuid NOT NULL REFERENCES whatsapp_connections(id),
      to_number           text NOT NULL,
      template            text NOT NULL,
      status              text NOT NULL CHECK (status IN
        ('unconfirmed', 'accepted', 'sent', 'delivered', 'read', 'failed')),
      failure             text,
      provider_message_id text,
      charge_category     text,
      charged             boolean,
      created_at          bigint NOT NULL,
      updated_at          bigint NOT NULL,
      CONSTRAINT whatsapp_sends_failure CHECK ((status = 'failed') = (failure IS NOT NULL))
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_whatsapp_sends_provider
      ON whatsapp_sends (connection_id, provider_message_id)
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_sends');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE whatsapp_sends`.execute(db);
  await sql`DROP TABLE whatsapp_connections`.execute(db);
}
