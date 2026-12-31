// The `repair` queries. Every read is scoped to the runtime-minted tenant and store, never to
// anything in the input or cursor. They run on the device, where customer names and phones are
// decrypted transparently by the connection; search goes through the shared fuzzy index (search.ts).
import { sql, type Expression, type ExpressionBuilder, type Kysely, type RawBuilder } from 'kysely';
import { z } from 'zod';

import {
  decodeCursor,
  DomainError,
  fetchKeysetPage,
  keysetPredicate,
  limitUsesOfOps,
  NO_SYNONYMS,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
  type RecordUse,
  searchIndexFor,
  shopSynonyms,
} from '@bolusi/core';

import {
  DEFAULT_LATE_DAYS,
  DEFAULT_MESSAGE_LIMIT,
  DEFAULT_UNCOLLECTED_DAYS,
  DEVICE_LOCATIONS,
  MAX_PICKUP_REMINDERS,
  MAX_REVIEW_DAYS,
  MAX_UNCOLLECTED_DAYS,
  REVIEW_WINDOW_DAYS,
  IN_PROGRESS_OUTCOMES,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_OP,
  REPAIR_OUTCOMES,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
  type ChecklistState,
  type DeviceLocation,
  type MessageFailure,
  type QuoteLineKind,
  type QuoteLineStatus,
  type RepairOutcome,
  type SlipKind,
  type UnrepairableReason,
  REPAIR_APPROVAL_KIND,
  WORK_START_KINDS,
} from './constants.js';
import {
  DEFAULT_INTAKE_OPTIONS,
  INTAKE_OPTION_LISTS,
  NOTHING_HIDDEN,
  recordedOption,
  type IntakeOption,
  type IntakeOptionList,
  type IntakeOptionSettings,
  type RecordedRepairType,
} from './intake-options.js';
import { approvedRequestIds } from '../approvals/permits.js';
import {
  customerContacts,
  customerRecords,
  phoneOf,
  reachableSql,
  sameCustomerSql,
  type CustomerContact,
} from '../shared/same-customer.js';
import { highestRefusedCounter } from '../shared/refused-numbers.js';
import { userNames } from '../shared/user-names.js';
import { paidOnDocumentSql, reducedOnDocumentSql } from '../money/queries.js';
import {
  CASH_ACCOUNT,
  MONEY_PERMISSION,
  paymentAccountIdOf,
  SYSTEM_ACCOUNT,
} from '../money/constants.js';
import { depositLeft, refundSplit } from '../money/rules.js';
import { amountOwed, pricesOpen } from './flows.js';
import { readyToCollect, standingOf, stepAllowed } from './machine.js';
import type { MoneyDatabase } from '../money/schema.js';
import { latestHandovers, REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { OutsideJob } from './outside-jobs.js';
import { openStoreJob, storeJobHere, type StoreJobHere, type StoreJobOut } from './store-jobs.js';
import type { RepairDatabase } from './schema.js';
import { customerSearchSource, ticketSearchSource } from './search.js';
import { repairsOwed } from '../sales/queries.js';
import { statusCodeInLink } from './status-link.js';
import { deviceCode } from './ticket-number.js';
import { DEFAULT_REMINDER_SETTINGS, type ReminderSettings } from './reminders.js';

const DAY_MS = 86_400_000;

type Qctx = QueryContext<RepairDatabase>;

// ── rows ─────────────────────────────────────────────────────────────────────────────────────

/** A record joined into a customer's kept one, as it was written down. */
export interface JoinedRecord {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
}

export interface CustomerRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly createdAt: number;
  /** Other records of this customer, joined into this one. */
  readonly joined: readonly JoinedRecord[];
}

export interface TicketSummaryRow {
  readonly id: string;
  readonly ticketNumber: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly deviceBrand: string;
  readonly deviceModel: string;
  readonly deviceColor: string;
  readonly deviceImei: string | null;
  readonly complaint: string;
  readonly outcome: RepairOutcome;
  /** Why the outcome is what it is: waiting-for-parts note, cancel reason, repair note. */
  readonly outcomeNote: string | null;
  readonly location: DeviceLocation;
  readonly technicianId: string | null;
  /** Display name from the device's user directory; null when unknown. */
  readonly technicianName: string | null;
  readonly quoteTotal: number;
  readonly estimatedReadyAt: number | null;
  /** Technician proposals waiting for the cashier. */
  readonly pendingProposals: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** What the customer pays for a cancelled servisan; null when not cancelled or cancelled before fees. */
  readonly cancelFee: number | null;
  /** The store's fee in force at that cancel, so a changed fee stands out. */
  readonly cancelStandardFee: number | null;
  /** Why its technician could not repair it; null on any other servisan. */
  readonly unrepairableReason: UnrepairableReason | null;
  readonly cancelledBy: string | null;
  readonly cancelledByName: string | null;
  readonly cancelledAt: number | null;
  /**
   * Whether this reader may read what was paid (money.read). When false, `downPayment` and `reduced`
   * say nothing was, because it is not known: no balance is worked out from them.
   */
  readonly paymentsReadable: boolean;
  /**
   * Integer IDR the customer has paid so far, less what went back (the money ledger): the DP
   * before handover. Null when nothing was, or it may not be read.
   */
  readonly downPayment: number | null;
  /** What an owner took off the bill after it was charged (the money ledger); 0 when nothing. */
  readonly reduced: number;
  /** When the phone was last ready to collect (repaired or cancelled); null while worked on. */
  readonly readyAt: number | null;
  /**
   * When the latest check of the phones did not find this one; null when it found it, or no check
   * named it. Whether that still matters (the phone may be back with its owner) is the caller's.
   */
  readonly missingSince: number | null;
  /** Pickup reminders opened in WhatsApp since the phone was last ready. */
  readonly reminders: number;
  /** The latest of those; null when none. */
  readonly remindedAt: number | null;
  /** The customer waits in the store for it (`Ditunggu di toko`): such work goes first in the queue. */
  readonly waiting: boolean;
  /** Since when the phone is out for repair elsewhere; null while it is in the store. */
  readonly outAt: number | null;
  /** Who has it, the number to reach them on, and who sent it out; null while it is in the store. */
  readonly outTo: string | null;
  readonly outPhone: string | null;
  readonly outByName: string | null;
  /** The hour its customer had booked; null for one who came without a booking. */
  readonly bookedAt: number | null;
  /** The customer's yes or no to automatic WhatsApp messages about it; null while not asked. */
  readonly messagesAgreed: boolean | null;
  /** Why an automatic message did not reach them, so the counter tells them; null for none. */
  readonly failedMessage: MessageFailure | null;
}

export interface QuoteLineRow {
  readonly id: string;
  readonly kind: QuoteLineKind;
  readonly description: string;
  readonly amount: number;
  /** What it was agreed at before it was corrected; null while it never was. */
  readonly typedAmount: number | null;
  /** All that corrections took off it, which a discount limit counts. */
  readonly loweredBy: number;
  /** The offer it is one of, when the customer picks one of a few prices; null for any other line. */
  readonly choiceId: string | null;
  readonly status: QuoteLineStatus;
  readonly reason: string | null;
  readonly customerAgreed: boolean | null;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly decidedBy: string | null;
  readonly decidedAt: number | null;
  readonly decisionNote: string | null;
  /** An approved request put it there, so whoever changes prices records the customer's yes to it. */
  readonly approved: boolean;
}

export interface TicketPhotoRow {
  readonly slot: string;
  readonly mediaId: string;
  readonly mediaSha256: string;
  readonly mediaMime: string;
  readonly capturedAt: number;
}

export interface TicketEventRow {
  readonly id: string;
  readonly kind: string;
  readonly actorId: string;
  readonly actorName: string | null;
  /** The technician an assignment gave the work to, by name; null for every other event. */
  readonly technicianName: string | null;
  readonly at: number;
  readonly detail: Readonly<Record<string, unknown>>;
}

/**
 * A list item as a ticket recorded it: its id and the name it showed then, or null when that was the
 * built-in app name (and always for tickets opened before the lists were editable).
 */
export interface RecordedOption {
  readonly item: string;
  readonly label: string | null;
}

/** An intake photo angle a ticket asked for, in order. */
export interface IntakePhotoAngle {
  readonly slot: string;
  readonly label: string | null;
}

/** The servisan a warranty claim is on: its number, and what its warranty counts from. */
export interface ClaimedTicket {
  readonly id: string;
  readonly ticketNumber: string;
  readonly repairTypes: readonly RecordedRepairType[];
  readonly returnedAt: number | null;
}

/** What a customer's deposit paid on a servisan, and what is left in it now. */
export interface TicketDeposit {
  readonly paid: number;
  readonly left: number;
}

export interface TicketRefund {
  readonly account: string;
  readonly name: string | null;
  readonly amount: number;
}

export interface TicketDetailRow extends TicketSummaryRow {
  /** The record its customer is kept under: `customerId` itself unless it was joined into another. */
  readonly keptCustomerId: string;
  /** Its screen lock while the phone is the store's to test; null once it went home. */
  readonly devicePasscode: string | null;
  readonly intakeNotes: string;
  readonly checklist: readonly (RecordedOption & { state: ChecklistState; note: string })[];
  readonly peripherals: readonly RecordedOption[];
  /** What is being repaired, with each type's warranty as recorded; none on older tickets. */
  readonly repairTypes: readonly RecordedRepairType[];
  /** The servisan this one is a warranty claim on; null for an ordinary servisan. */
  readonly claimOfTicketId: string | null;
  /** That servisan, with the types and pickup its warranty counts from. */
  readonly claimOf: ClaimedTicket | null;
  /** The warranty claims opened on this servisan, oldest first. */
  readonly claims: readonly {
    readonly id: string;
    readonly ticketNumber: string;
    /** The claim still has the phone in the store, so no other claim opens meanwhile. */
    readonly inStore: boolean;
  }[];
  /** The code of the customer's status link (status-link.ts); null on servisan made before it. */
  readonly statusCode: string | null;
  readonly intakePhotos: readonly IntakePhotoAngle[];
  readonly createdBy: string;
  readonly createdByName: string | null;
  readonly returnedBy: string | null;
  readonly returnedByName: string | null;
  /** When the phone first went home: the warranty counts from it, also after an undone handover. */
  readonly returnedAt: number | null;
  /**
   * When the phone last went home, which what is owed on it counts from (`latestHandovers`, as Kas
   * and Pelanggan read it too); null while it is not with its owner.
   */
  readonly handedOverAt: number | null;
  /** A technician has started work on it at least once, so the after-work cancellation fee applies. */
  readonly workStarted: boolean;
  /** How many times each slip was printed or shared, so the next one is marked as a reprint. */
  readonly slipPrints: Readonly<Record<SlipKind, number>>;
  /**
   * What goes back to the customer at handover, through each method that overpaid
   * (`refundSplit`), as the handover records it; empty when nothing does or once handed back.
   * `name` is the method's name, null for cash.
   */
  readonly refunds: readonly TicketRefund[];
  /**
   * What was already given back, per method, once the phone went home: `downPayment` is then net of
   * it, so a handover slip adds it back to show what was paid and what went back.
   */
  readonly givenBack: readonly TicketRefund[];
  /**
   * What the customer's deposit ("Titipan") paid on it, and what they have left there now, for the
   * slip and the message to say; null when it paid nothing, or to whoever may not read money.
   */
  readonly deposit: TicketDeposit | null;
  /**
   * When what is still owed on a phone that went home on bon falls due (`dueAt` null: nothing is, or
   * it is not bon). Null to whoever may not read money: what was paid is then not known either.
   */
  readonly bill: { readonly dueAt: number | null } | null;
  /**
   * Its bill is recorded, or part of what was paid was given back: a down payment is then put right
   * in Kas, payment by payment (`downPaymentFixRefusal`).
   */
  readonly downPaymentSettled: boolean;
  readonly quoteLines: readonly QuoteLineRow[];
  readonly photos: readonly TicketPhotoRow[];
  readonly events: readonly TicketEventRow[];
  /** Its repairs by outside technicians and what each asks, oldest first (outside-jobs.ts). */
  readonly outsideJobs: readonly OutsideJob[];
  /** Where it stands at another of the business's stores; null while no store of ours has it. */
  readonly storeJob: StoreJobOut | null;
  /** Another store still told to expect this phone, though whoever has it is someone else. */
  readonly strayStoreJob: Pick<StoreJobOut, 'id' | 'toStoreId'> | null;
  /** The other store's phone this servisan is about; null for a customer's own. */
  readonly forStore: StoreJobHere | null;
}

