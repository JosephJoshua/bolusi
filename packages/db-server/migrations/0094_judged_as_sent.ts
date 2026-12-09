// Three sync review fixes (2026-12-09), server only, no client mirror.
//
// Decision sessions are judged as of the decision (oplog/steps/decision.ts): one proves an op its
// device recorded after the session opened, pushed however late. `after_seq` is the device's last
// accepted position when the session opened, so a decision placed before it cannot borrow it.
// Sessions already open count from where their device stands now.
//
// A media item is read through the changes of the device that took it (media/reads.ts): each row
// of `media_reads` now names the device whose change cited the item, so citing someone else's
// photo id opens nothing. Refilled from the log.
//
// An approval push is told once it was sent (push/fanout.ts): `claimed_at` leases the request to
// the server telling it, and `told_at` is set only after the push went out, so the sweep retries a
// claim whose send failed or never ran. Requests already claimed count as told.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE person_sessions ADD COLUMN after_seq bigint`.execute(db);
  await sql`
    UPDATE person_sessions s SET after_seq = d.last_seq
      FROM devices d
     WHERE d.id = s.device_id AND s.proves_decisions
  `.execute(db);
  await sql`
    ALTER TABLE person_sessions ADD CONSTRAINT person_sessions_decision_after_seq
      CHECK (NOT proves_decisions OR after_seq IS NOT NULL)
  `.execute(db);

  await sql`ALTER TABLE media_reads ADD COLUMN device_id uuid`.execute(db);
  await sql`DELETE FROM media_reads`.execute(db);
  await sql`
    INSERT INTO media_reads (tenant_id, media_id, op_type, device_id)
    SELECT DISTINCT o.tenant_id, m.match[1]::uuid, o.type, o.device_id
      FROM operations o,
           regexp_matches(o.payload::text, '"mediaId": ?"([0-9a-f-]{36})"', 'g') AS m(match)
  `.execute(db);
  await sql`ALTER TABLE media_reads ALTER COLUMN device_id SET NOT NULL`.execute(db);
  await sql`ALTER TABLE media_reads DROP CONSTRAINT media_reads_pkey`.execute(db);
  await sql`
    ALTER TABLE media_reads ADD PRIMARY KEY (tenant_id, media_id, op_type, device_id)
  `.execute(db);

  await sql`ALTER TABLE approval_pushes ADD COLUMN claimed_at bigint`.execute(db);
  await sql`UPDATE approval_pushes SET claimed_at = told_at`.execute(db);
  await sql`ALTER TABLE approval_pushes ALTER COLUMN claimed_at SET NOT NULL`.execute(db);
  await sql`ALTER TABLE approval_pushes ALTER COLUMN told_at DROP NOT NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM approval_pushes WHERE told_at IS NULL`.execute(db);
  await sql`ALTER TABLE approval_pushes ALTER COLUMN told_at SET NOT NULL`.execute(db);
  await sql`ALTER TABLE approval_pushes DROP COLUMN claimed_at`.execute(db);

  await sql`ALTER TABLE media_reads DROP CONSTRAINT media_reads_pkey`.execute(db);
  await sql`ALTER TABLE media_reads DROP COLUMN device_id`.execute(db);
  await sql`
    DELETE FROM media_reads a USING media_reads b
     WHERE a.ctid < b.ctid
       AND (a.tenant_id, a.media_id, a.op_type) = (b.tenant_id, b.media_id, b.op_type)
  `.execute(db);
  await sql`ALTER TABLE media_reads ADD PRIMARY KEY (tenant_id, media_id, op_type)`.execute(db);

  await sql`ALTER TABLE person_sessions DROP CONSTRAINT person_sessions_decision_after_seq`.execute(
    db,
  );
  await sql`ALTER TABLE person_sessions DROP COLUMN after_seq`.execute(db);
}
