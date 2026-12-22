// What the server says of a store's WhatsApp, read live and never kept on a device: the number its
// automatic messages go out from and what they cost this month (GET /v1/whatsapp/automatic), and
// what a servisan's customer wrote back (GET /v1/whatsapp/replies).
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

export const CustomerReply = z
  .object({
    id: z.string(),
    /** WhatsApp's own word for what was sent: text, image, audio... */
    kind: z.string(),
    /** The text, a caption or a file's name; empty when it has none. */
    words: z.string(),
    sentAt: z.number().int(),
  })
  .strict();
export type CustomerReply = z.infer<typeof CustomerReply>;

/** Oldest first. */
export const CustomerRepliesRes = z.object({ replies: z.array(CustomerReply) }).strict();
export type CustomerRepliesRes = z.infer<typeof CustomerRepliesRes>;
