// Identifiers for the `sales` module: selling goods over the counter (product-scope.md, "POS:
// selling goods"). It holds the price categories, which category each customer buys at, and each
// item's sell price per category; the sale itself and its corrections build on them.
//
// Price categories are the business's: Umum (everyone) plus a few such as Reseller and Grosir. The
// Umum row's id is the business's own id, so it always exists once the list is saved and can never
// be removed. Customers are the store's own (the list Servisan already keeps), and a customer with
// no category set buys at Umum.

export const SALES_MODULE_ID = 'sales' as const;

/** The business's price category list, saved whole. Id = tenant id. */
export const SALES_PRICE_CATEGORIES_ENTITY = 'sales_price_categories' as const;
/** What one customer buys at: their category and their bon limit. Id = customer id. */
export const SALES_CUSTOMER_ENTITY = 'sales_customer' as const;
/**
 * A customer's KTP: NIK, name and photo. Id = customer id. Its own entity and table, read only with
 * `sales.read_ktp`, so a store device never keeps an identity document it has sent.
 */
export const SALES_CUSTOMER_KTP_ENTITY = 'sales_customer_ktp' as const;
/**
 * The bills sent to a customer and when they promised to pay. Id = customer id. Its own entity, read
 * only with `sales.bill`.
 */
export const SALES_BILLING_ENTITY = 'sales_billing' as const;
/** One item's sell prices on the business's list. Id = the item (inventory_items) id. */
export const SALES_PRICES_ENTITY = 'sales_prices' as const;
/** The sell prices one store charges apart from the business's list. Id = the store id. */
export const SALES_STORE_PRICES_ENTITY = 'sales_store_prices' as const;
/**
 * What each price category pays under Umum's price for the goods of one item category. Id = the item
 * category (inventory_categories) id, or the business's id for items filed under none.
 */
export const SALES_PRICE_RULE_ENTITY = 'sales_price_rule' as const;
/** One sale at the counter. Id = the sale id, which its money and stock moves name. */
export const SALES_SALE_ENTITY = 'sales_sale' as const;
/** Goods brought back from one sale ("Retur barang"). Id = the return id. */
export const SALES_RETURN_ENTITY = 'sales_return' as const;
/** A faulty piece swapped for the same item under warranty ("Klaim garansi"). Id = the claim id. */
export const SALES_WARRANTY_CLAIM_ENTITY = 'sales_warranty_claim' as const;
/** How long one item category's warranty lasts. Id = the category (inventory_categories) id. */
export const SALES_WARRANTY_ENTITY = 'sales_warranty' as const;
/** A few items sold together at one price ("Paket"). Id = the paket id. */
export const SALES_PAKET_ENTITY = 'sales_paket' as const;
/** How one store rounds a sale paid all in cash ("Pembulatan tunai"). Id = the store id. */
export const SALES_CASH_ROUNDING_ENTITY = 'sales_cash_rounding' as const;
/** A buyer's words for an item, learned from an order read by AI. Id = the op's own. */
export const SALES_ORDER_WORD_ENTITY = 'sales_order_word' as const;
/** What a customer owed on bon from before Bolusi. Id = the bon id, which its money names. */
export const SALES_OPENING_BON_ENTITY = 'sales_opening_bon' as const;
/** Whether one store had debts from before Bolusi to write down. Id = the store id. */
export const SALES_OPENING_ANSWER_ENTITY = 'sales_opening_answer' as const;
/**
 * "Penawaran": goods priced for a named customer before they buy, the prices held until a date.
 * Id = the quote id: the cart it was written from, so a discount approved for it stays with it.
 */
export const SALES_QUOTE_ENTITY = 'sales_quote' as const;
/** A customer's order link in one store. Id = the customer id. */
export const SALES_ORDER_LINK_ENTITY = 'sales_order_link' as const;
/** One cart emptied before it was paid. */
export const SALES_EMPTIED_CART_ENTITY = 'sales_emptied_cart';
/** Goods a salesperson sent to the cashier to be paid ("Kirim ke kasir"). Id = the order id. */
export const SALES_COUNTER_ORDER_ENTITY = 'sales_counter_order' as const;

