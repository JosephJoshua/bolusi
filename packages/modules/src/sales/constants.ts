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
/** One item's sell prices on the business's list. Id = the item (inventory_items) id. */
export const SALES_PRICES_ENTITY = 'sales_prices' as const;
/** The sell prices one store charges apart from the business's list. Id = the store id. */
export const SALES_STORE_PRICES_ENTITY = 'sales_store_prices' as const;

export const SALES_TABLE = {
  priceCategories: 'sales_price_categories',
  customerCategories: 'sales_customer_categories',
  customerBonLimits: 'sales_customer_bon_limits',
  prices: 'sales_prices',
  storePrices: 'sales_store_prices',
} as const;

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
} as const;

export const SALES_PERMISSION = {
  /** See the price categories and which category each customer buys at. */
  read: 'sales.read',
  /** "Atur kategori harga": the category list. The business owner's. */
  manageCategories: 'sales.manage_categories',
  /** "Ubah kategori pelanggan": put a customer in a category. Owners and Manajer. */
  setCustomerCategory: 'sales.set_customer_category',
  /** "Ubah batas bon": one customer's own bon limit. Owners only (owner decision 2026-11-29). */
  setBonLimit: 'sales.set_bon_limit',
  /** "Atur harga jual": the business's sell prices. The main owner's. */
  setPrices: 'sales.set_prices',
  /** "Atur harga jual toko": what this store charges apart from the list. Owners. */
  setStorePrices: 'sales.set_store_prices',
} as const;

/** Umum plus at most this many: "2 to 3 categories" with room for one more. */
export const MAX_PRICE_CATEGORIES = 5;
export const MAX_CATEGORY_NAME = 30;
/** A bon limit is integer IDR, never negative; Rp 0 means no bon. */
export const MAX_BON_LIMIT = 1_000_000_000;
/** A sell price is integer IDR above zero; a price that is not set is absent, never Rp 0. */
export const MAX_SELL_PRICE = 1_000_000_000;
/** Prices one save may set: every category of a handful of items. */
export const MAX_PRICES_PER_SAVE = 200;
