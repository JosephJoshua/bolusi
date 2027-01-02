// The `repair` op registry: payload schemas, reversal notes, appliers and conflict keys.
//
// All ops are store-scoped (the default). Payloads are strict and carry no floats; money is
// integer IDR. Photos travel as whole signed `mediaRef`s so a pulled ticket can verify the bytes
// it downloads (same reasoning as notes v3).
import { z } from 'zod';

import type { OperationDeclaration } from '@bolusi/core';
import {
  addStoreDays,
  zClosedDays,
  zMediaRef,
  zMoneyIdr,
  zMsEpoch,
  zStoreWeek,
  zUuid,
  zUuidV7,
  zVideoRef,
} from '@bolusi/schemas';

import {
  intakeOptionsChangedApplier,
  storeIntakeOptionsChangedApplier,
  storeCancelFeesChangedApplier,
  storeUncollectedDaysChangedApplier,
  storeLateDaysChangedApplier,
  storeSkillsChangedApplier,
  customerWaitingSetApplier,
  noteAddedApplier,
  customerCalledApplier,
  otherPhoneSetApplier,
  risksAgreedApplier,
  shopDamageSetApplier,
  readyByChangedApplier,
  messageFailedApplier,
  messagesAgreedSetApplier,
  priceChangeAskedApplier,
  priceChoicesOfferedApplier,
  storeMessagesChangedApplier,
  bookingArrivedApplier,
  bookingRequestedApplier,
  bookingProposedApplier,
  bookingConfirmedApplier,
  bookingPartSetApplier,
  bookingLinkSetApplier,
  storeClosureAddedApplier,
  storeClosureCancelledApplier,
  storeHoursChangedApplier,
  bookingCancelledApplier,
  bookingChangedApplier,
  bookingMadeApplier,
  bookingRemindedApplier,
  priceRemovedApplier,
  priceSavedApplier,
  priceMarginSetApplier,
  priceCostKeptApplier,
  pricePartSetApplier,
  storePricesSetApplier,
  storeRemindersChangedApplier,
  customerRemindedApplier,
  customerDetailsCorrectedApplier,
  customerJoinedApplier,
  customerRegisteredApplier,
  customerNotedApplier,
  customerSeparatedApplier,
  deviceReturnedApplier,
  cancelFeeChangedApplier,
  handoverReversedApplier,
  deviceReleasedApplier,
  deviceCameBackApplier,
  outsidePricedApplier,
  deviceLostApplier,
  deviceSentOutApplier,
  ticketReopenedApplier,
  changeRevertedApplier,
  ticketDetailsCorrectedApplier,
  downPaymentChangedApplier,
  markedRepairedApplier,
  quoteChangedApplier,
  quoteCorrectedApplier,
  quoteChangeProposedApplier,
  quoteProposalDeclinedApplier,
  slipPrintedApplier,
  partGradesCheckedApplier,
  claimReasonChangedApplier,
  statusLinkMadeApplier,
  phonesCheckedApplier,
  unlistedPhoneFoundApplier,
  storePrintSettingsChangedApplier,
  technicianAssignedApplier,
  ticketCancelledApplier,
  ticketClaimedApplier,
  ticketOpenedApplier,
  ticketRepairTypesChangedApplier,
  workPausedApplier,
  workPhotosAddedApplier,
  workStartedApplier,
  unrepairableMarkedApplier,
} from './applier.js';
import { zAgreedRisks } from './agreed-risks.js';
import { zShopDamage } from './shop-damage.js';
import {
  CHECKLIST_STATES,
  HANDOVER_CHECK_KINDS,
  HANDOVER_PHOTO_SLOTS,
  MAX_LINE_AMOUNT,
  MAX_PICKUP_REMINDERS,
  MAX_REVIEW_DAYS,
  MAX_REVIEW_LINK,
  MAX_ASKED_LINES,
  PRICE_CHOICES_MAX,
  PRICE_CHOICES_MIN,
  MESSAGE_ABOUT,
  MAX_LATE_DAYS,
  MAX_MESSAGE_LIMIT,
  MESSAGE_FAILURES,
  MIN_MESSAGE_LIMIT,
  MAX_UNCOLLECTED_DAYS,
  MIN_UNCOLLECTED_DAYS,
  QUOTE_LINE_KINDS,
  CUSTOMER_NOTE_MAX,
  REPAIR_CONFLICT_KEY,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_INTAKE_OPTIONS_ENTITY,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_PRICE_ENTITY,
  REPAIR_STORE_CANCEL_FEES_ENTITY,
  REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
  REPAIR_STORE_PRICES_ENTITY,
  REPAIR_PRICE_MARGIN_ENTITY,
  REPAIR_PRICE_COST_ENTITY,
  REPAIR_STORE_PRINT_SETTINGS_ENTITY,
  REPAIR_STORE_REMINDERS_ENTITY,
  REPAIR_STORE_UNCOLLECTED_ENTITY,
  REPAIR_STORE_LATE_ENTITY,
  REPAIR_STORE_CLOSURE_ENTITY,
  REPAIR_STORE_JOB_ENTITY,
  REPAIR_STORE_HOURS_ENTITY,
  REPAIR_STORE_MESSAGES_ENTITY,
  REPAIR_STORE_SKILLS_ENTITY,
  REPAIR_BOOKING_ENTITY,
  REPAIR_BOOKING_LINK_ENTITY,
  REPAIR_PHONE_CHECK_ENTITY,
  REPAIR_UNLISTED_PHONE_ENTITY,
  MAX_CHECKED_PHONES,
  MAX_UNLISTED_WHAT,
  MAX_RECEIPT_NOTE,
  REPAIR_TICKET_ENTITY,
  SLIP_KINDS,
  WORK_PHOTO_STAGES,
  WORK_PHOTOS_MAX,
  CANCEL_KINDS,
  UNREPAIRABLE_REASONS,
} from './constants.js';
import { LINK_CODE_PATTERN, LINK_NONCE_PATTERN } from '../shared/link-code.js';
import { isBookingHour } from './booking-machine.js';
import { MAX_CLOSED_DAYS, MAX_CLOSED_NOTE } from './store-hours.js';
import {
  INTAKE_OPTION_LISTS,
  MAX_LABEL,
  MAX_OPTIONS,
  MAX_WARRANTY_DAYS,
} from './intake-options.js';
import {
  customerDetailsCorrectedRule,
  customerEditedRule,
  customerJoinedRule,
  customerRegisteredRule,
  customerNotedRule,
  customerSeparatedRule,
  deviceReturnedRule,
  cancelFeeChangedRule,
  handoverReversedRule,
  deviceReleasedRule,
  deviceCameBackRule,
  outsidePricedRule,
  deviceLostRule,
  deviceSentOutRule,
  ticketReopenedRule,
  changeRevertedRule,
  ticketDetailsCorrectedRule,
  downPaymentCorrectedRule,
  downPaymentReceivedRule,
  intakeOptionsChangedRule,
  markedRepairedRule,
  ownStoreSettingRule,
  customerWaitingSetRule,
  noteAddedRule,
  otherPhoneSetRule,
  risksAgreedRule,
  shopDamageSetRule,
  readyByChangedRule,
  messageFailedRule,
  messagesAgreedSetRule,
  priceChangeAskedRule,
  priceChoicesOfferedRule,
  bookingArrivedRule,
  bookingCancelledRule,
  storeClosureCancelledRule,
  storeJobClosedRule,
  storeJobReturnedRule,
  storeJobSentRule,
  storeJobTakenRule,
  storeJobWithdrawnRule,
  bookingRequestedRule,
  bookingAnsweredRule,
  bookingPartSetRule,
  bookingLinkSetRule,
  bookingChangedRule,
  bookingMadeRule,
  bookingStepRule,
  priceRemovedRule,
  priceSavedRule,
  pickupRemindedRule,
  reviewAskedRule,
  followUpSentRule,
  quoteChangedRule,
  quoteCorrectedRule,
  quoteChangeProposedRule,
  quoteProposalDeclinedRule,
  slipPrintedRule,
  partGradesCheckedRule,
  claimReasonChangedRule,
  statusLinkMadeRule,
  storePricesSetRule,
  priceMarginSetRule,
  priceCostKeptRule,
  pricePartSetRule,
  phonesCheckedRule,
  unlistedPhoneFoundRule,
  technicianAssignedRule,
  ticketCancelledRule,
  ticketClaimedRule,
  ticketOpenedRule,
  ticketRepairTypesChangedRule,
  workPausedRule,
  workPhotosAddedRule,
  workStartedRule,
  unrepairableMarkedRule,
} from './rules.js';
import type { RepairDatabase } from './schema.js';
import {
  storeJobClosedApplier,
  storeJobReturnedApplier,
  storeJobSentApplier,
  storeJobTakenApplier,
  storeJobWithdrawnApplier,
} from './store-jobs.js';
import { INVENTORY_PERMISSION, MAX_PART_FITS } from '../inventory/constants.js';
import { MAX_PART_NAME, zPartFit } from '../inventory/operations.js';
import { zClaimReason } from './claim-reason.js';
import { STATUS_CODE_PATTERN, STATUS_NONCE_PATTERN } from './status-link.js';

const MAX_TEXT = 2000;
const zName = z.string().trim().min(1).max(200);
const zShortText = z.string().max(200);
const zLongText = z.string().max(MAX_TEXT);
/** A plausible money bound: 1 trillion IDR either way. */
const zAmount = zMoneyIdr.min(-1_000_000_000_000).max(1_000_000_000_000);

export const zChecklistItem = z
  .object({
    item: z.string().min(1).max(100),
    state: z.enum(CHECKLIST_STATES),
    note: zShortText,
  })
  .strict();

/**
 * An intake option's id: a built-in key ("screen") or a generated id. No `:`, so an intake photo
 * angle can never be read as a work photo slot (`before:<mediaId>`), and never a handover slot.
 */
export const zOptionId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .refine((id) => !(HANDOVER_PHOTO_SLOTS as readonly string[]).includes(id), {
    message: 'reserved for handover photos',
  });

/** The name an option showed at intake; null for a built-in shown under its app name. */
const zRecordedLabel = z.string().trim().min(1).max(MAX_LABEL).nullable();

