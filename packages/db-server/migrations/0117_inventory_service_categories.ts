// Jasa (product-scope.md, "POS: selling goods"): a category of services such as "Pasang tempered
// glass" or "Ongkir", sold at the counter with no stock. Fixed when the category is made, so an
// item never moves between kept stock and a service. Mirrors client migration 85.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_categories ADD COLUMN service integer NOT NULL DEFAULT 0`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_categories DROP COLUMN service`.execute(db);
}
