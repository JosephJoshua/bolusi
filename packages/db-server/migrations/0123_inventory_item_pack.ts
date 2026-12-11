// "Satuan beli" (product-scope.md, "Barang"): a part's supplier pack, such as a "Dus" of 12, and
// the pack each supplier order line was ordered in, and each supplier bill line written in (size 1 = pieces). Mirrors client migration 90.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_items ADD COLUMN pack_name text`.execute(db);
  await sql`ALTER TABLE inventory_items ADD COLUMN pack_size integer`.execute(db);
  await sql`ALTER TABLE purchasing_order_lines ADD COLUMN pack_name text`.execute(db);
  await sql`ALTER TABLE purchasing_order_lines ADD COLUMN pack_size integer`.execute(db);
  await sql`ALTER TABLE purchasing_bill_lines ADD COLUMN pack_name text`.execute(db);
  await sql`ALTER TABLE purchasing_bill_lines ADD COLUMN pack_size integer NOT NULL DEFAULT 1`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE purchasing_bill_lines DROP COLUMN pack_size`.execute(db);
  await sql`ALTER TABLE purchasing_bill_lines DROP COLUMN pack_name`.execute(db);
  await sql`ALTER TABLE purchasing_order_lines DROP COLUMN pack_size`.execute(db);
  await sql`ALTER TABLE purchasing_order_lines DROP COLUMN pack_name`.execute(db);
  await sql`ALTER TABLE inventory_items DROP COLUMN pack_size`.execute(db);
  await sql`ALTER TABLE inventory_items DROP COLUMN pack_name`.execute(db);
}
