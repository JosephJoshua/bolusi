// Voice notes in the staff chat (docs/product-scope.md "Internal chat"): a media item may be
// `audio`, and something sent with a chat message may be a voice note with its length. The media
// CHECK is replaced by one that also takes `audio`; nothing stored changes.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE media DROP CONSTRAINT media_type_check`.execute(db);
  await sql`
    ALTER TABLE media ADD CONSTRAINT media_type_check
      CHECK (type IN ('image', 'video', 'signature', 'audio'))
  `.execute(db);
  await sql`ALTER TABLE chat_message_media DROP CONSTRAINT chat_message_media_kind_check`.execute(
    db,
  );
  await sql`
    ALTER TABLE chat_message_media
      ADD COLUMN duration_ms integer,
      ADD CONSTRAINT chat_message_media_kind_check CHECK (kind IN ('image', 'audio')),
      ADD CONSTRAINT chat_message_media_duration_check
        CHECK ((kind = 'audio') = (duration_ms IS NOT NULL))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_message_media
      DROP CONSTRAINT chat_message_media_duration_check,
      DROP CONSTRAINT chat_message_media_kind_check,
      DROP COLUMN duration_ms
  `.execute(db);
  await sql`
    ALTER TABLE chat_message_media
      ADD CONSTRAINT chat_message_media_kind_check CHECK (kind IN ('image'))
  `.execute(db);
  await sql`ALTER TABLE media DROP CONSTRAINT media_type_check`.execute(db);
  await sql`
    ALTER TABLE media ADD CONSTRAINT media_type_check
      CHECK (type IN ('image', 'video', 'signature'))
  `.execute(db);
}