// ── shared pieces ──────────────────────────────────────────────────────────────────────────────

function summaryQuery(qctx: Qctx) {
  // Money records are read with money.read: whoever may not read them (a technician) sees no DP and
  // no reductions, and a device whose people may not read them need not hold them.
  const money = qctx.hasPermission(MONEY_PERMISSION.read);
  return qctx.db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select((eb) => [
      't.id',
      't.ticketNumber',
      't.customerId',
      'c.name as customerName',
      'c.phone as customerPhone',
      't.deviceBrand',
      't.deviceModel',
      't.deviceColor',
      't.deviceImei',
      't.complaint',
      't.outcome',
      't.outcomeNote',
      't.location',
      't.technicianId',
      't.quoteTotal',
      't.estimatedReadyAt',
      't.createdAt',
      't.updatedAt',
      't.cancelFee',
      't.cancelStandardFee',
      't.unrepairableReason',
      't.outAt',
      't.outTo',
      't.outPhone',
      't.outBy',
      't.cancelledBy',
      't.cancelledAt',
      money
        ? paidOnDocumentSql(REPAIR_DOCUMENT_KIND, 't.id', 't.storeId').as('downPayment')
        : sql<number | string | null>`NULL`.as('downPayment'),
      money
        ? reducedOnDocumentSql(REPAIR_DOCUMENT_KIND, 't.id', 't.storeId').as('reduced')
        : sql<number | string | null>`NULL`.as('reduced'),
      't.readyAt',
      notFoundCheck(eb, qctx.storeId ?? '').as('missingSince'),
      eb
        .selectFrom('repairTicketEvents as r')
        .select(eb.fn.countAll<number>().as('n'))
        .whereRef('r.ticketId', '=', 't.id')
        .where('r.kind', '=', REPAIR_OP.pickupReminded)
        .whereRef('r.at', '>=', 't.readyAt')
        .as('reminders'),
      lastPickupReminder(eb).as('remindedAt'),
      eb
        .selectFrom('repairTicketWaiting as w')
        .select('w.since')
        .whereRef('w.ticketId', '=', 't.id')
        .as('waitingSince'),
      eb
        .selectFrom('repairTicketMessages as m')
        .select('m.agreed')
        .whereRef('m.ticketId', '=', 't.id')
        .as('messagesAgreed'),
      eb
        .selectFrom('repairTicketMessages as m')
        .select('m.failedReason')
        .whereRef('m.ticketId', '=', 't.id')
        .as('failedReason'),
      eb
        .selectFrom('repairTicketMessages as m')
        .select('m.failedAt')
        .whereRef('m.ticketId', '=', 't.id')
        .as('failedAt'),
      eb
        .selectFrom('repairQuoteLines as l')
        .select('l.askFailed')
        .whereRef('l.ticketId', '=', 't.id')
        .where('l.status', '=', 'proposed')
        .where('l.askFailed', 'is not', null)
        .orderBy('l.createdAt', 'desc')
        .orderBy('l.id', 'desc')
        .limit(1)
        .as('askFailed'),
      bookedSlot(eb).as('bookedAt'),
      eb
        .selectFrom('repairQuoteLines as l')
        .select(eb.fn.countAll<number>().as('n'))
        .whereRef('l.ticketId', '=', 't.id')
        .where('l.status', '=', 'proposed')
        .as('pendingProposals'),
    ])
    .where('t.tenantId', '=', qctx.tenantId)
    .where('t.storeId', '=', qctx.storeId);
}

/**
 * A check of the same phone after check `i`, or one at the same moment that found it: either way
 * `i` is not the latest word on whether the phone is on the shelf.
 */
export function laterWord(
  eb: ExpressionBuilder<RepairDatabase & { i: RepairDatabase['repairPhoneCheckItems'] }, 'i'>,
) {
  return eb
    .selectFrom('repairPhoneCheckItems as j')
    .select('j.checkId')
    .whereRef('j.ticketId', '=', 'i.ticketId')
    .whereRef('j.storeId', '=', 'i.storeId')
    .where((later) =>
      later.or([
        later('j.checkedAt', '>', later.ref('i.checkedAt')),
        later.and([later('j.checkedAt', '=', later.ref('i.checkedAt')), later('j.found', '=', 1)]),
      ]),
    );
}

/** The latest check of the phone of servisan row `t`, when it did not find it. */
export function notFoundCheck(
  eb: ExpressionBuilder<RepairDatabase & { t: RepairDatabase['repairTickets'] }, 't'>,
  storeId: string,
) {
  return eb
    .selectFrom('repairPhoneCheckItems as i')
    .select('i.checkedAt')
    .whereRef('i.ticketId', '=', 't.id')
    .where('i.storeId', '=', storeId)
    .where('i.found', '=', 0)
    .where((inner) => inner.not(inner.exists(laterWord(inner))))
    .orderBy('i.checkedAt', 'desc')
    .limit(1);
}

/** Whether the phone of servisan row `t` came back under its warranty since. */
export function claimedOn(
  eb: ExpressionBuilder<RepairDatabase & { t: RepairDatabase['repairTickets'] }, 't'>,
) {
  return eb.exists(
    eb
      .selectFrom('repairTickets as k')
      .select('k.id')
      .whereRef('k.claimOfTicketId', '=', 't.id')
      .whereRef('k.storeId', '=', 't.storeId'),
  );
}

/** The latest pickup reminder since the phone was last ready, per servisan row `t`. */
function lastPickupReminder(eb: ExpressionBuilder<SummaryFrom, 't' | 'c'>) {
  return eb
    .selectFrom('repairTicketEvents as r')
    .select((sub) => sub.fn.max('r.at').as('at'))
    .whereRef('r.ticketId', '=', 't.id')
    .where('r.kind', '=', REPAIR_OP.pickupReminded)
    .whereRef('r.at', '>=', 't.readyAt');
}

/** The hour the customer of servisan row `t` had booked. */
function bookedSlot(eb: ExpressionBuilder<SummaryFrom, 't' | 'c'>) {
  return eb
    .selectFrom('repairBookings as b')
    .select((sub) => sub.fn.min('b.slotAt').as('slotAt'))
    .whereRef('b.ticketId', '=', 't.id');
}

type SummaryFrom = RepairDatabase & {
  t: RepairDatabase['repairTickets'];
  c: RepairDatabase['repairCustomers'];
};

type RawSummary = Awaited<ReturnType<ReturnType<typeof summaryQuery>['execute']>>[number];

function toSummary(
  row: RawSummary,
  names: Map<string, string>,
  paymentsReadable: boolean,
  contact: CustomerContact,
): TicketSummaryRow {
  return {
    id: row.id,
    ticketNumber: row.ticketNumber,
    customerId: row.customerId,
    customerName: contact.name,
    customerPhone: contact.phone,
    deviceBrand: row.deviceBrand,
    deviceModel: row.deviceModel,
    deviceColor: row.deviceColor,
    deviceImei: row.deviceImei,
    complaint: row.complaint,
    outcome: row.outcome as RepairOutcome,
    outcomeNote: row.outcomeNote,
    location: row.location as DeviceLocation,
    technicianId: row.technicianId,
    technicianName: row.technicianId === null ? null : (names.get(row.technicianId) ?? null),
    quoteTotal: Number(row.quoteTotal),
    estimatedReadyAt: row.estimatedReadyAt === null ? null : Number(row.estimatedReadyAt),
    // A closed servisan's price waits for nobody.
    pendingProposals: pricesOpen(standingOf(row)) ? Number(row.pendingProposals ?? 0) : 0,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
    cancelFee: row.cancelFee === null ? null : Number(row.cancelFee),
    cancelStandardFee: row.cancelStandardFee === null ? null : Number(row.cancelStandardFee),
    unrepairableReason: row.unrepairableReason as UnrepairableReason | null,
    outAt: row.outAt === null ? null : Number(row.outAt),
    outTo: row.outTo,
    outPhone: row.outPhone,
    outByName: row.outBy === null ? null : (names.get(row.outBy) ?? null),
    cancelledBy: row.cancelledBy,
    cancelledByName: row.cancelledBy === null ? null : (names.get(row.cancelledBy) ?? null),
    cancelledAt: row.cancelledAt === null ? null : Number(row.cancelledAt),
    paymentsReadable,
    downPayment:
      row.downPayment === null || Number(row.downPayment) === 0 ? null : Number(row.downPayment),
    reduced: Number(row.reduced ?? 0),
    readyAt: row.readyAt === null ? null : Number(row.readyAt),
    missingSince:
      row.missingSince === null || row.missingSince === undefined ? null : Number(row.missingSince),
    reminders: Number(row.reminders ?? 0),
    remindedAt: row.remindedAt === null ? null : Number(row.remindedAt),
    waiting: row.waitingSince !== null && row.waitingSince !== undefined,
    messagesAgreed: row.messagesAgreed == null ? null : Number(row.messagesAgreed) === 1,
    failedMessage: failedMessageOf(row),
    bookedAt: row.bookedAt === null || row.bookedAt === undefined ? null : Number(row.bookedAt),
  };
}

/**
 * The automatic message that did not reach the customer, while it still matters: a price that
 * still waits, or a phone still ready since before it failed. Mirrors the `pickupDue` filter.
 */
