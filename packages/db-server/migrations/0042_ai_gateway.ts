// The AI gateway's budgets and call log (docs/ai.md). Server only: devices never hold them.
//
// `ai_limits` holds the monthly Rupiah limits an owner sets for the business, a store, a person or
// a feature; a scope with no row has no limit of its own (the business falls back to the default).
// `ai_calls` is one row per model call: reserved at its worst-case cost before the call, then
// settled at the provider's reported tokens, or failed at nothing. Amounts are thousandths of a
// Rupiah, since one call often costs less than Rp 1.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_limits (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      scope      text NOT NULL CHECK (scope IN ('business', 'store', 'user', 'feature')),
      scope_id   text NOT NULL,
      monthly_rp bigint NOT NULL CHECK (monthly_rp >= 0),
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, scope, scope_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_limits');

  await sql`
    CREATE TABLE ai_calls (
      id             uuid PRIMARY KEY,
      tenant_id      uuid NOT NULL REFERENCES tenants(id),
      store_id       uuid REFERENCES stores(id),
      user_id        uuid,
      feature        text NOT NULL,
      model          text NOT NULL,
      status         text NOT NULL CHECK (status IN ('reserved', 'settled', 'failed')),
      reserved_mrp   bigint NOT NULL CHECK (reserved_mrp >= 0),
      cost_mrp       bigint NOT NULL DEFAULT 0 CHECK (cost_mrp >= 0),
      input_tokens   integer NOT NULL DEFAULT 0,
      cached_tokens  integer NOT NULL DEFAULT 0,
      output_tokens  integer NOT NULL DEFAULT 0,
      latency_ms     integer,
      error          text,
      created_at     bigint NOT NULL,
      settled_at     bigint
    )
  `.execute(db);
  await sql`CREATE INDEX idx_ai_calls_tenant_created ON ai_calls (tenant_id, created_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'ai_calls');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_calls`.execute(db);
  await sql`DROP TABLE ai_limits`.execute(db);
}
