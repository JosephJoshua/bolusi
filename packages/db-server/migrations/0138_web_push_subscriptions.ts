// A browser's Web Push subscription (the web back office, owner decision 2026-12-16): where its
// push service takes messages for it (`endpoint`) and the keys its messages are encrypted to. One
// per device, like `push_tokens` for a phone; removed with the device's registration.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE web_push_subscriptions (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      device_id  uuid NOT NULL REFERENCES devices(id),
      endpoint   text NOT NULL,
      p256dh     text NOT NULL,
      auth       text NOT NULL,
      updated_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE UNIQUE INDEX idx_web_push_subscriptions_device ON web_push_subscriptions (device_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'web_push_subscriptions');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE web_push_subscriptions`.execute(db);
}
