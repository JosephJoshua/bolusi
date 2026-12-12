// A customer's deposit ("Titipan") as the ledger holds it: one receivable document per customer
// per store (constants.ts `DEPOSIT_DOCUMENT_KIND`). A sale paid from it carries a line on that
// document, so money given back through "Titipan" goes to the deposit that paid.
import type { Kysely } from 'kysely';

import { DEPOSIT_DOCUMENT_KIND, SYSTEM_ACCOUNT } from './constants.js';
import type { MoneyDatabase } from './schema.js';

type Db = Pick<Kysely<MoneyDatabase>, 'selectFrom'>;

/** The customer whose deposit paid this document, as its lines say; null when none did. */
export async function depositThatPaid(
  db: Db,
  storeId: string,
  document: { readonly kind: string; readonly id: string },
): Promise<string | null> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select('l.documentId')
    .where('e.storeId', '=', storeId)
    .where('e.kind', '=', 'payment_received')
    .where('e.account', '=', SYSTEM_ACCOUNT.customerDeposits)
    .where('e.documentKind', '=', document.kind)
    .where('e.documentId', '=', document.id)
    .where('l.documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .orderBy('e.createdAt')
    .executeTakeFirst();
  return row?.documentId ?? null;
}
