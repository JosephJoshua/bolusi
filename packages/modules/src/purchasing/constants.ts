// Identifiers for the `purchasing` module: buying parts from suppliers (product-scope.md,
// "Purchasing"). One supplier list per business; orders belong to a store.
//
// An order goes Draft, then Dipesan, then is received in one or more receipts. What it has received
// is never stored on the order: each receipt is its own entity, so two phones receiving the same
// order offline never collide, and the order's state is read from its receipts.

import { INVENTORY_PERMISSION, type OutsideStockSourceKind } from '../inventory/constants.js';

export const PURCHASING_MODULE_ID = 'purchasing' as const;

/** One supplier, tenant-wide: every store orders from the same list. */
export const PURCHASING_SUPPLIER_ENTITY = 'purchasing_supplier' as const;
/** One order to a supplier, in one store. */
export const PURCHASING_ORDER_ENTITY = 'purchasing_order' as const;
/** One delivery received on an order. */
export const PURCHASING_RECEIPT_ENTITY = 'purchasing_receipt' as const;
/** One supplier bill ("Tagihan supplier"): what a store owes a supplier for one nota. */
export const PURCHASING_BILL_ENTITY = 'purchasing_bill' as const;
/** One payment a store made to a supplier, for a bill or ahead of one. */
export const PURCHASING_PAYMENT_ENTITY = 'purchasing_payment' as const;
/** One return of parts to a supplier, from one store. */
export const PURCHASING_RETURN_ENTITY = 'purchasing_return' as const;
/** What came of some of a return's parts: replaced, refused back, or credited. */
export const PURCHASING_RETURN_SETTLEMENT_ENTITY = 'purchasing_return_settlement' as const;
/**
 * A supplier's credit note: money the store no longer owes (or holds as credit), for parts it
 * returned. Kept apart from the return's parts, since only those who read bills see amounts.
 */
export const PURCHASING_CREDIT_ENTITY = 'purchasing_credit' as const;
/** Money a store paid its Gudang for parts that came in from it at harga kirim (gudang/). */
export const PURCHASING_GUDANG_PAYMENT_ENTITY = 'purchasing_gudang_payment' as const;
/**
 * Money a supplier gave back, in cash or by transfer, out of the store's credit with them ("Terima
 * uang dari supplier"). Read with "Tagihan supplier", as payments are.
 */
export const PURCHASING_REFUND_ENTITY = 'purchasing_refund' as const;

/** A part's own supplier warranty days, which win over its supplier's (claims/). */
export const PURCHASING_ITEM_WARRANTY_ENTITY = 'purchasing_item_warranty' as const;
/** How a return travels to its supplier: courier and resi, keyed by the return. */
export const PURCHASING_RETURN_TRACKING_ENTITY = 'purchasing_return_tracking' as const;
/** A return's shipping cost paid from a drawer, keyed by the Kas record that paid it. */
export const PURCHASING_RETURN_SHIPPING_ENTITY = 'purchasing_return_shipping' as const;
/**
 * Titip jual (consignment/): one visit of a supplier leaving pieces at a store, or taking unsold
 * ones back. Nothing is bought: what the store owes comes from the pieces that are gone.
 */
export const PURCHASING_CONSIGNMENT_ENTITY = 'purchasing_consignment_move' as const;