export const zChecklistItemV2 = z
  .object({
    item: zOptionId,
    label: zRecordedLabel,
    state: z.enum(CHECKLIST_STATES),
    note: zShortText,
  })
  .strict();

export const zRecordedOption = z.object({ item: zOptionId, label: zRecordedLabel }).strict();

const zWarrantyDays = z.number().int().min(0).max(MAX_WARRANTY_DAYS);

/** The most repair types one servisan records. */
export const MAX_TICKET_REPAIR_TYPES = 10;

/**
 * A repair type as a servisan recorded it: its name and its terms then, so a later change to the
 * owner's list never changes the warranty a customer was given.
 */
export const zRecordedRepairTypeV1 = zRecordedOption
  .extend({ warrantyDays: zWarrantyDays, needsVideo: z.boolean() })
  .strict();

/** From grades on: the part grade the customer agreed to, as it was named (null: none asked). */
export const zRecordedRepairType = zRecordedRepairTypeV1
  .extend({ grade: zRecordedOption.nullable() })
  .strict();

const recordedTypes = <T extends z.ZodType<{ item: string }>>(type: T) =>
  z
    .array(type)
    .max(MAX_TICKET_REPAIR_TYPES)
    .refine((types) => new Set(types.map((t) => t.item)).size === types.length, {
      message: 'a repair type is listed twice',
    });

export const zRecordedRepairTypesV1 = recordedTypes(zRecordedRepairTypeV1);
export const zRecordedRepairTypes = recordedTypes(zRecordedRepairType);

export const zIntakePhoto = z
  .object({ slot: zOptionId, label: zRecordedLabel, ref: zMediaRef })
  .strict();

/** Intake photos as taken, one per angle; at least one, so every ticket has evidence. */
export const zIntakePhotosV2 = z
  .array(zIntakePhoto)
  .min(1)
  .max(MAX_OPTIONS)
  .refine((photos) => new Set(photos.map((p) => p.slot)).size === photos.length, {
    message: 'one photo per angle',
  });

export const zQuoteLineDraft = z
  .object({
    lineId: zUuidV7,
    kind: z.enum(QUOTE_LINE_KINDS),
    description: z.string().trim().min(1).max(200),
    amount: zAmount,
  })
  .strict();

export const zDevice = z
  .object({
    brand: z.string().trim().min(1).max(100),
    model: z.string().trim().min(1).max(100),
    color: zShortText,
    imei: z.string().max(40).nullable(),
    passcode: z.string().max(200).nullable(),
  })
  .strict();

export const zIntakePhotos = z
  .object({
    front: zMediaRef,
    back: zMediaRef,
    left: zMediaRef,
    right: zMediaRef,
    top: zMediaRef,
    bottom: zMediaRef,
  })
  .strict();

/** Where customers are added and corrected: every store that serves them, servisan or sale. */
const CUSTOMER_PLACES = ['store', 'warehouse'] as const;

export const customerRegisteredPayload = z
  .object({ name: zName, phone: z.string().max(40).nullable() })
  .strict();

/** v1: name and number together, whichever was corrected. */
export const customerDetailsCorrectedPayloadV1 = customerRegisteredPayload;
/** v2: only what was corrected, so it undoes nothing another device put right meanwhile. */
export const customerDetailsCorrectedPayload = customerRegisteredPayload
  .partial()
  .refine((change) => change.name !== undefined || change.phone !== undefined, {
    message: 'names what it corrects',
  });
/** The customer is the one recorded twice; `into` is their record that is kept. */
export const customerJoinedPayload = z.object({ into: zUuid }).strict();
export const customerSeparatedPayload = z.object({}).strict();
/** The whole note on a customer as it reads from now on; empty takes it away. */
export const customerNotedPayload = z
  .object({ note: z.string().trim().max(CUSTOMER_NOTE_MAX) })
  .strict();

/** `repair.ticket_opened` v1, before intake lists were editable: six fixed photos, keys only. */
export const ticketOpenedPayloadV1 = z
  .object({
    ticketNumber: z.string().min(1).max(40),
    customerId: zUuid,
    device: zDevice,
    complaint: z.string().trim().min(1).max(MAX_TEXT),
    intakeNotes: zLongText,
    checklist: z.array(zChecklistItem).max(100),
    peripherals: z.array(z.string().min(1).max(100)).max(50),
    estimatedReadyAt: zMsEpoch.nullable(),
    quoteLines: z.array(zQuoteLineDraft).min(1).max(100),
    photos: zIntakePhotos,
  })
  .strict();

/**
 * `repair.ticket_opened` v2: checks, accessories and photos carry the label the counter saw, and
 * the photos are whichever angles the store asked for, in order.
 */
export const ticketOpenedPayloadV2 = ticketOpenedPayloadV1
  .extend({
    checklist: z.array(zChecklistItemV2).max(100),
    peripherals: z.array(zRecordedOption).max(50),
    photos: zIntakePhotosV2,
  })
  .strict();

/**
 * `repair.ticket_opened` v3: the repair types picked at intake, with their terms (may be none), and
 * the servisan this one is a warranty claim on (null for an ordinary one).
 */
export const ticketOpenedPayloadV3 = ticketOpenedPayloadV2
  .extend({ repairTypes: zRecordedRepairTypesV1, claimOf: zUuid.nullable() })
  .strict();

/**
 * `repair.ticket_opened` v4: the ownership video, when a repair type asks for one (null when none
 * does). The customer is at the counter, so it is taken with the intake.
 */
export const ticketOpenedPayloadV4 = ticketOpenedPayloadV3
  .extend({ ownershipVideo: zVideoRef.nullable() })
  .strict();

/** `repair.ticket_opened` v5: each repair type names the part grade the customer agreed to. */
export const ticketOpenedPayloadV5 = ticketOpenedPayloadV4
  .extend({ repairTypes: zRecordedRepairTypes })
  .strict();

/**
 * `repair.ticket_opened` v6: a line names the item of Barang it sells, on "Beli + pasang sparepart";
 * null for any other line.
 */
export const ticketOpenedPayload = ticketOpenedPayloadV5
  .extend({
    quoteLines: z
      .array(zQuoteLineDraft.extend({ itemId: zUuid.nullable() }).strict())
      .min(1)
      .max(100),
  })
  .strict();

/** v1, before grades. */
export const ticketRepairTypesChangedPayloadV1 = z
  .object({ repairTypes: zRecordedRepairTypesV1 })
  .strict();

/**
 * The repair types of an open servisan, replacing the previous ones (after the diagnosis). v2: each
 * names its part grade.
 */
export const ticketRepairTypesChangedPayload = z
  .object({ repairTypes: zRecordedRepairTypes })
  .strict();

/** The lists before repair types joined them (v1 of both list ops). */
const V1_LISTS = ['checks', 'accessories', 'photoAngles', 'brands', 'readyBy'] as const;
/** The lists before the handover checks joined them (v2 of both list ops). */
const V2_LISTS = [...V1_LISTS, 'repairTypes'] as const;
/** The lists before the part grades joined them (v3 of both list ops). */
const V3_LISTS = [...V2_LISTS, 'handoverChecks'] as const;

export const intakeOptionsChangedPayloadV1 = z
  .object({
    list: z.enum(V1_LISTS),
    items: z.array(z.object({ id: zOptionId, label: zRecordedLabel }).strict()).max(MAX_OPTIONS),
  })
  .strict();

const zListItemV3 = z
  .object({
    id: zOptionId,
    label: zRecordedLabel,
    warrantyDays: zWarrantyDays.optional(),
    needsVideo: z.boolean().optional(),
  })
  .strict();

export const intakeOptionsChangedPayloadV3 = z
  .object({ list: z.enum(V3_LISTS), items: z.array(zListItemV3).max(MAX_OPTIONS) })
  .strict();

const zListItems = z
  .array(
    zListItemV3
      .extend({
        grades: z
          .array(z.object({ id: zOptionId, warrantyDays: zWarrantyDays }).strict())
          .max(MAX_OPTIONS)
          .optional(),
      })
      .strict(),
  )
  .max(MAX_OPTIONS);

export const intakeOptionsChangedPayloadV4 = z
  .object({ list: z.enum(INTAKE_OPTION_LISTS), items: zListItems })
  .strict();

/**
 * The whole of one franchise list. v1 to v4 replace the previous one. v2: repair types, whose items
 * carry their warranty and whether they need an ownership video. v3: handover checks. v4: part
 * grades, and the grades each repair type offers with their warranty. v5: the list it was changed
 * from too (`before`), so a list saved on two PCs that had not synced keeps what each of them did.
 */
export const intakeOptionsChangedPayload = intakeOptionsChangedPayloadV4
  .extend({ before: zListItems })
  .strict();

export const storeIntakeOptionsChangedPayloadV1 = z
  .object({ list: z.enum(V1_LISTS), hidden: z.array(zOptionId).max(MAX_OPTIONS) })
  .strict();

export const storeIntakeOptionsChangedPayloadV2 = z
  .object({ list: z.enum(V2_LISTS), hidden: z.array(zOptionId).max(MAX_OPTIONS) })
  .strict();

export const storeIntakeOptionsChangedPayloadV3 = z
  .object({ list: z.enum(V3_LISTS), hidden: z.array(zOptionId).max(MAX_OPTIONS) })
  .strict();

export const storeIntakeOptionsChangedPayloadV4 = z
  .object({
    list: z.enum(INTAKE_OPTION_LISTS),
    hidden: z.array(zOptionId).max(MAX_OPTIONS),
  })
  .strict();

/**
 * The whole set of one list's items a store hides. v1 to v4 replace the previous set. v2: repair
 * types; v3: handover checks; v4: part grades; v5: the set it was changed from too (`before`). That
 * one may name items the owner has taken off the list since, so it is not held to a list's length.
 */
export const storeIntakeOptionsChangedPayload = storeIntakeOptionsChangedPayloadV4
  .extend({ before: z.array(zOptionId) })
  .strict();

export const intakeOptionsChangedPayloadV2 = intakeOptionsChangedPayloadV3
  .extend({ list: z.enum(V2_LISTS) })
  .strict();

const emptyPayload = z.object({}).strict();
/**
 * `repair.ticket_claimed` v2 names whom the servisan is taken from (null: nobody held it), so a
 * claim made offline never takes a servisan someone else took in the meantime.
 */
