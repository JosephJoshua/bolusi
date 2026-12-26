// A chat message may carry where its writer was as they sent it (docs/product-scope.md "Internal
// chat"): a place on earth and how sure the phone was of it, all three or none.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_messages
      ADD COLUMN location_lat double precision,
      ADD COLUMN location_lng double precision,
      ADD COLUMN location_accuracy double precision,
      ADD CONSTRAINT chat_messages_location_check CHECK (
        num_nonnulls(location_lat, location_lng, location_accuracy) = 0
        OR (
          num_nonnulls(location_lat, location_lng, location_accuracy) = 3
          AND location_lat BETWEEN -90 AND 90
          AND location_lng BETWEEN -180 AND 180
          AND location_accuracy BETWEEN 0 AND 100000
          AND card_id IS NULL
          AND event IS NULL
        )
      )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_messages
      DROP CONSTRAINT chat_messages_location_check,
      DROP COLUMN location_lat,
      DROP COLUMN location_lng,
      DROP COLUMN location_accuracy
  `.execute(db);
}
