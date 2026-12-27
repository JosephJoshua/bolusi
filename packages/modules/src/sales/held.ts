// How a held cart reads in the list, the same on the phone and the PC.
import { formatDayTimeInText, formatNumber, formatTime } from '@bolusi/i18n';

import { cartPieces, type CartDraft } from './cart-draft.js';
import { tsales } from './i18n.js';
import type { LostCartRow } from './queries.js';
import { dayOf } from '../screen-kit/days.js';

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

/**
 * A paid cart's lines, as a held cart's: what is in it (its number when its goods were not kept),
 * then when it was paid and who opened it.
 */
export function paidLines(paid: PaidCart): {
  readonly title: string;
  readonly detail: string;
  readonly when: string;
  readonly by: string;
} {
  const { cart } = paid;
  const number = cart.checkout?.saleNumber ?? '';
  const lines = paid.noGoods
    ? { title: number, detail: tsales('sales.paid.noGoods') }
    : heldLines(cart);
  return {
    ...lines,
    // The time alone today, as a held cart's; with its date when it was paid before today.
    when: tsales('sales.paid.when', {
      time:
        dayOf(paid.paidAt) === dayOf(Date.now())
          ? formatTime(paid.paidAt)
          : formatDayTimeInText(paid.paidAt, Date.now()),
    }),
    // The number, unless it is already the title, then who opened it.
    by: [
      paid.noGoods ? null : number,
      paid.openedByName === null ? null : tsales('sales.paid.by', { name: paid.openedByName }),
    ]
      .filter((part) => part !== null)
      .join(' · '),
  };
}

/** A cart paid by QR that its device lost, as a held cart to carry on with. */
export interface PaidCart {
  readonly cart: CartDraft;
  readonly paid: number;
  readonly paidAt: number;
  readonly openedByName: string | null;
  /** The app that opened it kept no goods: the counter puts them in again. */
  readonly noGoods: boolean;
}

/** A lost cart as this device keeps carts: in hand, nothing typed against it yet. */
export function paidCartOf(row: LostCartRow): PaidCart {
  return {
    cart: {
      key: `paid-${row.id}`,
      customer: row.customer,
      lines: (row.lines ?? []).map((line) => ({ ...line })),
      checkout: { id: row.id, saleNumber: row.saleNumber, total: row.total },
      saleId: row.id,
      discount: row.discount === null ? null : { ...row.discount },
      bon: null,
      exchange: null,
      quoteId: row.quoteId,
      usualPrices: false,
      total: row.total,
      rungAt: null,
      removed: [],
      heldAt: null,
    },
    paid: row.paid,
    paidAt: row.paidAt,
    openedByName: row.openedByName,
    noGoods: row.lines === null,
  };
}
