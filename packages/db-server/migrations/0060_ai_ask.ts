// The "ask AI" switch (`platform.ai_ask`): on for the owners and managers of every business, off
// for the counter and technicians, like reading paper with AI (Joseph 2026-11-28, docs/ai.md).
import { sql, type Kysely } from 'kysely';

const AI_ASK = 'platform.ai_ask';
const AI_ASK_DESCRIPTION =
  "Can ask the AI assistant about the business's figures, answered only from what they may read. It spends the business's AI budget.";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO permissions (id, module, action, scope, description, is_dangerous)
    VALUES (${AI_ASK}, 'platform', 'ai_ask', 'store', ${AI_ASK_DESCRIPTION}, false)
    ON CONFLICT (id) DO UPDATE SET
      module = EXCLUDED.module, action = EXCLUDED.action, scope = EXCLUDED.scope,
      description = EXCLUDED.description, is_dangerous = EXCLUDED.is_dangerous
  `.execute(db);
  for (const role of ['main_owner', 'store_owner', 'manager']) {
    await sql`
      INSERT INTO role_permissions (role_id, permission_id, tenant_id)
      SELECT id, ${AI_ASK}, tenant_id FROM roles WHERE name = ${role} AND is_system_default
      ON CONFLICT DO NOTHING
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM role_permissions WHERE permission_id = ${AI_ASK}`.execute(db);
  await sql`DELETE FROM permissions WHERE id = ${AI_ASK}`.execute(db);
}
