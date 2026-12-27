// Chat's second part (product-scope.md, "Internal chat"): a message sent on from another chat says
// so, a chat keeps up to three pinned messages, a person marks a chat unread for themselves, and the
// server knows when each person last had the app open, on each device they use. `start_seq` is where
// someone's reading began: what was written before they came was never theirs to read.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE chat_messages ADD COLUMN forwarded boolean NOT NULL DEFAULT false`.execute(
    db,
  );
  await sql`ALTER TABLE chat_reads ADD COLUMN start_seq bigint NOT NULL DEFAULT 0`.execute(db);
  // Who joined a group later had everything written before it counted as read.
  await sql`
    UPDATE chat_reads r SET start_seq = least(r.read_seq, earlier.seq)
    FROM (
      SELECT m.conversation_id, m.user_id, max(line.seq) AS seq
      FROM chat_members m
      JOIN chat_messages line
        ON line.conversation_id = m.conversation_id AND line.received_at < m.joined_at
      GROUP BY m.conversation_id, m.user_id
    ) earlier
    WHERE earlier.conversation_id = r.conversation_id AND earlier.user_id = r.user_id
  `.execute(db);
  await sql`
    CREATE TABLE chat_pins (
      message_id      uuid PRIMARY KEY REFERENCES chat_messages(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      pinned_by       uuid NOT NULL REFERENCES users(id),
      pinned_at       bigint NOT NULL,
      pin_seq         bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX chat_pins_conversation ON chat_pins (conversation_id)`.execute(db);
  await secureTenantTable(db, 'chat_pins');
  await sql`
    CREATE TABLE chat_unread_marks (
      conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
      user_id         uuid NOT NULL REFERENCES users(id),
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      marked_at       bigint NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_unread_marks');
  await sql`
    CREATE TABLE chat_presence (
      user_id   uuid NOT NULL REFERENCES users(id),
      -- The device they had the app open on, or their browser's session.
      place     text NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      seen_at   bigint NOT NULL,
      away      boolean NOT NULL,
      PRIMARY KEY (user_id, place)
    )
  `.execute(db);
  await secureTenantTable(db, 'chat_presence');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chat_presence`.execute(db);
  await sql`DROP TABLE chat_unread_marks`.execute(db);
  await sql`DROP TABLE chat_pins`.execute(db);
  await sql`ALTER TABLE chat_reads DROP COLUMN start_seq`.execute(db);
  await sql`ALTER TABLE chat_messages DROP COLUMN forwarded`.execute(db);
}
