// Media reads (audit 2026-12-07): a photo or video is downloaded, or read by AI, only by whoever may
// read a change that names it, as the change itself is synced (permission-scoped sync). Each
// accepted op that names a media item records the item with its op type here; the read the type
// declares is what a reader needs. Filled now from the log. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE media_reads (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      media_id  uuid NOT NULL,
      op_type   text NOT NULL,
      PRIMARY KEY (tenant_id, media_id, op_type)
    )
  `.execute(db);
  await sql`
    INSERT INTO media_reads (tenant_id, media_id, op_type)
    SELECT DISTINCT o.tenant_id, m.match[1]::uuid, o.type
      FROM operations o,
           regexp_matches(o.payload::text, '"mediaId": ?"([0-9a-f-]{36})"', 'g') AS m(match)
  `.execute(db);
  await secureTenantTable(db, 'media_reads');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE media_reads`.execute(db);
}
