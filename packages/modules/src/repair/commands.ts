// The `repair` commands: the only write path. Handlers are pure; they read through `ctx.query`
// and compose op drafts. Whether each op may be recorded is its type's rule (rules.ts), which the
// runtime runs on every op before saving and the server runs again on push, so the handlers do not
// repeat those checks. The appliers stay total so concurrent offline work still folds.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zMediaRef, zVideoRef, type MediaRef } from '@bolusi/schemas';

import {
  MAX_ASKED_LINES,
  MAX_LINE_AMOUNT,
  MAX_UNCOLLECTED_DAYS,
  MIN_UNCOLLECTED_DAYS,
  QUOTE_LINE_KINDS,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_INTAKE_OPTIONS_ENTITY,
  REPAIR_OP,
  REPAIR_STORE_CANCEL_FEES_ENTITY,
  REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
  REPAIR_STORE_PRINT_SETTINGS_ENTITY,
  REPAIR_STORE_JOB_ENTITY,
  REPAIR_STORE_LATE_ENTITY,
  REPAIR_STORE_MESSAGES_ENTITY,
  REPAIR_STORE_REMINDERS_ENTITY,
  REPAIR_STORE_SKILLS_ENTITY,
  REPAIR_STORE_UNCOLLECTED_ENTITY,
  REPAIR_PHONE_CHECK_ENTITY,
  MAX_CHECKED_PHONES,
  MAX_UNLISTED_PHONES,
  REPAIR_UNLISTED_PHONE_ENTITY,
  MAX_RECEIPT_NOTE,
  PRICE_CHOICES_MAX,
  PRICE_CHOICES_MIN,
  REPAIR_TICKET_ENTITY,
  SLIP_KINDS,
  WORK_PHOTOS_MAX,
  type WorkPhotoStage,
  UNREPAIRABLE_REASONS,
} from './constants.js';
import {
  agreedRisks,
  hasRisks,
  NO_RISKS,
  sameRisks,
  sortedRisks,
  zAgreedRisks,
} from './agreed-risks.js';
import { sameDamage, shopDamage, zShopDamage } from './shop-damage.js';
import { otherPhone } from './flows.js';
import { findDeviceModelQuery } from './device-models.js';
import { sameReminderSettings, type ReminderSettings } from './reminders.js';
import {
  INTAKE_OPTION_LISTS,
  MAX_OPTIONS,
  NON_EMPTY_LISTS,
  intakeListProblems,
  recordRepairTypes,
  sameOptions,
  sameRepairTypes,
  storeIntakeOptions,
  type IntakeOption,
  type IntakeOptionList,
  type IntakeOptionSettings,
  type RecordedRepairType,
} from './intake-options.js';
import {
  MAX_TERMS,
  MAX_TICKET_REPAIR_TYPES,
  zChecklistItemV2,
  zHandoverCheck,
  zDevice,
  zIntakePhotosV2,
  zOptionId,
  zRecordedOption,
  storeLateDaysChangedPayload,
  storeMessagesChangedPayload,
  storeSkillsChangedPayload,
  storeRemindersChangedPayload,
  unlistedPhoneFoundPayload,
  zOutsidePrice,
} from './operations.js';
import {
  cancelFeesQuery,
  getCustomerQuery,
  getTicketQuery,
  intakeOptionSettingsQuery,
  nextTicketCounterQuery,
  printSettingsQuery,
  countTicketsQuery,
  searchCustomersQuery,
  standardCancelFee,
  lateDaysQuery,
  storeMessagesQuery,
  technicianSkillsQuery,
  uncollectedDaysQuery,
  reminderSettingsQuery,
  type CancelFees,
  type PrintSettings,
  type StoreMessages,
  type TicketDetailRow,
  unrepairableFee,
} from './queries.js';
import { CASH_ACCOUNT, HANDOVER_REFUND_REASON, SYSTEM_ACCOUNT } from '../money/constants.js';
import {
  chargeOp,
  paymentOp,
  reduceChargeOp,
  type PaymentDraft,
  refundOp,
  voidOp,
  zPaymentInput,
  zReference,
} from '../money/commands.js';
import { zPaymentAccountRef } from '../money/operations.js';
import { documentMoneyQuery, type DocumentMoney } from '../money/queries.js';
import { refundSplit } from '../money/rules.js';
import { readyToCollect } from './machine.js';
import { zClaimReason } from './claim-reason.js';
import { REPAIR_DOCUMENT_KIND, ticketCharge } from './money-document.js';
import { downPaymentFix, downPaymentFixRefusal } from './down-payment-fix.js';
import {
  REPAIR_REFUSALS,
  checkDownPayment,
  requireCorrectable,
  requireProposal,
  requireStep,
} from './rules.js';
import { openTrip } from './outside-jobs.js';
import { takenBackPrice } from './store-jobs.js';
import { STATUS_NONCE_BYTES, statusCodeFor, statusNonceFrom } from './status-link.js';
import { formatTicketNumber } from './ticket-number.js';
import { imeiInvalid, normalizeImei, recordedAs } from './contact.js';
import { zPhone } from './phone-input.js';
import { bookingOp, loadBooking } from './bookings.commands.js';

type OpDraft = ReturnType<CommandContext['op']>;

/** A new servisan's status link: a fresh nonce and the code it gives where the servisan lives. */
function statusLinkFor(ctx: CommandContext, ticketId: string): { code: string; nonce: string } {
  const nonce = statusNonceFrom(ctx.randomBytes(STATUS_NONCE_BYTES));
  const owner = { tenantId: ctx.tenantId, storeId: ctx.storeId ?? '', ticketId };
  return { code: statusCodeFor(owner, nonce, ctx.sha256), nonce };
}

const zText = (max: number) => z.string().trim().max(max);
const zRequiredText = (max: number) => z.string().trim().min(1).max(max);
/** 15 digits with a valid check digit, or nothing. */
const zImei = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .refine((imei) => imei === null || !imeiInvalid(imei), { message: 'not an IMEI' })
  .transform((imei) => (imei === null ? null : normalizeImei(imei)));
const zAmountInput = z.number().int().min(-MAX_LINE_AMOUNT).max(MAX_LINE_AMOUNT);

const zLineInput = z
  .object({
    kind: z.enum(QUOTE_LINE_KINDS),
    description: zRequiredText(200),
    amount: zAmountInput,
  })
  .strict();

async function loadTicket(ctx: CommandContext, ticketId: string): Promise<TicketDetailRow> {
  const page = await ctx.query(getTicketQuery, { ticketId });
  const ticket = page.rows[0];
  if (ticket === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: REPAIR_TICKET_ENTITY,
      entityId: ticketId,
    });
  }
  return ticket;
}

function ticketOp(ctx: CommandContext, ticketId: string, type: string, payload: object) {
  return ctx.op({
    type,
    entityType: REPAIR_TICKET_ENTITY,
    entityId: ticketId,
    payload: payload as Record<string, unknown>,
  });
}

/** A step of a repair by another of the business's stores (store-jobs.ts). */
function storeJobOp(ctx: CommandContext, jobId: string, type: string, payload: object) {
  return ctx.op({
    type,
    entityType: REPAIR_STORE_JOB_ENTITY,
    entityId: jobId,
    payload: payload as Record<string, unknown>,
  });
}

/** Tells the store that had the phone that it is no longer expected to repair it, when one had it. */
function closesStoreJob(
  ctx: CommandContext,
  { storeJob, strayStoreJob }: TicketDetailRow,
): OpDraft[] {
  return [storeJob, strayStoreJob].flatMap((job) =>
    job === null
      ? []
      : [storeJobOp(ctx, job.id, REPAIR_OP.storeJobClosed, { toStoreId: job.toStoreId })],
  );
}

/** A servisan as the money ledger names it. */
function ticketDocument(ticketId: string, ticketNumber: string) {
  return { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
}

async function ticketMoney(ctx: CommandContext, ticketId: string): Promise<DocumentMoney> {
  return (await ctx.query(documentMoneyQuery, { kind: REPAIR_DOCUMENT_KIND, id: ticketId }))
    .rows[0]!;
}

// ── customers ──────────────────────────────────────────────────────────────────────────────────

/** A customer of this store with this name and number, found by the number. */
async function findSameCustomer(
  ctx: CommandContext,
  customer: { readonly name: string; readonly phone: string | null },
): Promise<{ readonly id: string; readonly name: string; readonly phone: string | null } | null> {
  if (customer.phone === null) return null;
  const found = await ctx.query(searchCustomersQuery, { text: customer.phone, limit: 20 });
  return found.rows.find((row) => recordedAs(row, customer)) ?? null;
}

export const registerCustomerInput = z
  .object({ name: zRequiredText(200), phone: zPhone.default(null) })
  .strict();

export function registerCustomerHandler(
  input: z.output<typeof registerCustomerInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ customerId: string }> {
  const customerId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerRegistered,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: customerId,
        payload: { name: input.name, phone: input.phone },
      }),
    ],
    result: { customerId },
  };
}

export const correctCustomerDetailsInput = z
  .object({ customerId: z.string().min(1), name: zRequiredText(200), phone: zPhone })
  .strict();

interface CustomerSaid {
  readonly name: string;
  readonly phone: string | null;
}

/** Of a customer's name and number, only what differs from `was`: a colleague may change the other. */
function customerChange(was: CustomerSaid, now: CustomerSaid): Partial<CustomerSaid> {
  return {
    ...(now.name === was.name ? {} : { name: now.name }),
    ...(now.phone === was.phone ? {} : { phone: now.phone }),
  };
}

