// Servisan a store kept in the system it used before Bolusi, loaded once by `import-old-repairs`
// (docs/production.md, "Old servisan"). They are history to read, never work, money or stock: no
// op, projection or device holds them. The words are kept as they were written; `brand`, `model` and
// `repair_types` are what Bolusi calls the same phone and work, null where that was not certain. The
// old system kept no day a servisan was finished or cancelled. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE old_repairs (
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      number        text NOT NULL,
      entered_at    bigint NOT NULL,
      returned_at   bigint,
      status        text NOT NULL CHECK (status IN ('open', 'done', 'cancelled')),
      entered_twice boolean NOT NULL,
      customer_name text NOT NULL,
      phone         text NOT NULL,
      device        text NOT NULL,
      repair        text NOT NULL,
      condition     text NOT NULL,
      note          text NOT NULL,
      technician    text NOT NULL,
      taken_by      text NOT NULL,
      price         bigint NOT NULL,
      down_payment  bigint NOT NULL,
      parts         jsonb NOT NULL,
      brand         text,
      model         text,
      repair_types  text[],
      PRIMARY KEY (tenant_id, store_id, number)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_old_repairs_entered ON old_repairs (tenant_id, store_id, entered_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'old_repairs');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE old_repairs`.execute(db);
}
