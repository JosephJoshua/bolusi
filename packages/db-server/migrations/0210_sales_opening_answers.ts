// Whether a store had debts from before Bolusi to write down, as an owner answered (product-scope.md,
// "Mulai menggunakan Bolusi"); every answer is kept and the latest stands. Mirrors client migration
// 142.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_opening_answers (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      none        smallint NOT NULL,
      answered_by uuid NOT NULL,
      answered_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_opening_answers_store ON sales_opening_answers (tenant_id, store_id, answered_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_opening_answers');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_opening_answers`.execute(db);
}
