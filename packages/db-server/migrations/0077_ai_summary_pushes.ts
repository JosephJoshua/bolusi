// The evening summary push (docs/ai.md, "Evening summary"): at closing time the server tells the
// owners' phones that the store day is ready, once per business per day. Which businesses have a
// phone to tell cannot be asked through forTenant, so one SECURITY DEFINER lookup (as 0037) lists
// them; it reads ids only. `ai_summary_pushes` claims each day, so a restart or a second server
// never sends it twice. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AUTH_ROLE = 'bolusi_auth';
const APP_ROLE = 'bolusi_app';
const FUNCTION = 'ai_summary_push_tenants()';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_summary_pushes (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      day       text NOT NULL,
      sent_at   bigint NOT NULL,
      PRIMARY KEY (tenant_id, day)
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_summary_pushes');

  await sql`GRANT SELECT (tenant_id, device_id) ON push_tokens TO ${sql.id(AUTH_ROLE)}`.execute(db);
  await sql`
    CREATE FUNCTION ai_summary_push_tenants()
      RETURNS TABLE (tenant_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT DISTINCT pt.tenant_id
          FROM push_tokens pt
          JOIN devices d ON d.id = pt.device_id
         WHERE d.status = 'active'
    $$
  `.execute(db);
  await sql`ALTER FUNCTION ${sql.raw(FUNCTION)} OWNER TO ${sql.id(AUTH_ROLE)}`.execute(db);
  await sql`REVOKE ALL ON FUNCTION ${sql.raw(FUNCTION)} FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION ${sql.raw(FUNCTION)} TO ${sql.id(APP_ROLE)}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS ${sql.raw(FUNCTION)}`.execute(db);
  await sql`REVOKE SELECT (tenant_id, device_id) ON push_tokens FROM ${sql.id(AUTH_ROLE)}`.execute(
    db,
  );
  await sql`DROP TABLE ai_summary_pushes`.execute(db);
}
