// "Penawaran": goods priced for a named customer before they buy, the prices held until a date, and
// the quote a sale was made from. Mirrors client migration 101.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_quotes (
      id              uuid PRIMARY KEY,
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      store_id        uuid NOT NULL REFERENCES stores(id),
      quote_number    text NOT NULL,
      customer_id     uuid NOT NULL,
      category_id     uuid NOT NULL,
      origin          text NOT NULL,
      total           bigint NOT NULL,
      discount        bigint NOT NULL,
      discount_reason text,
      pakets_json     text NOT NULL,
      valid_until     bigint NOT NULL,
      note            text,
      delivery        text,
      written_by      uuid NOT NULL,
      written_at      bigint NOT NULL,
      agreed_at       bigint,
      cancelled_by    uuid,
      cancelled_at    bigint,
      cancel_reason   text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_quotes_number ON sales_quotes (store_id, quote_number)`.execute(
    db,
  );
  await sql`CREATE INDEX idx_sales_quotes_written ON sales_quotes (tenant_id, store_id, written_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_quotes');
  await sql`
    CREATE TABLE sales_quote_lines (
      quote_id   uuid NOT NULL,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      position   integer NOT NULL,
      item_id    uuid NOT NULL,
      name       text NOT NULL,
      qty        integer NOT NULL,
      unit_price bigint NOT NULL,
      PRIMARY KEY (quote_id, position)
    )
  `.execute(db);
  await secureTenantTable(db, 'sales_quote_lines');
  await sql`ALTER TABLE sales_sales ADD COLUMN quote_id uuid`.execute(db);
  await sql`CREATE INDEX idx_sales_sales_quote ON sales_sales (quote_id) WHERE quote_id IS NOT NULL`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_sales_sales_quote`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN quote_id`.execute(db);
  await sql`DROP TABLE sales_quote_lines`.execute(db);
  await sql`DROP TABLE sales_quotes`.execute(db);
}
