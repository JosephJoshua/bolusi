// How a held cart reads in the list, the same on the phone and the PC.
import { formatTime } from '@bolusi/i18n';

import { cartPieces, type CartDraft } from './cart-draft.js';
import { tsales } from './i18n.js';

/** "3 barang · Tempered glass, Softcase" */
export function heldSummary(cart: CartDraft): string {
  const names = cart.lines.map((line) => line.name).join(', ');
  return tsales('sales.held.summary', { pieces: cartPieces(cart), names });
}

/** "Ditahan 14.05" */
export function heldWhen(cart: CartDraft): string {
  return cart.heldAt === null ? '' : tsales('sales.held.when', { time: formatTime(cart.heldAt) });
}
