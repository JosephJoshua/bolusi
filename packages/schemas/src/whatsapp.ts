// A store's WhatsApp, read live and never kept on a device: the number its automatic messages go out
// from and what they cost this month (GET /v1/whatsapp/automatic), linking that number
// (/v1/whatsapp/number), and what a servisan's customer wrote back (GET /v1/whatsapp/replies).
import { z } from 'zod';

import { zUuid } from './primitives.js';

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

/**
 * How far linking a store's number is: `address` while the partner's side has not been heard from,
 * `key` once it was and only the key to send with is missing, then `linked`.
 */
export const WHATSAPP_LINK_STEPS = ['address', 'key', 'linked'] as const;

export const zWhatsAppNumber = z
  .object({
    id: zUuid,
    /** Country code first, digits only. */
    phoneNumber: z.string(),
    step: z.enum(WHATSAPP_LINK_STEPS),
    /** What is typed at the partner, until the number is linked. */
    setup: z.object({ address: z.string(), verifyToken: z.string() }).strict().nullable(),
    /** Another number's messages arrived instead: the wrong one was typed or chosen. */
    otherNumber: z.string().nullable(),
    /** A linked number still sends and receives. */
    healthy: z.boolean(),
    /**
     * Whose it is: the store's, the own WhatsApp of the person asking, or that of another owner. Only
     * its person reads the chats of one that is not the store's.
     */
    whose: z.enum(['store', 'mine', 'colleague']),
    /** The other owner's name; null unless it is theirs. */
    personName: z.string().nullable(),
    /** The other stores that send from it too. */
    otherStores: z.array(z.string()),
  })
  .strict();
export type WhatsAppNumber = z.infer<typeof zWhatsAppNumber>;

/** The asker's own WhatsApp, linked for other stores, which this one could send from too. */
export const zOwnWhatsApp = z
  .object({ phoneNumber: z.string(), stores: z.array(z.string()) })
  .strict();
export type OwnWhatsApp = z.infer<typeof zOwnWhatsApp>;

/** The number a store sends from; null when none is linked or being linked. */
export const zWhatsAppNumberRes = z
  .object({ number: zWhatsAppNumber.nullable(), own: zOwnWhatsApp.nullable() })
  .strict();

export const zWhatsAppNumberBody = z
  .object({
    storeId: zUuid,
    phoneNumber: z.string().min(1).max(30),
    /** It is the own WhatsApp of the person linking it, not the store's number. */
    personal: z.boolean(),
  })
  .strict();

/** The partner's key for one number, as copied: no spaces inside. */
export const zWhatsAppKeyBody = z
  .object({
    apiKey: z
      .string()
      .trim()
      .regex(/^dh_live_[\w-]{8,200}$/),
  })
  .strict();
