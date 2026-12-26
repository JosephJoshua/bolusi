// When someone joined each store they work at, kept with a departure once they leave it, so a store's
// Absensi knows from when to when they were at another one (identity/departures.ts `whereaboutsAt`).
//
// People already at a store, or gone from one, get the date the audit log says they were added to it.
// Where it says nothing the date stays null, which reads as always there: no missing day is held
// against them for that time.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE user_stores ADD COLUMN joined_at bigint`.execute(db);
  await sql`ALTER TABLE staff_departures ADD COLUMN joined_at bigint`.execute(db);
  await sql`
    UPDATE user_stores us
       SET joined_at = (${joinedBefore('us', null)})
  `.execute(db);
  await sql`
    UPDATE staff_departures d
       SET joined_at = (${joinedBefore('d', 'left_at')})
  `.execute(db);
}

/** The last time the audit log says the row's person was added to its store, before its `until`. */
function joinedBefore(row: string, until: string | null) {
  const of = (column: string) => sql.ref(`${row}.${column}`);
  return sql`
    SELECT max(a.at) FROM identity_audit a
     WHERE a.tenant_id = ${of('tenant_id')} AND a.entity_id = ${of('user_id')}
       AND a.action IN ('user.created', 'user.updated')
       AND a.after -> 'storeIds' @> to_jsonb(${of('store_id')}::text)
       AND (a.action = 'user.created'
            OR NOT (a.before -> 'storeIds' @> to_jsonb(${of('store_id')}::text)))
       ${until === null ? sql`` : sql`AND a.at < ${of(until)}`}
  `;
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE staff_departures DROP COLUMN joined_at`.execute(db);
  await sql`ALTER TABLE user_stores DROP COLUMN joined_at`.execute(db);
}