export const ticketClaimedPayload = z.object({ from: zUuid.nullable() }).strict();
export const technicianAssignedPayload = z.object({ technicianId: zUuid }).strict();
export const notePayload = z.object({ note: zLongText }).strict();

/** A part from the store's Barang, by id and the name it showed when it was picked. */
const zNeededPart = z
  .object({ itemId: z.string().min(1), name: z.string().trim().min(1).max(MAX_PART_NAME) })
  .strict();

/** Selesai, v3: a warranty claim also says why the phone came back; null on any other servisan. */
export const markedRepairedPayload = notePayload
  .extend({ claimReason: zClaimReason.nullable() })
  .strict();

export const claimReasonChangedPayload = z.object({ claimReason: zClaimReason }).strict();

/**
 * `repair.work_paused` v2: what is awaited, and optionally the part from the store's Barang, by id
 * and the name it showed, so its technician is told when it comes in (owner decision 2026-12-09).
 */
export const workPausedPayload = notePayload.extend({ part: zNeededPart.optional() }).strict();
/** A fee a customer can owe: integer IDR, never negative. */
const zFee = zMoneyIdr.min(0).max(MAX_LINE_AMOUNT);

/** `repair.ticket_cancelled` v1, before cancellation fees: nothing was charged. */
export const ticketCancelledPayloadV1 = z
  .object({ reason: z.string().trim().min(1).max(MAX_TEXT) })
  .strict();

/**
 * `repair.ticket_cancelled` v2: what the customer pays, and the store's fee in force then, so an
 * owner can see where the person cancelling charged something else.
 */
export const ticketCancelledPayload = ticketCancelledPayloadV1
  .extend({ fee: zFee, standardFee: zFee })
  .strict();

/** Why it cannot be repaired, in the technician's words too when no reason fits, and what it costs. */
export const unrepairableMarkedPayload = z
  .object({
    reason: z.enum(UNREPAIRABLE_REASONS),
    note: z.string().trim().max(MAX_TEXT),
    fee: zFee,
  })
  .strict()
  .refine((payload) => payload.reason !== 'other' || payload.note !== '', {
    path: ['note'],
    message: 'says why',
  });

/** `repair.store_cancel_fees_changed` v1: no fee for a phone that could not be repaired. */
export const storeCancelFeesChangedPayloadV1 = z
  .object({ beforeWork: zFee, afterWork: zFee })
  .strict();

/** All of a store's cancellation fees, replacing the previous ones. */
export const storeCancelFeesChangedPayload = storeCancelFeesChangedPayloadV1
  .extend({ unrepairable: zFee })
  .strict();

/** After how many days a ready phone still in the store is flagged, replacing the previous number. */
export const storeUncollectedDaysChangedPayload = z
  .object({ days: z.number().int().min(MIN_UNCOLLECTED_DAYS).max(MAX_UNCOLLECTED_DAYS) })
  .strict();

/** After how many days unfinished work in this store is late, replacing the previous number. */
export const storeLateDaysChangedPayload = z
  .object({ days: z.number().int().min(1).max(MAX_LATE_DAYS) })
  .strict();

/** When the store is open each weekday, replacing the previous hours. */
export const storeHoursChangedPayload = z.object({ week: zStoreWeek }).strict();

/** Dates the store is closed, both included, and why. */
export const storeClosureAddedPayload = zClosedDays
  .extend({ note: z.string().trim().min(1).max(MAX_CLOSED_NOTE).nullable() })
  .refine(
    ({ fromDay, toDay }) => fromDay <= toDay && toDay < addStoreDays(fromDay, MAX_CLOSED_DAYS),
    {
      message: 'ends before it starts, or lasts too long',
    },
  );

/** The most technicians one store's skill list names; far above any store's staff. */
export const MAX_SKILLED_TECHNICIANS = 100;

/**
 * Which repair types each technician of the store takes, replacing the previous list. A technician
 * the list leaves out takes every repair, so a store that never sets it loses nothing.
 */
export const storeSkillsChangedPayload = z
  .object({
    technicians: z
      .array(
        z
          .object({
            userId: zUuid,
            repairTypes: z
              .array(zOptionId)
              .min(1)
              .max(MAX_OPTIONS)
              .refine((ids) => new Set(ids).size === ids.length, {
                message: 'a repair type is named twice',
              }),
          })
          .strict(),
      )
      .max(MAX_SKILLED_TECHNICIANS)
      .refine((rows) => new Set(rows.map((row) => row.userId)).size === rows.length, {
        message: 'a technician is named twice',
      }),
  })
  .strict();

/** Whether the customer waits in the store for the phone. */
export const customerWaitingSetPayload = z.object({ waiting: z.boolean() }).strict();

/** When the phone is promised now, by the store's clock; null when nobody can say yet. */
export const readyByChangedPayload = z.object({ estimatedReadyAt: zMsEpoch.nullable() }).strict();

/** What the next person should know about a servisan. Staff alone read it. */
export const noteAddedPayload = z.object({ note: z.string().trim().min(1).max(MAX_TEXT) }).strict();

/** A call to the customer: on which number, whether they answered, and a note ('' for none). */
export const customerCalledPayload = z
  .object({
    phone: z.string().trim().min(1).max(40),
    answered: z.boolean(),
    note: z.string().trim().max(MAX_TEXT),
  })
  .strict();

/** A second number for the customer; null takes it away. */
export const otherPhoneSetPayload = z
  .object({ phone: z.string().trim().min(1).max(40).nullable() })
  .strict();

/** What the shop broke while repairing it; null takes what was recorded away. */
export const shopDamageSetPayload = z.object({ damage: zShopDamage.nullable() }).strict();

/** What the customer agrees to now, all of it; empty takes the last answer away. */
export const risksAgreedPayload = z.object({ agreed: zAgreedRisks }).strict();

/** A store's automatic WhatsApp: on or off, and its limit in rupiah a month. */
export const storeMessagesChangedPayload = z
  .object({
    sends: z.boolean(),
    monthlyLimit: z.number().int().min(MIN_MESSAGE_LIMIT).max(MAX_MESSAGE_LIMIT),
  })
  .strict();

/** The customer's yes or no to automatic WhatsApp messages about their servisan. */
export const messagesAgreedSetPayload = z.object({ agreed: z.boolean() }).strict();

/** An automatic message that did not reach the customer, and why. */
/** The price changes a message asked the customer about. */
const zAskedLines = z.array(zUuid).max(MAX_ASKED_LINES);

export const priceChangeAskedPayload = z.object({ lineIds: zAskedLines.min(1) }).strict();

export const messageFailedPayload = z
  .object({
    about: z.enum(MESSAGE_ABOUT),
    reason: z.enum(MESSAGE_FAILURES),
    /** Empty for a message about collecting the phone. */
    lineIds: zAskedLines,
    /** WhatsApp had said the message went out, so the servisan says the customer was told. */
    takesBack: z.boolean(),
  })
  .strict();
export type MessageFailedPayload = z.output<typeof messageFailedPayload>;

/** Who comes, with which phone, for what, and when: `repair.booking_made` and its changes. */
export const bookingDetailsPayload = z
  .object({
    customerName: zName,
    customerPhone: z.string().max(40).nullable(),
    device: zDevice.pick({ brand: true, model: true }).strict(),
    /** The repairs asked for, as the store's list named them; none when it is not known yet. */
    repairTypes: z
      .array(zRecordedOption)
      .max(MAX_TICKET_REPAIR_TYPES)
      .refine((types) => new Set(types.map((type) => type.item)).size === types.length, {
        message: 'a repair type is named twice',
      }),
    problem: z.string().trim().min(1).max(MAX_TEXT),
    at: zMsEpoch.refine(isBookingHour, { message: 'not an hour bookings start at' }),
  })
  .strict();
export type BookingDetailsPayload = z.infer<typeof bookingDetailsPayload>;

/** The time the store agrees to, or asks the customer about. */
export const bookingTimePayload = bookingDetailsPayload.pick({ at: true }).strict();

/** The sparepart a booking's repair needs; null when it needs none. */
export const bookingPartSetPayload = z
  .object({ part: zNeededPart.extend({ itemId: zUuid }).strict().nullable() })
  .strict();

/**
 * The store's booking page made or given a new address (a new nonce and its code), or turned off
 * (both null). The rule checks the code against the nonce (booking-link.ts).
 */
export const bookingLinkSetPayload = z
  .object({
    nonce: z.string().regex(LINK_NONCE_PATTERN).nullable(),
    code: z.string().regex(LINK_CODE_PATTERN).nullable(),
  })
  .strict()
  .refine((payload) => (payload.nonce === null) === (payload.code === null), {
    message: 'a nonce goes with its code',
    path: ['code'],
  });

/** `declines`: "Tolak" on a request, made by someone who saw no answer to it yet. */
export const bookingCancelledPayload = z.object({ declines: z.boolean() }).strict();

/** The servisan a booking became. */
export const bookingArrivedPayload = z.object({ ticketId: zUuid }).strict();

/**
 * When this store reminds customers, replacing the previous settings: the days after a phone was
 * ready when a pickup reminder is due (rising, up to three), and the review ask after pickup, which
 * is off without a link.
 */
export const storeRemindersChangedPayload = z
  .object({
    pickupDays: z
      .array(z.number().int().min(MIN_UNCOLLECTED_DAYS).max(MAX_UNCOLLECTED_DAYS))
      .max(MAX_PICKUP_REMINDERS)
      .refine((days) => days.every((day, i) => i === 0 || day > days[i - 1]!), {
        message: 'reminder days must rise',
      }),
    reviewDays: z.number().int().min(1).max(MAX_REVIEW_DAYS),
    reviewLink: z
      .string()
      .max(MAX_REVIEW_LINK)
      .regex(/^https:\/\/[^\s]+$/)
      .nullable(),
  })
  .strict();

/** A reminder or review ask opened in WhatsApp: the op itself is the record. */
export const customerRemindedPayload = z.object({}).strict();

export const quoteChangeProposedPayload = zQuoteLineDraft
  .extend({ reason: z.string().trim().min(1).max(MAX_TEXT) })
  .strict();

/**
 * A few prices for a servisan that charges nothing yet, of which the customer picks one: each with
 * the repair type it settles, at its part grade (null where the price names none).
 */
