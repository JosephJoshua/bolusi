// A supplier's answer on a return (Diganti, Ditolak) an owner undid: what it was, and who undid it
// and why. Its parts stay in purchasing_return_settlement_lines. Mirrors client migration 137.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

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
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_return_undone`.execute(db);
}
