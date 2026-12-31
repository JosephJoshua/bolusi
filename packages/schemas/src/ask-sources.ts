// What an answer of Tanya AI is worded from (docs/ai.md, "Answering a question"), for the person to
// check it against: figures, reports, and the records themselves as the app's own screens word them.
import { z } from 'zod';

import { MeasureRes, zStoreDay } from './ai.js';
import { APP_SCREENS } from './app-screens.js';
import { CHAT_SEARCH_KINDS, zChatCardRef } from './chat.js';
import { REPORTS, ReportTable } from './reports.js';

/** The most records one list shows; `found` says how many there are. */
export const ASK_RECORDS_MAX = 20;

const zRp = z.number().int();
const zAt = z.number().int();
const zStore = { storeId: z.string(), storeName: z.string() };

/** Where a servisan stands: its outcome while the phone is in the store, else where it went. */
export const ASK_REPAIR_STATUSES = [
  'received',
  'in_repair',
  'waiting_for_parts',
  'repaired',
  'cancelled',
  'unrepairable',
  'outside',
  'returned',
  'released',
  'lost',
] as const;

export const AskRepair = z.object({
  id: z.string(),
  ...zStore,
  ticketNumber: z.string(),
  customerName: z.string(),
  device: z.string(),
  /** The repairs asked for, "Ganti LCD, Ganti baterai". */
  work: z.string(),
  status: z.enum(ASK_REPAIR_STATUSES),
  /** Unfinished in the shop longer than its store allows. */
  late: z.boolean(),
  technicianName: z.string().nullable(),
  receivedAt: zAt,
  returnedAt: zAt.nullable(),
  /** The price; null when the person may not read the store's money. */
  total: zRp.nullable(),
  owed: zRp.nullable(),
  /** Who has the phone while it is repaired outside the store, and since when. */
  outside: z.object({ with: z.string(), since: zAt }).optional(),
});
export type AskRepair = z.infer<typeof AskRepair>;

export const AskSale = z.object({
  id: z.string(),
  ...zStore,
  saleNumber: z.string(),
  customerName: z.string().nullable(),
  /** "2 Tempered glass A15, 1 Charger Vivan 20W". */
  goods: z.string(),
  soldAt: zAt,
  total: zRp,
  owed: zRp,
});
export type AskSale = z.infer<typeof AskSale>;

/** One customer and what they still owe (Bayar nanti, bon), by servisan or sale. */
export const AskOwing = z.object({
  /** The customer, or the record itself when no customer was written on it. */
  id: z.string(),
  customerName: z.string().nullable(),
  owed: zRp,
  records: z.array(
    z.object({
      /** `deposit`: a Titipan two phones offline spent past what was in it. */
      kind: z.enum(['repair', 'sale', 'bon', 'deposit']),
      id: z.string(),
      ...zStore,
      /** Its number; '' for a bon carried over from before Bolusi and a Titipan. */
      number: z.string(),
      owed: zRp,
      since: zAt,
    }),
  ),
});
export type AskOwing = z.infer<typeof AskOwing>;

export const AskItem = z.object({
  id: z.string(),
  name: z.string(),
  stock: z.array(z.object({ ...zStore, onHand: z.number().int() })),
  /** What it sells for, one per price category. */
  prices: z.array(z.object({ category: z.string(), price: zRp })),
});
export type AskItem = z.infer<typeof AskItem>;

export const AskBill = z.object({
  id: z.string(),
  ...zStore,
  billNumber: z.string(),
  supplierName: z.string(),
  billedOn: zAt,
  dueOn: zAt.nullable(),
  overdue: z.boolean(),
  owed: zRp,
});
export type AskBill = z.infer<typeof AskBill>;

/** Money the store spent (Biaya toko) or took in besides customers' payments. */
export const AskCashMove = z.object({
  id: z.string(),
  ...zStore,
  at: zAt,
  amount: zRp,
  direction: z.enum(['out', 'in']),
  category: z.string(),
  reason: z.string(),
});
export type AskCashMove = z.infer<typeof AskCashMove>;

