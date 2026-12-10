// "Isi dari pesan" (product-scope.md, "AI order reading"): a buyer's order read by AI is kept like
// any paper reading, and the words each buyer uses for an item are learned once a person matches
// them. Mirrors client migration 83.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt', 'order'))
  `.execute(db);
  await sql`
    CREATE TABLE sales_order_words (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      customer_id uuid,
      said        text NOT NULL,
      item_id     uuid NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_order_words_said ON sales_order_words (tenant_id, said, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_order_words');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_order_words`.execute(db);
  await sql`DELETE FROM ai_reads WHERE kind = 'order'`.execute(db);
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt'))
  `.execute(db);
}
