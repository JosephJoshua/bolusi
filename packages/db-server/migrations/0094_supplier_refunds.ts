// Money a supplier gave back ("Terima uang dari supplier", owner decision 2026-12-09): the store's
// credit with them paid out in cash or by transfer, into a drawer or a bank account, lowering that
// credit. Mirrors client migration 70. Read with `purchasing.bills`, as supplier payments are; its
// money side is a money entry, whose table needs nothing new.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_refunds (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      supplier_id uuid NOT NULL,
      amount      bigint NOT NULL,
      account     text NOT NULL,
      reference   text,
      note        text,
      created_by  uuid NOT NULL,
      created_at  bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_refunds_supplier ON purchasing_refunds (store_id, supplier_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_refunds');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_refunds`.execute(db);
}
