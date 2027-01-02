// The counter's carts kept on the device (product-scope.md, "POS: selling goods", held carts per
// device): the cart being rung up, so a lock, a switch to a colleague or a restart does not lose
// it, and the carts set aside with "Tahan" while the next customer is served. Whoever signs in on
// the device may carry on with any of them. Each app keeps the draft in its device drafts under the
// sales module's id; only this file knows its shape.
import { z } from 'zod';

import { RUSAK_CAUSES } from '../inventory/constants.js';
import { MAX_DISCOUNT_REASON, MAX_SALE_LINES, MAX_SALE_QTY } from './constants.js';
import { zKeptPieces, zSwapSaving } from './returns.js';

/** How many carts a device may hold aside at once. */
export const MAX_HELD_CARTS = 20;

const zCartLine = z
  .object({
    itemId: z.string().min(1).max(64),
    name: z.string().max(400),
    qty: z.number().int().min(1).max(MAX_SALE_QTY),
    onHand: z.number().int().nullable(),
    /** Counted in the item's pack (cart-packs.ts). */
    inPacks: z.boolean().optional(),
    /** The pieces it held before it was switched to packs (cart-packs.ts). */
    before: z.number().int().min(1).max(MAX_SALE_QTY).optional(),
  })
  .strict();

/** "Tukar barang": the pieces brought back from another sale, whose value pays this cart. */
const zExchange = z
  .object({
    saleId: z.string().min(1).max(64),
    saleNumber: z.string().min(1).max(30),
    reason: z.string().min(1).max(MAX_DISCOUNT_REASON),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().min(1).max(64),
            name: z.string().max(400),
            qty: z.number().int().min(1).max(MAX_SALE_QTY),
            damaged: z.boolean(),
            cause: z.enum(RUSAK_CAUSES).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_SALE_LINES),
    /** What the pieces pay of this cart at most. */
    credit: z.number().int().min(0),
    /** What they take off the bon still owed on their own sale. */
    offBon: z.number().int().min(0),
    /** What the old sale was rounded up by, which is no worth of its goods. */
    rounding: z.number().int().min(0).optional(),
    /** The goods picked instead keep the paket of those brought back, as the cart stands. */
    paketKept: z.boolean().optional(),
    /** Those goods, piece for piece: they make up no paket of this cart. */
    kept: zKeptPieces.optional(),
    /** What of that paket's saving this cart takes off itself (`swapSaving`). */
    saving: zSwapSaving.optional(),
  })
  .strict();
export type ExchangeDraft = z.infer<typeof zExchange>;
const zTakenOffLine = zCartLine
  .omit({ onHand: true, inPacks: true, before: true })
  .extend({ unitPrice: z.number().int().nullable() })
  .strict();
export type TakenOffLine = z.infer<typeof zTakenOffLine>;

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
      // Not strict: carts kept by an earlier build hold the picked list row, with its category's
      // name besides; those keys are dropped, the cart kept.
      .nullable(),
    lines: z.array(zCartLine).max(MAX_SALE_LINES),
    /**
     * The cart's own id once a discount was asked for it: its sale takes it, so an
     * approval given for this cart still counts after a hold or a restart.
     */
    saleId: z.string().min(1).max(64).nullable().default(null),
    /** "Isi lagi": filled in from a refused sale, which `saleId` is and which saving it settles. */
    refused: z.boolean().optional(),
    /** The discount typed on it, approved or not; null when there is none. */
    discount: z
      .object({
        amount: z.number().int().min(0).nullable(),
        reason: z.string().max(MAX_DISCOUNT_REASON),
      })
      .strict()
      .nullable()
      .default(null),
    /** Bon set on it for its named customer; null when off. */
    bon: z
      .object({ on: z.boolean(), amount: z.number().int().min(0).nullable() })
      .strict()
      .nullable()
      .default(null),
    /** "Penawaran": the quote the cart was made from, whose prices it charges while it holds. */
    quoteId: z.string().min(1).max(64).nullable().default(null),
    /** "Gunakan harga biasa": it charges the list instead, and its sale still closes the quote. */
    usualPrices: z.boolean().default(false),
    /** "Menunggu bayar": the order a salesperson sent that the cart was filled from. */
    orderId: z.string().min(1).max(64).nullable().default(null),
    /** Who served the customer, when it was not the cashier; an order's is whoever sent it. */
    servedBy: z.string().min(1).max(64).nullable().default(null),
    exchange: zExchange.nullable().default(null),
    /** Its total when it was set aside, so the list tells carts apart; null while prices load. */
    total: z.number().int().nullable().default(null),
    /** When its first item was rung up; null for a cart kept by an earlier build. */
    rungAt: z.number().int().nullable().default(null),
    /** Taken off it since then, whole or in part, as they were: its record names them if emptied. */
    removed: z.array(zTakenOffLine).max(MAX_SALE_LINES).default([]),
    /** When it was set aside; null for the cart being rung up. */
    heldAt: z.number().int().nullable(),
  })
  .strict();
export type CartDraft = z.infer<typeof zCart>;

// Each cart is read on its own, so one this version cannot read drops alone, not the others. A list
// longer than `MAX_HELD_CARTS` is read whole: the limit is on holding one more, never a cart lost.
const zSalesDraft = z.object({ current: z.unknown(), held: z.array(z.unknown()) }).strict();
export interface SalesDraft {
  readonly current: CartDraft | null;
  readonly held: readonly CartDraft[];
}

/**
 * How soon after its first item a cart emptied by taking its items off is a slip of the finger,
 * which nobody needs on record.
 */
export const EMPTIED_AFTER_MS = 10_000;

/**
 * Everything an emptied cart held: its last lines, then those taken off before, each item once at
 * the most it had, so cutting a quantity before wiping the cart hides nothing.
 */
export function heldLines(
  last: readonly TakenOffLine[],
  before: readonly TakenOffLine[],
): TakenOffLine[] {
  const most = new Map<string, TakenOffLine>();
  for (const line of [...last, ...before]) {
    const known = most.get(line.itemId);
    if (known === undefined || known.qty < line.qty) most.set(line.itemId, line);
  }
  return [...most.values()].slice(0, MAX_SALE_LINES);
}

function parseCart(value: unknown): CartDraft | null {
  const cart = { ...z.record(z.string(), z.unknown()).safeParse(value).data };
  // A cart kept by an earlier build names the QR it was opened for, if any.
  delete cart['checkout'];
  const parsed = zCart.safeParse(cart);
  return parsed.success ? parsed.data : null;
}

/**
 * The device's sales draft, or null when there is none or it is not one this version reads. A cart
 * in it that this version cannot read is left out.
 */
export function parseSalesDraft(value: unknown): SalesDraft | null {
  const parsed = zSalesDraft.safeParse(value);
  if (!parsed.success) return null;
  const current = parseCart(parsed.data.current);
  const held = parsed.data.held.map(parseCart).filter((cart) => cart !== null);
  return current === null && held.length === 0 ? null : { current, held };
}

/**
 * Carts left at Jual on the device: those held, and the one in hand when it has anything in it.
 * Tutup kas names them, since a sale left there is money the drawer does not hold yet.
 */
export function cartsLeft(draft: SalesDraft | null): number {
  if (draft === null) return 0;
  return draft.held.length + ((draft.current?.lines.length ?? 0) > 0 ? 1 : 0);
}

/** What a held cart says in the list: how many pieces, of what. */
export function cartPieces(cart: Pick<CartDraft, 'lines'>): number {
  return cart.lines.reduce((sum, line) => sum + line.qty, 0);
}
