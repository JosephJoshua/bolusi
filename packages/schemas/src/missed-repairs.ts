// Servisan staff did not record (product-scope.md, "Servisan staff did not record"): what the page
// behind the counter sign's QR sends (GET/POST /v1/public/report/:code), and what the main owner
// reads (/v1/missed-repairs). Defined once for the server, the web page and both apps.
import { z } from 'zod';

import { MAX_BOOKING_DEVICE } from './booking-page.js';
import { zMsEpoch, zRequestKey, zUuid } from './primitives.js';

export const MAX_REPORT_PROBLEM = 200;
export const MAX_REPORT_PAID = 100_000_000;
/** The longest side the page cuts a photo to. */
export const REPORT_PHOTO_EDGE = 1280;
/** The largest side the server takes. */
export const REPORT_PHOTO_EDGE_MAX = 2048;
export const REPORT_PHOTO_BYTES_MAX = 500_000;

/** When the customer brought the phone, as closely as they need to remember. */
export const REPORT_WHEN = ['today', 'yesterday', 'thisWeek', 'longer'] as const;
export type ReportWhen = (typeof REPORT_WHEN)[number];

export const zPublicReportPage = z.object({
  store: z.object({ name: z.string(), address: z.string() }),
});
export type PublicReportPage = z.infer<typeof zPublicReportPage>;

/** One line as typed, without control characters. */
const zLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}+$/u);

/** "Kirim laporan": a repair the customer was given no slip for. */
export const zPublicReport = z
  .object({
    device: zLine(MAX_BOOKING_DEVICE),
    problem: zLine(MAX_REPORT_PROBLEM),
    when: z.enum(REPORT_WHEN),
    /** Whole rupiah; null when they do not remember. */
    paid: z.number().int().min(0).max(MAX_REPORT_PAID).nullable(),
    phone: zLine(40),
    /** A JPEG as base64. */
    photo: z
      .base64()
      .max(Math.ceil(REPORT_PHOTO_BYTES_MAX / 3) * 4)
      .nullable(),
    /** Sent again after a lost answer, it is still the one report. */
    key: zRequestKey,
  })
  .strict();
export type PublicReport = z.infer<typeof zPublicReport>;

/** Why a report was not taken, in `details.reason` of a 409. */
export const REPORT_REFUSALS = ['phoneInvalid', 'photoInvalid', 'alreadySent', 'busy'] as const;
export type ReportRefusal = (typeof REPORT_REFUSALS)[number];

/** What the main owner found out: it happened, or nothing shows that it did. */
export const MISSED_REPAIR_VERDICTS = ['true', 'unproven'] as const;
export type MissedRepairVerdict = (typeof MISSED_REPAIR_VERDICTS)[number];

const zDecision = z.object({
  verdict: z.enum(MISSED_REPAIR_VERDICTS),
  /** Null when that person's name is gone. */
  by: z.string().nullable(),
  at: zMsEpoch,
});

/** A recorded servisan that may be the one a customer reported. */
const zLikelyServisan = z.object({
  id: zUuid,
  number: z.string(),
  customer: z.string(),
  device: z.string(),
  createdAt: zMsEpoch,
  /** Its customer has the number the report came from. */
  sameNumber: z.boolean(),
});
export type LikelyServisan = z.infer<typeof zLikelyServisan>;

const zItem = z.object({
  id: zUuid,
  storeId: zUuid,
  storeName: z.string(),
  at: zMsEpoch,
  hasPhoto: z.boolean(),
  /** Null while it waits. */
  decision: zDecision.nullable(),
});

/** Sent by a customer from the sign's page. */
export const zCustomerReport = zItem.extend({
  kind: z.literal('report'),
  phone: z.string(),
  device: z.string(),
  problem: z.string(),
  when: z.enum(REPORT_WHEN),
  paid: z.number().int().nullable(),
  /** Best match first; empty when the store recorded nothing that could be it. */
  servisan: z.array(zLikelyServisan),
});
export type CustomerReport = z.infer<typeof zCustomerReport>;

/** A phone without a slip, found in Cek HP. */
export const zUnlistedPhone = zItem.extend({
  kind: z.literal('phone'),
  what: z.string().nullable(),
  foundBy: z.string().nullable(),
});
export type UnlistedPhone = z.infer<typeof zUnlistedPhone>;

export const zMissedRepairItem = z.discriminatedUnion('kind', [zCustomerReport, zUnlistedPhone]);
export type MissedRepairItem = z.infer<typeof zMissedRepairItem>;

export const zFewerServisan = z.object({
  storeId: zUuid,
  storeName: z.string(),
  /** Servisan of the last 7 full days, and of the average week of the 8 before. */
  count: z.number().int(),
  usual: z.number().int(),
  /** When the store's devices last reported, when that is long ago: the rest may be on its way. */
  behindSince: zMsEpoch.nullable(),
});
export type FewerServisan = z.infer<typeof zFewerServisan>;

export const zMissedRepairs = z.object({
  fewer: z.array(zFewerServisan),
  items: z.array(zMissedRepairItem),
  /** Open shops a sign can be printed for. */
  stores: z.array(
    z.object({
      id: zUuid,
      name: z.string(),
      /** What the store prints on its slips. */
      printedName: z.string(),
      address: z.string(),
    }),
  ),
});
export type MissedRepairs = z.infer<typeof zMissedRepairs>;

/** Null takes the answer back. */
export const zMissedRepairDecisionRequest = z
  .object({ verdict: z.enum(MISSED_REPAIR_VERDICTS).nullable() })
  .strict();

export const zMissedRepairPhoto = z.object({ jpeg: z.base64() });
export type MissedRepairPhoto = z.infer<typeof zMissedRepairPhoto>;

/** The code on a store's sign: made the first time, and made anew with `replace`. */
export const zReportLinkRequest = z.object({ replace: z.boolean() }).strict();
export const zReportLink = z.object({ code: z.string() });
export type ReportLink = z.infer<typeof zReportLink>;
