// The AI gateway's owner endpoints (docs/ai.md): monthly Rupiah limits and what was spent.
import { z } from 'zod';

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
  })
  .strict();
export type NotaReading = z.infer<typeof NotaReading>;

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
