// What each bill still owes and what a supplier holds as credit, read from the store's standing
// bills and payments. Nothing is stored: a payment recorded offline, a bill corrected or voided
// later, changes the figures on the next read, and the same records always give the same figures.
//
// A supplier's credit note (for returned parts) counts as a payment does. Money a supplier gave
// back (a refund) takes that much off their credit before it pays any bill; it is never more than
// the credit left when it was recorded (refunds.ts).
//
// A payment goes first to the bill it names, as far as that bill still owes. Whatever is left, a
// payment made ahead (no bill), more than its bill came to, or one whose bill was voided, is the
// supplier's credit, and pays their bills in the order they fall due (the earliest due date, then
// the earliest nota). What remains after every bill is paid is credit still held. Where the
// supplier gave back more than is left (a bill corrected up, or a payment cancelled, after its money
// came back), that much was not paid after all: the bills due last owe it again.
//
// Titip jual (owner decision 2026-12-16) stands beside the bills, never among them. What a store
// owes a supplier for pieces that are gone (inventory consignment-owed.ts) is paid only by money
// paid through "Bayar titip jual", which its payment says (`consignment`). Such money pays no bill,
// and no other money or credit pays Titip jual, so a bill once paid stays paid whatever sells later.
// Money paid for Titip jual beyond what is owed (a customer brought a paid piece back) waits for
// the next pieces to go (`ahead`).
import type { QueryContext, ReadonlyProjectionDb } from '@bolusi/core';

import { consignmentOwed } from '../../inventory/consignment-owed.js';
import type { InventoryDatabase } from '../../inventory/schema.js';

import type { PurchasingDatabase } from '../schema.js';

type Qctx = QueryContext<PurchasingDatabase>;
/** What balances read: one store's records, from a query or a rule. */
type BalanceScope = Pick<Qctx, 'db' | 'tenantId' | 'storeId'>;

export interface BillToPay {
  readonly id: string;
  readonly supplierId: string;
  readonly total: number;
  readonly billedOn: number;
  readonly dueOn: number | null;
  readonly billNumber: string;
}

export interface PaymentPart {
  readonly supplierId: string;
  readonly billId: string | null;
  /** Below zero for money the supplier gave back: it comes off their credit. */
  readonly amount: number;
}

export interface Balances {
  /** By bill: what its own payments and the supplier's credit have paid of it, at most its total. */
  readonly paid: ReadonlyMap<string, number>;
  /**
   * By bill: what of `paid` came from the supplier's credit rather than its own payments. Below
   * zero: what the supplier gave back of those payments, which the bill owes again.
   */
  readonly fromCredit: ReadonlyMap<string, number>;
  /** By supplier: credit left once every bill is paid. */
  readonly credit: ReadonlyMap<string, number>;
  /**
   * By supplier: the same, below zero where more was given back than there is credit, which
   * `credit` leaves out and the bills owe again.
   */
  readonly creditLeft: ReadonlyMap<string, number>;
}

/** When a bill falls due, for the order credit pays bills in. */
function dueOrder(a: BillToPay, b: BillToPay): number {
  return (
    (a.dueOn ?? a.billedOn) - (b.dueOn ?? b.billedOn) ||
    a.billedOn - b.billedOn ||
    a.billNumber.localeCompare(b.billNumber) ||
    a.id.localeCompare(b.id)
  );
}

