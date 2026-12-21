// The AI gateway's owner endpoints (docs/ai.md): monthly Rupiah limits and what was spent.
import { z } from 'zod';

import { STORE_UTC_OFFSET_MS } from './store-day.js';

/** What the business pays AI for. Each has its own model list on the server (apps/server/src/ai). */
export const AI_FEATURES = [
  /** Reading a photo of paper: supplier nota, count sheet, receipt. */
  'scan',
  /** Reading one doubtful line again with a stronger model. */
  'scanReread',
  /** Answering an owner's question with tools. */
  'assistant',
  /** Sorting a request to the modules it touches. */
  'router',
  /** Wording a message or a summary from facts it is given. */
  'writing',
  /** The nightly look for anything unusual. */
  'nightlyLook',
  /** Writing down a question asked out loud, for the person to check before it is asked. */
  'voice',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

/** Features that read paper: they keep a share of the business limit the others cannot spend. */
export const AI_SCAN_FEATURES: readonly AiFeature[] = ['scan', 'scanReread'];

export const AI_LIMIT_SCOPES = ['business', 'store', 'user', 'feature'] as const;
export type AiLimitScope = (typeof AI_LIMIT_SCOPES)[number];

/** The highest monthly limit, in rupiah. */
export const AI_LIMIT_MAX_RP = 1_000_000_000;

// ============ PUT /v1/ai/limits ============
/** One limit, replacing what was there; `monthlyRp: null` removes it (the business's returns to the default). */
export const PutAiLimitReq = z.discriminatedUnion('scope', [
  z
    .object({
      scope: z.literal('business'),
      monthlyRp: z.number().int().min(0).max(AI_LIMIT_MAX_RP).nullable(),
    })
    .strict(),
  z
    .object({
      scope: z.enum(['store', 'user']),
      scopeId: z.string().uuid(),
      monthlyRp: z.number().int().min(0).max(AI_LIMIT_MAX_RP).nullable(),
    })
    .strict(),
  z
    .object({
      scope: z.literal('feature'),
      scopeId: z.enum(AI_FEATURES),
      monthlyRp: z.number().int().min(0).max(AI_LIMIT_MAX_RP).nullable(),
    })
    .strict(),
]);
export type PutAiLimitReq = z.infer<typeof PutAiLimitReq>;

// ============ GET /v1/ai/usage ============
const zSpend = z.object({
  /** null: no limit of its own. */
  limitRp: z.number().int().nullable(),
  spentRp: z.number().int(),
});
export const AiUsageRes = z.object({
  /** The month in the stores' time (WIT), `YYYY-MM`. */
  month: z.string(),
  /** Absent for someone whose limits power covers only some stores. */
  business: zSpend.optional(),
  stores: z.array(zSpend.extend({ storeId: z.string().uuid(), name: z.string() })),
  features: z.array(zSpend.extend({ feature: z.enum(AI_FEATURES) })).optional(),
  /** Everyone active, and anyone gone who has a limit or spent this month; by name. */
  users: z.array(zSpend.extend({ userId: z.string().uuid(), name: z.string() })).optional(),
});
export type AiUsageRes = z.infer<typeof AiUsageRes>;

// ============ POST /v1/ai/read/nota ============
/** Read a supplier's nota from a photo already uploaded from this store (`/v1/media`). */
export const ReadNotaReq = z.object({ mediaId: z.string().uuid() }).strict();

/** The highest amount a nota line or total may carry, in rupiah. */
export const NOTA_MAX_RP = 10_000_000_000;

/**
 * One line of the nota as printed, the supplier's own words kept (`ip11 lcd inc`), with what the
 * model could read of its numbers. `sure: false` marks a line the model could not read clearly.
 */
export const NotaLine = z
  .object({
    text: z.string().min(1).max(200),
    qty: z.number().int().min(1).max(100_000).nullable(),
    unitRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable(),
    lineRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable(),
    sure: z.boolean(),
    /**
     * Where the line sits down the photo, in thousandths of its height from the top edge, so a
     * screen can show the line on its page. Absent from readings kept before it was asked.
     */
    top: z.number().int().min(0).max(1000).nullable().optional(),
  })
  .strict();
export type NotaLine = z.infer<typeof NotaLine>;

/** What the photo says, as the model read it. Every field may be missing from the paper. */
export const NotaReading = z
  .object({
    supplier: z.string().max(200).nullable(),
    number: z.string().max(100).nullable(),
    /** `YYYY-MM-DD`. */
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    lines: z.array(NotaLine).max(200),
    totalRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable(),
    /**
     * A discount taken off the whole nota and an ongkir added to it, when the paper prints them:
     * the lines less the one plus the other make the total. Absent from readings kept before they
     * were asked.
     */
    discountRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable().optional(),
    shippingRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable().optional(),
  })
  .strict();
export type NotaReading = z.infer<typeof NotaReading>;

/** What a nota adds to its lines to make its total: its ongkir less its discount. */
export function notaAdjustRp(reading: Pick<NotaReading, 'discountRp' | 'shippingRp'>): number {
  return (reading.shippingRp ?? 0) - (reading.discountRp ?? 0);
}

/**
 * The reading with the server's own arithmetic beside it: for each line whether quantity times
 * price makes its amount, and whether the lines make the total. `null` where a number is missing.
 * A false check is a line to look at before anything is saved.
 */
export const ReadNotaRes = z.object({
  reading: NotaReading,
  lineChecks: z.array(z.boolean().nullable()),
  totalCheck: z.boolean().nullable(),
});
export type ReadNotaRes = z.infer<typeof ReadNotaRes>;

// ============ POST /v1/ai/read/count-sheet ============
/** Read a filled stock-opname count sheet from a photo already uploaded from this store. */
export const ReadCountSheetReq = z.object({ mediaId: z.string().uuid() }).strict();

/** The most pieces one row of a count sheet may carry. */
export const COUNT_SHEET_MAX = 100_000;

/**
 * One numbered row of the printed sheet with what was written in its boxes. The row number is the
 * one printed beside the part, so the device puts each count on the part the sheet listed there.
 */
export const CountSheetLine = z
  .object({
    row: z.number().int().min(1).max(10_000),
    /**
     * The part's name as printed on the row, so the device can tell a row whose number now belongs
     * to another part (a part added or renamed since the sheet was printed).
     */
    name: z.string().max(200),
    /** The count written in the "Jumlah" box; null when the box is empty or unreadable. */
    count: z.number().int().min(0).max(COUNT_SHEET_MAX).nullable(),
    /** The count written in the "Rusak" box; null when it is empty. */
    damaged: z.number().int().min(0).max(COUNT_SHEET_MAX).nullable(),
    /** False when a box is blurred, crossed out, overwritten or ambiguous: the row is counted again. */
    sure: z.boolean(),
    /** Where the row sits down the photo, in thousandths of its height from the top edge. */
    top: z.number().int().min(0).max(1000).nullable(),
  })
  .strict();
export type CountSheetLine = z.infer<typeof CountSheetLine>;

/** What one photo of a count sheet says: its printed reference and each row read. */
export const CountSheetReading = z
  .object({
    /** The opname number printed at the top of the sheet, to tell a sheet of another opname. */
    reference: z.string().max(100).nullable(),
    lines: z.array(CountSheetLine).max(1000),
  })
  .strict();
export type CountSheetReading = z.infer<typeof CountSheetReading>;

/**
 * The reading with each row the server could not take marked: a row number read twice keeps
 * neither, since which part it belongs to is then a guess.
 */
export const ReadCountSheetRes = z.object({
  reading: CountSheetReading,
  /** Row numbers read more than once on the photo. */
  repeatedRows: z.array(z.number().int().min(1)),
});
export type ReadCountSheetRes = z.infer<typeof ReadCountSheetRes>;

// ============ POST /v1/ai/read/price-list ============
/** Read a shop's own repair price list (often handwritten) from a photo uploaded from this store. */
export const ReadPriceListReq = z.object({ mediaId: z.string().uuid() }).strict();

/** The most one price may be, as a repair line allows. */
export const PRICE_LIST_MAX_RP = 1_000_000_000;

/**
 * One price as the paper gives it: a repair, the phones it is for, a part quality when written,
 * and the price. A table cell is one line, with its row's and column's headings filled in.
 */
export const PriceListLine = z
  .object({
    /** The repair as written ("LCD", "ganti batre"). */
    repair: z.string().max(200),
    /** The phone or phones as written, separated by commas. */
    phones: z.string().max(500),
    /** The part quality as written ("ori", "kw", "incell"); null when none is. */
    grade: z.string().max(100).nullable(),
    /** The price in whole rupiah; null when it could not be read. */
    priceRp: z.number().int().min(0).max(PRICE_LIST_MAX_RP).nullable(),
    /** The price exactly as written ("450", "1,2jt"), to check the rupiah against. */
    priceText: z.string().max(50),
    /** False when the line is blurred, crossed out, overwritten or could be read two ways. */
    sure: z.boolean(),
    /** Where the line sits down the photo, in thousandths of its height from the top edge. */
    top: z.number().int().min(0).max(1000).nullable(),
  })
  .strict();
export type PriceListLine = z.infer<typeof PriceListLine>;

export const PriceListReading = z.object({ lines: z.array(PriceListLine).max(1000) }).strict();
export type PriceListReading = z.infer<typeof PriceListReading>;

/** The reading, and per line whether its price looks like a shop's price (the server's own check). */
export const ReadPriceListRes = z.object({
  reading: PriceListReading,
  /** One per line: false when the price is missing, under Rp 1.000 or not in whole hundreds. */
  priceChecks: z.array(z.boolean()),
});
export type ReadPriceListRes = z.infer<typeof ReadPriceListRes>;

// ============ POST /v1/ai/check/handover-photo ============
/** What the model says of a handover photo beside an intake photo; "unsure" raises nothing. */
export const HandoverPhotoLook = z
  .object({
    samePhone: z.enum(['yes', 'no', 'unsure']),
    newDamage: z.enum(['yes', 'no', 'unsure']),
  })
  .strict();
export type HandoverPhotoLook = z.infer<typeof HandoverPhotoLook>;

/** What a look comes to: nothing to say, another phone, or damage intake did not show. */
export const HANDOVER_PHOTO_VERDICTS = ['fine', 'otherPhone', 'newDamage'] as const;
export const HandoverPhotoVerdict = z.enum(HANDOVER_PHOTO_VERDICTS);
export type HandoverPhotoVerdict = z.infer<typeof HandoverPhotoVerdict>;

export const CheckHandoverPhotoReq = z
  .object({ ticketId: z.string().uuid(), mediaId: z.string().uuid() })
  .strict();
export type CheckHandoverPhotoReq = z.infer<typeof CheckHandoverPhotoReq>;

/** The kept look at one handover photo, with the intake photo it was held against. */
export const CheckHandoverPhotoRes = z.object({
  verdict: HandoverPhotoVerdict,
  intakeMediaId: z.string().uuid(),
});
export type CheckHandoverPhotoRes = z.infer<typeof CheckHandoverPhotoRes>;

// ============ POST /v1/ai/read/receipt ============
/** A category the person may file the cost under, as their form offers it. */
export const ReceiptCategoryChoice = z
  .object({ id: z.string().min(1).max(100), name: z.string().min(1).max(100) })
  .strict();
export type ReceiptCategoryChoice = z.infer<typeof ReceiptCategoryChoice>;

/**
 * Read a shop's receipt (struk) for a store cost from a photo already uploaded from this store,
 * with the business's cost categories so one can be suggested.
 */
export const ReadReceiptReq = z
  .object({
    mediaId: z.string().uuid(),
    categories: z.array(ReceiptCategoryChoice).max(60),
  })
  .strict();
export type ReadReceiptReq = z.infer<typeof ReadReceiptReq>;

/** What a receipt says, as the model read it. Every field may be missing from the paper. */
export const ReceiptReading = z
  .object({
    /** The shop's name as printed. */
    shop: z.string().max(200).nullable(),
    /** `YYYY-MM-DD`. */
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    /** What was bought, in a few plain Indonesian words ("Bensin motor", "Galon air"). */
    what: z.string().max(100).nullable(),
    /** The amount paid, in rupiah. */
    totalRp: z.number().int().min(0).max(NOTA_MAX_RP).nullable(),
    /** False when the total is blurred, overwritten, handwritten over, or could be read two ways. */
    sure: z.boolean(),
    /** One of the categories asked with, or null when none fits. */
    categoryId: z.string().max(100).nullable(),
  })
  .strict();
export type ReceiptReading = z.infer<typeof ReceiptReading>;

export const ReadReceiptRes = z.object({ reading: ReceiptReading });
export type ReadReceiptRes = z.infer<typeof ReadReceiptRes>;

// ============ POST /v1/ai/read/order ============
/** The most lines one buyer's message is read into. */
export const ORDER_READ_MAX_LINES = 40;

/**
 * A buyer's order to fill the cart from ("Isi dari pesan"): the WhatsApp message pasted as text,
 * or a screenshot of the chat already uploaded from this store. Exactly one of the two.
 */
export const ReadOrderReq = z
  .object({
    text: z.string().trim().min(1).max(4000).optional(),
    mediaId: z.string().uuid().optional(),
  })
  .strict()
  .refine((req) => (req.text === undefined) !== (req.mediaId === undefined), {
    message: 'send the text or a screenshot',
  });
export type ReadOrderReq = z.infer<typeof ReadOrderReq>;

/** One thing the buyer asked for, in the buyer's own words. */
export const OrderLineReading = z
  .object({
    /** The item as written ("tg a14", "case ip 13"), without the quantity or the colour. */
    said: z.string().trim().min(1).max(200),
    qty: z.number().int().min(1).max(999),
    /** The colour or variant asked for ("hitam", "clear"), or null. */
    colour: z.string().trim().max(40).nullable(),
  })
  .strict();
export type OrderLineReading = z.infer<typeof OrderLineReading>;

/** What a buyer's message orders, as the model copied it. Nothing is priced or matched here. */
export const OrderReading = z
  .object({ lines: z.array(OrderLineReading).max(ORDER_READ_MAX_LINES) })
  .strict();
export type OrderReading = z.infer<typeof OrderReading>;

export const ReadOrderRes = z.object({ reading: OrderReading });
export type ReadOrderRes = z.infer<typeof ReadOrderRes>;

// ============ POST /v1/ai/measure ============
/**
 * The business catalog the assistant and saved charts ask (docs/ai.md): a named measure over a
 * date range, broken down one way. The server writes the SQL; a model only ever picks from these.
 */
export const AI_MEASURES = [
  'repair.received',
  'repair.returned',
  'repair.cancelled',
  'money.payments',
  'money.refunds',
  'money.costs',
  'money.income',
  'inventory.used',
  'repair.open',
  'inventory.stock',
  'purchasing.bought',
  'money.cash',
  'purchasing.owed',
  'purchasing.overdue',
  'repair.late',
  'inventory.low',
  'inventory.slow',
  'money.profit',
  'inventory.unpriced',
  'purchasing.gudangOwed',
  'inventory.owedToGudang',
] as const;
export type AiMeasure = (typeof AI_MEASURES)[number];

export const AI_BREAKDOWNS = [
  'total',
  'store',
  'day',
  'technician',
  'brand',
  'category',
  'item',
  'supplier',
  'account',
  /** A store's Laba rugi by its lines (pendapatan, modal sparepart, biaya toko…), in that order. */
  'line',
] as const;
export type AiBreakdown = (typeof AI_BREAKDOWNS)[number];

/** The key of the row that folds a long tail ("12 sparepart lain") after the largest rows. */
export const AI_REST_ROW_KEY = '*';

/** The longest range one question covers, so a query stays cheap. */
export const AI_MEASURE_MAX_DAYS = 400;

/** A real calendar day as `YYYY-MM-DD`: 2026-02-31 is refused, never rolled into March. */
export const zStoreDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const at = new Date(Date.UTC(2000, m - 1, d));
    at.setUTCFullYear(y);
    return y >= 2000 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
  });

