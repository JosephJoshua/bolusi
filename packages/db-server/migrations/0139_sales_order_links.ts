// "Link pesanan": a customer's standing order link in one store, the code a reseller orders with
// from the web without an account. Mirrors client migration 102.
//
// The reseller's page arrives with only the code, before any tenant is known, so it resolves the
// code through one SECURITY DEFINER lookup, as the servisan status link does (0028): the function's
// fixed body reads one link by its code and returns where it lives, nothing else.
//
// The index is not UNIQUE: links are made offline on devices, and a unique violation would make the
// server refuse a whole sync batch. A code is a hash of a random nonce and the tenant, store and
// customer it belongs to (modules sales/order-link.ts); should two ever share one, the lookup fails
// closed.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AUTH_ROLE = 'bolusi_auth';
const APP_ROLE = 'bolusi_app';
const FUNCTION = 'public_find_order_link(text)';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_order_links (
      customer_id uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      code        text,
      nonce       text,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (customer_id, store_id)
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_sales_order_links_code ON sales_order_links (code) WHERE code IS NOT NULL
  `.execute(db);
  await secureTenantTable(db, 'sales_order_links');

  // Only the columns the lookup reads.
  await sql`
    GRANT SELECT (tenant_id, store_id, customer_id, code) ON sales_order_links
      TO ${sql.id(AUTH_ROLE)}
  `.execute(db);
  await sql`
    CREATE FUNCTION public_find_order_link(p_code text)
      RETURNS TABLE (tenant_id uuid, store_id uuid, customer_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT l.tenant_id, l.store_id, l.customer_id
          FROM sales_order_links l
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
  await sql`DROP TABLE IF EXISTS sales_order_links`.execute(db);
}