export const PURCHASING_TABLE = {
  suppliers: 'purchasing_suppliers',
  orders: 'purchasing_orders',
  orderLines: 'purchasing_order_lines',
  receipts: 'purchasing_receipts',
  receiptLines: 'purchasing_receipt_lines',
  bills: 'purchasing_bills',
  billLines: 'purchasing_bill_lines',
  payments: 'purchasing_payments',
  returns: 'purchasing_returns',
  returnLines: 'purchasing_return_lines',
  returnSettlements: 'purchasing_return_settlements',
  returnSettlementLines: 'purchasing_return_settlement_lines',
  returnUndone: 'purchasing_return_undone',
  credits: 'purchasing_credits',
  refunds: 'purchasing_refunds',
  notaPhotos: 'purchasing_nota_photos',
  supplierWords: 'purchasing_supplier_words',
  gudangPayments: 'purchasing_gudang_payments',
  itemWarranties: 'purchasing_item_warranties',
  returnTracking: 'purchasing_return_tracking',
  returnShipping: 'purchasing_return_shipping',
  consignmentMoves: 'purchasing_consignment_moves',
  consignmentMoveLines: 'purchasing_consignment_move_lines',
} as const;

export const PURCHASING_OP = {
  supplierAdded: 'purchasing.supplier_added',
  supplierEdited: 'purchasing.supplier_edited',
  orderDrafted: 'purchasing.order_drafted',
  orderEdited: 'purchasing.order_edited',
  orderPlaced: 'purchasing.order_placed',
  orderCancelled: 'purchasing.order_cancelled',
  orderReceived: 'purchasing.order_received',
  /** An owner voided a delivery recorded by mistake; its parts leave stock again. */
  receiptVoided: 'purchasing.receipt_voided',
  notaPhotographed: 'purchasing.nota_photographed',
  supplierWordsKept: 'purchasing.supplier_words_kept',
  billRecorded: 'purchasing.bill_recorded',
  billEdited: 'purchasing.bill_edited',
  billVoided: 'purchasing.bill_voided',
  /**
   * What a store already owed a supplier on one nota when it started on Bolusi: a bill with no
   * parts, owed and paid like any other. The owners' to record.
   */
  openingBillRecorded: 'purchasing.opening_bill_recorded',
  supplierPaid: 'purchasing.supplier_paid',
  supplierPaymentVoided: 'purchasing.supplier_payment_voided',
  returnSent: 'purchasing.return_sent',
  returnSettled: 'purchasing.return_settled',
  supplierCredited: 'purchasing.supplier_credited',
  /**
   * A credit note entered wrong, voided by an owner with why, with the settlement it closed parts
   * with: those parts are out at the supplier again, to settle with the right credit.
   */
  returnSettlementVoided: 'purchasing.return_settlement_voided',
  /** An owner undid what a supplier was said to answer (Diganti, Ditolak): the parts are out again. */
  returnAnswerVoided: 'purchasing.return_answer_voided',
  supplierCreditVoided: 'purchasing.supplier_credit_voided',
  gudangPaid: 'purchasing.gudang_paid',
  gudangPaymentVoided: 'purchasing.gudang_payment_voided',
  /** Money a supplier gave back out of the store's credit with them, into a drawer or a bank. */
  supplierRefunded: 'purchasing.supplier_refunded',
  /** How many days a supplier answers for what it delivers, or none. */
  supplierWarrantySet: 'purchasing.supplier_warranty_set',
  /** A part's own warranty days from whoever supplies it, or none for the supplier's. */
  itemWarrantySet: 'purchasing.item_warranty_set',
  /** The courier and resi a return travels with, noted when sent or later. */
  returnTracked: 'purchasing.return_tracked',
  /** A return's shipping paid from a drawer: the Kas record (the entity) that paid it. */
  returnShippingPaid: 'purchasing.return_shipping_paid',
  /** "Terima barang titip jual": a supplier left pieces at the store. No bill, no buy price. */
  consignmentReceived: 'purchasing.consignment_received',
  /** "Ambil kembali": the supplier collected unsold pieces. Nothing is owed for them. */
  consignmentTakenBack: 'purchasing.consignment_taken_back',
} as const;

/**
 * A delivery that brought some part of an order in above what was ordered. The server flags it for
 * the owner to look at in Perlu dicek, who may send the extra back (server sync/purchasing-conflicts.ts).
 */
