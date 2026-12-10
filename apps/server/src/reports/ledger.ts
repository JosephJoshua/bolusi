// The ledger Pembukuan reads: Kas's lines and the owners' book's (bank and own-money payouts kept
// off store devices, money/payout-book.ts), which move the same accounts.
import type { TenantDb } from '@bolusi/db-server';

const COLUMNS = ['storeId', 'entryId', 'account', 'at', 'debit', 'credit'] as const;

/** Every ledger line, both books, as one table `l`. */
export function ledgerLines(db: TenantDb) {
  return db
    .selectFrom('moneyLines')
    .select(COLUMNS)
    .unionAll(db.selectFrom('moneyOwnerLines').select(COLUMNS))
    .as('l');
}
