// Held work the owner decides against goes back to its device as a refusal (routes/held-work.ts,
// sync/pull.ts): a change taken in and refused by a rule keeps its refusal code beside its reason,
// and the device's own pull finds its decided rows by device.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE held_operations ADD COLUMN code text`.execute(db);
  await sql`
    CREATE INDEX idx_held_operations_decided_device ON held_operations (tenant_id, device_id)
     WHERE status IN ('declined', 'refused')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_held_operations_decided_device`.execute(db);
  await sql`ALTER TABLE held_operations DROP COLUMN code`.execute(db);
}
