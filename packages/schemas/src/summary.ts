// The evening summary (docs/ai.md, "Evening summary"): a store day's figures beside the usual day,
// what the nightly AI look found, and on Sundays what the weekly check did.
import { z } from 'zod';

import { AI_SUMMARY_CHECKS, AI_SUMMARY_MEASURES, MeasureRes, zStoreDay } from './ai.js';
import { AskSource } from './ask-sources.js';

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

// ============ The weekly check ============
/** One thing the main owner may want to check, with the records it was found in. */
export const WeekFinding = z.object({
  id: z.string().uuid(),
  /** The store it is about; null when it is about several. */
  storeId: z.string().uuid().nullable(),
  /** What stood out, in a few words: "31 servisan dibatalkan, biasanya 7". */
  title: z.string(),
  text: z.string(),
  sources: z.array(AskSource).min(1),
  verdict: z.enum(AI_FINDING_VERDICTS).nullable(),
});
export type WeekFinding = z.infer<typeof WeekFinding>;

/** What stood out in a store week (docs/ai.md, "Weekly check"), the most important first. */
export const WeekCheck = z.object({
  from: zStoreDay,
  to: zStoreDay,
  findings: z.array(WeekFinding),
  /** How many more things stood out that were not looked into to the end. */
  unchecked: z.number().int().nonnegative(),
});
export type WeekCheck = z.infer<typeof WeekCheck>;

export const SummaryRes = z.object({
  day: zStoreDay,
  /** What the nightly AI look found that the person may read; absent before it ran. */
  findings: z.array(SummaryFinding).optional(),
  /** The weekly check, with the summary of the Sunday it ends on; for the main owner only. */
  week: WeekCheck.optional(),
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
