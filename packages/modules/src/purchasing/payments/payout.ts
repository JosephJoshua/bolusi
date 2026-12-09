// Purchasing's say over money paid to a supplier (money payouts.ts): who may pay it and from which
// accounts. The ledger's side is recorded first, and the supplier payment's rule requires it.
import { SYSTEM_ACCOUNT } from '../../money/constants.js';
import type { MoneyPayoutSource } from '../../money/payouts.js';
import { OWNER_FUNDS, PURCHASING_PERMISSION } from '../constants.js';

/** The ledger account a payment's source pays from: the owner's own money is their capital. */
export function payoutAccountOf(source: string): string {
  return source === OWNER_FUNDS ? SYSTEM_ACCOUNT.ownerCapital : source;
}

export const supplierPaymentPayout: MoneyPayoutSource = {
  // Paying a supplier is the owner's decision, on the ledger's side as on the payment: it is
  // recorded first and alone, so nobody else takes money out as a supplier payment.
  permission: PURCHASING_PERMISSION.paySuppliers,
  voidPermission: PURCHASING_PERMISSION.paySuppliers,
  otherAccounts: { [SYSTEM_ACCOUNT.ownerCapital]: null },
  // Only the owners read the payment, so what they paid from a bank stays off store devices too.
  ownerBook: true,
};
