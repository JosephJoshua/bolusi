// The dialect-neutral shape the `sales` appliers and queries are typed against, as pay's schema.ts:
// no boolean columns (0/1 integers), times are ms epoch integers, money is integer IDR. Column order
// is the DDL order in both migrations and the manifest.
//
// A customer's category and bon limit are kept as history, one row per change, so who moved a
// customer to Grosir and when stays on record.

import type { ApprovalRequestsTable } from '../approvals/schema.js';
import type {
  InventoryCategoriesTable,
  InventoryItemFacetsTable,
  InventoryItemCategoriesTable,
  InventoryItemsTable,
} from '../inventory/schema.js';
import type { RepairCustomersTable, RepairTicketsTable } from '../repair/schema.js';

/** One price category as the list was last saved. Umum's id is the tenant id. */
export interface SalesPriceCategoriesTable {
  id: string;
  tenantId: string;
  name: string;
  /** Its place in the list; Umum is 0. */
  position: number;
  /** Integer IDR a customer in this category may owe at most, unless given their own. */
  bonLimit: number;
  /** Days a sale's bon may stay unpaid before it is overdue. */
  bonDays: number;
  /** 1 once taken off the list: its customers buy at Umum again. */
  archived: number;
  updatedBy: string;
  updatedAt: number;
}

/** One change to a customer's category. Keyed by the op; the entity is the customer. */
export interface SalesCustomerCategoriesTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  /** Null: Umum. */
  categoryId: string | null;
  setBy: string;
  setAt: number;
}

/** One change to a customer's own bon limit. Keyed by the op; the entity is the customer. */
export interface SalesCustomerBonLimitsTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  /** Integer IDR, or null: their category's limit. */
  bonLimit: number | null;
  setBy: string;
  setAt: number;
}

/** One KTP kept for a customer; the latest is in force. Keyed by the op; the entity is the customer. */
export interface SalesCustomerKtpsTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  nik: string;
  /** The name as the KTP has it, which may differ from the customer's in the list. */
  name: string;
  /** A `MediaRef` in canonical JSON. */
  photoJson: string;
  recordedBy: string;
  recordedAt: number;
}

/** That a KTP was kept for a customer, and when. Keyed by the op; the entity is the customer. */
export interface SalesCustomerKtpMarksTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  markedBy: string;
  markedAt: number;
}

/**
 * A bill sent to a customer, or the day they promised to pay. Keyed by the op; the entity is the
 * customer. Kept as history: the latest of each kind stands.
 */
export interface SalesBillingsTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  /** `BillingKind`. */
  kind: string;
  /** A time on the promised day; null on a bill sent, and on a promise taken off. */
  promisedOn: number | null;
  madeBy: string;
  madeAt: number;
}

/**
 * One category's bon limit as a list save set it, keyed by the op: what a customer in it could owe
 * from `setAt` on, so a sale on bon is judged by the limit in force when it was made.
 */
export interface SalesCategoryBonLimitsTable {
  id: string;
  tenantId: string;
  categoryId: string;
  /** Integer IDR. */
  bonLimit: number;
  setBy: string;
  setAt: number;
}

/** One item's price for one category on the business's list now: its latest set in the history. */
export interface SalesPricesTable {
  tenantId: string;
  itemId: string;
  /** Umum's is the tenant id. */
  categoryId: string;
  /** Integer IDR. */
  price: number;
  setBy: string;
  setAt: number;
}

/** One item's price for one category in one store, over the business's list. */
export interface SalesStorePricesTable {
  tenantId: string;
  storeId: string;
  itemId: string;
  categoryId: string;
  price: number;
  setBy: string;
  setAt: number;
}

/**
 * One price set or cleared on the business's list, keyed by the op: what an item cost in a category
 * from `setAt` on, so a sale is judged at the price in force when it was made.
 */
export interface SalesPriceHistoryTable {
  id: string;
  tenantId: string;
  itemId: string;
  categoryId: string;
  /** Integer IDR, or null: cleared. */
  price: number | null;
  setBy: string;
  setAt: number;
}

/**
 * How far under Umum a price category buys an item category's goods, in whole percent, or null when
 * taken off: every setting, keyed by the op, with the time it took effect (pricing.ts).
 */
export interface SalesPriceRulesTable {
  id: string;
  tenantId: string;
  /** `inventory_categories.id`, or the tenant id for items filed under none. */
  itemCategoryId: string;
  /** The price category (`sales_price_categories.id`), never Umum. */
  categoryId: string;
  percent: number | null;
  setBy: string;
  setAt: number;
}

