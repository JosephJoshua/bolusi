// The `money` queries. Every read is constrained to the caller's store; central accounts are read
// only when this store uses them. Postgres hands `bigint` columns back as strings, hence `Number`.
import { expressionBuilder, sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { z } from 'zod';

import {
  decodeCursor,
  fetchKeysetPage,
  keysetPredicate,
  type QueryContext,
  type QueryPage,
} from '@bolusi/core';
import { storeDayBounds, zMediaRef, zMsEpoch, zUuid, type MediaRef } from '@bolusi/schemas';

import {
  lockedSettlements,
  matchedAs,
  standingSettlements,
  type MatchedAs,
} from './card-windows.js';
import { heldIn, startedAccounts } from './bank-ledger.js';
import { BOOK_KINDS } from './books.js';
import type { MoneyCategory } from './categories.js';
import type { CostMonths } from './cost-months.js';
import {
  BANK_FEE_KIND,
  CASH_ACCOUNT,
  DEPOSIT_SETTLING_KINDS,
  CATEGORY_KINDS,
  DRAWER_KIND,
  MONEY_PERMISSION,
  PAYOUT_KINDS,
  DEPOSIT_DOCUMENT_KIND,
  SYSTEM_ACCOUNT,
  type CashEntryKind,
  type CountShift,
  type EntryKind,
  drawerRef,
  paymentAccountIdOf,
  paymentAccountRef,
  type PaymentAccountKind,
  type PaymentCheckOutcome,
  type PaymentProvider,
} from './constants.js';
import { asReaderMaySee, seesExpected } from './kas.js';
import type { MoneyDocumentSources } from './documents.js';
import type { MoneyPayoutSources } from './payouts.js';
import {
  accountVisibleTo,
  cashMoveDrawers,
  cashMoveLock,
  costLimit,
  costsTaken,
  isStoreDrawer,
  centralStoreIds,
  countShrankUnsettled,
  countsExpected,
  drawerUntouched,
  openingParts,
  openingToSettle,
  otherPaymentsOf,
  otherRefundsOf,
  paymentAwaitsOwner,
  type PaymentAwaiting,
  drawerSince,
  drawerTotal,
  documentBalance,
  drawerOpenTo,
  drawerRoles,
  paymentVoidLock,
  savedCategories,
  settledCountsThrough,
  settledDeposits,
  voidCounted,
  depositHeld,
  depositLeft,
} from './rules.js';
import { zAccountRef, type BankAccount } from './operations.js';
import type { MoneyDatabase } from './schema.js';
import { aiDraftedIds } from '../shared/ai-drafted.js';
import { customerRecords, underKept } from '../shared/same-customer.js';
import { userNames } from '../shared/user-names.js';

type Qctx = QueryContext<MoneyDatabase>;

function storeOf(qctx: Qctx): string {
  return qctx.storeId ?? '';
}

// ── paymentAccounts (what the counter can take money through) ─────────────────────────────────

export interface PaymentAccountRow {
  readonly id: string;
  readonly kind: PaymentAccountKind;
  readonly name: string;
  readonly active: boolean;
  /** True for an account shared by the franchise's stores. */
  readonly central: boolean;
  /** Central accounts: the stores that use it, empty for every store. */
  readonly storeIds: readonly string[];
  /** Transfer methods: the bank account a customer pays into; absent while not filled in. */
  readonly bank?: BankAccount | undefined;
  /** QRIS and card machines: the bank account (a transfer method) it pays into; absent while unknown. */
  readonly paidInto?: string | undefined;
  /** False for a bank account customers do not transfer to themselves; absent for every other. */
  readonly takesTransfers?: false | undefined;
}

export const paymentAccountsInput = z
  .object({
    /** Settings list inactive accounts too; the payment step does not. */
    includeInactive: z.boolean().default(false),
    /**
     * The business owner's Settings: central methods given to other stores too, so they can give
     * one back to this store. Ignored for anyone who cannot change central methods.
     */
    everyStore: z.boolean().default(false),
  })
  .strict();

export async function paymentAccountsHandler(
  input: z.output<typeof paymentAccountsInput>,
  qctx: Qctx,
): Promise<QueryPage<PaymentAccountRow>> {
  const store = storeOf(qctx);
  const everyStore = input.everyStore && qctx.hasPermission(MONEY_PERMISSION.manageCentralAccounts);
  let query = qctx.db
    .selectFrom('moneyAccounts')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where((eb) => eb.or([eb('storeId', '=', store), eb('storeId', 'is', null)]));
  if (!input.includeInactive) query = query.where('active', '=', 1);
  // Drawers are cash, read through `drawers`; this lists the other ways money comes in.
  query = query.where('kind', '!=', DRAWER_KIND);
  const rows = await query.orderBy('name').orderBy('id').execute();
  const accounts = rows
    .map((row) => ({
      id: row.id,
      kind: row.kind as PaymentAccountKind,
      name: row.name,
      active: Number(row.active) === 1,
      central: row.storeId === null,
      storeIds: row.storeId === null ? centralStoreIds(row.storeIdsJson) : [],
      ...(row.bankJson === null ? {} : { bank: JSON.parse(row.bankJson) as BankAccount }),
      ...(row.paidInto === null ? {} : { paidInto: row.paidInto }),
      ...(Number(row.takesTransfers) === 0 ? { takesTransfers: false as const } : {}),
    }))
    // Own accounts are this store's by the query; central ones only where they are shared.
    .filter(
      (account) =>
        !account.central || everyStore || accountVisibleTo({ ...account, storeId: null }, store),
    );
  return { rows: accounts, nextCursor: null };
}

/** The methods every store has, by the names a counter reads, in either language. */
const BUILT_IN_METHODS = ['Tunai', 'Cash', 'Titipan', 'Deposit'];

/**
 * Another method on offer in a same store that a cashier cannot tell apart from this one by its
 * name; undefined when none is. `methods` are those of the stores it is offered in.
 */
export function methodNamed(
  methods: readonly PaymentAccountRow[],
  method: Pick<PaymentAccountRow, 'name' | 'central' | 'storeIds'> & {
    /** Absent for one not saved yet. */
    readonly id: string | undefined;
  },
): Pick<PaymentAccountRow, 'name'> | undefined {
  const key = (name: string): string => name.replace(/\s+/g, '').toLowerCase();
  const { storeIds } = method;
  // The counter already picks between these two everywhere ("Tunai", "Titipan").
  const builtIn = BUILT_IN_METHODS.find((name) => key(name) === key(method.name));
  if (builtIn !== undefined) return { name: builtIn };
  return methods.find(
    (row) =>
      row.active &&
      row.id !== method.id &&
      key(row.name) === key(method.name) &&
      (!method.central ||
        storeIds.length === 0 ||
        (row.central &&
          (row.storeIds.length === 0 || row.storeIds.some((id) => storeIds.includes(id))))),
  );
}

export const paymentAccountsQuery = {
  name: 'paymentAccounts',
  permission: MONEY_PERMISSION.receive,
  input: paymentAccountsInput,
  handler: paymentAccountsHandler,
} as const;

// ── what a document's customer has paid, for other modules' lists ─────────────────────────────

/**
 * What the customer of each listed document has paid, less what went back: a correlated subquery
 * for a module's own list (a servisan's DP on the board). `documentId` is the outer query's
 * column holding the document's id, and `storeId` the column holding its store.
 */
export function paidOnDocumentSql(documentKind: string, documentId: string, storeId: string) {
  return documentEntries(documentKind, documentId, storeId)
    .where((eb) =>
      eb.or([
        eb('me.kind', '=', 'refund_paid'),
        eb.and([eb('me.kind', '=', 'payment_received'), eb('me.voidedAt', 'is', null)]),
      ]),
    )
    .select(
      sql<
        number | string | null
      >`SUM(CASE WHEN me.kind = 'refund_paid' THEN -me.amount ELSE me.amount END)`.as('total'),
    );
}

/** What was taken off each listed document's charges (an owner lowering a bill), as above. */
export function reducedOnDocumentSql(documentKind: string, documentId: string, storeId: string) {
  return documentEntries(documentKind, documentId, storeId)
    .where('me.kind', '=', 'charge_reduced')
    .select(sql<number | string | null>`SUM(me.amount)`.as('total'));
}

/**
 * The money entries of the outer query's document: built, not written as raw SQL, so the query
 * runtime sees the table it reads (core query/reads-here.ts).
 */
function documentEntries(documentKind: string, documentId: string, storeId: string) {
  return expressionBuilder<MoneyDatabase, never>()
    .selectFrom('moneyEntries as me')
    .where('me.documentKind', '=', documentKind)
    .where('me.documentId', '=', sql.ref<string>(documentId))
    .where('me.storeId', '=', sql.ref<string>(storeId));
}

// ── documentMoney (one document's charges, payments and refunds) ───────────────────────────────

export interface MoneyEntryRow {
  readonly id: string;
  readonly kind: EntryKind;
  readonly account: string | null;
  /** 0 where `amountHidden`. */
  readonly amount: number;
  /**
   * A month's pay read by someone who may not see what one person was paid (`readsAmount`, money
   * payouts.ts), or a settled difference read by someone who counts blind: `amount` is 0, and Kas
   * names the record without one. Never set on a sum the drawer's figure needs: those are read from
   * the ledger's lines.
   */
  readonly amountHidden: boolean;
  readonly subKind: CashEntryKind | null;
  readonly reference: string | null;
  readonly reason: string | null;
  readonly tendered: number | null;
  readonly documentKind: string | null;
  readonly documentId: string | null;
  readonly documentLabel: string | null;
  /** The bank account a move between accounts went to (bank-moves.ts); null for every other record. */
  readonly toAccount: string | null;
  /** The drawer a cash move, count or settlement is about; null for every other record. */
  readonly drawer: string | null;
  /** A cost's or other income's category; null for "Lainnya" and every other record. */
  readonly category: string | null;
  /** The months a store cost pays for, when several; null for every other record. */
  readonly months: CostMonths | null;
  /** Repair supplies: the technician who took the cash, by name where known; else null. */
  readonly takenBy: string | null;
  readonly takenByName: string | null;
  /** A store cost's receipt photo; null for everything else, and for costs before it was asked. */
  readonly receipt: MediaRef | null;
  /** A cash count counted blind and again: the first figure checked; null for everything else. */
  readonly firstCounted: number | null;
  /** A cash count saved after a blind check: the count saved at that check; null otherwise. */
  readonly checkedCount: string | null;
  /** A cash count: what it did to the drawer (drawer-shift.ts); null for any other record. */
  readonly countShift: CountShift | null;
  /**
   * A cash count's difference from what the drawer should have held (short below zero). Only for
   * whoever sees the drawer's figure (`seesExpected`); absent for everyone else and other records.
   */
  readonly countDifference?: number;
  /** How much of that difference the drawer already held before Bolusi; absent with it. */
  readonly countOpening?: number;
  /**
   * A settled difference that is the drawer's opening money, all of it (`whole`) or this much;
   * null for every other record.
   */
  readonly opening?: { readonly amount: number; readonly whole: boolean } | null;
  readonly createdBy: string;
  /** Who recorded it, from the device's staff list; null for someone it does not know. */
  readonly createdByName: string | null;
  /** When the money moved: a record entered late stands on the day it names (late.ts). */
  readonly createdAt: number;
  /** When a record entered late was written down; null for one made as the money moved. */
  readonly recordedAt: number | null;
  readonly voidedBy: string | null;
  readonly voidedByName: string | null;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  /** Confirmed by its provider (`xendit`): no statement check needed. */
  readonly provider: PaymentProvider | null;
  /** The latest statement check of a non-cash payment, and who made it. */
  readonly checkedOutcome: PaymentCheckOutcome | null;
  readonly checkedBy: string | null;
  readonly checkedByName: string | null;
  readonly checkedAt: number | null;
  /** Saved from a form Tanya AI filled; history marks it. */
  readonly aiDrafted: boolean;
  /**
   * Why this standing cash move, payment or settlement can no longer be cancelled, as its rule
   * judges it (`cashMoveLock`, `paymentVoidLock`, `lockedSettlements`); null for one that can and for every other record.
   */
  readonly voidLock:
    | 'depositSettled'
    | 'laterCountSettled'
    | 'paymentRefunded'
    | 'depositSpent'
    | 'paidByExchange'
    | 'nextSettlementChecked'
    | null;
}

export interface DocumentMoney {
  /** What the customer owes now: positive owed, negative paid ahead, zero settled. */
  readonly balance: number;
  /** Everything charged, before any owner reduction. */
  readonly charged: number;
  readonly reduced: number;
  /** Payments that still count, less refunds. */
  readonly paid: number;
  readonly entries: readonly MoneyEntryRow[];
}

/** The stored receipt ref, or null when there is none or it no longer reads as one. */
export function receiptOf(json: unknown): MediaRef | null {
  if (typeof json !== 'string') return null;
  try {
    const parsed = zMediaRef.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function entryRow(
  row: Record<string, unknown>,
  names: ReadonlyMap<string, string>,
  drafted: ReadonlySet<string>,
  voidLocks: ReadonlyMap<string, MoneyEntryRow['voidLock']>,
  openings: ReadonlyMap<string, number>,
): MoneyEntryRow {
  const opening = openings.get(row['id'] as string);
  const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    id: row['id'] as string,
    kind: row['kind'] as EntryKind,
    account: (row['account'] as string | null) ?? null,
    // A loan payment in the owners' book moved its interest too (books.ts).
    amount: Number(row['amount']) + Number(row['interest'] ?? 0),
    amountHidden: false,
    subKind: (row['subKind'] as CashEntryKind | null) ?? null,
    reference: (row['reference'] as string | null) ?? null,
    reason: (row['reason'] as string | null) ?? null,
    tendered: num(row['tendered']),
    documentKind: (row['documentKind'] as string | null) ?? null,
    documentId: (row['documentId'] as string | null) ?? null,
    // A guided entry's name (books.ts) reads as a document's would.
    documentLabel: ((row['documentLabel'] ?? row['name']) as string | null) ?? null,
    category: (row['category'] as string | null) ?? null,
    months:
      row['costFrom'] == null
        ? null
        : { from: row['costFrom'] as string, count: Number(row['costMonths']) },
    takenBy: (row['takenBy'] as string | null) ?? null,
    takenByName: names.get((row['takenBy'] as string | null) ?? '') ?? null,
    receipt: receiptOf(row['receiptJson']),
    firstCounted: num(row['firstCounted']),
    countShift: (row['countShift'] as CountShift | null) ?? null,
    checkedCount:
      row['kind'] === 'cash_counted' ? ((row['relatedEntryId'] as string | null) ?? null) : null,
    toAccount: (row['toAccount'] as string | null) ?? null,
    drawer: (row['drawer'] as string | null) ?? null,
    createdBy: row['createdBy'] as string,
    createdByName: names.get(row['createdBy'] as string) ?? null,
    createdAt: Number(row['createdAt']),
    recordedAt: num(row['recordedAt']),
    voidedBy: (row['voidedBy'] as string | null) ?? null,
    voidedByName: names.get((row['voidedBy'] as string | null) ?? '') ?? null,
    voidedAt: num(row['voidedAt']),
    voidReason: (row['voidReason'] as string | null) ?? null,
    provider: (row['provider'] as PaymentProvider | null) ?? null,
    checkedOutcome: (row['checkedOutcome'] as PaymentCheckOutcome | null) ?? null,
    checkedBy: (row['checkedBy'] as string | null) ?? null,
    checkedByName: names.get((row['checkedBy'] as string | null) ?? '') ?? null,
    checkedAt: num(row['checkedAt']),
    aiDrafted: drafted.has(row['id'] as string),
    voidLock: voidLocks.get(row['id'] as string) ?? null,
    opening:
      opening === undefined ? null : { amount: opening, whole: opening === Number(row['amount']) },
  };
}

/** For each standing cash move among `rows`, why it can no longer be cancelled (`cashMoveLock`). */
async function cashMoveLocks(
  qctx: Qctx,
  rows: readonly Record<string, unknown>[],
): Promise<ReadonlyMap<string, MoneyEntryRow['voidLock']>> {
  const moves = rows
    .filter((row) => row['kind'] === 'cash_moved' && row['voidedBy'] == null)
    .map((row) => ({
      id: row['id'] as string,
      createdAt: Number(row['createdAt']),
      drawer: (row['drawer'] as string | null) ?? null,
      subKind: (row['subKind'] as string | null) ?? null,
      account: (row['account'] as string | null) ?? null,
    }));
  if (moves.length === 0) return new Map();
  const store = storeOf(qctx);
  const through = await settledCountsThrough(qctx.db, store, moves.flatMap(cashMoveDrawers));
  const deposits = await settledDeposits(
    qctx.db,
    store,
    moves.map((move) => move.id),
  );
  return new Map(moves.map((move) => [move.id, cashMoveLock(move, through, deposits)]));
}

/** For each settlement among `rows` that the next one, matched, would take over: its lock. */
async function settlementLocks(
  qctx: Qctx,
  rows: readonly Record<string, unknown>[],
): Promise<ReadonlyMap<string, MoneyEntryRow['voidLock']>> {
  if (!rows.some((row) => row['kind'] === 'card_settled' && row['voidedBy'] == null)) {
    return new Map();
  }
  const locked = lockedSettlements(await standingSettlements(qctx.db, storeOf(qctx)));
  return new Map([...locked].map((id) => [id, 'nextSettlementChecked']));
}

/** For each standing payment on a document among `rows`, why it can no longer be cancelled. */
async function paymentLocks(
  qctx: Qctx,
  rows: readonly Record<string, unknown>[],
): Promise<ReadonlyMap<string, MoneyEntryRow['voidLock']>> {
  const payments = rows
    .filter(
      (row) =>
        row['kind'] === 'payment_received' && row['voidedBy'] == null && row['documentId'] != null,
    )
    .map((row) => ({
      id: row['id'] as string,
      amount: Number(row['amount']),
      account: (row['account'] as string | null) ?? CASH_ACCOUNT,
      documentKind: row['documentKind'] as string,
      documentId: row['documentId'] as string,
    }));
  if (payments.length === 0) return new Map();
  const store = storeOf(qctx);
  const ids = [...new Set(payments.map((payment) => payment.documentId))];
  const sums = await qctx.db
    .selectFrom('moneyEntries')
    .select([
      'documentKind',
      'documentId',
      'account',
      'kind',
      sql<string | number>`COALESCE(SUM(amount), 0)`.as('total'),
    ])
    .where('storeId', '=', store)
    .where('documentId', 'in', ids)
    .where((eb) =>
      eb.or([
        eb('kind', '=', 'refund_paid'),
        eb.and([eb('kind', '=', 'payment_received'), eb('voidedBy', 'is', null)]),
      ]),
    )
    .groupBy(['documentKind', 'documentId', 'account', 'kind'])
    .execute();
  const deposits = payments.some((payment) => payment.documentKind === DEPOSIT_DOCUMENT_KIND)
    ? await depositsByCustomer(qctx)
    : new Map<string, number>();
  const records = await customerRecords(qctx.db, store);
  const total = (
    payment: (typeof payments)[number],
    kind: 'refund_paid' | 'payment_received',
    through: boolean,
  ): number =>
    sums
      .filter(
        (row) =>
          row.documentKind === payment.documentKind &&
          row.documentId === payment.documentId &&
          row.kind === kind &&
          (!through || row.account === payment.account),
      )
      .reduce((sum, row) => sum + Number(row.total), 0);
  return new Map(
    payments.map((payment) => [
      payment.id,
      paymentVoidLock(payment.amount, {
        refunded: total(payment, 'refund_paid', false),
        paidIn: total(payment, 'payment_received', false),
        refundedThrough: total(payment, 'refund_paid', true),
        paidInThrough: total(payment, 'payment_received', true),
        depositLeft:
          payment.documentKind === DEPOSIT_DOCUMENT_KIND
            ? (deposits.get(records.kept(payment.documentId ?? '')) ?? 0)
            : null,
        byExchange: payment.account === SYSTEM_ACCOUNT.exchangedSale,
      }),
    ]),
  );
}

/** The records as the screens read them, each with the name of whoever recorded it. */
/** What these settled differences booked as their drawer's opening money; none is left out. */
async function openingOf(qctx: Qctx, ids: readonly string[]): Promise<ReadonlyMap<string, number>> {
  if (ids.length === 0) return new Map();
  const lines = await qctx.db
    .selectFrom('moneyLines')
    .select(['entryId', 'credit'])
    .where('entryId', 'in', [...ids])
    .where('account', '=', SYSTEM_ACCOUNT.openingBalance)
    .execute();
  return new Map(lines.map((line) => [line.entryId, Number(line.credit)]));
}

export async function entryRows(
  qctx: Qctx,
  rows: readonly {
    readonly id: string;
    readonly createdBy: string;
    readonly checkedBy?: string | null;
    readonly voidedBy?: string | null;
    readonly takenBy?: string | null;
  }[],
): Promise<MoneyEntryRow[]> {
  const names = await userNames(
    qctx.db,
    rows.flatMap((row) =>
      [row.createdBy, row.checkedBy, row.voidedBy, row.takenBy].filter((userId) => userId != null),
    ),
  );
  const drafted = await aiDraftedIds(
    qctx.db,
    rows.map((row) => row.id),
  );
  const records = rows as unknown as readonly Record<string, unknown>[];
  const [moves, payments, settlements, openings] = await Promise.all([
    cashMoveLocks(qctx, records),
    paymentLocks(qctx, records),
    settlementLocks(qctx, records),
    openingOf(
      qctx,
      records.filter((row) => row['kind'] === 'cash_adjusted').map((row) => row['id'] as string),
    ),
  ]);
  const locks = new Map([...moves, ...payments, ...settlements]);
  return records.map((row) => entryRow(row, names, drafted, locks, openings));
}

export const documentMoneyInput = z.object({ kind: z.string().min(1).max(40), id: zUuid }).strict();

async function documentMoneyHandler(
  input: z.output<typeof documentMoneyInput>,
  qctx: Qctx,
): Promise<QueryPage<DocumentMoney>> {
  const store = storeOf(qctx);
  // A customer recorded twice and joined has one deposit, paid in under any of their records.
  const deposit = input.kind === DEPOSIT_DOCUMENT_KIND;
  const ids = deposit ? (await customerRecords(qctx.db, store)).all(input.id) : [input.id];
  const rows = await qctx.db
    .selectFrom('moneyEntries')
    .selectAll()
    .where('storeId', '=', store)
    .where('documentKind', '=', input.kind)
    .where('documentId', 'in', [...ids])
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  const entries = await entryRows(qctx, rows);
  // The balance is the receivable's lines, as the rules read it; the totals come off the records.
  const total = (kind: EntryKind) =>
    entries.filter((entry) => entry.kind === kind).reduce((sum, entry) => sum + entry.amount, 0);
  const charged = total('charge_recorded');
  const reduced = total('charge_reduced');
  const balance = deposit
    ? 0 - (await depositHeld(qctx.db, store, ids))
    : await documentBalance(qctx.db, store, input);
  return {
    rows: [{ balance, charged, reduced, paid: charged - reduced - balance, entries }],
    nextCursor: null,
  };
}

export const documentMoneyQuery = {
  name: 'documentMoney',
  permission: MONEY_PERMISSION.receive,
  input: documentMoneyInput,
  handler: documentMoneyHandler,
} as const;

// ── customerDeposit (whose "Titipan" may pay, and what is left of it) ──────────────────────────

/** A customer, or the bills one customer pays together. */
export const customerDepositInput = z.union([
  z.object({ customerId: zUuid }).strict(),
  z
    .object({
      documents: z
        .array(z.object({ kind: z.string().min(1).max(40), id: zUuid }).strict())
        .min(1)
        .max(200),
    })
    .strict(),
]);

export interface CustomerDepositRow {
  readonly customerId: string;
  readonly left: number;
  /** The record each document asked for is under, in that order: a customer joined has several. */
  readonly payers: readonly string[];
}

/**
 * The customer record each of `documents` is under, all of one customer; null when one names
 * nobody, or another person.
 */
async function payersOf(
  sources: MoneyDocumentSources,
  qctx: Qctx,
  documents: readonly { readonly kind: string; readonly id: string }[],
): Promise<string[] | null> {
  const scope = { tenantId: qctx.tenantId, storeId: storeOf(qctx) };
  const records = await customerRecords(qctx.db, scope.storeId);
  const payers: string[] = [];
  for (const { kind, id } of documents) {
    const found =
      (await sources[kind]?.customer?.(qctx.db as unknown as Kysely<never>, {
        ...scope,
        documentId: id,
      })) ?? null;
    if (found === null || records.kept(found) !== records.kept(payers[0] ?? found)) return null;
    payers.push(found);
  }
  return payers;
}

/** What the customer has left with this store, while something is: the counter's "Titipan" method. */
export function createCustomerDepositQuery(sources: MoneyDocumentSources) {
  return {
    name: 'customerDeposit',
    permission: MONEY_PERMISSION.receive,
    input: customerDepositInput,
    handler: async (
      input: z.output<typeof customerDepositInput>,
      qctx: Qctx,
    ): Promise<QueryPage<CustomerDepositRow>> => {
      const payers =
        'customerId' in input ? [input.customerId] : await payersOf(sources, qctx, input.documents);
      const customerId = payers?.[0];
      if (payers === null || customerId === undefined) return { rows: [], nextCursor: null };
      const left = await depositLeft(qctx.db, storeOf(qctx), customerId);
      return { rows: left > 0 ? [{ customerId, left, payers }] : [], nextCursor: null };
    },
  } as const;
}

// ── cashDrawer (what should be in the drawer, and the counts) ──────────────────────────────────

export interface CashCountRow {
  readonly id: string;
  readonly counted: number;
  /** The book's cash just before the count, as this device knows it now. */
  readonly expected: number;
  readonly difference: number;
  readonly note: string | null;
  readonly countedBy: string;
  readonly countedAt: number;
  /** The owner's adjustments that settled it. */
  readonly settled: number;
  /** Counted blind and again: the first figure checked against the drawer; null otherwise. */
  readonly firstCounted: number | null;
  /** The blind count saved at its check that this one follows; null for any other count. */
  readonly checkedCount: string | null;
  /** What the drawer should have held as the counting device knew it; null before it was kept. */
  readonly expectedSeen: number | null;
  /** What the count did to the drawer (drawer-shift.ts); null before shifts, when it closed it. */
  readonly shift: CountShift | null;
  /** How much of what it was over the drawer already held before Bolusi (rules.ts `openingParts`). */
  readonly opening: number;
}

export interface CashDrawer {
  /** What the book says is in the drawer now. */
  readonly expected: number;
  /** The latest counts, newest first. */
  readonly counts: readonly CashCountRow[];
  /**
   * Never counted and never held money here: what its first count finds is its opening money. False
   * where the counts were not asked for.
   */
  readonly untouched: boolean;
  /** When cash last went in or out of it, counts and their corrections aside; null for never. */
  readonly movedAt: number | null;
}

/** Whether the caller sees what a drawer should hold (kas.ts `seesExpected`), or counts it blind. */
function readsDrawer(qctx: Pick<Qctx, 'hasPermission' | 'limitOf'>): boolean {
  return seesExpected(
    (permission) => qctx.hasPermission(permission),
    (permission) => qctx.limitOf(permission),
  );
}

export function cashBalance(qctx: Qctx, drawer: string): Promise<number> {
  return drawerTotal(qctx.db, storeOf(qctx), drawer);
}

export const cashDrawerInput = z
  .object({
    counts: z.number().int().min(0).max(100).default(10),
    /** The drawer: the main one unless named. */
    drawer: zAccountRef.default(CASH_ACCOUNT),
  })
  .strict();

/** Whether `drawer` is one of this store's drawers and the caller may use it (`drawerOpenTo`). */
async function usesDrawer(qctx: Qctx, drawer: string): Promise<boolean> {
  if (drawer !== CASH_ACCOUNT) {
    const id = paymentAccountIdOf(drawer);
    const row =
      id === null
        ? undefined
        : await qctx.db
            .selectFrom('moneyAccounts')
            .select('kind')
            .where('id', '=', id)
            .where('storeId', '=', storeOf(qctx))
            .executeTakeFirst();
    // A payment account is not a drawer: its balance is not read this way.
    if (row?.kind !== DRAWER_KIND) return false;
  }
  const roleIds = await drawerRoles(qctx.db, storeOf(qctx), drawer);
  return drawerOpenTo(
    roleIds,
    qctx.rolesHeld(),
    qctx.hasPermission(MONEY_PERMISSION.manageAccounts),
  );
}

/** When cash last moved through a drawer; a count and what settled it moved none. */
async function drawerMovedAt(
  db: Qctx['db'],
  storeId: string,
  drawer: string,
): Promise<number | null> {
  const row = await db
    .selectFrom('moneyLines as l')
    .leftJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select('l.at')
    .where('l.storeId', '=', storeId)
    .where('l.account', '=', drawer)
    .where(sql<boolean>`COALESCE(e.kind, '') <> 'cash_adjusted'`)
    .orderBy('l.at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined ? null : Number(row.at);
}

async function cashDrawerHandler(
  input: z.output<typeof cashDrawerInput>,
  qctx: Qctx,
): Promise<QueryPage<CashDrawer>> {
  const store = storeOf(qctx);
  // A drawer someone does not use is not theirs to count or read, as the rules refuse its moves.
  if (!(await usesDrawer(qctx, input.drawer))) return { rows: [], nextCursor: null };
  const counts =
    input.counts === 0
      ? []
      : await qctx.db
          .selectFrom('moneyEntries')
          .selectAll()
          .where('storeId', '=', store)
          .where('kind', '=', 'cash_counted')
          .where((eb) =>
            input.drawer === CASH_ACCOUNT
              ? eb.or([eb('drawer', '=', CASH_ACCOUNT), eb('drawer', 'is', null)])
              : eb('drawer', '=', input.drawer),
          )
          .orderBy('createdAt', 'desc')
          .orderBy('id', 'desc')
          .limit(input.counts)
          .execute();
  const adjustments =
    counts.length === 0
      ? []
      : await qctx.db
          .selectFrom('moneyEntries')
          .select(['amount', 'relatedEntryId'])
          .where('storeId', '=', store)
          .where('kind', '=', 'cash_adjusted')
          .where(
            'relatedEntryId',
            'in',
            counts.map((count) => count.id),
          )
          .execute();
  const expectations = await countsExpected(
    qctx.db,
    store,
    input.drawer,
    counts.map((count) => ({ id: count.id, createdAt: Number(count.createdAt) })),
  );
  const opening =
    counts.length === 0
      ? new Map<string, number>()
      : await openingParts(qctx.db, store, input.drawer);
  const rows: CashCountRow[] = [];
  for (const [n, count] of counts.entries()) {
    const counted = Number(count.amount);
    const expected = expectations[n]!;
    const settled = adjustments
      .filter((adjustment) => adjustment.relatedEntryId === count.id)
      .reduce((sum, adjustment) => sum + Number(adjustment.amount), 0);
    rows.push({
      id: count.id,
      counted,
      expected,
      difference: counted - expected,
      note: count.reason,
      countedBy: count.createdBy,
      countedAt: Number(count.createdAt),
      settled,
      firstCounted: count.firstCounted === null ? null : Number(count.firstCounted),
      checkedCount: count.relatedEntryId,
      expectedSeen: count.expectedSeen === null ? null : Number(count.expectedSeen),
      shift: count.countShift,
      opening: opening.get(count.id) ?? 0,
    });
  }
  return {
    rows: [
      {
        expected: await cashBalance(qctx, input.drawer),
        counts: rows,
        untouched:
          input.counts > 0 &&
          rows.length === 0 &&
          (await drawerUntouched(qctx.db, store, input.drawer)),
        movedAt: input.counts > 0 ? await drawerMovedAt(qctx.db, store, input.drawer) : null,
      },
    ],
    nextCursor: null,
  };
}

export const cashDrawerQuery = {
  name: 'cashDrawer',
  permission: MONEY_PERMISSION.countCash,
  input: cashDrawerInput,
  handler: cashDrawerHandler,
} as const;

/** The same drawer, read by a cash move's command to stop taking out more than is there. */
export const drawerForMoveQuery = {
  ...cashDrawerQuery,
  name: 'drawerForMove',
  permission: MONEY_PERMISSION.moveCash,
} as const;

/** What a person may still spend on the store's costs today without asking. */
export interface CostDay {
  /** What one person spends in a day without asking. */
  readonly limit: number;
  /** What the reader already spent today. */
  readonly total: number;
}

/**
 * The store's limit and what the reader spent of it today, so the form asks a store owner by the
 * day's total, as the rule judges it (rules.ts `requireCashOutAllowed`). `drawer` is where the
 * money comes from.
 */
export const cashedOutTodayQuery = {
  name: 'cashedOutToday',
  permission: MONEY_PERMISSION.moveCash,
  input: z.object({ drawer: z.string().min(1), at: zMsEpoch }).strict(),
  handler: async (
    input: { readonly drawer: string; readonly at: number },
    qctx: Qctx,
  ): Promise<QueryPage<CostDay>> => {
    const day = storeDayBounds(input.at);
    const store = storeOf(qctx);
    const total = await costsTaken(qctx.db, store, {
      userId: qctx.userId,
      from: day.start,
      before: day.end,
      throughBank: !(await isStoreDrawer(qctx.db, store, input.drawer)),
    });
    return { rows: [{ limit: await costLimit(qctx.db, store), total }], nextCursor: null };
  },
} as const;

/** The store's limit for a day of costs, as its setting shows it. */
export const costLimitQuery = {
  name: 'costLimit',
  permission: MONEY_PERMISSION.manageAccounts,
  input: z.object({}).strict(),
  handler: async (_input: object, qctx: Qctx): Promise<QueryPage<{ readonly amount: number }>> => ({
    rows: [{ amount: await costLimit(qctx.db, storeOf(qctx)) }],
    nextCursor: null,
  }),
} as const;

/**
 * What one person spent on the store's costs between `from` and `before`, out of any drawer: what an
 * approver reads beside a cost that person asks for.
 */
export const costsTakenQuery = {
  name: 'costsTaken',
  permission: MONEY_PERMISSION.manageAccounts,
  input: z.object({ userId: zUuid, from: zMsEpoch, before: zMsEpoch }).strict(),
  handler: async (
    input: { readonly userId: string; readonly from: number; readonly before: number },
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly total: number }>> => {
    const total = await costsTaken(qctx.db, storeOf(qctx), { ...input, throughBank: false });
    return { rows: [{ total }], nextCursor: null };
  },
} as const;

/** A drawer's cash between the start of a day and a count: what the count's figure is made of. */
export interface DrawerUntilCount {
  /** In the drawer as the day began. */
  readonly before: number;
  readonly cashIn: number;
  readonly cashOut: number;
}

/**
 * How the figure of a count came about since `from`, for the page that sums the day up: `before` and
 * `cashIn` less `cashOut` is what the count should have found (rules.ts `countsExpected`). A payment
 * cancelled after the count is in both, as it was in the drawer. No row for a reader who counts
 * blind.
 */
export const drawerUntilCountQuery = {
  name: 'drawerUntilCount',
  permission: MONEY_PERMISSION.read,
  input: z.object({ countId: zUuid, from: zMsEpoch }).strict(),
  handler: async (
    input: { readonly countId: string; readonly from: number },
    qctx: Qctx,
  ): Promise<QueryPage<DrawerUntilCount>> => {
    if (!readsDrawer(qctx)) return { rows: [], nextCursor: null };
    const count = await qctx.db
      .selectFrom('moneyEntries')
      .select(['id', 'drawer', 'createdAt'])
      .where('id', '=', input.countId)
      .where('storeId', '=', storeOf(qctx))
      .where('kind', '=', 'cash_counted')
      .executeTakeFirst();
    if (count === undefined) return { rows: [], nextCursor: null };
    const parts = await drawerSince(qctx.db, storeOf(qctx), count.drawer ?? CASH_ACCOUNT, {
      from: input.from,
      count: { id: count.id, createdAt: Number(count.createdAt) },
    });
    return { rows: [parts], nextCursor: null };
  },
} as const;

export interface StoreStartRow {
  /** When a customer first paid this store; null before its first sale or servisan was paid. */
  readonly firstPaidAt: number | null;
  /** Whether any drawer was ever counted, so the cash the store started with is in the book. */
  readonly cashCounted: boolean;
}

/** How far a new store has come with its money: what the owner's setup list reads. */
export const storeStartQuery = {
  name: 'storeStart',
  permission: MONEY_PERMISSION.read,
  input: z.object({}).strict(),
  handler: async (
    _input: Readonly<Record<string, never>>,
    qctx: Qctx,
  ): Promise<QueryPage<StoreStartRow>> => {
    const first = (kind: 'payment_received' | 'cash_counted') =>
      qctx.db
        .selectFrom('moneyEntries')
        .select('createdAt')
        .where('storeId', '=', storeOf(qctx))
        .where('kind', '=', kind)
        .orderBy('createdAt')
        .limit(1)
        .executeTakeFirst();
    const paid = await first('payment_received');
    return {
      rows: [
        {
          firstPaidAt: paid === undefined ? null : Number(paid.createdAt),
          cashCounted: (await first('cash_counted')) !== undefined,
        },
      ],
      nextCursor: null,
    };
  },
} as const;

/** Whether a drawer was never counted and never held money here, read by a count's command. */
export const drawerUntouchedQuery = {
  name: 'drawerUntouched',
  permission: MONEY_PERMISSION.countCash,
  input: z.object({ drawer: zAccountRef }).strict(),
  handler: async (
    input: { readonly drawer: string },
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly untouched: boolean }>> => ({
    rows: [{ untouched: await drawerUntouched(qctx.db, storeOf(qctx), input.drawer) }],
    nextCursor: null,
  }),
} as const;

/**
 * The drawer a count of this store was of, when it was made and how much of its difference is the
 * drawer's opening money, read by an adjustment's command to name them.
 */
export const countDrawerQuery = {
  name: 'countDrawer',
  permission: MONEY_PERMISSION.adjustCash,
  input: z.object({ countId: zUuid }).strict(),
  handler: async (
    input: { readonly countId: string },
    qctx: Qctx,
  ): Promise<
    QueryPage<{ readonly drawer: string; readonly countedAt: number; readonly opening: number }>
  > => {
    const row = await qctx.db
      .selectFrom('moneyEntries')
      .select(['drawer', 'createdAt'])
      .where('id', '=', input.countId)
      .where('storeId', '=', storeOf(qctx))
      .where('kind', '=', 'cash_counted')
      .executeTakeFirst();
    if (row === undefined) return { rows: [], nextCursor: null };
    const drawer = row.drawer ?? CASH_ACCOUNT;
    const opening = await openingToSettle(qctx.db, storeOf(qctx), drawer, input.countId);
    return {
      rows: [{ drawer, countedAt: Number(row.createdAt), opening }],
      nextCursor: null,
    };
  },
} as const;

// ── drawers (the store's cash drawers) ────────────────────────────────────────────────────────

export interface DrawerRow {
  /** How records name it: `cash` for the main drawer, `account:<id>` for another. */
  readonly ref: string;
  /** Null for the main drawer until an owner names it. */
  readonly name: string | null;
  readonly main: boolean;
  /** The roles it is limited to; empty for every role. */
  readonly roleIds: readonly string[];
  readonly active: boolean;
  /** Whether the caller may use it (`drawerOpenTo`); nobody once the store has closed. */
  readonly usable: boolean;
}

export const drawersInput = z.object({ includeInactive: z.boolean().default(false) }).strict();

/** The main drawer first, then the store's other drawers by name. */
export async function drawersHandler(
  input: z.output<typeof drawersInput>,
  qctx: Qctx,
): Promise<QueryPage<DrawerRow>> {
  const store = storeOf(qctx);
  const held = qctx.rolesHeld();
  const manages = qctx.hasPermission(MONEY_PERMISSION.manageAccounts);
  const rows = await qctx.db
    .selectFrom('moneyAccounts')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', store)
    .where('kind', '=', DRAWER_KIND)
    .orderBy('name')
    .orderBy('id')
    .execute();
  const toRow = (row: (typeof rows)[number] | undefined, ref: string): DrawerRow => {
    const roleIds = JSON.parse(row?.roleIdsJson ?? '[]') as string[];
    return {
      ref,
      name: row?.name ?? null,
      main: ref === CASH_ACCOUNT,
      roleIds,
      active: row === undefined || Number(row.active) === 1,
      usable: qctx.storeClosed !== true && drawerOpenTo(roleIds, held, manages),
    };
  };
  const main = toRow(
    rows.find((row) => row.id === store),
    CASH_ACCOUNT,
  );
  const others = rows
    .filter((row) => row.id !== store)
    .map((row) => toRow(row, drawerRef(row.id, store)))
    .filter((row) => input.includeInactive || row.active);
  return { rows: [main, ...others], nextCursor: null };
}

export const drawersQuery = {
  name: 'drawers',
  permission: MONEY_PERMISSION.read,
  input: drawersInput,
  handler: drawersHandler,
} as const;

/**
 * The payout kinds whose amount is not this reader's (a month's pay without `pay.read`,
 * `MoneyPayoutSource.readsAmount`, owner decision 2026-12-09): no read shows or sums them.
 */
export function hiddenPayoutKinds(
  payouts: MoneyPayoutSources,
  qctx: Pick<Qctx, 'hasPermission'>,
): ReadonlySet<string> {
  return new Set(
    PAYOUT_KINDS.filter((kind) => {
      const reads = payouts[kind].readsAmount;
      return reads !== undefined && !qctx.hasPermission(reads);
    }),
  );
}

// ── moneyPositions (where the store's money sits: every drawer and account) ──────────────────

export const moneyPositionsInput = z
  .object({
    /** The period the money in and out is read over; a drawer's cash is as it stands now. */
    from: zMsEpoch,
    to: zMsEpoch,
  })
  .strict();

export interface MoneyPositionRow {
  /** How records name it: `cash` for the main drawer, `account:<id>` for the rest. */
  readonly ref: string;
  readonly kind: typeof DRAWER_KIND | PaymentAccountKind;
  /** Null for the main drawer until an owner names it. */
  readonly name: string | null;
  readonly main: boolean;
  /**
   * A drawer's cash by its book now, and what a QRIS or bank account holds by both books for whoever
   * reads the owners'. Null for everyone else, whose books lack what the owners moved.
   */
  readonly balance: number | null;
  /** False for an account switched off, listed for those who read what it still holds. */
  readonly active: boolean;
  /** Whether a bank account's balance at the start is recorded: without it `balance` is short. */
  readonly started: boolean;
  /** Money in and out over the period, leaving out records later cancelled. */
  readonly in: number;
  readonly out: number;
}

/** Whoever checks money, or cancels it, reads what a card machine took. */
const CARD_TOTAL_READERS = [
  MONEY_PERMISSION.checkPayments,
  MONEY_PERMISSION.adjustCash,
  MONEY_PERMISSION.voidPayment,
] as const;

/**
 * The drawers this person uses, then the store's QRIS, EDC and bank accounts: what each took in
 * and paid out over a period, and each drawer's cash now. Someone who counts blind gets no drawer
 * at all: its cash, and what moved it, are the figure they count without. A drawer someone does not use is not
 * theirs to read (`drawerOpenTo`), as its records are not. Payouts whose amount is not this
 * reader's (`hiddenPayoutKinds`) are left out of what went in and out.
 */
async function moneyPositionsHandler(
  input: z.output<typeof moneyPositionsInput>,
  qctx: Qctx,
  hidden: ReadonlySet<string>,
): Promise<QueryPage<MoneyPositionRow>> {
  const store = storeOf(qctx);
  const everyDrawer = (await drawersHandler({ includeInactive: true }, qctx)).rows;
  const drawers = readsDrawer(qctx) ? everyDrawer.filter((row) => row.usable) : [];
  const keepsAccounts = qctx.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  // The counter reads a card machine's slip unaided (`cardMachines`), so whoever checks nothing is
  // not told here what the machine took.
  const seesCards = CARD_TOTAL_READERS.some((permission) => qctx.hasPermission(permission));
  const accounts = (
    await paymentAccountsHandler({ includeInactive: keepsAccounts, everyStore: false }, qctx)
  ).rows.filter((row) => row.kind !== 'edc' || seesCards);
  const refs = [...drawers.map((row) => row.ref), ...accounts.map((row) => `account:${row.id}`)];
  if (refs.length === 0) return { rows: [], nextCursor: null };
  const moved = await qctx.db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select([
      'l.account',
      sql<string | number>`COALESCE(SUM(l.debit), 0)`.as('in'),
      sql<string | number>`COALESCE(SUM(l.credit), 0)`.as('out'),
    ])
    .where('l.storeId', '=', store)
    .where('l.account', 'in', refs)
    .where('l.at', '>=', input.from)
    .where('l.at', '<', input.to)
    // A record cancelled since never moved money: neither it nor its reversal counts.
    .where('e.voidedAt', 'is', null)
    .$if(hidden.size > 0, (query) => query.where('e.kind', 'not in', [...hidden]))
    // A cost or other income through an account is the owners' own business, as Kas lists it.
    .$if(!keepsAccounts, (query) =>
      query.where((eb) =>
        eb.or([
          eb('e.kind', '!=', 'cash_moved'),
          eb('e.drawer', 'is', null),
          eb(
            'e.drawer',
            'in',
            everyDrawer.map((row) => row.ref),
          ),
        ]),
      ),
    )
    .groupBy('l.account')
    .execute();
  // The owners' book adds what they paid through a bank account (payouts.ts), for those who hold it.
  const ownMoved = keepsAccounts
    ? await qctx.db
        .selectFrom('moneyOwnerLines as l')
        .innerJoin('moneyOwnerEntries as e', 'e.id', 'l.entryId')
        .select([
          'l.account',
          sql<string | number>`COALESCE(SUM(l.debit), 0)`.as('in'),
          sql<string | number>`COALESCE(SUM(l.credit), 0)`.as('out'),
        ])
        .where('l.storeId', '=', store)
        .where('l.account', 'in', refs)
        .where('l.at', '>=', input.from)
        .where('l.at', '<', input.to)
        .where('e.voidedAt', 'is', null)
        .$if(hidden.size > 0, (query) => query.where('e.kind', 'not in', [...hidden]))
        .groupBy('l.account')
        .execute()
    : [];
  const flows = new Map<string, { in: number; out: number }>();
  for (const row of [...moved, ...ownMoved]) {
    const was = flows.get(row.account) ?? { in: 0, out: 0 };
    flows.set(row.account, { in: was.in + Number(row.in), out: was.out + Number(row.out) });
  }
  const flow = (ref: string) => flows.get(ref) ?? { in: 0, out: 0 };
  const rows: MoneyPositionRow[] = [];
  for (const drawer of drawers) {
    const balance = await cashBalance(qctx, drawer.ref);
    // A closed drawer is listed while its book still holds cash, which an owner has to find.
    if (!drawer.active && balance === 0) continue;
    rows.push({
      ref: drawer.ref,
      kind: DRAWER_KIND,
      name: drawer.name,
      main: drawer.main,
      balance,
      active: drawer.active,
      started: true,
      ...flow(drawer.ref),
    });
  }
  const kept = keepsAccounts ? accounts.map(({ id }) => paymentAccountRef(id)) : [];
  const held = await heldIn(qctx.db, [store], kept, input.to);
  const started = kept.length === 0 ? new Set() : await startedAccounts(qctx.db, [store]);
  for (const account of accounts) {
    const ref = paymentAccountRef(account.id);
    rows.push({
      ref,
      kind: account.kind,
      name: account.name,
      main: false,
      balance: kept.includes(ref) ? (held.get(ref) ?? 0) : null,
      active: account.active,
      started: started.has(ref),
      ...flow(ref),
    });
  }
  return { rows, nextCursor: null };
}

export function createMoneyPositionsQuery(payouts: MoneyPayoutSources) {
  return {
    name: 'moneyPositions',
    permission: MONEY_PERMISSION.read,
    input: moneyPositionsInput,
    handler: (input: z.output<typeof moneyPositionsInput>, qctx: Qctx) =>
      moneyPositionsHandler(input, qctx, hiddenPayoutKinds(payouts, qctx)),
  } as const;
}

// ── depositsHeld (customers' deposits the store holds) ───────────────────────────────────────

export const depositsHeldInput = z.object({}).strict();

export interface DepositsHeldRow {
  /** What the store holds for customers, already inside its drawers' and accounts' money. */
  readonly total: number;
  /** How many customers have something left. */
  readonly customers: number;
}

/**
 * The customers' deposits this store holds: the receivable on every deposit document, paid in
 * less what paid sales or went back (as `depositLeft` in rules.ts reads one customer's).
 */
async function depositsHeldHandler(
  _input: z.output<typeof depositsHeldInput>,
  qctx: Qctx,
): Promise<QueryPage<DepositsHeldRow>> {
  const held = [...(await depositsByCustomer(qctx)).values()].filter((amount) => amount > 0);
  return {
    rows: [{ total: held.reduce((sum, amount) => sum + amount, 0), customers: held.length }],
    nextCursor: null,
  };
}

/** What each customer of the store has left as a deposit, under the record they are kept under. */
async function depositsByCustomer(qctx: Qctx): Promise<ReadonlyMap<string, number>> {
  const byRecord = await qctx.db
    .selectFrom('moneyLines')
    .select(['documentId', sql<string | number>`COALESCE(SUM(credit - debit), 0)`.as('left')])
    .where('storeId', '=', storeOf(qctx))
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .groupBy('documentId')
    .execute();
  return underKept(
    new Map(byRecord.map((row) => [row.documentId ?? '', Number(row.left)])),
    await customerRecords(qctx.db, storeOf(qctx)),
  );
}

export const depositsHeldQuery = {
  name: 'depositsHeld',
  permission: MONEY_PERMISSION.read,
  input: depositsHeldInput,
  handler: depositsHeldHandler,
} as const;

// ── depositUses (what customers' deposits paid over a period) ─────────────────────────────────

/** The newest uses `depositUses` reads; a store's month is far below it. */
const DEPOSIT_USES_MAX = 500;

export const depositUsesInput = z.object({ from: zMsEpoch, to: zMsEpoch }).strict();

export interface DepositUseRow {
  readonly id: string;
  readonly documentKind: string;
  readonly documentId: string;
  /** The servisan or sale it paid. */
  readonly documentLabel: string;
  readonly amount: number;
  readonly createdAt: number;
  /** Who recorded it at the counter. */
  readonly createdByName: string | null;
}

/** Every payment out of a customer's deposit, newest first, so an owner can check each one. */
async function depositUsesHandler(
  input: z.output<typeof depositUsesInput>,
  qctx: Qctx,
): Promise<QueryPage<DepositUseRow>> {
  const rows = await qctx.db
    .selectFrom('moneyEntries')
    .select([
      'id',
      'documentKind',
      'documentId',
      'documentLabel',
      'amount',
      'createdAt',
      'createdBy',
    ])
    .where('storeId', '=', storeOf(qctx))
    .where('kind', '=', 'payment_received')
    .where('account', '=', SYSTEM_ACCOUNT.customerDeposits)
    .where('voidedAt', 'is', null)
    .where('createdAt', '>=', input.from)
    .where('createdAt', '<', input.to)
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .limit(DEPOSIT_USES_MAX)
    .execute();
  const names = await userNames(
    qctx.db,
    rows.map((row) => row.createdBy),
  );
  return {
    rows: rows.map((row) => ({
      id: row.id,
      documentKind: row.documentKind ?? '',
      documentId: row.documentId ?? '',
      documentLabel: row.documentLabel ?? '',
      amount: Number(row.amount),
      createdAt: Number(row.createdAt),
      createdByName: names.get(row.createdBy) ?? null,
    })),
    nextCursor: null,
  };
}

export const depositUsesQuery = {
  name: 'depositUses',
  permission: MONEY_PERMISSION.read,
  input: depositUsesInput,
  handler: depositUsesHandler,
} as const;

// ── moneyCategories (the business's lists of costs and other income) ──────────────────────────

export const moneyCategoriesInput = z.object({}).strict();

export interface MoneyCategoryLists {
  readonly expense: readonly MoneyCategory[];
  readonly income: readonly MoneyCategory[];
}

async function moneyCategoriesHandler(
  _input: z.output<typeof moneyCategoriesInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyCategoryLists>> {
  const [expense, income] = await Promise.all(
    CATEGORY_KINDS.map((kind) => savedCategories(qctx.db, qctx.tenantId, kind)),
  );
  return { rows: [{ expense: expense!, income: income! }], nextCursor: null };
}

export const moneyCategoriesQuery = {
  name: 'moneyCategories',
  permission: MONEY_PERMISSION.read,
  input: moneyCategoriesInput,
  handler: moneyCategoriesHandler,
} as const;

// ── moneyEntries (the store's records over a period) ───────────────────────────────────────────

export const moneyEntriesInput = z
  .object({
    from: zMsEpoch,
    to: zMsEpoch,
    /** Only these records (the ones a conflict names), within the period. */
    ids: z.array(z.string().min(1)).max(100).optional(),
    limit: z.number().int().min(1).max(500).default(200),
    cursor: z.string().optional(),
  })
  .strict();

const ENTRIES_SORT = 'createdAt.desc';

/** A shared record's row or an owners' book one: what a page of records sorts and names by. */
interface EntryPageRow {
  readonly id: string;
  readonly createdAt: number;
  readonly createdBy: string;
  readonly checkedBy?: string | null;
  readonly voidedBy?: string | null;
}

async function moneyEntriesHandler(
  input: z.output<typeof moneyEntriesInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyEntryRow>> {
  const drawers = (await drawersHandler({ includeInactive: true }, qctx)).rows;
  // The store's drawers the caller may not use: their records are not theirs to read.
  const closed = drawers.filter((row) => !row.usable).map((row) => row.ref);
  let query = qctx.db
    .selectFrom('moneyEntries')
    .selectAll()
    .where('storeId', '=', storeOf(qctx))
    .where('createdAt', '>=', input.from)
    .where('createdAt', '<', input.to)
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc');
  if (input.ids !== undefined) {
    query = query.where('id', 'in', input.ids.length === 0 ? [''] : input.ids);
  }
  if (closed.length > 0) {
    // A drawer's moves, counts and settlements, and cash taken into it, stay with whoever uses it.
    // A transfer shows to the drawer it went to as well as the one it left.
    query = query.where((eb) =>
      eb.and([
        eb.or([
          eb('drawer', 'is', null),
          eb('drawer', 'not in', closed),
          eb.and([eb('subKind', '=', 'transfer'), eb('account', 'not in', closed)]),
        ]),
        eb.or([
          eb('drawer', 'is not', null),
          eb('account', 'is', null),
          eb('account', 'not in', closed),
        ]),
      ]),
    );
  }
  // A move through a bank account (`goesThroughAccount`) is the owners' own business: it
  // stays with those who may record one.
  if (!qctx.hasPermission(MONEY_PERMISSION.recordAccountMoney)) {
    query = query.where((eb) =>
      eb.or([
        eb('kind', '!=', 'cash_moved'),
        eb('drawer', 'is', null),
        eb(
          'drawer',
          'in',
          drawers.map((row) => row.ref),
        ),
      ]),
    );
  }
  // What the owners paid through a bank or their own money sits in their own book, which only a
  // device holding their read has (payouts.ts): the same period, merged in time order.
  let owners = qctx.hasPermission(MONEY_PERMISSION.recordAccountMoney)
    ? qctx.db
        .selectFrom('moneyOwnerEntries')
        .selectAll()
        .where('storeId', '=', storeOf(qctx))
        // A guided entry moved store money only through a bank account (books.ts).
        .where((eb) =>
          eb.or([eb('kind', 'not in', [...BOOK_KINDS]), eb('account', 'like', 'account:%')]),
        )
        // A day's fee counted again to nothing is no record any more.
        .where((eb) => eb.or([eb('kind', '!=', BANK_FEE_KIND), eb('amount', '>', 0)]))
        .where('createdAt', '>=', input.from)
        .where('createdAt', '<', input.to)
        .orderBy('createdAt', 'desc')
        .orderBy('id', 'desc')
    : null;
  if (owners !== null && input.ids !== undefined) {
    owners = owners.where('id', 'in', input.ids.length === 0 ? [''] : input.ids);
  }
  if (input.cursor !== undefined) {
    const position = decodeCursor(input.cursor, ENTRIES_SORT);
    query = query.where((eb) =>
      keysetPredicate(eb, { column: 'createdAt', idColumn: 'id', position, descending: true }),
    );
    owners =
      owners?.where((eb) =>
        keysetPredicate(eb, { column: 'createdAt', idColumn: 'id', position, descending: true }),
      ) ?? null;
  }
  const newestFirst = (
    a: { createdAt: number | string; id: string },
    b: { createdAt: number | string; id: string },
  ) => Number(b.createdAt) - Number(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  const { rows, nextCursor } = await fetchKeysetPage({
    fetch: async (limitPlusOne): Promise<EntryPageRow[]> => {
      const shared: EntryPageRow[] = await query.limit(limitPlusOne).execute();
      if (owners === null) return shared;
      const own: EntryPageRow[] = await owners.limit(limitPlusOne).execute();
      return [...shared, ...own].sort(newestFirst).slice(0, limitPlusOne);
    },
    limit: input.limit,
    sort: ENTRIES_SORT,
    cursorValues: (last) => [Number(last.createdAt), last.id],
  });
  const entries = await entryRows(qctx, rows);
  // A count's difference shows the drawer's figure at that moment: only to those who see it.
  const seesDrawer = readsDrawer(qctx);
  const counts = seesDrawer ? entries.filter((entry) => entry.kind === 'cash_counted') : [];
  // Each drawer's book read once for the counts of it on this page.
  const expected = new Map<string, number>();
  const openings = new Map<string, number>();
  for (const drawer of new Set(counts.map((entry) => entry.drawer ?? CASH_ACCOUNT))) {
    const ofDrawer = counts.filter((entry) => (entry.drawer ?? CASH_ACCOUNT) === drawer);
    const figures = await countsExpected(qctx.db, storeOf(qctx), drawer, ofDrawer);
    ofDrawer.forEach((entry, n) => expected.set(entry.id, figures[n]!));
    for (const [id, part] of await openingParts(qctx.db, storeOf(qctx), drawer)) {
      openings.set(id, part);
    }
  }
  return {
    rows: asReaderMaySee(
      entries.map((entry) => {
        const figure = expected.get(entry.id);
        return figure === undefined
          ? entry
          : {
              ...entry,
              countDifference: entry.amount - figure,
              countOpening: openings.get(entry.id) ?? 0,
            };
      }),
      seesDrawer,
    ),
    nextCursor,
  };
}

/**
 * The day's records for Kas. A payout whose amount is not this reader's (a month's pay without
 * `pay.read`, `MoneyPayoutSource.readsAmount`) comes without it, so no screen or sheet can show it.
 */
export function createMoneyEntriesQuery(payouts: MoneyPayoutSources) {
  return {
    name: 'moneyEntries',
    permission: MONEY_PERMISSION.read,
    input: moneyEntriesInput,
    handler: async (
      input: z.output<typeof moneyEntriesInput>,
      qctx: Qctx,
    ): Promise<QueryPage<MoneyEntryRow>> => {
      const page = await moneyEntriesHandler(input, qctx);
      const hidden = hiddenPayoutKinds(payouts, qctx);
      if (hidden.size === 0) return page;
      return {
        ...page,
        rows: page.rows.map((row) =>
          hidden.has(row.kind) ? { ...row, amount: 0, amountHidden: true } : row,
        ),
      };
    },
  } as const;
}

// ── paymentChecks (non-cash payments taken by hand, to tick off against the statement) ─────────
//
// Transfer, QRIS and EDC payments the counter recorded by hand, and cash deposited into a bank
// ("Setor ke bank"): the money only exists if the bank's statement shows it. A provider-confirmed
// payment (`PAYMENT_PROVIDERS`) is not here; nor is a cancelled one. `open` is what still needs the owner:
// never checked, or flagged missing.

export const paymentChecksInput = z
  .object({
    open: z.boolean().default(true),
    /** Instead of the open ones: those found on the statement since then (ms), to look over again. */
    matchedSince: z.number().int().nonnegative().optional(),
    /** Instead of the open ones: every one recorded in these days, answered or not (ms). */
    between: z.object({ from: z.number().int(), before: z.number().int() }).strict().optional(),
    limit: z.number().int().min(1).max(500).default(200),
    cursor: z.string().optional(),
  })
  .strict();

const CHECKS_SORT = 'createdAt.asc';

/** Whether a standing kasbon or loss settled this entry (`DEPOSIT_SETTLING_KINDS`). */
function settledDepositExists(eb: ExpressionBuilder<MoneyDatabase, 'moneyEntries'>) {
  return eb.exists(
    eb
      .selectFrom('moneyEntries as s')
      .select('s.id')
      .whereRef('s.relatedEntryId', '=', 'moneyEntries.id')
      .whereRef('s.storeId', '=', 'moneyEntries.storeId')
      .where('s.kind', 'in', [...DEPOSIT_SETTLING_KINDS])
      .where('s.voidedAt', 'is', null),
  );
}

async function paymentChecksHandler(
  input: z.output<typeof paymentChecksInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyEntryRow>> {
  let query = qctx.db
    .selectFrom('moneyEntries')
    .selectAll()
    .where('storeId', '=', storeOf(qctx))
    .where((eb) =>
      eb.or([
        eb('kind', '=', 'payment_received'),
        eb.and([eb('kind', '=', 'cash_moved'), eb('subKind', '=', 'deposit')]),
      ]),
    )
    .where('voidedAt', 'is', null)
    .where('account', 'like', 'account:%')
    // An extra cash drawer is an `account:` too, but its cash is counted, not on a statement.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('moneyAccounts as a')
            .select('a.id')
            .whereRef('a.tenantId', '=', 'moneyEntries.tenantId')
            .where('a.kind', '=', DRAWER_KIND)
            .where(
              sql<boolean>`'account:' || ${sql.ref('a.id')} = ${sql.ref('moneyEntries.account')}`,
            ),
        ),
      ),
    )
    .where('provider', 'is', null)
    // A card payment is checked by its machine's settlement (`cardSettlements`), never one by one;
    // once an owner answered for it alone, it is listed here with that answer.
    .where((eb) =>
      eb.or([
        eb('checkedOutcome', 'is not', null),
        eb.not(
          eb.exists(
            eb
              .selectFrom('moneyAccounts as m')
              .select('m.id')
              .whereRef('m.tenantId', '=', 'moneyEntries.tenantId')
              .where('m.kind', '=', 'edc')
              .where(
                sql<boolean>`'account:' || ${sql.ref('m.id')} = ${sql.ref('moneyEntries.account')}`,
              ),
          ),
        ),
      ]),
    )
    // A deposit found missing and settled as a kasbon or a loss waits on nobody now.
    .where((eb) => eb.not(settledDepositExists(eb)))
    .orderBy('createdAt', 'asc')
    .orderBy('id', 'asc');
  // The store's own QRIS is checked a day at a time (`qrisDays`): here only one found missing.
  if (input.between === undefined && (input.open || input.matchedSince !== undefined)) {
    query = query.where((eb) =>
      eb.or([
        eb('checkedOutcome', '=', 'missing'),
        eb.not(
          eb.exists(
            eb
              .selectFrom('moneyAccounts as q')
              .select('q.id')
              .whereRef('q.tenantId', '=', 'moneyEntries.tenantId')
              .where('q.kind', '=', 'qris')
              .where(
                sql<boolean>`'account:' || ${sql.ref('q.id')} = ${sql.ref('moneyEntries.account')}`,
              ),
          ),
        ),
      ]),
    );
  }
  if (input.matchedSince !== undefined) {
    query = query
      .where('checkedOutcome', '=', 'matched')
      .where('checkedAt', '>=', input.matchedSince);
  } else if (input.between !== undefined) {
    query = query
      .where('createdAt', '>=', input.between.from)
      .where('createdAt', '<', input.between.before);
  } else if (input.open) {
    query = query.where((eb) =>
      eb.or([eb('checkedOutcome', 'is', null), eb('checkedOutcome', '=', 'missing')]),
    );
  }
  if (input.cursor !== undefined) {
    const position = decodeCursor(input.cursor, CHECKS_SORT);
    query = query.where((eb) =>
      keysetPredicate(eb, { column: 'createdAt', idColumn: 'id', position, descending: false }),
    );
  }
  const { rows, nextCursor } = await fetchKeysetPage({
    fetch: (limitPlusOne) => query.limit(limitPlusOne).execute(),
    limit: input.limit,
    sort: CHECKS_SORT,
    cursorValues: (last) => [Number(last.createdAt), last.id],
  });
  return { rows: await entryRows(qctx, rows), nextCursor };
}

export const paymentChecksQuery = {
  name: 'paymentChecks',
  permission: MONEY_PERMISSION.checkPayments,
  input: paymentChecksInput,
  handler: paymentChecksHandler,
} as const;

export const cashHandoversInput = z.object({ createdBy: zUuid.optional() }).strict();

/** The most handovers read at once: what one owner can work through on Perlu dicek. */
const HANDOVERS_MAX = 200;

/**
 * Cash handed to the owner out of a drawer ("Setor ke pemilik") that waits for an owner to say it
 * reached them, or that they said did not and is not settled yet, oldest first. Not the reader's
 * own: nobody confirms their own record. `createdBy` keeps those of one person.
 */
async function cashHandoversHandler(
  input: z.output<typeof cashHandoversInput>,
  qctx: Qctx,
): Promise<QueryPage<MoneyEntryRow>> {
  const rows = await qctx.db
    .selectFrom('moneyEntries')
    .selectAll()
    .where('storeId', '=', storeOf(qctx))
    .where('kind', '=', 'cash_moved')
    .where('subKind', '=', 'withdrawal')
    .where('voidedAt', 'is', null)
    .where('createdBy', '!=', qctx.userId)
    .$if(input.createdBy !== undefined, (query) => query.where('createdBy', '=', input.createdBy!))
    .where((eb) => eb.or([eb('checkedOutcome', 'is', null), eb('checkedOutcome', '=', 'missing')]))
    .where((eb) =>
      eb.or([
        eb('drawer', 'is', null),
        eb('drawer', '=', CASH_ACCOUNT),
        eb.exists(
          eb
            .selectFrom('moneyAccounts as a')
            .select('a.id')
            .whereRef('a.tenantId', '=', 'moneyEntries.tenantId')
            .where('a.kind', '=', DRAWER_KIND)
            .where(
              sql<boolean>`'account:' || ${sql.ref('a.id')} = ${sql.ref('moneyEntries.drawer')}`,
            ),
        ),
      ]),
    )
    .where((eb) => eb.not(settledDepositExists(eb)))
    .orderBy('createdAt', 'asc')
    .orderBy('id', 'asc')
    // One person's are added up, so none is left out.
    .$if(input.createdBy === undefined, (query) => query.limit(HANDOVERS_MAX))
    .execute();
  return { rows: await entryRows(qctx, rows), nextCursor: null };
}

export const cashHandoversQuery = {
  name: 'cashHandovers',
  permission: MONEY_PERMISSION.checkPayments,
  input: cashHandoversInput,
  handler: cashHandoversHandler,
} as const;

/**
 * The documents `openBalances` must look at: those whose receivable is not square, and those with
 * no charge yet (a delivered one is owed its charge, square or not). Each read from an index alone,
 * so a year of settled sales costs little; the rest of a candidate is read by `balancesOf`.
 */
async function openCandidates(qctx: Qctx, store: string): Promise<string[]> {
  const unsquare = await qctx.db
    .selectFrom('moneyLines')
    .select('documentId')
    .where('storeId', '=', store)
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('documentId', 'is not', null)
    .groupBy(['documentKind', 'documentId'])
    .having(sql<number>`SUM(debit - credit)`, '<>', 0)
    .execute();
  const uncharged = await qctx.db
    .selectFrom('moneyEntries')
    .select('documentId')
    .where('storeId', '=', store)
    .where('documentId', 'is not', null)
    .groupBy(['documentKind', 'documentId'])
    .having(sql<number>`MAX(CASE WHEN kind = 'charge_recorded' THEN 1 ELSE 0 END)`, '=', 0)
    .execute();
  return [
    ...new Set(
      [...unsquare, ...uncharged].flatMap((row) =>
        row.documentId === null ? [] : [row.documentId],
      ),
    ),
  ];
}

/** Each of these documents' receivable here, summed, with when it was charged or first paid. */
function balancesOf(qctx: Qctx, store: string, documentIds: readonly string[]) {
  return qctx.db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select([
      'l.documentKind',
      'l.documentId',
      sql<string>`MAX(e.document_label)`.as('documentLabel'),
      sql<string | number>`SUM(l.debit - l.credit)`.as('balance'),
      sql<
        string | number | null
      >`MIN(CASE WHEN e.kind = 'charge_recorded' THEN e.created_at END)`.as('chargedAt'),
      sql<string | number>`MIN(e.created_at)`.as('firstAt'),
    ])
    .where('l.storeId', '=', store)
    .where('l.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('l.documentId', 'in', documentIds)
    .groupBy(['l.documentKind', 'l.documentId'])
    .execute();
}

// ── openBalances (settled documents not square: a customer still owes, or is owed) ─────────────
//
// Owed back happens when more was recorded than was due, as when two offline counters both took
// the rest of one bill. The cash is real, so the ledger keeps it and the owner sees it here. A
// document whose charge was refused (an owner cancelled it on another device while the phone was
// handed over and paid offline) has no charge, yet once delivered what it holds is owed all the same.

export interface OpenBalanceRow {
  readonly documentKind: string;
  readonly documentId: string;
  readonly documentLabel: string;
  /** Above zero the customer owes it ("Belum lunas"); below, the store owes it back. */
  readonly balance: number;
  /** When the phone last went home, the charge was recorded, or the first money came on it. */
  readonly since: number;
  /** Owed back, but a payment on it waits for an owner first (`paymentAwaitsOwner`); else null. */
  readonly awaiting: PaymentAwaiting | null;
}

export const openBalancesInput = z.object({}).strict();

export function createOpenBalancesQuery(sources: MoneyDocumentSources) {
  return {
    name: 'openBalances',
    permission: MONEY_PERMISSION.read,
    input: openBalancesInput,
    handler: async (
      _input: z.output<typeof openBalancesInput>,
      qctx: Qctx,
    ): Promise<QueryPage<OpenBalanceRow>> => {
      const store = storeOf(qctx);
      const groups = [];
      // In chunks: SQLite caps how many values one statement binds.
      const candidates = await openCandidates(qctx, store);
      for (let at = 0; at < candidates.length; at += 400) {
        groups.push(...(await balancesOf(qctx, store, candidates.slice(at, at + 400))));
      }
      const records = await customerRecords(qctx.db, store);
      const deposits = await depositsByCustomer(qctx);
      const overspent = new Set<string>();
      const rows: OpenBalanceRow[] = [];
      for (const group of groups) {
        const documentKind = group.documentKind ?? '';
        let documentId = group.documentId ?? '';
        let balance = Number(group.balance);
        let since = Number(group.chargedAt ?? group.firstAt);
        const lookup = { tenantId: qctx.tenantId, storeId: store, documentId };
        const db = qctx.db as unknown as Kysely<never>;
        const source = sources[documentKind];
        if (documentKind === DEPOSIT_DOCUMENT_KIND) {
          // A deposit is the store's to hold; only one spent past what was in it (two phones
          // offline) is listed, as the customer owes it: once, over all their records.
          documentId = records.kept(documentId);
          balance = -(deposits.get(documentId) ?? 0);
          if (balance <= 0 || overspent.has(documentId)) continue;
          overspent.add(documentId);
        } else if (group.chargedAt === null) {
          // Uncharged: a DP on an unfinished repair is money paid ahead, not a debt. Only a
          // delivered document counts, against the charge it should have had.
          if (source === undefined || !(await source.delivered(db, lookup))) continue;
          balance += (await source.charge(db, lookup))?.amount ?? 0;
        } else if (balance > 0 && source?.owedSince !== undefined) {
          const owedSince = await source.owedSince(db, lookup, since);
          if (owedSince === null) continue;
          since = owedSince;
        }
        if (balance === 0) continue;
        rows.push({
          documentKind,
          documentId,
          documentLabel: group.documentLabel,
          balance,
          since,
          awaiting:
            balance < 0
              ? await paymentAwaitsOwner(qctx.db, store, { kind: documentKind, id: documentId })
              : null,
        });
      }
      return {
        rows: rows.sort((a, b) => a.since - b.since || a.documentId.localeCompare(b.documentId)),
        nextCursor: null,
      };
    },
  } as const;
}

// ── paidTwice (what a flagged payment may repeat) ─────────────────────────────────────────────

/** A payment or refund two devices may both have recorded, and the others it may be the same money as. */
export interface PaidTwice {
  readonly entryId: string;
  readonly others: readonly string[];
}

/**
 * Which of these flagged records still may be recorded twice (rules.ts `otherPaymentsOf`, and
 * `otherRefundsOf` for a refund).
 */
export const paidTwiceQuery = {
  name: 'paidTwice',
  permission: MONEY_PERMISSION.read,
  input: z.object({ entryIds: z.array(zUuid).min(1).max(100) }).strict(),
  handler: async (
    input: { readonly entryIds: readonly string[] },
    qctx: Qctx,
  ): Promise<QueryPage<PaidTwice>> => {
    const rows: PaidTwice[] = [];
    for (const entryId of input.entryIds) {
      const others = [
        ...(await otherPaymentsOf(qctx.db, storeOf(qctx), entryId)),
        ...(await otherRefundsOf(qctx.db, storeOf(qctx), entryId)),
      ];
      if (others.length > 0) rows.push({ entryId, others });
    }
    return { rows, nextCursor: null };
  },
} as const;

// ── countsShrunk (the flagged counts still in doubt) ─────────────────────────────────────────

/**
 * Which of these flagged counts still show less of a difference than the unsettled one before them
 * (rules.ts `countShrankUnsettled`): a payment from between the two that came in later explains it.
 */
export const countsShrunkQuery = {
  name: 'countsShrunk',
  permission: MONEY_PERMISSION.read,
  input: z.object({ countIds: z.array(zUuid).min(1).max(100) }).strict(),
  handler: async (
    input: { readonly countIds: readonly string[] },
    qctx: Qctx,
  ): Promise<QueryPage<string>> => {
    const rows: string[] = [];
    for (const countId of input.countIds) {
      if (await countShrankUnsettled(qctx.db, storeOf(qctx), countId)) rows.push(countId);
    }
    return { rows, nextCursor: null };
  },
} as const;

// ── voidCount (what cancelling a payment counts against a limit) ─────────────────────────────

export const voidCountInput = z.object({ entryId: zUuid }).strict();

/** What cancelling a payment means: what it counts, and whether its money was already found. */
export interface VoidCount {
  readonly counted: number;
  readonly matched: MatchedAs | null;
}

/**
 * What cancelling this payment now would count against a limited role's limit, as its rule counts
 * it; none when it is not a payment of this store that still counts.
 */
export function createVoidCountQuery(sources: MoneyDocumentSources) {
  return {
    name: 'voidCount',
    permission: MONEY_PERMISSION.read,
    input: voidCountInput,
    handler: async (
      input: z.output<typeof voidCountInput>,
      qctx: Qctx,
    ): Promise<QueryPage<VoidCount>> => {
      const entry = await qctx.db
        .selectFrom('moneyEntries')
        .select(['id', 'amount', 'account', 'documentKind', 'documentId'])
        .where('id', '=', input.entryId)
        .where('storeId', '=', storeOf(qctx))
        .where('kind', '=', 'payment_received')
        .where('voidedBy', 'is', null)
        .executeTakeFirst();
      if (entry === undefined) return { rows: [], nextCursor: null };
      // Whenever it is made, the void comes after everything recorded now.
      const scope = {
        tenantId: qctx.tenantId,
        storeId: storeOf(qctx),
        at: Number.MAX_SAFE_INTEGER,
      };
      return {
        rows: [
          {
            counted: await voidCounted(qctx.db, sources, scope, entry),
            matched: await matchedAs(qctx.db, storeOf(qctx), entry.id),
          },
        ],
        nextCursor: null,
      };
    },
  } as const;
}
