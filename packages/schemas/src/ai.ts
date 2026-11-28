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
  stores: z.array(zSpend.extend({ storeId: z.string().uuid() })),
  features: z.array(zSpend.extend({ feature: z.enum(AI_FEATURES) })).optional(),
  users: z.array(zSpend.extend({ userId: z.string().uuid() })).optional(),
});
export type AiUsageRes = z.infer<typeof AiUsageRes>;
