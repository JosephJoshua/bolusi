// "Isi lagi" on a sale the server refused: the cart as it was rung up. It keeps the sale's id, so an
// approved discount still counts and saving it again is what settles the refusal (core
// `markRefusalsRedone`). How it was paid is entered again.
import type { CartDraft } from './cart-draft.js';
import { SALES_OP } from './constants.js';
import { saleRecordedPayload } from './operations.js';

export interface RefusedSale {
  readonly saleId: string;
  readonly payload: unknown;
  /** Its customer as this device knows them; null for a sale to nobody named. */
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  } | null;
  /** The cart as opened on the server for a QR payment, whose sale must keep its number and total. */
  readonly checkout: CartDraft['checkout'];
}

/** "Tukar barang" also takes goods back, which a cart alone would not: it is redone from its sale. */
export const REFUSED_SALE_NOT_REFILLED = [SALES_OP.saleExchanged] as readonly string[];

/** Null when it cannot be filled in again as it was. */
export function refusedCart(refused: RefusedSale): CartDraft | null {
  const parsed = saleRecordedPayload.safeParse(refused.payload);
  if (!parsed.success) return null;
  const sale = parsed.data;
  // Sold to someone this device no longer knows: not to be saved as nobody's.
  if (sale.customerId !== null && refused.customer === null) return null;
  return {
    key: `refused-${refused.saleId}`,
    customer:
      refused.customer === null
        ? null
        : {
            id: refused.customer.id,
            name: refused.customer.name,
            phone: refused.customer.phone,
            categoryId: sale.categoryId,
          },
    lines: sale.lines.map(({ itemId, name, qty }) => ({ itemId, name, qty, onHand: null })),
    checkout: refused.checkout,
    saleId: refused.saleId,
    refused: true,
    discount: sale.discount === null ? null : { ...sale.discount },
    bon: sale.bon > 0 ? { on: true, amount: sale.bon } : null,
    exchange: null,
    quoteId: sale.quoteId,
    usualPrices: false,
    total: sale.total,
    rungAt: null,
    removed: [],
    heldAt: null,
  };
}
