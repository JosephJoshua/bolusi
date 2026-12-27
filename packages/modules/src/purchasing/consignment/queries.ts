// One supplier's Titip jual at this store: their items with what is on the shelf, the visits, and,
// for whoever reads costs and bills, what the pieces that are gone come to, what was paid and what
// is still owed. Nothing is stored: pieces and amounts are read from the stock movements and the
// payout in force when each piece left (inventory consignment-owed.ts), payments from the supplier's
// balance (payments/balances.ts), so the statement sent to the supplier and the books agree.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';

import { consignmentTermsOf } from '../../inventory/consignment.js';
import { consignmentEntries, type ConsignmentEntry } from '../../inventory/consignment-owed.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { termsInForce } from '../../inventory/cost.js';
import { heldHere } from '../../inventory/queries.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import { userNames } from '../../shared/user-names.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { consignmentBalances } from '../payments/balances.js';
import { paymentRows, type PaymentRow } from '../payments/queries.js';
import type { PurchasingDatabase } from '../schema.js';
import type { ConsignmentDirection } from './operations.js';

type Qctx = QueryContext<PurchasingDatabase>;

/** How many of the latest visits the page lists. */
export const CONSIGNMENT_VISITS_SHOWN = 10;

/** How many of the latest payments the page lists. */
export const CONSIGNMENT_PAYMENTS_SHOWN = 20;

export interface ConsignmentItemRow {
  readonly itemId: string;
  readonly name: string;
  /** Still this supplier's Titip jual; false once it became the store's own or another's. */
  readonly theirs: boolean;
  /** Theirs on this store's shelf, and set aside damaged: none of an item no longer theirs. */
  readonly onHand: number;
  readonly rusak: number;
  /** Pieces the supplier left and took back since the statement's start. */
  readonly received: number;
  readonly takenBack: number;
  /**
   * For whoever reads costs: pieces gone since the statement's start (sold, used, missing; less
   * those that came back), what they come to, and the payout a piece now. Null otherwise.
   */
  readonly gone: number | null;
  /** Of `gone`, those missing at a count or lost on a Kiriman, less those found again. */
  readonly missing: number | null;
  readonly amount: number | null;
  readonly payout: number | null;
}

export interface ConsignmentVisitRow {
  readonly id: string;
  readonly direction: ConsignmentDirection;
  readonly at: number;
  readonly userName: string | null;
  readonly note: string | null;
  readonly pieces: number;
}

export interface SupplierConsignmentRow {
  /** The supplier's Titip jual items, by name. Empty when they have none. */
  readonly items: readonly ConsignmentItemRow[];
  readonly visits: readonly ConsignmentVisitRow[];
  /**
   * The latest payments for Titip jual, cancelled ones included, for whoever reads the money: no
   * bill shows them, so a mistyped one is cancelled from here. Empty otherwise.
   */
  readonly payments: readonly PaymentRow[];
  /**
   * Where the statement starts: the day asked for, or a payment for Titip jual; null for the whole
   * history (asked for, or never paid).
   */
  readonly since: number | null;
  /** When Titip jual was last paid, for whoever reads the money; null when never (or not read). */
  readonly lastPaidAt: number | null;
  /**
   * For whoever reads costs and bills: what every piece gone so far comes to, what was paid for
   * Titip jual and what is left to pay. Null otherwise, never Rp 0.
   */
  readonly money: {
    readonly total: number;
    readonly paid: number;
    readonly owed: number;
    /** Paid beyond what is owed now: it waits for the next pieces to go. */
    readonly ahead: number;
    /** What the pieces gone since the statement's start come to. */
    readonly period: number;
    /**
     * What stood before the statement's start: above zero, still unpaid from before it ("Sisa
     * sebelumnya"); below, money already paid toward this period.
     */
    readonly carried: number;
  } | null;
}

export const supplierConsignmentInput = z
  .object({
    supplierId: z.string().min(1),
    /**
     * Count pieces from the last payment for Titip jual, from the last one that left nothing owed
     * (`unpaid`: every piece behind what is owed now), from the very start, or from a moment.
     */
    since: z
      .union([
        z.literal('lastPayment'),
        z.literal('unpaid'),
        z.literal('start'),
        z.number().int().positive(),
      ])
      .default('lastPayment'),
  })
  .strict();

interface MoneyAt {
  readonly at: number;
  readonly amount: number;
}

/** When a payment for Titip jual last left nothing owed for the pieces gone by then; else null. */
export function lastSettledAt(
  owed: readonly MoneyAt[],
  payments: readonly MoneyAt[],
): number | null {
  const upTo = (rows: readonly MoneyAt[], at: number): number =>
    rows.reduce((sum, row) => (row.at <= at ? sum + row.amount : sum), 0);
  return payments.reduce<number | null>(
    (last, { at }) =>
      (last === null || at > last) && upTo(owed, at) <= upTo(payments, at) ? at : last,
    null,
  );
}

