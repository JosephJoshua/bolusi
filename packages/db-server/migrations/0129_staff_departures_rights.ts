// A departure keeps what each of the person's roles there allowed when it ended (`role_permissions`,
// role id to permission ids), so work made before is judged by the rights in force then even after
// the owner edits the role. `rights_changed` marks a departure the owner made by editing the rights
// of a role the person keeps, rather than by letting them go or changing their roles.
// Rows from before keep `role_permissions` null and are judged by the roles as they are now.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE staff_departures ADD COLUMN role_permissions jsonb`.execute(db);
  await sql`
    ALTER TABLE staff_departures ADD COLUMN rights_changed boolean NOT NULL DEFAULT false
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE staff_departures DROP COLUMN rights_changed`.execute(db);
  await sql`ALTER TABLE staff_departures DROP COLUMN role_permissions`.execute(db);
}
