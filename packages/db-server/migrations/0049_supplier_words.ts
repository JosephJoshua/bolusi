// Each supplier's own words for parts (docs/ai.md): a nota line a person received a part by,
// folded, so that supplier's next nota matches the part at once. Mirrors client migration 43.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE purchasing_supplier_words (
      supplier_id uuid NOT NULL,
      word        text NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      item_id     uuid NOT NULL,
      kept_by     uuid NOT NULL,
      kept_at     bigint NOT NULL,
      PRIMARY KEY (supplier_id, word)
    )
  `.execute(db);
  await secureTenantTable(db, 'purchasing_supplier_words');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE purchasing_supplier_words`.execute(db);
}