/** The standing bills and payments of a store, allocated as the header says. */
export function allocate(bills: readonly BillToPay[], payments: readonly PaymentPart[]): Balances {
  const owed = new Map(bills.map((bill) => [bill.id, bill.total]));
  const supplierOf = new Map(bills.map((bill) => [bill.id, bill.supplierId]));
  const paid = new Map<string, number>();
  const fromCredit = new Map<string, number>();
  const pool = new Map<string, number>();
  const addTo = (map: Map<string, number>, key: string, amount: number) =>
    map.set(key, (map.get(key) ?? 0) + amount);

  for (const payment of payments) {
    if (payment.amount < 0) {
      addTo(pool, payment.supplierId, payment.amount);
      continue;
    }
    const left =
      payment.billId !== null && supplierOf.get(payment.billId) === payment.supplierId
        ? (owed.get(payment.billId) ?? 0)
        : 0;
    const applied = Math.min(left, payment.amount);
    if (applied > 0 && payment.billId !== null) {
      owed.set(payment.billId, left - applied);
      addTo(paid, payment.billId, applied);
    }
    if (payment.amount > applied) addTo(pool, payment.supplierId, payment.amount - applied);
  }

  for (const bill of [...bills].sort(dueOrder)) {
    const credit = pool.get(bill.supplierId) ?? 0;
    const applied = Math.min(credit, owed.get(bill.id) ?? 0);
    if (applied <= 0) continue;
    pool.set(bill.supplierId, credit - applied);
    owed.set(bill.id, (owed.get(bill.id) ?? 0) - applied);
    addTo(paid, bill.id, applied);
    addTo(fromCredit, bill.id, applied);
  }

  // A refund is checked against the credit it takes, so none is left below zero but by a bill
  // corrected or a payment cancelled after it: then there is no credit, never a negative one.
  const creditLeft = new Map(pool);
  for (const bill of [...bills].sort(dueOrder).reverse()) {
    const back = Math.min(-(pool.get(bill.supplierId) ?? 0), paid.get(bill.id) ?? 0);
    if (back <= 0) continue;
    addTo(pool, bill.supplierId, back);
    addTo(paid, bill.id, -back);
    addTo(fromCredit, bill.id, -back);
  }
  for (const [supplierId, credit] of pool) if (credit <= 0) pool.delete(supplierId);
  return { paid, fromCredit, credit: pool, creditLeft };
}

/**
 * The store's balances, for every supplier or only `supplierIds`. Reads every standing bill of
 * those suppliers, since credit pays any of them; each bill is one row with its total.
 */
