// Searching every chat message ever sent (docs/product-scope.md "Internal chat"). Each message
// keeps what it can be found by in one column: its words, the name of a file it carries, and the
// number or name of a record it carries as a card, in lowercase letters and digits. A trigram
// index over it finds a word typed with a slip, or a part of a number, without reading the table.
import { sql, type Kysely } from 'kysely';

/** What a message is found by, as the server also writes it when one is sent or changed. */
const CHAT_SEARCH_TEXT = sql`
  trim(regexp_replace(lower(
    m.body
    || ' ' || coalesce((
      SELECT string_agg(a.name, ' ') FROM chat_message_media a WHERE a.message_id = m.id
    ), '')
    || ' ' || coalesce((SELECT t.ticket_number FROM repair_tickets t WHERE t.id = m.card_id), '')
    || ' ' || coalesce((SELECT i.name FROM inventory_items i WHERE i.id = m.card_id), '')
  ), '[^a-z0-9]+', ' ', 'g'))
`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`.execute(db);
  await sql`ALTER TABLE chat_messages ADD COLUMN search_text text NOT NULL DEFAULT ''`.execute(db);
  await sql`
    UPDATE chat_messages m SET search_text = ${CHAT_SEARCH_TEXT}
    WHERE m.deleted_at IS NULL AND m.event IS NULL
  `.execute(db);
  await sql`
    CREATE INDEX idx_chat_messages_search ON chat_messages USING gin (search_text gin_trgm_ops)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_chat_messages_search`.execute(db);
  await sql`ALTER TABLE chat_messages DROP COLUMN search_text`.execute(db);
  await sql`DROP EXTENSION pg_trgm`.execute(db);
}
