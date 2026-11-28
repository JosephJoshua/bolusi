// What AI read from a photo (docs/ai.md), kept so reading the same photo again costs nothing and
// gives the same answer. Server only: the device gets the reading in the response.
//
// And the "read paper with AI" switch (`platform.ai_scan`): on for the owners and managers of every
// business, off for the counter and technicians (Joseph 2026-11-28).
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const AI_SCAN = 'platform.ai_scan';
const AI_SCAN_DESCRIPTION =
  "Can have AI read a photo of paper, such as a supplier's nota, into a form to check. It spends the business's AI budget.";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_reads (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      media_id   uuid NOT NULL,
      kind       text NOT NULL CHECK (kind IN ('nota')),
      result     jsonb NOT NULL,
      model      text NOT NULL,
      cost_mrp   bigint NOT NULL CHECK (cost_mrp >= 0),
      read_by    uuid NOT NULL,
      created_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, media_id, kind)
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_reads');

  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${AI_SCAN}, 'platform', 'ai_scan', 'store', ${AI_SCAN_DESCRIPTION}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of ['main_owner', 'store_owner', 'manager']) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${AI_SCAN}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${AI_SCAN}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${AI_SCAN}`.execute(db);
  await sql`DROP TABLE ai_reads`.execute(db);
}