export async function correctCustomerDetailsHandler(
  input: z.output<typeof correctCustomerDetailsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ customerId: string }>> {
  const customer = (await ctx.query(getCustomerQuery, { customerId: input.customerId })).rows[0]!;
  if (customer.name === input.name && customer.phone === input.phone) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'name', issue: 'nothing changed' },
      'the corrected details are identical to the current ones',
    );
  }
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerDetailsCorrected,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: customerChange(customer, input),
      }),
    ],
    result: { customerId: input.customerId },
  };
}

/**
 * Pelanggan: an owner or Manajer fixes a customer's name or number, whatever servisan they have.
 * Their servisan, sales and bon follow the customer, so they read the new details from then on.
 */
export async function editCustomerHandler(
  input: z.output<typeof correctCustomerDetailsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ customerId: string }>> {
  const customer = (await ctx.query(getCustomerQuery, { customerId: input.customerId })).rows[0];
  if (customer === undefined) {
    throw new DomainError(
      'ENTITY_NOT_FOUND',
      { entityType: REPAIR_CUSTOMER_ENTITY, entityId: input.customerId },
      'no such customer at this store',
    );
  }
  if (customer.name === input.name && customer.phone === input.phone) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'name', issue: 'nothing changed' },
      'the new details are identical to the current ones',
    );
  }
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerEdited,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: customerChange(customer, input),
      }),
    ],
    result: { customerId: input.customerId },
  };
}

export const joinCustomersInput = z
  .object({ customerId: z.string().min(1), into: z.string().min(1) })
  .strict();

/** Pelanggan: `customerId` is the same person as `into`, whose record is kept. */
export function joinCustomersHandler(
  input: z.output<typeof joinCustomersInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ customerId: string }> {
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerJoined,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: { into: input.into },
      }),
    ],
    result: { customerId: input.into },
  };
}

export const separateCustomerInput = z.object({ customerId: z.string().min(1) }).strict();

/** Take a join back: the record stands on its own again, with everything recorded under it. */
export function separateCustomerHandler(
  input: z.output<typeof separateCustomerInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ customerId: string }> {
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerSeparated,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: {},
      }),
    ],
    result: { customerId: input.customerId },
  };
}

/** Repair types picked by id, each once. */
const zRepairTypeIds = z
  .array(zOptionId)
  .max(MAX_TICKET_REPAIR_TYPES)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'a repair type is picked twice' });

/** The part grade picked for each repair type that asks for one: repair type id to grade id. */
const zGradePicks = z.record(zOptionId, zOptionId);

// ── openTicket (the one-sitting intake) ────────────────────────────────────────────────────────

export const openTicketInput = z
  .object({
    /**
     * The id the intake took when it started. Opening the same id again returns the ticket that
     * already exists, so a draft restored after the app died mid-submit cannot open it twice.
     */
    ticketId: z.string().min(1).optional(),
    /** An existing customer, or a new one registered in the same command. */
    customer: z.union([
      z.object({ customerId: z.string().min(1) }).strict(),
      z.object({ name: zRequiredText(200), phone: zPhone.default(null) }).strict(),
    ]),
    /** Another number to reach them on while their phone is here. */
    otherPhone: zPhone.default(null),
    /** The risks the customer agreed to, when they were told any. */
    agreedRisks: zAgreedRisks.nullable().default(null),
    device: zDevice.extend({
      brand: zRequiredText(100),
      model: zRequiredText(100),
      color: zText(200).default(''),
      imei: zImei.default(null),
      passcode: z
        .string()
        .max(200)
        .nullable()
        .default(null)
        .transform((value) => (value === '' ? null : value)),
    }),
    complaint: zRequiredText(2000),
    intakeNotes: zText(2000).default(''),
    checklist: z.array(zChecklistItemV2).max(100).default([]),
    peripherals: z.array(zRecordedOption).max(50).default([]),
    /** What is being repaired, by the ids on this store's list; the terms are recorded here. */
    repairTypes: zRepairTypeIds.default([]),
    /** The grade the customer agreed to for each picked repair type that asks for one. */
    grades: zGradePicks.default({}),
    /**
     * The servisan this intake is a warranty claim on: one that went home repaired. A claim repairs
     * what that one did, so it picks no repair types of its own.
     */
    claimOf: z.string().min(1).nullable().default(null),
    estimatedReadyAt: z.number().int().nullable().default(null),
    /** On "Beli + pasang sparepart", a sparepart line names the item of Barang it sells. */
    quoteLines: z
      .array(zLineInput.extend({ itemId: z.uuid().nullable().default(null) }).strict())
      .min(1)
      .max(100),
    /** One photo per angle the store asks for, labelled as the counter saw it. */
    photos: zIntakePhotosV2,
    /** The customer saying the phone is theirs, when a picked repair type asks for it. */
    ownershipVideo: zVideoRef.nullable().default(null),
    /** Integer IDR the customer paid up front; 0 when nothing was. */
    downPayment: z.number().int().min(0).max(MAX_LINE_AMOUNT).default(0),
    /** How the DP was paid: the drawer or one of the store's accounts. */
    downPaymentAccount: zPaymentAccountRef.default(CASH_ACCOUNT),
    /** An EDC approval code, or a transfer's reference. */
    downPaymentReference: zReference,
    /** The customer waits in the store for the phone, so the work goes first in the queue. */
    waiting: z.boolean().default(false),
    /** The customer's yes or no to automatic WhatsApp messages; null while the store sends none. */
    messagesAgreed: z.boolean().nullable().default(null),
    /** The technician the counter gives the work to; null leaves it for a technician to take. */
    technicianId: z.uuid().nullable().default(null),
    /** The booking this customer came for; null for one who came without. */
    bookingId: z.string().min(1).nullable().default(null),
    /** The phone another of the business's stores sent here to repair; null for a customer's own. */
    storeJob: z
      .object({ id: z.string().min(1), fromStoreId: z.string().min(1) })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type OpenTicketInput = z.input<typeof openTicketInput>;

export interface OpenTicketResult {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly customerId: string;
}

/** A payment's method; "Titipan" is the deposit of the servisan's own customer. */
function paidThrough(
  account: string,
  customerId: string,
): Pick<PaymentDraft, 'account' | 'depositOf'> {
  return account === SYSTEM_ACCOUNT.customerDeposits
    ? { account, depositOf: customerId }
    : { account };
}

export async function openTicketHandler(
  input: z.output<typeof openTicketInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<OpenTicketResult>> {
  if (input.ticketId !== undefined) {
    const existing = await openedTicket(ctx, input.ticketId);
    if (existing !== null) return { ops: [], result: existing };
  }
  // Every angle this store asks for right now, so a list that changed under an open intake is
  // caught here rather than producing a ticket short of the evidence the owner wants.
  const offered = storeIntakeOptions(await loadIntakeOptions(ctx));
  const angles = offered.photoAngles;
  const repairTypes = repairTypesOrRefuse(
    recordRepairTypes(input.repairTypes, offered.repairTypes, [], input.grades, offered.grades),
  );
  const taken = new Set(input.photos.map((photo) => photo.slot));
  const missing = angles.filter((angle) => !taken.has(angle.id));
  if (missing.length > 0) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'photos', issue: 'a required intake photo is missing' },
      `missing intake photos: ${missing.map((angle) => angle.id).join(', ')}`,
    );
  }

  const ops: OpDraft[] = [];
  let customerId: string;
  if ('customerId' in input.customer) {
    // Throws ENTITY_NOT_FOUND for a customer not visible in this store.
    customerId = (await ctx.query(getCustomerQuery, { customerId: input.customer.customerId }))
      .rows[0]!.id;
  } else {
    // Retyping a returning customer (the "Pakai" card ignored) must not make them twice.
    const known = (await findSameCustomer(ctx, input.customer))?.id ?? null;
    customerId = known ?? ctx.newId();
    if (known === null) {
      ops.push(
        ctx.op({
          type: REPAIR_OP.customerRegistered,
          entityType: REPAIR_CUSTOMER_ENTITY,
          entityId: customerId,
          payload: { name: input.customer.name, phone: input.customer.phone },
        }),
      );
    }
  }

  // "Samsung" + "A15" is the catalog's Galaxy A15: store it the catalog's way, whichever screen or
  // keystroke order sent it, so the board and search name one phone one way.
  const catalog = (
    await ctx.query(findDeviceModelQuery, { brand: input.device.brand, model: input.device.model })
  ).rows[0];
  const device =
    catalog === undefined
      ? input.device
      : { ...input.device, brand: catalog.brand, model: catalog.model };

  const counter = (await ctx.query(nextTicketCounterQuery, { deviceId: ctx.deviceId })).rows[0]!
    .counter;
  const ticketNumber = formatTicketNumber(ctx.deviceId, counter);
  const ticketId = input.ticketId ?? ctx.newId();

  ops.push(
    ticketOp(ctx, ticketId, REPAIR_OP.ticketOpened, {
      ticketNumber,
      customerId,
      device,
      complaint: input.complaint,
      intakeNotes: input.intakeNotes,
      checklist: input.checklist,
      peripherals: input.peripherals,
      estimatedReadyAt: input.estimatedReadyAt,
      repairTypes,
      claimOf: input.claimOf,
      quoteLines: input.quoteLines.map((line) => ({ lineId: ctx.newId(), ...line })),
      photos: input.photos,
      ownershipVideo: input.ownershipVideo,
    }),
    ticketOp(ctx, ticketId, REPAIR_OP.statusLinkMade, statusLinkFor(ctx, ticketId)),
  );
  // Come in for by a colleague on another phone meanwhile: the phone in hand is still taken in.
  if (input.bookingId !== null && (await loadBooking(ctx, input.bookingId)).arrivedAt === null) {
    ops.push(bookingOp(ctx, input.bookingId, REPAIR_OP.bookingArrived, { ticketId }));
  }
  if (input.storeJob !== null) {
    ops.push(
      storeJobOp(ctx, input.storeJob.id, REPAIR_OP.storeJobTaken, {
        fromStoreId: input.storeJob.fromStoreId,
        ticketId,
      }),
    );
  }
  if (input.otherPhone !== null) {
    ops.push(ticketOp(ctx, ticketId, REPAIR_OP.otherPhoneSet, { phone: input.otherPhone }));
  }
  if (input.agreedRisks !== null && hasRisks(input.agreedRisks)) {
    ops.push(
      ticketOp(ctx, ticketId, REPAIR_OP.risksAgreed, { agreed: sortedRisks(input.agreedRisks) }),
    );
  }
  if (input.waiting) {
    ops.push(ticketOp(ctx, ticketId, REPAIR_OP.customerWaitingSet, { waiting: true }));
  }
  if (input.messagesAgreed !== null) {
    ops.push(
      ticketOp(ctx, ticketId, REPAIR_OP.messagesAgreedSet, { agreed: input.messagesAgreed }),
    );
  }
  if (input.technicianId !== null) {
    ops.push(
      ticketOp(ctx, ticketId, REPAIR_OP.technicianAssigned, {
        technicianId: input.technicianId,
      }),
    );
  }
  if (input.downPayment > 0) {
    const total = input.quoteLines.reduce((sum, line) => sum + line.amount, 0);
    checkDownPayment(input.downPayment, total);
    ops.push(
      paymentOp(ctx, ticketDocument(ticketId, ticketNumber), {
        ...paidThrough(input.downPaymentAccount, customerId),
        amount: input.downPayment,
        reference: input.downPaymentReference,
        tendered: null,
      }),
    );
  }

  return { ops, result: { ticketId, ticketNumber, customerId } };
}