/** Whether pieces on an entry went missing (or were found again), rather than sold or used. */
const isMissing = (entry: Pick<ConsignmentEntry, 'kind'>): boolean =>
  entry.kind === 'counted' || entry.kind === 'lost' || entry.kind === 'found';

/** What was paid for Titip jual: a bill's payment says nothing about what sold. */
async function standingPayments(qctx: Qctx, supplierId: string): Promise<MoneyAt[]> {
  const rows = await qctx.db
    .selectFrom('purchasingPayments')
    .select(['createdAt', 'amount'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('supplierId', '=', supplierId)
    .where('voidedAt', 'is', null)
    .where('consignment', '=', 1)
    .execute();
  return rows.map((row) => ({ at: Number(row.createdAt), amount: Number(row.amount) }));
}

export async function supplierConsignmentHandler(
  input: z.output<typeof supplierConsignmentInput>,
  qctx: Qctx,
): Promise<QueryPage<SupplierConsignmentRow>> {
  const { supplierId } = input;
  const inventory = qctx.db as unknown as Kysely<InventoryDatabase>;
  const readsMoney =
    qctx.hasPermission(INVENTORY_PERMISSION.readCost) &&
    qctx.hasPermission(PURCHASING_PERMISSION.bills);
  const paid = readsMoney ? await standingPayments(qctx, supplierId) : [];
  const lastPaid = paid.reduce<number | null>((last, { at }) => Math.max(last ?? 0, at), null);
  const moves = await qctx.db
    .selectFrom('purchasingConsignmentMoves as m')
    .innerJoin('purchasingConsignmentMoveLines as l', 'l.moveId', 'm.id')
    .select(['m.id', 'm.direction', 'm.at', 'm.userId', 'm.note', 'l.itemId', 'l.qty'])
    .where('m.tenantId', '=', qctx.tenantId)
    .where('m.storeId', '=', qctx.storeId)
    .where('m.supplierId', '=', supplierId)
    .orderBy('m.at', 'desc')
    .orderBy('m.id', 'desc')
    .execute();

  const entries = readsMoney
    ? await consignmentEntries(
        qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
        { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
        { supplierIds: [supplierId] },
      )
    : [];
  const since =
    input.since === 'lastPayment'
      ? lastPaid
      : input.since === 'unpaid'
        ? lastSettledAt(entries, paid)
        : input.since === 'start'
          ? null
          : input.since;
  const from = since ?? Number.NEGATIVE_INFINITY;

  // The supplier's items now, and any that still carry pieces or figures from when they were.
  const current = await inventory
    .selectFrom('inventoryItems')
    .select(['id', 'name'])
    .where('tenantId', '=', qctx.tenantId)
    .where('consignmentSupplierId', '=', supplierId)
    .execute();
  const names = new Map(current.map((row) => [row.id, row.name]));
  const pastIds = [
    ...new Set([...entries.map((e) => e.itemId), ...moves.map((m) => m.itemId)]),
  ].filter((id) => !names.has(id));
  if (pastIds.length > 0) {
    const past = await inventory
      .selectFrom('inventoryItems')
      .select(['id', 'name'])
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', pastIds)
      .execute();
    for (const row of past) names.set(row.id, row.name);
  }
  const itemIds = [...names.keys()];
  const theirs = new Set(current.map((row) => row.id));
  // An item changes hands only while no store holds a piece, so whatever is here of one that is no
  // longer theirs belongs to its owner now.
  const held = await heldHere(qctx, [...theirs]);
  const terms = readsMoney
    ? await consignmentTermsOf(
        qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
        qctx.tenantId,
        itemIds,
      )
    : new Map();

  const sum = (rows: readonly { readonly itemId: string; readonly n: number }[]) => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.itemId, (map.get(row.itemId) ?? 0) + row.n);
    return map;
  };
  const inPeriod = moves.filter((move) => Number(move.at) >= from);
  const received = sum(
    inPeriod
      .filter((m) => m.direction === 'in')
      .map((m) => ({ itemId: m.itemId, n: Number(m.qty) })),
  );
  const takenBack = sum(
    inPeriod
      .filter((m) => m.direction === 'out')
      .map((m) => ({ itemId: m.itemId, n: Number(m.qty) })),
  );
  const recent = entries.filter((entry) => entry.at >= from);
  const gone = sum(recent.map((entry) => ({ itemId: entry.itemId, n: entry.pieces })));
  const missing = sum(
    recent.filter(isMissing).map((entry) => ({ itemId: entry.itemId, n: entry.pieces })),
  );
  const amount = sum(recent.map((entry) => ({ itemId: entry.itemId, n: entry.amount })));

  const items: ConsignmentItemRow[] = itemIds
    .map((itemId) => {
      const now = termsInForce(terms.get(itemId) ?? [])(Number.MAX_SAFE_INTEGER);
      return {
        itemId,
        name: names.get(itemId) ?? '',
        theirs: theirs.has(itemId),
        onHand: held.get(itemId)?.onHand ?? 0,
        rusak: held.get(itemId)?.rusak ?? 0,
        received: received.get(itemId) ?? 0,
        takenBack: takenBack.get(itemId) ?? 0,
        gone: readsMoney ? (gone.get(itemId) ?? 0) : null,
        missing: readsMoney ? (missing.get(itemId) ?? 0) : null,
        amount: readsMoney ? (amount.get(itemId) ?? 0) : null,
        payout: readsMoney && now?.supplierId === supplierId ? now.payout : null,
      };
    })
    // A past item shows only while something of it is in the statement.
    .filter(
      (item) =>
        item.theirs || (item.gone ?? 0) !== 0 || item.received !== 0 || item.takenBack !== 0,
    )
    .sort((a, b) => a.name.localeCompare(b.name) || (a.itemId < b.itemId ? -1 : 1));

  const visitIds = [...new Set(moves.map((move) => move.id))].slice(0, CONSIGNMENT_VISITS_SHOWN);
  const users = await userNames(
    qctx.db,
    moves.map((move) => move.userId),
  );
  const visits: ConsignmentVisitRow[] = visitIds.map((id) => {
    const lines = moves.filter((move) => move.id === id);
    const head = lines[0]!;
    return {
      id,
      direction: head.direction as ConsignmentDirection,
      at: Number(head.at),
      userName: users.get(head.userId) ?? null,
      note: head.note,
      pieces: lines.reduce((total, line) => total + Number(line.qty), 0),
    };
  });

  let money: SupplierConsignmentRow['money'] = null;
  if (readsMoney) {
    const balance = (await consignmentBalances(qctx, [supplierId])).get(supplierId) ?? {
      total: 0,
      paid: 0,
      owed: 0,
      ahead: 0,
    };
    const period = recent.reduce((all, entry) => all + entry.amount, 0);
    money = { ...balance, period, carried: balance.total - balance.paid - period };
  }
  const payments = readsMoney
    ? (await paymentRows(qctx, { consignmentOf: supplierId }))
        .reverse()
        .slice(0, CONSIGNMENT_PAYMENTS_SHOWN)
    : [];
  return {
    rows: [{ items, visits, payments, since, lastPaidAt: lastPaid, money }],
    nextCursor: null,
  };
}

/**
 * Read by whoever counts deliveries in; the amounts only by whoever also reads costs and bills
 * (`money` and each item's figures are null otherwise).
 */
export const supplierConsignmentQuery = {
  name: 'supplierConsignment',
  permission: INVENTORY_PERMISSION.receive,
  input: supplierConsignmentInput,
  handler: supplierConsignmentHandler,
} as const;

// ── consignmentDebts ───────────────────────────────────────────────────────────────────────────

/** A supplier this store still owes for Titip jual. */
export interface ConsignmentDebtRow {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly owed: number;
}

/**
 * Whom the store still owes for Titip jual, by name: it has no bill, so Tagihan lists it beside
 * them. Empty for whoever may not read costs, as on the supplier's page.
 */
export const consignmentDebtsQuery = {
  name: 'consignmentDebts',
  permission: PURCHASING_PERMISSION.bills,
  input: z.object({}).strict(),
  handler: async (
    _input: Record<string, never>,
    qctx: Qctx,
  ): Promise<QueryPage<ConsignmentDebtRow>> => {
    if (!qctx.hasPermission(INVENTORY_PERMISSION.readCost)) return { rows: [], nextCursor: null };
    const owed = new Map(
      [...(await consignmentBalances(qctx))].flatMap(([supplierId, balance]) =>
        balance.owed > 0 ? [[supplierId, balance.owed] as const] : [],
      ),
    );
    if (owed.size === 0) return { rows: [], nextCursor: null };
    const suppliers = await qctx.db
      .selectFrom('purchasingSuppliers')
      .select(['id', 'name'])
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', [...owed.keys()])
      .execute();
    return {
      rows: suppliers
        .map((row) => ({
          supplierId: row.id,
          supplierName: row.name,
          owed: owed.get(row.id) ?? 0,
        }))
        .sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
      nextCursor: null,
    };
  },
} as const;
