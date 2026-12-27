// The bank account behind a transfer method on screen: its part of the method's form, and the
// store's accounts read for a bill or a quote (bank-account.ts says how they are written).
import { useState } from 'react';

import { payableTo } from './bank-account.js';
import { BANK_NUMBER, MONEY_PERMISSION, type PaymentAccountKind } from './constants.js';
import { tm } from './i18n.js';
import type { BankAccount } from './operations.js';
import type { PaymentAccountRow } from './queries.js';
import { useMoneyQuery, type MoneyRuntime } from './runtime.js';

export interface BankForm {
  /** Only a transfer has an account a customer pays into themselves. */
  readonly shown: boolean;
  readonly bank: string;
  readonly setBank: (text: string) => void;
  readonly number: string;
  readonly setNumber: (text: string) => void;
  readonly holder: string;
  readonly setHolder: (text: string) => void;
  readonly bankError: string | undefined;
  readonly numberError: string | undefined;
  readonly holderError: string | undefined;
  readonly dirty: boolean;
  /** All three, or none of them. */
  readonly valid: boolean;
  /** What to save: null for none. */
  readonly value: BankAccount | null;
}

export function useBankForm(
  account: PaymentAccountRow | undefined,
  kind: PaymentAccountKind,
  tried: boolean,
): BankForm {
  const saved = account?.bank;
  const [bank, setBank] = useState(saved?.bank ?? '');
  const [typedNumber, setNumber] = useState(saved?.number ?? '');
  const [holder, setHolder] = useState(saved?.holder ?? '');
  const shown = kind === 'transfer';
  // Copied off a bank card or an app, it comes with spaces, dots or dashes.
  const number = typedNumber.replace(/[\s.-]/g, '');
  const none = bank.trim() === '' && number === '' && holder.trim() === '';
  const numberOk = BANK_NUMBER.test(number);
  const complete = bank.trim() !== '' && numberOk && holder.trim() !== '';
  const value = complete ? { bank: bank.trim(), number, holder: holder.trim() } : null;
  const asks = tried && shown && !none;
  return {
    shown,
    bank,
    setBank,
    number: typedNumber,
    setNumber: (text) => setNumber(text.replace(/[^\d\s.-]/g, '')),
    holder,
    setHolder,
    bankError: asks && bank.trim() === '' ? tm('money.bank.bankRequired') : undefined,
    numberError: asks && !numberOk ? tm('money.bank.numberInvalid') : undefined,
    holderError: asks && holder.trim() === '' ? tm('money.bank.holderRequired') : undefined,
    dirty:
      shown &&
      (bank.trim() !== (saved?.bank ?? '') ||
        number !== (saved?.number ?? '') ||
        holder.trim() !== (saved?.holder ?? '')),
    valid: !shown || none || complete,
    value,
  };
}

/** `payableTo` of this store; none for someone who takes no payments. */
export async function readBankAccounts(
  rt: Pick<MoneyRuntime, 'hasPermission' | 'query'>,
): Promise<readonly BankAccount[]> {
  if (!rt.hasPermission(MONEY_PERMISSION.receive)) return [];
  return payableTo((await rt.query('paymentAccounts', {})).rows);
}

/** The same, kept live; none while they are read. */
export function useBankAccounts(): readonly BankAccount[] {
  const accounts = useMoneyQuery(readBankAccounts, 'bankAccounts');
  return accounts.status === 'ready' ? accounts.data : [];
}
