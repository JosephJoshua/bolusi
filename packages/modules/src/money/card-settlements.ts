// "Settlement EDC": at closing the counter settles each card machine and records the total its slip
// prints, with a photo. A settlement covers the machine's card payments since the settlement before
// it, so an owner checks one total a day against the statement, and looks at single payments only
// where the slip and Bolusi differ (product-scope.md, "Repair payments").
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zUuid, type MediaRef } from '@bolusi/schemas';

import {
  openWindow,
  settlementWindows,
  standingSettlements,
  windowEntries,
  windowTotals,
  type CardTotals,
  type StandingSettlement,
} from './card-windows.js';
import { MONEY_PERMISSION, paymentAccountRef } from './constants.js';
import {
  entryRows,
  receiptOf,
  paymentAccountsHandler,
  type MoneyEntryRow,
  type PaymentAccountRow,
} from './queries.js';
import type { MoneyDatabase } from './schema.js';

type Qctx = QueryContext<MoneyDatabase>;

async function cardAccounts(qctx: Qctx): Promise<readonly PaymentAccountRow[]> {
  const { rows } = await paymentAccountsHandler({ includeInactive: true, everyStore: false }, qctx);
  return rows.filter((row) => row.kind === 'edc');
}

// ── cardMachines (what the counter settles at closing) ─────────────────────────────────────────

/** A machine's last settlement, as the counter who may still put it right sees it. */
export interface LastSettlement {
  readonly entryId: string;
  readonly amount: number;
  readonly settledAt: number;
  /** Whether the slip and Bolusi say the same. By how much they differ is the owner's to see. */
  readonly agrees: boolean;
  readonly receipt: MediaRef | null;
  /** This person recorded it and no owner answered for it: they may put the slip right. */
  readonly fixable: boolean;
}

export interface CardMachineRow {
  readonly account: string;
  readonly name: string;
  /** Card payments taken since its last settlement. Never their sum: the slip is read unaided. */
  readonly waiting: number;
  readonly last: LastSettlement | null;
}

const noInput = z.object({}).strict();

async function lastSettlement(
  qctx: Qctx,
  store: string,
  settlements: readonly StandingSettlement[],
  account: string,
): Promise<LastSettlement | null> {
  const last = settlementWindows(settlements.filter((row) => row.account === account)).at(-1);
  if (last === undefined) return null;
  const { expected } = await windowTotals(qctx.db, store, last.window);
  const { id, amount, createdAt, createdBy, checkedOutcome, receiptJson } = last.row;
  return {
    entryId: id,
    amount,
    settledAt: createdAt,
    agrees: amount === expected,
    receipt: receiptOf(receiptJson),
    fixable: checkedOutcome === null && createdBy === qctx.userId,
  };
}

async function cardMachinesHandler(
  _input: z.output<typeof noInput>,
  qctx: Qctx,
): Promise<QueryPage<CardMachineRow>> {
  const store = qctx.storeId ?? '';
  const settlements = await standingSettlements(qctx.db, store);
  const rows: CardMachineRow[] = [];
  for (const account of await cardAccounts(qctx)) {
    const window = openWindow(settlements, paymentAccountRef(account.id));
    const { payments } = await windowTotals(qctx.db, store, window);
    // One switched off is settled a last time while payments wait on it.
    if (!account.active && payments === 0) continue;
    rows.push({
      account: window.account,
      name: account.name,
      waiting: payments,
      last: await lastSettlement(qctx, store, settlements, window.account),
    });
  }
  return { rows, nextCursor: null };
}

export const cardMachinesQuery = {
  name: 'cardMachines',
  permission: MONEY_PERMISSION.countCash,
  input: noInput,
  handler: cardMachinesHandler,
} as const;

// ── cardSettlements (what an owner checks) ─────────────────────────────────────────────────────

export interface CardSettlementRow {
  readonly account: string;
  readonly name: string;
  /** The settlement; null for what the machine took since its last one. */
  readonly entry: MoneyEntryRow | null;
  readonly totals: CardTotals;
  /** The slip less what Bolusi has: 0 when they agree, null while not settled. */
  readonly difference: number | null;
}

export const cardSettlementsInput = z
  .object({
    /** Also those matched since then (ms), to look over again. */
    matchedSince: z.number().int().nonnegative().optional(),
  })
  .strict();

async function cardSettlementsHandler(
  input: z.output<typeof cardSettlementsInput>,
  qctx: Qctx,
): Promise<QueryPage<CardSettlementRow>> {
  const store = qctx.storeId ?? '';
  const settlements = await standingSettlements(qctx.db, store);
  const names = new Map(
    (await cardAccounts(qctx)).map((row) => [paymentAccountRef(row.id), row.name] as const),
  );
  const listed = settlementWindows(settlements).filter(
    ({ row }) =>
      row.checkedOutcome !== 'matched' ||
      (input.matchedSince !== undefined && Number(row.checkedAt) >= input.matchedSince),
  );
  const entries = new Map<string, MoneyEntryRow>();
  // In chunks: SQLite caps how many values one statement binds.
  for (let at = 0; at < listed.length; at += 400) {
    const stored = await qctx.db
      .selectFrom('moneyEntries')
      .selectAll()
      .where(
        'id',
        'in',
        listed.slice(at, at + 400).map(({ row }) => row.id),
      )
      .execute();
    for (const row of await entryRows(qctx, stored)) entries.set(row.id, row);
  }
  const rows: CardSettlementRow[] = [];
  for (const { row, window } of listed) {
    const entry = entries.get(row.id);
    if (entry === undefined) continue;
    const totals = await windowTotals(qctx.db, store, window);
    rows.push({
      account: window.account,
      name: names.get(window.account) ?? '',
      entry,
      totals,
      difference: entry.amount - totals.expected,
    });
  }
  for (const [account, name] of names) {
    const totals = await windowTotals(qctx.db, store, openWindow(settlements, account));
    if (totals.since !== null) rows.push({ account, name, entry: null, totals, difference: null });
  }
  return { rows, nextCursor: null };
}

export const cardSettlementsQuery = {
  name: 'cardSettlements',
  permission: MONEY_PERMISSION.checkPayments,
  input: cardSettlementsInput,
  handler: cardSettlementsHandler,
} as const;

// ── cardPayments (the payments one settlement covers) ──────────────────────────────────────────

export const cardPaymentsInput = z
  .object({ account: z.string(), settlementId: zUuid.nullable() })
  .strict();

async function cardPaymentsHandler(
  { account, settlementId }: z.output<typeof cardPaymentsInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyEntryRow>> {
  const store = qctx.storeId ?? '';
  const settlements = await standingSettlements(qctx.db, store);
  const window =
    settlementId === null
      ? openWindow(settlements, account)
      : settlementWindows(settlements).find(({ row }) => row.id === settlementId)?.window;
  if (window === undefined || window.account !== account) return { rows: [], nextCursor: null };
  const rows = await windowEntries(qctx.db, store, window)
    .selectAll()
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return { rows: await entryRows(qctx, rows), nextCursor: null };
}

export const cardPaymentsQuery = {
  name: 'cardPayments',
  permission: MONEY_PERMISSION.checkPayments,
  input: cardPaymentsInput,
  handler: cardPaymentsHandler,
} as const;
