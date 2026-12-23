// Perkiraan uang (product-scope.md, "Perkiraan uang"): what an owner sets for it, the day pay goes
// out (31 is the last day of any month) and the least money to keep ("Batas aman"). Null is not set.
// Server only, like the reports.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ahead_settings (
      tenant_id   uuid NOT NULL PRIMARY KEY REFERENCES tenants(id),
      payday      integer CHECK (payday BETWEEN 1 AND 31),
      safe        bigint CHECK (safe > 0),
      updated_at  bigint NOT NULL,
      updated_by  uuid NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'ahead_settings');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ahead_settings`.execute(db);
}
