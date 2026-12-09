// Purchasing's say over money paid to a Gudang (money payouts.ts): as a supplier payment's, the
// owner's decision, from a drawer, a store bank account or the owner's own money.
import { SYSTEM_ACCOUNT } from '../../money/constants.js';
import type { MoneyPayoutSource } from '../../money/payouts.js';
import { PURCHASING_PERMISSION } from '../constants.js';

export const gudangPaymentPayout: MoneyPayoutSource = {
  permission: PURCHASING_PERMISSION.paySuppliers,
  voidPermission: PURCHASING_PERMISSION.paySuppliers,
  otherAccounts: { [SYSTEM_ACCOUNT.ownerCapital]: null },
  // Only the owners read the payment, so what they paid from a bank stays off store devices too.
  ownerBook: true,
};