/**
 * What a figure can be narrowed to, as the owner says it: a phone brand or model, a technician, a
 * part, a supplier. Each is words matched case-blind against the business's own names, never an id
 * a model could guess; each measure takes only the filters that fit it.
 */
export const AI_FILTERS = ['brand', 'model', 'technician', 'part', 'supplier'] as const;
export type AiFilter = (typeof AI_FILTERS)[number];

const zFilterWords = z.string().trim().min(1).max(60).optional();
export const AiFilters = z
  .object({
    brand: zFilterWords,
    model: zFilterWords,
    technician: zFilterWords,
    part: zFilterWords,
    supplier: zFilterWords,
  } satisfies Record<AiFilter, unknown>)
  .strict()
  .refine((filter) => Object.values(filter).some((value) => value !== undefined));
export type AiFilters = z.infer<typeof AiFilters>;

export const MeasureReq = z
  .object({
    measure: z.enum(AI_MEASURES),
    /** Store days (WIT), both ends included. */
    from: zStoreDay,
    to: zStoreDay,
    by: z.enum(AI_BREAKDOWNS),
    /** Only these stores; absent, every store the person may read it in. */
    storeIds: z.array(z.string().uuid()).min(1).max(100).optional(),
    /** Only what these words name (a brand, a part); absent, everything. */
    filter: AiFilters.optional(),
  })
  .strict();