/** The document kind money records name a sale by (money/documents.ts). */
export const SALES_DOCUMENT_KIND = 'sales.sale' as const;
/** The document kind money records name a bon from before Bolusi by. */
export const OPENING_BON_DOCUMENT_KIND = 'sales.opening_bon' as const;
/** What stock movements name a sale by (inventory's outside sinks). */
export const SALE_SINK_KIND = 'sale' as const;
/** What a warranty swap's two stock moves name its claim by. */
export const WARRANTY_SINK_KIND = 'warranty' as const;
/** What comes before the device code in a sale's number: `J-K7Q-0042`. */
export const SALE_NUMBER_PREFIX = 'J-' as const;
/** What comes before the device code in a quote's number: `P-K7Q-0003`. */
export const QUOTE_NUMBER_PREFIX = 'P-' as const;
/** The longest a quote's prices may hold. */
export const MAX_QUOTE_DAYS = 90;
/** A quote's note to the buyer. */
export const MAX_QUOTE_NOTE = 500;
/** How long a reseller's order from their link holds its prices for the store to confirm. */
export const LINK_ORDER_DAYS = 3;
/** The path of a reseller's order page, under the site that serves it: `/p/K7M2Q9XA4BRS`. */
export const ORDER_PATH_PREFIX = '/p/';
/** How a reseller gets their order: they come for it ("Ambil") or the store sends it ("Kirim"). */
export const ORDER_DELIVERIES = ['pickup', 'delivery'] as const;
export type OrderDelivery = (typeof ORDER_DELIVERIES)[number];
/**
 * The kinds of store that sell over a counter: shops and a Gudang that sells to outside konter. A
 * pure warehouse has no counter, so a sale written there is refused.
 */
export const SALE_PLACES = ['store', 'warehouse'] as const;

export const SALES_TABLE = {
  priceCategories: 'sales_price_categories',
  customerCategories: 'sales_customer_categories',
  customerBonLimits: 'sales_customer_bon_limits',
  categoryBonLimits: 'sales_category_bon_limits',
  prices: 'sales_prices',
  storePrices: 'sales_store_prices',
  priceHistory: 'sales_price_history',
  storePriceHistory: 'sales_store_price_history',
  priceRules: 'sales_price_rules',
  sales: 'sales_sales',
  saleLines: 'sales_sale_lines',
  checkouts: 'sales_checkouts',
  returns: 'sales_returns',
  returnLines: 'sales_return_lines',
  warranties: 'sales_warranties',
  warrantyClaims: 'sales_warranty_claims',
  orderWords: 'sales_order_words',
  cashRounding: 'sales_cash_rounding',
  paketVersions: 'sales_paket_versions',
  salePakets: 'sales_sale_pakets',
  openingBons: 'sales_opening_bons',
  openingAnswers: 'sales_opening_answers',
  quotes: 'sales_quotes',
  quoteLines: 'sales_quote_lines',
  quoteDownPayments: 'sales_quote_down_payments',
  orderLinks: 'sales_order_links',
  customerKtps: 'sales_customer_ktps',
  customerKtpMarks: 'sales_customer_ktp_marks',
  emptiedCarts: 'sales_emptied_carts',
  billings: 'sales_billings',
  counterOrders: 'sales_counter_orders',
} as const;

/** What the server flags in Perlu dicek about sales (sync/sales-conflicts.ts). */
export const SALES_CONFLICT_KEY = {
  /** A return made within the return days by the phone's clock that reached the server after. */
  returnArrivedLate: 'sales_sale.return_arrived_late',
  /** A warranty claim made within the warranty that reached the server after it ended. */
  claimArrivedLate: 'sales_warranty_claim.arrived_late',
  /**
   * A sale of a penawaran, or of an order sent to the cashier, that another device had sold too,
   * neither having heard of the other.
   */
  quoteSoldTwice: 'sales_sale.quote_sold_twice',
} as const;

/** How many ways one DP may be paid at once, as any payment (money `receivePayments`). */
export const MAX_DOWN_PAYMENTS = 10;

