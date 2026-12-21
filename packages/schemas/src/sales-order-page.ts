// What a reseller's order page receives and sends (GET/POST /v1/public/order/:code). Defined once
// for the server, which builds it from its records, and the web page, which shows it. Only what the
// reseller already knows or is offered: their own prices, whether goods are in stock (never how
// many), and their own penawaran. No costs, no staff names, no other customer.
import { z } from 'zod';

const zMs = z.number().int().nonnegative();
const zIdr = z.number().int();

/**
 * Where one of the reseller's penawaran stands, as they see it: the store waits for their "Setuju",
 * they agreed, their own order waits for the store, it became a sale, or it was withdrawn or ran
 * out. Done and withdrawn ones stay a few days so the reseller sees what came of them.
 */
export const ORDER_QUOTE_STEPS = ['needsYou', 'agreed', 'sent', 'done', 'cancelled'] as const;
export type OrderQuoteStep = (typeof ORDER_QUOTE_STEPS)[number];

/** The most pieces of one item in one order, as a sale takes them. */
export const MAX_ORDER_QTY = 9999;
/** The most items in one order, as a sale takes them. */
export const MAX_ORDER_LINES = 100;
export const MAX_ORDER_NOTE = 500;

export const zPublicOrderPage = z
  .object({
    store: z.object({ name: z.string(), address: z.string(), phone: z.string() }).strict(),
    customerName: z.string(),
    /** The store's goods with a price for this customer, by name. */
    items: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          /** The item's group on the store's list ("LCD", "Baterai"); null when it has none. */
          group: z.string().nullable(),
          price: zIdr,
          /** In stock here now: "Tersedia". False: "Habis", not orderable. */
          available: z.boolean(),
        })
        .strict(),
    ),
    quotes: z.array(
      z
        .object({
          id: z.string(),
          number: z.string(),
          /** The reseller ordered it from this page; false: the store wrote it for them. */
          fromLink: z.boolean(),
          step: z.enum(ORDER_QUOTE_STEPS),
          writtenAt: zMs,
          validUntil: zMs,
          total: zIdr,
          discount: zIdr,
          delivery: z.enum(['pickup', 'delivery']).nullable(),
          note: z.string().nullable(),
          lines: z.array(
            z.object({ name: z.string(), qty: z.number().int(), unitPrice: zIdr }).strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type PublicOrderPage = z.infer<typeof zPublicOrderPage>;

/** "Kirim pesanan": what the reseller picked, as the page showed it. */
export const zPublicOrderRequest = z
  .object({
    lines: z
      .array(
        z
          .object({ itemId: z.string().min(1), qty: z.number().int().min(1).max(MAX_ORDER_QTY) })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'an item is listed twice',
      }),
    delivery: z.enum(['pickup', 'delivery']),
    note: z.string().trim().max(MAX_ORDER_NOTE).nullable(),
    /** The total the page showed: refused when the prices changed since, so nobody is surprised. */
    total: zIdr,
    /**
     * Names this order (128 random bits, hex): sent again after an answer that never arrived, it is
     * still the one order.
     */
    key: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .optional(),
  })
  .strict();
export type PublicOrderRequest = z.infer<typeof zPublicOrderRequest>;

/**
 * Why an order was not taken, in `details.reason` of a 409: an item ran out, the prices changed
 * since the page loaded, or an item is no longer offered. The answer carries the page as it is now.
 */
export const ORDER_REFUSALS = ['soldOut', 'pricesChanged', 'notOffered'] as const;
export type OrderRefusal = (typeof ORDER_REFUSALS)[number];
