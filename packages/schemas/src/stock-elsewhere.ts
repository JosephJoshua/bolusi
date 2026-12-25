// Stok di toko lain (owner decision 2026-12-10): how many of a part every other store of the
// business holds now, read live from the server so staff know whom to ask with Minta barang.
// Pieces only: never a cost, and nothing of it is kept on a device.
import { z } from 'zod';

import { zUuidV7 } from './primitives.js';

/** The most parts one read asks about. */
export const MAX_STOCK_ELSEWHERE_ITEMS = 50;

export const StockElsewhereReq = z
  .object({ itemIds: z.array(zUuidV7).min(1).max(MAX_STOCK_ELSEWHERE_ITEMS) })
  .strict();
export type StockElsewhereReq = z.infer<typeof StockElsewhereReq>;

export const StockElsewhereRes = z
  .object({
    stores: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          kind: z.string(),
          /** Pieces on the shelf per part asked; a part it never held is 0. */
          items: z.array(
            z
              .object({
                itemId: z.string(),
                onHand: z.number().int(),
                /** Asked of that store on requests it has not answered yet: spoken for. */
                asked: z.number().int().nonnegative().default(0),
                /** On the shelf there and nothing happened to it for `SLOW_DAYS`: "Lama tidak keluar". */
                idle: z.boolean(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type StockElsewhereRes = z.infer<typeof StockElsewhereRes>;
