// A decision session proves only what its device recorded while it lasted (owner decision
// 2026-12-09; oplog/steps/decision.ts). A device's op timestamp is its own word, so an op stamped
// inside an old session's window proves nothing by itself. `sealed_seq` is the device's chain head
// after its first push once the session expired or was ended: from then on the session proves only
// ops at positions up to it. Sessions already over are sealed at their device's next push.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE person_sessions ADD COLUMN sealed_seq bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE person_sessions DROP COLUMN sealed_seq`.execute(db);
}