/** What one repair costs the customer on some phones (Daftar harga). */
export const AskRepairPrice = z.object({
  id: z.string(),
  phones: z.string(),
  work: z.string(),
  price: zRp,
  /** The stores that charge something else. */
  stores: z.array(z.object({ ...zStore, price: zRp })),
});
export type AskRepairPrice = z.infer<typeof AskRepairPrice>;

/** The records whose rows say themselves in words ({@link AskEntry}). */
export const ASK_ENTRY_KINDS = [
  'pay',
  'attendance',
  'approvals',
  'stockMoves',
  'transfers',
  'opnames',
  'orders',
  'returns',
  'changes',
  'customers',
  /** Fees, moves and card machine totals of the bank, QRIS and card accounts. */
  'accountMoney',
  /** Phones at an outside technician or another store of the business, and what is owed for it. */
  'outsideJobs',
  'stockRequests',
  'storeHours',
  'schedules',
  /** The prices of a file someone sent beside the business's own. */
  'filePrices',
  /** The last times goods were bought: from whom, and for how much a piece. */
  'buys',
] as const;
export type AskEntryKind = (typeof ASK_ENTRY_KINDS)[number];

/** A number of an entry: rupiah, pieces, a change in stock (+3), or how many. */
const zEntryNumber = z.object({
  value: z.number().int(),
  unit: z.enum(['rp', 'pieces', 'change', 'count']),
});

/**
 * One record as the app's own screens word it (someone's pay, a Kiriman, a request to approve),
 * in Indonesian like the answer it stands under.
 */
export const AskEntry = z.object({
  id: z.string(),
  ...zStore,
  title: z.string(),
  /** The customer it is about, apart from the words: the model is never told the name. */
  customerName: z.string().nullable(),
  /** The day it is of; null when the row is no one day's. */
  at: zAt.nullable(),
  /** The number it is read by. */
  value: zEntryNumber.nullable(),
  /**
   * Where it stands; `alert` when somebody has to do something about it, `good` when it is done.
   * `trend`: a price that went up or down.
   */
  status: z
    .object({
      text: z.string(),
      alert: z.boolean(),
      good: z.literal(true).optional(),
      trend: z.enum(['up', 'down']).optional(),
    })
    .nullable(),
  facts: z.array(z.string()),
  /** The goods on it, or the largest differences of a count. */
  lines: z.array(z.string()),
  figures: z.array(zEntryNumber.extend({ label: z.string() })),
  /** The record it opens; null when it has no page of its own. */
  record: zChatCardRef.nullable(),
});
export type AskEntry = z.infer<typeof AskEntry>;

/** One message of Chat, or a task given there, as the people of the conversation read it. */
export const AskMessage = z.object({
  id: z.string(),
  conversationId: z.string(),
  /** The conversation by name: a store, a group, or the people of a one-to-one. */
  chat: z.string(),
  sender: z.string(),
  /** Sent by the person asking. */
  mine: z.boolean(),
  at: zAt,
  /** Cut when long. */
  text: z.string(),
  carries: z.array(z.enum(CHAT_SEARCH_KINDS)),
  /** What its photos show, as AI described them; cut when long. */
  photo: z.string().nullable(),
  /** The record sent as a card, by its number or name. */
  card: z.string().nullable(),
  task: z
    .object({
      assignee: z.string(),
      /** For the person asking. */
      yours: z.boolean(),
      dueOn: zStoreDay.nullable(),
      overdue: z.boolean(),
      done: z.boolean(),
    })
    .nullable(),
});
export type AskMessage = z.infer<typeof AskMessage>;

