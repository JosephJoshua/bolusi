// A PDF in the staff chat (docs/product-scope.md "Internal chat"): a media item may be a
// `document`, and something sent with a chat message may be a file with its name. Nothing stored
// changes.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE media DROP CONSTRAINT media_type_check`.execute(db);
  await sql`
    ALTER TABLE media ADD CONSTRAINT media_type_check
      CHECK (type IN ('image', 'video', 'signature', 'audio', 'document'))
  `.execute(db);
  await sql`
    ALTER TABLE chat_message_media
      DROP CONSTRAINT chat_message_media_kind_check,
      DROP CONSTRAINT chat_message_media_duration_check,
      ADD COLUMN name text,
      ADD CONSTRAINT chat_message_media_kind_check
        CHECK (kind IN ('image', 'audio', 'video', 'file')),
      ADD CONSTRAINT chat_message_media_duration_check CHECK (
        CASE kind
          WHEN 'audio' THEN duration_ms IS NOT NULL
          WHEN 'video' THEN true
          ELSE duration_ms IS NULL
        END
      ),
      ADD CONSTRAINT chat_message_media_name_check
        CHECK ((kind = 'file') = (name IS NOT NULL))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_message_media
      DROP CONSTRAINT chat_message_media_name_check,
      DROP CONSTRAINT chat_message_media_duration_check,
      DROP CONSTRAINT chat_message_media_kind_check,
      DROP COLUMN name
  `.execute(db);
  await sql`
    ALTER TABLE chat_message_media
      ADD CONSTRAINT chat_message_media_kind_check CHECK (kind IN ('image', 'audio', 'video')),
      ADD CONSTRAINT chat_message_media_duration_check CHECK (
        CASE kind
          WHEN 'audio' THEN duration_ms IS NOT NULL
          WHEN 'image' THEN duration_ms IS NULL
          ELSE true
        END
      )
  `.execute(db);
  await sql`ALTER TABLE media DROP CONSTRAINT media_type_check`.execute(db);
  await sql`
    ALTER TABLE media ADD CONSTRAINT media_type_check
      CHECK (type IN ('image', 'video', 'signature', 'audio'))
  `.execute(db);
}
