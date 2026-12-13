// Rules read an entity's earlier ops of one type (the prices and fees in force, whether a number was
// already minted), and lists ask which records Tanya AI drafted, by entity id without the entity
// type, which the entity index leads with. Without this index each of those reads walked the
// tenant's whole op log, so push ingestion and those lists slowed as history grew. Mirrors client
// migration 98.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE INDEX idx_operations_entity_type ON operations (entity_id, type)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_operations_entity_type`.execute(db);
}
