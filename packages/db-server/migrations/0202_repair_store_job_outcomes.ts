// What the two stores of a repair between them still have to tell each other: the first store's
// earlier servisan the phone comes back from (a warranty claim), and that the other store lost the
// phone. Mirrors client migration 135.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_store_jobs ADD COLUMN claim_of uuid`.execute(db);
  await sql`ALTER TABLE repair_store_jobs ADD COLUMN lost_at bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_store_jobs DROP COLUMN lost_at`.execute(db);
  await sql`ALTER TABLE repair_store_jobs DROP COLUMN claim_of`.execute(db);
}
