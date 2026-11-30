// A kept AI reading may also be of a filled stock-opname count sheet (docs/ai.md).
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check CHECK (kind IN ('nota', 'countSheet'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM ai_reads WHERE kind = 'countSheet'`.execute(db);
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check CHECK (kind IN ('nota'))`.execute(
    db,
  );
}
