// A customer's phone sent out of the store to be repaired elsewhere (product-scope.md, "Servis di
// luar"): who has it, their number, since when and who sent it, on the servisan itself. All null
// while the phone is in the store. Mirrors client migration 132.
import { sql, type Kysely } from 'kysely';

const COLUMNS = [
  ['out_to', 'text'],
  ['out_phone', 'text'],
  ['out_at', 'bigint'],
  ['out_by', 'uuid'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const [column, type] of COLUMNS) {
    await sql`ALTER TABLE repair_tickets ADD COLUMN ${sql.ref(column)} ${sql.raw(type)}`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const [column] of COLUMNS) {
    await sql`ALTER TABLE repair_tickets DROP COLUMN ${sql.ref(column)}`.execute(db);
  }
}