export type MeasureReq = z.infer<typeof MeasureReq>;

export const MeasureRes = z.object({
  measure: z.enum(AI_MEASURES),
  unit: z.enum(['count', 'rupiah']),
  from: zStoreDay,
  to: zStoreDay,
  by: z.enum(AI_BREAKDOWNS),
  /** The stores the figures cover: those asked, or every one the person may read it in. */
  stores: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** True when only the stores asked for were counted, not every store the person may read. */
  scoped: z.literal(true).optional(),
  /** The filter it was narrowed to, as asked. */
  filter: AiFilters.optional(),
  /**
   * True for a count of what stood at the end of `to` (servisan still in the shop, stock on
   * hand), not of what happened over the days; `from` is then `to`.
   */
  snapshot: z.literal(true).optional(),
  /**
   * One row per store, day, technician, phone brand, category or part (one row for `total`),
   * largest first; days in order.
   */
  rows: z.array(z.object({ key: z.string(), label: z.string(), value: z.number().int() })),
  total: z.number().int(),
});
export type MeasureRes = z.infer<typeof MeasureRes>;

// ============ GET /v1/ai/summary ============
/**
 * The evening summary (docs/ai.md): one store day's figures per store, each beside its usual range
 * over the store's own recent days, and what stood out from that range. Counted as the person, from
 * the catalog's measures; no model, no cost.
 */
