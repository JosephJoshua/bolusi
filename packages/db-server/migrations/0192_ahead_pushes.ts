// The push for each expected shortage (product-scope.md, "Perkiraan uang"): each morning the server
// looks once at every business's forecast. One row per business: the last day it looked, and the
// shortage last seen (the day it starts and the day it was seen), so a shortage is told once however
// long it stands. Server only.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ahead_pushes (
      tenant_id  uuid NOT NULL PRIMARY KEY REFERENCES tenants(id),
      looked_on  text NOT NULL,
      short_on   text,
      seen_on    text
    )
  `.execute(db);
  await secureTenantTable(db, 'ahead_pushes');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ahead_pushes`.execute(db);
}