export const priceChoicesOfferedPayload = z
  .object({
    choices: z
      .array(
        z
          .object({
            lineId: zUuidV7,
            description: zQuoteLineDraft.shape.description,
            amount: zAmount.positive(),
            repairType: zRecordedRepairType.nullable(),
          })
          .strict(),
      )
      .min(PRICE_CHOICES_MIN)
      .max(PRICE_CHOICES_MAX)
      .refine((choices) => new Set(choices.map((c) => c.lineId)).size === choices.length, {
        message: 'a price is listed twice',
      }),
  })
  .strict();

export const quoteChangedPayloadV1 = zQuoteLineDraft
  .extend({
    reason: z.string().trim().min(1).max(MAX_TEXT),
    customerAgreed: z.boolean(),
    /** True when this applies a proposal (lineId is then the proposal's line). */
    fromProposal: z.boolean(),
  })
  .strict();
/**
 * v2: a price change the customer has not agreed to yet waits, like a proposal, and only counts
 * once agreed. In v1 it counted at once, marked unconfirmed.
 */
export const quoteChangedPayload = quoteChangedPayloadV1.extend({ waitsForCustomer: z.boolean() });

/**
 * A price line put right: `was` is what it counted at when it was corrected, so a correction made on
 * an older price is refused. `description` names the line in the history.
 */
export const quoteCorrectedPayload = z
  .object({
    lineId: zUuidV7,
    description: zQuoteLineDraft.shape.description,
    was: zQuoteLineDraft.shape.amount,
    amount: zQuoteLineDraft.shape.amount,
    reason: z.string().trim().min(1).max(MAX_TEXT),
    /** A higher price is saved only once the customer agreed to it. */
    customerAgreed: z.boolean(),
  })
  .strict();

export const quoteProposalDeclinedPayload = z.object({ lineId: zUuidV7, note: zLongText }).strict();

export const workPhotosAddedPayload = z
  .object({
    stage: z.enum(WORK_PHOTO_STAGES),
    photos: z.array(zMediaRef).min(1).max(WORK_PHOTOS_MAX),
  })
  .strict();

export const deviceReturnedPayloadV1 = z
  .object({ handoverPhoto: zMediaRef, signature: zMediaRef, note: zLongText })
  .strict();

/** v2: settled in the money ledger; `unpaidReason` is an owner's word for letting it go unpaid. */
export const deviceReturnedPayloadV2 = deviceReturnedPayloadV1
  .extend({ unpaidReason: z.string().trim().min(1).max(MAX_TEXT).nullable() })
  .strict();

/**
 * One line the counter went through with the customer at handover: a check from the owner's list,
 * or an accessory left at intake coming back. Named as it was shown, like the intake checklist.
 */
export const zHandoverCheck = zRecordedOption
  .extend({ kind: z.enum(HANDOVER_CHECK_KINDS), done: z.boolean() })
  .strict();

/** v3: the handover checklist, every line ticked or not (`note` then says why). */
export const deviceReturnedPayloadV3 = deviceReturnedPayloadV2
  .extend({ checklist: z.array(zHandoverCheck).max(MAX_OPTIONS + 50) })
  .strict();

/** v4: who took the phone when it was not its customer; null when it was. */
export const deviceReturnedPayloadV4 = deviceReturnedPayloadV3
  .extend({ collectedBy: z.string().trim().min(1).max(200).nullable() })
  .strict();

/** v5: the photo of the paper the signature was taken from; null when they signed on a screen. */
export const deviceReturnedPayload = deviceReturnedPayloadV4
  .extend({ signaturePaper: zMediaRef.nullable() })
  .strict();

/** Why an owner took a handover back, said in their words. */
/** What a cancelled servisan costs from now on, and why the owner changed it. */
export const cancelFeeChangedPayload = z
  .object({ fee: zFee, reason: z.string().trim().min(1).max(500) })
  .strict();

export const handoverReversedPayload = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .strict();

/** Why an owner let go of a phone nobody collected, and a photo of it as it left the shelf. */
export const deviceReleasedPayloadV1 = z
  .object({ reason: z.string().trim().min(1).max(500), photo: zMediaRef })
  .strict();

/** v2: the customer's signature when they gave the phone to the shop; null when nobody collected it. */
export const deviceReleasedPayloadV2 = deviceReleasedPayloadV1
  .extend({ signature: zMediaRef.nullable() })
  .strict();

/** v3: the photo of the paper that signature was taken from; null when there is none. */
export const deviceReleasedPayload = deviceReleasedPayloadV2
  .extend({ signaturePaper: zMediaRef.nullable() })
  .strict();