/** One store price set or cleared, keyed by the op, as `SalesPriceHistoryTable` for the list. */
export interface SalesStorePriceHistoryTable {
  id: string;
  tenantId: string;
  storeId: string;
  itemId: string;
  categoryId: string;
  /** Integer IDR, or null: the list's price again. */
  price: number | null;
  setBy: string;
  setAt: number;
}

/** One sale at the counter, as it was rung up. */
export interface SalesSalesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `J-K7Q-0042`, minted on the device that rang it up. */
  saleNumber: string;
  /** The customer it was sold to, or null for an anonymous sale (Umum). */
  customerId: string | null;
  /** The category its prices came from; Umum's is the tenant id. */
  categoryId: string;
  /** Integer IDR: what was charged, the sum of its lines less the discount, with its rounding. */
  total: number;
  /** Integer IDR taken off the lines; 0 when sold at the list. */
  discount: number;
  /** Integer IDR left owing on bon when it was rung up; 0 when paid in full. */
  bon: number;
  /** Integer IDR a sale paid all in cash was rounded by ("Pembulatan"); negative rounds down. */
  rounding: number;
  /** Why it was discounted; null without a discount. */
  discountReason: string | null;
  /** Pieces sold, across its lines. */
  pieces: number;
  /** Who served the customer: the sale counts for them, in reports and commission. */
  soldBy: string;
  soldAt: number;
  /** Who recorded it paid in full, and when; null while it is not. */
  settledBy: string | null;
  settledAt: number | null;
  /** Who cancelled it whole ("Batalkan penjualan"), when and why; null while it stands. */
  cancelledBy: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  /** The quote it was made from ("Penawaran"), whose prices it kept; null for most sales. */
  quoteId: string | null;
  /** The order a salesperson sent the cashier that it was made from; null for most sales. */
  orderId: string | null;
  /** Who rang it up and took the money, when `soldBy` is someone else; null when they did. */
  cashierId: string | null;
}

/** One item on a sale, at the price it sold for. An item is on a sale once. */
export interface SalesSaleLinesTable {
  saleId: string;
  tenantId: string;
  storeId: string;
  /** Its place on the sale, from 0. */
  position: number;
  itemId: string;
  /** The item's name when it sold, as the receipt printed it. */
  name: string;
  qty: number;
  /** Integer IDR a piece. */
  unitPrice: number;
}

/** A paket a sale applied ("Paket"), as it stood then: its saving came off the sale's total. */
export interface SalesSalePaketsTable {
  saleId: string;
  tenantId: string;
  storeId: string;
  position: number;
  paketId: string;
  name: string;
  count: number;
  /** Integer IDR one paket saved. */
  saving: number;
}

/**
 * "Paket": a few items sold together at one price, business-wide. Every setting, keyed by its op, so
 * a sale reads the paket as it stood when it was made.
 */
export interface SalesPaketVersionsTable {
  id: string;
  tenantId: string;
  paketId: string;
  name: string;
  /** JSON `[{ itemId, qty }]`. */
  items: string;
  /** Integer IDR for the whole paket. */
  price: number;
  /** 1 once taken off the list. */
  archived: number;
  setBy: string;
  setAt: number;
}

/** "Retur barang": pieces brought back from one sale, and what of the sale came off for them. */
export interface SalesReturnsTable {
  id: string;
  tenantId: string;
  storeId: string;
  saleId: string;
  /** Integer IDR: the pieces' share of what the sale cost, after its discount. */
  amount: number;
  reason: string;
  returnedBy: string;
  returnedAt: number;
  /** "Tukar barang": the sale of the goods taken instead, which their value paid; else null. */
  exchangeSaleId: string | null;
  /** JSON of its pieces swapped for the same product (`zKeptPieces`), whose paket stays; else null. */
  kept: string | null;
  /** JSON of the paket saving the new sale takes off itself (`zSwapSaving`); else null. */
  swapSaving: string | null;
}

/** One item of a return: how many came back and whether they went to Rusak. */
export interface SalesReturnLinesTable {
  returnId: string;
  tenantId: string;
  storeId: string;
  saleId: string;
  itemId: string;
  qty: number;
  /** 1 when the pieces came back damaged and went to Rusak, 0 back to stock. */
  damaged: number;
}