export const AI_SUMMARY_MEASURES = [
  'repair.received',
  'repair.returned',
  'repair.cancelled',
  'money.payments',
  'money.refunds',
  'money.costs',
] as const satisfies readonly AiMeasure[];
export type AiSummaryMeasure = (typeof AI_SUMMARY_MEASURES)[number];

/** The fixed checks counted beside the figures: servisan past the store's late days, parts low,
 * and slow items when there are more of them than the day before. */
export const AI_SUMMARY_CHECKS = [
  'repair.late',
  'inventory.low',
  'inventory.slow',
] as const satisfies readonly AiMeasure[];
export type AiSummaryCheck = (typeof AI_SUMMARY_CHECKS)[number];

/** How many earlier store days a figure is compared with. */
export const AI_SUMMARY_HISTORY_DAYS = 28;

/** Closing time in store hours (WIT, UTC+9): the store day's summary is ready from then. */
export const AI_SUMMARY_HOUR = 22;

/**
 * The latest store day whose summary is ready at `now`: today from closing time, else yesterday
 * (`2026-12-06`).
 */
export function latestSummaryDay(now: number): string {
  const local = new Date(now + STORE_UTC_OFFSET_MS);
  const closed = local.getUTCHours() >= AI_SUMMARY_HOUR;
  return new Date(local.getTime() - (closed ? 0 : 86_400_000)).toISOString().slice(0, 10);
}

