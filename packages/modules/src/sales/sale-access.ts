// Who sees the Jual place: whoever may sell, where the store keeps a counter; its records (Riwayat
// penjualan, Pelanggan) for whoever reads sales, a visiting owner included. And who sets what
// selling goes by, in Pengaturan.
import { SALES_PERMISSION } from './constants.js';

export function opensSale(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.sell);
}

/** Riwayat penjualan and Pelanggan: whoever reads the store's sales. */
export function opensSalesRecords(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.read);
}

/** Whether this person keeps the business's category list (the main owner). */
export function managesPriceCategories(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.manageCategories);
}

/** Whether this person sets the business's pakets (the main owner, who sets the sell prices). */
export function managesPakets(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setPrices);
}

/** Whether this person sets this store's rounding (store owners). */
export function managesCashRounding(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setStorePrices);
}

/** Whether this person sets the warranties (the main owner, with the price list). */
export function managesWarranties(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setPrices);
}