export const SALES_OP = {
  /** The owner saves the category list: names, order and each one's default bon limit. */
  priceCategoriesSet: 'sales.price_categories_set',
  /** An owner or Manajer puts a customer in a category, or back to Umum (null). */
  customerCategorySet: 'sales.customer_category_set',
  /** An owner sets one customer's own bon limit, or back to their category's (null). */
  customerBonLimitSet: 'sales.customer_bon_limit_set',
  /** The main owner sets one item's prices on the business's list, per category. */
  pricesSet: 'sales.prices_set',
  /** A store owner sets what this store charges apart from the business's list. */
  storePricesSet: 'sales.store_prices_set',
  /** The main owner sets how far under Umum a price category buys one item category's goods. */
  priceRulesSet: 'sales.price_rules_set',
  /**
   * A cart about to be paid by QR: its sale number and total, so the server can take a QR payment
   * for the sale before it is rung up. Written again when the total changes.
   */
  checkoutOpened: 'sales.checkout_opened',
  /** A sale at the counter: the customer, their category and each item at its price. */
  saleRecorded: 'sales.sale_recorded',
  /** The sale is paid in full: recorded after its charge and payments, which it checks. */
  saleSettled: 'sales.sale_settled',
  /**
   * "Batalkan penjualan": a sale taken back whole, before its drawer's Tutup kas. Its pieces return
   * to stock and what was paid waits in Kas to be given back.
   */
  saleCancelled: 'sales.sale_cancelled',
  /**
   * "Retur barang": some or all of a sale's pieces brought back within the return days. Each goes
   * back to stock, or to Rusak when it is damaged, and its share of the sale comes off.
   */
  saleReturned: 'sales.sale_returned',
  /**
   * "Tukar barang": pieces of a sale brought back and other goods taken for them in one step. What
   * they were worth pays the new sale, so no money goes back and whoever sells may do it.
   */
  saleExchanged: 'sales.sale_exchanged',
  /**
   * A Jasa line of a cancelled or returned sale taken back: nothing comes back to stock, so this
   * stands in its unit where a piece's `inventory.item_sale_reversed` would.
   */
  serviceTakenBack: 'sales.service_taken_back',
  /** "Garansi": how many days an item category's warranty lasts, or none. The main owner's. */
  warrantySet: 'sales.warranty_set',
  /**
   * "Klaim garansi": a faulty piece of a sale swapped for the same item within its warranty. The
   * new piece leaves stock, the faulty one goes to Rusak, and no money moves.
   */
  warrantyClaimed: 'sales.warranty_claimed',
  /**
   * "Isi dari pesan": the item a person matched to words a buyer wrote, so the next order with
   * those words finds it.
   */
  orderWordLearned: 'sales.order_word_learned',
  /** "Pembulatan tunai": the step a store rounds a sale paid all in cash to, or none. Owners. */
  cashRoundingSet: 'sales.cash_rounding_set',
  /** "Paket": a few items at one price, business-wide, or taken off the list. The main owner's. */
  paketSet: 'sales.paket_set',
  /**
   * "Mulai menggunakan Bolusi": what a customer owed on bon before the store started with Bolusi, and when
   * it is due. Owners only; its money is charged to the opening balance, not to sales.
   */
  openingBonRecorded: 'sales.opening_bon_recorded',
  /** An owner cancels a bon from before Bolusi entered by mistake, while nothing is paid on it. */
  openingBonVoided: 'sales.opening_bon_voided',
  /**
   * "Tidak ada": an owner says the store owed nothing and was owed nothing before Bolusi, or takes
   * that back. It bars nothing: a debt found later is still written down.
   */
  openingAnswered: 'sales.opening_answered',
  /**
   * "Penawaran": goods priced for a named customer, the prices held until a date. Written once: a
   * change is the quote withdrawn and another written.
   */
  quoteWritten: 'sales.quote_issued',
  /** "Batalkan penawaran": a quote withdrawn; a sale made from it before then keeps its prices. */
  quoteCancelled: 'sales.quote_cancelled',
  /**
   * "Terima DP": money the buyer paid ahead on a quote. The money itself is their Titipan from the
   * start (`money.payment_received` on their deposit); this says which quote it was left for, so
   * withdrawing the quote moves nothing.
   */
  quoteDownPaid: 'sales.quote_down_paid',
  /**
   * A reseller's order from their link, written by the server for them: their goods at their
   * category's prices then, waiting in Pesanan for the store.
   */
  quoteOrdered: 'sales.quote_ordered',
  /** "Setuju": the buyer agreed to a store's quote from their link. Written by the server. */
  quoteAgreed: 'sales.quote_agreed',
  /** "Link pesanan": a customer's order link made, replaced, or turned off. */
  orderLinkSet: 'sales.order_link_set',
  /** "Simpan KTP": the NIK, name and photo of a customer's KTP. Only owners see it. */
  customerKtpRecorded: 'sales.customer_ktp_recorded',
  /** That a KTP is kept, and since when, without anything on it: what the counter sees. */
  customerKtpMarked: 'sales.customer_ktp_marked',
  /**
   * A cart emptied before it was paid, all at once or item by item, with what it held: Kontrol staf
   * counts them, since goods rung up and wiped can be a sale kept off the books.
   */
  cartEmptied: 'sales.cart_emptied',
  /** "Kirim tagihan": WhatsApp was opened with the customer's bill written. */
  billSent: 'sales.bill_sent',
  /** "Janji bayar": the day a customer said they will pay, or that promise taken off (null). */
  paymentPromised: 'sales.payment_promised',
  /** "Kirim ke kasir": what a customer wants, entered by a salesperson for the cashier to be paid. */
  counterOrderSent: 'sales.counter_order_sent',
  /** A cashier took a sent order into their cart. It tells the others; it locks nothing. */
  counterOrderTaken: 'sales.counter_order_taken',
  /** A sent order off the cashiers' list unpaid: not bought after all, or typed in by hand. */
  counterOrderClosed: 'sales.counter_order_closed',
} as const;

