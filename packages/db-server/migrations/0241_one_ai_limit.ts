// One monthly AI limit for each business (docs/ai.md, "Budgets and models"): the limits of single
// stores, people and features go, and the business's own keeps its amount.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM ai_limits WHERE scope <> 'business'`.execute(db);
  await sql`ALTER TABLE ai_limits DROP CONSTRAINT ai_limits_pkey`.execute(db);
  await sql`ALTER TABLE ai_limits DROP COLUMN scope, DROP COLUMN scope_id`.execute(db);
  await sql`ALTER TABLE ai_limits ADD PRIMARY KEY (tenant_id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_limits DROP CONSTRAINT ai_limits_pkey`.execute(db);
  await sql`
    ALTER TABLE ai_limits
      ADD COLUMN scope text NOT NULL DEFAULT 'business'
        CHECK (scope IN ('business', 'store', 'user', 'feature')),
      ADD COLUMN scope_id text NOT NULL DEFAULT ''
  `.execute(db);
  await sql`ALTER TABLE ai_limits ALTER COLUMN scope DROP DEFAULT, ALTER COLUMN scope_id DROP DEFAULT`.execute(
    db,
  );
  await sql`ALTER TABLE ai_limits ADD PRIMARY KEY (tenant_id, scope, scope_id)`.execute(db);
}
