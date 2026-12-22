// Automatic WhatsApp messages (product-scope.md, "WhatsApp that sends itself").
//
// `whatsapp_automatic` ties each send to the servisan and the moment it was for, so one moment is
// never sent twice: `occasion` names it (a proposal, the phone being ready, a reminder day) and
// `attempt` counts tries WhatsApp asked to repeat later. `outcome` is what the servisan's history
// already says about it, and `line_ids` the price changes it asked about.
// `whatsapp_limit_alerts` keeps the owner from being told twice a month about the same limit. The
// two repair tables and the columns on `repair_quote_lines` mirror client migration 125.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

const SETTINGS = 'repair.set_uncollected_days';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE repair_store_messages (
      store_id      uuid PRIMARY KEY REFERENCES stores(id),
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      sends         integer NOT NULL,
      monthly_limit bigint NOT NULL,
      updated_by    uuid NOT NULL,
      updated_at    bigint NOT NULL
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_store_messages');
  await sql`
    CREATE TABLE repair_ticket_messages (
      ticket_id     uuid PRIMARY KEY,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      store_id      uuid NOT NULL REFERENCES stores(id),
      agreed        integer,
      failed_reason text,
      failed_at     bigint
    )
  `.execute(db);
  await secureTenantTable(db, 'repair_ticket_messages');
  await sql`ALTER TABLE repair_quote_lines ADD COLUMN asked_at bigint, ADD COLUMN ask_failed text`.execute(
    db,
  );
  await sql`
    CREATE INDEX repair_ticket_messages_agreed_idx ON repair_ticket_messages (store_id)
      WHERE agreed = 1
  `.execute(db);
  await sql`
    CREATE TABLE whatsapp_automatic (
      send_id    uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      ticket_id  uuid NOT NULL,
      about      text NOT NULL,
      occasion   text NOT NULL,
      attempt    integer NOT NULL,
      line_ids   uuid[] NOT NULL DEFAULT '{}',
      outcome    text CHECK (outcome IN ('told', 'failed', 'dropped')),
      created_at bigint NOT NULL,
      UNIQUE (ticket_id, about, occasion, attempt)
    )
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_automatic');
  await sql`
    CREATE INDEX whatsapp_automatic_store_idx ON whatsapp_automatic (store_id, created_at)
  `.execute(db);
  await sql`
    CREATE TABLE whatsapp_limit_alerts (
      store_id      uuid NOT NULL REFERENCES stores(id),
      month         text NOT NULL,
      percent       integer NOT NULL,
      monthly_limit bigint NOT NULL,
      tenant_id     uuid NOT NULL REFERENCES tenants(id),
      sent_at       bigint NOT NULL,
      PRIMARY KEY (store_id, month, percent, monthly_limit)
    )
  `.execute(db);
  await secureTenantTable(db, 'whatsapp_limit_alerts');
  await sql`
    UPDATE permissions SET description = ${'Can set when customers are reminded about a phone and asked for a review, when a phone nobody collected is flagged, when unfinished work is late, and whether WhatsApp messages send by themselves.'}
    WHERE id = ${SETTINGS}
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE permissions SET description = ${'Can set when customers are reminded about a phone and asked for a review, when a phone nobody collected is flagged, and when unfinished work is late.'}
    WHERE id = ${SETTINGS}
  `.execute(db);
  await sql`DROP TABLE whatsapp_limit_alerts`.execute(db);
  await sql`DROP TABLE whatsapp_automatic`.execute(db);
  await sql`ALTER TABLE repair_quote_lines DROP COLUMN asked_at, DROP COLUMN ask_failed`.execute(
    db,
  );
  await sql`DROP TABLE repair_ticket_messages`.execute(db);
  await sql`DROP TABLE repair_store_messages`.execute(db);
}