/**
 * How long one item category's warranty lasts, business-wide ("Garansi"): every setting, keyed by
 * its op, so a sale reads the days in force when it was made. None yet: no warranty.
 */
export interface SalesWarrantiesTable {
  id: string;
  tenantId: string;
  /** `inventory_categories.id`. */
  categoryId: string;
  /** 0: none from then on. */
  days: number;
  setBy: string;
  setAt: number;
}

/**
 * "Pembulatan tunai": the step one store rounds a sale paid all in cash to, every setting keyed by
 * its op, so a sale reads the step in force when it was made. None yet: the default step.
 */
/** Each answer to whether the store had debts from before Bolusi; the latest one stands. */
export interface SalesOpeningAnswersTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** 1: there were none. 0: that answer was taken back. */
  none: number;
  answeredBy: string;
  answeredAt: number;
}

export interface SalesCashRoundingTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Rp: 0 rounds nothing. */
  step: number;
  setBy: string;
  setAt: number;
}

/**
 * "Isi dari pesan": the item a buyer's words meant, as a person matched it: for that buyer when
 * the cart named one, else for anyone. Every match kept; the latest wins.
 */
export interface SalesOrderWordsTable {
  id: string;
  tenantId: string;
  customerId: string | null;
  /** The buyer's words, as `orderWordKey` keeps them. */
  said: string;
  itemId: string;
  setBy: string;
  setAt: number;
}

/**
 * A faulty piece of a sale swapped for the same item under warranty ("Klaim garansi"). Its two
 * stock moves are filed under the claim: the new piece out, the faulty one into Rusak.
 */
export interface SalesWarrantyClaimsTable {
  id: string;
  tenantId: string;
  storeId: string;
  saleId: string;
  itemId: string;
  qty: number;
  reason: string;
  claimedBy: string;
  claimedAt: number;
}

/**
 * A cart being paid by QR before it is rung up (`sales.checkout_opened`): the server takes a QR
 * payment for it up to its total. Its id becomes the sale's id, and its number the sale's number.
 */
export interface SalesCheckoutsTable {
  id: string;
  tenantId: string;
  storeId: string;
  saleNumber: string;
  /** Integer IDR: the cart's total when it was last opened. */
  total: number;
  /** The cart's customer, goods and discount when last opened; null from an app before they were kept. */
  customerId: string | null;
  /** JSON `{ lines: [{ itemId, qty }], discount: { amount, reason } | null }`, lines in order. */
  cartJson: string | null;
  openedBy: string;
  openedAt: number;
}

/** What a customer owed on bon before the store started with Bolusi ("Mulai menggunakan Bolusi"). */
export interface SalesOpeningBonsTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string;
  /** Integer IDR owed when the store started. */
  amount: number;
  /** When it is due, ms epoch. */
  dueOn: number;
  note: string | null;
  recordedBy: string;
  recordedAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/**
 * "Penawaran": goods priced for a named customer before they buy. Its prices hold until
 * `validUntil`; a sale made from it by then may charge them, once. Never written again: a change
 * is the quote withdrawn and another written.
 */
export interface SalesQuotesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** `P-K7Q-0003`, minted on the device that wrote it. */
  quoteNumber: string;
  customerId: string;
  /** The category its prices came from when written. */
  categoryId: string;
  /** 'store': written at the counter; 'link': ordered by the customer from their link. */
  origin: string;
  /** Integer IDR: its lines less pakets and the discount. */
  total: number;
  discount: number;
  discountReason: string | null;
  /** JSON `[{ paketId, name, count, saving }]`, as a sale keeps them; `[]` when none. */
  paketsJson: string;
  /** ms epoch: its prices hold up to this moment. */
  validUntil: number;
  /** A note to the buyer, printed with it. */
  note: string | null;
  /** 'pickup' or 'delivery' as the buyer asked, or null when not said. */
  delivery: string | null;
  writtenBy: string;
  writtenAt: number;
  /** When the buyer said yes to it from their link; null while they have not. */
  agreedAt: number | null;
  cancelledBy: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
}

/**
 * "Link pesanan": a customer's standing order link in one store. The code is the link's only
 * credential; a null code is a link turned off.
 */
export interface SalesOrderLinksTable {
  customerId: string;
  tenantId: string;
  storeId: string;
  /** Twelve Crockford base32 characters, a hash of `nonce` and where the link lives. */
  code: string | null;
  nonce: string | null;
  setBy: string;
  setAt: number;
}

