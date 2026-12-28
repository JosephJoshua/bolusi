// Work an answer of Tanya AI fills in (ask.ts), each kind with the fields its card shows and saves.
import { z } from 'zod';

import { zStoreDay } from './ai.js';
import { ReminderDraft } from './reminders.js';

/** The most earlier drafts one draft stands in for: a conversation corrected this often is over. */
export const AI_DRAFT_MAX_REPLACED = 50;

/** The most pieces of work one answer fills in. */
export const AI_DRAFTS_MAX = 5;

/**
 * What the record saved from a draft is known by: its own id, on every draft of an answer after the
 * first, or the answer's.
 */
const DRAFT_ID = { id: ReminderDraft.shape.id };
export const draftIdOf = (turnId: string, draft: { readonly id?: string | undefined }): string =>
  draft.id ?? turnId;

/** Where filled-in work belongs and what it stands in for, on every draft that is saved. */
const DRAFT_PLACE = {
  ...DRAFT_ID,
  /** The store it was filled in for, the asking device's; absent on drafts kept before it. */
  store: z.object({ id: z.string().uuid(), name: z.string().max(200) }).optional(),
  /** Set on reading: the device reading it belongs to another store, so it is not saved there. */
  elsewhere: z.boolean().optional(),
  /**
   * The drafts this one corrects ("jadi 400 ribu") by {@link draftIdOf}, newest first: of them all,
   * only one is saved.
   */
  replaces: z.array(z.string().uuid()).max(AI_DRAFT_MAX_REPLACED).optional(),
};

/**
 * What stands for a draft this app is too old to read (read-known.ts): the answers whose drafts it
 * corrects, so those stay closed though this one cannot be shown. The server never sends it.
 */
export const NewerDraft = z.object({ replaces: DRAFT_PLACE.replaces.unwrap() });
export type NewerDraft = z.infer<typeof NewerDraft>;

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

/**
 * Goods sent to another store ("Kirim ke toko lain") drafted from the person's words: where they go
 * and the parts of the business's own list, sent from the store it was filled in for only when the
 * person presses the button.
 */
export const StockTransferDraft = z
  .object({
    kind: z.literal('inventory.transfer'),
    toStoreId: z.string().uuid(),
    toStoreName: z.string().max(200),
    lines: SupplierOrderDraft.shape.lines.min(1),
    unmatched: SupplierOrderDraft.shape.unmatched,
    ...DRAFT_PLACE,
  })
  .strict();
export type StockTransferDraft = z.infer<typeof StockTransferDraft>;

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
    ...DRAFT_ID,
    ticketId: z.string().uuid(),
    ticketNumber: z.string().max(40),
    customerName: z.string().max(200),
    /** The phone, as the servisan names it ("Samsung A55"). */
    device: z.string().max(200),
    note: z.string().min(1).max(AI_MESSAGE_NOTE_MAX),
  })
  .strict();
export type CustomerMessageDraft = z.infer<typeof CustomerMessageDraft>;

/** The longest a drafted task says what is to be done. */
export const AI_TASK_TEXT_MAX = 600;

/**
 * A task for a colleague, written from the person's words: sent as a message in their one-to-one
 * chat and made a task there ("Jadikan tugas"), under the answer's own id, once they press the
 * button.
 */
export const StaffTaskDraft = z
  .object({
    kind: z.literal('chat.task'),
    ...DRAFT_ID,
    assigneeId: z.string().uuid(),
    assigneeName: z.string().max(200),
    /** Where they work, to tell two people of one name apart. */
    assigneeStore: z.string().max(1000).optional(),
    text: z.string().min(1).max(AI_TASK_TEXT_MAX),
    /** The store day it is due, or none. */
    dueDay: zStoreDay.nullable(),
    replaces: DRAFT_PLACE.replaces,
    /** Set on reading: the message it was sent as, and how that stands in Chat now. */
    sent: z
      .object({
        text: z.string(),
        dueDay: zStoreDay.nullable(),
        stands: z.enum(['task', 'done', 'message', 'deleted']),
      })
      .optional(),
    /** Set on reading: the answers it corrects whose tasks were sent and are still open. */
    earlierSent: z.array(z.string().uuid()).max(AI_DRAFT_MAX_REPLACED).optional(),
  })
  .strict();
export type StaffTaskDraft = z.infer<typeof StaffTaskDraft>;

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

/** The most prices one draft changes; a bigger change is made on the price list itself. */
export const AI_PRICES_DRAFT_MAX_ROWS = 50;

/** Whose price changes: the business's list, or what the draft's own store charges apart from it. */
const PRICES_OF = z.enum(['business', 'store']);

/**
 * What a price is when drafted, null when none of its own is set, and what it becomes. The device
 * saves it only while the old one still stands.
 */
const PRICE_STEP = {
  beforeRp: z.number().int().positive().max(AI_DRAFT_MAX_RP).nullable(),
  afterRp: z.number().int().positive().max(AI_DRAFT_MAX_RP),
};

/** The stores whose own price stands over a business price the draft changes. */
const PRICES_APART = z.array(z.string().max(200)).max(100);

/**
 * Prices of the servisan price list (Daftar harga) changed from the person's words, each with its
 * old price beside the new one. Saved in the chat, only while every old price still stands.
 */
export const RepairPricesDraft = z
  .object({
    kind: z.literal('repair.prices'),
    of: PRICES_OF,
    rows: z
      .array(
        z
          .object({
            /** The list's row; null for a repair of a phone the list does not price yet. */
            priceId: z.string().uuid().nullable(),
            typeId: z.string().max(100),
            gradeId: z.string().max(100).nullable(),
            /** "Ganti layar (Original)", as it was named when drafted. */
            name: z.string().max(400),
            models: z
              .array(z.object({ brand: z.string().max(200), model: z.string().max(200) }).strict())
              .min(1),
            ...PRICE_STEP,
          })
          .strict(),
      )
      .min(1)
      .max(AI_PRICES_DRAFT_MAX_ROWS),
    apart: PRICES_APART,
    ...DRAFT_PLACE,
  })
  .strict();
export type RepairPricesDraft = z.infer<typeof RepairPricesDraft>;

/** Sell prices of goods (Barang, "Harga jual") changed from the person's words, the same way. */
export const SalesPricesDraft = z
  .object({
    kind: z.literal('sales.prices'),
    of: PRICES_OF,
    rows: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            /** The product the item is an option of, when the price is that of all its options. */
            productId: z.string().uuid().nullable(),
            name: z.string().max(300),
            /** The price category; the business's own id is Umum. */
            categoryId: z.string().uuid(),
            categoryName: z.string().max(200),
            ...PRICE_STEP,
          })
          .strict(),
      )
      .min(1)
      .max(AI_PRICES_DRAFT_MAX_ROWS),
    apart: PRICES_APART,
    ...DRAFT_PLACE,
  })
  .strict();
export type SalesPricesDraft = z.infer<typeof SalesPricesDraft>;

/** Work the assistant filled in for the person to check and save on the usual screen. */
export const AiDraft = z.discriminatedUnion('kind', [
  CostDraft,
  SupplierOrderDraft,
  StockTransferDraft,
  CustomerMessageDraft,
  StaffTaskDraft,
  NewServisanDraft,
  RepairPricesDraft,
  SalesPricesDraft,
  ReminderDraft,
]);
export type AiDraft = z.infer<typeof AiDraft>;