/** The ticket already opened under `ticketId`, or null when there is none in this store. */
async function openedTicket(
  ctx: CommandContext,
  ticketId: string,
): Promise<OpenTicketResult | null> {
  try {
    const row = (await ctx.query(getTicketQuery, { ticketId })).rows[0]!;
    return { ticketId: row.id, ticketNumber: row.ticketNumber, customerId: row.customerId };
  } catch (error: unknown) {
    if (error instanceof DomainError && error.code === 'ENTITY_NOT_FOUND') return null;
    throw error;
  }
}

function repairTypesOrRefuse(recorded: ReturnType<typeof recordRepairTypes>): RecordedRepairType[] {
  if ('types' in recorded) return recorded.types;
  if ('gradeNeeded' in recorded) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'grades', issue: 'grade needed' },
      `repair type ${recorded.gradeNeeded} needs one of its grades`,
    );
  }
  throw new DomainError(
    'VALIDATION_FAILED',
    { field: 'repairTypes', issue: 'not on the list' },
    `repair type ${recorded.unknown} is not on this store's list`,
  );
}

export const setRepairTypesInput = z
  .object({
    ticketId: z.string().min(1),
    repairTypes: zRepairTypeIds,
    grades: zGradePicks.default({}),
  })
  .strict();

/**
 * Change what is being repaired, once the diagnosis shows it. Types already on the servisan keep
 * their recorded terms; a store may still pick one it hides now if the servisan already had it.
 */
export async function setRepairTypesHandler(
  input: z.output<typeof setRepairTypesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = (await ctx.query(getTicketQuery, { ticketId: input.ticketId })).rows[0]!;
  const offered = storeIntakeOptions(await loadIntakeOptions(ctx));
  const repairTypes = repairTypesOrRefuse(
    recordRepairTypes(
      input.repairTypes,
      offered.repairTypes,
      ticket.repairTypes,
      input.grades,
      offered.grades,
    ),
  );
  if (sameRepairTypes(repairTypes, ticket.repairTypes)) throw nothingChanged('repairTypes');
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.ticketRepairTypesChanged, { repairTypes })],
    result: { ticketId: ticket.id },
  };
}

// ── technician ─────────────────────────────────────────────────────────────────────────────────

const ticketIdInput = z.object({ ticketId: z.string().min(1) }).strict();
const ticketNoteInput = z
  .object({ ticketId: z.string().min(1), note: zText(2000).default('') })
  .strict();

export const claimTicketInput = ticketIdInput;

/** Take the servisan from whoever holds it as this device knows it (nobody, or them by name). */
function claimOp(
  ctx: CommandContext,
  ticket: { id: string; technicianId: string | null },
): OpDraft {
  return ticketOp(ctx, ticket.id, REPAIR_OP.ticketClaimed, { from: ticket.technicianId });
}

export async function claimTicketHandler(
  input: z.output<typeof ticketIdInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [claimOp(ctx, ticket)],
    result: { ticketId: ticket.id },
  };
}

export const assignTechnicianInput = z
  .object({ ticketId: z.string().min(1), technicianId: z.uuid() })
  .strict();

