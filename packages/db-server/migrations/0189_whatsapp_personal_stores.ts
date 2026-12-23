// The stores that send their automatic WhatsApp messages from a person's own number
// (apps/server/src/whatsapp/linking.ts). A person has one number and it can serve several stores; a
// store takes at most one such number, and its own linked number comes before it. The number's chats
// stay that person's alone. Server only.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE whatsapp_personal_stores (
      store_id      uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      connection_id uuid NOT NULL REFERENCES whatsapp_connections(id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_whatsapp_personal_stores_connection
    ON whatsapp_personal_stores (connection_id)`.execute(db);
  await secureTenantTable(db, 'whatsapp_personal_stores');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE whatsapp_personal_stores`.execute(db);
}
