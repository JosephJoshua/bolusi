// One amount per servisan or sale and one per day for a limited role (product-scope.md, "Fewer
// approvals and limits"). Mirrors client migration 161.
//
// They replace an amount for each of discount, refund, Bayar nanti, stock loss and kasbon. A store
// keeps the lowest amount it had set for what the role may do, so nobody may go further than before,
// and the day starts at that same amount until the owner sets it. Approving a stock opname is an
// owner's alone, so no other role holds it any more.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

/** What each old amount covered, by the permissions that count now. */
const COVERED = [
  ['priceDrop', 'repair.discount'],
  ['priceDrop', 'repair.cancel'],
  ['priceDrop', 'sales.discount'],
  ['refund', 'money.refund'],
  ['refund', 'money.void_payment'],
  ['credit', 'money.extend_credit'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  const covered = sql.join(COVERED.map(([kind, id]) => sql`(${kind}, ${id})`));
  await sql`ALTER TABLE role_limits DROP CONSTRAINT role_limits_kind_check`.execute(db);
  await sql`
    INSERT INTO role_limits (tenant_id, role_id, store_id, kind, amount, updated_by, updated_at)
    SELECT kept.tenant_id, kept.role_id, kept.store_id, amounts.kind, kept.amount,
      kept.updated_by, kept.updated_at
    FROM (
      SELECT set_here.tenant_id, set_here.role_id, set_here.store_id,
        min(coalesce(l.amount, 0)) AS amount,
        (array_agg(set_here.updated_by))[1] AS updated_by,
        max(set_here.updated_at) AS updated_at
      FROM (
        SELECT DISTINCT ON (role_id, store_id) tenant_id, role_id, store_id, updated_by, updated_at
        FROM role_limits ORDER BY role_id, store_id, updated_at DESC
      ) set_here
      JOIN role_permissions p ON p.role_id = set_here.role_id
      JOIN (VALUES ${covered}) AS covered (kind, permission_id)
        ON covered.permission_id = p.permission_id
      LEFT JOIN role_limits l ON l.role_id = set_here.role_id
        AND l.store_id = set_here.store_id AND l.kind = covered.kind
      GROUP BY set_here.tenant_id, set_here.role_id, set_here.store_id
    ) kept
    CROSS JOIN (VALUES ('perRecord'), ('perDay')) AS amounts (kind)
  `.execute(db);
  await sql`DELETE FROM role_limits WHERE kind NOT IN ('perRecord', 'perDay')`.execute(db);
  await sql`
    ALTER TABLE role_limits ADD CONSTRAINT role_limits_kind_check
      CHECK (kind IN ('perRecord', 'perDay'))
  `.execute(db);

  await sql`
    DELETE FROM role_permissions WHERE permission_id = 'inventory.approve_opname'
      AND role_id IN (
        SELECT id FROM roles
        WHERE NOT (is_system_default AND name IN ('main_owner', 'store_owner'))
      )
  `.execute(db);
  await sql`
    UPDATE permissions
    SET description = 'Can approve a stock opname, setting the store''s stock to what was counted.'
    WHERE id = 'inventory.approve_opname'
  `.execute(db);

  await sql`
    CREATE TABLE limit_uses (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      op_id       uuid NOT NULL,
      kind        text NOT NULL CHECK (kind IN ('priceDrop', 'refund', 'credit')),
      record_id   uuid NOT NULL,
      user_id     uuid NOT NULL,
      day         text NOT NULL,
      amount      bigint NOT NULL CHECK (amount >= 0),
      device_id   uuid NOT NULL,
      received_at bigint NOT NULL,
      PRIMARY KEY (op_id, kind, record_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_limit_uses_day ON limit_uses (store_id, day, user_id)`.execute(db);
  await secureTenantTable(db, 'limit_uses');

  // When the device last pulled, its own changes all sent: one it sends later as made on a day
  // before that carries a clock set back.
  await sql`ALTER TABLE devices ADD COLUMN last_pull_at bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE devices DROP COLUMN last_pull_at`.execute(db);
  await sql`DROP TABLE limit_uses`.execute(db);
  await sql`DELETE FROM role_limits`.execute(db);
  await sql`ALTER TABLE role_limits DROP CONSTRAINT role_limits_kind_check`.execute(db);
  await sql`
    ALTER TABLE role_limits ADD CONSTRAINT role_limits_kind_check
      CHECK (kind IN ('priceDrop', 'refund', 'credit', 'stockLoss', 'advance'))
  `.execute(db);
}