export async function assignTechnicianHandler(
  input: z.output<typeof assignTechnicianInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.technicianAssigned, {
        technicianId: input.technicianId,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

const zWorkPhotos = z.array(zMediaRef).max(WORK_PHOTOS_MAX);

export const startWorkInput = z
  .object({ ticketId: z.string().min(1), beforePhotos: zWorkPhotos.default([]) })
  .strict();

/** The work-photo op for `photos`, or nothing when the command brought none. */
function workPhotosOp(
  ctx: CommandContext,
  ticketId: string,
  stage: WorkPhotoStage,
  photos: readonly MediaRef[],
): OpDraft[] {
  return photos.length === 0
    ? []
    : [ticketOp(ctx, ticketId, REPAIR_OP.workPhotosAdded, { stage, photos })];
}

/**
 * Start (or resume, or reopen) work. Starting a servisan nobody holds, or someone else does, takes it
 * in the same command, so a technician picking a device off the shelf needs one tap. The first start needs at least one
 * `before` photo; a resume keeps the ones already taken and may add more.
 */
export async function startWorkHandler(
  input: z.output<typeof startWorkInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const ops: OpDraft[] = [];
  // Starting takes the servisan too: off the shelf, or over from whoever holds it.
  if (ticket.technicianId !== ctx.userId) ops.push(claimOp(ctx, ticket));
  ops.push(...workPhotosOp(ctx, ticket.id, 'before', input.beforePhotos));
  ops.push(ticketOp(ctx, ticket.id, REPAIR_OP.workStarted, {}));
  return { ops, result: { ticketId: ticket.id } };
}

/** Waiting for parts: what is awaited, and optionally the part from the store's Barang. */
export const markWaitingForPartsInput = ticketNoteInput
  .extend({
    part: z
      .object({ itemId: z.string().min(1), name: zRequiredText(200) })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();

export async function markWaitingForPartsHandler(
  input: z.output<typeof markWaitingForPartsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.workPaused, {
        note: input.note,
        ...(input.part === null ? {} : { part: input.part }),
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const markRepairedInput = z
  .object({
    ticketId: z.string().min(1),
    note: zText(2000).default(''),
    afterPhotos: zWorkPhotos.min(1),
    /** Why the phone came back: a warranty claim needs one, nothing else has one. */
    claimReason: zClaimReason.nullable().default(null),
  })
  .strict();

/**
 * Mark the repair done, with at least one `after` photo each time (owner decision). Whoever finishes
 * it holds it, so finishing a servisan someone else holds takes it over in the same command, as
 * starting does: the commission goes to whoever finished it (owner decision 2026-12-01).
 */
export async function markRepairedHandler(
  input: z.output<typeof markRepairedInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ...(ticket.technicianId === ctx.userId ? [] : [claimOp(ctx, ticket)]),
      ...workPhotosOp(ctx, ticket.id, 'after', input.afterPhotos),
      ticketOp(ctx, ticket.id, REPAIR_OP.markedRepaired, {
        note: input.note,
        claimReason: input.claimReason,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const markUnrepairableInput = z
  .object({
    ticketId: z.string().min(1),
    photos: zWorkPhotos.min(1),
    reason: z.enum(UNREPAIRABLE_REASONS),
    note: zText(2000).default(''),
  })
  .strict()
  .refine((input) => input.reason !== 'other' || input.note.trim() !== '', {
    path: ['note'],
    message: 'says why',
  });

/**
 * Give a phone back unrepaired, with a photo of why, at the store's own fee for that. As with
 * Selesai, whoever records it holds the servisan, so an owner is told who gave up on it.
 */
export async function markUnrepairableHandler(
  input: z.output<typeof markUnrepairableInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const fees = (await ctx.query(cancelFeesQuery, {})).rows[0]!;
  return {
    ops: [
      ...(ticket.technicianId === ctx.userId ? [] : [claimOp(ctx, ticket)]),
      ...workPhotosOp(ctx, ticket.id, 'after', input.photos),
      ticketOp(ctx, ticket.id, REPAIR_OP.unrepairableMarked, {
        reason: input.reason,
        note: input.note,
        fee: unrepairableFee(ticket, fees),
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

/** The status and technician changes a person may take back from the toast right after. */
const UNDOABLE_COMMAND_ENDS = [
  REPAIR_OP.ticketClaimed,
  REPAIR_OP.technicianAssigned,
  REPAIR_OP.workStarted,
  REPAIR_OP.workPaused,
  REPAIR_OP.markedRepaired,
] as const;

export const undoChangeInput = z
  .object({ ticketId: z.string().min(1), change: z.enum(UNDOABLE_COMMAND_ENDS) })
  .strict();
export type UndoChangeInput = z.input<typeof undoChangeInput>;

/**
 * Take back the person's latest change to the servisan, `change` being the op it ended with: every
 * op of that one command (they share its stamp). Whether it may be taken back is the op's rule.
 */
export async function undoChangeHandler(
  input: z.output<typeof undoChangeInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const latest = ticket.events.at(-1);
  if (latest === undefined || latest.kind !== input.change) {
    throw REPAIR_REFUSALS.refuseOnDevice('undoChangedSince');
  }
  const command = ticket.events.filter(
    (event) => event.at === latest.at && event.actorId === latest.actorId,
  );
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.changeReverted, {
        undoes: command.map((event) => event.id),
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

// ── owner ────────────────────────────────────────────────────────────────────────────────────

const zFeeInput = z.number().int().min(0).max(MAX_LINE_AMOUNT);

export const cancelTicketInput = z
  .object({
    ticketId: z.string().min(1),
    reason: zRequiredText(2000),
    /**
     * What the customer pays when the owner changed it; left out, the store's fee for the ticket's
     * stage as this device knows it now, so a fee that syncs in meanwhile is never undercut.
     */
    fee: zFeeInput.optional(),
  })
  .strict();

/**
 * Cancel an open ticket, owners only (the permission). A repaired phone can still be cancelled
 * when the customer won't pay or collect. Cancelling never moves the device: it stays "cancelled,
 * still in store" until handed back, and the handover shows the fee the customer signs for.
 */
export async function cancelTicketHandler(
  input: z.output<typeof cancelTicketInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const fees = (await ctx.query(cancelFeesQuery, {})).rows[0]!;
  const standardFee = standardCancelFee(ticket, fees);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.ticketCancelled, {
        reason: input.reason,
        fee: input.fee ?? standardFee,
        standardFee,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const changeCancelFeeInput = z
  .object({ ticketId: z.string().min(1), fee: zFeeInput, reason: zRequiredText(500) })
  .strict();

/**
 * An owner changes what a cancelled servisan costs (when: `cancelFeeChangedRule`). `fee` is what the
 * customer is billed in the end. Before a charge it is simply the fee. Once charged (it went home),
 * the bill follows it in the same step: a lower bill is taken off the charge (as "Kurangi tagihan"
 * does, so the fee stays what was charged), and a higher one raises the fee and charges the
 * difference. A customer who paid on a phone that had not heard of the cancel owes nothing more
 * once the bill is what they paid.
 */
export async function changeCancelFeeHandler(
  input: z.output<typeof changeCancelFeeInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  // Held here too: once charged, a lower fee is only a cut off the charge, which money's rules
  // judge as any Kurangi tagihan and would take on a servisan that is not cancelled.
  requireStep(ticket, 'cancelFee', ticket, REPAIR_OP.cancelFeeChanged);
  const money = await ticketMoney(ctx, ticket.id);
  const document = ticketDocument(ticket.id, ticket.ticketNumber);
  const feeOp = (fee: number) =>
    ticketOp(ctx, ticket.id, REPAIR_OP.cancelFeeChanged, { fee, reason: input.reason });
  const charge = (amount: number) =>
    chargeOp(
      ctx,
      document,
      amount,
      ticketCharge({ ...ticket, outcome: 'cancelled', cancelFee: input.fee })!.account,
    );
  if (money.charged === 0) {
    // Nothing charged yet: pickup charges the fee, unless the phone went home already.
    const ops = [feeOp(input.fee)];
    if (ticket.location === 'returned' && input.fee > 0) ops.push(charge(input.fee));
    return { ops, result: { ticketId: ticket.id } };
  }
  const billed = money.charged - money.reduced;
  if (input.fee === billed) {
    throw REPAIR_REFUSALS.refuseOnDevice('nothingChanged', {
      details: { field: 'fee', issue: 'the bill is already this' },
    });
  }
  const ops =
    input.fee < billed
      ? [reduceChargeOp(ctx, document, billed - input.fee, input.reason)]
      : [feeOp(input.fee + money.reduced), charge(input.fee - billed)];
  return { ops, result: { ticketId: ticket.id } };
}

export const setCancelFeesInput = z
  .object({ beforeWork: zFeeInput, afterWork: zFeeInput, unrepairable: zFeeInput })
  .strict();

/** Set this store's cancellation fees. Tickets already cancelled keep what they charged. */
export async function setCancelFeesHandler(
  input: z.output<typeof setCancelFeesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<CancelFees>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'beforeWork', issue: 'this device has no store' },
      'a store-less device cannot set cancellation fees',
    );
  }
  const current = (await ctx.query(cancelFeesQuery, {})).rows[0]!;
  if (
    current.beforeWork === input.beforeWork &&
    current.afterWork === input.afterWork &&
    current.unrepairable === input.unrepairable
  ) {
    throw nothingChanged('beforeWork');
  }
  const fees = { ...input };
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeCancelFeesChanged,
        entityType: REPAIR_STORE_CANCEL_FEES_ENTITY,
        entityId: ctx.storeId,
        payload: fees,
      }),
    ],
    result: fees,
  };
}

const zCheckedIds = z.array(z.string().min(1)).max(MAX_CHECKED_PHONES);

export const checkPhonesInput = z
  .object({
    found: zCheckedIds,
    missing: zCheckedIds,
    shelf: z.boolean(),
    /** Phones found that no servisan names. */
    unlisted: z.array(unlistedPhoneFoundPayload).max(MAX_UNLISTED_PHONES).default([]),
  })
  .strict();

/**
 * Record a check of the phones in the store: which servisan's phone was found on the shelf and
 * which was not. One phone found after a check is a check of its own, with that phone alone. Each
 * phone without a slip is noted by itself, also in a store that has no servisan to check.
 */
export function checkPhonesHandler(
  input: z.output<typeof checkPhonesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ checkId: string }>> {
  const checkId = ctx.newId();
  return Promise.resolve({
    ops: [
      ...(input.unlisted.length > 0 && input.found.length + input.missing.length === 0
        ? []
        : [
            ctx.op({
              type: REPAIR_OP.phonesChecked,
              entityType: REPAIR_PHONE_CHECK_ENTITY,
              entityId: checkId,
              payload: { found: input.found, missing: input.missing, shelf: input.shelf },
            }),
          ]),
      ...input.unlisted.map((phone) =>
        ctx.op({
          type: REPAIR_OP.unlistedPhoneFound,
          entityType: REPAIR_UNLISTED_PHONE_ENTITY,
          entityId: ctx.newId(),
          payload: phone,
        }),
      ),
    ],
    result: { checkId },
  });
}

export const setUncollectedDaysInput = z
  .object({ days: z.number().int().min(MIN_UNCOLLECTED_DAYS).max(MAX_UNCOLLECTED_DAYS) })
  .strict();

/** Set after how many days this store flags a ready phone nobody collected. Flagging only. */
export async function setUncollectedDaysHandler(
  input: z.output<typeof setUncollectedDaysInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ days: number }>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'days', issue: 'this device has no store' },
      'a store-less device cannot set when phones are flagged',
    );
  }
  const current = (await ctx.query(uncollectedDaysQuery, {})).rows[0]!;
  if (current.days === input.days) throw nothingChanged('days');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeUncollectedDaysChanged,
        entityType: REPAIR_STORE_UNCOLLECTED_ENTITY,
        entityId: ctx.storeId,
        payload: { days: input.days },
      }),
    ],
    result: { days: input.days },
  };
}

export const setLateDaysInput = storeLateDaysChangedPayload;

/** Set after how many days this store's unfinished servisan is late. Counting only. */
export async function setLateDaysHandler(
  input: z.output<typeof setLateDaysInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ days: number }>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'days', issue: 'this device has no store' },
      'a store-less device cannot set when servisan are late',
    );
  }
  const current = (await ctx.query(lateDaysQuery, {})).rows[0]!;
  if (current.days === input.days) throw nothingChanged('days');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeLateDaysChanged,
        entityType: REPAIR_STORE_LATE_ENTITY,
        entityId: ctx.storeId,
        payload: { days: input.days },
      }),
    ],
    result: { days: input.days },
  };
}

export const setTechnicianSkillsInput = storeSkillsChangedPayload;

/**
 * Set which repair types each of this store's technicians takes. A technician left out takes every
 * repair; the list is kept in a fixed order so the same choice never records a change.
 */
export async function setTechnicianSkillsHandler(
  input: z.output<typeof setTechnicianSkillsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ technicians: number }>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'technicians', issue: 'this device has no store' },
      'a store-less device cannot set which repairs its technicians take',
    );
  }
  const technicians = sortedSkills(input.technicians);
  const current = sortedSkills((await ctx.query(technicianSkillsQuery, {})).rows);
  if (JSON.stringify(current) === JSON.stringify(technicians)) throw nothingChanged('technicians');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeSkillsChanged,
        entityType: REPAIR_STORE_SKILLS_ENTITY,
        entityId: ctx.storeId,
        payload: { technicians },
      }),
    ],
    result: { technicians: technicians.length },
  };
}

export function sortedSkills(
  rows: readonly { readonly userId: string; readonly repairTypes: readonly string[] }[],
): { userId: string; repairTypes: string[] }[] {
  return rows
    .map((row) => ({ userId: row.userId, repairTypes: [...row.repairTypes].sort() }))
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}

export const setCustomerWaitingInput = z
  .object({ ticketId: z.string().min(1), waiting: z.boolean() })
  .strict();

/** The customer waits in the store for the phone, or has left and comes back for it later. */
export async function setCustomerWaitingHandler(
  input: z.output<typeof setCustomerWaitingInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  if (ticket.waiting === input.waiting) throw nothingChanged('waiting');
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.customerWaitingSet, { waiting: input.waiting })],
    result: { ticketId: ticket.id },
  };
}

export const setStoreMessagesInput = storeMessagesChangedPayload;

/** Turn the store's automatic WhatsApp on or off, and set what it may cost a month. */
export async function setStoreMessagesHandler(
  input: z.output<typeof setStoreMessagesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<StoreMessages>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'sends', issue: 'this device has no store' },
      'a store-less device cannot set its automatic messages',
    );
  }
  const current = (await ctx.query(storeMessagesQuery, {})).rows[0]!;
  if (current.sends === input.sends && current.monthlyLimit === input.monthlyLimit) {
    throw nothingChanged('sends');
  }
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeMessagesChanged,
        entityType: REPAIR_STORE_MESSAGES_ENTITY,
        entityId: ctx.storeId,
        payload: { ...input },
      }),
    ],
    result: input,
  };
}

