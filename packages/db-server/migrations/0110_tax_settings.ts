// Pajak (product-scope.md, "Laporan and Pembukuan"): how the business is taxed, set by an owner
// who keeps every store's books. No row is tax off, the default. Server only, like the reports.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE tax_settings (
      tenant_id    uuid NOT NULL PRIMARY KEY REFERENCES tenants(id),
      form         text NOT NULL,
      pkp          boolean NOT NULL,
      final_until  integer,
      updated_at   bigint NOT NULL,
      updated_by   uuid NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'tax_settings');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE tax_settings`.execute(db);
}