function failedMessageOf(row: RawSummary): MessageFailure | null {
  const standing = standingOf(row);
  const pendingProposals = Number(row.pendingProposals ?? 0);
  if (row.askFailed != null && stepAllowed('askPrice', { ...standing, pendingProposals })) {
    return row.askFailed as MessageFailure;
  }
  return row.failedReason != null &&
    readyToCollect(standing) &&
    row.missingSince == null &&
    row.readyAt !== null &&
    Number(row.failedAt) >= Number(row.readyAt)
    ? (row.failedReason as MessageFailure)
    : null;
}

/** The customer of a servisan row: named and reached under the record they are kept under. */
async function contactsOf(
  qctx: Qctx,
): Promise<
  (row: Pick<RawSummary, 'customerId' | 'customerName' | 'customerPhone'>) => CustomerContact
> {
  const contactOf = await customerContacts(qctx.db, qctx.storeId ?? '');
  return ({ customerId, customerName: name, customerPhone: phone }) =>
    contactOf({ customerId, name, phone });
}

async function toSummaries(qctx: Qctx, rows: readonly RawSummary[]): Promise<TicketSummaryRow[]> {
  const names = await userNames(
    qctx.db,
    rows.flatMap((row) => [row.technicianId, row.cancelledBy, row.outBy]),
  );
  const readable = qctx.hasPermission(MONEY_PERMISSION.read);
  const contactOf = await contactsOf(qctx);
  return rows.map((row) => toSummary(row, names, readable, contactOf(row)));
}

// ── listTickets ────────────────────────────────────────────────────────────────────────────────

const zDays = z.number().int().min(1).max(MAX_UNCOLLECTED_DAYS);
/** A store day (`storeDay`) and the time zone offset that counts it; UTC-12 to UTC+14. */
const zDayClock = {
  today: z.number().int().nonnegative(),
  offsetMs: z
    .number()
    .int()
    .min(-12 * 3_600_000)
    .max(14 * 3_600_000),
};

/** The store day of a time column, as `storeDay` counts it. */
function dayOf(column: Expression<unknown>, offsetMs: number) {
  return sql<number>`cast((${column} + ${offsetMs}) / ${DAY_MS} as integer)`;
}

const ticketFilter = z
  .object({
    outcomes: z.array(z.enum(REPAIR_OUTCOMES)).min(1).optional(),
    location: z.enum(DEVICE_LOCATIONS).optional(),
    technicianId: z.string().min(1).optional(),
    /** Any of these technicians; with `unassigned`, tickets nobody holds yet count too. */
    technicianIds: z.array(z.string().min(1)).min(1).max(100).optional(),
    unassigned: z.boolean().optional(),
    /**
     * With `unassigned`: who repairs here now (`withStaffHere`). A servisan of anyone else, someone who
     * left or moved away, counts as nobody's, so it is given out again rather than forgotten.
     */
    staffIds: z.array(z.string().min(1)).max(500).optional(),
    customerId: z.string().min(1).optional(),
    /** Only these servisan (the Kas unpaid list naming its customers). */
    ids: z.array(z.string().min(1)).min(1).max(100).optional(),
    hasPendingProposals: z.boolean().optional(),
    /** Received at or after this time (epoch ms). */
    receivedFrom: z.number().int().nonnegative().optional(),
    /** Received before this time (epoch ms). */
    receivedBefore: z.number().int().nonnegative().optional(),
    /** Any of these brands, as the board's brand list offers them (case does not matter). */
    brands: z.array(z.string().min(1).max(100)).min(1).max(100).optional(),
    /** Ready to collect before this time (epoch ms): with the outcomes and location, not collected. */
    readyBefore: z.number().int().nonnegative().optional(),
    /** Only phones out for repair elsewhere, or with false only those that are not. */
    outside: z.boolean().optional(),
    /** Only phones sent out for repair elsewhere before this time (epoch ms) and not back yet. */
    outBefore: z.number().int().nonnegative().optional(),
    /** Only phones the latest check of them did not find (`missingSince`). */
    missing: z.boolean().optional(),
    /** Ready to collect at or after this time (epoch ms): not yet flagged as not collected. */
    readyFrom: z.number().int().nonnegative().optional(),
    /**
     * Customers to tell today: due a pickup reminder (`pickupReminderDue`: some of `days` after the
     * store day the phone was ready has come, with no reminder since), or an automatic message to
     * them failed (`failedMessage`). Phones ready from `readyFrom` until before `readyBefore`, and
     * open ones whose waiting price did not reach them. Only customers with a number.
     */
    pickupDue: z
      .object({
        days: z.array(zDays).max(MAX_PICKUP_REMINDERS),
        readyFrom: z.number().int().nonnegative(),
        readyBefore: z.number().int().nonnegative(),
        ...zDayClock,
      })
      .strict()
      .optional(),
    /**
     * Due a review ask today: went home repaired `days` store days ago or more, within the review
     * window, no warranty claim nor claimed on, and the customer was never asked on any servisan.
     */
    reviewDue: z
      .object({ days: z.number().int().min(1).max(MAX_REVIEW_DAYS), ...zDayClock })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Sorts a cursor can page through; the column sorts page by offset (a table's page numbers). No
 * sort by customer name: names are encrypted at rest, so SQL would order the ciphertext.
 */
const CURSOR_SORTS = [
  'createdAt.desc',
  'createdAt.asc',
  'cancelledAt.desc',
  'readyAt.asc',
  // Phones out for repair elsewhere, the longest out first.
  'outAt.asc',
  // The order phones sit on the shelves (Di toko); a table pages it by offset like any column.
  'number.asc',
] as const;
const COLUMN_SORTS = [
  // The work queue (`queueOrder`): a customer waiting in the store first, then the earliest promise.
  'queue.asc',
  'number.desc',
  'total.asc',
  'total.desc',
  'readyBy.asc',
  'readyBy.desc',
] as const;

/** Whether a sort pages by offset (a column sort) rather than by cursor. */
export function pagesByOffset(sort: ListTicketsInput['sort']): boolean {
  return !(CURSOR_SORTS as readonly string[]).includes(sort);
}

export const listTicketsInput = z
  .object({
    filter: ticketFilter.optional(),
    /**
     * `cancelledAt.desc` lists only cancelled tickets, latest cancel first (the owner's view);
     * `readyAt.asc` the longest waiting first (phones not collected), with `filter.readyBefore` or
     * `filter.pickupDue`; one still open, whose price did not reach its customer, by its intake.
     */
    sort: z.enum([...CURSOR_SORTS, ...COLUMN_SORTS]).default('createdAt.desc'),
    cursor: z.string().optional(),
    /** Rows to skip, for a table that jumps to a page number. Not with a cursor. */
    offset: z.number().int().min(0).max(1_000_000).optional(),
    limit: z.number().int().min(1).max(100).default(50),
  })
  .strict()
  .refine((input) => input.cursor === undefined || input.offset === undefined, {
    message: 'cursor and offset cannot be combined',
  })
  .refine(
    (input) =>
      input.cursor === undefined || (CURSOR_SORTS as readonly string[]).includes(input.sort),
    { message: 'this sort pages by offset, not by cursor' },
  )
  // The cut-off is what leaves out tickets never finished, so the count with the same filter agrees.
  .refine(
    (input) =>
      input.sort !== 'readyAt.asc' ||
      input.filter?.readyBefore !== undefined ||
      input.filter?.pickupDue !== undefined,
    { message: 'readyAt.asc needs filter.readyBefore or filter.pickupDue' },
  )
  // Only a phone that is out has a time it left.
  .refine((input) => input.sort !== 'outAt.asc' || input.filter?.outside === true, {
    message: 'outAt.asc needs filter.outside',
  });

export type ListTicketsInput = z.infer<typeof listTicketsInput>;
export type TicketFilter = z.infer<typeof ticketFilter>;
export type TicketSort = ListTicketsInput['sort'];

/** The store's tickets narrowed by `filter`; shared by the list and its count so they agree. */
function filteredSummaries(qctx: Qctx, filter: TicketFilter, cancelledOnly: boolean) {
  let query = summaryQuery(qctx);
  if (cancelledOnly) query = query.where('t.cancelledAt', 'is not', null);
  if (filter.outcomes !== undefined) query = query.where('t.outcome', 'in', filter.outcomes);
  if (filter.location !== undefined) query = query.where('t.location', '=', filter.location);
  if (filter.technicianId !== undefined) {
    query = query.where('t.technicianId', '=', filter.technicianId);
  }
  const { technicianIds, unassigned, staffIds } = filter;
  if (technicianIds !== undefined || unassigned === true) {
    query = query.where((eb) =>
      eb.or([
        ...(technicianIds === undefined ? [] : [eb('t.technicianId', 'in', technicianIds)]),
        ...(unassigned === true ? [eb('t.technicianId', 'is', null)] : []),
        ...(unassigned === true && staffIds !== undefined
          ? // SQLite takes an empty `not in ()`; with nobody here, every servisan is nobody's.
            [eb('t.technicianId', 'not in', staffIds)]
          : []),
      ]),
    );
  }
  if (filter.customerId !== undefined) {
    query = query.where(sameCustomerSql('t.customerId', sql.val(filter.customerId)));
  }
  if (filter.ids !== undefined) query = query.where('t.id', 'in', filter.ids);
  if (filter.hasPendingProposals === true) {
    query = query.where('t.outcome', '!=', 'cancelled').where('t.location', '=', 'in_store');
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('repairQuoteLines as l')
          .select('l.id')
          .whereRef('l.ticketId', '=', 't.id')
          .where('l.status', '=', 'proposed'),
      ),
    );
  }
  if (filter.receivedFrom !== undefined) {
    query = query.where('t.createdAt', '>=', filter.receivedFrom);
  }
  if (filter.receivedBefore !== undefined) {
    query = query.where('t.createdAt', '<', filter.receivedBefore);
  }
  if (filter.readyBefore !== undefined) {
    query = query.where('t.readyAt', '<', filter.readyBefore);
  }
  if (filter.outside !== undefined) {
    query = query.where('t.outAt', filter.outside ? 'is not' : 'is', null);
  }
  if (filter.outBefore !== undefined) query = query.where('t.outAt', '<', filter.outBefore);
  if (filter.missing === true) {
    query = query.where((eb) => eb.exists(notFoundCheck(eb, qctx.storeId ?? '')));
  }
  if (filter.readyFrom !== undefined) {
    query = query.where('t.readyAt', '>=', filter.readyFrom);
  }
  const { pickupDue, reviewDue } = filter;
  if (pickupDue !== undefined) {
    query = query.where(reachableSql('c', qctx.storeId ?? '')).where((eb) => {
      const ready = dayOf(eb.ref('t.readyAt'), pickupDue.offsetMs);
      const last = sql<number>`coalesce(${dayOf(lastPickupReminder(eb), pickupDue.offsetMs)}, -1)`;
      return eb.or([
        eb.and([
          eb('t.location', '=', 'in_store'),
          eb('t.outcome', 'in', ['repaired', 'cancelled']),
          eb('t.readyAt', '>=', pickupDue.readyFrom),
          eb('t.readyAt', '<', pickupDue.readyBefore),
          // Not on its shelf at the latest check: it is looked for before anyone is told to come.
          eb.not(eb.exists(notFoundCheck(eb, qctx.storeId ?? ''))),
          eb.or([
            ...pickupDue.days.map(
              (day) =>
                sql<boolean>`(${ready} + ${day} <= ${pickupDue.today} and ${last} < ${ready} + ${day})`,
            ),
            eb.exists(
              eb
                .selectFrom('repairTicketMessages as m')
                .select('m.ticketId')
                .whereRef('m.ticketId', '=', 't.id')
                .where('m.failedReason', 'is not', null)
                .whereRef('m.failedAt', '>=', 't.readyAt'),
            ),
          ]),
        ]),
        eb.and([
          eb('t.location', '=', 'in_store'),
          eb('t.outcome', '!=', 'cancelled'),
          eb.exists(
            eb
              .selectFrom('repairQuoteLines as l')
              .select('l.id')
              .whereRef('l.ticketId', '=', 't.id')
              .where('l.status', '=', 'proposed')
              .where('l.askFailed', 'is not', null),
          ),
        ]),
      ]);
    });
  }
  if (reviewDue !== undefined) {
    const returned = dayOf(sql.ref('t.returnedAt'), reviewDue.offsetMs);
    query = query
      .where('t.location', '=', 'returned')
      .where('t.outcome', '=', 'repaired')
      .where('t.claimOfTicketId', 'is', null)
      .where((eb) => eb.not(claimedOn(eb)))
      .where(reachableSql('c', qctx.storeId ?? ''))
      .where(sql<boolean>`${returned} + ${reviewDue.days} <= ${reviewDue.today}`)
      .where(
        sql<boolean>`${returned} + ${reviewDue.days + REVIEW_WINDOW_DAYS} > ${reviewDue.today}`,
      )
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('repairTicketEvents as a')
              .innerJoin('repairTickets as o', 'o.id', 'a.ticketId')
              .select('a.id')
              .where(sameCustomerSql('o.customerId', sql.ref('t.customerId')))
              .where('a.kind', '=', REPAIR_OP.reviewAsked),
          ),
        ),
      );
  }
  if (filter.brands !== undefined) {
    // The brands come from `ticketBrands`, so this picks recorded values rather than matching
    // typed text; case is folded so "samsung" and "Samsung" are one brand.
    const brands = filter.brands.map((brand) => brand.trim().toLowerCase());
    query = query.where((eb) => eb(eb.fn('lower', ['t.deviceBrand']), 'in', brands));
  }
  return query;
}

