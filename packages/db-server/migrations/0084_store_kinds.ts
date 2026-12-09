// Store kinds (docs/product-scope.md, "Gudang"): a store is a shop with a counter, a warehouse that
// also sells and keeps a Kas counter but takes no servisan, or a pure warehouse that only keeps
// stock, buys and sends. Every store so far is a shop.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE stores
      ADD COLUMN kind text NOT NULL DEFAULT 'store'
      CHECK (kind IN ('store', 'warehouse', 'warehouse_only'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE stores DROP COLUMN kind`.execute(db);
}
