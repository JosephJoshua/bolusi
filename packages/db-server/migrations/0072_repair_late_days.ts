// When unfinished servisan are late (product-scope.md, "Beranda: the owner view"). Mirrors client
// migration 58.
//
// Each store may set after how many days a servisan that is not finished counts as late; until
// then it is 3. Setting it is an owner's, under the permission that already sets the store's
// reminder and not-collected days, whose description now says this too.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION_ID = 'repair.set_uncollected_days';
const DESCRIPTION =
  'Can set when customers are reminded about a phone and asked for a review, when a phone nobody collected is flagged, and when unfinished work is late.';
const OLD_DESCRIPTION =
  'Can set when customers are reminded about a phone and asked for a review, and when a phone nobody collected is flagged.';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_late (
      store_id   uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      days       integer NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_store_late');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = ${PERMISSION_ID}`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${OLD_DESCRIPTION} WHERE id = ${PERMISSION_ID}`.execute(
    db,
  );
  await sql`DROP TABLE repair_store_late`.execute(db);
}
