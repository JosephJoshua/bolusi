// The bank account behind a transfer method, as a customer's bill, invoice or quote says it.
import { tm } from './i18n.js';
import type { BankAccount } from './operations.js';
import { takenAtCounter } from './paid-into.js';
import type { PaymentAccountRow } from './queries.js';

/** "BCA 1234567890 a.n. Bolusi Cell": one account a customer can pay into. */
export function bankAccountText({ bank, number, holder }: BankAccount): string {
  return tm('money.bank.line', { bank, number, holder });
}

/** The accounts this store's customers can transfer to, as its papers and messages list them. */
export function payableTo(accounts: readonly PaymentAccountRow[]): readonly BankAccount[] {
  return takenAtCounter(accounts).flatMap(({ active, bank }) =>
    active && bank !== undefined ? [bank] : [],
  );
}
