// A short video in the staff chat (docs/product-scope.md "Internal chat"): something sent with a
// chat message may be a video, with its length where the recorder timed it. Nothing stored changes.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_message_media
      DROP CONSTRAINT chat_message_media_kind_check,
      DROP CONSTRAINT chat_message_media_duration_check,
      ADD CONSTRAINT chat_message_media_kind_check CHECK (kind IN ('image', 'audio', 'video')),
      ADD CONSTRAINT chat_message_media_duration_check CHECK (
        CASE kind
          WHEN 'audio' THEN duration_ms IS NOT NULL
          WHEN 'image' THEN duration_ms IS NULL
          ELSE true
        END
      )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_message_media
      DROP CONSTRAINT chat_message_media_kind_check,
      DROP CONSTRAINT chat_message_media_duration_check,
      ADD CONSTRAINT chat_message_media_kind_check CHECK (kind IN ('image', 'audio')),
      ADD CONSTRAINT chat_message_media_duration_check
        CHECK ((kind = 'audio') = (duration_ms IS NOT NULL))
  `.execute(db);
}