export const SummaryReq = z.object({ day: zStoreDay.optional() }).strict();
export type SummaryReq = z.infer<typeof SummaryReq>;

export const SummaryFigure = z.object({
  measure: z.enum(AI_SUMMARY_MEASURES),
  unit: z.enum(['count', 'rupiah']),
  value: z.number().int(),
  /** The store's usual day: the middle of its recent days, and the range a day stays in. */
  usual: z
    .object({ median: z.number().int(), low: z.number().int(), high: z.number().int() })
    .nullable(),
  /** Above or below the usual range, where that is worth an owner's look; null otherwise. */
  stands: z.enum(['high', 'low']).nullable(),
});
export type SummaryFigure = z.infer<typeof SummaryFigure>;

// ============ The nightly AI look ============
/**
 * The nightly AI look (docs/ai.md, "Evening summary"): after closing, a model reads the business's
 * figures through the catalog and names what an owner may want to check. Each finding keeps the
 * catalog results it was written from, so it can be checked against them.
 */
export const AI_LOOK_MAX_QUERIES = 15;
export const AI_LOOK_MAX_FINDINGS = 5;

/** What the person said of a finding: worth the look, or not a problem (and not to be raised again). */
export const AI_FINDING_VERDICTS = ['useful', 'notIssue'] as const;
export type AiFindingVerdict = (typeof AI_FINDING_VERDICTS)[number];