/** A cart emptied before it was paid. */
export interface SalesEmptiedCartsTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** JSON: `cartEmptiedPayload`'s lines. */
  lines: string;
  /** Null when an item had no price. */
  total: number | null;
  emptiedBy: string;
  emptiedAt: number;
}

/** An order a salesperson sent the cashier ("Kirim ke kasir"). Never edited once sent. */
export interface SalesCounterOrdersTable {
  id: string;
  tenantId: string;
  storeId: string;
  customerId: string | null;
  categoryId: string;
  /** JSON: `counterOrderSentPayload`'s lines. */
  lines: string;
  total: number;
  sentBy: string;
  sentAt: number;
  /** The cashier who opened it last; null until one does. */
  takenBy: string | null;
  takenAt: number | null;
  /** Put back by whoever opened it; null while they have it. */
  releasedAt: number | null;
  /** Who took it off the list unpaid, when and why (machine.ts); null while it was not. */
  closedBy: string | null;
  closedAt: number | null;
  closeWhy: string | null;
}

/** One item on a quote, at the price it holds. */
export interface SalesQuoteLinesTable {
  quoteId: string;
  tenantId: string;
  storeId: string;
  position: number;
  itemId: string;
  name: string;
  qty: number;
  unitPrice: number;
}

/** A payment left on a quote as its DP; the money is on the customer's deposit (`moneyEntries`). */
export interface SalesQuoteDownPaymentsTable {
  /** The payment in the money ledger. */
  entryId: string;
  tenantId: string;
  storeId: string;
  quoteId: string;
}

export interface SalesDatabase {
  salesPriceCategories: SalesPriceCategoriesTable;
  salesCustomerCategories: SalesCustomerCategoriesTable;
  salesCustomerBonLimits: SalesCustomerBonLimitsTable;
  salesCategoryBonLimits: SalesCategoryBonLimitsTable;
  salesPrices: SalesPricesTable;
  salesStorePrices: SalesStorePricesTable;
  salesPriceHistory: SalesPriceHistoryTable;
  salesStorePriceHistory: SalesStorePriceHistoryTable;
  salesPriceRules: SalesPriceRulesTable;
  salesSales: SalesSalesTable;
  salesSaleLines: SalesSaleLinesTable;
  salesCheckouts: SalesCheckoutsTable;
  salesReturns: SalesReturnsTable;
  salesReturnLines: SalesReturnLinesTable;
  salesWarranties: SalesWarrantiesTable;
  salesWarrantyClaims: SalesWarrantyClaimsTable;
  salesOrderWords: SalesOrderWordsTable;
  salesCashRounding: SalesCashRoundingTable;
  salesPaketVersions: SalesPaketVersionsTable;
  salesSalePakets: SalesSalePaketsTable;
  salesOpeningBons: SalesOpeningBonsTable;
  salesOpeningAnswers: SalesOpeningAnswersTable;
  salesQuotes: SalesQuotesTable;
  salesOrderLinks: SalesOrderLinksTable;
  salesCustomerKtps: SalesCustomerKtpsTable;
  salesCustomerKtpMarks: SalesCustomerKtpMarksTable;
  salesEmptiedCarts: SalesEmptiedCartsTable;
  salesCounterOrders: SalesCounterOrdersTable;
  salesBillings: SalesBillingsTable;
  salesQuoteLines: SalesQuoteLinesTable;
  salesQuoteDownPayments: SalesQuoteDownPaymentsTable;
  /** Read only: a warranty is set per item category (inventory owns the list). */
  inventoryCategories: InventoryCategoriesTable;
  /** Read only: what is priced is the business's item list (inventory owns it). */
  inventoryItems: InventoryItemsTable;
  /** Read only: an item's tags and field values, which the search finds it by. */
  inventoryItemFacets: InventoryItemFacetsTable;
  /** Read only: the category each item was in, for the price rule in force at a sale. */
  inventoryItemCategories: InventoryItemCategoriesTable;
  /** Read only: the store's customers are the list Servisan keeps (repair owns it). */
  repairCustomers: RepairCustomersTable;
  /** Read only: how often each customer brought a phone in (Pelanggan). */
  repairTickets: RepairTicketsTable;
  /**
   * Read only: who asked for a return an approver took (approvals owns them). An approved return
   * has its request's id.
   */
  approvalRequests: ApprovalRequestsTable;
}
