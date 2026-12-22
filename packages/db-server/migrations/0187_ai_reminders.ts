// Reminders of Tanya AI (docs/ai.md, "Reminders"): what a person asked to be told later, at a time or
// when something happens. Theirs alone. `next_at` is when the server looks at it again, moved ahead
// before it works, so two servers never tell twice. `fired` is the last day or month a figure was
// told for, or that it stands past its value now, and `looked_at` when one that waits last looked, so
// a day that ended since is still judged. `names` and `private` keep what the answer it came from was
// sent with: the marks of the customers it names, and a paid key only. `replaces` are the answers
// whose reminders it took the place of. `ai_reminder_told` keeps each record told once, however late a
// device sent it. An answer nobody asked for is marked with the reminder it came from.
// Server only, no client mirror.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_reminders (
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      id              uuid NOT NULL,
      user_id         uuid NOT NULL REFERENCES users(id),
      store_id        uuid NOT NULL REFERENCES stores(id),
      turn_id         uuid NOT NULL,
      title           text NOT NULL,
      ask             text,
      rule            jsonb NOT NULL,
      stores          jsonb,
      names           jsonb NOT NULL DEFAULT '{}',
      private         boolean NOT NULL DEFAULT false,
      replaces        jsonb NOT NULL DEFAULT '[]',
      active          boolean NOT NULL DEFAULT true,
      active_since    bigint NOT NULL,
      next_at         bigint NOT NULL,
      tries           integer NOT NULL DEFAULT 0,
      fired           text,
      looked_at       bigint NOT NULL,
      conversation_id uuid,
      last_at         bigint,
      seen_at         bigint,
      created_at      bigint NOT NULL,
      PRIMARY KEY (tenant_id, id),
      UNIQUE (tenant_id, turn_id)
    )
  `.execute(db);
  await sql`CREATE INDEX ai_reminders_user ON ai_reminders (tenant_id, user_id)`.execute(db);
  await sql`CREATE INDEX ai_reminders_due ON ai_reminders (tenant_id, next_at) WHERE active`.execute(
    db,
  );
  await secureTenantTable(db, 'ai_reminders');

  await sql`
    CREATE TABLE ai_reminder_told (
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      reminder_id uuid NOT NULL,
      record_id   uuid NOT NULL,
      told_at     bigint NOT NULL,
      PRIMARY KEY (tenant_id, reminder_id, record_id),
      FOREIGN KEY (tenant_id, reminder_id) REFERENCES ai_reminders (tenant_id, id) ON DELETE CASCADE
    )
  `.execute(db);
  await secureTenantTable(db, 'ai_reminder_told');

  await sql`ALTER TABLE ai_turns ADD COLUMN reminded boolean NOT NULL DEFAULT false`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE ai_turns DROP COLUMN reminded`.execute(db);
  await sql`DROP TABLE ai_reminder_told`.execute(db);
  await sql`DROP TABLE ai_reminders`.execute(db);
}
