// What a store recorded into a bank account and the QRIS paid into it, to hold against that
// account's statement (statement-match.ts). A device reads its own store's this way, and the server
// the other stores' of an account they share, so both count the same records.
import type { ModulePort } from '@bolusi/core';

import { OWNER_MONEY_KIND } from './bank-moves.js';
import { MONEY_PERMISSION, PAYOUT_DIRECTION, paymentAccountRef } from './constants.js';
import { isPayout } from './kas.js';
import type { MoneyModule } from './manifest.js';
import type { MoneyEntryRow } from './queries.js';
import type { Claim } from './statement-match.js';

const PAGE = 500;

type Page = { readonly rows: readonly MoneyEntryRow[]; readonly nextCursor: string | null };

export type StatementReads = Pick<ModulePort<MoneyModule>, 'query' | 'hasPermission'>;

export interface StatementAsk {
  readonly bankId: string;
  readonly qrisIds: readonly string[];
  readonly cardIds: readonly string[];
  readonly from: number;
  readonly before: number;
}

export interface StoreMoneyIn {
  /** The payments and deposits someone ticks off, by account. */
  readonly checks: ReadonlyMap<string, readonly MoneyEntryRow[]>;
  /** Money into the bank account nobody ticks off: its line is no customer's. */
  readonly others: readonly Claim[];
  /** Payments through its card machines, for whoever may read Kas. */
  readonly cards: readonly Claim[];
}

/** Every row of a paged read. */
async function allRows(
  read: (page: { readonly limit: number; readonly cursor?: string }) => Promise<Page>,
): Promise<MoneyEntryRow[]> {
  const rows: MoneyEntryRow[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await read({ limit: PAGE, ...(cursor === null ? {} : { cursor }) });
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

const otherMoneyIn = (row: MoneyEntryRow, ref: string): boolean =>
  row.voidedAt === null &&
  !row.amountHidden &&
  (row.toAccount === ref ||
    (row.kind === 'cash_moved' &&
      (row.subKind === 'income' || row.subKind === 'float') &&
      row.drawer === ref) ||
    ((row.kind as string) === OWNER_MONEY_KIND.float && row.account === ref) ||
    (isPayout(row.kind) && row.account === ref && PAYOUT_DIRECTION[row.kind] === 'in'));

export const claimOf = ({
  id,
  createdAt,
  amount,
}: Pick<MoneyEntryRow, 'id' | 'createdAt' | 'amount'>): Claim => ({ id, at: createdAt, amount });

export async function storeMoneyIn(
  money: StatementReads,
  { bankId, qrisIds, cardIds, from, before }: StatementAsk,
): Promise<StoreMoneyIn> {
  const rows = await allRows((page) =>
    money.query('paymentChecks', { between: { from, before }, ...page }),
  );
  const ref = paymentAccountRef(bankId);
  const machines = new Set(cardIds.map(paymentAccountRef));
  const entries = money.hasPermission(MONEY_PERMISSION.read)
    ? await allRows((page) => money.query('moneyEntries', { from, to: before, ...page }))
    : [];
  const loans = money.hasPermission(MONEY_PERMISSION.recordAccountMoney)
    ? (await money.query('bookEntries', {})).rows.filter(
        (row) =>
          row.kind === 'loan_received' &&
          row.account === ref &&
          row.voidedAt === null &&
          row.createdAt >= from &&
          row.createdAt < before,
      )
    : [];
  return {
    checks: new Map(
      [bankId, ...qrisIds].map((id) => [
        id,
        rows.filter((row) => row.account === paymentAccountRef(id)),
      ]),
    ),
    others: [...entries.filter((row) => otherMoneyIn(row, ref)), ...loans].map(claimOf),
    cards: entries
      .filter(
        (row) =>
          row.kind === 'payment_received' &&
          row.voidedAt === null &&
          !row.amountHidden &&
          row.account !== null &&
          machines.has(row.account),
      )
      .map(claimOf),
  };
}
