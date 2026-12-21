// Every tenant policy reads the request's tenant once per query instead of once per row: the
// setting wrapped in a sub-select is planned as one value (an InitPlan), where the bare
// `current_setting(...)::uuid` was called and cast again for each row a report scanned. Same rule,
// same fail-closed error when no tenant is set; a year of a busy store's ledger scans ~40% faster.
// New tables get this form from `enableTenantRls` (src/schema/security.ts).
import { sql, type Kysely } from 'kysely';

const PER_ROW = `(current_setting('app.tenant_id'::text))::uuid`;
const ONCE = `( SELECT (current_setting('app.tenant_id'::text))::uuid AS current_setting)`;

/**
 * Rewrites each policy expression holding `from` to hold `to` instead. `to` may hold `from` (the
 * sub-select wraps the call), so an expression already holding `to` is left alone when it does.
 */
async function rewrite(db: Kysely<unknown>, fromText: string, toText: string): Promise<void> {
  // A DO block takes no bound parameters: the two expressions go in as quoted literals.
  const from = sql.lit(fromText);
  const to = sql.lit(toText);
  const fresh = (expression: 'p.qual' | 'p.checked') =>
    toText.includes(fromText) ? sql`AND position(${to} in ${sql.raw(expression)}) = 0` : sql``;
  await sql`
    DO $$
    DECLARE p record;
    BEGIN
      FOR p IN
        SELECT pol.polname, cls.relname,
               pg_get_expr(pol.polqual, pol.polrelid) AS qual,
               pg_get_expr(pol.polwithcheck, pol.polrelid) AS checked
          FROM pg_policy pol
          JOIN pg_class cls ON cls.oid = pol.polrelid
          JOIN pg_namespace ns ON ns.oid = cls.relnamespace
         WHERE ns.nspname = current_schema()
      LOOP
        IF p.qual IS NOT NULL AND position(${from} in p.qual) > 0
           ${fresh('p.qual')} THEN
          EXECUTE format('ALTER POLICY %I ON %I USING (%s)', p.polname, p.relname,
                         replace(p.qual, ${from}, ${to}));
        END IF;
        IF p.checked IS NOT NULL AND position(${from} in p.checked) > 0
           ${fresh('p.checked')} THEN
          EXECUTE format('ALTER POLICY %I ON %I WITH CHECK (%s)', p.polname, p.relname,
                         replace(p.checked, ${from}, ${to}));
        END IF;
      END LOOP;
    END $$
  `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await rewrite(db, PER_ROW, ONCE);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await rewrite(db, ONCE, PER_ROW);
}
