// A supplier's answer on a return (Diganti, Ditolak) an owner undid: what it was, and who undid it
// and why. Its parts stay in purchasing_return_settlement_lines. Mirrors client migration 138.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const DESCRIPTION =
  "Can void a received supplier delivery or Kiriman arrival, or a supplier's answer to a return, taking its parts back out of stock.";
const DESCRIPTION_BEFORE =
  'Can void a received supplier delivery or Kiriman arrival, taking its parts back out of stock.';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_return_undone (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      return_id  uuid NOT NULL,
      outcome    text NOT NULL,
      note       text,
      settled_by uuid NOT NULL,
      settled_at bigint NOT NULL,
      undone_by  uuid NOT NULL,
      undone_at  bigint NOT NULL,
      reason     text NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_purchasing_return_undone_return ON purchasing_return_undone (return_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'purchasing_return_undone');
  await sql`UPDATE permissions SET description = ${DESCRIPTION} WHERE id = 'inventory.void_receipt'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET description = ${DESCRIPTION_BEFORE} WHERE id = 'inventory.void_receipt'`.execute(
    db,
  );
  await sql`DROP TABLE purchasing_return_undone`.execute(db);
}
