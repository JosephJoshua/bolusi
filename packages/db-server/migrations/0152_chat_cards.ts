// A record sent as a card in the staff chat (docs/product-scope.md "Internal chat"): a message
// may name one record by its kind and id. What a reader sees of it is read when the message is
// sent to them, so nothing about the record is copied here.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_messages
      ADD COLUMN card_kind text,
      ADD COLUMN card_id uuid,
      ADD CONSTRAINT chat_messages_card_kind_check
        CHECK (card_kind IN ('repair.ticket', 'inventory.item')),
      ADD CONSTRAINT chat_messages_card_check
        CHECK ((card_kind IS NULL) = (card_id IS NULL))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_messages
      DROP CONSTRAINT chat_messages_card_check,
      DROP CONSTRAINT chat_messages_card_kind_check,
      DROP COLUMN card_id,
      DROP COLUMN card_kind
  `.execute(db);
}