export const PURCHASING_CONFLICT_KEY = {
  orderOver: 'purchasing.order_over',
  /**
   * "Harga tagihan beda": a delivery priced at receiving that the server repriced to its bill, the
   * bill being what the store owes (owner decision 2026-12-10). Flagged for the owner to look at.
   */
  billRepriced: 'purchasing.bill_repriced',
} as const;

export const PURCHASING_PERMISSION = {
  /**
   * "Belanja barang": keep suppliers and order parts from them. Receiving what arrives is
   * `inventory.receive`, so a Kasir counts a delivery in without ordering (owner decision 2026-12-01).
   */
  buy: 'purchasing.buy',
  /**
   * "Tagihan supplier": record the suppliers' bills and read them. A bill carries buy prices, so
   * it is held only where everyone a device syncs for may read it (least-privilege sync).
   */
  bills: 'purchasing.bills',
  /** "Bayar supplier": pay suppliers from the drawer, a store bank account or the owner's money. */
  paySuppliers: 'purchasing.pay_suppliers',
} as const;

/** What an order is, as recorded. Whether it has arrived is read from its receipts. */
export const ORDER_STATUSES = ['draft', 'ordered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * How an order reads: a draft; ordered and nothing in yet; part of it in; all of it in; more in
 * than ordered (two phones received it offline, or the supplier sent extra); or cancelled.
 */
export const ORDER_STAGES = [
  'draft',
  'ordered',
  'partial',
  'received',
  'over',
  'cancelled',
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

/** The stages an order list can hold, to offer as a filter: still running, or done. */
export const orderStagesOf = (filter: 'open' | 'done'): readonly OrderStage[] =>
  ORDER_STAGES.filter(
    (stage) => ['draft', 'ordered', 'partial'].includes(stage) === (filter === 'open'),
  );

/**
 * Limits: enough for any real order (a month's restock runs to hundreds of parts), small enough
 * that a mistake cannot balloon a sync: a full receipt stays well under the push body limit.
 */
export const MAX_ORDER_LINES = 500;
/** Pages of one nota an order is read from ("Dari foto nota"). */
export const MAX_NOTA_PAGES = 10;
export const MAX_LINE_QTY = 10_000;
/** Pieces on one bill line written in packs (`qty` packs of `packSize`). */
export const MAX_LINE_PIECES = 100_000;
export const MAX_SUPPLIER_NAME = 120;
export const MAX_SUPPLIER_PHONE = 30;
export const MAX_PURCHASING_NOTE = 500;
/** As inventory's part name, so a line can carry any part's name. */
export const MAX_LINE_NAME = 200;
/** The most one piece can cost on a bill, in whole rupiah. Catches a mistyped run of zeros. */
export const MAX_UNIT_PRICE = 1_000_000_000;
/** The most a bill's ongkir and other charges can add, in whole rupiah. */
export const MAX_BILL_CHARGES = 1_000_000_000;
/** The supplier's own number for its nota, as printed on it. */
export const MAX_SUPPLIER_REF = 60;

/** The most one supplier payment can be, in whole rupiah (as money's largest record). */
export const MAX_PAYMENT = 1_000_000_000_000;
/** A bank transfer's reference, as money's. */
export const MAX_PAYMENT_REFERENCE = 100;

/**
 * Where a supplier payment comes from: the store's drawer (`cash`), one of its bank accounts
 * (`account:<id>`, a money transfer account), or the owner's own pocket (`owner`), which no store
 * book holds.
 */
export const OWNER_FUNDS = 'owner' as const;

/**
 * What came of returned parts: the supplier sent the same part back as a replacement (into stock),
 * refused the return (back where they were kept), or gave credit for them (a credit note).
 */
export const RETURN_ANSWERS = ['replaced', 'refused', 'credited', 'unbilled'] as const;
export type ReturnAnswer = (typeof RETURN_ANSWERS)[number];
/**
 * Every way a returned part is closed: the supplier's answers, and `cancelled` for a return
 * recorded by mistake, whose goods never left the store and are all back where they were kept.
 */
export const RETURN_OUTCOMES = [...RETURN_ANSWERS, 'cancelled'] as const;
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number];
/** The outcomes that bring goods back into the store, and the stock source each is filed under. */
export const RETURN_STOCK_SOURCE = {
  replaced: 'return_replacement',
  refused: 'return_refused',
  cancelled: 'return_cancelled',
} as const satisfies Partial<Record<ReturnOutcome, OutsideStockSourceKind>>;
export type StockOutcome = keyof typeof RETURN_STOCK_SOURCE;
export const STOCK_OUTCOMES = Object.keys(RETURN_STOCK_SOURCE) as readonly StockOutcome[];
export const bringsStock = (outcome: ReturnOutcome): outcome is StockOutcome =>
  outcome in RETURN_STOCK_SOURCE;

/**
 * Who sends parts back to a supplier and notes how they travel: whoever buys for the store
 * ("Belanja barang", owner decision 2026-12-16), or holds "Retur ke supplier". Settling what comes
 * of a return stays with the second.
 */
export const RETURN_SEND_PERMISSIONS = [
  PURCHASING_PERMISSION.buy,
  INVENTORY_PERMISSION.returnParts,
] as const;

export function sendsReturns(
  purchasing: { hasPermission(permissionId: string): boolean } | undefined,
): boolean {
  return RETURN_SEND_PERMISSIONS.some((id) => purchasing?.hasPermission(id) === true);
}

export const MAX_COURIER = 60;
export const MAX_RESI = 60;

/** Why parts go back, as typed: required, short. */
export const MAX_RETURN_REASON = 300;

/** What a bill is, as recorded. What is still owed on it is read from its payments. */
export const BILL_STATUSES = ['open', 'void'] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

/** Who sees the suppliers' bills: whoever buys and may read them. */
export function opensBills(
  purchasing: { hasPermission(permissionId: string): boolean } | undefined,
): boolean {
  return (
    purchasing?.hasPermission(PURCHASING_PERMISSION.buy) === true &&
    purchasing.hasPermission(PURCHASING_PERMISSION.bills)
  );
}

/**
 * Who sees Belanja: whoever orders from suppliers, and whoever counts in what they deliver. An order
 * picks from the parts list, so both read it.
 */
export function opensPurchasing(
  inventory: { hasPermission(permissionId: string): boolean } | undefined,
  purchasing: { hasPermission(permissionId: string): boolean } | undefined,
): boolean {
  return (
    inventory?.hasPermission(INVENTORY_PERMISSION.read) === true &&
    purchasing !== undefined &&
    (buysParts(purchasing) || purchasing.hasPermission(INVENTORY_PERMISSION.receive))
  );
}

/**
 * Who orders from suppliers: keeps the supplier list, writes, places, sends and cancels orders,
 * and fills a delivery's prices from its nota. Everyone else in Belanja only counts in what came.
 */
export function buysParts(
  purchasing: { hasPermission(permissionId: string): boolean } | undefined,
): boolean {
  return purchasing?.hasPermission(PURCHASING_PERMISSION.buy) === true;
}

/** Who counts in what arrives, from suppliers and from other stores alike ("Barang datang"). */
export function receivesGoods(
  inventory: { hasPermission(permissionId: string): boolean } | undefined,
  purchasing: { hasPermission(permissionId: string): boolean } | undefined,
): boolean {
  return (
    opensPurchasing(inventory, purchasing) &&
    inventory?.hasPermission(INVENTORY_PERMISSION.receive) === true
  );
}

export const SUPPLIER_RECORD_KIND = 'purchasing.supplier' as const;

export const ORDER_RECORD_KIND = 'purchasing.order' as const;

/** A supplier's bill: opened on its page in Belanja. */
export const BILL_RECORD_KIND = 'purchasing.bill' as const;
