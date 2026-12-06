// The nightly AI look (docs/ai.md, "Evening summary"): after closing, a model reads each business's
// figures through the catalog and writes up to five findings, each keeping the catalog results it was
// written from. A person's verdict ("Berguna", "Bukan masalah") stays on the finding, and a finding
// dismissed as not a problem keeps the same look (`signature`) from being raised again.
// The evening runs for every business with an active device, not only those with a phone to tell,
// so `ai_summary_push_tenants()` (0077) becomes `ai_evening_tenants()`. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AUTH_ROLE = 'bolusi_auth';
const APP_ROLE = 'bolusi_app';
const OLD_FUNCTION = 'ai_summary_push_tenants()';
const FUNCTION = 'ai_evening_tenants()';

async function tenantsFunction(db: Kysely<unknown>, name: string, body: string): Promise<void> {
  await sql`
    CREATE FUNCTION ${sql.raw(name)}
      RETURNS TABLE (tenant_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS ${sql.raw(
        `$$ ${body} $$`,
      )}
  `.execute(db);
  await sql`ALTER FUNCTION ${sql.raw(name)} OWNER TO ${sql.id(AUTH_ROLE)}`.execute(db);
  await sql`REVOKE ALL ON FUNCTION ${sql.raw(name)} FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION ${sql.raw(name)} TO ${sql.id(APP_ROLE)}`.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_findings (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      day         text NOT NULL,
      store_id    uuid REFERENCES stores(id),
      text        text NOT NULL,
      sources     jsonb NOT NULL,
      signature   text NOT NULL,
      about_staff boolean NOT NULL,
      model       text NOT NULL,
      verdict     text CHECK (verdict IN ('useful', 'notIssue')),
      verdict_by  uuid REFERENCES users(id),
      verdict_at  bigint,
      created_at  bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX ai_findings_day ON ai_findings (tenant_id, day)`.execute(db);
  await sql`
    CREATE INDEX ai_findings_dismissed ON ai_findings (tenant_id, verdict_at)
     WHERE verdict IS NOT NULL
  `.execute(db);
  await secureTenantTable(db, 'ai_findings');

  await sql`DROP FUNCTION ${sql.raw(OLD_FUNCTION)}`.execute(db);
  await tenantsFunction(
    db,
    FUNCTION,
    `SELECT DISTINCT d.tenant_id FROM devices d WHERE d.status = 'active'`,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS ${sql.raw(FUNCTION)}`.execute(db);
  await tenantsFunction(
    db,
    OLD_FUNCTION,
    `SELECT DISTINCT pt.tenant_id FROM push_tokens pt JOIN devices d ON d.id = pt.device_id
      WHERE d.status = 'active'`,
  );
  await sql`DROP TABLE ai_findings`.execute(db);
}
