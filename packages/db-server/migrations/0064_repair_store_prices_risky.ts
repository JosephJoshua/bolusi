// "Harga toko" is its own risky switch (owner decision 2026-12-01): a store price below the price
// list's lowers the floor every intake is held to, with no discount and no limit. Only the flag
// changes; roles keep what they were granted, and the presets never held it.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET is_dangerous = true WHERE id = 'repair.set_store_prices'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE permissions SET is_dangerous = false WHERE id = 'repair.set_store_prices'`.execute(
    db,
  );
}