/** Why an owner closed a servisan as lost, and how the customer was settled, when it was. */
export const deviceLostPayload = z
  .object({
    reason: z.string().trim().min(1).max(500),
    settlement: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/**
 * Servis di luar: who has the phone (a technician or a shop), the number to reach them on, and a
 * photo of the phone as it left.
 */
export const deviceSentOutPayload = z
  .object({
    to: z.string().trim().min(1).max(200),
    phone: z.string().max(40).nullable(),
    note: zLongText,
    photo: zMediaRef,
  })
  .strict();

/** The other store of a job, which holds its records beside the store that wrote them. */
function storeNamed(field: 'toStoreId' | 'fromStoreId') {
  return (payload: unknown): string | null => {
    const id = (payload as Partial<Record<typeof field, unknown>>)[field];
    return typeof id === 'string' ? id : null;
  };
}

/** Integer IDR an outside technician asks for a repair; 0 when they ask nothing. */
export const zOutsidePrice = zMoneyIdr.min(0).max(MAX_LINE_AMOUNT);

/** Before their price was recorded. */
export const deviceCameBackPayloadV1 = z.object({ note: zLongText }).strict();

/**
 * The phone is back in the store: from whom, what they said of it, and what they ask for it (null
 * while nobody knows yet).
 */
export const deviceCameBackPayloadV2 = z
  .object({
    note: zLongText,
    from: z.string().trim().min(1).max(200),
    price: zOutsidePrice.nullable(),
  })
  .strict();

/** v3: which repair by another of the business's stores it comes back from; null for anyone else. */
export const deviceCameBackPayloadV3 = deviceCameBackPayloadV2
  .extend({ storeJobId: zUuid.nullable() })
  .strict();

/**
 * v4: the trip out it ends (its `repair.device_sent_out`), so two devices that both recorded one
 * return offline said it of one repair (outside-jobs.ts).
 */
export const deviceCameBackPayload = deviceCameBackPayloadV3.extend({ trip: zUuid }).strict();

/** v1: a repair sent before claims named the servisan they come from. */
export const storeJobSentPayloadV1 = z
  .object({
    toStoreId: zUuid,
    ticketId: zUuid,
    ticketNumber: z.string().min(1).max(40),
    device: zDevice,
    complaint: z.string().trim().min(1).max(MAX_TEXT),
    note: zLongText,
  })
  .strict();

/**
 * What the other store needs to know of a phone sent to it. Its owner stays the first store's.
 * `claimOf` is the first store's servisan whose warranty it comes back under, null for a new repair:
 * the other store, if it did that repair, takes it in as a claim on its own.
 */
export const storeJobSentPayload = storeJobSentPayloadV1
  .extend({ claimOf: zUuid.nullable() })
  .strict();

/** The other store's own servisan for it. */
export const storeJobTakenPayload = z.object({ fromStoreId: zUuid, ticketId: zUuid }).strict();

/** Integer IDR the other store's servisan came to, and whether the phone was repaired. */
export const storeJobReturnedPayload = z
  .object({ fromStoreId: zUuid, price: zOutsidePrice, repaired: z.boolean() })
  .strict();

/** The other store has the phone again after giving it back, or lost it: nothing is billed. */
export const storeJobWithdrawnPayload = z
  .object({ fromStoreId: zUuid, lost: z.boolean() })
  .strict();

export const storeJobClosedPayload = z.object({ toStoreId: zUuid }).strict();

/** What an outside technician asks for one repair (`jobId`), said later or put right. */
export const outsidePricedPayload = z.object({ jobId: zUuid, price: zOutsidePrice }).strict();

/**
 * Buka lagi: nothing to say but that the cancel is taken back. Where the servisan returns to is
 * worked out from its history when the op folds.
 */
/** Buka lagi, with why (owner decision 2026-12-11): kept in the history beside the cancel's. */
export const ticketReopenedPayload = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .strict();

/**
 * What intake wrote down, corrected while the phone is in the store: only the parts that changed.
 * `customer` is the name and number the servisan names from now on. With `customerId` the
 * servisan moves to that customer, whose record must read the same (intake picked the wrong
 * person, or a shared record must not be renamed); without it the servisan's own customer, named
 * by no other servisan, is renamed to it.
 */
export const ticketDetailsCorrectedPayloadV1 = z
  .object({
    customer: customerRegisteredPayload.optional(),
    customerId: z.string().min(1).optional(),
    device: zDevice.omit({ passcode: true }).strict().optional(),
    passcode: z.string().max(200).nullable().optional(),
    complaint: z.string().trim().min(1).max(MAX_TEXT).optional(),
    peripherals: z.array(zRecordedOption).max(50).optional(),
    reason: z.string().trim().max(500),
  })
  .strict();

/**
 * v2: a customer renamed in place by only the name or the number that was corrected, with what each
 * read before (`customerWas`); a move (`customerId`) still names the customer whole.
 */
export const ticketDetailsCorrectedPayloadV2 = ticketDetailsCorrectedPayloadV1
  .extend({
    customer: customerDetailsCorrectedPayload.optional(),
    customerWas: customerDetailsCorrectedPayload.optional(),
  })
  .strict()
  .refine(
    ({ customer, customerId, customerWas }) =>
      (customer !== undefined && customerId === undefined) === (customerWas !== undefined),
    { message: 'a rename in place says what it was before', path: ['customerWas'] },
  );

/**
 * v3: every change of the customer names whose details they were (`customerOf`) and says what each
 * read before, a move too: another device may have moved the servisan or renamed them meanwhile.
 */
export const ticketDetailsCorrectedPayload = ticketDetailsCorrectedPayloadV1
  .extend({
    customer: customerDetailsCorrectedPayload.optional(),
    customerWas: customerDetailsCorrectedPayload.optional(),
    customerOf: zUuid.optional(),
  })
  .strict()
  .refine(
    ({ customer, customerId, customerWas, customerOf }) =>
      (customer === undefined) === (customerWas === undefined) &&
      (customer === undefined) === (customerOf === undefined) &&
      (customerId === undefined || customer !== undefined),
    { message: 'a change of the customer says whose and what it was', path: ['customerOf'] },
  );

/** Money the customer paid up front: a positive amount when received. */
export const downPaymentReceivedPayload = z.object({ amount: zFee.min(1) }).strict();

/** An owner's correction: the amount it should be (0 removes it), and why. */
export const downPaymentCorrectedPayload = z
  .object({ amount: zFee, reason: z.string().trim().min(1).max(MAX_TEXT) })
  .strict();

/** The ops of one command, taken back together: a start takes the servisan and starts it. */
export const changeRevertedPayload = z.object({ undoes: z.array(zUuidV7).min(1).max(4) }).strict();

export const slipPrintedPayload = z.object({ slip: z.enum(SLIP_KINDS) }).strict();

/**
 * The customer's status link (status-link.ts), made with the servisan at intake: the code and the
 * nonce it was derived from, which the rule checks against each other.
 */
export const statusLinkMadePayload = z
  .object({
    code: z.string().regex(STATUS_CODE_PATTERN),
    nonce: z.string().regex(STATUS_NONCE_PATTERN),
  })
  .strict();

const zCheckedPhones = z.array(zUuid).max(MAX_CHECKED_PHONES);

/**
 * A check of the phones in the store: the servisan whose phone was found on the shelf, and those
 * the check looked for and did not find. `shelf` says it was a walk along the shelves; a single
 * "found it" after a check is not one, and names that phone alone.
 */
export const phonesCheckedPayload = z
  .object({ found: zCheckedPhones, missing: zCheckedPhones, shelf: z.boolean() })
  .strict();

/** A phone found on the shelf without a slip: a photo of it, or what it is, or both. */
export const unlistedPhoneFoundPayload = z
  .object({
    what: z.string().trim().min(1).max(MAX_UNLISTED_WHAT).nullable(),
    photo: zMediaRef.nullable(),
  })
  .strict()
  .refine(({ what, photo }) => what !== null || photo !== null, { message: 'says nothing' });

/** Longest terms a slip prints, all lines together. */
export const MAX_TERMS = 2000;
const zTerms = z.string().trim().min(1).max(MAX_TERMS).nullable();

/**
 * Everything a store's slips print besides the servisan, replacing the previous settings. A logo
 * left out keeps the one already set, so changing the terms needs no copy of the picture's ref.
 */
export const storePrintSettingsChangedPayload = z
  .object({
    name: z.string().trim().min(1).max(100).nullable(),
    address: z.string().trim().max(300),
    phone: z.string().trim().max(100),
    logo: zMediaRef.nullable().optional(),
    logoOnDotMatrix: z.boolean(),
    intakeTerms: zTerms,
    handoverTerms: zTerms,
    /** The closing text of the store's sale receipts; null prints the app's thanks. */
    receiptNote: z.string().trim().min(1).max(MAX_RECEIPT_NOTE).nullable(),
  })
  .strict();

/** Before the receipt text; its applier keeps the text already set. */
const storePrintSettingsChangedPayloadV1 = storePrintSettingsChangedPayload.omit({
  receiptNote: true,
});

/** Phones one price row may cover, as many as a part may fit. */
export const MAX_PRICE_MODELS = MAX_PART_FITS;
/** Store prices one save may set: a page of the PC's sheet. */
export const MAX_STORE_PRICES = 500;
/** What a repair costs at most, as any one price line may. */
const zPrice = zMoneyIdr.min(1).max(MAX_LINE_AMOUNT);

/**
 * One row of the business's price list, replacing what it said before (last save wins): what the
 * repair type costs on these phones, with this part grade (an id on the owner's `grades` list; null when the row names none). A removed row
 * saved again is back on the list.
 */
export const priceSavedPayload = z
  .object({
    repairType: zOptionId,
    models: z.array(zPartFit).min(1).max(MAX_PRICE_MODELS),
    grade: zOptionId.nullable(),
    amount: zPrice,
  })
  .strict();

export const priceRemovedPayload = z.object({}).strict();

/**
 * Prices this store charges apart from the business's list, by row: an amount, or null to charge
 * the list's price again. Rows left out keep what they had.
 */
export const storePricesSetPayload = z
  .object({
    prices: z
      .array(z.object({ priceId: zUuidV7, amount: zPrice.nullable() }).strict())
      .min(1)
      .max(MAX_STORE_PRICES)
      .refine((prices) => new Set(prices.map((p) => p.priceId)).size === prices.length, {
        message: 'a price is listed twice',
      }),
  })
  .strict();

/** The highest minimum margin an owner may set: above it no price is ever enough. */
export const MAX_PRICE_MARGIN = 90;

/** The lowest margin the list's prices should keep, whole percent; null checks none. */
export const priceMarginSetPayload = z
  .object({ percent: z.number().int().min(1).max(MAX_PRICE_MARGIN).nullable() })
  .strict();

/** A row's price kept though its part costs this much now (whole rupiah a piece). */
export const priceCostKeptPayload = z.object({ cost: zMoneyIdr.min(1) }).strict();

/** The sparepart a row's margin watches, set by the owner; null learns it from servisan again. */
export const pricePartSetPayload = z.object({ itemId: zUuidV7.nullable() }).strict();

const NO_UNDO = 'Corrected by a later op on the same ticket; the original stays in the log.';

export const repairOperations: Readonly<Record<string, OperationDeclaration<RepairDatabase>>> = {
  [REPAIR_OP.customerRegistered]: {
    schemaVersion: 1,
    payload: customerRegisteredPayload,
    reversal: 'Corrected by repair.customer_details_corrected; customers are never deleted.',
    apply: customerRegisteredApplier,
    rule: customerRegisteredRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    // The customer list is shared with selling, which a Gudang does too.
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
  },
  [REPAIR_OP.customerDetailsCorrected]: {
    // v2 says only what was corrected.
    schemaVersion: 2,
    payload: customerDetailsCorrectedPayload,
    payloadByVersion: { 1: customerDetailsCorrectedPayloadV1 },
    reversal: 'Reversed by another repair.customer_details_corrected with the previous details.',
    apply: customerDetailsCorrectedApplier,
    rule: customerDetailsCorrectedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    // The customer list is shared with selling, which a Gudang does too.
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.customer, severity: 'minor' },
  },
  [REPAIR_OP.customerEdited]: {
    // v2 says only what was corrected.
    schemaVersion: 2,
    payload: customerDetailsCorrectedPayload,
    payloadByVersion: { 1: customerDetailsCorrectedPayloadV1 },
    reversal: 'Reversed by another repair.customer_edited with the previous details.',
    // The same change as a correction at the counter; only who may make it differs.
    apply: customerDetailsCorrectedApplier,
    rule: customerEditedRule,
    permission: REPAIR_PERMISSION.editCustomer,
    read: REPAIR_PERMISSION.read,
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.customer, severity: 'minor' },
  },
  [REPAIR_OP.customerJoined]: {
    schemaVersion: 1,
    payload: customerJoinedPayload,
    reversal: 'Reversed by repair.customer_separated; no record of theirs is rewritten.',
    apply: customerJoinedApplier,
    rule: customerJoinedRule,
    permission: REPAIR_PERMISSION.editCustomer,
    read: REPAIR_PERMISSION.read,
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
  },
  [REPAIR_OP.customerNoted]: {
    schemaVersion: 1,
    payload: customerNotedPayload,
    reversal: 'Reversed by another repair.customer_noted with the previous note.',
    apply: customerNotedApplier,
    rule: customerNotedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
  },
  [REPAIR_OP.customerSeparated]: {
    schemaVersion: 1,
    payload: customerSeparatedPayload,
    reversal: 'Reversed by another repair.customer_joined.',
    apply: customerSeparatedApplier,
    rule: customerSeparatedRule,
    permission: REPAIR_PERMISSION.editCustomer,
    read: REPAIR_PERMISSION.read,
    places: CUSTOMER_PLACES,
    entityType: REPAIR_CUSTOMER_ENTITY,
  },
  [REPAIR_OP.ticketOpened]: {
    schemaVersion: 6,
    payload: ticketOpenedPayload,
    payloadByVersion: {
      1: ticketOpenedPayloadV1,
      2: ticketOpenedPayloadV2,
      3: ticketOpenedPayloadV3,
      4: ticketOpenedPayloadV4,
      5: ticketOpenedPayloadV5,
    },
    // Before v4 the rule skips the ownership-video check.
    minPushVersion: 4,
    reversal:
      'A ticket is never deleted; a mistaken ticket is cancelled (repair.ticket_cancelled).',
    apply: ticketOpenedApplier,
    rule: ticketOpenedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.ticketClaimed]: {
    // v1 takes the servisan from whoever holds it when it is judged.
    schemaVersion: 2,
    payload: ticketClaimedPayload,
    payloadByVersion: { 1: emptyPayload },
    minPushVersion: 2,
    reversal: 'Reversed by repair.technician_assigned to someone else.',
    apply: ticketClaimedApplier,
    rule: ticketClaimedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.technician, severity: 'minor' },
  },
  [REPAIR_OP.technicianAssigned]: {
    schemaVersion: 1,
    payload: technicianAssignedPayload,
    reversal: 'Reversed by another repair.technician_assigned.',
    apply: technicianAssignedApplier,
    rule: technicianAssignedRule,
    permission: REPAIR_PERMISSION.assign,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.technician, severity: 'minor' },
  },
  [REPAIR_OP.workPhotosAdded]: {
    schemaVersion: 1,
    payload: workPhotosAddedPayload,
    reversal: 'Not reversible: photos are evidence and are never removed.',
    apply: workPhotosAddedApplier,
    rule: workPhotosAddedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.workStarted]: {
    // v2 is started only by whoever holds the servisan; v1 by anyone once someone does.
    schemaVersion: 2,
    payload: emptyPayload,
    payloadByVersion: { 1: emptyPayload },
    minPushVersion: 2,
    reversal: NO_UNDO,
    apply: workStartedApplier,
    rule: workStartedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.workPaused]: {
    // v2 may name the part awaited; v1 carries only the note.
    schemaVersion: 2,
    payload: workPausedPayload,
    payloadByVersion: { 1: notePayload },
    minPushVersion: 2,
    reversal: 'Reversed by repair.work_started when the parts arrive.',
    apply: workPausedApplier,
    rule: workPausedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.markedRepaired]: {
    // v2 is marked only by whoever holds the servisan; v1 by anyone. v3 says why a claim came back.
    schemaVersion: 3,
    payload: markedRepairedPayload,
    payloadByVersion: { 1: notePayload, 2: notePayload },
    minPushVersion: 2,
    reversal: 'Reversed by repair.work_started (reopening) while the device is still in store.',
    apply: markedRepairedApplier,
    rule: markedRepairedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.ticketCancelled]: {
    schemaVersion: 2,
    payload: ticketCancelledPayload,
    payloadByVersion: { 1: ticketCancelledPayloadV1 },
    // v1 names no fee, so it would skip the cancel-fee limit.
    minPushVersion: 2,
    reversal: 'Not reversible in slice 1: open a new ticket if the customer changes their mind.',
    apply: ticketCancelledApplier,
    rule: ticketCancelledRule,
    permission: REPAIR_PERMISSION.cancel,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
    audit: {
      fields: [{ field: 'cancelFeeCharged', after: 'fee', before: { key: 'standardFee' } }],
    },
  },
  [REPAIR_OP.unrepairableMarked]: {
    schemaVersion: 1,
    payload: unrepairableMarkedPayload,
    reversal: 'Reversed by an owner with repair.ticket_reopened while the phone is in the store.',
    apply: unrepairableMarkedApplier,
    rule: unrepairableMarkedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.quoteChangeProposed]: {
    schemaVersion: 1,
    payload: quoteChangeProposedPayload,
    reversal: 'Reversed by repair.quote_proposal_declined.',
    apply: quoteChangeProposedApplier,
    rule: quoteChangeProposedRule,
    permission: REPAIR_PERMISSION.work,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.priceChoicesOffered]: {
    schemaVersion: 1,
    payload: priceChoicesOfferedPayload,
    reversal: 'Reversed by repair.quote_proposal_declined on one of its lines.',
    apply: priceChoicesOfferedApplier,
    rule: priceChoicesOfferedRule,
    // The counter and the technician both offer them; the rule checks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.quoteChanged]: {
    schemaVersion: 2,
    payload: quoteChangedPayload,
    payloadByVersion: { 1: quoteChangedPayloadV1 },
    // v1 skips the customer-agreement check.
    minPushVersion: 2,
    reversal: 'Reversed by a further repair.quote_changed line with the opposite amount.',
    apply: quoteChangedApplier,
    rule: quoteChangedRule,
    permission: REPAIR_PERMISSION.quoteChange,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    audit: {
      fields: [
        {
          field: 'quoteLine',
          after: 'amount',
          before: { previous: [REPAIR_OP.ticketOpened, REPAIR_OP.quoteChanged] },
          match: { key: 'lineId', lists: ['quoteLines'] },
        },
      ],
    },
  },
  [REPAIR_OP.quoteCorrected]: {
    schemaVersion: 1,
    payload: quoteCorrectedPayload,
    reversal: 'Reversed by another repair.quote_corrected with the previous amount.',
    apply: quoteCorrectedApplier,
    rule: quoteCorrectedRule,
    permission: REPAIR_PERMISSION.quoteChange,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    audit: { fields: [{ field: 'quoteLine', after: 'amount', before: { key: 'was' } }] },
  },
  [REPAIR_OP.quoteProposalDeclined]: {
    schemaVersion: 1,
    payload: quoteProposalDeclinedPayload,
    reversal: 'A declined proposal can be proposed again as a new line.',
    apply: quoteProposalDeclinedApplier,
    rule: quoteProposalDeclinedRule,
    permission: REPAIR_PERMISSION.quoteChange,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.ticketRepairTypesChanged]: {
    schemaVersion: 2,
    payload: ticketRepairTypesChangedPayload,
    payloadByVersion: { 1: ticketRepairTypesChangedPayloadV1 },
    // v1 names no part grade.
    minPushVersion: 2,
    reversal: 'Reversed by another repair.ticket_repair_types_changed with the previous types.',
    apply: ticketRepairTypesChangedApplier,
    rule: ticketRepairTypesChangedRule,
    // The counter and the technician both set it; the rule checks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.repairTypes, severity: 'minor' },
  },
  [REPAIR_OP.deviceReturned]: {
    schemaVersion: 5,
    payload: deviceReturnedPayload,
    payloadByVersion: {
      1: deviceReturnedPayloadV1,
      2: deviceReturnedPayloadV2,
      3: deviceReturnedPayloadV3,
      4: deviceReturnedPayloadV4,
    },
    // Before v3 the rule skips the handover checklist.
    minPushVersion: 3,
    reversal:
      'Reversed by an owner with repair.handover_reversed when the phone never left (the wrong ' +
      'servisan was handed over). Warranty opens a new ticket.',
    apply: deviceReturnedApplier,
    rule: deviceReturnedRule,
    permission: REPAIR_PERMISSION.handover,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.changeReverted]: {
    schemaVersion: 1,
    payload: changeRevertedPayload,
    reversal: 'Not reversed: the change it took back is made again instead.',
    apply: changeRevertedApplier,
    rule: changeRevertedRule,
    // Anyone who may read a servisan may take back their own slip; the rule holds them to the
    // permission of each change they take back.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.handoverReversed]: {
    schemaVersion: 1,
    payload: handoverReversedPayload,
    reversal: 'Reversed by handing the phone over again (repair.device_returned).',
    apply: handoverReversedApplier,
    rule: handoverReversedRule,
    // Undoing a handover is an owner's decision, like cancelling: the same switch in the role editor.
    permission: REPAIR_PERMISSION.cancel,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.deviceReleased]: {
    schemaVersion: 3,
    payload: deviceReleasedPayload,
    payloadByVersion: { 1: deviceReleasedPayloadV1, 2: deviceReleasedPayloadV2 },
    reversal: 'Final: the phone left the store for good. The history keeps why and its photo.',
    apply: deviceReleasedApplier,
    rule: deviceReleasedRule,
    // Giving up on a customer's phone is the owners' alone (owner decision 2026-12-01).
    permission: REPAIR_PERMISSION.releaseDevice,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.deviceLost]: {
    schemaVersion: 1,
    payload: deviceLostPayload,
    reversal: 'Final: the phone is gone. The history keeps why and how the customer was settled.',
    apply: deviceLostApplier,
    rule: deviceLostRule,
    // Closing a customer's phone as lost is the owners' alone (owner decision 2026-12-08), the same
    // switch as letting one go (Lepas HP).
    permission: REPAIR_PERMISSION.releaseDevice,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.deviceSentOut]: {
    schemaVersion: 1,
    payload: deviceSentOutPayload,
    reversal: 'Reversed by repair.device_came_back: the phone is in the store again.',
    apply: deviceSentOutApplier,
    rule: deviceSentOutRule,
    // Its technician and the counter both send phones out; the rule checks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.deviceCameBack]: {
    // v2 says who it came back from and their price, v3 which other store's repair it was, v4 which
    // trip out it ends.
    schemaVersion: 4,
    payload: deviceCameBackPayload,
    payloadByVersion: {
      1: deviceCameBackPayloadV1,
      2: deviceCameBackPayloadV2,
      3: deviceCameBackPayloadV3,
    },
    reversal: 'Reversed by sending the phone out again (repair.device_sent_out).',
    apply: deviceCameBackApplier,
    rule: deviceCameBackRule,
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.location, severity: 'significant' },
  },
  [REPAIR_OP.outsidePriced]: {
    schemaVersion: 1,
    payload: outsidePricedPayload,
    reversal: 'Reversed by another repair.outside_priced with the previous price.',
    apply: outsidePricedApplier,
    rule: outsidePricedRule,
    // Its technician and the counter both know it; the rule checks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.storeJobSent]: {
    // v2 names the first store's servisan whose warranty is claimed.
    schemaVersion: 2,
    payload: storeJobSentPayload,
    payloadByVersion: { 1: storeJobSentPayloadV1 },
    otherStore: storeNamed('toStoreId'),
    reversal: 'Reversed by repair.store_job_closed: the first store has the phone again.',
    apply: storeJobSentApplier,
    rule: storeJobSentRule,
    // As sending the phone out: its technician or the counter, which the rule checks.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_JOB_ENTITY,
  },
  [REPAIR_OP.storeJobTaken]: {
    schemaVersion: 1,
    payload: storeJobTakenPayload,
    otherStore: storeNamed('fromStoreId'),
    reversal: 'Reversed by cancelling the servisan it opened and giving the phone back.',
    apply: storeJobTakenApplier,
    rule: storeJobTakenRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_JOB_ENTITY,
  },
  [REPAIR_OP.storeJobReturned]: {
    schemaVersion: 1,
    payload: storeJobReturnedPayload,
    otherStore: storeNamed('fromStoreId'),
    reversal: 'Replaced by the next handover of the same servisan, once an owner takes one back.',
    apply: storeJobReturnedApplier,
    rule: storeJobReturnedRule,
    permission: REPAIR_PERMISSION.handover,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_JOB_ENTITY,
  },
  [REPAIR_OP.storeJobWithdrawn]: {
    schemaVersion: 1,
    payload: storeJobWithdrawnPayload,
    otherStore: storeNamed('fromStoreId'),
    reversal: 'Replaced by the next handover of the same servisan (repair.store_job_returned).',
    apply: storeJobWithdrawnApplier,
    rule: storeJobWithdrawnRule,
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_JOB_ENTITY,
  },
  [REPAIR_OP.storeJobClosed]: {
    schemaVersion: 1,
    payload: storeJobClosedPayload,
    otherStore: storeNamed('toStoreId'),
    reversal: 'Final: sending the phone there again is a new job.',
    apply: storeJobClosedApplier,
    rule: storeJobClosedRule,
    // As taking the phone back, or closing its servisan as lost; the rule checks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_JOB_ENTITY,
  },
  [REPAIR_OP.ticketReopened]: {
    // v2 says why; v1 carried nothing.
    schemaVersion: 2,
    payload: ticketReopenedPayload,
    payloadByVersion: { 1: emptyPayload },
    minPushVersion: 2,
    reversal: 'Reversed by cancelling the servisan again (repair.ticket_cancelled).',
    apply: ticketReopenedApplier,
    rule: ticketReopenedRule,
    // Taking a cancel back is the canceller's switch; the rule holds it to owners (no limit).
    permission: REPAIR_PERMISSION.cancel,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
  },
  [REPAIR_OP.cancelFeeChanged]: {
    schemaVersion: 1,
    payload: cancelFeeChangedPayload,
    reversal: 'Reversed by another repair.cancel_fee_changed with the earlier fee.',
    apply: cancelFeeChangedApplier,
    rule: cancelFeeChangedRule,
    // Setting what a cancel costs is the canceller's call: the same switch in the role editor.
    permission: REPAIR_PERMISSION.cancel,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.outcome, severity: 'significant' },
    audit: {
      fields: [
        {
          field: 'cancelFee',
          after: 'fee',
          before: { previous: [...CANCEL_KINDS, REPAIR_OP.cancelFeeChanged] },
        },
      ],
    },
  },
  [REPAIR_OP.ticketDetailsCorrected]: {
    // v2 says only which of the customer's name and number was corrected; v3 also whose they were.
    schemaVersion: 3,
    payload: ticketDetailsCorrectedPayload,
    payloadByVersion: {
      1: ticketDetailsCorrectedPayloadV1,
      2: ticketDetailsCorrectedPayloadV2,
    },
    reversal: 'Reversed by another repair.ticket_details_corrected with the earlier details.',
    apply: ticketDetailsCorrectedApplier,
    rule: ticketDetailsCorrectedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.details, severity: 'minor' },
  },
  [REPAIR_OP.intakeOptionsChanged]: {
    schemaVersion: 5,
    payload: intakeOptionsChangedPayload,
    payloadByVersion: {
      1: intakeOptionsChangedPayloadV1,
      2: intakeOptionsChangedPayloadV2,
      3: intakeOptionsChangedPayloadV3,
      4: intakeOptionsChangedPayloadV4,
    },
    // An older list's items lack what later versions added, so saving it would drop that.
    minPushVersion: 4,
    reversal: 'Reversed by saving the previous list again; tickets keep the labels they recorded.',
    apply: intakeOptionsChangedApplier,
    rule: intakeOptionsChangedRule,
    permission: REPAIR_PERMISSION.manageIntakeOptions,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_INTAKE_OPTIONS_ENTITY,
    // One list for the whole franchise, on every device, whichever store edited it. No conflict
    // key: the entity holds every list, so saving two different lists would read as a clash, and
    // two owners saving the same list keeps what each of them changed (`listAfterSave`).
    scope: 'tenant',
  },
  [REPAIR_OP.storeIntakeOptionsChanged]: {
    schemaVersion: 5,
    payload: storeIntakeOptionsChangedPayload,
    payloadByVersion: {
      1: storeIntakeOptionsChangedPayloadV1,
      2: storeIntakeOptionsChangedPayloadV2,
      3: storeIntakeOptionsChangedPayloadV3,
      4: storeIntakeOptionsChangedPayloadV4,
    },
    reversal: 'Reversed by showing the items again (another store_intake_options_changed).',
    apply: storeIntakeOptionsChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.hideIntakeOptions,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
  },
  [REPAIR_OP.storeCancelFeesChanged]: {
    schemaVersion: 2,
    payload: storeCancelFeesChangedPayload,
    payloadByVersion: { 1: storeCancelFeesChangedPayloadV1 },
    // v1 would silently set the fee for a phone beyond repair back to nothing.
    minPushVersion: 2,
    reversal: 'Reversed by saving the previous fees again; cancelled tickets keep the fee charged.',
    apply: storeCancelFeesChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setCancelFees,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_CANCEL_FEES_ENTITY,
    audit: {
      fields: [
        {
          field: 'cancelFeeBeforeWork',
          after: 'beforeWork',
          before: { previous: [REPAIR_OP.storeCancelFeesChanged] },
        },
        {
          field: 'cancelFeeAfterWork',
          after: 'afterWork',
          before: { previous: [REPAIR_OP.storeCancelFeesChanged] },
        },
        {
          field: 'cancelFeeUnrepairable',
          after: 'unrepairable',
          before: { previous: [REPAIR_OP.storeCancelFeesChanged] },
        },
      ],
    },
  },
  [REPAIR_OP.downPaymentReceived]: {
    schemaVersion: 1,
    payload: downPaymentReceivedPayload,
    reversal: 'Corrected by an owner with repair.down_payment_corrected.',
    apply: downPaymentChangedApplier,
    rule: downPaymentReceivedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.downPayment, severity: 'significant' },
  },
  [REPAIR_OP.downPaymentCorrected]: {
    schemaVersion: 1,
    payload: downPaymentCorrectedPayload,
    reversal: 'Reversed by another repair.down_payment_corrected with the previous amount.',
    apply: downPaymentChangedApplier,
    rule: downPaymentCorrectedRule,
    permission: REPAIR_PERMISSION.correctDownPayment,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    conflict: { key: REPAIR_CONFLICT_KEY.downPayment, severity: 'significant' },
  },
  [REPAIR_OP.slipPrinted]: {
    schemaVersion: 1,
    payload: slipPrintedPayload,
    reversal: 'Not reversible: the paper exists. A reprint is logged as another print.',
    apply: slipPrintedApplier,
    rule: slipPrintedRule,
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.partGradesChecked]: {
    schemaVersion: 1,
    payload: emptyPayload,
    reversal: 'Not reversible: a later take in another Kualitas flags the servisan again.',
    apply: partGradesCheckedApplier,
    rule: partGradesCheckedRule,
    permission: REPAIR_PERMISSION.warrantyException,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.claimReasonChanged]: {
    schemaVersion: 1,
    payload: claimReasonChangedPayload,
    reversal: 'Changed again by another repair.claim_reason_changed.',
    apply: claimReasonChangedApplier,
    rule: claimReasonChangedRule,
    permission: REPAIR_PERMISSION.warrantyException,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.statusLinkMade]: {
    schemaVersion: 1,
    payload: statusLinkMadePayload,
    reversal: 'Not reversible: the link is printed on paper the customer keeps.',
    apply: statusLinkMadeApplier,
    rule: statusLinkMadeRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.storePrintSettingsChanged]: {
    schemaVersion: 2,
    payload: storePrintSettingsChangedPayload,
    payloadByVersion: { 1: storePrintSettingsChangedPayloadV1 },
    reversal: 'Reversed by saving the previous settings again; printed paper keeps what it said.',
    apply: storePrintSettingsChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setPrintSettings,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_PRINT_SETTINGS_ENTITY,
  },
  [REPAIR_OP.storeUncollectedDaysChanged]: {
    schemaVersion: 1,
    payload: storeUncollectedDaysChangedPayload,
    reversal: 'Reversed by saving the previous number of days again.',
    apply: storeUncollectedDaysChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_UNCOLLECTED_ENTITY,
  },
  [REPAIR_OP.storeLateDaysChanged]: {
    schemaVersion: 1,
    payload: storeLateDaysChangedPayload,
    reversal: 'Reversed by saving the previous number of days again.',
    apply: storeLateDaysChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_LATE_ENTITY,
  },
  [REPAIR_OP.storeHoursChanged]: {
    schemaVersion: 1,
    payload: storeHoursChangedPayload,
    reversal: 'Reversed by saving the previous hours again.',
    apply: storeHoursChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_HOURS_ENTITY,
  },
  [REPAIR_OP.storeClosureAdded]: {
    schemaVersion: 1,
    payload: storeClosureAddedPayload,
    reversal: 'Taken away by repair.store_closure_cancelled.',
    apply: storeClosureAddedApplier,
    rule: null,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_CLOSURE_ENTITY,
  },
  [REPAIR_OP.storeClosureCancelled]: {
    schemaVersion: 1,
    payload: z.object({}).strict(),
    reversal: 'Reversed by adding the dates again.',
    apply: storeClosureCancelledApplier,
    rule: storeClosureCancelledRule,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_CLOSURE_ENTITY,
  },
  [REPAIR_OP.priceSaved]: {
    // Perlu dicek's margin check sets the price, from another store too (a store visit).
    anyStore: true,
    schemaVersion: 1,
    payload: priceSavedPayload,
    reversal: 'Reversed by saving the row again as it was; servisan keep the prices they quoted.',
    apply: priceSavedApplier,
    rule: priceSavedRule,
    permission: REPAIR_PERMISSION.managePrices,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_PRICE_ENTITY,
    // One list for the whole business, on every device. Two owners saving one row: the later wins.
    scope: 'tenant',
    audit: {
      fields: [
        { field: 'repairPrice', after: 'amount', before: { previous: [REPAIR_OP.priceSaved] } },
      ],
    },
  },
  [REPAIR_OP.priceRemoved]: {
    schemaVersion: 1,
    payload: priceRemovedPayload,
    reversal: 'Reversed by saving the row again (repair.price_saved).',
    apply: priceRemovedApplier,
    rule: priceRemovedRule,
    permission: REPAIR_PERMISSION.managePrices,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_PRICE_ENTITY,
    scope: 'tenant',
  },
  [REPAIR_OP.storePricesSet]: {
    // Perlu dicek's margin check sets the price, from another store too (a store visit).
    anyStore: true,
    schemaVersion: 1,
    payload: storePricesSetPayload,
    reversal: 'Reversed by setting the earlier prices again, or null to follow the list.',
    apply: storePricesSetApplier,
    rule: storePricesSetRule,
    permission: REPAIR_PERMISSION.setStorePrices,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_PRICES_ENTITY,
  },
  [REPAIR_OP.priceMarginSet]: {
    schemaVersion: 1,
    payload: priceMarginSetPayload,
    reversal: 'Reversed by setting the earlier margin again, or null to check none.',
    apply: priceMarginSetApplier,
    rule: priceMarginSetRule,
    permission: REPAIR_PERMISSION.managePrices,
    // With the list's prices a margin gives the part costs away, so only cost readers hold it.
    read: INVENTORY_PERMISSION.readCost,
    entityType: REPAIR_PRICE_MARGIN_ENTITY,
    scope: 'tenant',
  },
  [REPAIR_OP.priceCostKept]: {
    anyStore: true,
    schemaVersion: 1,
    payload: priceCostKeptPayload,
    reversal: 'Corrected by saving a new price for the row, or keeping it at a later cost.',
    apply: priceCostKeptApplier,
    rule: priceCostKeptRule,
    permission: REPAIR_PERMISSION.managePrices,
    read: INVENTORY_PERMISSION.readCost,
    entityType: REPAIR_PRICE_COST_ENTITY,
    scope: 'tenant',
  },
  [REPAIR_OP.pricePartSet]: {
    anyStore: true,
    schemaVersion: 1,
    payload: pricePartSetPayload,
    reversal: 'Corrected by setting another part, or null to learn it from servisan again.',
    apply: pricePartSetApplier,
    rule: pricePartSetRule,
    permission: REPAIR_PERMISSION.managePrices,
    read: INVENTORY_PERMISSION.readCost,
    entityType: REPAIR_PRICE_COST_ENTITY,
    scope: 'tenant',
  },
  [REPAIR_OP.phonesChecked]: {
    schemaVersion: 1,
    payload: phonesCheckedPayload,
    reversal: 'Corrected by a later check, which is the word on each phone it names.',
    apply: phonesCheckedApplier,
    rule: phonesCheckedRule,
    // Whoever hands phones back answers for the phones in the store.
    permission: REPAIR_PERMISSION.handover,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_PHONE_CHECK_ENTITY,
  },
  [REPAIR_OP.unlistedPhoneFound]: {
    schemaVersion: 1,
    payload: unlistedPhoneFoundPayload,
    reversal: 'Answered by the main owner with "Tidak terbukti" (server routes/missed-repairs.ts).',
    apply: unlistedPhoneFoundApplier,
    rule: unlistedPhoneFoundRule,
    permission: REPAIR_PERMISSION.handover,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_UNLISTED_PHONE_ENTITY,
  },
  [REPAIR_OP.storeRemindersChanged]: {
    schemaVersion: 1,
    payload: storeRemindersChangedPayload,
    reversal: 'Reversed by saving the previous settings again.',
    apply: storeRemindersChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_REMINDERS_ENTITY,
  },
  [REPAIR_OP.storeSkillsChanged]: {
    schemaVersion: 1,
    payload: storeSkillsChangedPayload,
    reversal: 'Reversed by saving the previous list again.',
    apply: storeSkillsChangedApplier,
    rule: ownStoreSettingRule,
    permission: REPAIR_PERMISSION.setSkills,
    // The counter reads it too: it suggests a technician at intake.
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_SKILLS_ENTITY,
  },
  [REPAIR_OP.customerWaitingSet]: {
    schemaVersion: 1,
    payload: customerWaitingSetPayload,
    reversal: 'Reversed by repair.customer_waiting_set with the other answer.',
    apply: customerWaitingSetApplier,
    rule: customerWaitingSetRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.readyByChanged]: {
    schemaVersion: 1,
    payload: readyByChangedPayload,
    reversal: 'Reversed by another repair.ready_by_changed with the day it was.',
    apply: readyByChangedApplier,
    rule: readyByChangedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
    audit: {
      fields: [
        {
          field: 'readyBy',
          after: 'estimatedReadyAt',
          before: { previous: [REPAIR_OP.ticketOpened, REPAIR_OP.readyByChanged] },
        },
      ],
    },
  },
  [REPAIR_OP.noteAdded]: {
    schemaVersion: 1,
    payload: noteAddedPayload,
    reversal: 'Not reversed: another note puts it right.',
    apply: noteAddedApplier,
    rule: noteAddedRule,
    // The counter's and the technicians' both: the rule asks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.customerCalled]: {
    schemaVersion: 1,
    payload: customerCalledPayload,
    reversal: 'Not reversed: the call was made; a note says what was wrong about it.',
    apply: customerCalledApplier,
    rule: noteAddedRule,
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.shopDamageSet]: {
    schemaVersion: 1,
    payload: shopDamageSetPayload,
    reversal: 'Reversed by another repair.shop_damage_set with what stood before, or nothing.',
    apply: shopDamageSetApplier,
    rule: shopDamageSetRule,
    // The counter's and the technicians' both: the rule asks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.risksAgreed]: {
    schemaVersion: 1,
    payload: risksAgreedPayload,
    reversal: 'Reversed by another repair.risks_agreed with what stood before, or nothing.',
    apply: risksAgreedApplier,
    rule: risksAgreedRule,
    // The counter's and the technicians' both: the rule asks for either.
    permission: REPAIR_PERMISSION.read,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.otherPhoneSet]: {
    schemaVersion: 1,
    payload: otherPhoneSetPayload,
    reversal: 'Reversed by another repair.other_phone_set with the number it was, or null.',
    apply: otherPhoneSetApplier,
    rule: otherPhoneSetRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.storeMessagesChanged]: {
    schemaVersion: 1,
    payload: storeMessagesChangedPayload,
    reversal: 'Reversed by saving the previous settings again.',
    apply: storeMessagesChangedApplier,
    rule: ownStoreSettingRule,
    // Who runs the store's other ways of reaching customers (its reminders) runs this one.
    permission: REPAIR_PERMISSION.setUncollectedDays,
    // The counter reads it too: intake asks the customer only while it is on.
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_STORE_MESSAGES_ENTITY,
  },
  [REPAIR_OP.messagesAgreedSet]: {
    schemaVersion: 1,
    payload: messagesAgreedSetPayload,
    reversal: 'Reversed by repair.messages_agreed_set with the other answer.',
    apply: messagesAgreedSetApplier,
    rule: messagesAgreedSetRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.priceChangeAsked]: {
    schemaVersion: 1,
    payload: priceChangeAskedPayload,
    reversal: 'Not reversible: the message may have been sent. The history keeps the ask.',
    apply: priceChangeAskedApplier,
    rule: priceChangeAskedRule,
    permission: REPAIR_PERMISSION.quoteChange,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.messageFailed]: {
    schemaVersion: 1,
    payload: messageFailedPayload,
    reversal: 'Answered by telling the customer another way, which takes it off the list.',
    apply: messageFailedApplier,
    rule: messageFailedRule,
    // Written by the server alone (messageFailedRule).
    permission: null,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.bookingMade]: {
    schemaVersion: 1,
    payload: bookingDetailsPayload,
    reversal: 'Reversed by repair.booking_cancelled.',
    apply: bookingMadeApplier,
    rule: bookingMadeRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingChanged]: {
    schemaVersion: 1,
    payload: bookingDetailsPayload,
    reversal: 'Reversed by another repair.booking_changed with the previous details.',
    apply: bookingChangedApplier,
    rule: bookingChangedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingCancelled]: {
    // v1 does not say whether a request was turned down.
    schemaVersion: 2,
    payload: bookingCancelledPayload,
    payloadByVersion: { 1: emptyPayload },
    reversal: 'Final: the customer is booked again with a new repair.booking_made.',
    apply: bookingCancelledApplier,
    rule: bookingCancelledRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingReminded]: {
    schemaVersion: 1,
    payload: emptyPayload,
    reversal: 'A message sent is not taken back.',
    apply: bookingRemindedApplier,
    rule: bookingStepRule('remind'),
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingArrived]: {
    schemaVersion: 1,
    payload: bookingArrivedPayload,
    reversal: 'Final: the servisan it opened is cancelled instead (repair.ticket_cancelled).',
    apply: bookingArrivedApplier,
    rule: bookingArrivedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingRequested]: {
    schemaVersion: 1,
    payload: bookingDetailsPayload,
    reversal: 'Reversed by repair.booking_cancelled.',
    apply: bookingRequestedApplier,
    rule: bookingRequestedRule,
    // Written only by the server for the store's page; the rule refuses any other author.
    permission: null,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingProposed]: {
    schemaVersion: 1,
    payload: bookingTimePayload,
    reversal: 'Superseded by the next time proposed or agreed.',
    apply: bookingProposedApplier,
    rule: bookingAnsweredRule('propose'),
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingConfirmed]: {
    schemaVersion: 1,
    payload: bookingTimePayload,
    reversal: 'Reversed by repair.booking_cancelled.',
    apply: bookingConfirmedApplier,
    rule: bookingAnsweredRule('confirm'),
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingPartSet]: {
    schemaVersion: 1,
    payload: bookingPartSetPayload,
    reversal: 'Superseded by the next repair.booking_part_set.',
    apply: bookingPartSetApplier,
    rule: bookingPartSetRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_ENTITY,
  },
  [REPAIR_OP.bookingLinkSet]: {
    schemaVersion: 1,
    payload: bookingLinkSetPayload,
    reversal: 'Superseded by the next repair.booking_link_set.',
    apply: bookingLinkSetApplier,
    rule: bookingLinkSetRule,
    // Who runs the store's other ways of reaching customers (its reminders) runs this one.
    permission: REPAIR_PERMISSION.setUncollectedDays,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_BOOKING_LINK_ENTITY,
  },
  [REPAIR_OP.pickupReminded]: {
    schemaVersion: 1,
    payload: customerRemindedPayload,
    reversal: 'Not reversible: the message may have been sent. The history keeps every reminder.',
    apply: customerRemindedApplier,
    rule: pickupRemindedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.reviewAsked]: {
    schemaVersion: 1,
    payload: customerRemindedPayload,
    reversal: 'Not reversible: the message may have been sent. The history keeps the ask.',
    apply: customerRemindedApplier,
    rule: reviewAskedRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.warrantyReminded]: {
    schemaVersion: 1,
    payload: customerRemindedPayload,
    reversal: 'Not reversible: the message may have been sent. The history keeps it.',
    apply: customerRemindedApplier,
    rule: followUpSentRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
  [REPAIR_OP.checkInAsked]: {
    schemaVersion: 1,
    payload: customerRemindedPayload,
    reversal: 'Not reversible: the message may have been sent. The history keeps it.',
    apply: customerRemindedApplier,
    rule: followUpSentRule,
    permission: REPAIR_PERMISSION.intake,
    read: REPAIR_PERMISSION.read,
    entityType: REPAIR_TICKET_ENTITY,
  },
};
