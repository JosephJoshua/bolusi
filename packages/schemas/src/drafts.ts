// Work an answer of Tanya AI fills in (ask.ts), each kind with the fields its card shows and saves.
import { z } from 'zod';

import { ReminderDraft } from './reminders.js';

/** The most earlier drafts one draft stands in for: a conversation corrected this often is over. */
export const AI_DRAFT_MAX_REPLACED = 50;

/** Where filled-in work belongs and what it stands in for, on every draft that is saved. */
const DRAFT_PLACE = {
  /** The store it was filled in for, the asking device's; absent on drafts kept before it. */
  store: z.object({ id: z.string().uuid(), name: z.string().max(200) }).optional(),
  /** Set on reading: the device reading it belongs to another store, so it is not saved there. */
  elsewhere: z.boolean().optional(),
  /**
   * The answers whose drafts this one corrects ("jadi 400 ribu"), newest first: of them all, only
   * one is saved.
   */
  replaces: z.array(z.string().uuid()).max(AI_DRAFT_MAX_REPLACED).optional(),
};

/** The most rupiah a drafted store cost may hold; the Kas form judges the drawer. */
export const AI_DRAFT_MAX_RP = 1_000_000_000;

/**
 * A store cost (Kas, "Uang keluar" as Biaya toko) drafted from the owner's words: the filled Kas
 * form, saved only when the person presses its own button. The category is one of the business's
 * cost categories, or null to pick.
 */
export const CostDraft = z
  .object({
    kind: z.literal('money.cost'),
    amountRp: z.number().int().positive().max(AI_DRAFT_MAX_RP).nullable(),
    reason: z.string().max(200),
    categoryId: z.string().max(100).nullable(),
    /** The category's name when drafted, to show on the card; absent on drafts kept before it. */
    categoryName: z.string().max(100).nullable().optional(),
    ...DRAFT_PLACE,
  })
  .strict();
export type CostDraft = z.infer<typeof CostDraft>;

/** The most parts a drafted order holds; a longer list is written on Belanja itself. */
export const AI_ORDER_DRAFT_MAX_LINES = 20;

/**
 * A supplier order (Belanja, "Pesanan baru") drafted from the person's words: the supplier and the
 * parts of the business's own list, filled in the order form and placed only from there. The parts
 * it could not find in the list are named, for the person to add by hand.
 */
export const SupplierOrderDraft = z
  .object({
    kind: z.literal('purchasing.order'),
    supplierId: z.string().uuid().nullable(),
    supplierName: z.string().max(200).nullable(),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            name: z.string().max(300),
            qty: z.number().int().min(1).max(10_000),
          })
          .strict(),
      )
      .max(AI_ORDER_DRAFT_MAX_LINES),
    /** What the person named that no part of the list matched, with how many ("2 × LCD A15"). */
    unmatched: z.array(z.string().max(220)).max(AI_ORDER_DRAFT_MAX_LINES),
    ...DRAFT_PLACE,
  })
  .strict();
export type SupplierOrderDraft = z.infer<typeof SupplierOrderDraft>;

/** The longest news a drafted customer message carries; the greeting and number are added. */
export const AI_MESSAGE_NOTE_MAX = 600;

/**
 * A WhatsApp message to a servisan's customer, written from the person's words: the news itself,
 * which the device wraps in the usual greeting, servisan number and status link, then opens in
 * WhatsApp on the customer's number for the person to send. The servisan is one of this store's.
 */
export const CustomerMessageDraft = z
  .object({
    kind: z.literal('repair.message'),
    ticketId: z.string().uuid(),
    ticketNumber: z.string().max(40),
    customerName: z.string().max(200),
    /** The phone, as the servisan names it ("Samsung A55"). */
    device: z.string().max(200),
    note: z.string().min(1).max(AI_MESSAGE_NOTE_MAX),
  })
  .strict();
export type CustomerMessageDraft = z.infer<typeof CustomerMessageDraft>;

/** The most repairs a drafted intake picks; more are picked on the form itself. */
export const AI_INTAKE_DRAFT_MAX_REPAIRS = 10;

/**
 * A new servisan (Servisan, "Terima HP") filled in from the person's words: what the intake form
 * opens with, saved only there once its photos and condition checks are taken. A text not told is
 * empty. The repairs and their grades are ones the store offers, named as they were when drafted.
 */
export const NewServisanDraft = z
  .object({
    kind: z.literal('repair.intake'),
    customerName: z.string().max(200),
    /** The customer's number as it was told; the form checks it. */
    customerPhone: z.string().max(40),
    brand: z.string().max(100),
    model: z.string().max(100),
    color: z.string().max(100),
    complaint: z.string().max(600),
    repairs: z
      .array(
        z
          .object({
            typeId: z.string().max(100),
            name: z.string().max(200),
            gradeId: z.string().max(100).nullable(),
            gradeName: z.string().max(200).nullable(),
          })
          .strict(),
      )
      .max(AI_INTAKE_DRAFT_MAX_REPAIRS),
    /** The whole price agreed with the customer, and what they pay up front; null when not told. */
    priceRp: z.number().int().positive().max(AI_DRAFT_MAX_RP).nullable(),
    downPaymentRp: z.number().int().positive().max(AI_DRAFT_MAX_RP).nullable(),
    ...DRAFT_PLACE,
  })
  .strict();
export type NewServisanDraft = z.infer<typeof NewServisanDraft>;

/** Work the assistant filled in for the person to check and save on the usual screen. */
export const AiDraft = z.discriminatedUnion('kind', [
  CostDraft,
  SupplierOrderDraft,
  CustomerMessageDraft,
  NewServisanDraft,
  ReminderDraft,
]);
export type AiDraft = z.infer<typeof AiDraft>;
