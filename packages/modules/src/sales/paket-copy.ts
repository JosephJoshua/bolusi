// How a paket a sale applied reads on the screens, the receipt and the invoice: one wording.
import { tsales } from './i18n.js';
import type { SalePaket } from './paket.js';

/** "Potongan Paket HP baru", or "Potongan Paket HP baru ×2" when applied twice. */
export function paketLabel(paket: Pick<SalePaket, 'name' | 'count'>): string {
  const name =
    paket.count === 1
      ? paket.name
      : tsales('sales.paket.times', { name: paket.name, count: paket.count });
  return tsales('sales.paket.row', { name });
}

/** A sale with anything between its lines and its total: a paket, a discount or rounding. */
export function hasAdjustments(sale: {
  readonly discount: number;
  readonly rounding: number;
  readonly pakets: readonly unknown[];
}): boolean {
  return sale.discount !== 0 || sale.rounding !== 0 || sale.pakets.length > 0;
}
