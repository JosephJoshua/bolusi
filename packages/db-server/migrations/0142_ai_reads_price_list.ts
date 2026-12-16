// A shop's own repair price list read from a photo (docs/ai.md) is kept like any paper reading.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt', 'order', 'priceList'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM ai_reads WHERE kind = 'priceList'`.execute(db);
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt', 'order'))
  `.execute(db);
}
