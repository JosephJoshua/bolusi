// The `sales` queries, scoped to the runtime-minted tenant and store.
//
// - `priceCategories`: the category list, Umum first. Before an owner saves one, the list is Umum
//   alone at no bon limit, named by the screen in the person's language (`name` null).
// - `customerTerms`: what each asked-for customer of this store buys at: their category (Umum when
//   none, or when theirs was taken off the list) and the bon limit in force.
// - `itemPrices`: each asked-for item's price per category in this store. A store's own price
//   stands over the business's list; an option of a product falls back to the product's prices; a
//   category with neither buys at Umum's price.
import { packOf, type ItemPack } from '../inventory/item-pack.js';
import { serviceItemIds } from '../inventory/service-items.js';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import {
  NO_SYNONYMS,
  searchIndexFor,
  shopSynonyms,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
} from '@bolusi/core';
import { ORDER_READ_MAX_LINES, zMsEpoch, zUuid } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { stockHere } from '../inventory/queries.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { itemSearchFor } from '../inventory/search.js';
import { costedItems } from '../inventory/use-costs.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import { latestHandovers, REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { keptCustomers, type JoinedRecord } from '../repair/queries.js';
import type { RepairDatabase } from '../repair/schema.js';
import { customerSearchFor } from '../repair/search.js';
import { deviceCode } from '../shared/device-code.js';
import {
  customerPhone,
  customerRecords,
  keptCustomerSql,
  underKept,
} from '../shared/same-customer.js';
import { highestRefusedCounter } from '../shared/refused-numbers.js';
import { userNames } from '../shared/user-names.js';
import { DEPOSIT_DOCUMENT_KIND, MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { MoneyDatabase } from '../money/schema.js';
import {
  DEFAULT_BON_DAYS,
  MAX_ORDER_WORDS,
  MAX_RULE_PERCENT,
  MAX_SALE_LINES,
  SALE_NUMBER_PREFIX,
  OPENING_BON_DOCUMENT_KIND,
  SALES_DOCUMENT_KIND,
  SALES_OP,
  SALES_PERMISSION,
  type CashRoundingStep,
} from './constants.js';
import { bonDueAt } from './bon-due.js';
import { otherSalesOfQuote } from './quote-sold-twice.js';
import { bonTermsThen, categoryBonDays } from './bon-history.js';
import {
  loadPrices,
  ownPrice,
  priceKey,
  priceRulesAt,
  rulePercent,
  sellPrice,
  underUmum,
} from './pricing.js';
import type { SaleDiscount } from './operations.js';
import type { SalesDatabase } from './schema.js';
import { amountSaid, bestFits, receiptPart, saleWords, wordHits } from './find-words.js';
import { plainNumber } from '../shared/record-number.js';
import { NOW, warrantyDaysAt } from './warranty-days.js';
import type { SaleSwaps } from './returns.js';
import { returnDaysFrom, saleSwaps, stillBilled } from './sale-ledger.js';
import { openedTerms, termsHeld, type OpenedTerms, type TermsHeld } from './checkout-opened.js';
import { cashRoundingAt } from './cash-rounding.js';
import { claimDeadline, returnDeadline } from './arrived-late.js';
import {
  paketsAt,
  salePaketsWithItems,
  type Paket,
  type PaketItem,
  type SalePaket,
} from './paket.js';
import { learnedItems, orderWordKey, type LearnedWord } from './order-words.js';

type Qctx = QueryContext<SalesDatabase>;

export interface PriceCategoryRow {
  readonly id: string;
  /** Null only for Umum before the list was first saved: the screen names it. */
  readonly name: string | null;
  readonly isUmum: boolean;
  readonly bonLimit: number;
  /** Days a sale's bon may stay unpaid before it is overdue. */
  readonly bonDays: number;
  /** When the list holding this row was saved; null for Umum before the list was ever saved. */
  readonly savedAt: number | null;
}

/** The list version a save edits from: Umum's `savedAt`, which every save writes. */
export function priceCategoriesBasisOf(rows: readonly PriceCategoryRow[]): number | null {
  return rows.find((row) => row.isUmum)?.savedAt ?? null;
}

async function listCategories(qctx: Qctx): Promise<PriceCategoryRow[]> {
  const rows = await qctx.db
    .selectFrom('salesPriceCategories')
    .select(['id', 'name', 'bonLimit', 'bonDays', 'updatedAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('position')
    .execute();
  const listed = rows.map((row) => ({
    id: row.id,
    name: row.name,
    isUmum: row.id === qctx.tenantId,
    bonLimit: Number(row.bonLimit),
    bonDays: Number(row.bonDays),
    savedAt: Number(row.updatedAt),
  }));
  if (listed.some((row) => row.isUmum)) return listed;
  return [
    {
      id: qctx.tenantId,
      name: null,
      isUmum: true,
      bonLimit: 0,
      bonDays: DEFAULT_BON_DAYS,
      savedAt: null,
    },
    ...listed,
  ];
}

export const priceCategoriesInput = z.object({}).strict();

export const priceCategoriesQuery = {
  name: 'priceCategories',
  permission: SALES_PERMISSION.read,
  input: priceCategoriesInput,
  handler: async (
    _input: z.output<typeof priceCategoriesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PriceCategoryRow>> => ({
    rows: await listCategories(qctx),
    nextCursor: null,
  }),
} as const;

export interface CustomerTermsRow {
  readonly customerId: string;
  /** The category they buy at; Umum's is the business's id. */
  readonly categoryId: string;
  /** Their own bon limit, or null when their category's applies. */
  readonly ownBonLimit: number | null;
  /** The limit in force: their own, else their category's. */
  readonly bonLimit: number;
  /**
   * What they still owe on bon at this store: goods, and repaired phones taken home unpaid while
   * they had a bon limit, since the limit is on both together.
   */
  readonly bonOwed: number;
  /** Everything they still owe here: `bonOwed`, and servisan an owner let go unpaid once. */
  readonly owed: number;
  /** Days their category gives a sale's bon before it is overdue. */
  readonly bonDays: number;
  /** Of `bonOwed`, what is past its due date at `now`; 0 when `now` was not asked. */
  readonly bonOverdue: number;
  /** When the oldest bon still open falls due; null when nothing is owed. */
  readonly bonDueAt: number | null;
  /** Money they left with this store ("Titipan") still unspent; 0 for none. */
  readonly deposit: number;
}

export const customerTermsInput = z
  .object({
    customerIds: z.array(zUuid).max(500),
    /** The moment overdue is judged at (the device's clock). */
    now: zMsEpoch.optional(),
  })
  .strict();

export async function customerTermsHandler(
  input: z.output<typeof customerTermsInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerTermsRow>> {
  return { rows: await termsOfCustomers(qctx, input.customerIds, input.now), nextCursor: null };
}

export const handoverBonInput = z
  .object({ customerId: zUuid, ticketId: zUuid, now: zMsEpoch })
  .strict();

/**
 * One customer's terms under the record they are kept under, without what `ticketId` owes itself.
 * One the store has no number for takes nothing on bon.
 */
export async function handoverBonTerms(
  qctx: Qctx,
  customerId: string,
  ticketId: string,
  now?: number,
): Promise<CustomerTermsRow[]> {
  const records = await customerRecords(qctx.db, qctx.storeId ?? '');
  const { open, deposits } = await termsLedgerOf(qctx, records.all(customerId));
  const others = new Map(
    [...open].map(([id, list]) => [id, list.filter((bon) => bon.documentId !== ticketId)]),
  );
  const terms = await termsOfCustomers(qctx, [records.kept(customerId)], now, {
    open: others,
    deposits,
  });
  return (await customerPhone(qctx.db, qctx.storeId ?? '', customerId)) === null
    ? terms.map((row) => ({ ...row, bonLimit: 0 }))
    : terms;
}

/**
 * The bon terms a repaired phone is handed over on ("Bayar nanti"): the customer's, under the record
 * they are kept under, with what they owe besides this servisan itself.
 */
export const handoverBonQuery = {
  name: 'handoverBon',
  permission: REPAIR_PERMISSION.read,
  input: handoverBonInput,
  handler: async (
    { customerId, ticketId, now }: z.output<typeof handoverBonInput>,
    qctx: Qctx,
  ): Promise<QueryPage<CustomerTermsRow>> => ({
    rows: await handoverBonTerms(qctx, customerId, ticketId, now),
    nextCursor: null,
  }),
} as const;

/** Past this many customers the store's whole bon and deposit ledger is read once, not by id. */
const TERMS_BY_ID_MAX = 500;

/** The bon and deposit ledger read for a set of customers (or the whole store when null). */
interface TermsLedger {
  readonly open: ReadonlyMap<string, readonly OpenBon[]>;
  readonly deposits: ReadonlyMap<string, number>;
}

async function termsLedgerOf(
  qctx: Qctx,
  customerIds: readonly string[] | null,
): Promise<TermsLedger> {
  const storeId = qctx.storeId ?? '';
  return {
    open: await bonOpenOf(qctx, storeId, customerIds),
    deposits: await depositBalancesOf(qctx, storeId, customerIds),
  };
}

/**
 * Each customer's terms here, in the order given. Any number of customers: a long list reads the
 * store's ledger once instead of once per page of ids.
 */
export async function termsOfCustomers(
  qctx: Qctx,
  customerIds: readonly string[],
  now?: number,
  ledger?: TermsLedger,
): Promise<CustomerTermsRow[]> {
  if (customerIds.length === 0) return [];
  const storeId = qctx.storeId ?? '';
  const scope = customerIds.length > TERMS_BY_ID_MAX ? null : customerIds;
  const records = await customerRecords(qctx.db, storeId);
  const keptIds = scope?.map((id) => records.kept(id)) ?? null;
  const categories = new Map((await listCategories(qctx)).map((row) => [row.id, row]));
  const umum = categories.get(qctx.tenantId)!;
  // History in order: the last change per customer stands.
  const categoryOf = new Map<string, string | null>();
  let categoryRows = qctx.db
    .selectFrom('salesCustomerCategories')
    .select(['customerId', 'categoryId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .orderBy('setAt')
    .orderBy('id');
  if (keptIds !== null) categoryRows = categoryRows.where('customerId', 'in', keptIds);
  for (const row of await categoryRows.execute()) {
    categoryOf.set(row.customerId, row.categoryId);
  }
  const limitOf = new Map<string, number | null>();
  let limitRows = qctx.db
    .selectFrom('salesCustomerBonLimits')
    .select(['customerId', 'bonLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .orderBy('setAt')
    .orderBy('id');
  if (keptIds !== null) limitRows = limitRows.where('customerId', 'in', keptIds);
  for (const row of await limitRows.execute()) {
    limitOf.set(row.customerId, row.bonLimit === null ? null : Number(row.bonLimit));
  }
  // The price category and limit are those of the record the customer is kept under, as the server
  // judges a sale to any of their records; what is owed and left counts over all of them.
  const { open, deposits } =
    ledger ??
    (await termsLedgerOf(
      qctx,
      scope === null ? null : [...new Set(scope.flatMap((id) => records.all(id)))],
    ));
  const held = underKept(deposits, records);
  return customerIds.map((customerId) => {
    // A category taken off the list since puts its customers back at Umum.
    const kept = records.kept(customerId);
    const category = categories.get(categoryOf.get(kept) ?? '') ?? umum;
    const ownBonLimit = limitOf.get(kept) ?? null;
    const sales = records.all(customerId).flatMap((id) => open.get(id) ?? []);
    const deposit = held.get(kept) ?? 0;
    return customerTermsRow({ customerId, category, ownBonLimit, open: sales, deposit, now });
  });
}

/** One customer's terms from what stands: their category, own limit, open bon and signed deposit. */
export function customerTermsRow({
  customerId,
  category,
  ownBonLimit,
  open,
  deposit,
  now,
}: {
  readonly customerId: string;
  readonly category: PriceCategoryRow;
  readonly ownBonLimit: number | null;
  readonly open: readonly OpenBon[];
  readonly deposit: number;
  readonly now: number | undefined;
}): CustomerTermsRow {
  const bonLimit = ownBonLimit ?? category.bonLimit;
  // Goods are always bon; a servisan is what it was when it went home, not what the limit is now.
  const bons = open.filter((one) => one.bon);
  // A deposit two phones spent offline past what was in it: the customer owes the rest.
  const overspent = Math.max(0, -deposit);
  const sum = (list: readonly OpenBon[]): number => list.reduce((all, bon) => all + bon.owed, 0);
  return {
    customerId,
    categoryId: category.id,
    ownBonLimit,
    bonLimit,
    bonOwed: sum(bons) + overspent,
    owed: sum(open) + overspent,
    bonDays: category.bonDays,
    bonOverdue: now === undefined ? 0 : sum(bons.filter((bon) => bon.dueOn <= now)),
    bonDueAt: bons.length === 0 ? null : Math.min(...bons.map((bon) => bon.dueOn)),
    deposit: Math.max(0, deposit),
  };
}

/**
 * What each customer (all of this store's when null) has left with it as a deposit: the receivable
 * on their deposit document, paid in less what paid their sales or went back (money/rules.ts
 * `depositLeft` reads one the same way). Only those with something left.
 */
export async function depositsOf(
  qctx: Qctx,
  storeId: string,
  customerIds: readonly string[] | null,
): Promise<ReadonlyMap<string, number>> {
  return new Map(
    [...(await depositBalancesOf(qctx, storeId, customerIds))].filter(([, left]) => left > 0),
  );
}

/**
 * Each customer's deposit as the ledger holds it, signed: above zero what is left, below zero what
 * two phones offline spent past it, which the customer owes. Only those not at zero. `at` reads it
 * as it stood then.
 */
async function depositBalancesOf(
  qctx: Qctx,
  storeId: string,
  customerIds: readonly string[] | null,
  at?: number,
): Promise<ReadonlyMap<string, number>> {
  const db = qctx.db as unknown as Kysely<MoneyDatabase>;
  let query = db
    .selectFrom('moneyLines')
    .select(['documentId', sql<string | number>`COALESCE(SUM(credit - debit), 0)`.as('left')])
    .where('storeId', '=', storeId)
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .groupBy('documentId');
  if (customerIds !== null) query = query.where('documentId', 'in', [...customerIds]);
  if (at !== undefined) query = query.where('at', '<=', at);
  const left = new Map<string, number>();
  for (const row of await query.execute()) {
    const amount = Number(row.left);
    if (row.documentId !== null && amount !== 0) left.set(row.documentId, amount);
  }
  return left;
}

export interface OpenBon {
  /** The sale, the servisan taken home unpaid, or the bon from before Bolusi. */
  readonly documentId: string;
  /** False for a servisan taken home by a customer without a bon limit then: an owner's one-off. */
  readonly bon: boolean;
  /** When it was sold, or a servisan last went home. */
  readonly soldAt: number;
  readonly owed: number;
  /**
   * A bon from before Bolusi falls due when the owner said, any other by the days of the category it
   * was taken at: moving the customer to another one leaves it as it was.
   */
  readonly dueOn: number;
}

/**
 * What each customer here still owes: the receivable left on each sale's and each servisan's money
 * document (not yet paid back from Kas), and what they owed from before Bolusi. Read from the ledger, so a
 * payment counts at once.
 */
async function bonOpenOf(
  qctx: Qctx,
  storeId: string,
  customerIds: readonly string[] | null,
): Promise<ReadonlyMap<string, readonly OpenBon[]>> {
  const db = qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>;
  let query = db
    .selectFrom('moneyLines')
    .innerJoin('salesSales', 'salesSales.id', 'moneyLines.documentId')
    .select([
      'salesSales.id as saleId',
      'salesSales.customerId as customerId',
      'salesSales.soldAt as soldAt',
      'salesSales.categoryId as categoryId',
      sql<string | number>`COALESCE(SUM(money_lines.debit - money_lines.credit), 0)`.as('owed'),
    ])
    .where('moneyLines.storeId', '=', storeId)
    .where('moneyLines.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('moneyLines.documentKind', '=', SALES_DOCUMENT_KIND)
    .where('salesSales.tenantId', '=', qctx.tenantId)
    .where('salesSales.customerId', 'is not', null)
    .groupBy([
      'salesSales.id',
      'salesSales.customerId',
      'salesSales.soldAt',
      'salesSales.categoryId',
    ]);
  if (customerIds !== null) query = query.where('salesSales.customerId', 'in', [...customerIds]);
  const daysOf = await categoryBonDays(qctx);
  const open = new Map<string, OpenBon[]>();
  for (const row of await query.execute()) {
    const owed = Number(row.owed);
    if (row.customerId === null || owed <= 0) continue;
    const list = open.get(row.customerId) ?? [];
    list.push({
      documentId: row.saleId,
      bon: true,
      soldAt: Number(row.soldAt),
      owed,
      dueOn: bonDueAt(Number(row.soldAt), daysOf(row.categoryId)),
    });
    open.set(row.customerId, list);
  }
  let opening = db
    .selectFrom('moneyLines')
    .innerJoin('salesOpeningBons', 'salesOpeningBons.id', 'moneyLines.documentId')
    .select([
      'salesOpeningBons.id as bonId',
      'salesOpeningBons.customerId as customerId',
      'salesOpeningBons.recordedAt as recordedAt',
      'salesOpeningBons.dueOn as dueOn',
      sql<string | number>`COALESCE(SUM(money_lines.debit - money_lines.credit), 0)`.as('owed'),
    ])
    .where('moneyLines.storeId', '=', storeId)
    .where('moneyLines.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('moneyLines.documentKind', '=', OPENING_BON_DOCUMENT_KIND)
    .where('salesOpeningBons.tenantId', '=', qctx.tenantId)
    .groupBy([
      'salesOpeningBons.id',
      'salesOpeningBons.customerId',
      'salesOpeningBons.recordedAt',
      'salesOpeningBons.dueOn',
    ]);
  if (customerIds !== null) {
    opening = opening.where('salesOpeningBons.customerId', 'in', [...customerIds]);
  }
  for (const row of await opening.execute()) {
    const owed = Number(row.owed);
    if (owed <= 0) continue;
    const list = open.get(row.customerId) ?? [];
    list.push({
      documentId: row.bonId,
      bon: true,
      soldAt: Number(row.recordedAt),
      owed,
      dueOn: Number(row.dueOn),
    });
    open.set(row.customerId, list);
  }
  for (const row of await repairsOwed(qctx, storeId, customerIds)) {
    const list = open.get(row.customerId) ?? [];
    list.push({
      documentId: row.ticketId,
      bon: row.bon,
      soldAt: row.since,
      owed: row.owed,
      dueOn: row.dueOn,
    });
    open.set(row.customerId, list);
  }
  return open;
}

/**
 * Servisan these customers took home and still owe on. One whose handover was taken back is in the
 * store again, so what it cost is no debt until it goes home, and then it counts from that day.
 */
export async function repairsOwed(
  qctx: Qctx,
  storeId: string,
  customerIds: readonly string[] | null,
): Promise<
  readonly {
    readonly ticketId: string;
    readonly customerId: string;
    readonly since: number;
    readonly owed: number;
    readonly bon: boolean;
    /** When it falls due as bon, by the category its customer bought at when it went home. */
    readonly dueOn: number;
  }[]
> {
  const db = qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>;
  let repairs = db
    .selectFrom('moneyLines')
    .innerJoin('moneyEntries', 'moneyEntries.id', 'moneyLines.entryId')
    .innerJoin('repairTickets', 'repairTickets.id', 'moneyLines.documentId')
    .select([
      'repairTickets.id as ticketId',
      'repairTickets.customerId as customerId',
      // Since when it is owed, as Kas lists it (money/queries.ts, `balancesOf`).
      sql<
        string | number
      >`COALESCE(MIN(CASE WHEN money_entries.kind = 'charge_recorded' THEN money_entries.created_at END), MIN(money_entries.created_at))`.as(
        'chargedAt',
      ),
      sql<string | number>`COALESCE(SUM(money_lines.debit - money_lines.credit), 0)`.as('owed'),
    ])
    .where('moneyLines.storeId', '=', storeId)
    .where('moneyLines.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('moneyLines.documentKind', '=', REPAIR_DOCUMENT_KIND)
    .where('repairTickets.tenantId', '=', qctx.tenantId)
    .where('repairTickets.location', '!=', 'in_store')
    .groupBy(['repairTickets.id', 'repairTickets.customerId']);
  if (customerIds !== null) {
    repairs = repairs.where('repairTickets.customerId', 'in', [...customerIds]);
  }
  // A DP paid ahead on a servisan still in work is money held, not a debt.
  const owing = (await repairs.execute()).filter((row) => Number(row.owed) > 0);
  if (owing.length === 0) return [];
  const handed = await latestHandovers(
    qctx.db,
    storeId,
    owing.map((row) => row.ticketId),
  );
  // Goes by the record it was taken in under, or the one that is joined into, as the counter's
  // handover does (`customerBonLimit`).
  const records = await customerRecords(qctx.db, storeId);
  const termsThen = await bonTermsThen(qctx, [
    ...new Set(owing.flatMap((row) => [row.customerId, records.kept(row.customerId)])),
  ]);
  const daysOf = await categoryBonDays(qctx);
  return owing.map((row) => {
    const since = handed.get(row.ticketId) ?? Number(row.chargedAt);
    const [own, kept] = [row.customerId, records.kept(row.customerId)].map((id) =>
      termsThen(id, since),
    );
    const terms = kept!.limit > 0 ? kept! : own!;
    return {
      ticketId: row.ticketId,
      customerId: row.customerId,
      since,
      owed: Number(row.owed),
      bon: terms.limit > 0,
      dueOn: bonDueAt(since, daysOf(terms.categoryId)),
    };
  });
}

// ── bonOverLimit (customers of this store owing more on bon than their limit) ───────────────────
// A sale is refused only when its own bon passes the limit; several sales made offline, each within
// it, can still add up past it. Counted here so an owner or Manajer sees them in Perlu dicek.

export interface BonOverLimitRow {
  readonly customerId: string;
  readonly name: string;
  readonly bonOwed: number;
  readonly bonLimit: number;
}

export const bonOverLimitInput = z.object({}).strict();

export async function bonOverLimitHandler(
  _input: z.output<typeof bonOverLimitInput>,
  qctx: Qctx,
): Promise<QueryPage<BonOverLimitRow>> {
  const ledger = await termsLedgerOf(qctx, null);
  const records = await customerRecords(qctx.db, qctx.storeId ?? '');
  const owing = [
    ...new Set(
      [
        ...ledger.open.keys(),
        ...[...ledger.deposits].filter(([, left]) => left < 0).map(([customerId]) => customerId),
      ].map((id) => records.kept(id)),
    ),
  ];
  const rows: BonOverLimitRow[] = [];
  for (const row of await termsOfCustomers(qctx, owing, undefined, ledger)) {
    if (row.bonOwed > row.bonLimit) {
      rows.push({
        customerId: row.customerId,
        name: '',
        bonOwed: row.bonOwed,
        bonLimit: row.bonLimit,
      });
    }
  }
  return { rows: await withNames(qctx, rows), nextCursor: null };
}

/** Each customer's name, as Perlu dicek lists them. */
async function withNames<Row extends { readonly customerId: string; readonly name: string }>(
  qctx: Qctx,
  rows: readonly Row[],
): Promise<Row[]> {
  if (rows.length === 0) return [];
  const names = new Map(
    (
      await qctx.db
        .selectFrom('repairCustomers')
        .select(['id', 'name'])
        .where('tenantId', '=', qctx.tenantId)
        .where(
          'id',
          'in',
          rows.map((row) => row.customerId),
        )
        .execute()
    ).map((row) => [row.id, row.name]),
  );
  return rows.map((row) => ({ ...row, name: names.get(row.customerId) ?? '' }));
}

export const bonOverLimitQuery = {
  name: 'bonOverLimit',
  permission: SALES_PERMISSION.setCustomerCategory,
  input: bonOverLimitInput,
  handler: bonOverLimitHandler,
} as const;

// ── bonOverdue (customers of this store with bon past its due date) ──────────────────────────────
// The sale screen offers no new bon to them, but a payment made on another phone offline may not be
// here yet, so nothing is refused on the server: an owner or Manajer sees them in Perlu dicek.

export interface BonOverdueRow {
  readonly customerId: string;
  readonly name: string;
  readonly bonOverdue: number;
  readonly bonDueAt: number;
}

export const bonOverdueInput = z.object({ now: zMsEpoch }).strict();

export async function bonOverdueHandler(
  input: z.output<typeof bonOverdueInput>,
  qctx: Qctx,
): Promise<QueryPage<BonOverdueRow>> {
  const ledger = await termsLedgerOf(qctx, null);
  const records = await customerRecords(qctx.db, qctx.storeId ?? '');
  const owing = [...new Set([...ledger.open.keys()].map((id) => records.kept(id)))];
  const rows: BonOverdueRow[] = [];
  for (const row of await termsOfCustomers(qctx, owing, input.now, ledger)) {
    if (row.bonOverdue > 0 && row.bonDueAt !== null) {
      rows.push({
        customerId: row.customerId,
        name: '',
        bonOverdue: row.bonOverdue,
        bonDueAt: row.bonDueAt,
      });
    }
  }
  rows.sort((a, b) => a.bonDueAt - b.bonDueAt);
  return { rows: await withNames(qctx, rows), nextCursor: null };
}

export const bonOverdueQuery = {
  name: 'bonOverdue',
  permission: SALES_PERMISSION.setCustomerCategory,
  input: bonOverdueInput,
  handler: bonOverdueHandler,
} as const;

export const customerTermsQuery = {
  name: 'customerTerms',
  permission: SALES_PERMISSION.read,
  input: customerTermsInput,
  handler: customerTermsHandler,
} as const;

export interface CategoryPrice {
  readonly categoryId: string;
  /** What a customer in this category pays here; null when neither it nor Umum has a price. */
  readonly price: number | null;
  /** The business's list price for this category, or null when not set. */
  readonly listPrice: number | null;
  /** This store's own price for this category, or null when it follows the list. */
  readonly storePrice: number | null;
  /** True when this category has no price of its own and no rule, so it buys at Umum's. */
  readonly fromUmum: boolean;
  /** The percent under Umum's price it buys at where it has no price of its own; null: no rule. */
  readonly rulePercent: number | null;
  /** For an option of a product: its own list price, apart from the product's; else null. */
  readonly optionList: number | null;
  /** For an option of a product: this store's own price for it alone; else null. */
  readonly optionStore: number | null;
  /** For an option of a product: what the product charges in this category here; else null. */
  readonly productPrice: number | null;
}

export interface ItemPricesRow {
  readonly itemId: string;
  /** Every category on the list, in its order, Umum first. */
  readonly prices: readonly CategoryPrice[];
  /** This store's stock of it now; null for Jasa, which keeps none. */
  readonly onHand: number | null;
  /** How it comes in a box, for a cart counted in boxes; null for none. */
  readonly pack: ItemPack | null;
  /** The product it is an option of; null for an item without options. */
  readonly productId: string | null;
}

/** Items one `itemPrices` read takes. */
export const MAX_ITEMS_ASKED = 500;

export const itemPricesInput = z.object({ itemIds: z.array(zUuid).max(MAX_ITEMS_ASKED) }).strict();

async function itemPricesHandler(
  input: z.output<typeof itemPricesInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemPricesRow>> {
  if (input.itemIds.length === 0) return { rows: [], nextCursor: null };
  const categories = await listCategories(qctx);
  const key = priceKey;
  const [prices, stock, services, items] = await Promise.all([
    loadPrices(qctx.db, qctx, input.itemIds),
    stockHere(qctx, input.itemIds),
    serviceItemIds(qctx.db, qctx.tenantId, input.itemIds),
    qctx.db
      .selectFrom('inventoryItems')
      .select(['id', 'packName', 'packSize'])
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', input.itemIds)
      .execute(),
  ]);
  const packs = new Map(items.map((item) => [item.id, packOf(item)]));
  const { productOf, list, store } = prices;
  const rows = input.itemIds.map((itemId) => {
    const product = productOf.get(itemId);
    // This item's price in a map, else its product's.
    const of = (prices: ReadonlyMap<string, number>, categoryId: string): number | null =>
      prices.get(key(itemId, categoryId)) ??
      (product === undefined ? undefined : prices.get(key(product, categoryId))) ??
      null;
    const own = (categoryId: string): number | null => ownPrice(prices, itemId, categoryId);
    const umum = own(qctx.tenantId);
    const ofProduct = (categoryId: string): number | null =>
      product === undefined
        ? null
        : (store.get(key(product, categoryId)) ?? list.get(key(product, categoryId)) ?? null);
    const productUmum = ofProduct(qctx.tenantId);
    return {
      itemId,
      onHand: services.has(itemId) ? null : (stock.get(itemId) ?? 0),
      pack: packs.get(itemId) ?? null,
      productId: product ?? null,
      prices: categories.map((category) => {
        const price = own(category.id);
        const percent = rulePercent(prices, itemId, category.id);
        return {
          categoryId: category.id,
          price: sellPrice(prices, itemId, category.id, qctx.tenantId),
          listPrice: of(list, category.id),
          storePrice: of(store, category.id),
          fromUmum: price === null && percent === null && !category.isUmum && umum !== null,
          rulePercent: percent,
          optionList: product === undefined ? null : (list.get(key(itemId, category.id)) ?? null),
          optionStore: product === undefined ? null : (store.get(key(itemId, category.id)) ?? null),
          productPrice:
            ofProduct(category.id) ??
            (productUmum === null || percent === null
              ? productUmum
              : underUmum(productUmum, percent)),
        };
      }),
    };
  });
  return { rows, nextCursor: null };
}

export const itemPricesQuery = {
  name: 'itemPrices',
  permission: SALES_PERMISSION.read,
  input: itemPricesInput,
  handler: itemPricesHandler,
} as const;

/** One item category, or the items in none, and how far under Umum each price category buys it. */
export interface PriceRuleRow {
  /** `inventory_categories.id`, or the business's id for items filed under none. */
  readonly itemCategoryId: string;
  /** Null for the items filed under none. */
  readonly name: string | null;
  /** Jasa: what is in it is a service, not goods. */
  readonly service: boolean;
  /** Items on the list in it. */
  readonly items: number;
  /** Price category to its percent under Umum; absent where it buys at Umum's price. */
  readonly percents: ReadonlyMap<string, number>;
  /** An item in it with a price, to show what a percent comes to; null when none has one. */
  readonly example: { readonly name: string; readonly umum: number } | null;
}

export const priceRulesInput = z.object({}).strict();

/** An item on the list with what Umum pays for it here, or null. */
export interface UmumPriced {
  readonly id: string;
  readonly name: string;
  readonly itemCategoryId: string;
  readonly umum: number | null;
}

/** Every item still sold, by name, at Umum's price here. */
async function umumPriced(qctx: Qctx): Promise<UmumPriced[]> {
  const items = await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'productId', 'categoryId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('name')
    .execute();
  const list = new Map<string, number>();
  const store = new Map<string, number>();
  for (const row of await qctx.db
    .selectFrom('salesPrices')
    .select(['itemId', 'price'])
    .where('tenantId', '=', qctx.tenantId)
    .where('categoryId', '=', qctx.tenantId)
    .execute()) {
    list.set(row.itemId, Number(row.price));
  }
  for (const row of await qctx.db
    .selectFrom('salesStorePrices')
    .select(['itemId', 'price'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('categoryId', '=', qctx.tenantId)
    .execute()) {
    store.set(row.itemId, Number(row.price));
  }
  return items.map((item) => {
    const of = (map: ReadonlyMap<string, number>): number | undefined =>
      map.get(item.id) ?? (item.productId === null ? undefined : map.get(item.productId));
    return {
      id: item.id,
      name: item.name,
      itemCategoryId: item.categoryId ?? qctx.tenantId,
      umum: of(store) ?? of(list) ?? null,
    };
  });
}

/** The item categories in use, by name, then the items in none, each with its rules. */
async function priceRulesHandler(
  _input: z.output<typeof priceRulesInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceRuleRow>> {
  const categories = await qctx.db
    .selectFrom('inventoryCategories')
    .select(['id', 'name', 'service'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('name')
    .execute();
  const rules = await priceRulesAt(qctx.db, qctx.tenantId);
  const priceCategories = await listCategories(qctx);
  return {
    rows: priceRuleRows({
      businessId: qctx.tenantId,
      categories: categories.map(({ id, name, service }) => ({
        id,
        name,
        service: Number(service) === 1,
      })),
      items: await umumPriced(qctx),
      priceCategories,
      percentOf: (itemCategoryId, categoryId) =>
        rules.get(priceKey(itemCategoryId, categoryId)) ?? null,
    }),
    nextCursor: null,
  };
}

/** Each item category (by name) and the items in none, with its rules and an item to show them on. */
export function priceRuleRows({
  businessId,
  categories,
  items: listed,
  priceCategories,
  percentOf,
}: {
  readonly businessId: string;
  readonly categories: readonly {
    readonly id: string;
    readonly name: string;
    readonly service: boolean;
  }[];
  readonly items: readonly UmumPriced[];
  readonly priceCategories: readonly PriceCategoryRow[];
  readonly percentOf: (itemCategoryId: string, categoryId: string) => number | null;
}): PriceRuleRow[] {
  const byCategory = new Map<string, UmumPriced[]>();
  for (const item of listed) {
    const held = byCategory.get(item.itemCategoryId);
    if (held === undefined) byCategory.set(item.itemCategoryId, [item]);
    else held.push(item);
  }
  const rows = [
    ...categories.map((row) => ({ ...row, name: row.name as string | null })),
    { id: businessId, name: null, service: false },
  ].map(({ id, name, service }): PriceRuleRow => {
    const items = byCategory.get(id) ?? [];
    const priced = items.filter((item) => item.umum !== null).sort((a, b) => a.umum! - b.umum!);
    // The one in the middle by price stands for the rest.
    const middle = priced[Math.floor(priced.length / 2)];
    return {
      itemCategoryId: id,
      name,
      service,
      items: items.length,
      percents: new Map(
        priceCategories.flatMap((category) => {
          const percent = percentOf(id, category.id);
          return percent === null ? [] : [[category.id, percent] as const];
        }),
      ),
      example: middle === undefined ? null : { name: middle.name, umum: middle.umum! },
    };
  });
  return rows.filter((row) => row.name !== null || row.items > 0 || row.percents.size > 0);
}

export const priceRulesQuery = {
  name: 'priceRules',
  permission: SALES_PERMISSION.read,
  input: priceRulesInput,
  handler: priceRulesHandler,
} as const;

/**
 * Whether every price category beside Umum has prices of its own, by a rule or by an item. Not set
 * while Umum is the only one: a reseller then pays what everyone pays.
 */
export const resellerPricesSetQuery = {
  name: 'resellerPricesSet',
  permission: SALES_PERMISSION.read,
  input: priceRulesInput,
  handler: async (
    _input: z.output<typeof priceRulesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly set: boolean }>> => {
    const others = (await listCategories(qctx)).filter((row) => !row.isUmum);
    const rules = [...(await priceRulesAt(qctx.db, qctx.tenantId)).keys()];
    let set = others.length > 0;
    for (const { id } of others) {
      if (!set) break;
      if (rules.some((key) => key.endsWith(priceKey('', id)))) continue;
      const own = await qctx.db
        .selectFrom('salesPrices')
        .select('itemId')
        .where('tenantId', '=', qctx.tenantId)
        .where('categoryId', '=', id)
        .limit(1)
        .executeTakeFirst();
      const here = await qctx.db
        .selectFrom('salesStorePrices')
        .select('itemId')
        .where('tenantId', '=', qctx.tenantId)
        .where('storeId', '=', qctx.storeId ?? '')
        .where('categoryId', '=', id)
        .limit(1)
        .executeTakeFirst();
      set = own !== undefined || here !== undefined;
    }
    return { rows: [{ set }], nextCursor: null };
  },
} as const;

/** The items of one item category that a rule would sell under what they cost this store. */
export interface PriceRuleCostRow {
  readonly itemCategoryId: string;
  /** Each item with a cost, and the smallest percent that sells it under that cost. */
  readonly belowFrom: readonly { readonly name: string; readonly percent: number }[];
}

/** The smallest whole percent off `umum` that comes to less than `cost`; null up to the most. */
function belowCostFrom(umum: number, cost: number): number | null {
  for (let percent = 1; percent <= MAX_RULE_PERCENT; percent += 1) {
    if (underUmum(umum, percent) < cost) return percent;
  }
  return null;
}

async function priceRuleCostsHandler(
  _input: z.output<typeof priceRulesInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceRuleCostRow>> {
  const costed = await costedItems(
    qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
    { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
    'all',
  );
  return {
    rows: priceRuleCostRows(
      await umumPriced(qctx),
      (itemId) => costed.get(itemId)?.fold.average ?? null,
    ),
    nextCursor: null,
  };
}

export function priceRuleCostRows(
  items: readonly UmumPriced[],
  costOf: (itemId: string) => number | null,
): PriceRuleCostRow[] {
  const below = new Map<string, { name: string; percent: number }[]>();
  for (const item of items) {
    const cost = costOf(item.id);
    if (item.umum === null || cost === null) continue;
    const percent = belowCostFrom(item.umum, cost);
    if (percent === null) continue;
    const from = { name: item.name, percent };
    const held = below.get(item.itemCategoryId);
    if (held === undefined) below.set(item.itemCategoryId, [from]);
    else held.push(from);
  }
  return [...below].map(([itemCategoryId, belowFrom]) => ({ itemCategoryId, belowFrom }));
}

/** For people who may see buy prices, as the warning under a typed price is. */
export const priceRuleCostsQuery = {
  name: 'priceRuleCosts',
  permission: INVENTORY_PERMISSION.readCost,
  input: priceRulesInput,
  handler: priceRuleCostsHandler,
} as const;

// ── sales ──────────────────────────────────────────────────────────────────────────────────────

export const nextSaleNumberInput = z.object({ deviceId: z.string().min(1) }).strict();

/** The next `J-<device code>-<counter>` for this device, as servisan numbers are minted. */
async function nextSaleNumberHandler(
  input: z.output<typeof nextSaleNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly saleNumber: string }>> {
  const prefix = `${SALE_NUMBER_PREFIX}${deviceCode(input.deviceId)}-`;
  // A cart opened for a QR payment holds its number too, rung up or not.
  const [sold, carts, refused] = await Promise.all([
    maxSaleCounter(qctx.db, 'salesSales', qctx, prefix).executeTakeFirst(),
    maxSaleCounter(qctx.db, 'salesCheckouts', qctx, prefix).executeTakeFirst(),
    highestRefusedCounter(
      qctx.db,
      [SALES_OP.saleRecorded, SALES_OP.checkoutOpened],
      'saleNumber',
      prefix,
    ),
  ]);
  const highest = Math.max(Number(sold?.counter ?? 0), Number(carts?.counter ?? 0), refused);
  return {
    rows: [{ saleNumber: `${prefix}${String(highest + 1).padStart(4, '0')}` }],
    nextCursor: null,
  };
}

/**
 * The highest counter after `J-<code>-` in one store's sales or open carts: one index seek
 * (client migration 98). Only well-formed numbers (4 to 9 digits) count. Exported so a test can
 * check its plan.
 */
export function maxSaleCounter(
  db: Qctx['db'],
  table: 'salesSales' | 'salesCheckouts',
  scope: { readonly tenantId: string; readonly storeId: string | null },
  prefix: string,
) {
  return db
    .selectFrom(table)
    .select(
      sql<
        number | null
      >`MAX(CASE WHEN length(sale_number) BETWEEN 10 AND 15 AND substr(sale_number, 7) NOT GLOB '*[^0-9]*' THEN CAST(substr(sale_number, 7) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId ?? '')
    .where(sql<string>`substr(sale_number, 1, 6)`, '=', prefix);
}

export const saleCheckoutInput = z.object({ checkoutId: zUuid }).strict();

export interface CheckoutCart {
  readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
  readonly discount: SaleDiscount | null;
  /** "Penawaran": the quote the cart was made from; absent when none. */
  readonly quoteId?: string;
}

export interface SaleCheckoutRow {
  readonly id: string;
  readonly saleNumber: string;
  readonly total: number;
  readonly customerId: string | null;
  /** The cart as it was last opened; null when an app before carts were kept opened it. */
  readonly cart: CheckoutCart | null;
  /**
   * The prices and pakets it was opened on (`openedTerms`), and how long a payment its provider
   * confirmed holds them (`termsHeld`); null for a cart no such payment came in for.
   */
  readonly terms: (OpenedTerms & TermsHeld) | null;
}

function checkoutCart(json: string | null): CheckoutCart | null {
  return json === null ? null : (JSON.parse(json) as CheckoutCart);
}

/** A cart opened here for a QR payment, as the last `checkout_opened` left it. */
async function saleCheckoutHandler(
  input: z.output<typeof saleCheckoutInput>,
  qctx: Qctx,
): Promise<QueryPage<SaleCheckoutRow>> {
  const row = await qctx.db
    .selectFrom('salesCheckouts')
    .select(['id', 'saleNumber', 'total', 'customerId', 'cartJson', 'openedAt'])
    .where('id', '=', input.checkoutId)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const checkout = {
    id: row.id,
    saleNumber: row.saleNumber,
    total: Number(row.total),
    customerId: row.customerId,
    cart: checkoutCart(row.cartJson),
  };
  const scope = { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' };
  const cart = { ...checkout, openedAt: Number(row.openedAt) };
  const held = await termsHeld(qctx.db, scope.storeId, cart);
  const opened =
    held === null
      ? null
      : await openedTerms(qctx.db as unknown as Kysely<SalesDatabase>, scope, cart);
  const terms = held === null || opened === null ? null : { ...opened, ...held };
  return { rows: [{ ...checkout, terms }], nextCursor: null };
}

// ── lostCarts (carts paid by QR and not rung up) ─────────────────────────────────────────────────
// A cart lives on the device that rings it up. If that device loses it after the customer paid by
// QR (a wiped phone, a broken PC), the money is in, the goods left, and no sale says so. The cart
// was opened on the server with its goods, so any device of the store can ring it up, and Perlu
// dicek counts the ones left too long (Joseph 2026-12-10).

/** How long a paid cart may wait before it counts as lost: a paid cart is saved in seconds. */
export const LOST_CART_AFTER_MS = 5 * 60_000;

export interface LostCartLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  /** Null for Jasa, which keeps no stock. */
  readonly onHand: number | null;
}

export interface LostCartRow {
  readonly id: string;
  readonly saleNumber: string;
  /** What the cart came to when it was last opened. */
  readonly total: number;
  readonly paid: number;
  readonly customer: SaleCustomerRow | null;
  /** Its goods, as named now; null when an app before carts were kept opened it. */
  readonly lines: readonly LostCartLine[] | null;
  readonly discount: SaleDiscount | null;
  /** "Penawaran": the quote the cart was made from; null when none. */
  readonly quoteId: string | null;
  readonly openedByName: string | null;
  /** When the first payment came in. */
  readonly paidAt: number;
}

export const lostCartsInput = z.object({ paidBefore: zMsEpoch }).strict();

/**
 * This store's carts opened for a QR and paid, with no sale rung up for them, whose first payment
 * came in before `paidBefore`: oldest first.
 */
async function lostCartsHandler(
  input: z.output<typeof lostCartsInput>,
  qctx: Qctx,
): Promise<QueryPage<LostCartRow>> {
  const db = qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>;
  const storeId = qctx.storeId ?? '';
  const carts = await db
    .selectFrom('salesCheckouts as c')
    .innerJoin('moneyLines as l', (join) =>
      join
        .onRef('l.documentId', '=', 'c.id')
        .on('l.documentKind', '=', SALES_DOCUMENT_KIND)
        .on('l.account', '=', SYSTEM_ACCOUNT.receivable)
        .on('l.storeId', '=', storeId),
    )
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .leftJoin('salesSales as s', 's.id', 'c.id')
    .select([
      'c.id',
      'c.saleNumber',
      'c.total',
      'c.customerId',
      'c.cartJson',
      'c.openedBy',
      sql<string | number>`SUM(l.credit - l.debit)`.as('paid'),
      sql<string | number>`MIN(e.created_at)`.as('paidAt'),
    ])
    .where('c.tenantId', '=', qctx.tenantId)
    .where('c.storeId', '=', storeId)
    .where('s.id', 'is', null)
    .groupBy(['c.id', 'c.saleNumber', 'c.total', 'c.customerId', 'c.cartJson', 'c.openedBy'])
    .having(sql<boolean>`SUM(l.credit - l.debit) > 0`)
    .having(sql<boolean>`MIN(e.created_at) <= ${input.paidBefore}`)
    .execute();
  if (carts.length === 0) return { rows: [], nextCursor: null };

  const cartOf = new Map(carts.map((cart) => [cart.id, checkoutCart(cart.cartJson)]));
  const itemIds = [
    ...new Set(
      [...cartOf.values()].flatMap((kept) => (kept?.lines ?? []).map((line) => line.itemId)),
    ),
  ];
  const items = new Map<string, SaleItemRow>();
  for (let at = 0; at < itemIds.length; at += MAX_SALE_LINES) {
    const page = await saleItemsHandler({ itemIds: itemIds.slice(at, at + MAX_SALE_LINES) }, qctx);
    for (const row of page.rows) items.set(row.id, row);
  }
  const stock = await stockHere(qctx, itemIds);
  const customerIds = carts.map((cart) => cart.customerId).filter((id) => id !== null);
  const customers = new Map(
    customerIds.length === 0
      ? []
      : (
          await db
            .selectFrom('repairCustomers')
            .select(['id', 'name', 'phone'])
            .where('tenantId', '=', qctx.tenantId)
            .where('id', 'in', customerIds)
            .execute()
        ).map((row) => [row.id, row]),
  );
  const categories = new Map(
    (await termsOfCustomers(qctx, customerIds)).map((row) => [row.customerId, row.categoryId]),
  );
  const people = await userNames(
    qctx.db,
    carts.map((cart) => cart.openedBy),
  );

  const rows = carts.map((cart): LostCartRow => {
    const kept = cartOf.get(cart.id) ?? null;
    const customer = cart.customerId === null ? undefined : customers.get(cart.customerId);
    return {
      id: cart.id,
      saleNumber: cart.saleNumber,
      total: Number(cart.total),
      paid: Number(cart.paid),
      customer:
        customer === undefined
          ? null
          : { ...customer, categoryId: categories.get(customer.id) ?? qctx.tenantId },
      lines:
        kept === null
          ? null
          : kept.lines
              .filter((line) => items.has(line.itemId))
              .map((line) => ({
                ...line,
                name: items.get(line.itemId)!.name,
                onHand: items.get(line.itemId)!.service ? null : (stock.get(line.itemId) ?? 0),
              })),
      discount: kept?.discount ?? null,
      quoteId: kept?.quoteId ?? null,
      openedByName: people.get(cart.openedBy) ?? null,
      paidAt: Number(cart.paidAt),
    };
  });
  return {
    rows: rows.sort((a, b) => a.paidAt - b.paidAt || a.id.localeCompare(b.id)),
    nextCursor: null,
  };
}

export const lostCartsQuery = {
  name: 'lostCarts',
  permission: SALES_PERMISSION.sell,
  input: lostCartsInput,
  handler: lostCartsHandler,
} as const;

export const saleCheckoutQuery = {
  name: 'saleCheckout',
  permission: SALES_PERMISSION.sell,
  input: saleCheckoutInput,
  handler: saleCheckoutHandler,
} as const;

export const nextSaleNumberQuery = {
  name: 'nextSaleNumber',
  permission: SALES_PERMISSION.sell,
  input: nextSaleNumberInput,
  handler: nextSaleNumberHandler,
} as const;

export interface SaleItemRow {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  /** Jasa: sold with no stock leaving. */
  readonly service: boolean;
}

export const saleItemsInput = z.object({ itemIds: z.array(zUuid).max(MAX_SALE_LINES) }).strict();

/** The names of the items a sale is about to list, as the business's list has them now. */
async function saleItemsHandler(
  input: z.output<typeof saleItemsInput>,
  qctx: Qctx,
): Promise<QueryPage<SaleItemRow>> {
  if (input.itemIds.length === 0) return { rows: [], nextCursor: null };
  const rows = await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'archived'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', input.itemIds)
    .execute();
  const services = await serviceItemIds(qctx.db, qctx.tenantId, input.itemIds);
  return {
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      archived: Number(row.archived) === 1,
      service: services.has(row.id),
    })),
    nextCursor: null,
  };
}

export const saleItemsQuery = {
  name: 'saleItems',
  permission: SALES_PERMISSION.sell,
  input: saleItemsInput,
  handler: saleItemsHandler,
} as const;

export interface SaleLineRow {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  /** Pieces already brought back ("Retur barang"). */
  readonly returned: number;
  /** Its category's warranty in days as it stands now; 0 for none. */
  readonly warrantyDays: number;
  /** The product it is an option of; null for an item without options. */
  readonly productId: string | null;
  /** Jasa: no stock left for it, so none comes back and it has no warranty swap. */
  readonly service: boolean;
}

/** One "Klaim garansi" of a sale: faulty pieces swapped for the same item. */
export interface SaleClaimRow {
  readonly id: string;
  readonly at: number;
  /** Null when this device does not know them. */
  readonly byName: string | null;
  readonly reason: string;
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
}

/** One "Retur barang" of a sale: what came back, why, and what came off the sale. */
export interface SaleReturnRow {
  readonly id: string;
  readonly at: number;
  /** Null when this device does not know them. */
  readonly byName: string | null;
  /**
   * Who asked for it when someone else approved it (the counter asked, an owner took it); null when
   * they took it themselves or this device does not know them.
   */
  readonly askedByName: string | null;
  readonly reason: string;
  readonly amount: number;
  /** "Tukar barang": the sale of the goods taken instead; null for a return. */
  readonly exchange: SaleRef | null;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
    readonly damaged: boolean;
  }[];
}

/** Another sale a sale names. */
export interface SaleRef {
  readonly saleId: string;
  readonly saleNumber: string;
}

export interface SaleRow {
  readonly id: string;
  readonly saleNumber: string;
  readonly customerId: string | null;
  readonly customerName: string | null;
  readonly customerPhone: string | null;
  readonly categoryId: string;
  /** What was charged: the lines less the discount, with its rounding. */
  readonly total: number;
  /** Taken off the lines; 0 without a discount. */
  readonly discount: number;
  readonly discountReason: string | null;
  /** "Pembulatan" of a sale paid all in cash; negative rounds down, 0 when none. */
  readonly rounding: number;
  /**
   * "Paket": the pakets its lines made up, each with what one saved (already off the total) and its
   * items as they stood when it sold.
   */
  readonly pakets: readonly (SalePaket & { readonly items: readonly PaketItem[] })[];
  /** Left owing on bon when it was rung up; 0 when paid in full. */
  readonly bon: number;
  /** The days bon of the category it was made at stays unpaid before it is overdue. */
  readonly bonDays: number;
  readonly pieces: number;
  readonly soldBy: string;
  /** Null when this device does not know them. */
  readonly sellerName: string | null;
  readonly soldAt: number;
  readonly settled: boolean;
  /**
   * When it was settled: its own payments are the ones recorded up to then. A bon paid later is
   * recorded after it. Null for a sale not settled.
   */
  readonly settledAt: number | null;
  /** "Batalkan penjualan": when, by whom (null when this device does not know them) and why. */
  readonly cancelled: {
    readonly at: number;
    readonly byName: string | null;
    readonly reason: string;
  } | null;
  readonly lines: readonly SaleLineRow[];
  /** Its returns, oldest first. */
  readonly returns: readonly SaleReturnRow[];
  /** What swaps for the same product did to its pakets. */
  readonly swaps: SaleSwaps;
  /** What the returns took off its total. */
  readonly returnedAmount: number;
  /**
   * What is still billed on it: its charge less its returns and anything an owner took off. What a
   * cancel takes off, and the most its goods are still worth.
   */
  readonly left: number;
  /** What its customer had left with the store as a deposit ("Titipan") once it was settled. */
  readonly depositAfter: number;
  /** When its return days started: its own time, or that of the goods it replaced ("Tukar barang"). */
  readonly returnDaysFrom: number;
  /** "Tukar barang": the sale whose pieces paid for this one; null when none did. */
  readonly exchangedFrom: SaleRef | null;
  /** Its warranty swaps, oldest first. */
  readonly claims: readonly SaleClaimRow[];
}

/** What a customer, under all their records, had left as a deposit at `settledAt`. */
async function depositAfter(
  qctx: Qctx,
  customerId: string | null,
  settledAt: number | null,
): Promise<number> {
  if (customerId === null || settledAt === null) return 0;
  const storeId = qctx.storeId ?? '';
  const records = (await customerRecords(qctx.db, storeId)).all(customerId);
  const held = await depositBalancesOf(qctx, storeId, records, Number(settledAt));
  return Math.max(
    0,
    [...held.values()].reduce((sum, left) => sum + left, 0),
  );
}

export const saleInput = z.object({ saleId: zUuid }).strict();

/** One sale of this store, with its lines in the order rung up. */
async function saleHandler(
  input: z.output<typeof saleInput>,
  qctx: Qctx,
): Promise<QueryPage<SaleRow>> {
  const sale = await qctx.db
    .selectFrom('salesSales')
    .selectAll()
    .where('id', '=', input.saleId)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .executeTakeFirst();
  if (sale === undefined) return { rows: [], nextCursor: null };
  const lines = await qctx.db
    .selectFrom('salesSaleLines')
    .select(['itemId', 'name', 'qty', 'unitPrice'])
    .where('saleId', '=', input.saleId)
    .where('tenantId', '=', qctx.tenantId)
    .orderBy('position')
    .execute();
  const pakets = await salePaketsWithItems(
    qctx.db,
    qctx.tenantId,
    input.saleId,
    Number(sale.soldAt),
    lines.map((line) => ({ itemId: line.itemId, unitPrice: Number(line.unitPrice) })),
  );
  const customer =
    sale.customerId === null
      ? undefined
      : await qctx.db
          .selectFrom('repairCustomers')
          .select(['name', 'phone'])
          .where('id', '=', sale.customerId)
          .where('tenantId', '=', qctx.tenantId)
          .executeTakeFirst();
  // An approver's return has its request's id (approvals' `decidingOnce`): the request names who
  // asked for it.
  const returns = await qctx.db
    .selectFrom('salesReturns')
    .leftJoin('approvalRequests', (join) =>
      join
        .onRef('approvalRequests.id', '=', 'salesReturns.id')
        .onRef('approvalRequests.tenantId', '=', 'salesReturns.tenantId'),
    )
    .leftJoin('salesSales as swapped', (join) =>
      join
        .onRef('swapped.id', '=', 'salesReturns.exchangeSaleId')
        .onRef('swapped.tenantId', '=', 'salesReturns.tenantId'),
    )
    .select([
      'salesReturns.exchangeSaleId',
      'swapped.saleNumber as exchangeNumber',
      'salesReturns.id',
      'salesReturns.amount',
      'salesReturns.reason',
      'salesReturns.returnedBy',
      'salesReturns.returnedAt',
      'approvalRequests.requestedBy as askedBy',
    ])
    .where('salesReturns.saleId', '=', input.saleId)
    .where('salesReturns.tenantId', '=', qctx.tenantId)
    .orderBy('salesReturns.returnedAt')
    .orderBy('salesReturns.id')
    .execute();
  const exchangedFrom = await qctx.db
    .selectFrom('salesReturns')
    .innerJoin('salesSales', (join) =>
      join
        .onRef('salesSales.id', '=', 'salesReturns.saleId')
        .onRef('salesSales.tenantId', '=', 'salesReturns.tenantId'),
    )
    .select(['salesSales.id as saleId', 'salesSales.saleNumber'])
    .where('salesReturns.exchangeSaleId', '=', input.saleId)
    .where('salesReturns.tenantId', '=', qctx.tenantId)
    .executeTakeFirst();
  const returnLines = await qctx.db
    .selectFrom('salesReturnLines')
    .select(['returnId', 'itemId', 'qty', 'damaged'])
    .where('saleId', '=', input.saleId)
    .where('tenantId', '=', qctx.tenantId)
    .execute();
  const claims = await qctx.db
    .selectFrom('salesWarrantyClaims')
    .select(['id', 'itemId', 'qty', 'reason', 'claimedBy', 'claimedAt'])
    .where('saleId', '=', input.saleId)
    .where('tenantId', '=', qctx.tenantId)
    .orderBy('claimedAt')
    .orderBy('id')
    .execute();
  // Each line's warranty as it stood when it sold.
  const itemCategories =
    lines.length === 0
      ? []
      : await qctx.db
          .selectFrom('inventoryItems')
          .select(['id', 'categoryId', 'productId'])
          .where('tenantId', '=', qctx.tenantId)
          .where(
            'id',
            'in',
            lines.map((line) => line.itemId),
          )
          .execute();
  const categoryDays = await warrantyDaysAt(
    qctx.db,
    qctx.tenantId,
    itemCategories.flatMap((row) => (row.categoryId === null ? [] : [row.categoryId])),
    Number(sale.soldAt),
  );
  const daysOf = new Map(
    itemCategories.map((row) => [
      row.id,
      row.categoryId === null ? 0 : (categoryDays.get(row.categoryId) ?? 0),
    ]),
  );
  const names = await userNames(qctx.db, [
    sale.soldBy,
    ...(sale.cancelledBy === null ? [] : [sale.cancelledBy]),
    ...returns.flatMap((one) =>
      one.askedBy === null ? [one.returnedBy] : [one.returnedBy, one.askedBy],
    ),
    ...claims.map((one) => one.claimedBy),
  ]);
  const lineName = new Map(lines.map((line) => [line.itemId, line.name]));
  const services = await serviceItemIds(
    qctx.db,
    qctx.tenantId,
    lines.map((line) => line.itemId),
  );
  const returnedOf = new Map<string, number>();
  for (const line of returnLines) {
    returnedOf.set(line.itemId, (returnedOf.get(line.itemId) ?? 0) + Number(line.qty));
  }
  return {
    rows: [
      {
        id: sale.id,
        saleNumber: sale.saleNumber,
        customerId: sale.customerId,
        customerName: customer?.name ?? null,
        customerPhone: customer?.phone ?? null,
        sellerName: names.get(sale.soldBy) ?? null,
        categoryId: sale.categoryId,
        total: Number(sale.total),
        discount: Number(sale.discount),
        discountReason: sale.discountReason,
        rounding: Number(sale.rounding),
        pakets,
        bon: Number(sale.bon),
        bonDays: (await categoryBonDays(qctx))(sale.categoryId),
        pieces: Number(sale.pieces),
        soldBy: sale.soldBy,
        soldAt: Number(sale.soldAt),
        settled: sale.settledAt !== null,
        settledAt: sale.settledAt === null ? null : Number(sale.settledAt),
        cancelled:
          sale.cancelledAt === null
            ? null
            : {
                at: Number(sale.cancelledAt),
                byName: names.get(sale.cancelledBy ?? '') ?? null,
                reason: sale.cancelReason ?? '',
              },
        lines: lines.map((line) => ({
          itemId: line.itemId,
          name: line.name,
          qty: Number(line.qty),
          unitPrice: Number(line.unitPrice),
          returned: returnedOf.get(line.itemId) ?? 0,
          warrantyDays: daysOf.get(line.itemId) ?? 0,
          productId: itemCategories.find((row) => row.id === line.itemId)?.productId ?? null,
          service: services.has(line.itemId),
        })),
        returns: returns.map((one) => ({
          id: one.id,
          at: Number(one.returnedAt),
          byName: names.get(one.returnedBy) ?? null,
          askedByName:
            one.askedBy === null || one.askedBy === one.returnedBy
              ? null
              : (names.get(one.askedBy) ?? null),
          reason: one.reason,
          amount: Number(one.amount),
          exchange:
            one.exchangeSaleId === null
              ? null
              : { saleId: one.exchangeSaleId, saleNumber: one.exchangeNumber ?? '' },
          lines: returnLines
            .filter((line) => line.returnId === one.id)
            .map((line) => ({
              itemId: line.itemId,
              name: lineName.get(line.itemId) ?? '',
              qty: Number(line.qty),
              damaged: Number(line.damaged) === 1,
            })),
        })),
        swaps: await saleSwaps(
          qctx.db,
          { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
          sale.id,
        ),
        returnedAmount: returns.reduce((sum, one) => sum + Number(one.amount), 0),
        depositAfter: await depositAfter(qctx, sale.customerId, sale.settledAt),
        left: await stillBilled(qctx.db, qctx.storeId ?? '', sale.id),
        returnDaysFrom:
          exchangedFrom === undefined
            ? Number(sale.soldAt)
            : await returnDaysFrom(
                qctx.db,
                { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
                { id: sale.id, soldAt: Number(sale.soldAt) },
              ),
        exchangedFrom: exchangedFrom ?? null,
        claims: claims.map((one) => ({
          id: one.id,
          at: Number(one.claimedAt),
          byName: names.get(one.claimedBy) ?? null,
          reason: one.reason,
          itemId: one.itemId,
          name: lineName.get(one.itemId) ?? '',
          qty: Number(one.qty),
        })),
      },
    ],
    nextCursor: null,
  };
}

export const saleQuery = {
  name: 'sale',
  permission: SALES_PERMISSION.read,
  input: saleInput,
  handler: saleHandler,
} as const;

export const saleBuyersInput = z.object({ saleIds: z.array(zUuid).max(500) }).strict();

/** Whose each sale is, for Kas, whose records hold no name; a sale to nobody named is left out. */
export const saleBuyersQuery = {
  name: 'saleBuyers',
  permission: SALES_PERMISSION.read,
  input: saleBuyersInput,
  handler: async (
    { saleIds }: z.output<typeof saleBuyersInput>,
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly saleId: string; readonly name: string }>> => {
    if (saleIds.length === 0) return { rows: [], nextCursor: null };
    const rows = await (qctx.db as unknown as Kysely<SalesDatabase & RepairDatabase>)
      .selectFrom('salesSales as s')
      .innerJoin('repairCustomers as c', (join) =>
        join.on('c.id', '=', keptCustomerSql<string>('s.customerId')),
      )
      .select(['s.id as saleId', 'c.name'])
      .where('s.tenantId', '=', qctx.tenantId)
      .where('s.storeId', '=', qctx.storeId ?? '')
      .where('s.id', 'in', saleIds)
      .execute();
    return { rows, nextCursor: null };
  },
} as const;

/** A sale in Riwayat penjualan: enough to find it and see what it was. */
export interface DaySaleRow {
  readonly id: string;
  readonly saleNumber: string;
  readonly soldAt: number;
  readonly customerName: string | null;
  readonly sellerName: string | null;
  readonly total: number;
  readonly pieces: number;
  /** The lines' names in the order rung up, for the row and the search. */
  readonly itemNames: readonly string[];
  /** Taken back with "Batalkan penjualan": listed, never counted in the day's takings. */
  readonly cancelled: boolean;
  /** What its returns took off, whenever they were; each comes off the day it was (`dayReturns`). */
  readonly returned: number;
  /** All of `returned` came back for other goods ("Tukar barang"), none for money. */
  readonly exchanged: boolean;
  /**
   * The row is what came back of the sale on the day listed (`dayReturns`): when and worth how much.
   * Its items, pieces and `exchanged` are then those of the return. Absent on a sale.
   */
  readonly back?: { readonly at: number; readonly amount: number } | undefined;
}

/** What came back of one sale on one day. */
export type DayReturnRow = DaySaleRow & { readonly back: NonNullable<DaySaleRow['back']> };

/** More than a store sells in a day; a longer day is cut and says so through `nextCursor`. */
const DAY_SALES_LIMIT = 1000;

export const daySalesInput = z.object({ from: zMsEpoch, to: zMsEpoch }).strict();

/** This store's sales between `from` and `to`, newest first. */
async function daySalesHandler(
  input: z.output<typeof daySalesInput>,
  qctx: Qctx,
): Promise<QueryPage<DaySaleRow>> {
  const sales = await qctx.db
    .selectFrom('salesSales')
    .select(SALE_ROW_COLUMNS)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('soldAt', '>=', input.from)
    .where('soldAt', '<', input.to)
    .orderBy('soldAt', 'desc')
    .orderBy('id', 'desc')
    .limit(DAY_SALES_LIMIT + 1)
    .execute();
  return {
    rows: await saleRows(sales.slice(0, DAY_SALES_LIMIT), qctx),
    nextCursor: sales.length > DAY_SALES_LIMIT ? 'more' : null,
  };
}

const SALE_ROW_COLUMNS = [
  'id',
  'saleNumber',
  'soldAt',
  'customerId',
  'soldBy',
  'total',
  'pieces',
  'cancelledAt',
] as const;

/** Sales as the Riwayat list shows them: items, customer, seller and what came back. */
async function saleRows(
  shown: readonly {
    readonly id: string;
    readonly saleNumber: string;
    readonly soldAt: number | string;
    readonly customerId: string | null;
    readonly soldBy: string;
    readonly total: number | string;
    readonly pieces: number | string;
    readonly cancelledAt: number | string | null;
  }[],
  qctx: Qctx,
): Promise<DaySaleRow[]> {
  if (shown.length === 0) return [];
  const ids = shown.map((sale) => sale.id);
  const customerIds = [
    ...new Set(shown.flatMap((sale) => (sale.customerId === null ? [] : [sale.customerId]))),
  ];
  const [lines, customers, names, returned] = await Promise.all([
    qctx.db
      .selectFrom('salesSaleLines')
      .select(['saleId', 'name'])
      .where('tenantId', '=', qctx.tenantId)
      .where('saleId', 'in', ids)
      .orderBy('position')
      .execute(),
    customerIds.length === 0
      ? Promise.resolve([])
      : qctx.db
          .selectFrom('repairCustomers')
          .select(['id', 'name'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', customerIds)
          .execute(),
    userNames(
      qctx.db,
      shown.map((sale) => sale.soldBy),
    ),
    returnedOfSales(qctx, ids),
  ]);
  const itemNames = new Map<string, string[]>();
  for (const line of lines) {
    const list = itemNames.get(line.saleId) ?? [];
    list.push(line.name);
    itemNames.set(line.saleId, list);
  }
  const customerName = new Map(customers.map((row) => [row.id, row.name]));
  return shown.map((sale) => ({
    id: sale.id,
    saleNumber: sale.saleNumber,
    soldAt: Number(sale.soldAt),
    customerName: sale.customerId === null ? null : (customerName.get(sale.customerId) ?? null),
    sellerName: names.get(sale.soldBy) ?? null,
    total: Number(sale.total),
    pieces: Number(sale.pieces),
    itemNames: itemNames.get(sale.id) ?? [],
    cancelled: sale.cancelledAt !== null,
    ...(returned.get(sale.id) ?? NOT_RETURNED),
  }));
}

/** What came back of a sale: worth how much, and whether all of it was swapped for other goods. */
export type SaleReturned = Pick<DaySaleRow, 'returned' | 'exchanged'>;

export const NOT_RETURNED: SaleReturned = { returned: 0, exchanged: false };

/** What came back of each asked-for sale; a sale with no return is left out. */
export async function returnedOfSales(
  qctx: Qctx,
  saleIds: readonly string[],
): Promise<ReadonlyMap<string, SaleReturned>> {
  const rows = await qctx.db
    .selectFrom('salesReturns')
    .select((eb) => [
      'saleId',
      eb.fn.sum<number | string>('amount').as('amount'),
      eb.fn.count<number | string>('id').as('all'),
      eb.fn.count<number | string>('exchangeSaleId').as('exchanged'),
    ])
    .where('tenantId', '=', qctx.tenantId)
    .where('saleId', 'in', [...saleIds])
    .groupBy('saleId')
    .execute();
  return new Map(
    rows.map((row) => [
      row.saleId,
      { returned: Number(row.amount), exchanged: Number(row.all) === Number(row.exchanged) },
    ]),
  );
}

export const daySalesQuery = {
  name: 'daySales',
  permission: SALES_PERMISSION.read,
  input: daySalesInput,
  handler: daySalesHandler,
} as const;

/**
 * What came back between `from` and `to`, a row for each sale, whenever it was sold, newest first: a
 * return comes off the day it was, so a past day's figure stays, as Laporan counts it. A cancelled
 * sale and its returns count nowhere.
 */
async function dayReturnsHandler(
  input: z.output<typeof daySalesInput>,
  qctx: Qctx,
): Promise<QueryPage<DayReturnRow>> {
  const returns = await qctx.db
    .selectFrom('salesReturns')
    .innerJoin('salesSales', 'salesSales.id', 'salesReturns.saleId')
    .select([
      'salesReturns.id',
      'salesReturns.saleId',
      'salesReturns.amount',
      'salesReturns.returnedAt',
      'salesReturns.exchangeSaleId',
    ])
    .where('salesReturns.tenantId', '=', qctx.tenantId)
    .where('salesReturns.storeId', '=', qctx.storeId ?? '')
    .where('salesSales.cancelledAt', 'is', null)
    .where('salesReturns.returnedAt', '>=', input.from)
    .where('salesReturns.returnedAt', '<', input.to)
    .execute();
  if (returns.length === 0) return { rows: [], nextCursor: null };
  const [sales, lines] = await Promise.all([
    qctx.db
      .selectFrom('salesSales')
      .select(SALE_ROW_COLUMNS)
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', [...new Set(returns.map((one) => one.saleId))])
      .execute()
      .then((found) => saleRows(found, qctx)),
    qctx.db
      .selectFrom('salesReturnLines')
      .innerJoin('salesSaleLines', (join) =>
        join
          .onRef('salesSaleLines.saleId', '=', 'salesReturnLines.saleId')
          .onRef('salesSaleLines.itemId', '=', 'salesReturnLines.itemId'),
      )
      .select(['salesReturnLines.saleId', 'salesReturnLines.qty', 'salesSaleLines.name'])
      .where('salesReturnLines.tenantId', '=', qctx.tenantId)
      .where(
        'salesReturnLines.returnId',
        'in',
        returns.map((one) => one.id),
      )
      .orderBy('salesSaleLines.position')
      .execute(),
  ]);
  const rows = sales.map((sale) =>
    dayReturnRow(
      sale,
      returns
        .filter((one) => one.saleId === sale.id)
        .map((one) => ({
          at: Number(one.returnedAt),
          amount: Number(one.amount),
          exchanged: one.exchangeSaleId !== null,
        })),
      lines
        .filter((line) => line.saleId === sale.id)
        .map((line) => ({ name: line.name, qty: Number(line.qty) })),
    ),
  );
  return { rows: rows.sort(newestReturnFirst), nextCursor: null };
}

export function newestReturnFirst(a: DayReturnRow, b: DayReturnRow): number {
  return b.back.at - a.back.at || b.id.localeCompare(a.id);
}

/** When a listed row happened: the sale, or what came back of an earlier one. */
export function rowTime(row: DaySaleRow): number {
  return row.back?.at ?? row.soldAt;
}

/** One sale's returns of a day as one row; `lines` in the order the sale rang them up. */
export function dayReturnRow(
  sale: DaySaleRow,
  returns: readonly {
    readonly at: number;
    readonly amount: number;
    readonly exchanged: boolean;
  }[],
  lines: readonly { readonly name: string; readonly qty: number }[],
): DayReturnRow {
  return {
    ...sale,
    itemNames: [...new Set(lines.map((line) => line.name))],
    pieces: lines.reduce((sum, line) => sum + line.qty, 0),
    exchanged: returns.every((one) => one.exchanged),
    back: {
      at: Math.max(...returns.map((one) => one.at)),
      amount: returns.reduce((sum, one) => sum + one.amount, 0),
    },
  };
}

export const dayReturnsQuery = {
  name: 'dayReturns',
  permission: SALES_PERMISSION.read,
  input: daySalesInput,
  handler: dayReturnsHandler,
} as const;

// ── findSales ──────────────────────────────────────────────────────────────────────────────────

/** Sales one search lists. */
const FOUND_SALES_MAX = 200;

export const findSalesInput = z
  .object({
    text: z.string().trim().min(1).max(100),
    limit: z.number().int().min(1).max(FOUND_SALES_MAX).default(FOUND_SALES_MAX),
  })
  .strict();

/**
 * This store's sales on any day by what was sold, who bought it, the receipt number (or part of it)
 * or the total: how a customer who comes back without a receipt is found. Each word is looked up in
 * the item and customer indexes the device keeps, typos and all, so no index of sales is needed.
 * The sales that fit the most words, newest first.
 */
async function findSalesHandler(
  input: z.output<typeof findSalesInput>,
  qctx: Qctx,
): Promise<QueryPage<DaySaleRow>> {
  const words = saleWords(input.text);
  const [items, customers, synonyms] = await Promise.all([
    searchIndexFor(qctx, itemSearchFor<SalesDatabase>()),
    searchIndexFor(qctx, customerSearchFor<SalesDatabase>()),
    shopSynonyms(qctx),
  ]);
  const store = qctx.db
    .selectFrom('salesSales')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '');
  const fits = new Map<string, number>();
  for (const word of words) {
    const itemIds = wordHits(items, word, synonyms);
    const customerIds = wordHits(customers, word, NO_SYNONYMS);
    const amount = amountSaid(word);
    const receipt = receiptPart(word);
    const found = await store
      .select('id')
      .where(({ or, eb, selectFrom }) =>
        or([
          ...(itemIds.length === 0
            ? []
            : [
                eb(
                  'id',
                  'in',
                  selectFrom('salesSaleLines')
                    .select('saleId')
                    .where('tenantId', '=', qctx.tenantId)
                    .where('itemId', 'in', itemIds),
                ),
              ]),
          ...(customerIds.length === 0 ? [] : [eb('customerId', 'in', customerIds)]),
          ...(receipt === null
            ? []
            : [eb(sql<number>`instr(${sql.ref('saleNumber')}, ${receipt})`, '>', 0)]),
          ...(amount === null ? [] : [eb('total', '=', amount)]),
        ]),
      )
      .execute();
    for (const row of found) fits.set(row.id, (fits.get(row.id) ?? 0) + 1);
  }
  const ids = bestFits(fits);
  if (ids.length === 0) return { rows: [], nextCursor: null };
  const sales = await store
    .select(SALE_ROW_COLUMNS)
    // Ids are the store's own uuids, written out so a common word never runs past the bound values.
    .where(sql<boolean>`${sql.ref('id')} in (${sql.join(ids.map((id) => sql.lit(id)))})`)
    .orderBy('soldAt', 'desc')
    .orderBy('id', 'desc')
    .limit(input.limit + 1)
    .execute();
  return {
    rows: await saleRows(sales.slice(0, input.limit), qctx),
    nextCursor: sales.length > input.limit ? 'more' : null,
  };
}

export const findSalesQuery = {
  name: 'findSales',
  permission: SALES_PERMISSION.read,
  input: findSalesInput,
  handler: findSalesHandler,
} as const;

export interface SaleCustomerRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  /** The category they buy at; Umum's is the business's id. */
  readonly categoryId: string;
}

/** A customer found, with the other records joined into theirs. */
export interface FoundSaleCustomer extends SaleCustomerRow {
  readonly joined: readonly JoinedRecord[];
}

export const saleCustomersInput = z
  .object({ text: z.string().trim().max(100), limit: z.number().int().min(1).max(50).default(20) })
  .strict();

/**
 * The store's customers to sell to: matching `text` by name or phone (fuzzy, best first), or the
 * newest when nothing is typed, each with the category they buy at.
 */
async function saleCustomersHandler(
  input: z.output<typeof saleCustomersInput>,
  qctx: Qctx,
): Promise<QueryPage<FoundSaleCustomer>> {
  const ids =
    input.text === ''
      ? (
          await qctx.db
            .selectFrom('repairCustomers')
            .select('id')
            .where('tenantId', '=', qctx.tenantId)
            .where('storeId', '=', qctx.storeId ?? '')
            .where('joinedInto', 'is', null)
            .orderBy('createdAt', 'desc')
            .orderBy('id')
            .limit(input.limit)
            .execute()
        ).map((row) => row.id)
      : (await searchIndexFor(qctx, customerSearchFor<SalesDatabase>()))
          .search(input.text, input.limit, NO_SYNONYMS)
          .map((hit) => hit.id);
  const rows = await keptCustomers(qctx.db, qctx.storeId ?? '', ids);
  const terms = new Map(
    (await customerTermsHandler({ customerIds: rows.map((row) => row.id) }, qctx)).rows.map(
      (row) => [row.customerId, row.categoryId],
    ),
  );
  return {
    rows: rows.map(({ id, name, phone, joined }) => ({
      id,
      name,
      phone,
      joined,
      categoryId: terms.get(id) ?? qctx.tenantId,
    })),
    nextCursor: null,
  };
}

export const saleCustomersQuery = {
  name: 'saleCustomers',
  permission: SALES_PERMISSION.sell,
  input: saleCustomersInput,
  handler: saleCustomersHandler,
} as const;

/** One item category and its warranty ("Garansi"). */
export interface WarrantyRow {
  readonly categoryId: string;
  readonly name: string;
  /** 0 for none. */
  readonly days: number;
}

export const warrantiesInput = z.object({}).strict();

/** The business's item categories still in use, by name, each with its warranty. */
async function warrantiesHandler(
  _input: z.output<typeof warrantiesInput>,
  qctx: Qctx,
): Promise<QueryPage<WarrantyRow>> {
  const rows = await qctx.db
    .selectFrom('inventoryCategories')
    .select(['id', 'name'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('name')
    .execute();
  const days = await warrantyDaysAt(
    qctx.db,
    qctx.tenantId,
    rows.map((row) => row.id),
    NOW,
  );
  return {
    rows: rows.map((row) => ({
      categoryId: row.id,
      name: row.name,
      days: days.get(row.id) ?? 0,
    })),
    nextCursor: null,
  };
}

export const warrantiesQuery = {
  name: 'warranties',
  permission: SALES_PERMISSION.read,
  input: warrantiesInput,
  handler: warrantiesHandler,
} as const;

export const cashRoundingInput = z.object({}).strict();

/** "Pembulatan tunai": the step this store rounds a sale paid all in cash to now. */
async function cashRoundingHandler(
  _input: z.output<typeof cashRoundingInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly step: CashRoundingStep }>> {
  const step = await cashRoundingAt(qctx.db, qctx.tenantId, qctx.storeId ?? '', NOW);
  return { rows: [{ step }], nextCursor: null };
}

export const cashRoundingQuery = {
  name: 'cashRounding',
  permission: SALES_PERMISSION.read,
  input: cashRoundingInput,
  handler: cashRoundingHandler,
} as const;

// ── pakets ("Paket": a few items at one price) ───────────────────────────────────────────────────

export interface PaketItemRow {
  readonly itemId: string;
  readonly qty: number;
  /** As the business's list names it now. */
  readonly name: string;
  /** The stock here; null for Jasa, which keeps none. */
  readonly onHand: number | null;
}

export interface PaketRow extends Paket {
  readonly items: readonly PaketItemRow[];
  /** Taken off the list: no sale applies it. */
  readonly archived: boolean;
}

export const paketsInput = z
  .object({
    /** Also those taken off the list, for the owner's settings. */
    withArchived: z.boolean().default(false),
  })
  .strict();

/** The business's pakets as they stand now, by name, each item with its name and stock here. */
async function paketsHandler(
  input: z.output<typeof paketsInput>,
  qctx: Qctx,
): Promise<QueryPage<PaketRow>> {
  const all = [...(await paketsAt(qctx.db, qctx.tenantId, null, NOW)).values()].filter(
    (paket) => input.withArchived || !paket.archived,
  );
  const itemIds = [...new Set(all.flatMap((paket) => paket.items.map((item) => item.itemId)))];
  const items = new Map<string, SaleItemRow>();
  for (let at = 0; at < itemIds.length; at += MAX_SALE_LINES) {
    const page = await saleItemsHandler({ itemIds: itemIds.slice(at, at + MAX_SALE_LINES) }, qctx);
    for (const row of page.rows) items.set(row.id, row);
  }
  const stock = await stockHere(qctx, itemIds);
  return {
    rows: all
      .map((paket) => ({
        ...paket,
        items: paket.items.map((item) => {
          const row = items.get(item.itemId);
          return {
            ...item,
            name: row?.name ?? '',
            onHand: row?.service === true ? null : (stock.get(item.itemId) ?? 0),
          };
        }),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id') || a.id.localeCompare(b.id)),
    nextCursor: null,
  };
}

export const paketsQuery = {
  name: 'pakets',
  permission: SALES_PERMISSION.read,
  input: paketsInput,
  handler: paketsHandler,
} as const;

export const claimedSaleInput = z.object({ claimId: zUuid }).strict();

/** The sale a warranty claim was made on: an item's history names the claim, not the sale. */
async function claimedSaleHandler(
  input: z.output<typeof claimedSaleInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly saleId: string; readonly soldAt: number }>> {
  const row = await qctx.db
    .selectFrom('salesWarrantyClaims as c')
    .innerJoin('salesSales as s', 's.id', 'c.saleId')
    .select(['s.id as saleId', 's.soldAt'])
    .where('c.id', '=', input.claimId)
    .where('c.tenantId', '=', qctx.tenantId)
    .where('c.storeId', '=', qctx.storeId ?? '')
    .executeTakeFirst();
  return {
    rows: row === undefined ? [] : [{ saleId: row.saleId, soldAt: Number(row.soldAt) }],
    nextCursor: null,
  };
}

export const claimedSaleQuery = {
  name: 'claimedSale',
  permission: SALES_PERMISSION.read,
  input: claimedSaleInput,
  handler: claimedSaleHandler,
} as const;

export const salesByNumberInput = z
  .object({
    /** A receipt number or any part of it, with or without its dashes. */
    text: z.string().trim().min(1).max(30),
    limit: z.number().int().min(1).max(50),
  })
  .strict();

/**
 * This store's sales by receipt number, whatever day they were: how a customer with no name on the
 * sale is found for a warranty or a return. The whole number first, then the newest.
 */
async function salesByNumberHandler(
  input: z.output<typeof salesByNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<DaySaleRow>> {
  const typed = plainNumber(input.text);
  if (typed === '') return { rows: [], nextCursor: null };
  const number = sql<string>`replace(${sql.ref('saleNumber')}, '-', '')`;
  const rows = await qctx.db
    .selectFrom('salesSales')
    .select(SALE_ROW_COLUMNS)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where(sql<boolean>`instr(${number}, ${typed}) > 0`)
    .orderBy(sql`CASE WHEN ${number} = ${typed} THEN 0 ELSE 1 END`)
    .orderBy('soldAt', 'desc')
    .orderBy('id', 'desc')
    .limit(input.limit)
    .execute();
  return { rows: await saleRows(rows, qctx), nextCursor: null };
}

export const salesByNumberQuery = {
  name: 'salesByNumber',
  permission: SALES_PERMISSION.read,
  input: salesByNumberInput,
  handler: salesByNumberHandler,
} as const;

export const orderWordsInput = z
  .object({
    customerId: zUuid.nullable(),
    said: z.array(z.string().max(MAX_ORDER_WORDS)).max(ORDER_READ_MAX_LINES),
  })
  .strict();

/**
 * "Isi dari pesan": the items a buyer's words were matched to before, this buyer's first. Items
 * archived since are left out.
 */
async function orderWordsHandler(
  input: z.output<typeof orderWordsInput>,
  qctx: Qctx,
): Promise<QueryPage<LearnedWord>> {
  const keys = [...new Set(input.said.map(orderWordKey).filter((key) => key !== ''))];
  if (keys.length === 0) return { rows: [], nextCursor: null };
  const rows = await qctx.db
    .selectFrom('salesOrderWords')
    .innerJoin('inventoryItems', (join) =>
      join
        .onRef('inventoryItems.id', '=', 'salesOrderWords.itemId')
        .onRef('inventoryItems.tenantId', '=', 'salesOrderWords.tenantId'),
    )
    .select(['salesOrderWords.said', 'salesOrderWords.itemId', 'salesOrderWords.customerId'])
    .where('salesOrderWords.tenantId', '=', qctx.tenantId)
    .where('salesOrderWords.said', 'in', keys)
    .where('inventoryItems.archived', '=', 0)
    .orderBy('salesOrderWords.setAt')
    .orderBy('salesOrderWords.id')
    .execute();
  return { rows: [...learnedItems(rows, input.customerId).values()], nextCursor: null };
}

export const orderWordsQuery = {
  name: 'orderWords',
  permission: SALES_PERMISSION.sell,
  input: orderWordsInput,
  handler: orderWordsHandler,
} as const;

// ── quotesSoldTwice (sales of one penawaran on two devices offline) ─────────────────────────────

export interface QuoteSoldTwiceRow {
  /** The sale flagged. */
  readonly saleId: string;
  readonly saleNumber: string;
  readonly quoteNumber: string;
  readonly customerName: string | null;
  readonly total: number;
  readonly soldAt: number;
  readonly byName: string | null;
  readonly cancelled: boolean;
  /** The quote's other sales that still stand, oldest first. */
  readonly others: readonly {
    readonly saleNumber: string;
    readonly total: number;
    readonly soldAt: number;
    readonly byName: string | null;
  }[];
}

export const quotesSoldTwiceInput = z.object({ saleIds: z.array(zUuid).max(500) }).strict();

async function quotesSoldTwiceHandler(
  { saleIds }: z.output<typeof quotesSoldTwiceInput>,
  qctx: Qctx,
): Promise<QueryPage<QuoteSoldTwiceRow>> {
  if (saleIds.length === 0) return { rows: [], nextCursor: null };
  const db = qctx.db as unknown as Kysely<SalesDatabase>;
  const sales = await db
    .selectFrom('salesSales as s')
    .innerJoin('salesQuotes as q', 'q.id', 's.quoteId')
    .leftJoin('repairCustomers as c', 'c.id', 's.customerId')
    .select([
      's.id',
      's.saleNumber',
      's.total',
      's.soldAt',
      's.soldBy',
      's.cancelledAt',
      'q.id as quoteId',
      'q.quoteNumber',
      'c.name as customerName',
    ])
    .where('s.tenantId', '=', qctx.tenantId)
    .where('s.storeId', '=', qctx.storeId ?? '')
    .where('s.id', 'in', saleIds)
    .orderBy('s.soldAt')
    .orderBy('s.id')
    .execute();
  const others = await Promise.all(
    sales.map(({ id, quoteId }) =>
      otherSalesOfQuote(db, { tenantId: qctx.tenantId, quoteId, saleId: id }),
    ),
  );
  const names = await userNames(
    qctx.db,
    [...sales, ...others.flat()].map((sale) => sale.soldBy),
  );
  const said = (sale: { saleNumber: string; total: number; soldAt: number; soldBy: string }) => ({
    saleNumber: sale.saleNumber,
    total: Number(sale.total),
    soldAt: Number(sale.soldAt),
    byName: names.get(sale.soldBy) ?? null,
  });
  return {
    rows: sales.map((sale, n) => ({
      ...said(sale),
      saleId: sale.id,
      quoteNumber: sale.quoteNumber,
      customerName: sale.customerName,
      cancelled: sale.cancelledAt !== null,
      others: others[n]!.map(said),
    })),
    nextCursor: null,
  };
}

export const quotesSoldTwiceQuery = {
  name: 'quotesSoldTwice',
  permission: SALES_PERMISSION.read,
  input: quotesSoldTwiceInput,
  handler: quotesSoldTwiceHandler,
} as const;

// ── arrivedLate (returns and warranty claims that reached the server after their deadline) ──────
// The server flags them (sales/arrived-late.ts); Perlu dicek names each with its sale, the deadline
// it was made by and who made it.

export interface ArrivedLateSaleRow {
  /** The return's or the claim's id, which its flag names. */
  readonly id: string;
  readonly kind: 'return' | 'claim';
  readonly saleId: string;
  readonly saleNumber: string;
  /** For a claim, the item claimed on; null for a return. */
  readonly itemName: string | null;
  /** When it was made, by the phone's clock. */
  readonly at: number;
  /** The deadline it was made by: the return days' or the warranty's end. */
  readonly deadline: number | null;
  readonly byName: string | null;
}

export const arrivedLateInput = z
  .object({
    returnIds: z.array(zUuid).max(500),
    claimIds: z.array(zUuid).max(500),
  })
  .strict();

export async function arrivedLateHandler(
  input: z.output<typeof arrivedLateInput>,
  qctx: Qctx,
): Promise<QueryPage<ArrivedLateSaleRow>> {
  const storeId = qctx.storeId ?? '';
  const returns =
    input.returnIds.length === 0
      ? []
      : await qctx.db
          .selectFrom('salesReturns as r')
          .innerJoin('salesSales as s', 's.id', 'r.saleId')
          .select(['r.id', 'r.saleId', 's.saleNumber', 'r.returnedAt as at', 'r.returnedBy as by'])
          .where('r.tenantId', '=', qctx.tenantId)
          .where('r.storeId', '=', storeId)
          .where('r.id', 'in', input.returnIds)
          .orderBy('r.returnedAt')
          .orderBy('r.id')
          .execute();
  const claims =
    input.claimIds.length === 0
      ? []
      : await qctx.db
          .selectFrom('salesWarrantyClaims as c')
          .innerJoin('salesSales as s', 's.id', 'c.saleId')
          .select([
            'c.id',
            'c.saleId',
            'c.itemId',
            's.saleNumber',
            'c.claimedAt as at',
            'c.claimedBy as by',
          ])
          .where('c.tenantId', '=', qctx.tenantId)
          .where('c.storeId', '=', storeId)
          .where('c.id', 'in', input.claimIds)
          .orderBy('c.claimedAt')
          .orderBy('c.id')
          .execute();
  const names = await userNames(
    qctx.db,
    [...returns, ...claims].map((row) => row.by),
  );
  const db = qctx.db as unknown as Kysely<SalesDatabase>;
  const rows: ArrivedLateSaleRow[] = [];
  for (const row of returns) {
    rows.push({
      id: row.id,
      kind: 'return',
      saleId: row.saleId,
      saleNumber: row.saleNumber,
      itemName: null,
      at: Number(row.at),
      deadline: await returnDeadline(db, qctx.tenantId, row.saleId),
      byName: names.get(row.by) ?? null,
    });
  }
  for (const row of claims) {
    const line = await qctx.db
      .selectFrom('salesSaleLines')
      .select('name')
      .where('saleId', '=', row.saleId)
      .where('itemId', '=', row.itemId)
      .where('tenantId', '=', qctx.tenantId)
      .executeTakeFirst();
    rows.push({
      id: row.id,
      kind: 'claim',
      saleId: row.saleId,
      saleNumber: row.saleNumber,
      itemName: line?.name ?? null,
      at: Number(row.at),
      deadline: await claimDeadline(db, qctx.tenantId, row.saleId, row.itemId),
      byName: names.get(row.by) ?? null,
    });
  }
  return { rows, nextCursor: null };
}

export const arrivedLateQuery = {
  name: 'arrivedLate',
  permission: SALES_PERMISSION.read,
  input: arrivedLateInput,
  handler: arrivedLateHandler,
} as const;

// ── openingCustomers ("Mulai menggunakan Bolusi": bon and Titipan from before Bolusi) ────────────────

export interface OpeningCustomerRow {
  readonly kind: 'bon' | 'deposit';
  /** The bon's id, or the deposit's money entry. */
  readonly id: string;
  readonly customerId: string;
  readonly name: string;
  readonly phone: string | null;
  readonly amount: number;
  /** What is still owed on the bon, or left of the customer's Titipan now (0 once cancelled). */
  readonly left: number;
  /** When the bon falls due; null for a Titipan. */
  readonly dueOn: number | null;
  readonly note: string | null;
  readonly recordedAt: number;
  readonly voidedAt: number | null;
}

export const openingCustomersInput = z.object({}).strict();

/** Every bon and Titipan an owner entered from before Bolusi here, cancelled ones too, newest first. */
export async function openingCustomersHandler(
  _input: z.output<typeof openingCustomersInput>,
  qctx: Qctx,
): Promise<QueryPage<OpeningCustomerRow>> {
  const storeId = qctx.storeId ?? '';
  const db = qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>;
  const bons = await db
    .selectFrom('salesOpeningBons')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .execute();
  const deposits = await db
    .selectFrom('moneyEntries')
    .select(['id', 'documentId', 'amount', 'reason', 'createdAt', 'voidedAt'])
    .where('storeId', '=', storeId)
    .where('kind', '=', 'deposit_opened')
    .execute();
  const customerIds = [
    ...new Set([
      ...bons.map((bon) => bon.customerId),
      ...deposits.flatMap((entry) => (entry.documentId === null ? [] : [entry.documentId])),
    ]),
  ];
  if (customerIds.length === 0) return { rows: [], nextCursor: null };
  const customers = new Map(
    (
      await db
        .selectFrom('repairCustomers')
        .select(['id', 'name', 'phone'])
        .where('tenantId', '=', qctx.tenantId)
        .where('id', 'in', customerIds)
        .execute()
    ).map((row) => [row.id, row]),
  );
  const owed = new Map<string, number>();
  if (bons.length > 0) {
    for (const row of await db
      .selectFrom('moneyLines')
      .select(['documentId', sql<string | number>`COALESCE(SUM(debit - credit), 0)`.as('owed')])
      .where('storeId', '=', storeId)
      .where('account', '=', SYSTEM_ACCOUNT.receivable)
      .where('documentKind', '=', OPENING_BON_DOCUMENT_KIND)
      .groupBy('documentId')
      .execute()) {
      if (row.documentId !== null) owed.set(row.documentId, Number(row.owed));
    }
  }
  const left = await depositsOf(qctx, storeId, customerIds);
  const rows: OpeningCustomerRow[] = [
    ...bons.map((bon): OpeningCustomerRow => {
      const customer = customers.get(bon.customerId);
      return {
        kind: 'bon',
        id: bon.id,
        customerId: bon.customerId,
        name: customer?.name ?? '',
        phone: customer?.phone ?? null,
        amount: Number(bon.amount),
        left: bon.voidedAt === null ? Math.max(0, owed.get(bon.id) ?? 0) : 0,
        dueOn: Number(bon.dueOn),
        note: bon.note,
        recordedAt: Number(bon.recordedAt),
        voidedAt: bon.voidedAt === null ? null : Number(bon.voidedAt),
      };
    }),
    ...deposits.map((entry): OpeningCustomerRow => {
      const customerId = entry.documentId ?? '';
      const customer = customers.get(customerId);
      return {
        kind: 'deposit',
        id: entry.id ?? '',
        customerId,
        name: customer?.name ?? '',
        phone: customer?.phone ?? null,
        amount: Number(entry.amount),
        left: entry.voidedAt === null ? (left.get(customerId) ?? 0) : 0,
        dueOn: null,
        note: entry.reason,
        recordedAt: Number(entry.createdAt),
        voidedAt: entry.voidedAt === null ? null : Number(entry.voidedAt),
      };
    }),
  ];
  rows.sort((a, b) => b.recordedAt - a.recordedAt || a.id.localeCompare(b.id));
  return { rows, nextCursor: null };
}

export const openingCustomersQuery = {
  name: 'openingCustomers',
  permission: MONEY_PERMISSION.recordAccountMoney,
  input: openingCustomersInput,
  handler: openingCustomersHandler,
} as const;

// ── openingAnswer ("Tidak ada": nothing was owed before Bolusi) ──────────────────────────────────

export interface OpeningAnswerRow {
  /** True while the answer stands that there were none. */
  readonly none: boolean;
  /** Who said so, by name as the directory has it, and when; null with no answer standing. */
  readonly by: string | null;
  readonly at: number | null;
}

export const openingAnswerInput = z.object({}).strict();

export async function openingAnswerHandler(
  _input: z.output<typeof openingAnswerInput>,
  qctx: Qctx,
): Promise<QueryPage<OpeningAnswerRow>> {
  const latest = await qctx.db
    .selectFrom('salesOpeningAnswers')
    .select(['none', 'answeredBy', 'answeredAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('answeredAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (latest === undefined || Number(latest.none) === 0) {
    return { rows: [{ none: false, by: null, at: null }], nextCursor: null };
  }
  const names = await userNames(qctx.db, [latest.answeredBy]);
  return {
    rows: [{ none: true, by: names.get(latest.answeredBy) ?? null, at: Number(latest.answeredAt) }],
    nextCursor: null,
  };
}

export const openingAnswerQuery = {
  name: 'openingAnswer',
  permission: MONEY_PERMISSION.recordAccountMoney,
  input: openingAnswerInput,
  handler: openingAnswerHandler,
} as const;

// ── openingBonCustomers ─────────────────────────────────────────────────────────────────────────

export const openingBonCustomersInput = z.object({ bonIds: z.array(zUuid).max(500) }).strict();

/** Whose each bon from before Bolusi is, for Kas, whose records hold no name. */
export const openingBonCustomersQuery = {
  name: 'openingBonCustomers',
  permission: MONEY_PERMISSION.read,
  input: openingBonCustomersInput,
  handler: async (
    { bonIds }: z.output<typeof openingBonCustomersInput>,
    qctx: Qctx,
  ): Promise<
    QueryPage<{ readonly bonId: string; readonly customerId: string; readonly name: string }>
  > => {
    if (bonIds.length === 0) return { rows: [], nextCursor: null };
    const rows = await (qctx.db as unknown as Kysely<SalesDatabase & RepairDatabase>)
      .selectFrom('salesOpeningBons as b')
      .innerJoin('repairCustomers as c', (join) =>
        join.on('c.id', '=', keptCustomerSql<string>('b.customerId')),
      )
      .select(['b.id as bonId', 'c.id as customerId', 'c.name'])
      .where('b.tenantId', '=', qctx.tenantId)
      .where('b.storeId', '=', qctx.storeId ?? '')
      .where('b.id', 'in', bonIds)
      .execute();
    return { rows, nextCursor: null };
  },
} as const;
