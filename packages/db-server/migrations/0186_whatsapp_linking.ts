// Linking a store's WhatsApp number through a partner (apps/server/src/whatsapp/linking.ts).
//
// A connection now starts before its number is linked: `connected_at` is null until it can both
// receive and send. `phone_number_id` and `business_id` are Meta's ids of the number and of the
// WhatsApp account it is in, learned from the first event about it. `api_key_sealed` is the
// partner's key for this number, encrypted like a payment provider's (qris/seal.ts).
// `other_number` is the number events came for instead, while the one typed is not heard from.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE whatsapp_connections
    ALTER COLUMN connected_at DROP NOT NULL,
    ADD COLUMN phone_number_id text,
    ADD COLUMN business_id text,
    ADD COLUMN api_key_sealed text,
    ADD COLUMN other_number text
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM whatsapp_connections WHERE connected_at IS NULL`.execute(db);
  await sql`ALTER TABLE whatsapp_connections
    ALTER COLUMN connected_at SET NOT NULL,
    DROP COLUMN phone_number_id,
    DROP COLUMN business_id,
    DROP COLUMN api_key_sealed,
    DROP COLUMN other_number
  `.execute(db);
}