/** Since when a phone waits to be collected; one still open, by its intake. */
const READY_SINCE = sql<number>`coalesce(${sql.ref('t.readyAt')}, ${sql.ref('t.createdAt')})`;

/** What a sort orders by: "outAt" of `outAt.asc`. The work queue has an order of its own. */
type SortKey =
  Exclude<TicketSort, 'queue.asc'> extends `${infer Key}.${'asc' | 'desc'}` ? Key : never;

/** The ORDER BY column behind each sort a table pages by offset, with the ticket id as tie-breaker. */
const SORT_COLUMN: Readonly<Record<SortKey, RawBuilder<unknown>>> = {
  number: sql.ref('t.ticketNumber'),
  // What the customer owes: a cancelled servisan's fee, never its repair price, less what an owner
  // took off it.
  // Without money.read (a technician), the price before reductions: they see no reductions.
  total: sql`case when ${sql.ref('t.outcome')} = 'cancelled' then coalesce(${sql.ref('t.cancelFee')}, 0) else ${sql.ref('t.quoteTotal')} end`,
  readyBy: sql.ref('t.estimatedReadyAt'),
  createdAt: sql.ref('t.createdAt'),
  cancelledAt: sql.ref('t.cancelledAt'),
  readyAt: sql.ref('t.readyAt'),
  outAt: sql.ref('t.outAt'),
};

/**
 * The order technicians take work in: servisan whose customer waits in the store first, longest
 * waiting first; then those who booked, by the hour they booked; then the earliest promised finish;
 * servisan with no promise last, oldest first.
 */
function queueOrder(query: ReturnType<typeof filteredSummaries>) {
  return query
    .orderBy(
      (eb) =>
        eb
          .selectFrom('repairTicketWaiting as w')
          .select('w.since')
          .whereRef('w.ticketId', '=', 't.id'),
      (ob) => ob.asc().nullsLast(),
    )
    .orderBy(
      (eb) => bookedSlot(eb),
      (ob) => ob.asc().nullsLast(),
    )
    .orderBy('t.estimatedReadyAt', (ob) => ob.asc().nullsLast())
    .orderBy('t.createdAt', 'asc')
    .orderBy('t.id', 'asc');
}

export async function listTicketsHandler(
  input: ListTicketsInput,
  qctx: Qctx,
): Promise<QueryPage<TicketSummaryRow>> {
  const filter = input.filter ?? {};
  const byCancel = input.sort === 'cancelledAt.desc';
  const byReady = input.sort === 'readyAt.asc';
  const byOut = input.sort === 'outAt.asc';
  const query = filteredSummaries(qctx, filter, byCancel);

  if (input.sort === 'queue.asc') {
    const rows = await queueOrder(query)
      .limit(input.limit)
      .offset(input.offset ?? 0)
      .execute();
    return { rows: await toSummaries(qctx, rows), nextCursor: null };
  }
  if (!(CURSOR_SORTS as readonly string[]).includes(input.sort) || input.offset !== undefined) {
    const [key, direction] = input.sort.split('.') as [SortKey, 'asc' | 'desc'];
    const column =
      key === 'total' && qctx.hasPermission(MONEY_PERMISSION.read)
        ? sql`${SORT_COLUMN.total} - coalesce(${reducedOnDocumentSql(REPAIR_DOCUMENT_KIND, 't.id', 't.storeId')}, 0)`
        : SORT_COLUMN[key];
    const rows = await query
      .orderBy(sql`${column} ${sql.raw(direction)}`)
      .orderBy('t.createdAt', 'desc')
      .orderBy('t.id', 'desc')
      .limit(input.limit)
      .offset(input.offset ?? 0)
      .execute();
    return { rows: await toSummaries(qctx, rows), nextCursor: null };
  }

  const byNumber = input.sort === 'number.asc';
  const descending = input.sort !== 'createdAt.asc' && !byReady && !byNumber && !byOut;
  const column = byCancel
    ? ('t.cancelledAt' as const)
    : byReady
      ? READY_SINCE
      : byNumber
        ? ('t.ticketNumber' as const)
        : byOut
          ? ('t.outAt' as const)
          : ('t.createdAt' as const);
  let paged = query
    .orderBy(column, descending ? 'desc' : 'asc')
    .orderBy('t.id', descending ? 'desc' : 'asc');
  if (input.cursor !== undefined) {
    const position = decodeCursor(input.cursor, input.sort);
    paged = paged.where((eb) =>
      keysetPredicate(eb, { column, idColumn: 't.id', position, descending }),
    );
  }

  const { rows, nextCursor } = await fetchKeysetPage({
    fetch: (limitPlusOne) => paged.limit(limitPlusOne).execute(),
    limit: input.limit,
    sort: input.sort,
    cursorValues: (last) => [
      byNumber
        ? last.ticketNumber
        : Number(
            byCancel
              ? last.cancelledAt
              : byReady
                ? (last.readyAt ?? last.createdAt)
                : byOut
                  ? last.outAt
                  : last.createdAt,
          ),
      last.id,
    ],
  });
  return { rows: await toSummaries(qctx, rows), nextCursor };
}

export const listTicketsQuery = {
  name: 'listTickets',
  permission: REPAIR_PERMISSION.read,
  input: listTicketsInput,
  handler: listTicketsHandler,
} as const;

// ── countTickets ───────────────────────────────────────────────────────────────────────────────

export const countTicketsInput = z
  .object({ filter: ticketFilter.optional(), cancelledOnly: z.boolean().optional() })
  .strict();
export type CountTicketsInput = z.infer<typeof countTicketsInput>;

/** How many tickets `listTickets` would list with the same filter: a table's "1–50 of 312". */
export async function countTicketsHandler(
  input: CountTicketsInput,
  qctx: Qctx,
): Promise<QueryPage<{ readonly count: number }>> {
  const row = await qctx.db
    .selectFrom(filteredSummaries(qctx, input.filter ?? {}, input.cancelledOnly === true).as('s'))
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .executeTakeFirst();
  return { rows: [{ count: Number(row?.count ?? 0) }], nextCursor: null };
}

export const countTicketsQuery = {
  name: 'countTickets',
  permission: REPAIR_PERMISSION.read,
  input: countTicketsInput,
  handler: countTicketsHandler,
} as const;

// ── ticketBrands ───────────────────────────────────────────────────────────────────────────────

export const ticketBrandsInput = z.object({}).strict();
export type TicketBrandsInput = z.infer<typeof ticketBrandsInput>;