export async function storeBalances(
  qctx: BalanceScope,
  supplierIds: readonly string[] | null = null,
  /**
   * `withoutCredit`, `withoutPayment`: read as if that credit note or payment were voided, to judge
   * voiding it. `beforeMs`: as the books stood then, for a report.
   */
  options: {
    readonly withoutCredit?: string;
    readonly withoutPayment?: string;
    readonly beforeMs?: number;
  } = {},
): Promise<Balances & { readonly bills: readonly BillToPay[] }> {
  if (supplierIds !== null && supplierIds.length === 0) {
    return {
      paid: new Map(),
      fromCredit: new Map(),
      credit: new Map(),
      creditLeft: new Map(),
      bills: [],
    };
  }
  let billQuery = qctx.db
    .selectFrom('purchasingBills as b')
    .leftJoin('purchasingBillLines as l', 'l.billId', 'b.id')
    .select((eb) => [
      'b.id',
      'b.supplierId',
      'b.billNumber',
      'b.billedOn',
      'b.dueOn',
      'b.charges',
      eb.fn
        .coalesce(eb.fn.sum<number | string>(eb('l.qty', '*', eb.ref('l.unitPrice'))), eb.lit(0))
        .as('parts'),
    ])
    .where('b.tenantId', '=', qctx.tenantId)
    .where('b.storeId', '=', qctx.storeId)
    .where('b.status', '=', 'open')
    .groupBy(['b.id', 'b.supplierId', 'b.billNumber', 'b.billedOn', 'b.dueOn', 'b.charges']);
  let paymentQuery = qctx.db
    .selectFrom('purchasingPayments')
    .select((eb) => ['supplierId', 'billId', eb.fn.sum<number | string>('amount').as('amount')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('voidedAt', 'is', null)
    // Money paid for Titip jual pays no bill (`consignmentBalances`).
    .where('consignment', '=', 0)
    .groupBy(['supplierId', 'billId']);
  if (supplierIds !== null) {
    billQuery = billQuery.where('b.supplierId', 'in', supplierIds);
    paymentQuery = paymentQuery.where('supplierId', 'in', supplierIds);
  }
  let creditQuery = qctx.db
    .selectFrom('purchasingCredits')
    .select((eb) => ['supplierId', 'billId', eb.fn.sum<number | string>('amount').as('amount')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('voidedAt', 'is', null)
    .groupBy(['supplierId', 'billId']);
  if (supplierIds !== null) creditQuery = creditQuery.where('supplierId', 'in', supplierIds);
  if (options.withoutCredit !== undefined) {
    creditQuery = creditQuery.where('id', '!=', options.withoutCredit);
  }
  if (options.withoutPayment !== undefined) {
    paymentQuery = paymentQuery.where('id', '!=', options.withoutPayment);
  }
  const { beforeMs } = options;
  let refundQuery = qctx.db
    .selectFrom('purchasingRefunds')
    .select((eb) => ['supplierId', eb.fn.sum<number | string>('amount').as('amount')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .groupBy(['supplierId']);
  if (supplierIds !== null) refundQuery = refundQuery.where('supplierId', 'in', supplierIds);
  if (beforeMs !== undefined) {
    billQuery = billQuery.where('b.billedOn', '<', beforeMs);
    paymentQuery = paymentQuery.where('createdAt', '<', beforeMs);
    creditQuery = creditQuery.where('createdAt', '<', beforeMs);
    refundQuery = refundQuery.where('createdAt', '<', beforeMs);
  }
  const [billRows, paymentRows, creditRows, refundRows] = await Promise.all([
    billQuery.execute(),
    paymentQuery.execute(),
    creditQuery.execute(),
    refundQuery.execute(),
  ]);
  const bills = billRows.map((row) => ({
    id: row.id,
    supplierId: row.supplierId,
    billNumber: row.billNumber,
    billedOn: Number(row.billedOn),
    dueOn: row.dueOn === null ? null : Number(row.dueOn),
    total: Number(row.charges) + Number(row.parts),
  }));
  // A credit note pays like a payment: its bill first, the rest is the supplier's credit.
  const payments = [
    ...[...paymentRows, ...creditRows].map((row) => ({
      supplierId: row.supplierId,
      billId: row.billId,
      amount: Number(row.amount),
    })),
    ...refundRows.map((row) => ({
      supplierId: row.supplierId,
      billId: null,
      amount: -Number(row.amount),
    })),
  ];
  return { ...allocate(bills, payments), bills };
}

/**
 * Whether cancelling a payment takes away credit the supplier already gave back: `without` it,
 * less credit is left than nothing, and less than is left `now`.
 */
export function takesCreditGivenBack(now: number, without: number): boolean {
  return without < 0 && without < now;
}

/** One supplier's Titip jual at a store: what the pieces gone come to, and what was paid for them. */
export interface ConsignmentBalance {
  /** What every piece gone so far comes to. */
  readonly total: number;
  /** Money paid through "Bayar titip jual", cancelled payments left out. */
  readonly paid: number;
  /** What is left to pay: never below nothing. */
  readonly owed: number;
  /** Paid beyond what is owed now: it waits for the next pieces to go. */
  readonly ahead: number;
}

/** What is owed and what was paid, as a balance. */
export function consignmentBalance(total: number, paid: number): ConsignmentBalance {
  return { total, paid, owed: Math.max(0, total - paid), ahead: Math.max(0, paid - total) };
}

/**
 * Each supplier's Titip jual balance at the store, for `supplierIds` or every supplier with any.
 * Read only where costs are held: what is owed comes from the payouts.
 */
export async function consignmentBalances(
  qctx: BalanceScope,
  supplierIds: readonly string[] | null = null,
  options: { readonly beforeMs?: number } = {},
): Promise<Map<string, ConsignmentBalance>> {
  if (supplierIds !== null && supplierIds.length === 0) return new Map();
  const owed = await consignmentOwed(
    qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
    { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
    { supplierIds, ...options },
  );
  let query = qctx.db
    .selectFrom('purchasingPayments')
    .select((eb) => ['supplierId', eb.fn.sum<number | string>('amount').as('amount')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('voidedAt', 'is', null)
    .where('consignment', '=', 1)
    .groupBy('supplierId');
  if (supplierIds !== null) query = query.where('supplierId', 'in', supplierIds);
  if (options.beforeMs !== undefined) query = query.where('createdAt', '<', options.beforeMs);
  const paid = new Map((await query.execute()).map((row) => [row.supplierId, Number(row.amount)]));
  const out = new Map<string, ConsignmentBalance>();
  for (const supplierId of new Set([...owed.keys(), ...paid.keys()])) {
    out.set(supplierId, consignmentBalance(owed.get(supplierId) ?? 0, paid.get(supplierId) ?? 0));
  }
  return out;
}
