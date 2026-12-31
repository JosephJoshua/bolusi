// How a held cart reads in the list, the same on the phone and the PC.
import { formatNumber, formatTime } from '@bolusi/i18n';

import { cartPieces, type CartDraft } from './cart-draft.js';
import { tsales } from './i18n.js';

/**
 * A held cart's two lines: the customer, then what is in it ("3 barang · Tempered glass, Softcase");
 * an anonymous cart leads with its items instead, since "Umum, tanpa nama" tells one from none.
 */
export function heldLines(cart: CartDraft): { readonly title: string; readonly detail: string } {
  const names = cart.lines.map((line) => line.name).join(', ');
  const pieces = formatNumber(cartPieces(cart));
  return cart.customer === null
    ? { title: names, detail: tsales('sales.sell.cartSummary', { pieces }) }
    : { title: cart.customer.name, detail: tsales('sales.held.summary', { pieces, names }) };
}

/** "Ditahan 14.05" */
export function heldWhen(cart: CartDraft): string {
  return cart.heldAt === null ? '' : tsales('sales.held.when', { time: formatTime(cart.heldAt) });
}