export const SummaryFinding = z.object({
  id: z.string().uuid(),
  /** The store it is about; null when it compares stores. */
  storeId: z.string().uuid().nullable(),
  text: z.string(),
  /** The catalog results it was written from. */
  sources: z.array(MeasureRes).min(1),
  /** About one staff member: shown to owners only. */
  aboutStaff: z.boolean(),
  verdict: z.enum(AI_FINDING_VERDICTS).nullable(),
});
export type SummaryFinding = z.infer<typeof SummaryFinding>;

/** PUT /v1/ai/findings/:id/verdict; null takes the person's word back. */
export const FindingVerdictReq = z
  .object({ verdict: z.enum(AI_FINDING_VERDICTS).nullable() })
  .strict();
export type FindingVerdictReq = z.infer<typeof FindingVerdictReq>;

export const SummaryRes = z.object({
  day: zStoreDay,
  /** What the nightly AI look found that the person may read; absent before it ran. */
  findings: z.array(SummaryFinding).optional(),
  stores: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      figures: z.array(SummaryFigure),
      /** What the fixed checks found standing at the end of the day: work to look at, by count. */
      checks: z.array(
        z.object({ measure: z.enum(AI_SUMMARY_CHECKS), value: z.number().int().nonnegative() }),
      ),
    }),
  ),
});
export type SummaryRes = z.infer<typeof SummaryRes>;

/**
 * POST /v1/ai/summary/open: the person's summary of a store day (today by default) as a Tanya AI
 * conversation of theirs, so follow-up questions read it; the same day opens the same conversation.
 */
export const SummaryOpenReq = z.object({ day: zStoreDay.optional() }).strict();
export type SummaryOpenReq = z.infer<typeof SummaryOpenReq>;

// ============ POST /v1/ai/ask ============
/** The most follow-up questions offered under one answer. */
export const AI_FOLLOW_UPS_MAX = 3;

/**
 * An owner's question about the business's figures, in their own words. With `conversationId` it
 * follows on from that conversation's earlier questions ("dan bulan lalu?"); without, it starts one.
 */
export const AskReq = z
  .object({
    question: z.string().trim().min(1).max(500),
    conversationId: z.string().uuid().optional(),
  })
  .strict();
export type AskReq = z.infer<typeof AskReq>;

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
    /** What the person named that no part of the list matched. */
    unmatched: z.array(z.string().max(200)).max(AI_ORDER_DRAFT_MAX_LINES),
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

/** Work the assistant filled in for the person to check and save on the usual screen. */
export const AiDraft = z.discriminatedUnion('kind', [
  CostDraft,
  SupplierOrderDraft,
  CustomerMessageDraft,
]);
export type AiDraft = z.infer<typeof AiDraft>;

