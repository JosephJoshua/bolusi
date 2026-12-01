// Which key paid for each AI call (docs/ai.md, "Free keys"): a provider's free key, whose calls
// cost nothing, or the paid one. `cost_mrp` stays what the business really paid, so limits count
// only real spending; `list_mrp` is what the call would have cost at the listed price.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE ai_calls
      ADD COLUMN account text NOT NULL DEFAULT 'paid' CHECK (account IN ('free', 'paid')),
      ADD COLUMN list_mrp bigint NOT NULL DEFAULT 0 CHECK (list_mrp >= 0)
  `.execute(db);
  await sql`UPDATE ai_calls SET list_mrp = cost_mrp`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_calls DROP COLUMN account, DROP COLUMN list_mrp`.execute(db);
}
