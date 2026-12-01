// Reminding customers (product-scope.md, "Reminders and a customer's past repairs"). Mirrors
// client migration 35.
//
// Each store may set when its customers are reminded about a phone waiting to be collected, and
// where they leave a review after pickup. The reminders themselves are ticket history events, so
// no ticket column changes. Setting them is an owner's, under the permission that already sets
// when a phone nobody collected is flagged, whose description now says both.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const PERMISSION_ID = 'repair.set_uncollected_days';
const DESCRIPTION =
  'Can set when customers are reminded about a phone and asked for a review, and when a phone nobody collected is flagged.';
const OLD_DESCRIPTION =
  'Can set after how many days a repaired or cancelled phone nobody collected is flagged.';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_reminders (
      store_id         uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id        uuid NOT NULL REFERENCES tenants(id),
      pickup_days_json text NOT NULL,
      review_days      integer NOT NULL,
      review_link      text,
      updated_by       uuid NOT NULL,
      updated_at       bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_store_reminders');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = ${PERMISSION_ID}`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${OLD_DESCRIPTION} WHERE id = ${PERMISSION_ID}`.execute(
    db,
  );
  await sql`DROP TABLE repair_store_reminders`.execute(db);
}
