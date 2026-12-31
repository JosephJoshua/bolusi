// Servisan staff did not record (product-scope.md, "Servisan staff did not record"). The customers'
// reports, the sign's code and the main owner's answers live only here and never sync: a report may
// be about anyone in the store. Only the phones Cek HP found without a slip come from devices, and
// mirror client migration 158.
//
// The page arrives with only its code, before any tenant is known, so it resolves the code through
// one SECURITY DEFINER lookup, as a store's booking page does (0174).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AUTH_ROLE = 'bolusi_auth';
const APP_ROLE = 'bolusi_app';
const FUNCTION = 'public_find_report_link(text)';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_unlisted_phones (
      id           uuid PRIMARY KEY,
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      store_id     uuid NOT NULL REFERENCES stores(id),
      what         text,
      media_id     uuid,
      media_sha256 text,
      media_mime   text,
      found_by     uuid NOT NULL,
      found_at     bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_unlisted_phones_store ON repair_unlisted_phones (store_id, found_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_unlisted_phones');

  await sql`
    CREATE TABLE repair_report_links (
      store_id  uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      code      text NOT NULL,
      made_by   uuid NOT NULL,
      made_at   bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE UNIQUE INDEX uq_repair_report_links_code ON repair_report_links (code)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_report_links');

  await sql`
    CREATE TABLE repair_reports (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      phone       text NOT NULL,
      device      text NOT NULL,
      problem     text NOT NULL,
      brought     text NOT NULL,
      paid        bigint,
      photo       bytea,
      reported_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_repair_reports_store ON repair_reports (store_id, reported_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'repair_reports');

  // The main owner's answer to a report or to a phone without a slip, by its id.
  await sql`
    CREATE TABLE repair_missed_decisions (
      item_id    uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      verdict    text NOT NULL,
      decided_by uuid NOT NULL,
      decided_at bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_missed_decisions');

  // Only the columns the lookup reads.
  await sql`
    GRANT SELECT (tenant_id, store_id, code) ON repair_report_links TO ${sql.id(AUTH_ROLE)}
  `.execute(db);
  await sql`
    CREATE FUNCTION public_find_report_link(p_code text)
      RETURNS TABLE (tenant_id uuid, store_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT l.tenant_id, l.store_id
          FROM repair_report_links l
         WHERE l.code = p_code
    $$
  `.execute(db);
  await sql`ALTER FUNCTION ${sql.raw(FUNCTION)} OWNER TO ${sql.id(AUTH_ROLE)}`.execute(db);
  await sql`REVOKE ALL ON FUNCTION ${sql.raw(FUNCTION)} FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION ${sql.raw(FUNCTION)} TO ${sql.id(APP_ROLE)}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS ${sql.raw(FUNCTION)}`.execute(db);
  for (const table of [
    'repair_missed_decisions',
    'repair_reports',
    'repair_report_links',
    'repair_unlisted_phones',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)}`.execute(db);
  }
}
