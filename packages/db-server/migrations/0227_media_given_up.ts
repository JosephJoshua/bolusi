// Uploads their device stopped trying to send (product-scope.md, "Internal chat"): the photo or file
// spoiled on the phone, or the server will never take it. A chat message naming one says so to
// everyone who reads it. Kept apart from `media`, which has no row for a file never begun.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE media_given_up (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      media_id    uuid NOT NULL,
      device_id   uuid NOT NULL REFERENCES devices(id),
      given_up_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, media_id, device_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'media_given_up');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE media_given_up`.execute(db);
}
