// A kept AI reading may also be of a shop's receipt for a store cost (docs/ai.md).
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM ai_reads WHERE kind = 'receipt'`.execute(db);
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check CHECK (kind IN ('nota', 'countSheet'))
  `.execute(db);
}
