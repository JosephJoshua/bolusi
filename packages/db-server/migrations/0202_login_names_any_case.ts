// An account name is the same name however it is capitalised: "Lane-Manajer" signs in as
// "lane-manajer", and no two accounts may differ only by capitals. Names that already did when this
// ran keep working as typed: the exact name wins, and they stand outside the new unique index.
// CREATE OR REPLACE keeps the function's owner and grants (migration 0006).
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  const { rows: shared } = await sql<{ name: string }>`
    SELECT lower(login_identifier) AS name FROM users
     WHERE login_identifier IS NOT NULL
     GROUP BY 1 HAVING count(*) > 1
  `.execute(db);
  const except =
    shared.length === 0
      ? sql``
      : sql` WHERE lower(login_identifier) NOT IN (${sql.join(shared.map((row) => sql.lit(row.name)))})`;
  await sql`
    CREATE UNIQUE INDEX uq_users_login_identifier_lower ON users (lower(login_identifier))${except}
  `.execute(db);

  await sql`
    CREATE OR REPLACE FUNCTION auth_find_login_credential(p_login_identifier text)
      RETURNS TABLE (tenant_id uuid, user_id uuid, password_verifier text, status text)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT u.tenant_id, u.id, u.password_verifier, u.status
          FROM users u
         WHERE lower(u.login_identifier) = lower(p_login_identifier)
           AND (u.login_identifier = p_login_identifier
                OR NOT EXISTS (
                  SELECT 1 FROM users o
                   WHERE lower(o.login_identifier) = lower(p_login_identifier) AND o.id <> u.id))
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE OR REPLACE FUNCTION auth_find_login_credential(p_login_identifier text)
      RETURNS TABLE (tenant_id uuid, user_id uuid, password_verifier text, status text)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        SELECT u.tenant_id, u.id, u.password_verifier, u.status
          FROM users u
         WHERE u.login_identifier = p_login_identifier
    $$
  `.execute(db);
  await sql`DROP INDEX uq_users_login_identifier_lower`.execute(db);
}
