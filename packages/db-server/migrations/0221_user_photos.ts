// A person's own profile photo (product-scope.md, "Internal chat"): one small square JPEG they set
// themselves. `version` is its hash, so a device fetches a photo again only when it changed. It is
// kept apart from uploaded media, which other things may read.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE user_photos (
      user_id    uuid PRIMARY KEY REFERENCES users(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      version    text NOT NULL,
      bytes      bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 100000),
      set_at     bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'user_photos');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE user_photos`.execute(db);
}