export const setMessagesAgreedInput = z
  .object({ ticketId: z.string().min(1), agreed: z.boolean() })
  .strict();

/** The customer said yes or no to automatic messages after intake. */
export async function setMessagesAgreedHandler(
  input: z.output<typeof setMessagesAgreedInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  if (ticket.messagesAgreed === input.agreed) throw nothingChanged('agreed');
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.messagesAgreedSet, { agreed: input.agreed })],
    result: { ticketId: ticket.id },
  };
}

export const recordPriceAskedInput = z.object({ ticketId: z.string().min(1) }).strict();

/** Log that WhatsApp was opened to ask the customer about a price, so the server does not ask too. */
export async function recordPriceAskedHandler(
  input: z.output<typeof recordPriceAskedInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const { quoteLines } = ticket;
  const lineIds = quoteLines
    .filter((line) => line.status === 'proposed')
    .slice(-MAX_ASKED_LINES)
    .map((line) => line.id);
  if (lineIds.length === 0) {
    throw new DomainError(
      'INVALID_TRANSITION',
      { field: 'ticketId', issue: 'no price change waits for the customer' },
      'nothing to ask the customer about',
    );
  }
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.priceChangeAsked, { lineIds })],
    result: { ticketId: ticket.id },
  };
}

export const setReminderSettingsInput = storeRemindersChangedPayload;

/** Set when this store reminds customers about a phone, and the review ask after pickup. */
export async function setReminderSettingsHandler(
  input: z.output<typeof setReminderSettingsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<ReminderSettings>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'pickupDays', issue: 'this device has no store' },
      'a store-less device cannot set its reminders',
    );
  }
  const current = (await ctx.query(reminderSettingsQuery, {})).rows[0]!;
  if (sameReminderSettings(current, input)) throw nothingChanged('pickupDays');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeRemindersChanged,
        entityType: REPAIR_STORE_REMINDERS_ENTITY,
        entityId: ctx.storeId,
        payload: { ...input },
      }),
    ],
    result: input,
  };
}

const REMINDER_OP = {
  pickup: REPAIR_OP.pickupReminded,
  review: REPAIR_OP.reviewAsked,
  warranty: REPAIR_OP.warrantyReminded,
  checkIn: REPAIR_OP.checkInAsked,
} as const;

export const recordReminderInput = z
  .object({
    ticketId: z.string().min(1),
    about: z.enum(['pickup', 'review', 'warranty', 'checkIn']),
  })
  .strict();

/**
 * Log that WhatsApp was opened to remind the customer about their phone, or to ask for a review
 * after pickup. The person still presses send; the board counts the reminder from this tap.
 */
export async function recordReminderHandler(
  input: z.output<typeof recordReminderInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const type = REMINDER_OP[input.about];
  return { ops: [ticketOp(ctx, ticket.id, type, {})], result: { ticketId: ticket.id } };
}

const quoteChangeFields = {
  ticketId: z.string().min(1),
  kind: z.enum(QUOTE_LINE_KINDS),
  description: zRequiredText(200),
  amount: zAmountInput,
  reason: zRequiredText(2000),
};

export const proposeQuoteChangeInput = z.object(quoteChangeFields).strict();

/** A technician's suggested price change; it does not count until the cashier applies it. */
export async function proposeQuoteChangeHandler(
  input: z.output<typeof proposeQuoteChangeInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; lineId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const lineId = ctx.newId();
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.quoteChangeProposed, {
        lineId,
        kind: input.kind,
        description: input.description,
        amount: input.amount,
        reason: input.reason,
      }),
    ],
    result: { ticketId: ticket.id, lineId },
  };
}

export const offerPriceChoicesInput = z
  .object({
    ticketId: z.string().min(1),
    choices: z
      .array(
        z
          .object({
            description: zRequiredText(200),
            amount: zAmountInput.positive(),
            /** The repair type and grade it settles; null where the price names none. */
            repairType: z.object({ item: z.string(), grade: z.string() }).strict().nullable(),
          })
          .strict(),
      )
      .min(PRICE_CHOICES_MIN)
      .max(PRICE_CHOICES_MAX),
  })
  .strict();

/** Offer the customer two or three prices to pick from; none counts until they pick. */
export async function offerPriceChoicesHandler(
  input: z.output<typeof offerPriceChoicesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const offered = storeIntakeOptions(await loadIntakeOptions(ctx));
  const choices = input.choices.map(({ description, amount, repairType }) => ({
    lineId: ctx.newId(),
    description,
    amount,
    repairType:
      repairType === null
        ? null
        : repairTypesOrRefuse(
            recordRepairTypes(
              [repairType.item],
              offered.repairTypes,
              ticket.repairTypes,
              { [repairType.item]: repairType.grade },
              offered.grades,
            ),
          )[0]!,
  }));
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.priceChoicesOffered, { choices })],
    result: { ticketId: ticket.id },
  };
}

export const changeQuoteInput = z
  .object({ ...quoteChangeFields, customerAgreed: z.boolean() })
  .strict();

export async function changeQuoteHandler(
  input: z.output<typeof changeQuoteInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; lineId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const lineId = ctx.newId();
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.quoteChanged, {
        lineId,
        kind: input.kind,
        description: input.description,
        amount: input.amount,
        reason: input.reason,
        customerAgreed: input.customerAgreed,
        fromProposal: false,
        // Not agreed yet: it waits for the customer's answer and does not count until then.
        waitsForCustomer: !input.customerAgreed,
      }),
    ],
    result: { ticketId: ticket.id, lineId },
  };
}

export const correctPriceInput = z
  .object({
    ticketId: z.string().min(1),
    lineId: z.string().min(1),
    /** What the line counted at when its price was put right. */
    was: zAmountInput,
    amount: zAmountInput,
    reason: zRequiredText(2000),
    customerAgreed: z.boolean(),
  })
  .strict();

/** A mistyped price put right on its own line; the history keeps what it was. */
export async function correctPriceHandler(
  input: z.output<typeof correctPriceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; lineId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const line = requireCorrectable(
    ticket,
    ticket.quoteLines.find((candidate) => candidate.id === input.lineId),
    input,
  );
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.quoteCorrected, {
        lineId: line.id,
        description: line.description,
        was: input.was,
        amount: input.amount,
        reason: input.reason,
        customerAgreed: input.customerAgreed,
      }),
    ],
    result: { ticketId: ticket.id, lineId: line.id },
  };
}

/** The open proposal `lineId`: the command needs its kind and wording to apply it. */
function findProposal(ticket: TicketDetailRow, lineId: string, event: string) {
  const line = ticket.quoteLines.find((candidate) => candidate.id === lineId);
  requireProposal(ticket, line, lineId, event);
  return line!;
}

export const applyProposalInput = z
  .object({
    ticketId: z.string().min(1),
    lineId: z.string().min(1),
    /** A price change counts only once the customer agreed (product-scope.md, price changes). */
    customerAgreed: z.literal(true),
    /** The cashier may settle on a different description or amount than proposed. */
    description: zRequiredText(200).optional(),
    amount: zAmountInput.optional(),
    note: zText(2000).default(''),
  })
  .strict();

export async function applyProposalHandler(
  input: z.output<typeof applyProposalInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; lineId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const proposal = findProposal(ticket, input.lineId, REPAIR_OP.quoteChanged);
  const amount = input.amount ?? proposal.amount;
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.quoteChanged, {
        lineId: proposal.id,
        kind: proposal.kind,
        description: input.description ?? proposal.description,
        amount,
        reason: input.note === '' ? (proposal.reason ?? proposal.description) : input.note,
        customerAgreed: input.customerAgreed,
        fromProposal: true,
        waitsForCustomer: false,
      }),
    ],
    result: { ticketId: ticket.id, lineId: proposal.id },
  };
}

export const changeReadyByInput = z
  .object({ ticketId: z.string().min(1), estimatedReadyAt: z.number().int().nullable() })
  .strict();

/** The phone is promised for another day, or for none while nobody can say. */
export async function changeReadyByHandler(
  input: z.output<typeof changeReadyByInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  if (ticket.estimatedReadyAt === input.estimatedReadyAt) throw nothingChanged('estimatedReadyAt');
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.readyByChanged, {
        estimatedReadyAt: input.estimatedReadyAt,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const addNoteInput = z
  .object({ ticketId: z.string().min(1), note: zRequiredText(2000) })
  .strict();

export async function addNoteHandler(
  input: z.output<typeof addNoteInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.noteAdded, { note: input.note })],
    result: { ticketId: ticket.id },
  };
}

export const setShopDamageInput = z
  .object({ ticketId: z.string().min(1), damage: zShopDamage.nullable() })
  .strict();

/** What the shop broke, in place of what stood; null takes it away. */
export async function setShopDamageHandler(
  input: z.output<typeof setShopDamageInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  if (sameDamage(input.damage, shopDamage(ticket))) throw nothingChanged('damage');
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.shopDamageSet, { damage: input.damage })],
    result: { ticketId: ticket.id },
  };
}

export const agreeRisksInput = z
  .object({ ticketId: z.string().min(1), agreed: zAgreedRisks })
  .strict();

/** What the customer agrees to now, in place of what stood. */
export async function agreeRisksHandler(
  input: z.output<typeof agreeRisksInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  if (sameRisks(input.agreed, agreedRisks(ticket) ?? NO_RISKS)) throw nothingChanged('agreed');
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.risksAgreed, { agreed: sortedRisks(input.agreed) })],
    result: { ticketId: ticket.id },
  };
}

