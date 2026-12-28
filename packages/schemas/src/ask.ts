// Asking Tanya AI (docs/ai.md, "Answering a question"): the question, what the assistant looks at
// while it works, the answer with everything it was worded from, and the conversation it is kept in.
import { z } from 'zod';

import { AI_MEASURES, MeasureRes, SummaryRes, zStoreDay } from './ai.js';
import { APP_SCREENS, APPS } from './app-screens.js';
import { CHAT_SEARCH_KINDS, zChatCardRef } from './chat.js';
import { AI_DRAFTS_MAX, AiDraft, NewerDraft } from './drafts.js';
import { REPORTS, ReportTable } from './reports.js';

// ============ POST /v1/ai/ask ============
/** The most follow-up questions offered under one answer. */
export const AI_FOLLOW_UPS_MAX = 3;

/** The most photos one question carries. */
export const ASK_PHOTOS_MAX = 3;
/** The largest of them, in bytes: above what a device's own photo rule makes (06 §2.2). */
export const ASK_PHOTO_MAX_BYTES = 500_000;

/** A photo sent with a question, made small on the device, in base64. */
export const AskPhoto = z
  .object({
    mimeType: z.literal('image/jpeg'),
    image: z
      .string()
      .min(1)
      .max(Math.ceil(ASK_PHOTO_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AskPhoto = z.infer<typeof AskPhoto>;

/** The most files and photos together one question carries. */
export const ASK_ATTACHED_MAX = 3;
/** The largest file, and the most all files of a question may be, in bytes. */
export const ASK_FILE_MAX_BYTES = 8_000_000;
export const ASK_FILE_NAME_MAX = 120;

/** A PDF, Excel workbook or CSV sent with a question, in base64; what it is, its bytes say. */
export const AskFile = z
  .object({
    name: z.string().trim().min(1).max(ASK_FILE_NAME_MAX),
    data: z
      .string()
      .min(1)
      .max(Math.ceil(ASK_FILE_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AskFile = z.infer<typeof AskFile>;

/** A file of a question, as its conversation shows it again. */
export const AskedFile = z.object({
  id: z.string().uuid(),
  name: z.string(),
  kind: z.enum(['pdf', 'sheet']),
  sizeBytes: z.number().int(),
});
export type AskedFile = z.infer<typeof AskedFile>;

/** Why a file could not be read (`VALIDATION_FAILED`, `details.file`). */
export const ASK_FILE_TROUBLES = ['unreadable', 'locked', 'empty', 'tooLarge'] as const;
export type AskFileTrouble = (typeof ASK_FILE_TROUBLES)[number];

/**
 * An owner's question about the business's figures, in their own words. With `conversationId` it
 * follows on from that conversation's earlier questions ("dan bulan lalu?"); without, it starts one.
 */
export const AskReq = z
  .object({
    question: z.string().trim().min(1).max(500),
    conversationId: z.string().uuid().optional(),
    /**
     * The device's own id for it, which its answer is kept under: it is then answered to the end
     * though the connection is lost, and followed again or stopped at `/v1/ai/ask/:askId`.
     */
    askId: z.string().uuid().optional(),
    /** The app it is asked in, whose screens an answer about the app tells of. */
    app: z.enum(APPS).optional(),
    /** Tapped rather than written: a question Tanya AI offered says nothing about the person. */
    offered: z.boolean().optional(),
    photos: z.array(AskPhoto).min(1).max(ASK_PHOTOS_MAX).optional(),
    files: z.array(AskFile).min(1).max(ASK_ATTACHED_MAX).optional(),
  })
  .strict()
  .refine(
    ({ photos = [], files = [] }) =>
      photos.length + files.length <= ASK_ATTACHED_MAX &&
      files.reduce((sum, { data }) => sum + (data.length * 3) / 4, 0) <= ASK_FILE_MAX_BYTES + 6,
    { message: 'too much attached' },
  );
export type AskReq = z.infer<typeof AskReq>;

// ── what an answer is worded from ───────────────────────────────────────────────────────────────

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

// ── what it remembers ──────────────────────────────────────────────────────────────────────────

/** The choices of a question back: enough to read at a glance. */
export const AI_CHOICES_MIN = 2;
export const AI_CHOICES_MAX = 4;
export const AI_CHOICE_LABEL_MAX = 60;

/** One answer to a question back, in the person's own words; tapping it says it. */
export const AskChoice = z.object({
  label: z.string(),
  /** A few words on why it is likely, or what it means. */
  why: z.string().optional(),
});
export type AskChoice = z.infer<typeof AskChoice>;

/** The longest thing remembered: one short sentence. */
export const AI_MEMORY_TEXT_MAX = 200;
/** The most remembered for one person, and for the business: all of it is read with a question. */
export const AI_MEMORIES_MAX = 50;

/** What a habit seen in a person's questions can be about: only what a question may leave out. */
export const AI_HABIT_TOPICS = ['store', 'period', 'figure', 'style'] as const;
export type AiHabitTopic = (typeof AI_HABIT_TOPICS)[number];
/** How long a habit the person had forgotten is not guessed at again. */
export const AI_HABIT_QUIET_DAYS = 90;

/** Something Tanya AI remembers for the person, or for everyone in the business (`shared`). */
export const AiMemory = z.object({
  id: z.string().uuid(),
  text: z.string(),
  shared: z.boolean().optional(),
  /** For everyone, once this owner agrees. */
  proposed: z.boolean().optional(),
});
export type AiMemory = z.infer<typeof AiMemory>;

/** GET /v1/ai/memories: what it remembers for the person and for the business, newest first. */
export const MemoriesRes = z.object({
  memories: z.array(
    AiMemory.extend({
      /** Epoch ms. */
      keptAt: z.number().int(),
      /** Seen in this many of their questions, rather than told. */
      habitTimes: z.number().int().optional(),
      /** The last store day it holds. */
      until: zStoreDay.optional(),
      /** Learned at night, and not shown to them yet. */
      fresh: z.boolean().optional(),
      /** Whether they may forget it: the business's notes are its owners'. */
      forgettable: z.boolean(),
    }),
  ),
  /** Whether it learns from the person's questions by itself. */
  learns: z.boolean(),
});
export type MemoriesRes = z.infer<typeof MemoriesRes>;

/** PUT /v1/ai/memories/learning. */
export const LearningReq = z.object({ learns: z.boolean() }).strict();
export type LearningReq = z.infer<typeof LearningReq>;

/** POST /v1/ai/memories/seen: what was learned at night was shown to the person. */
export const MemoriesSeenReq = z
  .object({ ids: z.array(z.string().uuid()).max(AI_MEMORIES_MAX * 2) })
  .strict();
export type MemoriesSeenReq = z.infer<typeof MemoriesSeenReq>;

/** Work an answer filled in, to open filled on its usual screen; never saved here. */
const DRAFTED = {
  drafts: z.array(AiDraft).max(1).optional(),
  /** The rest, each with its own id; apart, so an app that knows only of one still shows that one. */
  moreDrafts: z
    .array(AiDraft)
    .max(AI_DRAFTS_MAX - 1)
    .optional(),
  /** Set on reading: a draft is of a kind this app does not know yet. */
  newerDraft: NewerDraft.optional(),
};

/** The drafts of an answer as it is sent. */
export const draftsSent = (
  drafts: readonly AiDraft[],
): { drafts?: AiDraft[]; moreDrafts?: AiDraft[] } => ({
  ...(drafts.length === 0 ? {} : { drafts: drafts.slice(0, 1) }),
  ...(drafts.length < 2 ? {} : { moreDrafts: drafts.slice(1) }),
});

export const AskRes = z.object({
  /**
   * The answer in Indonesian, or a question back when the question could be read two ways. Light
   * marks only: `**bold**`, lines starting `- `, and `[[S2]]` where a source is shown. Null when
   * nothing could answer it.
   */
  answer: z.string().nullable(),
  /** What the answer was worded from, in the order it was looked up. */
  sources: z.array(AskSource),
  /** The store day (WIT) it was asked on, so a figure kept as a chart keeps "this month". */
  today: zStoreDay.optional(),
  /** The conversation it belongs to, to ask the next question in. */
  conversationId: z.string().uuid().optional(),
  /** This question and answer within it. */
  turnId: z.string().uuid().optional(),
  /** Questions to ask next; tapping one asks it. */
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX).optional(),
  /** The answer is a question back, and these answer it: its best guess first. */
  choices: z.array(AskChoice).max(AI_CHOICES_MAX).optional(),
  ...DRAFTED,
  /** What it remembered from this question, for the person to see and take back. */
  remembered: z.array(AiMemory).optional(),
  /** What it no longer remembers since this question: forgotten, or remembered anew. */
  forgot: z.array(z.string().uuid()).optional(),
  /** The reminders of the person's it switched off or on, for them to see and switch back. */
  switched: z.array(z.string().uuid()).optional(),
  /** The drafts the person said they do not want after all: those are not saved. */
  dropped: z.array(z.string().uuid()).optional(),
});
export type AskRes = z.infer<typeof AskRes>;

/** One thing the assistant is looking at: a figure, a report, records, or a sum it works out. */
export const AskLook = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('figure'), measure: z.enum(AI_MEASURES) }).strict(),
  z.object({ kind: z.literal('report'), report: z.enum(REPORTS) }).strict(),
  z
    .object({
      kind: z.enum(ASK_RECORD_KINDS),
      /** The words it searches for ("S1A-0100", "LCD iPhone 11"); absent when it lists all. */
      words: z.string().optional(),
    })
    .strict(),
  z.object({ kind: z.literal('sum') }).strict(),
  /** A file they sent. */
  z.object({ kind: z.literal('file') }).strict(),
  /** Where something is in the app itself. */
  z.object({ kind: z.literal('app') }).strict(),
  /** Perkiraan uang: the money over the next 30 days. */
  z.object({ kind: z.literal('ahead') }).strict(),
  /** Filling in work for the person to check. */
  z.object({ kind: z.literal('draft') }).strict(),
]);
export type AskLook = z.infer<typeof AskLook>;

/**
 * POST /v1/ai/ask asked with `Accept: text/event-stream`: the answer as it comes, one JSON event per
 * `data:` line. What the assistant is doing now, then the answer's text as it is written (the whole
 * text so far each time; '' when it starts over), then the whole answer, kept.
 */
export const AskStep = z.discriminatedUnion('kind', [
  /** Reading the question, or what it found, and choosing what to do next. */
  z.object({ kind: z.literal('thinking') }).strict(),
  /** Looking these up, all at once. */
  z.object({ kind: z.literal('looking'), at: z.array(AskLook) }).strict(),
]);
export type AskStep = z.infer<typeof AskStep>;

export const AskEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('step'), step: AskStep }).strict(),
  z.object({ type: z.literal('text'), text: z.string() }).strict(),
  z.object({ type: z.literal('done'), res: AskRes }).strict(),
  /** The same error the plain request answers with, once the stream has begun. */
  z
    .object({
      type: z.literal('error'),
      error: z.object({ code: z.string(), details: z.record(z.string(), z.unknown()).optional() }),
    })
    .strict(),
]);
export type AskEvent = z.infer<typeof AskEvent>;

