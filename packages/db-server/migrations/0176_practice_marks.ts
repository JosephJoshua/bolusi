// The lessons of Latihan each person has done, and who put it off (core platform practice_marks).
// Mirrors client migration 121.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE practice_marks (
      user_id   uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      mark      text NOT NULL,
      marked_at bigint NOT NULL,
      PRIMARY KEY (user_id, mark)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_practice_marks_tenant ON practice_marks (tenant_id, marked_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'practice_marks');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE practice_marks`.execute(db);
}