/** What a WhatsApp message can be besides its words; `other` cannot be read here. */
export const ASK_WHATSAPP_CARRIES = [
  'image',
  'video',
  'audio',
  'document',
  'sticker',
  'location',
  'contacts',
  'other',
] as const;
export type AskWhatsAppCarry = (typeof ASK_WHATSAPP_CARRIES)[number];

/** One message written with a customer on a linked WhatsApp number. */
export const AskWhatsApp = z.object({
  id: z.string(),
  /** Their name, else their number; null when they hide both. */
  customerName: z.string().nullable(),
  /** The store the number is of; null for the person's own number. */
  storeName: z.string().nullable(),
  fromCustomer: z.boolean(),
  at: zAt,
  /** Cut when long. */
  text: z.string(),
  carries: z.enum(ASK_WHATSAPP_CARRIES).nullable(),
});
export type AskWhatsApp = z.infer<typeof AskWhatsApp>;

/** The kinds of records an answer can list. */
export const ASK_RECORD_KINDS = [
  ...ASK_ENTRY_KINDS,
  'repairs',
  'sales',
  'owing',
  'items',
  'bills',
  'cashMoves',
  'repairPrices',
  'messages',
  'chatTasks',
  'whatsApp',
] as const;
export type AskRecordKind = (typeof ASK_RECORD_KINDS)[number];

const records = <K extends AskRecordKind, T extends z.ZodType>(kind: K, row: T) =>
  z.object({
    /** What the answer calls it: `[[S2]]` on a line of its own is where it is shown. */
    ref: z.string(),
    kind: z.literal(kind),
    rows: z.array(row).max(ASK_RECORDS_MAX),
    /** How many there are, those not listed included. */
    found: z.number().int(),
    /** What every row is of, when they do not say it: the item, the month, the day. */
    about: z.string().optional(),
  });

/** One thing the answer was worded from, for the person to check it against. */
export const AskSource = z.discriminatedUnion('kind', [
  /** A figure of the catalog. */
  z.object({ ref: z.string(), kind: z.literal('figure'), figure: MeasureRes }),
  /** A report of Laporan, as Laporan shows it. */
  z.object({
    ref: z.string(),
    kind: z.literal('report'),
    report: z.enum(REPORTS),
    from: zStoreDay,
    to: zStoreDay,
    beforeFrom: zStoreDay,
    beforeTo: zStoreDay,
    stores: z.array(z.object({ id: z.string(), name: z.string() })),
    /** Counted for one store only. */
    storeId: z.string().optional(),
    tables: z.array(ReportTable),
  }),
  /** A screen of the app the person may open, for the answer to take them there. */
  z.object({ ref: z.string(), kind: z.literal('screen'), screen: z.enum(APP_SCREENS) }),
  records('repairs', AskRepair),
  records('sales', AskSale),
  records('owing', AskOwing),
  records('items', AskItem),
  records('bills', AskBill),
  records('cashMoves', AskCashMove),
  records('repairPrices', AskRepairPrice),
  records('pay', AskEntry),
  records('attendance', AskEntry),
  records('approvals', AskEntry),
  records('stockMoves', AskEntry),
  records('transfers', AskEntry),
  records('opnames', AskEntry),
  records('orders', AskEntry),
  records('returns', AskEntry),
  records('changes', AskEntry),
  records('customers', AskEntry),
  records('accountMoney', AskEntry),
  records('outsideJobs', AskEntry),
  records('stockRequests', AskEntry),
  records('storeHours', AskEntry),
  records('schedules', AskEntry),
  records('filePrices', AskEntry),
  records('buys', AskEntry),
  records('messages', AskMessage),
  records('chatTasks', AskMessage),
  /** `unanswered`: each row is a chat whose last message is the customer's. */
  records('whatsApp', AskWhatsApp).extend({ unanswered: z.literal(true).optional() }),
]);
export type AskSource = z.infer<typeof AskSource>;

/** `[[S2]]`: where in the answer a source is shown. */
export const ASK_SOURCE_MARK = /\[\[(S\d+)\]\]/g;