/** The brands this store has taken in, most common first: the options of the brand filter. */
export async function ticketBrandsHandler(
  _input: TicketBrandsInput,
  qctx: Qctx,
): Promise<QueryPage<{ readonly brand: string; readonly count: number }>> {
  const rows = await qctx.db
    .selectFrom('repairTickets')
    .select((eb) => [eb.fn.min('deviceBrand').as('brand'), eb.fn.countAll<number>().as('count')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .groupBy((eb) => eb.fn('lower', ['deviceBrand']))
    .orderBy('count', 'desc')
    .orderBy('brand')
    .execute();
  return {
    rows: rows
      .filter((row) => row.brand !== null && row.brand.trim() !== '')
      .map((row) => ({ brand: row.brand!.trim(), count: Number(row.count) })),
    nextCursor: null,
  };
}

export const ticketBrandsQuery = {
  name: 'ticketBrands',
  permission: REPAIR_PERMISSION.read,
  input: ticketBrandsInput,
  handler: ticketBrandsHandler,
} as const;

// ── searchTickets ──────────────────────────────────────────────────────────────────────────────

/** The most hits one search returns: the PC board reads this many, then filters and pages them. */
export const SEARCH_TICKETS_MAX = 500;

export const searchTicketsInput = z
  .object({
    text: z.string().max(200),
    limit: z.number().int().min(1).max(SEARCH_TICKETS_MAX).default(20),
  })
  .strict();

export type SearchTicketsInput = z.infer<typeof searchTicketsInput>;

/** Fuzzy search across the store's tickets (search.ts), best match first. */
export async function searchTicketsHandler(
  input: SearchTicketsInput,
  qctx: Qctx,
): Promise<QueryPage<TicketSummaryRow>> {
  const linked = statusCodeInLink(input.text);
  if (linked !== null) {
    const rows = await summaryQuery(qctx).where('t.statusCode', '=', linked).limit(1).execute();
    return { rows: await toSummaries(qctx, rows), nextCursor: null };
  }
  const index = await searchIndexFor(qctx, ticketSearchSource);
  const ids = index.search(input.text, input.limit, await shopSynonyms(qctx)).map((hit) => hit.id);
  if (ids.length === 0) return { rows: [], nextCursor: null };
  const found = new Map(
    (await summaryQuery(qctx).where('t.id', 'in', ids).execute()).map((row) => [row.id, row]),
  );
  const ranked = ids.map((id) => found.get(id)).filter((row) => row !== undefined);
  return { rows: await toSummaries(qctx, ranked), nextCursor: null };
}

export const searchTicketsQuery = {
  name: 'searchTickets',
  permission: REPAIR_PERMISSION.read,
  input: searchTicketsInput,
  handler: searchTicketsHandler,
} as const;

// ── customers ──────────────────────────────────────────────────────────────────────────────────

export const searchCustomersInput = searchTicketsInput;
export type SearchCustomersInput = z.infer<typeof searchCustomersInput>;

export async function searchCustomersHandler(
  input: SearchCustomersInput,
  qctx: Qctx,
): Promise<QueryPage<CustomerRow>> {
  const index = await searchIndexFor(qctx, customerSearchSource);
  // People by name: no shop word stands in for a name.
  const ids = index.search(input.text, input.limit, NO_SYNONYMS).map((hit) => hit.id);
  if (ids.length === 0) return { rows: [], nextCursor: null };
  return { rows: await keptCustomers(qctx.db, qctx.storeId ?? '', ids), nextCursor: null };
}

/**
 * The customers these records belong to, each once and in the order given, with the records joined
 * into theirs.
 */
export async function keptCustomers(
  db: Pick<Kysely<Pick<RepairDatabase, 'repairCustomers'>>, 'selectFrom'>,
  storeId: string,
  ids: readonly string[],
): Promise<CustomerRow[]> {
  if (ids.length === 0) return [];
  const records = await customerRecords(db, storeId);
  const kept = [...new Set(ids.map((id) => records.kept(id)))];
  const rows = new Map(
    (
      await db
        .selectFrom('repairCustomers')
        .select(['id', 'name', 'phone', 'createdAt'])
        .where('storeId', '=', storeId)
        .where(
          'id',
          'in',
          kept.flatMap((id) => records.all(id)),
        )
        .execute()
    ).map((row) => [row.id, row]),
  );
  return kept.flatMap((id) => {
    const row = rows.get(id);
    if (row === undefined) return [];
    const joined = records.all(id).flatMap((one): JoinedRecord[] => {
      const other = one === id ? undefined : rows.get(one);
      return other === undefined ? [] : [{ id: one, name: other.name, phone: other.phone }];
    });
    return [{ ...row, phone: phoneOf([row, ...joined]), createdAt: Number(row.createdAt), joined }];
  });
}

export const searchCustomersQuery = {
  name: 'searchCustomers',
  permission: REPAIR_PERMISSION.read,
  input: searchCustomersInput,
  handler: searchCustomersHandler,
} as const;

export const getCustomerInput = z.object({ customerId: z.string().min(1) }).strict();
export type GetCustomerInput = z.infer<typeof getCustomerInput>;

export async function getCustomerHandler(
  input: GetCustomerInput,
  qctx: Qctx,
): Promise<QueryPage<CustomerRow>> {
  const row = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('id', '=', input.customerId)
    .executeTakeFirst();
  if (row === undefined) {
    throw new DomainError(
      'ENTITY_NOT_FOUND',
      { entityType: REPAIR_CUSTOMER_ENTITY, entityId: input.customerId },
      `no customer ${input.customerId} is visible in this scope`,
    );
  }
  return { rows: [{ ...row, createdAt: Number(row.createdAt), joined: [] }], nextCursor: null };
}

export const getCustomerQuery = {
  name: 'getCustomer',
  permission: REPAIR_PERMISSION.read,
  input: getCustomerInput,
  handler: getCustomerHandler,
} as const;

// ── getTicket ──────────────────────────────────────────────────────────────────────────────────

/** The most servisans `ticketGrades` reads at once. */
export const TICKET_GRADES_MAX = 100;

export const getTicketInput = z.object({ ticketId: z.string().min(1) }).strict();
export type GetTicketInput = z.infer<typeof getTicketInput>;

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** The angles a ticket asked for; tickets from before the editable list had the six defaults. */
function intakePhotoAngles(json: string | null): readonly IntakePhotoAngle[] {
  if (json === null) {
    return DEFAULT_INTAKE_OPTIONS.photoAngles.map(({ id }) => ({ slot: id, label: null }));
  }
  return parseJson<IntakePhotoAngle[]>(json, []);
}

/**
 * What a servisan's handover would give back through each method: what was paid beyond the bill
 * (`amountOwed`), split as `returnDevice` records it.
 */
async function ticketMoney(
  qctx: Qctx,
  ticket: TicketSummaryRow,
): Promise<
  Pick<TicketDetailRow, 'refunds' | 'givenBack' | 'deposit' | 'bill' | 'downPaymentSettled'>
> {
  const db = qctx.db as unknown as Kysely<MoneyDatabase>;
  const entries = (
    await db
      .selectFrom('moneyEntries')
      .select(['kind', 'account', 'amount', 'voidedBy', 'createdAt'])
      .where('storeId', '=', qctx.storeId ?? '')
      .where('documentKind', '=', REPAIR_DOCUMENT_KIND)
      .where('documentId', '=', ticket.id)
      .orderBy('createdAt')
      .orderBy('id')
      .execute()
  ).map((entry) => ({ ...entry, amount: Number(entry.amount) }));
  const bill = amountOwed(ticket);
  const credit = (ticket.downPayment ?? 0) - bill;
  const split =
    ticket.location === 'returned' || credit <= 0 ? [] : refundSplit(entries, credit, bill);
  // Once home, what went back is in the records: what each method returned, cash first.
  const returnedBy = new Map<string, number>();
  if (ticket.location === 'returned') {
    for (const entry of entries) {
      if (entry.kind !== 'refund_paid' || entry.account === null) continue;
      returnedBy.set(entry.account, (returnedBy.get(entry.account) ?? 0) + entry.amount);
    }
  }
  const back = [...returnedBy.entries()]
    .filter(([, amount]) => amount > 0)
    .map(([account, amount]) => ({ account, amount }))
    .sort((a, b) => Number(b.account === CASH_ACCOUNT) - Number(a.account === CASH_ACCOUNT));
  const ids = [...split, ...back].flatMap(({ account }) => paymentAccountIdOf(account) ?? []);
  const names =
    ids.length === 0
      ? []
      : await db
          .selectFrom('moneyAccounts')
          .select(['id', 'name'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', ids)
          .execute();
  const named = (refund: { account: string; amount: number }): TicketRefund => ({
    ...refund,
    name:
      names.find((row) => row.id === paymentAccountIdOf(refund.account))?.name ??
      (refund.account === CASH_ACCOUNT ? null : refund.account),
  });
  const fromDeposit = entries
    .filter(
      (entry) =>
        entry.kind === 'payment_received' &&
        entry.voidedBy === null &&
        entry.account === SYSTEM_ACCOUNT.customerDeposits,
    )
    .reduce((sum, entry) => sum + entry.amount, 0);
  const charge = entries.find((entry) => entry.kind === 'charge_recorded');
  const owing = ticket.location === 'returned' && credit < 0 && charge !== undefined;
  return {
    bill: { dueAt: owing ? await bonDue(qctx, ticket) : null },
    downPaymentSettled:
      charge !== undefined || entries.some((entry) => entry.kind === 'refund_paid'),
    refunds: split.map(named),
    givenBack: back.map(named),
    deposit:
      fromDeposit === 0
        ? null
        : {
            paid: fromDeposit,
            left: Math.max(0, await depositLeft(db, qctx.storeId ?? '', ticket.customerId)),
          },
  };
}

/**
 * When what is still owed on a servisan falls due, as Pelanggan reads it: by the bon days
 * of the category its customer bought at when it last went home, if they had a bon limit then.
 */
async function bonDue(qctx: Qctx, { id, customerId }: TicketSummaryRow): Promise<number | null> {
  const sales = qctx as unknown as Parameters<typeof repairsOwed>[0];
  const owed = (await repairsOwed(sales, qctx.storeId ?? '', [customerId])).find(
    (row) => row.ticketId === id,
  );
  return owed?.bon === true ? owed.dueOn : null;
}

export async function getTicketHandler(
  input: GetTicketInput,
  qctx: Qctx,
): Promise<QueryPage<TicketDetailRow>> {
  const summary = await summaryQuery(qctx).where('t.id', '=', input.ticketId).executeTakeFirst();
  if (summary === undefined) {
    throw new DomainError(
      'ENTITY_NOT_FOUND',
      { entityType: REPAIR_TICKET_ENTITY, entityId: input.ticketId },
      `no repair ticket ${input.ticketId} is visible in this scope`,
    );
  }

  const detail = await qctx.db
    .selectFrom('repairTickets')
    .select([
      'devicePasscode',
      'intakeNotes',
      'checklistJson',
      'peripheralsJson',
      'repairTypesJson',
      'claimOfTicketId',
      'statusCode',
      'intakePhotosJson',
      'createdBy',
      'returnedBy',
      'returnedAt',
    ])
    .where('id', '=', input.ticketId)
    .executeTakeFirstOrThrow();

  const claimed =
    detail.claimOfTicketId === null
      ? undefined
      : await qctx.db
          .selectFrom('repairTickets')
          .select(['id', 'ticketNumber', 'repairTypesJson', 'returnedAt'])
          .where('id', '=', detail.claimOfTicketId)
          .where('tenantId', '=', qctx.tenantId)
          .where('storeId', '=', qctx.storeId)
          .executeTakeFirst();
  const claims = await qctx.db
    .selectFrom('repairTickets')
    .select(['id', 'ticketNumber', 'location'])
    .where('claimOfTicketId', '=', input.ticketId)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .orderBy('createdAt', 'asc')
    .orderBy('id', 'asc')
    .execute();

  const lines = await qctx.db
    .selectFrom('repairQuoteLines')
    .selectAll()
    .where('ticketId', '=', input.ticketId)
    .where('storeId', '=', qctx.storeId)
    .orderBy('createdAt', 'asc')
    .orderBy('id', 'asc')
    .execute();

  const photos = await qctx.db
    .selectFrom('repairTicketPhotos')
    .select(['slot', 'mediaId', 'mediaSha256', 'mediaMime', 'capturedAt'])
    .where('ticketId', '=', input.ticketId)
    .where('storeId', '=', qctx.storeId)
    .execute();

  const events = await qctx.db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at', 'detailJson'])
    .where('ticketId', '=', input.ticketId)
    .where('storeId', '=', qctx.storeId)
    .orderBy('at', 'asc')
    .orderBy('id', 'asc')
    .execute();

  const outsideJobs = await qctx.db
    .selectFrom('repairOutsideJobs as j')
    .leftJoin('repairStoreJobs as s', 's.id', 'j.storeJobId')
    .select(['j.id', 'j.technician', 'j.backAt', 'j.price', 'j.storeJobId', 's.price as billed'])
    .where('j.ticketId', '=', input.ticketId)
    .where('j.storeId', '=', qctx.storeId)
    .orderBy('j.backAt', 'asc')
    .orderBy('j.id', 'asc')
    .execute();
  const here = {
    tenantId: qctx.tenantId,
    storeId: qctx.storeId ?? '',
    ticketId: input.ticketId,
  };
  const storeJob = await openStoreJob(
    qctx.db,
    here,
    summary.outAt === null ? null : Number(summary.outAt),
  );
  const told = await openStoreJob(qctx.db, here);
  const forStore = await storeJobHere(qctx.db, here);

  const assignedTo = (event: (typeof events)[number]): string | null => {
    if (event.kind !== REPAIR_OP.technicianAssigned) return null;
    const { technicianId } = parseJson<{ technicianId?: unknown }>(event.detailJson, {});
    return typeof technicianId === 'string' ? technicianId : null;
  };
  const names = await userNames(qctx.db, [
    summary.technicianId,
    detail.createdBy,
    ...events.map((event) => event.actorId),
    ...events.flatMap((event) => assignedTo(event) ?? []),
  ]);
  // Money records are read with money.read: a technician's servisan shows none, and a store device
  // whose people may not read them may not hold them.
  const paymentsReadable = qctx.hasPermission(MONEY_PERMISSION.read);
  const returnedAt = detail.returnedAt === null ? null : Number(detail.returnedAt);
  const handedOverAt =
    summary.location === 'returned'
      ? ((await latestHandovers(qctx.db, here.storeId, [input.ticketId])).get(input.ticketId) ??
        returnedAt)
      : null;
  const contact = (await contactsOf(qctx))(summary);
  const row = toSummary(summary, names, paymentsReadable, contact);
  const { refunds, givenBack, deposit, bill, downPaymentSettled } = paymentsReadable
    ? await ticketMoney(qctx, row)
    : { refunds: [], givenBack: [], deposit: null, bill: null, downPaymentSettled: false };
  const approved = await approvedRequestIds(qctx.db as unknown as Kysely<never>, {
    tenantId: qctx.tenantId,
    storeId: qctx.storeId ?? '',
    kind: REPAIR_APPROVAL_KIND.discount,
    targetId: summary.id,
  });
  const undone = new Set(
    events
      .filter((event) => event.kind === REPAIR_OP.changeReverted)
      .flatMap((event) => parseJson<{ undoes?: string[] }>(event.detailJson, {}).undoes ?? []),
  );
  const slipPrints: Record<SlipKind, number> = { intake: 0, handover: 0 };
  for (const event of events) {
    if (event.kind !== REPAIR_OP.slipPrinted) continue;
    const { slip } = parseJson<{ slip?: string }>(event.detailJson, {});
    if (slip === 'intake' || slip === 'handover') slipPrints[slip] += 1;
  }

  return {
    rows: [
      {
        ...row,
        keptCustomerId: contact.keptId,
        // Read only while the store has the phone to test: nobody sees it once it went home.
        devicePasscode: summary.location === 'in_store' ? detail.devicePasscode : null,
        intakeNotes: detail.intakeNotes,
        checklist: parseJson<{ state: ChecklistState; note: string }[]>(
          detail.checklistJson,
          [],
        ).map((check) => ({ ...recordedOption(check), state: check.state, note: check.note })),
        peripherals: parseJson<unknown[]>(detail.peripheralsJson, []).map(recordedOption),
        repairTypes: parseJson<RecordedRepairType[]>(detail.repairTypesJson, []),
        claimOfTicketId: detail.claimOfTicketId,
        statusCode: detail.statusCode,
        claimOf:
          claimed === undefined
            ? null
            : {
                id: claimed.id,
                ticketNumber: claimed.ticketNumber,
                repairTypes: parseJson<RecordedRepairType[]>(claimed.repairTypesJson, []),
                returnedAt: claimed.returnedAt === null ? null : Number(claimed.returnedAt),
              },
        claims: claims.map(({ id, ticketNumber, location }) => ({
          id,
          ticketNumber,
          inStore: location === 'in_store',
        })),
        intakePhotos: intakePhotoAngles(detail.intakePhotosJson),
        createdBy: detail.createdBy,
        createdByName: names.get(detail.createdBy) ?? null,
        returnedBy: detail.returnedBy,
        returnedByName: detail.returnedBy === null ? null : (names.get(detail.returnedBy) ?? null),
        returnedAt,
        handedOverAt,
        workStarted: events.some(
          (event) => WORK_START_KINDS.includes(event.kind) && !undone.has(event.id),
        ),
        slipPrints,
        refunds,
        givenBack,
        deposit,
        bill,
        downPaymentSettled,
        quoteLines: lines.map((line) => ({
          id: line.id,
          kind: line.kind as QuoteLineKind,
          description: line.description,
          amount: Number(line.amount),
          typedAmount: line.typedAmount === null ? null : Number(line.typedAmount),
          loweredBy: Number(line.loweredBy ?? 0),
          choiceId: line.choiceId,
          status: line.status as QuoteLineStatus,
          reason: line.reason,
          customerAgreed: line.customerAgreed === null ? null : Number(line.customerAgreed) === 1,
          createdBy: line.createdBy,
          createdAt: Number(line.createdAt),
          decidedBy: line.decidedBy,
          decidedAt: line.decidedAt === null ? null : Number(line.decidedAt),
          decisionNote: line.decisionNote,
          approved: approved.has(line.id),
        })),
        photos: photos.map((photo) => ({ ...photo, capturedAt: Number(photo.capturedAt) })),
        events: events.map((event) => ({
          id: event.id,
          kind: event.kind,
          actorId: event.actorId,
          actorName: names.get(event.actorId) ?? null,
          technicianName: names.get(assignedTo(event) ?? '') ?? null,
          at: Number(event.at),
          detail: parseJson(event.detailJson, {}),
        })),
        outsideJobs: outsideJobs.map((job) => ({
          id: job.id,
          technician: job.technician,
          backAt: Number(job.backAt),
          price: job.price === null ? null : Number(job.price),
          theirBill: job.billed !== null,
          lost: job.storeJobId === job.id,
        })),
        storeJob,
        strayStoreJob:
          told === null || told.id === storeJob?.id
            ? null
            : { id: told.id, toStoreId: told.toStoreId },
        forStore,
      },
    ],
    nextCursor: null,
  };
}

export const getTicketQuery = {
  name: 'getTicket',
  permission: REPAIR_PERMISSION.read,
  input: getTicketInput,
  handler: getTicketHandler,
} as const;

// ── ticketGrades ───────────────────────────────────────────────────────────────────────────────

export const ticketGradesInput = z
  .object({ ids: z.array(z.string().min(1)).min(1).max(TICKET_GRADES_MAX) })
  .strict();
export type TicketGradesInput = z.infer<typeof ticketGradesInput>;

/** What a servisan's parts are judged against: its repair types and their agreed grades. */
export interface TicketGradesRow {
  readonly id: string;
  readonly repairTypes: readonly RecordedRepairType[];
  /** Its "Kualitas sparepart dicek" events, as part-grade-check.ts reads them. */
  readonly events: readonly Pick<TicketEventRow, 'kind' | 'at'>[];
}

/** The agreed grades of these servisans of this store, and when their parts were last checked. */
export async function ticketGradesHandler(
  input: TicketGradesInput,
  qctx: Qctx,
): Promise<QueryPage<TicketGradesRow>> {
  const tickets = await qctx.db
    .selectFrom('repairTickets')
    .select(['id', 'repairTypesJson'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('id', 'in', input.ids)
    .execute();
  const checks = await qctx.db
    .selectFrom('repairTicketEvents')
    .select(['ticketId', 'kind', 'at'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('ticketId', 'in', input.ids)
    .where('kind', '=', REPAIR_OP.partGradesChecked)
    .execute();
  return {
    rows: tickets.map((ticket) => ({
      id: ticket.id,
      repairTypes: parseJson<RecordedRepairType[]>(ticket.repairTypesJson, []),
      events: checks
        .filter((check) => check.ticketId === ticket.id)
        .map((check) => ({ kind: check.kind, at: Number(check.at) })),
    })),
    nextCursor: null,
  };
}

export const ticketGradesQuery = {
  name: 'ticketGrades',
  permission: REPAIR_PERMISSION.read,
  input: ticketGradesInput,
  handler: ticketGradesHandler,
} as const;

// ── technicianLoads ────────────────────────────────────────────────────────────────────────────

export const technicianLoadsInput = z.object({}).strict();
export type TechnicianLoadsInput = z.infer<typeof technicianLoadsInput>;

/** How many repairs each technician holds that are still in the store and being worked on. */
export async function technicianLoadsHandler(
  _input: TechnicianLoadsInput,
  qctx: Qctx,
): Promise<QueryPage<{ readonly technicianId: string; readonly load: number }>> {
  const rows = await qctx.db
    .selectFrom('repairTickets')
    .select((eb) => ['technicianId', eb.fn.countAll<number>().as('load')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('outcome', 'in', IN_PROGRESS_OUTCOMES)
    .where('location', '=', 'in_store')
    // One out for repair elsewhere is on nobody's bench here.
    .where('outAt', 'is', null)
    .where('technicianId', 'is not', null)
    .groupBy('technicianId')
    .execute();
  return {
    rows: rows.map((row) => ({ technicianId: row.technicianId ?? '', load: Number(row.load) })),
    nextCursor: null,
  };
}

export const technicianLoadsQuery = {
  name: 'technicianLoads',
  permission: REPAIR_PERMISSION.read,
  input: technicianLoadsInput,
  handler: technicianLoadsHandler,
} as const;

// ── nextTicketCounter (the openTicket command's read seam) ─────────────────────────────────────

export const nextTicketCounterInput = z.object({ deviceId: z.string().min(1) }).strict();
export type NextTicketCounterInput = z.infer<typeof nextTicketCounterInput>;

/**
 * The next per-device counter for this device's ticket-number code. Takes the highest counter among
 * every visible ticket that shares the code, so a code collision with another synced device also
 * avoids a duplicate, and among this device's refused intakes, whose slips may be out.
 *
 * One index seek, not a scan: these expressions match the client index
 * `idx_repair_tickets_device_counter` (db-client migration 7) exactly, so SQLite answers the MAX from
 * the index end. The counter is compared as an integer because `XXX-10000` sorts before `XXX-9999`
 * as text.
 */
export async function nextTicketCounterHandler(
  input: NextTicketCounterInput,
  qctx: Qctx,
): Promise<QueryPage<{ readonly counter: number }>> {
  const code = deviceCode(input.deviceId);
  const row = await maxTicketCounter(qctx.db, qctx, code).executeTakeFirst();
  const refused = await highestRefusedCounter(
    qctx.db,
    [REPAIR_OP.ticketOpened],
    'ticketNumber',
    `${code}-`,
  );
  return {
    rows: [{ counter: Math.max(Number(row?.counter ?? 0), refused) + 1 }],
    nextCursor: null,
  };
}

/** The highest counter for a device code in one store. Exported so a test can check its plan. */
export function maxTicketCounter(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string | null },
  code: string,
) {
  return db
    .selectFrom('repairTickets')
    .select(
      // Only well-formed numbers count (4 to 9 digits after the code): a malformed number synced
      // from another device is NULL here instead of casting to 0 or saturating at INT64 max.
      sql<
        number | null
      >`MAX(CASE WHEN length(ticket_number) BETWEEN 8 AND 13 AND substr(ticket_number, 5) NOT GLOB '*[^0-9]*' THEN CAST(substr(ticket_number, 5) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where(sql<string>`substr(ticket_number, 1, 4)`, '=', `${code}-`);
}

export const nextTicketCounterQuery = {
  name: 'nextTicketCounter',
  permission: REPAIR_PERMISSION.intake,
  input: nextTicketCounterInput,
  handler: nextTicketCounterHandler,
} as const;

// ── intakeOptionSettings (the lists intake offers, and the owner's editor) ─────────────────────

export const intakeOptionSettingsInput = z.object({}).strict();

/**
 * The franchise's intake lists and what this store hides. A list the owner never saved is the
 * default one, so a new tenant's intake looks exactly like it did when the lists were code.
 */
export async function intakeOptionSettingsHandler(
  _input: z.infer<typeof intakeOptionSettingsInput>,
  qctx: Qctx,
): Promise<QueryPage<IntakeOptionSettings>> {
  const settings = await readIntakeOptionSettings(qctx.db, qctx.tenantId, qctx.storeId);
  return { rows: [settings], nextCursor: null };
}

/** The franchise's intake lists and one store's hidden items, as these records hold them now. */
export async function readIntakeOptionSettings(
  db: Qctx['db'],
  tenantId: string,
  storeId: string | null,
): Promise<IntakeOptionSettings> {
  const known = (list: string): list is IntakeOptionList =>
    (INTAKE_OPTION_LISTS as readonly string[]).includes(list);

  const lists: Record<IntakeOptionList, readonly IntakeOption[]> = { ...DEFAULT_INTAKE_OPTIONS };
  const franchise = await db
    .selectFrom('repairIntakeOptions')
    .select(['list', 'itemsJson'])
    .where('tenantId', '=', tenantId)
    .execute();
  for (const row of franchise) {
    if (known(row.list)) lists[row.list] = parseJson<IntakeOption[]>(row.itemsJson, []);
  }

  const hidden: Record<IntakeOptionList, readonly string[]> = { ...NOTHING_HIDDEN };
  const store = await db
    .selectFrom('repairStoreIntakeOptions')
    .select(['list', 'hiddenJson'])
    .where('storeId', '=', storeId)
    .execute();
  for (const row of store) {
    if (known(row.list)) hidden[row.list] = parseJson<string[]>(row.hiddenJson, []);
  }

  return { lists, hidden };
}

export const intakeOptionSettingsQuery = {
  name: 'intakeOptionSettings',
  permission: REPAIR_PERMISSION.read,
  input: intakeOptionSettingsInput,
  handler: intakeOptionSettingsHandler,
} as const;

// ── cancelFees (what a cancelled servisan costs at this store) ───────────────────────────────

export interface CancelFees {
  /** Before any work started on the phone. */
  readonly beforeWork: number;
  /** Once a technician has started work on it. */
  readonly afterWork: number;
  /** When a technician could not repair it. */
  readonly unrepairable: number;
}

/**
 * The store's fee for cancelling this ticket now: after-work once work has ever started, but never
 * more than the agreed repair price, since no customer pays more to cancel than to repair (Joseph,
 * 2026-11-01). With no price agreed yet the store's fee stands. A warranty claim was free, so it
 * costs nothing to cancel unless the owner sets a fee.
 */
export function standardCancelFee(
  ticket: Pick<TicketDetailRow, 'workStarted' | 'claimOfTicketId' | 'quoteTotal'> & {
    readonly unrepairableReason?: string | null;
  },
  fees: CancelFees,
): number {
  if (ticket.unrepairableReason != null) return unrepairableFee(ticket, fees);
  return feeWithin(ticket, ticket.workStarted ? fees.afterWork : fees.beforeWork);
}

/** The store's fee for a phone its technician could not repair, under the same limits as a cancel. */
export function unrepairableFee(
  ticket: Pick<TicketDetailRow, 'claimOfTicketId' | 'quoteTotal'>,
  fees: Pick<CancelFees, 'unrepairable'>,
): number {
  return feeWithin(ticket, fees.unrepairable);
}

function feeWithin(
  ticket: Pick<TicketDetailRow, 'claimOfTicketId' | 'quoteTotal'>,
  fee: number,
): number {
  if (ticket.claimOfTicketId !== null) return 0;
  return ticket.quoteTotal > 0 ? Math.min(fee, ticket.quoteTotal) : fee;
}

/**
 * What a cancel's fee is measured from against a limited role's limit. A finished phone was to
 * be paid its price, so a fee below that price is a drop as much as one below the store's
 * fee on unfinished work: cancelling a finished repair at the fee must not send it home cheaper for
 * free.
 */
export interface CancelBasis {
  /** The store's fee for this servisan now. */
  readonly standard: number;
  /** Whether it was finished (`finishedRepair`), even if its work was reopened since. */
  readonly finished: boolean;
  readonly quoteTotal: number;
}

/** The bill a cancel's fee drops from: a finished phone's price, else the store's fee. */
export function cancelBase(basis: CancelBasis): number {
  return basis.finished ? Math.max(basis.standard, basis.quoteTotal) : basis.standard;
}

/**
 * What a cancel at `fee` counts against a limited role's limit: a fee below its base
 * (`cancelBase`) is a price drop on the servisan, counted with the discounts already on it
 * (`discounts`); otherwise nothing. The same for the rule, an approval request and the step that
 * decides whether to ask.
 */
export function cancelDrop(basis: CancelBasis, fee: number, discounts: number): number {
  const drop = cancelBase(basis) - fee;
  return drop > 0 ? drop + discounts : drop;
}

/**
 * How far below the store's fee a limited role may cut a cancel's fee without asking, or null when
 * it is not limited or has no room (any cut is then asked, and the step says so). A finished phone
 * cancelled at the store's fee already uses its price less that fee.
 */
export function cancelRoom(
  limit: number | null,
  basis: CancelBasis | null,
  discounts: number,
): number | null {
  if (limit === null || basis === null || basis.standard === 0) return null;
  const used = cancelBase(basis) - basis.standard;
  const room = Math.min(limit - discounts - used, basis.standard);
  return room > 0 ? room : null;
}

/** A store that never set its fees charges nothing, as before fees existed. */
export const NO_CANCEL_FEES: CancelFees = { beforeWork: 0, afterWork: 0, unrepairable: 0 };

/** A stored fees row as numbers (Postgres hands them back as text). */
export function cancelFeesOf(row: {
  readonly [K in keyof CancelFees]: number | string;
}): CancelFees {
  return {
    beforeWork: Number(row.beforeWork),
    afterWork: Number(row.afterWork),
    unrepairable: Number(row.unrepairable),
  };
}

export const cancelFeesInput = z.object({}).strict();

export async function cancelFeesHandler(
  _input: z.infer<typeof cancelFeesInput>,
  qctx: Qctx,
): Promise<QueryPage<CancelFees>> {
  const row = await qctx.db
    .selectFrom('repairStoreCancelFees')
    .select(['beforeWork', 'afterWork', 'unrepairable'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  const fees = row === undefined ? NO_CANCEL_FEES : cancelFeesOf(row);
  return { rows: [fees], nextCursor: null };
}

export const cancelFeesQuery = {
  name: 'cancelFees',
  permission: REPAIR_PERMISSION.read,
  input: cancelFeesInput,
  handler: cancelFeesHandler,
} as const;

// ── uncollectedDays (when a phone nobody collected is flagged) ───────────────────────────────

export const uncollectedDaysInput = z.object({}).strict();

/** After how many days this store flags a ready phone still in the store; 30 until it sets one. */
export async function uncollectedDaysHandler(
  _input: z.infer<typeof uncollectedDaysInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly days: number }>> {
  return { rows: [{ days: await storeUncollectedDays(qctx.db, qctx) }], nextCursor: null };
}

/** After how many days the store flags a ready phone nobody collected (and an owner may let it go). */
export async function storeUncollectedDays(
  db: Pick<Kysely<RepairDatabase>, 'selectFrom'>,
  store: { readonly tenantId: string; readonly storeId: string | null },
): Promise<number> {
  const row = await db
    .selectFrom('repairStoreUncollected')
    .select('days')
    .where('tenantId', '=', store.tenantId)
    .where('storeId', '=', store.storeId)
    .executeTakeFirst();
  return row === undefined ? DEFAULT_UNCOLLECTED_DAYS : Number(row.days);
}

// ── lateDays (when unfinished work is late) ──────────────────────────────────────────────────

export const lateDaysInput = z.object({}).strict();

/** After how many days this store's unfinished servisan is late; 3 until it sets one. */
export async function lateDaysHandler(
  _input: z.infer<typeof lateDaysInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly days: number }>> {
  const row = await qctx.db
    .selectFrom('repairStoreLate')
    .select('days')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  return {
    rows: [{ days: row === undefined ? DEFAULT_LATE_DAYS : Number(row.days) }],
    nextCursor: null,
  };
}

export const lateDaysQuery = {
  name: 'lateDays',
  permission: REPAIR_PERMISSION.read,
  input: lateDaysInput,
  handler: lateDaysHandler,
} as const;

// ── storeMessages (automatic WhatsApp) ───────────────────────────────────────────────────────

export interface StoreMessages {
  /** Whether the store's WhatsApp sends by itself. */
  readonly sends: boolean;
  /** Rupiah a month. */
  readonly monthlyLimit: number;
}

export const storeMessagesInput = z.object({}).strict();

/** Whether this store sends automatic WhatsApp messages; off until it turns them on. */
export async function storeMessagesHandler(
  _input: z.infer<typeof storeMessagesInput>,
  qctx: Qctx,
): Promise<QueryPage<StoreMessages>> {
  const row = await qctx.db
    .selectFrom('repairStoreMessages')
    .select(['sends', 'monthlyLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  return { rows: [toStoreMessages(row)], nextCursor: null };
}

export function toStoreMessages(
  row: { readonly sends: number; readonly monthlyLimit: number | string } | undefined,
): StoreMessages {
  return row === undefined
    ? { sends: false, monthlyLimit: DEFAULT_MESSAGE_LIMIT }
    : { sends: Number(row.sends) === 1, monthlyLimit: Number(row.monthlyLimit) };
}

export const storeMessagesQuery = {
  name: 'storeMessages',
  permission: REPAIR_PERMISSION.read,
  input: storeMessagesInput,
  handler: storeMessagesHandler,
} as const;

// ── technicianSkills (which repairs each technician takes) ───────────────────────────────────

export const technicianSkillsInput = z.object({}).strict();

/** One technician's repair types, by their ids on the owner's list. */
export interface TechnicianSkillsRow {
  readonly userId: string;
  readonly repairTypes: readonly string[];
}

/**
 * The technicians this store has narrowed to some repair types. Anyone not listed takes every
 * repair, so a store that never set it lists nobody.
 */
export async function technicianSkillsHandler(
  _input: z.infer<typeof technicianSkillsInput>,
  qctx: Qctx,
): Promise<QueryPage<TechnicianSkillsRow>> {
  const row = await qctx.db
    .selectFrom('repairStoreSkills')
    .select('skillsJson')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  const rows =
    row === undefined ? [] : (JSON.parse(row.skillsJson) as readonly TechnicianSkillsRow[]);
  return { rows: [...rows], nextCursor: null };
}

export const technicianSkillsQuery = {
  name: 'technicianSkills',
  permission: REPAIR_PERMISSION.read,
  input: technicianSkillsInput,
  handler: technicianSkillsHandler,
} as const;

// ── lastPhoneCheck (the latest walk along the shelves) ───────────────────────────────────────

export const lastPhoneCheckInput = z.object({}).strict();

export interface PhoneCheckRow {
  readonly id: string;
  readonly checkedAt: number;
  readonly checkedBy: string;
  readonly checkedByName: string | null;
  readonly found: number;
  readonly missing: number;
}

/**
 * The store's latest check of its phones, by the checking phone's clock; none before the first.
 * A lone "found it" after a check is left out: it is not a walk along the shelves, even of one phone.
 */
export async function lastPhoneCheckHandler(
  _input: z.infer<typeof lastPhoneCheckInput>,
  qctx: Qctx,
): Promise<QueryPage<PhoneCheckRow>> {
  const row = await qctx.db
    .selectFrom('repairPhoneChecks')
    .select(['id', 'checkedAt', 'checkedBy', 'found', 'missing'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('shelf', '=', 1)
    .orderBy('checkedAt', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const names = await userNames(qctx.db, [row.checkedBy]);
  return {
    rows: [
      {
        id: row.id,
        checkedAt: Number(row.checkedAt),
        checkedBy: row.checkedBy,
        checkedByName: names.get(row.checkedBy) ?? null,
        found: Number(row.found),
        missing: Number(row.missing),
      },
    ],
    nextCursor: null,
  };
}

export const lastPhoneCheckQuery = {
  name: 'lastPhoneCheck',
  permission: REPAIR_PERMISSION.read,
  input: lastPhoneCheckInput,
  handler: lastPhoneCheckHandler,
} as const;

// ── peopleNames (whose change a flag is about) ──────────────────────────────────────────────

export const peopleNamesInput = z.object({ userIds: z.array(z.string().min(1)).max(500) }).strict();

/** The names of the people this device knows among `userIds`. */
export const peopleNamesQuery = {
  name: 'peopleNames',
  permission: REPAIR_PERMISSION.read,
  input: peopleNamesInput,
  handler: async (
    { userIds }: z.infer<typeof peopleNamesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly userId: string; readonly name: string }>> => ({
    rows: [...(await userNames(qctx.db, userIds))].map(([userId, name]) => ({ userId, name })),
    nextCursor: null,
  }),
} as const;

// ── limitUsesOf (what the changes flagged past a day's limit took) ──────────────────────────

export const limitUsesOfInput = z.object({ opIds: z.array(z.string().min(1)).max(500) }).strict();

/** What a change took of its author's limits (core sync/limit-uses.ts): the server says it. */
export interface LimitUseRow extends RecordUse {
  readonly opId: string;
  /** The store day, `2026-12-31`. */
  readonly day: string;
}

export const limitUsesOfQuery = {
  name: 'limitUsesOf',
  permission: REPAIR_PERMISSION.read,
  input: limitUsesOfInput,
  handler: async (
    { opIds }: z.infer<typeof limitUsesOfInput>,
    qctx: Qctx,
  ): Promise<QueryPage<LimitUseRow>> => ({
    rows: await limitUsesOfOps(qctx.db as never, opIds),
    nextCursor: null,
  }),
} as const;

export const uncollectedDaysQuery = {
  name: 'uncollectedDays',
  permission: REPAIR_PERMISSION.read,
  input: uncollectedDaysInput,
  handler: uncollectedDaysHandler,
} as const;

// ── printSettings (what this store's slips print besides the servisan) ──────────────────────

export interface PrintSettings {
  /** The business name in large type; null prints the store's own name. */
  readonly name: string | null;
  readonly address: string;
  readonly phone: string;
  /** The logo picture, to fetch like any synced photo; null when there is none. */
  readonly logo: {
    readonly mediaId: string;
    readonly sha256: string;
    readonly mime: string;
  } | null;
  readonly logoOnDotMatrix: boolean;
  /** The store's not-collected days, which the app's intake terms say (slip-terms.ts). */
  readonly uncollectedDays: number;
  /** One term per line; null prints the app's default terms. */
  readonly intakeTerms: string | null;
  readonly handoverTerms: string | null;
  /** The closing text of its sale receipts; null prints the app's thanks. */
  readonly receiptNote: string | null;
}

/** A store that never set anything prints its name and the default terms. */
export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  name: null,
  address: '',
  phone: '',
  logo: null,
  logoOnDotMatrix: false,
  uncollectedDays: DEFAULT_UNCOLLECTED_DAYS,
  intakeTerms: null,
  handoverTerms: null,
  receiptNote: null,
};

export const printSettingsInput = z.object({}).strict();

export async function printSettingsHandler(
  _input: z.infer<typeof printSettingsInput>,
  qctx: Qctx,
): Promise<QueryPage<PrintSettings>> {
  const row = await qctx.db
    .selectFrom('repairStorePrintSettings')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  const uncollectedDays = await storeUncollectedDays(qctx.db, qctx);
  const settings: PrintSettings =
    row === undefined
      ? { ...DEFAULT_PRINT_SETTINGS, uncollectedDays }
      : {
          name: row.name,
          address: row.address,
          phone: row.phone,
          logo:
            row.logoMediaId === null || row.logoSha256 === null || row.logoMime === null
              ? null
              : { mediaId: row.logoMediaId, sha256: row.logoSha256, mime: row.logoMime },
          logoOnDotMatrix: Number(row.logoOnDotMatrix) === 1,
          uncollectedDays,
          intakeTerms: row.intakeTerms,
          handoverTerms: row.handoverTerms,
          receiptNote: row.receiptNote,
        };
  return { rows: [settings], nextCursor: null };
}

export const printSettingsQuery = {
  name: 'printSettings',
  permission: REPAIR_PERMISSION.read,
  input: printSettingsInput,
  handler: printSettingsHandler,
} as const;

// ── reminderSettings (when this store reminds its customers) ─────────────────────────────────

export const reminderSettingsInput = z.object({}).strict();

/** When this store reminds customers; 3, 14 and 30 days with no review ask until it sets its own. */
export async function reminderSettingsHandler(
  _input: z.infer<typeof reminderSettingsInput>,
  qctx: Qctx,
): Promise<QueryPage<ReminderSettings>> {
  const row = await qctx.db
    .selectFrom('repairStoreReminders')
    .select(['pickupDaysJson', 'reviewDays', 'reviewLink'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .executeTakeFirst();
  return {
    rows: [
      row === undefined
        ? DEFAULT_REMINDER_SETTINGS
        : {
            pickupDays: JSON.parse(row.pickupDaysJson) as number[],
            reviewDays: Number(row.reviewDays),
            reviewLink: row.reviewLink,
          },
    ],
    nextCursor: null,
  };
}

export const reminderSettingsQuery = {
  name: 'reminderSettings',
  permission: REPAIR_PERMISSION.read,
  input: reminderSettingsInput,
  handler: reminderSettingsHandler,
} as const;

// ── outsideTechnicians (who this store sends phones to) ───────────────────────────────────────

export interface OutsideTechnician {
  readonly name: string;
  readonly phone: string | null;
}

/** The latest trips read for the names, and the most names offered. */
const OUTSIDE_TRIPS_READ = 100;
const OUTSIDE_NAMES_MAX = 6;

/** What a trip's history entry says of whoever took the phone. */
interface OutsideTrip {
  readonly sentTo: string;
  readonly sentPhone: string | null;
}

/** Each name once, from the trips latest first, with the latest number given for it. */
export function outsideNames(trips: readonly OutsideTrip[]): readonly OutsideTechnician[] {
  const known = new Map<string, OutsideTechnician>();
  for (const { sentTo, sentPhone } of trips) {
    const key = sentTo.toLowerCase();
    const seen = known.get(key);
    if (seen === undefined) known.set(key, { name: sentTo, phone: sentPhone });
    else if (seen.phone === null) known.set(key, { ...seen, phone: sentPhone });
  }
  return [...known.values()].slice(0, OUTSIDE_NAMES_MAX);
}

export const outsideTechniciansInput = z.object({}).strict();

/** Who this store sent phones to before, the latest first, so a name is picked, not typed again. */
export async function outsideTechniciansHandler(
  _input: z.infer<typeof outsideTechniciansInput>,
  qctx: Qctx,
): Promise<QueryPage<OutsideTechnician>> {
  const trips = await qctx.db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('kind', '=', REPAIR_OP.deviceSentOut)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .limit(OUTSIDE_TRIPS_READ)
    .execute();
  return {
    rows: outsideNames(trips.map((trip) => JSON.parse(trip.detailJson) as OutsideTrip)),
    nextCursor: null,
  };
}

export const outsideTechniciansQuery = {
  name: 'outsideTechnicians',
  permission: REPAIR_PERMISSION.read,
  input: outsideTechniciansInput,
  handler: outsideTechniciansHandler,
} as const;

// ── unrepairableCounts (how often each technician gave up on a phone) ────────────────────────

export interface UnrepairableCount {
  readonly technicianId: string;
  readonly count: number;
}

export const unrepairableCountsInput = z.object({ since: z.number().int() }).strict();

/** This store's servisan standing as beyond repair since then, by the technician who said so. */
export async function unrepairableCountsHandler(
  input: z.infer<typeof unrepairableCountsInput>,
  qctx: Qctx,
): Promise<QueryPage<UnrepairableCount>> {
  const rows = await qctx.db
    .selectFrom('repairTickets')
    .select((eb) => ['cancelledBy', eb.fn.countAll().as('count')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('unrepairableReason', 'is not', null)
    .where('cancelledAt', '>=', input.since)
    .groupBy('cancelledBy')
    .execute();
  return {
    rows: rows.flatMap((row) =>
      row.cancelledBy === null ? [] : [{ technicianId: row.cancelledBy, count: Number(row.count) }],
    ),
    nextCursor: null,
  };
}

export const unrepairableCountsQuery = {
  name: 'unrepairableCounts',
  permission: REPAIR_PERMISSION.read,
  input: unrepairableCountsInput,
  handler: unrepairableCountsHandler,
} as const;