export const logCallInput = z
  .object({
    ticketId: z.string().min(1),
    /** The number rung: the customer's own, or their other one. */
    phone: zPhone.refine((phone) => phone !== null, { message: 'which number was rung' }),
    answered: z.boolean(),
    note: zText(2000).default(''),
  })
  .strict();

export async function logCallHandler(
  input: z.output<typeof logCallInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.customerCalled, {
        phone: input.phone,
        answered: input.answered,
        note: input.note,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const declineProposalInput = z
  .object({ ticketId: z.string().min(1), lineId: z.string().min(1), note: zText(2000).default('') })
  .strict();

export async function declineProposalHandler(
  input: z.output<typeof declineProposalInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; lineId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.quoteProposalDeclined, {
        lineId: input.lineId,
        note: input.note,
      }),
    ],
    result: { ticketId: ticket.id, lineId: input.lineId },
  };
}

export const returnDeviceInput = z
  .object({
    ticketId: z.string().min(1),
    handoverPhoto: zMediaRef,
    signature: zMediaRef,
    /** The photo of the paper they signed, when it was on paper. */
    signaturePaper: zMediaRef.nullable().default(null),
    note: zText(2000).default(''),
    /** What the customer pays now, in one or more methods. */
    payments: z.array(zPaymentInput).max(10).default([]),
    /** An owner lets the phone go before it is paid in full, and says why: a debt. */
    unpaidReason: zText(2000)
      .nullable()
      .default(null)
      .transform((reason) => (reason === null || reason === '' ? null : reason)),
    /** What the counter went through with the customer (`handoverChecklist`), ticked or not. */
    checklist: z
      .array(zHandoverCheck)
      .max(MAX_OPTIONS + 50)
      .default([]),
    /** Who took the phone, when not its customer. */
    collectedBy: zText(200)
      .nullable()
      .default(null)
      .transform((name) => (name === null || name === '' ? null : name)),
  })
  .strict();
export type ReturnDeviceInput = z.input<typeof returnDeviceInput>;

/**
 * Money handed back at the counter, through the accounts that overpaid as the money rule reads
 * them (`refundSplit`), as the handover screens show it (`TicketDetailRow.refunds`). The bill is
 * what the servisan is charged once this handover's charge is recorded; `extra` are the payments
 * taken now.
 */
export function refundsFor(
  money: DocumentMoney,
  credit: number,
  bill: number,
  extra: readonly { account: string; amount: number }[] = [],
): { account: string; amount: number }[] {
  return refundSplit(
    [
      ...money.entries,
      ...extra.map((payment) => ({ ...payment, kind: 'payment_received', voidedBy: null })),
    ],
    credit,
    bill,
  );
}

/**
 * Hand the device back, with a photo and the customer's signature (when: `deviceReturnedRule`).
 * The servisan is charged what it costs, the customer pays the rest, and what they paid beyond
 * it goes back through the accounts it came in by. Only an owner lets it go unpaid.
 */
export async function returnDeviceHandler(
  input: z.output<typeof returnDeviceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string; refundedFrom: readonly string[] }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const ops: OpDraft[] = [];
  /** The accounts money went back to the customer from. */
  const refundedFrom: string[] = [];
  let balance = 0;
  /** What the servisan comes to: the other store's bill, on a phone of theirs. */
  let billed = 0;
  // A phone that cannot leave yet is left to `deviceReturnedRule` to refuse, in its own words.
  const settles = readyToCollect(ticket);
  if (settles) {
    const document = ticketDocument(ticket.id, ticket.ticketNumber);
    const money = await ticketMoney(ctx, ticket.id);
    // `settles` means the outcome is settled, so there is a charge.
    const charge = ticketCharge(ticket)!;
    const toCharge = Math.max(0, charge.amount - money.charged);
    if (toCharge > 0) ops.push(chargeOp(ctx, document, toCharge, charge.account));
    for (const payment of input.payments) ops.push(paymentOp(ctx, document, payment));

    const paidNow = input.payments.reduce((sum, payment) => sum + payment.amount, 0);
    balance = money.balance + toCharge - paidNow;
    billed = money.charged + toCharge - money.reduced;
    if (balance < 0) {
      for (const refund of refundsFor(money, -balance, billed, input.payments)) {
        refundedFrom.push(refund.account);
        ops.push(
          refundOp(ctx, document, { ...refund, reason: HANDOVER_REFUND_REASON, reference: null }),
        );
      }
    }
  }

  ops.push(
    ticketOp(ctx, ticket.id, REPAIR_OP.deviceReturned, {
      handoverPhoto: input.handoverPhoto,
      signature: input.signature,
      signaturePaper: input.signaturePaper,
      note: input.note,
      unpaidReason: balance > 0 ? input.unpaidReason : null,
      checklist: input.checklist,
      collectedBy: input.collectedBy,
    }),
  );
  if (ticket.forStore !== null) {
    ops.push(
      storeJobOp(ctx, ticket.forStore.id, REPAIR_OP.storeJobReturned, {
        fromStoreId: ticket.forStore.fromStoreId,
        price: billed,
        repaired: ticket.outcome === 'repaired',
      }),
    );
  }
  return { ops, result: { ticketId: ticket.id, refundedFrom } };
}

export const undoHandoverInput = z
  .object({ ticketId: z.string().min(1), reason: zRequiredText(500) })
  .strict();

/**
 * An owner takes back a handover recorded by mistake (the wrong servisan, the phone still on the
 * shelf). The phone is in the store again and can be handed over properly; the payments stay on
 * this servisan, and one booked here by mistake is cancelled in Kas, under its own rules.
 */
export async function undoHandoverHandler(
  input: z.output<typeof undoHandoverInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.handoverReversed, { reason: input.reason })],
    result: { ticketId: ticket.id },
  };
}

export const releaseDeviceInput = z
  .object({
    ticketId: z.string().min(1),
    reason: zRequiredText(500),
    photo: zMediaRef,
    /** The customer's, when they gave the phone to the shop: then it need not have waited. */
    signature: zMediaRef.nullable().default(null),
    /** The photo of the paper they signed, when it was on paper. */
    signaturePaper: zMediaRef.nullable().default(null),
  })
  .strict();

/**
 * Lepas HP: an owner lets go of a finished phone nobody collected, with why and a photo of it. It
 * charges nothing; what was paid stays paid (repair.device_released).
 */
export async function releaseDeviceHandler(
  input: z.output<typeof releaseDeviceInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.deviceReleased, {
        reason: input.reason,
        photo: input.photo,
        signature: input.signature,
        signaturePaper: input.signaturePaper,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const sendDeviceOutInput = z
  .object({
    ticketId: z.string().min(1),
    to: zRequiredText(200),
    phone: zPhone.default(null),
    note: zText(2000).default(''),
    photo: zMediaRef,
    /** Whether whoever sends it out takes the servisan too, while nobody holds it. */
    takes: z.boolean().default(false),
    /** Another of the business's stores, when it is the one to repair it (`to` is its name). */
    toStoreId: z.string().min(1).nullable().default(null),
  })
  .strict();

/**
 * Servis di luar: the phone leaves for someone else to repair. A technician sending out a servisan
 * nobody holds takes it in the same command (`takes`), so it stays theirs to follow.
 */
export async function sendDeviceOutHandler(
  input: z.output<typeof sendDeviceOutInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ...(input.takes && ticket.technicianId === null ? [claimOp(ctx, ticket)] : []),
      ticketOp(ctx, ticket.id, REPAIR_OP.deviceSentOut, {
        to: input.to,
        phone: input.phone,
        note: input.note,
        photo: input.photo,
      }),
      ...(input.toStoreId === null
        ? []
        : [
            storeJobOp(ctx, ctx.newId(), REPAIR_OP.storeJobSent, {
              toStoreId: input.toStoreId,
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              device: {
                brand: ticket.deviceBrand,
                model: ticket.deviceModel,
                color: ticket.deviceColor,
                imei: ticket.deviceImei,
                passcode: ticket.devicePasscode,
              },
              complaint: ticket.complaint,
              note: input.note,
              claimOf: ticket.claimOfTicketId,
            }),
          ]),
    ],
    result: { ticketId: ticket.id },
  };
}

export const takeDeviceBackInput = z
  .object({
    ticketId: z.string().min(1),
    note: zText(2000).default(''),
    /** What whoever had it asks for the repair; null while that is not known yet. */
    price: zOutsidePrice.nullable().default(null),
  })
  .strict();

/** The phone sent out is in the store again; the servisan goes on where it was. */
export async function takeDeviceBackHandler(
  input: z.output<typeof takeDeviceBackInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.deviceCameBack, {
        note: input.note,
        // The rule refuses the step on a phone nobody has out; the name only fills its payload.
        from: ticket.outTo ?? '-',
        price: takenBackPrice(ticket.storeJob, input.price),
        storeJobId: ticket.storeJob?.id ?? null,
        trip: openTrip(ticket.events)?.id ?? ticket.id,
      }),
      ...closesStoreJob(ctx, ticket),
    ],
    result: { ticketId: ticket.id },
  };
}

export const priceOutsideJobInput = z
  .object({ ticketId: z.string().min(1), jobId: z.string().min(1), price: zOutsidePrice })
  .strict();

/** What an outside technician asks for a repair of theirs, said after the phone came back. */
export async function priceOutsideJobHandler(
  input: z.output<typeof priceOutsideJobInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  return Promise.resolve({
    ops: [
      ticketOp(ctx, input.ticketId, REPAIR_OP.outsidePriced, {
        jobId: input.jobId,
        price: input.price,
      }),
    ],
    result: { ticketId: input.ticketId },
  });
}

