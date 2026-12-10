// Tutup bulan (product-scope.md, "Laporan and Pembukuan"): a closed month's figures, kept as they
// were shown when the owner closed it, and who opened one again and why. Server only: reports are
// read live from the server, never kept on a device.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE report_month_closes (
      id            uuid NOT NULL PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      month         text NOT NULL,
      closed_at     bigint NOT NULL,
      closed_by     uuid NOT NULL,
      figures       jsonb NOT NULL,
      reopened_at   bigint,
      reopened_by   uuid,
      reopen_reason text
    )
  `.execute(db);
  // One standing close per month; the ones opened again stay as the record of it.
  await sql`CREATE UNIQUE INDEX idx_report_month_closes_month ON report_month_closes (tenant_id, month) WHERE reopened_at IS NULL`.execute(
    db,
  );
  await secureTenantTable(db, 'report_month_closes');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE report_month_closes`.execute(db);
}
