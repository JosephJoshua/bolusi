// Parts and suppliers that keep coming back faulty (docs/product-scope.md, "Fewer repeat repairs"),
// read live by whoever orders parts, so an order form can say so before more are bought. Counts
// only: no store, technician, customer or cost.
import { z } from 'zod';

const zFaults = z
  .object({
    id: z.string(),
    /** Pieces that came back faulty, and pieces servisan used, over the last `days`. */
    faulty: z.number().int(),
    used: z.number().int(),
  })
  .strict();

export const OftenFaultyRes = z
  .object({ days: z.number().int(), items: z.array(zFaults), suppliers: z.array(zFaults) })
  .strict();
export type OftenFaultyRes = z.infer<typeof OftenFaultyRes>;