export const markDeviceLostInput = z
  .object({
    ticketId: z.string().min(1),
    reason: zRequiredText(500),
    settlement: zRequiredText(500).optional(),
  })
  .strict();

/**
 * HP hilang: an owner closes a servisan whose phone is truly gone, with why and, when settled, how
 * the customer was. It charges nothing (repair.device_lost).
 */
export async function markDeviceLostHandler(
  input: z.output<typeof markDeviceLostInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const payload =
    input.settlement === undefined
      ? { reason: input.reason }
      : { reason: input.reason, settlement: input.settlement };
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.deviceLost, payload), ...closesStoreJob(ctx, ticket)],
    result: { ticketId: ticket.id },
  };
}

export const reopenCancelledInput = z
  .object({ ticketId: z.string().min(1), reason: zRequiredText(500) })
  .strict();

/** Buka lagi: an owner takes a cancel back (when: `ticketReopenedRule`). */
export async function reopenCancelledHandler(
  input: z.output<typeof reopenCancelledInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.ticketReopened, { reason: input.reason })],
    result: { ticketId: ticket.id },
  };
}

export const correctTicketDetailsInput = z
  .object({
    ticketId: z.string().min(1),
    // Typed details, or a customer picked from the store's list (intake's "Pakai").
    customer: z
      .union([
        z.object({ name: zRequiredText(200), phone: zPhone }).strict(),
        z.object({ customerId: z.string().min(1) }).strict(),
      ])
      .optional(),
    device: z
      .object({
        brand: zRequiredText(100),
        model: zRequiredText(100),
        color: zText(200),
        imei: zImei,
      })
      .strict()
      .optional(),
    passcode: z
      .string()
      .max(200)
      .nullable()
      .optional()
      .transform((value) => (value === '' ? null : value)),
    complaint: zRequiredText(2000).optional(),
    peripherals: z.array(zRecordedOption).max(50).optional(),
    /** The customer's other number; null takes it away. */
    otherPhone: zPhone.optional(),
    reason: zText(500).default(''),
  })
  .strict();
export type CorrectTicketDetailsInput = z.input<typeof correctTicketDetailsInput>;

/**
 * The counter corrects what intake wrote down while the phone is in the store: the customer's
 * name or number, the phone itself, its lock, the complaint, what was left with it. Only what
 * differs is sent, and the servisan's history lists each change with what it was before.
 */
export async function correctTicketDetailsHandler(
  input: z.output<typeof correctTicketDetailsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const changes: Record<string, unknown> = {};
  const ops: OpDraft[] = [];
  // A picked customer moves the servisan to them, whatever their details say.
  if (
    input.customer !== undefined &&
    'customerId' in input.customer &&
    input.customer.customerId !== ticket.customerId
  ) {
    // Throws ENTITY_NOT_FOUND for a customer not visible in this store.
    const picked = (await ctx.query(getCustomerQuery, { customerId: input.customer.customerId }))
      .rows[0]!;
    changes['customer'] = { name: picked.name, phone: picked.phone };
    changes['customerId'] = picked.id;
  }
  const customer =
    input.customer !== undefined && 'name' in input.customer ? input.customer : undefined;
  const customerChanged =
    customer !== undefined &&
    (customer.name !== ticket.customerName || customer.phone !== ticket.customerPhone);
  // The customer's own record is corrected only when this servisan is all it names: another
  // servisan of theirs would be renamed too, and intake may have picked the wrong person. Then the
  // servisan moves to the customer the details name, found or made like at intake.
  const said: CustomerSaid = { name: ticket.customerName, phone: ticket.customerPhone };
  if (customerChanged) {
    const known = await findSameCustomer(ctx, customer);
    // Joined into another record: theirs is no record this servisan alone may rename.
    const joined = ticket.keptCustomerId !== ticket.customerId;
    if (known !== null && known.id !== ticket.keptCustomerId) {
      // Moved to the customer the details name, the history says them as their record reads.
      const record = (await ctx.query(getCustomerQuery, { customerId: known.id })).rows[0]!;
      changes['customer'] = { name: record.name, phone: record.phone };
      changes['customerId'] = known.id;
    } else if (known === null || !joined) {
      changes['customer'] = customer;
      // Spelled the way this record already is: renamed in place. Otherwise a shared record moves
      // this servisan to a new customer, made like at intake.
      const shared =
        known === null &&
        (joined ||
          (await ctx.query(countTicketsQuery, { filter: { customerId: ticket.customerId } }))
            .rows[0]!.count > 1);
      if (shared) {
        const customerId = ctx.newId();
        changes['customerId'] = customerId;
        ops.push(
          ctx.op({
            type: REPAIR_OP.customerRegistered,
            entityType: REPAIR_CUSTOMER_ENTITY,
            entityId: customerId,
            payload: { name: customer.name, phone: customer.phone },
          }),
        );
      } else {
        changes['customer'] = customerChange(said, customer);
        changes['customerWas'] = customerChange(customer, said);
      }
    }
  }
  if (changes['customer'] !== undefined) {
    changes['customerOf'] = ticket.customerId;
    changes['customerWas'] ??= said;
  }
  if (input.device !== undefined) {
    const catalog = (
      await ctx.query(findDeviceModelQuery, {
        brand: input.device.brand,
        model: input.device.model,
      })
    ).rows[0];
    const device =
      catalog === undefined
        ? input.device
        : { ...input.device, brand: catalog.brand, model: catalog.model };
    if (
      device.brand !== ticket.deviceBrand ||
      device.model !== ticket.deviceModel ||
      device.color !== ticket.deviceColor ||
      device.imei !== ticket.deviceImei
    ) {
      changes['device'] = device;
    }
  }
  if (input.passcode !== undefined && input.passcode !== ticket.devicePasscode) {
    changes['passcode'] = input.passcode;
  }
  if (input.complaint !== undefined && input.complaint !== ticket.complaint) {
    changes['complaint'] = input.complaint;
  }
  if (
    input.peripherals !== undefined &&
    JSON.stringify(input.peripherals) !== JSON.stringify(ticket.peripherals)
  ) {
    changes['peripherals'] = input.peripherals;
  }
  if (input.otherPhone !== undefined && input.otherPhone !== otherPhone(ticket)) {
    ops.push(ticketOp(ctx, ticket.id, REPAIR_OP.otherPhoneSet, { phone: input.otherPhone }));
    if (Object.keys(changes).length === 0) return { ops, result: { ticketId: ticket.id } };
  }
  if (Object.keys(changes).length === 0) throw nothingChanged('device');
  ops.push(
    ticketOp(ctx, ticket.id, REPAIR_OP.ticketDetailsCorrected, {
      ...changes,
      reason: input.reason,
    }),
  );
  // Without a move the customer's own entry renames them, beside the servisan's, which only says it
  // in the history: whatever servisan another device moves meanwhile, that customer alone changes.
  if (customerChanged && changes['customerId'] === undefined) {
    ops.push(
      ctx.op({
        type: REPAIR_OP.customerDetailsCorrected,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: ticket.customerId,
        payload: customerChange(said, customer),
      }),
    );
  }
  return { ops, result: { ticketId: ticket.id } };
}

// ── down payment, printing and the store's slip settings ──────────────────────────────────────

export const recordDownPaymentInput = z
  .object({
    ticketId: z.string().min(1),
    amount: z.number().int().min(1).max(MAX_LINE_AMOUNT),
    /** `customerDeposits`: from the deposit of the servisan's customer. */
    account: zPaymentAccountRef.default(CASH_ACCOUNT),
    reference: zReference,
  })
  .strict();

/**
 * A down payment taken after intake, while the servisan is open, into the money ledger. Lowering
 * it afterwards is an owner's correction, since a lower figure is how cash would go missing.
 */
