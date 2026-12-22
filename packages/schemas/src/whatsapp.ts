// The number a store's automatic WhatsApp messages go out from and what they cost this month
// (GET /v1/whatsapp/automatic), read live: neither is kept on a device.
import { z } from 'zod';

export const AutomaticMessagesRes = z
  .object({
    /** The store's connected number, digits only; null when none is connected. */
    phoneNumber: z.string().nullable(),
    /** WhatsApp accepts messages from it now. */
    connected: z.boolean(),
    /** Messages sent since the month began, and their estimated cost in rupiah. */
    messages: z.number().int(),
    spent: z.number().int(),
    /** What one more message is estimated to cost. */
    nextCost: z.number().int(),
  })
  .strict();
export type AutomaticMessagesRes = z.infer<typeof AutomaticMessagesRes>;
