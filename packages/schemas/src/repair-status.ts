// What a customer's status page receives for a servisan (GET /v1/public/status/:code). Defined once
// for the server, which builds it from its records, and the web page, which shows it. Only what the
// customer already knows or is owed: no names of staff, no photos, no unlock code, no notes as
// the staff wrote them.
import { z } from 'zod';

export const REPAIR_STATUS_STEPS = [
  'received',
  'in_repair',
  'waiting_for_parts',
  'repaired',
  'cancelled',
  /** The technician could not repair it: it goes back as it came. */
  'unrepairable',
  'returned',
  'released',
  'lost',
] as const;
export const zRepairStatusStep = z.enum(REPAIR_STATUS_STEPS);
export type RepairStatusStep = z.infer<typeof zRepairStatusStep>;

/** Why a technician could not repair a phone; what they wrote beside `other` stays in the store. */
export const zUnrepairableReason = z.enum(['board', 'water', 'noPart', 'accountLocked', 'other']);

const zMs = z.number().int().nonnegative();
const zIdr = z.number().int();

export const zPublicRepairStatus = z
  .object({
    store: z
      .object({
        name: z.string(),
        address: z.string(),
        phone: z.string(),
      })
      .strict(),
    ticketNumber: z.string(),
    /** Brand and model, e.g. "Samsung Galaxy A15". */
    device: z.string(),
    /** Where the servisan is now. */
    status: zRepairStatusStep,
    /** Each change of step, oldest first; a reopened repair shows its steps again. */
    steps: z.array(z.object({ step: zRepairStatusStep, at: zMs }).strict()),
    /** Why it could not be repaired; null or absent for any other end. */
    unrepairableReason: zUnrepairableReason.nullable().optional(),
    /** It is a warranty claim on an earlier servisan. */
    warrantyClaim: z.boolean().optional(),
    /** The customer should contact the store before coming for the phone; the store says why. */
    contactFirst: z.boolean().optional(),
    /** The status page of the warranty claim that has the phone in the store now; null for none. */
    claimCode: z.string().nullable().optional(),
    estimatedReadyAt: zMs.nullable(),
    money: z
      .object({
        /** The bill: the agreed price, or the cancellation fee of a cancelled servisan. */
        total: zIdr,
        /** Paid so far (DP and later payments, less refunds). */
        paid: zIdr,
      })
      .strict(),
    /**
     * Price changes the store is waiting for the customer to agree to. `customerAnswers`: the
     * customer may agree or decline it here (a rise on an open servisan that is no warranty claim);
     * anything else the store settles with them.
     */
    pendingPrices: z.array(
      z
        .object({
          lineId: z.string(),
          description: z.string(),
          amount: zIdr,
          customerAnswers: z.boolean(),
          /** The offer it is one of, when the customer picks one of a few; null or absent for none. */
          choice: z.string().nullable().optional(),
        })
        .strict(),
    ),
    /**
     * The repair types and their warranty days, as the servisan recorded them, with the part grade
     * the customer agreed to (null or absent: none).
     */
    repairTypes: z.array(
      z
        .object({
          item: z.string(),
          label: z.string().nullable(),
          warrantyDays: z.number().int(),
          grade: z
            .object({ item: z.string(), label: z.string().nullable() })
            .strict()
            .nullable()
            .optional(),
        })
        .strict(),
    ),
    /**
     * What the technician noted, in a few plain sentences written for the customer (docs/ai.md,
     * "Status page explanation"); absent when there is no note to explain or none was written.
     */
    explanation: z.string().optional(),
    /** When the phone went home (the warranty counts from here); null while it is in the store. */
    returnedAt: zMs.nullable(),
    /** When the store last changed anything on it, as far as the server has heard. */
    updatedAt: zMs,
  })
  .strict();
export type PublicRepairStatus = z.infer<typeof zPublicRepairStatus>;

/** The customer's answer to a price change on their status page (POST .../prices/:lineId). */
export const zPublicPriceAnswer = z.object({ answer: z.enum(['agree', 'decline']) }).strict();

/** A status page stays up this long after the warranty (or the pickup, without one) ends. */
export const STATUS_PAGE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
