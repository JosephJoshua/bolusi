// What the counter sees of an item's stock while selling. Jasa keeps none (`onHand` null), so it
// reads "Jasa" and never warns that the sale goes past stock.
import { stockText } from '../inventory/labels.js';
import { tsales } from './i18n.js';

/** "Stok 3", or "Jasa". */
export function pickStock(onHand: number | null): string {
  return onHand === null
    ? tsales('sales.sell.service')
    : tsales('sales.sell.stock', { stock: stockText(onHand) });
}

/** Whether a line sells more than the stock it was picked with. */
export function overStock(line: { readonly qty: number; readonly onHand: number | null }): boolean {
  return line.onHand !== null && line.qty > Math.max(line.onHand, 0);
}

/** What the store lacks of what is wanted: "Stok tinggal 5, kurang 7", or "Stok habis". */
export function shortText(onHand: number, wanted: number): string {
  return onHand <= 0
    ? tsales('sales.quote.shortNone')
    : tsales('sales.quote.short', { stock: stockText(onHand), missing: wanted - onHand });
}
