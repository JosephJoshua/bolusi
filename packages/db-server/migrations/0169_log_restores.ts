// A server restored from a backup says so (deploy/restore.sh, docs/architecture.md "A restored
// server"). The backup's log ends at `kept_through`; changes accepted after it are gone, though
// devices pulled them and moved their cursors past them. New changes are numbered from
// `resumed_from`, far above any number the lost ones had, so a cursor between the two can only be
// from the lost stretch and the pull answers it with what to put right (server sync/pull.ts).
//
// `log_resends` is how far each device has sent its older changes again since, by their own time, so
// changes that wait on one another are given up oldest first (server oplog/pipeline.ts).
//
// `record_log_restore(at)` writes that down for every business and moves its counter. Only the
// restore calls it, as the database's owner.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE log_restores (
      tenant_id    uuid NOT NULL REFERENCES tenants(id),
      kept_through bigint NOT NULL,
      resumed_from bigint NOT NULL,
      last_op_at   bigint NOT NULL,
      restored_at  bigint NOT NULL,
      PRIMARY KEY (tenant_id, resumed_from),
      CHECK (resumed_from > kept_through)
    )
  `.execute(db);
  await secureTenantTable(db, 'log_restores', { grant: 'read-only' });
  await sql`
    CREATE TABLE log_resends (
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      device_id uuid NOT NULL REFERENCES devices(id),
      sent_to   bigint NOT NULL,
      seen_at   bigint NOT NULL,
      PRIMARY KEY (tenant_id, device_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'log_resends');
  await sql`
    CREATE FUNCTION record_log_restore(at bigint) RETURNS void LANGUAGE sql AS $$
      INSERT INTO log_restores (tenant_id, kept_through, resumed_from, last_op_at, restored_at)
      SELECT c.tenant_id, c.next_server_seq - 1, c.next_server_seq + 1000000,
             COALESCE((SELECT max(o.received_at) FROM operations o WHERE o.tenant_id = c.tenant_id), 0),
             at
        FROM tenant_op_counters c;
      UPDATE tenant_op_counters SET next_server_seq = next_server_seq + 1000000;
    $$
  `.execute(db);
  await sql`REVOKE ALL ON FUNCTION record_log_restore(bigint) FROM PUBLIC`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION record_log_restore(bigint)`.execute(db);
  await sql`DROP TABLE log_resends`.execute(db);
  await sql`DROP TABLE log_restores`.execute(db);
}