export const SALES_PERMISSION = {
  /** See the price categories and which category each customer buys at. */
  read: 'sales.read',
  /** "Atur kategori harga": the category list. The business owner's. */
  manageCategories: 'sales.manage_categories',
  /** "Ubah kategori pelanggan": put a customer in a category. Owners and Manajer. */
  setCustomerCategory: 'sales.set_customer_category',
  /**
   * "Tagih pelanggan": see who is to be billed, send the bill and note when a customer promises to
   * pay. Owners and Manajer (owner decision 2027-01-01).
   */
  bill: 'sales.bill',
  /** "Ubah batas bon": one customer's own bon limit. Owners only (owner decision 2026-11-29). */
  setBonLimit: 'sales.set_bon_limit',
  /** "Atur harga jual": the business's sell prices. The main owner's. */
  setPrices: 'sales.set_prices',
  /** "Atur harga jual toko": what this store charges apart from the list. Owners. */
  setStorePrices: 'sales.set_store_prices',
  /** "Jual barang": sell at the counter, at the customer's category prices. */
  sell: 'sales.sell',
  /** "Kirim ke kasir": enter what a customer wants for the cashier to be paid (Joseph 2027-01-02). */
  prepare: 'sales.prepare',
  /**
   * "Beri diskon": take an amount off a sale, with a reason, within the role's price drop limit.
   * Owners and Manajer; the counter asks one of them ("Minta persetujuan").
   */
  discount: 'sales.discount',
  /**
   * "Retur lewat batas": take goods back after the return days are over. Owners only (owner
   * decision 2026-11-29: 7 days unless an owner allows later).
   */
  returnLate: 'sales.return_late',
  /** "Lihat KTP pelanggan": the NIK and photo kept on a customer. Owners only (2026-12-22). */
  readKtp: 'sales.read_ktp',
} as const;

/** What can be asked of an approver about a sale. */
export const SALES_APPROVAL_KIND = {
  /** A discount on one cart, beyond the asker: a permit the sale uses when it is rung up. */
  discount: 'sales.discount',
  /** "Batalkan penjualan" asked by the counter: the approver's decision cancels the sale. */
  cancel: 'sales.cancel',
  /** "Retur barang" asked by the counter: the approver's decision takes the goods back. */
  return: 'sales.return',
} as const;

/** Goods come back within this many days of the sale; later only by an owner. */
export const RETURN_DAYS = 7;
/** The most item categories one save may change (their warranties, their price rules). */
export const MAX_ITEM_CATEGORIES_PER_SAVE = 200;
/** The most a price category's rule may take off Umum's price, in percent. */
export const MAX_RULE_PERCENT = 90;
/** The longest warranty a category may carry: two years. */
export const MAX_WARRANTY_DAYS = 730;

/**
 * The steps a store may round a sale paid all in cash to: Rp 50 where those coins still pass, up to
 * Rp 1.000; 0 rounds nothing (Joseph 2026-12-11).
 */
export const CASH_ROUNDING_STEPS = [0, 50, 100, 500, 1000] as const;
export type CashRoundingStep = (typeof CASH_ROUNDING_STEPS)[number];
/** What a store rounds to until an owner sets otherwise. */
export const DEFAULT_CASH_ROUNDING: CashRoundingStep = 100;
/** The largest step: no sale is rounded by more than half of it. */
export const MAX_CASH_ROUNDING = 1000;
/** The longest buyer's words learned for an item. */
export const MAX_ORDER_WORDS = 200;

/** Umum plus at most this many: "2 to 3 categories" with room for one more. */
export const MAX_PRICE_CATEGORIES = 5;
export const MAX_CATEGORY_NAME = 30;
/** A bon limit is integer IDR, never negative; Rp 0 means no bon. */
export const MAX_BON_LIMIT = 1_000_000_000;
/** Days a sale's bon may stay unpaid before it is overdue, unless the category says otherwise. */
export const DEFAULT_BON_DAYS = 30;
/** One day, for bon due dates counted from when the sale was made. */
export const DAY_MS = 86_400_000;
export const MAX_BON_DAYS = 365;
/** A sell price is integer IDR above zero; a price that is not set is absent, never Rp 0. */
export const MAX_SELL_PRICE = 1_000_000_000;
/** Prices one save may set: every category of a handful of items. */
export const MAX_PRICES_PER_SAVE = 200;

/** The most lines one sale holds, and pieces of one item on a line. */
export const MAX_SALE_LINES = 100;
export const MAX_SALE_QTY = 9999;
/** A line's name as the sale keeps it, for receipts and history after the item is renamed. */
export const MAX_SALE_LINE_NAME = 200;
/** The most payment methods one sale is split across. */
export const MAX_PAYMENTS = 6;
/** Why a sale was discounted, kept with it. */
export const MAX_DISCOUNT_REASON = 200;
