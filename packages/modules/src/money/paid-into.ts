// Where a method's money ends up (owner decision 2026-12-31): every QRIS code and card machine is
// paid into one of the store's bank accounts, which is a transfer method. Everything that shows or
// checks money goes by that account: the settings, the balances and the bank's statement.
// Platform-free: both apps and the server read it the same way.
import type { PaymentAccountRow } from './queries.js';

type Method = Pick<
  PaymentAccountRow,
  'id' | 'kind' | 'paidInto' | 'active' | 'central' | 'storeIds'
>;

/** A method that pays into a bank account instead of being one. */
export const paysInto = ({ kind }: Pick<PaymentAccountRow, 'kind'>): boolean => kind !== 'transfer';

export const banksOf = <T extends Pick<PaymentAccountRow, 'kind'>>(accounts: readonly T[]): T[] =>
  accounts.filter((row) => !paysInto(row));

/** The accounts still in use, which a QRIS or card machine can be paid into. */
export const openBanks = <T extends Pick<PaymentAccountRow, 'kind' | 'active'>>(
  accounts: readonly T[],
): T[] => banksOf(accounts).filter(({ active }) => active);

type Scope = Pick<PaymentAccountRow, 'central' | 'storeIds'>;

/** Whether every store that uses `method` uses `bank` too, so each can tell where it pays. */
export function reaches(bank: Scope, method: Scope): boolean {
  if (!method.central) return true;
  if (!bank.central) return false;
  return (
    bank.storeIds.length === 0 ||
    (method.storeIds.length > 0 && method.storeIds.every((id) => bank.storeIds.includes(id)))
  );
}

/** The accounts a method can be paid into: those in use at every store the method is. */
export const banksFor = <T extends Method>(accounts: readonly T[], method: Scope): T[] =>
  openBanks(accounts).filter((bank) => reaches(bank, method));

/**
 * The bank account a method's money ends up in: a bank account itself; for a QRIS or card machine
 * the one it names, or where nobody said, the only one there ever was, if it can pay into that. Null
 * when it cannot be told: with one switched off beside it, what the method took may be in either, so
 * `accounts` holds those too.
 */
export function bankOf<T extends Method>(method: Method, accounts: readonly T[]): T | null {
  if (!paysInto(method)) return accounts.find((row) => row.id === method.id) ?? null;
  if (method.paidInto !== undefined) {
    return banksOf(accounts).find((row) => row.id === method.paidInto) ?? null;
  }
  const [only, ...others] = banksOf(accounts);
  return only?.active === true && others.length === 0 && reaches(only, method) ? only : null;
}

/** The QRIS codes and card machines paid into `bank`, and those whose account nobody has said. */
export function paidInto<T extends Method>(
  bank: Pick<T, 'id'> | null,
  accounts: readonly T[],
): Readonly<Record<'qris' | 'cards' | 'unsaid', readonly T[]>> {
  const here = accounts.filter(
    (row) => paysInto(row) && bank !== null && bankOf(row, accounts)?.id === bank.id,
  );
  return {
    qris: here.filter(({ kind }) => kind === 'qris'),
    cards: here.filter(({ kind }) => kind === 'edc'),
    unsaid: accounts.filter((row) => bankOf(row, accounts) === null),
  };
}

/** The methods in use, by name, as a bank account says what is paid into it; null with none. */
export function namesOf(
  methods: readonly Pick<PaymentAccountRow, 'name' | 'active'>[],
): string | null {
  const named = methods.filter(({ active }) => active).map(({ name }) => name);
  return named.length === 0 ? null : named.join(', ');
}

export interface BankGroup<T> {
  /** Null for the methods whose bank account nobody has said yet. */
  readonly bank: T | null;
  /** The QRIS codes, then the card machines, paid into it. */
  readonly methods: readonly T[];
}

/** Every bank account with the methods paid into it, in the order given; first, those of none. */
export function bankGroups<T extends Method>(accounts: readonly T[]): readonly BankGroup<T>[] {
  const paying = accounts.filter(paysInto);
  const methodsOf = (bank: T | null): T[] => {
    const own = paying.filter((row) => (bankOf(row, accounts)?.id ?? null) === (bank?.id ?? null));
    return [
      ...own.filter(({ kind }) => kind === 'qris'),
      ...own.filter(({ kind }) => kind !== 'qris'),
    ];
  };
  const groups: BankGroup<T>[] = banksOf(accounts).map((bank) => ({
    bank,
    methods: methodsOf(bank),
  }));
  const loose = methodsOf(null);
  return loose.length === 0 ? groups : [{ bank: null, methods: loose }, ...groups];
}

/** What a counter takes money through: every method, but a bank account only where customers transfer to it. */
export const takenAtCounter = <T extends Pick<PaymentAccountRow, 'takesTransfers'>>(
  accounts: readonly T[],
): T[] => accounts.filter((row) => row.takesTransfers !== false);
