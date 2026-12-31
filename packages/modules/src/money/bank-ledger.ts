// A bank account by the books, to set beside its statement: what it should hold with the QRIS and
// card machines paid into it, and what each record moved in or out of it. Read from the ledger lines of both books, so
// nothing that touches the account can be left out.
import type { ReadonlyProjectionDb } from '@bolusi/core';
import { sql } from 'kysely';

import type { StatementLedger } from '@bolusi/schemas';

import { BANK_MOVE_KINDS } from './bank-moves.js';
import { paymentAccountRef } from './constants.js';
import type { StatementAsk } from './statement-claims.js';
import type { MoneyDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<MoneyDatabase>;
const BOOKS = ['moneyLines', 'moneyOwnerLines'] as const;

/** What each of `refs` holds by both books of these stores before `before`, but for `except`. */
export async function heldIn(
  db: Db,
  storeIds: readonly string[],
  refs: readonly string[],
  before: number,
  except: readonly string[] = [],
): Promise<ReadonlyMap<string, number>> {
  const held = new Map<string, number>();
  if (refs.length === 0 || storeIds.length === 0) return held;
  for (const book of BOOKS) {
    const rows = await db
      .selectFrom(book)
      .select(['account', sql<string | number>`SUM(debit) - SUM(credit)`.as('held')])
      .where('storeId', 'in', [...storeIds])
      .where('account', 'in', [...refs])
      .where('at', '<', before)
      .$if(except.length > 0, (query) => query.where('entryId', 'not in', [...except]))
      .groupBy('account')
      .execute();
    for (const row of rows) held.set(row.account, (held.get(row.account) ?? 0) + Number(row.held));
  }
  return held;
}

interface Opening {
  readonly id: string;
  readonly account: string;
  readonly amount: number;
  readonly voided: boolean;
}

/** The balances bank accounts of these stores started with, cancelled ones too. */
async function openings(db: Db, storeIds: readonly string[]): Promise<readonly Opening[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyOwnerEntries')
    .select(['id', 'account', 'amount', 'voidedAt'])
    .where('storeId', 'in', [...storeIds])
    .where('kind', '=', 'opening_balance')
    .execute();
  return rows.map(({ id, account, amount, voidedAt }) => ({
    id,
    account,
    amount: Number(amount),
    voided: voidedAt !== null,
  }));
}

/** The bank accounts of these stores whose balance at the start is recorded. */
export async function startedAccounts(
  db: Db,
  storeIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const rows = await openings(db, storeIds);
  return new Set(rows.filter(({ voided }) => !voided).map(({ account }) => account));
}

/**
 * When these stores' first money record was written, whatever earlier day it names; null before one.
 * Of the owners' book only money moved through a bank: its guided entries set up what was before.
 */
async function firstRecord(db: Db, storeIds: readonly string[]): Promise<number | null> {
  const shared = await db
    .selectFrom('moneyEntries')
    .select((eb) => eb.fn.min(eb.fn.coalesce('recordedAt', 'createdAt')).as('first'))
    .where('storeId', 'in', [...storeIds])
    .executeTakeFirst();
  const owners = await db
    .selectFrom('moneyOwnerEntries')
    .select((eb) => eb.fn.min(eb.fn.coalesce('recordedAt', 'createdAt')).as('first'))
    .where('storeId', 'in', [...storeIds])
    .where('kind', 'in', [...BANK_MOVE_KINDS])
    .executeTakeFirst();
  const firsts = [shared, owners].flatMap((row) => (row?.first == null ? [] : [Number(row.first)]));
  return firsts.length === 0 ? null : Math.min(...firsts);
}

export async function bankLedger(
  db: Db,
  storeIds: readonly string[],
  { bankId, qrisIds, cardIds, from, before }: StatementAsk,
): Promise<StatementLedger> {
  const bank = paymentAccountRef(bankId);
  const cards = cardIds.map(paymentAccountRef);
  const refs = [bank, ...qrisIds.map(paymentAccountRef), ...cards];
  // The balance at the start stood before every line, whatever day it was recorded on.
  const starts = (await openings(db, storeIds)).filter(({ account }) => account === bank);
  const startIds = starts.map(({ id }) => id);
  const moved = {
    bank: new Map<string, Move>(),
    qris: new Map<string, Move>(),
    cards: new Map<string, Move>(),
  };
  for (const book of BOOKS) {
    const rows = await db
      .selectFrom(book)
      .select(['entryId', 'account', 'debit', 'credit', 'at'])
      .where('storeId', 'in', [...storeIds])
      .where('account', 'in', refs)
      .where('at', '>=', from)
      .where('at', '<', before)
      .$if(startIds.length > 0, (query) => query.where('entryId', 'not in', startIds))
      .execute();
    for (const row of rows) {
      const into =
        row.account === bank ? moved.bank : cards.includes(row.account) ? moved.cards : moved.qris;
      const was = into.get(row.entryId);
      into.set(row.entryId, {
        at: Math.min(was?.at ?? Number(row.at), Number(row.at)),
        amount: (was?.amount ?? 0) + Number(row.debit) - Number(row.credit),
      });
    }
  }
  const held = await heldIn(db, storeIds, refs, before, startIds);
  const standing = starts.filter(({ voided }) => !voided);
  return {
    started: standing.length > 0,
    since: await firstRecord(db, storeIds),
    balance: [...held.values(), ...standing.map(({ amount }) => amount)].reduce(
      (sum, amount) => sum + amount,
      0,
    ),
    bank: movesOf(moved.bank),
    qris: movesOf(moved.qris),
    cards: movesOf(moved.cards),
  };
}

interface Move {
  readonly at: number;
  readonly amount: number;
}

/** A record cancelled in the same days moved nothing. */
const movesOf = (moves: ReadonlyMap<string, Move>): StatementLedger['bank'] =>
  [...moves].filter(([, { amount }]) => amount !== 0).map(([id, move]) => ({ id, ...move }));
