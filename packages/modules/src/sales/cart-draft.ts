// The counter's carts kept on the device (product-scope.md, "POS: selling goods", held carts per
// device): the cart being rung up, so a lock, a switch to a colleague or a restart does not lose
// it, and the carts set aside with "Tahan" while the next customer is served. Whoever signs in on
// the device may carry on with any of them. Each app keeps the draft in its device drafts under the
// sales module's id; only this file knows its shape.
import { z } from 'zod';

import { MAX_SALE_LINES, MAX_SALE_QTY } from './constants.js';

/** How many carts a device may hold aside at once. */
export const MAX_HELD_CARTS = 20;

const zCartLine = z
  .object({
    itemId: z.string().min(1).max(64),
    name: z.string().max(400),
    qty: z.number().int().min(1).max(MAX_SALE_QTY),
    onHand: z.number().int(),
  })
  .strict();

const zCart = z
  .object({
    /** The cart's own key on this device. */
    key: z.string().min(1).max(64),
    customer: z
      .object({
        id: z.string().min(1).max(64),
        name: z.string().max(400),
        phone: z.string().max(40).nullable(),
        categoryId: z.string().min(1).max(64),
      })
      .strict()
      .nullable(),
    lines: z.array(zCartLine).max(MAX_SALE_LINES),
    /** Opened on the server for a QR payment: the sale it becomes keeps this id and number. */
    checkout: z
      .object({
        id: z.string().min(1).max(64),
        saleNumber: z.string().min(1).max(30),
        total: z.number().int(),
      })
      .strict()
      .nullable(),
    /** Its total when it was set aside, so the list tells carts apart; null while prices load. */
    total: z.number().int().nullable().default(null),
    /** When it was set aside; null for the cart being rung up. */
    heldAt: z.number().int().nullable(),
  })
  .strict();
export type CartDraft = z.infer<typeof zCart>;

const zSalesDraft = z
  .object({ current: zCart.nullable(), held: z.array(zCart).max(MAX_HELD_CARTS) })
  .strict();
export type SalesDraft = z.infer<typeof zSalesDraft>;

/** The device's sales draft, or null when there is none or it is not one this version reads. */
export function parseSalesDraft(value: unknown): SalesDraft | null {
  const parsed = zSalesDraft.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What a held cart says in the list: how many pieces, of what. */
export function cartPieces(cart: Pick<CartDraft, 'lines'>): number {
  return cart.lines.reduce((sum, line) => sum + line.qty, 0);
}
