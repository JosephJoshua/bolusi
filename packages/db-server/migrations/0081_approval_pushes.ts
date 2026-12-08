// Approval pushes (docs/architecture.md, "Push notifications"): a request that waits is told to
// whoever can decide it, once. `approval_pushes` claims each request before it is told, so the
// server's sweep can tell a request whose push a restart dropped, and a request is never told
// twice. Requests already made are counted as told. Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE approval_pushes (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      request_id uuid NOT NULL,
      told_at    bigint NOT NULL,
      PRIMARY KEY (tenant_id, request_id)
    )
  `.execute(db);
  await sql`
    INSERT INTO approval_pushes (tenant_id, request_id, told_at)
    SELECT tenant_id, id, requested_at FROM approval_requests
  `.execute(db);
  await secureTenantTable(db, 'approval_pushes');
  // The sweep reads the requests still waiting.
  await sql`
    CREATE INDEX idx_approval_requests_waiting ON approval_requests (tenant_id)
     WHERE status = 'waiting'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_approval_requests_waiting`.execute(db);
  await sql`DROP TABLE approval_pushes`.execute(db);
}
