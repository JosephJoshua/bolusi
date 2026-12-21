// Customers ask for a booking on the store's page (product-scope.md, "Bookings and the technician
// queue"). Mirrors client migration 115.
//
// The page arrives with only its code, before any tenant is known, so it resolves the code through
// one SECURITY DEFINER lookup, as a reseller's order link does (0163): the function's fixed body
// reads one link by its code and returns where it lives, nothing else.
//
// The index is not UNIQUE: links are made offline on devices, and a unique violation would make the
// server refuse a whole sync batch. A code is a hash of a random nonce and the tenant and store it
// belongs to (modules repair/booking-link.ts); should two ever share one, the lookup fails closed.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AUTH_ROLE = 'bolusi_auth';
const APP_ROLE = 'bolusi_app';
const FUNCTION = 'public_find_booking_link(text)';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE repair_bookings
      ADD COLUMN requested_at bigint,
      ADD COLUMN requested_slot_at bigint,
      ADD COLUMN proposed_by  uuid,
      ADD COLUMN proposed_at  bigint,
      ADD COLUMN confirmed_by uuid,
      ADD COLUMN confirmed_at bigint
  `.execute(db);
  await sql`
    CREATE TABLE repair_booking_links (
      store_id  uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      code      text,
      nonce     text,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_repair_booking_links_code ON repair_booking_links (code)
      WHERE code IS NOT NULL
  `.execute(db);
  await secureTenantTable(db, 'repair_booking_links');

  // Only the columns the lookup reads.
  await sql`
    GRANT SELECT (tenant_id, store_id, code) ON repair_booking_links TO ${sql.id(AUTH_ROLE)}
  `.execute(db);
  await sql`
    CREATE FUNCTION public_find_booking_link(p_code text)
      RETURNS TABLE (tenant_id uuid, store_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT l.tenant_id, l.store_id
          FROM repair_booking_links l
         WHERE l.code = p_code
         LIMIT 2
    $$
  `.execute(db);
  await sql`ALTER FUNCTION ${sql.raw(FUNCTION)} OWNER TO ${sql.id(AUTH_ROLE)}`.execute(db);
  await sql`REVOKE ALL ON FUNCTION ${sql.raw(FUNCTION)} FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION ${sql.raw(FUNCTION)} TO ${sql.id(APP_ROLE)}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS ${sql.raw(FUNCTION)}`.execute(db);
  await sql`DROP TABLE IF EXISTS repair_booking_links`.execute(db);
  await sql`
    ALTER TABLE repair_bookings
      DROP COLUMN requested_at,
      DROP COLUMN requested_slot_at,
      DROP COLUMN proposed_by,
      DROP COLUMN proposed_at,
      DROP COLUMN confirmed_by,
      DROP COLUMN confirmed_at
  `.execute(db);
}
