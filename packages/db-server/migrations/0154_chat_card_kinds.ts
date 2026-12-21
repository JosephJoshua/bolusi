// More records a chat message may carry as a card (docs/product-scope.md "Internal chat"): a
// customer, a sale, a supplier's bill and a Kiriman, beside a servisan and an item.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_messages
      DROP CONSTRAINT chat_messages_card_kind_check,
      ADD CONSTRAINT chat_messages_card_kind_check CHECK (card_kind IN (
        'repair.ticket', 'inventory.item', 'repair.customer', 'sales.sale', 'purchasing.bill',
        'inventory.transfer'
      ))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE chat_messages SET card_kind = NULL, card_id = NULL
    WHERE card_kind NOT IN ('repair.ticket', 'inventory.item')
  `.execute(db);
  await sql`
    ALTER TABLE chat_messages
      DROP CONSTRAINT chat_messages_card_kind_check,
      ADD CONSTRAINT chat_messages_card_kind_check
        CHECK (card_kind IN ('repair.ticket', 'inventory.item'))
  `.execute(db);
}
