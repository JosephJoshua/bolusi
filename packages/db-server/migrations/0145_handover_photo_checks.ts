// The server's look at every handover photo beside the servisan's intake photo (docs/ai.md,
// "Handover photo check"): which handovers it has looked at, so each pair of photos is paid for
// once. The look itself is kept in `ai_reads` by the handover photo, like any reading.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt', 'order', 'priceList', 'handoverCheck'))
  `.execute(db);
  await sql`
    CREATE TABLE handover_photo_checks (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      ticket_id  uuid NOT NULL,
      media_id   uuid NOT NULL,
      outcome    text NOT NULL CHECK (outcome IN ('reading', 'fine', 'flagged', 'unread')),
      checked_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, ticket_id, media_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'handover_photo_checks');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE handover_photo_checks`.execute(db);
  await sql`DELETE FROM ai_reads WHERE kind = 'handoverCheck'`.execute(db);
  await sql`ALTER TABLE ai_reads DROP CONSTRAINT ai_reads_kind_check`.execute(db);
  await sql`
    ALTER TABLE ai_reads ADD CONSTRAINT ai_reads_kind_check
      CHECK (kind IN ('nota', 'countSheet', 'receipt', 'order', 'priceList'))
  `.execute(db);
}