export async function recordDownPaymentHandler(
  input: z.output<typeof recordDownPaymentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  requireStep(ticket, 'downPayment', ticket, REPAIR_OP.downPaymentReceived);
  checkDownPayment((ticket.downPayment ?? 0) + input.amount, ticket.quoteTotal);
  return {
    ops: [
      paymentOp(ctx, ticketDocument(ticket.id, ticket.ticketNumber), {
        ...paidThrough(input.account, ticket.customerId),
        amount: input.amount,
        reference: input.reference,
        tendered: null,
      }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const correctDownPaymentInput = z
  .object({
    ticketId: z.string().min(1),
    /** What the down payment should be; 0 removes it. */
    amount: z.number().int().min(0).max(MAX_LINE_AMOUNT),
    // The voids carry it, and a money reason is at most 500.
    reason: zRequiredText(500),
    /**
     * More paid: how the rest came in. Less: the method of the payment that was wrong, or the one
     * all of it really came by. The only method used when not said; with several it must be.
     */
    account: zPaymentAccountRef.optional(),
    reference: zReference,
  })
  .strict();
export type CorrectDownPaymentInput = z.input<typeof correctDownPaymentInput>;

/**
 * An owner corrects a down payment, with a reason (`downPaymentFix`). Raising it keeps the payments
 * taken so far and records only the difference. Lowering it voids the payments of the method that
 * was wrong, as far as the drop needs, and records what is left of them, so what came through any
 * other method stays where it is.
 */
export async function correctDownPaymentHandler(
  input: z.output<typeof correctDownPaymentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  const details = { entityType: REPAIR_TICKET_ENTITY, entityId: ticket.id };
  // After pickup the DP is part of the bill the customer paid.
  if (ticket.location === 'returned') throw REPAIR_REFUSALS.refuseOnDevice('returned', { details });
  // Let go of or lost, the servisan is settled for good; money back goes through Kas.
  if (ticket.location === 'released' || ticket.location === 'lost') {
    throw REPAIR_REFUSALS.refuseOnDevice('closedDownPayment', { details });
  }
  if ((ticket.downPayment ?? 0) === input.amount) throw nothingChanged('amount');
  const money = await ticketMoney(ctx, ticket.id);
  const live = money.entries.filter(
    (entry) => entry.kind === 'payment_received' && entry.voidedAt === null,
  );
  const fix = downPaymentFix(live, input);
  const refused = downPaymentFixRefusal(fix, {
    charged: money.charged,
    refunded: money.entries.some((entry) => entry.kind === 'refund_paid'),
  });
  if (refused !== null) throw REPAIR_REFUSALS.refuseOnDevice(refused, { details });
  const pay = (
    paying: { readonly amount: number; readonly account: string | null },
    reference: string | null,
    replaces?: string,
  ): OpDraft =>
    paymentOp(ctx, ticketDocument(ticket.id, ticket.ticketNumber), {
      ...paidThrough(paying.account ?? CASH_ACCOUNT, ticket.customerId),
      amount: paying.amount,
      reference,
      tendered: null,
      ...(replaces === undefined ? {} : { replaces }),
    });
  const typed = input.account === undefined ? (live[0]?.reference ?? null) : input.reference;
  const result = { ticketId: ticket.id };
  if (fix.kind === 'add') return { ops: [pay(fix, typed)], result };
  if (fix.kind !== 'replace') return { ops: [], result };
  const voids = fix.voiding.map((entry) => voidOp(ctx, entry.id, input.reason));
  const { paying } = fix;
  if (paying === null) return { ops: voids, result };
  // What the deposit paid goes back to it first, then the right amount is taken out.
  if (paying.account === SYSTEM_ACCOUNT.customerDeposits) {
    return { ops: [...voids, pay(paying, typed)], result };
  }
  // Recorded first, in place of the one it lowers, so a limited role's refund limit counts only
  // what the DP went down by there. Among several payments, that one keeps its own reference.
  const { replaces } = paying;
  const reference = replaces === null || live.length === 1 ? typed : replaces.reference;
  return { ops: [pay(paying, reference, replaces?.id), ...voids], result };
}

export const recordSlipPrintedInput = z
  .object({ ticketId: z.string().min(1), slip: z.enum(SLIP_KINDS) })
  .strict();

/**
 * Log that a slip was printed or shared, so the next one says "Cetak ulang". The handover slip is
 * the customer's bill and receipt, so it exists only once the phone is ready to collect or gone.
 */
export async function recordSlipPrintedHandler(
  input: z.output<typeof recordSlipPrintedInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.slipPrinted, { slip: input.slip })],
    result: { ticketId: ticket.id },
  };
}

export const changeClaimReasonInput = z
  .object({ ticketId: z.string().min(1), claimReason: zClaimReason })
  .strict();

/** Put right why a warranty claim's phone came back. */
export async function changeClaimReasonHandler(
  input: z.output<typeof changeClaimReasonInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [
      ticketOp(ctx, ticket.id, REPAIR_OP.claimReasonChanged, { claimReason: input.claimReason }),
    ],
    result: { ticketId: ticket.id },
  };
}

export const markPartGradesCheckedInput = z.object({ ticketId: z.string().min(1) }).strict();

/** Parts taken in another Kualitas than agreed were looked at: the servisan leaves Perlu dicek. */
export async function markPartGradesCheckedHandler(
  input: z.output<typeof markPartGradesCheckedInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ ticketId: string }>> {
  const ticket = await loadTicket(ctx, input.ticketId);
  return {
    ops: [ticketOp(ctx, ticket.id, REPAIR_OP.partGradesChecked, {})],
    result: { ticketId: ticket.id },
  };
}

/** Text over several lines; blank saves as none. */
const zOptionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform((text) => (text === null || text.trim() === '' ? null : text.trim()));

export const setPrintSettingsInput = z
  .object({
    /** Empty prints the store's own name. */
    name: z
      .string()
      .max(100)
      .transform((name) => (name.trim() === '' ? null : name.trim())),
    address: zText(300),
    phone: zText(100),
    /** Left out keeps the logo as it is; null removes it. */
    logo: zMediaRef.nullable().optional(),
    logoOnDotMatrix: z.boolean(),
    /** Empty or null prints the app's default terms. */
    intakeTerms: zOptionalText(MAX_TERMS),
    handoverTerms: zOptionalText(MAX_TERMS),
    /** Empty or null prints the app's thanks. */
    receiptNote: zOptionalText(MAX_RECEIPT_NOTE),
  })
  .strict();
export type SetPrintSettingsInput = z.input<typeof setPrintSettingsInput>;

function samePrintSettings(
  current: PrintSettings,
  next: z.output<typeof setPrintSettingsInput>,
): boolean {
  return (
    current.name === next.name &&
    current.address === next.address &&
    current.phone === next.phone &&
    (next.logo === undefined || (current.logo?.mediaId ?? null) === (next.logo?.mediaId ?? null)) &&
    current.logoOnDotMatrix === next.logoOnDotMatrix &&
    current.intakeTerms === next.intakeTerms &&
    current.handoverTerms === next.handoverTerms &&
    current.receiptNote === next.receiptNote
  );
}

/** Set what this store's slips print at the top and in their terms. Printed paper is unchanged. */
export async function setPrintSettingsHandler(
  input: z.output<typeof setPrintSettingsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ storeId: string }>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'name', issue: 'this device has no store' },
      'a store-less device cannot set print settings',
    );
  }
  const current = (await ctx.query(printSettingsQuery, {})).rows[0]!;
  if (samePrintSettings(current, input)) throw nothingChanged('name');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storePrintSettingsChanged,
        entityType: REPAIR_STORE_PRINT_SETTINGS_ENTITY,
        entityId: ctx.storeId,
        payload: input as unknown as Record<string, unknown>,
      }),
    ],
    result: { storeId: ctx.storeId },
  };
}

// ── intake options (the owner's lists) ────────────────────────────────────────────────────────

async function loadIntakeOptions(ctx: CommandContext): Promise<IntakeOptionSettings> {
  return (await ctx.query(intakeOptionSettingsQuery, {})).rows[0]!;
}

function nothingChanged(field: string): DomainError {
  return new DomainError(
    'VALIDATION_FAILED',
    { field, issue: 'nothing changed' },
    'the saved list is identical to the current one',
  );
}

export const changeIntakeOptionsInput = z
  .object({
    list: z.enum(INTAKE_OPTION_LISTS),
    /** The whole list in order. A new item has no id yet; one is minted here. */
    items: z
      .array(
        z
          .object({
            id: zOptionId.nullable(),
            /** What the owner typed; null keeps a built-in item's app name. */
            label: z.string().trim().max(200).nullable(),
            /** A repair type's warranty, whether it needs an ownership video, and its grades. */
            warrantyDays: z.number().int().optional(),
            needsVideo: z.boolean().optional(),
            grades: z
              .array(z.object({ id: zOptionId, warrantyDays: z.number().int() }).strict())
              .max(MAX_OPTIONS)
              .optional(),
          })
          .strict(),
      )
      .max(MAX_OPTIONS),
  })
  .strict();

/** Replace one franchise list (tenant-wide: every store's intake follows it after sync). */
export async function changeIntakeOptionsHandler(
  input: z.output<typeof changeIntakeOptionsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ list: IntakeOptionList }>> {
  const items: IntakeOption[] = input.items.map(
    ({ id, label, warrantyDays, needsVideo, grades }) => ({
      id: id ?? ctx.newId(),
      label,
      ...(warrantyDays === undefined ? {} : { warrantyDays }),
      ...(needsVideo === undefined ? {} : { needsVideo }),
      ...(grades === undefined ? {} : { grades }),
    }),
  );
  const problems = intakeListProblems(input.list, items);
  if (problems.length > 0) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'items', issue: problems.join(', ') },
      `the ${input.list} list cannot be saved: ${problems.join(', ')}`,
    );
  }
  const current = await loadIntakeOptions(ctx);
  if (sameOptions(current.lists[input.list], items)) throw nothingChanged('items');
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.intakeOptionsChanged,
        entityType: REPAIR_INTAKE_OPTIONS_ENTITY,
        entityId: ctx.tenantId,
        payload: {
          list: input.list,
          items: items as unknown as Record<string, unknown>[],
          before: current.lists[input.list] as unknown as Record<string, unknown>[],
        },
      }),
    ],
    result: { list: input.list },
  };
}

export const hideIntakeOptionsInput = z
  .object({
    list: z.enum(INTAKE_OPTION_LISTS),
    /** Every item this store hides on the list; anything not named shows. */
    hidden: z.array(zOptionId).max(MAX_OPTIONS),
  })
  .strict();

/** Replace the set of one list's items this store hides. */
export async function hideIntakeOptionsHandler(
  input: z.output<typeof hideIntakeOptionsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ list: IntakeOptionList }>> {
  if (ctx.storeId === null) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'hidden', issue: 'this device has no store' },
      'a store-less device cannot hide intake options',
    );
  }
  const current = await loadIntakeOptions(ctx);
  // Only items on the franchise list, in its order: an id the owner removed meanwhile is dropped.
  const wanted = new Set(input.hidden);
  const hidden = current.lists[input.list].filter((item) => wanted.has(item.id)).map((i) => i.id);
  if (NON_EMPTY_LISTS.has(input.list) && hidden.length === current.lists[input.list].length) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'hidden', issue: 'at least one item must stay' },
      `a store cannot hide every ${input.list} item`,
    );
  }
  const before = current.hidden[input.list];
  if (before.length === hidden.length && before.every((id) => hidden.includes(id))) {
    throw nothingChanged('hidden');
  }
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.storeIntakeOptionsChanged,
        entityType: REPAIR_STORE_INTAKE_OPTIONS_ENTITY,
        entityId: ctx.storeId,
        payload: { list: input.list, hidden, before: [...before] },
      }),
    ],
    result: { list: input.list },
  };
}