// ============ GET /v1/ai/conversations/:id ============
/** One question and its answer, as it was answered then. */
export const ConversationTurn = z.object({
  id: z.string().uuid(),
  question: z.string(),
  /**
   * Null when nothing answered it, or when the person may no longer read a figure it was worded
   * from (`hidden`): then neither the answer nor its sources are shown again.
   */
  answer: z.string().nullable(),
  sources: z.array(AskSource),
  hidden: z.literal(true).optional(),
  today: zStoreDay,
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX),
  choices: z.array(AskChoice).max(AI_CHOICES_MAX).optional(),
  ...DRAFTED,
  /** Its drafts the person dropped: they are not to be saved. */
  dropped: z.array(z.string().uuid()).optional(),
  /** What it remembered from it and still does. */
  remembered: z.array(AiMemory).optional(),
  /** The reminders of the person's it switched. */
  switched: z.array(z.string().uuid()).optional(),
  /** The evening summary this turn shows: the store day's figures beside the usual day. */
  summary: SummaryRes.optional(),
  /** The person's thumbs up (true) or down (false), if given. */
  helpful: z.boolean().nullable(),
  /** Nobody asked it: a reminder of the person's came (reminders.ts). */
  reminded: z.literal(true).optional(),
  /** The photos sent with it, each read at `GET /v1/ai/conversations/:id/photos/:photoId`. */
  photos: z.array(z.string().uuid()).optional(),
  files: z.array(AskedFile).optional(),
  /** Epoch ms. */
  askedAt: z.number().int(),
});
export type ConversationTurn = z.infer<typeof ConversationTurn>;

/** GET /v1/ai/conversations/:id: its questions and answers, oldest first. */
export const ConversationRes = z.object({
  id: z.string().uuid(),
  title: z.string(),
  turns: z.array(ConversationTurn),
});
export type ConversationRes = z.infer<typeof ConversationRes>;
