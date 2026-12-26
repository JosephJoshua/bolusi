// The server's checks of a cost's nota and of a handover photo stop asking after three tries that
// were answered and came to nothing: `tries` counts them, and `again` is one waiting for its next.
import { sql, type Kysely } from 'kysely';

const TABLES = [
  { table: 'cost_nota_checks', settled: `'matches', 'flagged', 'unread'` },
  { table: 'handover_photo_checks', settled: `'fine', 'flagged', 'unread'` },
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const { table, settled } of TABLES) {
    await sql`
      ALTER TABLE ${sql.table(table)}
        ADD COLUMN tries integer NOT NULL DEFAULT 0,
        DROP CONSTRAINT ${sql.ref(`${table}_outcome_check`)},
        ADD CONSTRAINT ${sql.ref(`${table}_outcome_check`)}
          CHECK (outcome IN ('reading', 'again', ${sql.raw(settled)}))
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const { table, settled } of TABLES) {
    await sql`DELETE FROM ${sql.table(table)} WHERE outcome = 'again'`.execute(db);
    await sql`
      ALTER TABLE ${sql.table(table)}
        DROP COLUMN tries,
        DROP CONSTRAINT ${sql.ref(`${table}_outcome_check`)},
        ADD CONSTRAINT ${sql.ref(`${table}_outcome_check`)}
          CHECK (outcome IN ('reading', ${sql.raw(settled)}))
    `.execute(db);
  }
}
