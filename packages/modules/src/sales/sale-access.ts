// Who sees the Jual place: whoever may sell, where the store keeps a counter; its records (Riwayat
// penjualan, Pelanggan) for whoever reads sales, a visiting owner included.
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
