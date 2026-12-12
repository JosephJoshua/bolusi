// What a refused sale or its money was about, for the sync problems list: the sale's number, the
// customer and the amount, read from the sale's own signed op, since a refused sale leaves no row.
import { formatMoney } from '@bolusi/i18n';

import { tsales } from './i18n.js';

/** "Penjualan J-FFN-0001 · Yohanis Wenda · Rp 85.000" (no name for a sale to nobody named). */
export function refusedSaleSubject(sale: {
  readonly saleNumber: string;
  readonly total: number;
  readonly customerName: string | null;
}): string {
  return sale.customerName === null
    ? tsales('sales.refused.sale', {
        number: sale.saleNumber,
        amount: formatMoney(sale.total),
      })
    : tsales('sales.refused.saleNamed', {
        number: sale.saleNumber,
        name: sale.customerName,
        amount: formatMoney(sale.total),
      });
}

/** "Titipan Yohanis Wenda": money taken into or out of a customer's deposit. */
export function refusedDepositSubject(customerName: string | null): string {
  return customerName === null
    ? tsales('sales.refused.deposit')
    : tsales('sales.refused.depositNamed', { name: customerName });
}