export const AskRes = z.object({
  /**
   * The answer in Indonesian, worded from `results` only; a question back when the question could
   * be read two ways; null when nothing could answer it.
   */
  answer: z.string().nullable(),
  /** The figures the answer was worded from, to show beside it. */
  results: z.array(MeasureRes),
  /** The store day (WIT) it was asked on, so a figure kept as a chart keeps "this month". */
  today: zStoreDay.optional(),
  /** The conversation it belongs to, to ask the next question in. */
  conversationId: z.string().uuid().optional(),
  /** This question and answer within it. */
  turnId: z.string().uuid().optional(),
  /** Questions to ask next, or the choices of a question back; tapping one asks it. */
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX).optional(),
  /** Work drafted from the question, to open filled on its usual screen; never saved here. */
  drafts: z.array(AiDraft).max(1).optional(),
});
export type AskRes = z.infer<typeof AskRes>;

/**
 * POST /v1/ai/ask asked with `Accept: text/event-stream`: the answer as it comes, one JSON event per
 * `data:` line. What the assistant is doing now, then the answer's text as it is written (the whole
 * text so far each time; '' when it starts over on another model), then the whole answer, kept.
 */
export const AskStep = z.discriminatedUnion('kind', [
  /** Reading the question and choosing what to count. */
  z.object({ kind: z.literal('planning') }).strict(),
  /** Counting these figures. */
  z.object({ kind: z.literal('counting'), measures: z.array(z.enum(AI_MEASURES)) }).strict(),
  /** Writing the answer from what was counted. */
  z.object({ kind: z.literal('writing') }).strict(),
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

// ============ /v1/ai/transcribe ============
/** The longest question asked out loud; the recording stops itself here. */
export const AI_VOICE_MAX_SECONDS = 60;
/**
 * The largest recording, in bytes: a minute of speech at 16 kbit/s with room to spare, and under
 * the server's request cap once in base64.
 */
export const AI_VOICE_MAX_BYTES = 180_000;
/** The recordings the server takes: Opus in WebM (PC, web) and AAC in MP4 (phones). */
export const AI_VOICE_MIME_TYPES = ['audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg'] as const;
export type AiVoiceMimeType = (typeof AI_VOICE_MIME_TYPES)[number];

/** POST /v1/ai/transcribe: a question asked out loud, written down. Nothing is kept. */
export const TranscribeReq = z
  .object({
    mimeType: z.enum(AI_VOICE_MIME_TYPES),
    audio: z
      .string()
      .min(1)
      .max(Math.ceil(AI_VOICE_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type TranscribeReq = z.infer<typeof TranscribeReq>;

export const TranscribeRes = z.object({
  /** What was said, as written Indonesian; empty when no words were heard. */
  text: z.string().max(500),
});
export type TranscribeRes = z.infer<typeof TranscribeRes>;

// ============ /v1/ai/conversations ============
/** How long a conversation is kept after its last question. */
export const AI_CONVERSATION_KEEP_DAYS = 90;
/** The most conversations listed, newest first. */
export const AI_CONVERSATIONS_LISTED = 50;

/** GET /v1/ai/conversations: the person's own conversations, newest first. */
export const ConversationsRes = z.object({
  conversations: z.array(
    z.object({
      id: z.string().uuid(),
      /** Its first question. */
      title: z.string(),
      /** Epoch ms of its last question. */
      updatedAt: z.number().int(),
    }),
  ),
});
export type ConversationsRes = z.infer<typeof ConversationsRes>;

/** One question and its answer, as it was answered then. */
export const ConversationTurn = z.object({
  id: z.string().uuid(),
  question: z.string(),
  /**
   * Null when nothing answered it, or when the person may no longer read a figure it was worded
   * from (`hidden`): then neither the answer nor its figures are shown again.
   */
  answer: z.string().nullable(),
  results: z.array(MeasureRes),
  hidden: z.literal(true).optional(),
  today: zStoreDay,
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX),
  /** Work drafted from it, to open filled again. */
  drafts: z.array(AiDraft).max(1).optional(),
  /** The evening summary this turn shows: the store day's figures beside the usual day. */
  summary: SummaryRes.optional(),
  /** The person's thumbs up (true) or down (false), if given. */
  helpful: z.boolean().nullable(),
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

/** PUT /v1/ai/conversations/:id/turns/:turnId/feedback: whether an answer helped. */
export const TurnFeedbackReq = z.object({ helpful: z.boolean() }).strict();
export type TurnFeedbackReq = z.infer<typeof TurnFeedbackReq>;

// ============ /v1/ai/charts ============
/**
 * The days a saved chart covers, counted again each time it is opened: this month or week so far,
 * the last N store days up to today, or a fixed range.
 */
export const ChartPeriod = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('month') }).strict(),
  z.object({ kind: z.literal('week') }).strict(),
  z
    .object({ kind: z.literal('days'), days: z.number().int().min(1).max(AI_MEASURE_MAX_DAYS) })
    .strict(),
  z.object({ kind: z.literal('range'), from: zStoreDay, to: zStoreDay }).strict(),
]);
export type ChartPeriod = z.infer<typeof ChartPeriod>;

/** What a saved chart asks: a figure of the catalog, never a model. */
export const ChartSpec = z
  .object({
    measure: z.enum(AI_MEASURES),
    by: z.enum(AI_BREAKDOWNS),
    period: ChartPeriod,
    /** Only these stores; absent, every store the person may read it in when it is opened. */
    storeIds: z.array(z.string().uuid()).min(1).max(100).optional(),
    filter: AiFilters.optional(),
  })
  .strict();
export type ChartSpec = z.infer<typeof ChartSpec>;

/** The most charts one person keeps. */
export const AI_CHARTS_MAX = 12;

/** POST /v1/ai/charts: keep a chart, after the person's others. */
export const SaveChartReq = ChartSpec;
export type SaveChartReq = ChartSpec;
export const SaveChartRes = z.object({ id: z.string().uuid() });
export type SaveChartRes = z.infer<typeof SaveChartRes>;

/**
 * GET /v1/ai/charts: the person's saved charts in their order, each counted now. `result` is null
 * when the person may no longer read that figure in any of its stores.
 */
export const ChartsRes = z.object({
  today: zStoreDay,
  charts: z.array(
    z.object({ id: z.string().uuid(), spec: ChartSpec, result: MeasureRes.nullable() }),
  ),
});
export type ChartsRes = z.infer<typeof ChartsRes>;

// ============ POST /v1/ai/overview ============
/** Beranda's period switch: today, this week from Monday, or this month, each up to today. */
export const OVERVIEW_PERIODS = ['today', 'week', 'month'] as const;
export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number];

/** Beranda's built-in cards, in the order they are shown. */
export const OVERVIEW_CARDS = [
  'payments',
  'open',
  'received',
  'cash',
  'costs',
  'used',
  'owed',
  'gudang',
  'profit',
] as const;
export type OverviewCardId = (typeof OVERVIEW_CARDS)[number];

/** POST /v1/ai/overview: every Beranda card for a period, in one store or every one. */
export const OverviewReq = z
  .object({
    period: z.enum(OVERVIEW_PERIODS),
    /** Only this store; absent, every store the person may read each card in. */
    storeId: z.string().uuid().optional(),
  })
  .strict();
export type OverviewReq = z.infer<typeof OverviewReq>;

/**
 * One card: its figure over the period, the same figure over the period before (the same weekday
 * last week, last week or last month up to the same day) where comparing says something, and a
 * second figure beside it (servisan handed back beside those taken in, what is overdue beside what
 * is owed).
 */
export const OverviewCard = z.object({
  id: z.enum(OVERVIEW_CARDS),
  current: MeasureRes,
  previous: MeasureRes.nullable(),
  aside: MeasureRes.nullable(),
  /**
   * For an aside listed by item over several stores: the stores it is counted in, so the card can
   * say where to act on it. Absent for one store and for every other aside.
   */
  asideStoreIds: z.array(z.string()).optional(),
});
export type OverviewCard = z.infer<typeof OverviewCard>;

/** The cards the person may read, each counted now; a card they may not read is left out. */
export const OverviewRes = z.object({
  today: zStoreDay,
  from: zStoreDay,
  to: zStoreDay,
  /** The store the asking device belongs to: cards for it alone open its lists there. */
  deviceStoreId: z.string().nullable(),
  cards: z.array(OverviewCard),
});
export type OverviewRes = z.infer<typeof OverviewRes>;
