// The dialect-neutral shape the `sales` appliers and queries are typed against, as pay's schema.ts:
// no boolean columns (0/1 integers), times are ms epoch integers, money is integer IDR. Column order
// is the DDL order in both migrations and the manifest.
//
// A customer's category and bon limit are kept as history, one row per change, so who moved a
// customer to Grosir and when stays on record.

import type { InventoryItemsTable } from '../inventory/schema.js';
import type { RepairCustomersTable } from '../repair/schema.js';

/** One price category as the list was last saved. Umum's id is the tenant id. */
export interface SalesPriceCategoriesTable {
  id: string;
  tenantId: string;
  name: string;
  /** Its place in the list; Umum is 0. */
  position: number;
  /** Integer IDR a customer in this category may owe at most, unless given their own. */
  bonLimit: number;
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

/** One item's price for one category on the business's list. The op log keeps every change. */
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

export interface SalesDatabase {
  salesPriceCategories: SalesPriceCategoriesTable;
  salesCustomerCategories: SalesCustomerCategoriesTable;
  salesCustomerBonLimits: SalesCustomerBonLimitsTable;
  salesPrices: SalesPricesTable;
  salesStorePrices: SalesStorePricesTable;
  /** Read only: what is priced is the business's item list (inventory owns it). */
  inventoryItems: InventoryItemsTable;
  /** Read only: the store's customers are the list Servisan keeps (repair owns it). */
  repairCustomers: RepairCustomersTable;
}
