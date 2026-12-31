// The weekly check (docs/ai.md, "Weekly check"): once a week the server looks for what is unusual in
// a business's log and AI looks into it for the main owner. A row is one business's week, named by
// its Sunday. `findings` is null until it is done, and stays so for a business too new to have a
// usual; `looked` keeps which cases were looked into and what explained them, so the same habit is
// not brought up every week. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_week_checks (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      week       text NOT NULL,
      claimed_at bigint NOT NULL,
      tries      integer NOT NULL,
      done_at    bigint,
      model      text,
      findings   jsonb,
      looked     jsonb NOT NULL DEFAULT '[]'::jsonb,
      PRIMARY KEY (tenant_id, week)
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_week_checks');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_week_checks`.execute(db);
}
