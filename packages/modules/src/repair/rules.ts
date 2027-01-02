// The `repair` op rules: what must hold in the current records for each op to be recorded.
//
// Declared on each op type (operations.ts) and run on both sides (core module/op-rules.ts): the
// device's append path runs them on every op a command produces before saving, and the server runs
// them on every pushed op against its own records before accepting it. So these are the ONLY copy
// of the repair state rules: the commands compose ops and leave the refusing to these.
//
// Every read is constrained to the op's own store, so an op naming another store's ticket finds
// nothing. Reads are dialect-neutral (SQLite on the device, Postgres on the server); Postgres hands
// `bigint` columns back as strings, hence the `Number(...)` on money.
import { sql, type Kysely } from 'kysely';
import type { z } from 'zod';

import {
  defineRefusals,
  isUnheard,
  knownFrom,
  refuseUnlessUnheard,
  type DomainError,
  type OpRule,
} from '@bolusi/core';
import type { MediaRef, SignedOperation } from '@bolusi/schemas';

import { approvedInput, approvedPermit } from '../approvals/permits.js';
import { INVENTORY_ITEM_ENTITY, PART_USE_KINDS } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import {
  REPAIR_APPROVAL_KIND,
  REPAIR_UNDO_GRACE_MS,
  REPAIR_BOOKING_ENTITY,
  REPAIR_STORE_CLOSURE_ENTITY,
  REPAIR_STORE_JOB_ENTITY,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_PRICE_ENTITY,
  REPAIR_TICKET_ENTITY,
  type DeviceLocation,
  type QuoteLineKind,
  type QuoteLineStatus,
  type RepairOutcome,
  type WorkPhotoStage,
  WORK_START_KINDS,
} from './constants.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import {
  cancelledUnheard,
  depositHeld,
  depositLeft,
  documentBalance,
  documentTotal,
} from '../money/rules.js';
import { customerBonLimit, customerCategoryAt } from '../sales/bon-limit.js';
import { lowestPricesKnown } from '../sales/known-terms.js';
import { loadPrices, sellPrice } from '../sales/pricing.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import {
  handoverProblem,
  intakeListProblems,
  needsOwnershipVideo,
  DEFAULT_INTAKE_OPTIONS,
  EARLIER_REPAIR_TYPES,
  gradeOf,
  hiddenAfterSave,
  isInstallJob,
  listAfterSave,
  recordedOption,
  storeIntakeOptions,
  warrantyUntil,
  type IntakeOption,
  type IntakeOptionList,
  type IntakeOptionSettings,
  type RecordedRepairType,
  type SavedList,
} from './intake-options.js';
import { sameModelAnySpelling } from './device-models.js';
import { removedAccessories } from './applier.js';
import { claimPutIntoRusak, type ClaimReason } from './claim-reason.js';
import { correctableLine, finishedRepair, uncollectedBefore } from './flows.js';
import { installMixed, installPartsProblem } from './install-job.js';
import { belowList, listedRow } from './listed-quote.js';
import { REPAIR_DOCUMENT_KIND, repairMoneyDocument } from './money-document.js';
import {
  cancelBase,
  cancelDrop,
  type CancelBasis,
  NO_CANCEL_FEES,
  readIntakeOptionSettings,
  standardCancelFee,
  storeUncollectedDays,
  type CancelFees,
  cancelFeesOf,
  unrepairableFee,
} from './queries.js';
import { bookingCodeFor } from './booking-link.js';
import {
  bookingStatus,
  bookingStepRefusal,
  slotRefusal,
  type BookingStep,
} from './booking-machine.js';
import type {
  bookingArrivedPayload,
  bookingCancelledPayload,
  bookingDetailsPayload,
  bookingLinkSetPayload,
  bookingPartSetPayload,
  bookingTimePayload,
  cancelFeeChangedPayload,
  changeRevertedPayload,
  deviceReturnedPayload,
  ticketClaimedPayload,
  downPaymentCorrectedPayload,
  downPaymentReceivedPayload,
  intakeOptionsChangedPayload,
  quoteChangedPayload,
  quoteCorrectedPayload,
  priceChoicesOfferedPayload,
  quoteChangeProposedPayload,
  quoteProposalDeclinedPayload,
  phonesCheckedPayload,
  slipPrintedPayload,
  statusLinkMadePayload,
  storeJobClosedPayload,
  storeJobReturnedPayload,
  storeJobSentPayload,
  storeJobTakenPayload,
  storeJobWithdrawnPayload,
  technicianAssignedPayload,
  ticketDetailsCorrectedPayload,
  ticketOpenedPayload,
  workPhotosAddedPayload,
  unrepairableMarkedPayload,
} from './operations.js';
import {
  readyToCollect,
  servisanOpen,
  releasableFrom,
  stepRefusal,
  type TicketStepFacts,
  type TicketStepName,
} from './machine.js';
import { choicesOpen, withPickedType } from './price-choices.js';
import { pricesForModels, type PriceRow } from './price-rows.js';
import type { RepairDatabase } from './schema.js';
import { openTrip, sameOutsideJobs, type TripEvent } from './outside-jobs.js';
import { openStoreJob, storeJobHere, storeJobPrice } from './store-jobs.js';
import { statusCodeFor } from './status-link.js';
import type { MoneyDatabase } from '../money/schema.js';
import { requireDeviceNumber } from '../shared/device-number.js';
import { customerRecords, sameCustomerSql } from '../shared/same-customer.js';

type Rule = OpRule<RepairDatabase>;
type Db = Parameters<Rule>[1]['db'];

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

/** Every reason a repair change is refused, each with its own copy at `repair.refusal.<reason>`. */
export const REPAIR_REFUSALS = defineRefusals(
  'repair',
  [
    'alreadyRecorded',
    'customerNotFound',
    'ticketNotFound',
    'priceChangeNotFound',
    'wrongSign',
    'belowZero',
    'numberNotThisDevice',
    'numberUsed',
    'returned',
    'cancelled',
    'notStarted',
    'inRepair',
    'waitingForParts',
    'repaired',
    'notFinished',
    'alreadyYours',
    'alreadyAssigned',
    'notTechnician',
    'noTechnician',
    'needsBeforePhoto',
    'needsAfterPhoto',
    'priceChangeDecided',
    'priceChangeDifferent',
    'priceChangesPending',
    'priceNotCorrectable',
    'priceCorrectedSince',
    'invalidOptions',
    'notThisStore',
    'discountOwnerOnly',
    'belowList',
    'installMixed',
    'installPartNotPicked',
    'installPartBelowPrice',
    'installPartUnpriced',
    'installSwitchNotYours',
    'customerAgreementMismatch',
    'downPaymentAboveTotal',
    'downPaymentRecorded',
    'downPaymentRefunded',
    'downPaymentCharged',
    'downPaymentMethodUnsaid',
    'downPaymentMethodShort',
    'repairTypesNotYours',
    'claimNotReturned',
    'claimOfClaim',
    'claimStillOpen',
    'claimWithTypes',
    'claimReasonNeeded',
    'claimReasonOnlyClaim',
    'claimPartNotUsed',
    'warrantyEnded',
    'claimChargeOwnerOnly',
    'claimOtherPhone',
    'claimOtherImei',
    'partsNotInWork',
    'partsNotYours',
    'notPaid',
    'unpaidOwnerOnly',
    'overLimit',
    'handoverAccessories',
    'handoverNoteNeeded',
    'statusLinkMismatch',
    'ownershipVideoNeeded',
    'freeHandoverOwnerOnly',
    'notReturned',
    'notCancelled',
    'beforeCancel',
    'feeBelowCharged',
    'feeChangedElsewhere',
    'priceBelowCharged',
    'discountWaitsCustomer',
    'takenElsewhere',
    'handoverHasClaim',
    'claimSamePhone',
    'nothingChanged',
    'undoTooLate',
    'handedOverBefore',
    'customerShared',
    'customerMismatch',
    'joinSelf',
    'joinedAlready',
    'joinHasOthers',
    'notJoined',
    'depositSpentTogether',
    'cancelFeeChanged',
    'unrepairableFeeChanged',
    'repairTypeTerms',
    'intakePhotoMissing',
    'undoChangedSince',
    'undoNotYours',
    'undoExpired',
    'priceNotFound',
    'pricePartNotFound',
    'priceRepairType',
    'priceGrade',
    'checkEmpty',
    'checkTwice',
    'reviewAlreadyAsked',
    'claimNoFollowUp',
    'followUpAlreadySent',
    'released',
    'notUncollected',
    'phoneNotOurs',
    'onePartEach',
    'otherStorePhone',
    'lost',
    'outside',
    'notOutside',
    'outsideNotYours',
    'outsideOther',
    'outsideJobNotFound',
    'outsidePriceTheirs',
    'storeNotAShop',
    'storeClosed',
    'storeJobNotFound',
    'storeJobTakenBack',
    'storeJobPrice',
    'phoneKept',
    'bookingNotFound',
    'bookingPast',
    'bookingTooFar',
    'bookingCancelled',
    'bookingArrived',
    'bookingAgreed',
    'bookingUnanswered',
    'bookingOnlyByServer',
    'messageOnlyByServer',
    'bookingLinkOff',
    'bookingLinkCode',
    'closureNotFound',
    'closureCancelled',
    'noteNotYours',
    'choicesNotYours',
    'choicesOnlyUnpriced',
    'choicesWaiting',
  ] as const,
  // Flow guards on the device: a bill that would not change, and the down payment dialog, which
  // corrects only an open servisan's DP that was never handed back. The server judges the ledger
  // entries such a correction writes by money's own rules; on a servisan let go of or lost, money
  // back goes through Kas instead. Batalkan takes back only the change its
  // toast named, so a later one on the servisan refuses it before anything is sent. A booking is made
  // for when the store is open as this device knows it: the server cannot tell what a device without
  // internet had been told of the hours.
  [
    'nothingChanged',
    'returned',
    'downPaymentRefunded',
    'downPaymentCharged',
    'downPaymentMethodUnsaid',
    'downPaymentMethodShort',
    'undoChangedSince',
    'closedDownPayment',
    'bookingClosed',
  ] as const,
);
export type RepairRefusal = Parameters<typeof REPAIR_REFUSALS.refuse>[0];
const { refuse } = REPAIR_REFUSALS;

/**
 * A line that lowers the price is a discount, whatever its kind: only owners, and a limited role
 * such as a manager within its store's limit, may write one, so the counter cannot charge the
 * customer the full price and record less. A proposal counts too, so a discount never waits on the
 * board for someone who may not give it. A limit is per servisan: every discount still standing on
 * it (all but declined ones, the line being written aside) counts with this one: `earlier` says
 * which those are, and never by an id the signer picks for anything but the line being written.
 */
async function requireDiscountPermission(
  op: SignedOperation,
  ctx: Pick<Parameters<Rule>[1], 'db' | 'holdsPermission' | 'withinLimit'>,
  amounts: readonly number[],
  earlier: 'none' | 'all' | { readonly exceptLine: string },
): Promise<void> {
  const drop = amounts.reduce((sum, amount) => (amount < 0 ? sum - amount : sum), 0);
  if (drop === 0) return;
  if (!(await ctx.holdsPermission(op.userId, REPAIR_PERMISSION.discount))) {
    throw refuse('discountOwnerOnly', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: REPAIR_PERMISSION.discount },
      message: `user ${op.userId} cannot lower a price`,
    });
  }
  const standing =
    earlier === 'none'
      ? 0
      : await discountsStanding(ctx.db, op, earlier === 'all' ? undefined : earlier.exceptLine);
  await requireWithinLimit(op, ctx, REPAIR_PERMISSION.discount, standing + drop);
}

/** The payloads of one entity's ops of one type up to `at`, oldest first. */
async function payloadsUntil<T>(db: Db, type: string, entityId: string, at: number): Promise<T[]> {
  const { rows } = await sql<{ signedCoreJcs: string }>`
    SELECT signed_core_jcs AS "signedCoreJcs" FROM operations
    WHERE type = ${type} AND entity_id = ${entityId} AND timestamp_ms <= ${at}
    ORDER BY timestamp_ms, device_id, seq
  `.execute(db);
  // A chain link whose text was cleared (least-privilege sync) says nothing about a price.
  return rows
    .filter((row) => row.signedCoreJcs !== '')
    .map((row) => (JSON.parse(row.signedCoreJcs) as { payload: T }).payload);
}

/**
 * What a row charged this store at `at`: the list's amount the row was last saved with by then, and
 * the store's own price set by then over it. Null when the row did not exist yet.
 */
async function rowAmountAt(
  db: Db,
  op: SignedOperation,
  row: { readonly id: string },
  at: number,
): Promise<number | null> {
  const saved = await payloadsUntil<{ amount: number }>(db, REPAIR_OP.priceSaved, row.id, at);
  const list = saved.at(-1)?.amount;
  if (list === undefined) return null;
  const sets = await payloadsUntil<{ prices: { priceId: string; amount: number | null }[] }>(
    db,
    REPAIR_OP.storePricesSet,
    storeOf(op),
    at,
  );
  let store: number | null = null;
  for (const set of sets) {
    const price = set.prices.find((p) => p.priceId === row.id);
    if (price !== undefined) store = price.amount;
  }
  return store ?? list;
}

/**
 * The row that holds a repair to the list. A type recorded with no grade where the list prices it
 * only by grade is held to its cheapest grade, so leaving the grade out never escapes the list.
 */
function floorRow<T extends PriceRow>(
  rows: readonly T[],
  type: Pick<RecordedRepairType, 'item' | 'grade'>,
): T | null {
  const grade = type.grade?.item ?? null;
  const row = listedRow(rows, type.item, grade);
  if (row !== null || grade !== null) return row;
  const graded = rows.filter((r) => r.repairType === type.item);
  return graded.reduce<T | null>(
    (low, r) => (low === null || r.amount < low.amount ? r : low),
    null,
  );
}

/**
 * What the price list asked for these repairs on this phone when the servisan was priced (`at`). A
 * row changed after that (an owner's edit synced in while the counter priced offline) is not held
 * against it: the counter priced from what the row said then, so the row counts as it stood at `at`.
 */
async function listFloorAt(
  db: Db,
  op: SignedOperation,
  device: { readonly brand: string; readonly model: string },
  types: readonly Pick<RecordedRepairType, 'item' | 'grade'>[],
  at: number,
): Promise<number> {
  if (types.length === 0) return 0;
  const rows = await pricesForModels({ db, tenantId: op.tenantId, storeId: storeOf(op) }, [
    { brand: device.brand, model: device.model },
  ]);
  let floor = 0;
  for (const type of types) {
    const row = floorRow(rows, type);
    if (row === null) continue;
    floor += row.changedAt <= at ? row.amount : ((await rowAmountAt(db, op, row, at)) ?? 0);
  }
  return floor;
}

/**
 * Whether this price change gave a servisan taken in at Rp 0 its first price, below the list's for
 * its repairs (product-scope.md, "Repair price list"). Not refused, since the counter may have
 * agreed it with the customer before the list had the phone; the server flags it for an owner in
 * Perlu dicek. Read after the push is folded, so lines sent together are judged together.
 */
export async function firstPriceBelowList(db: Db, op: SignedOperation): Promise<boolean> {
  const change = op.payload as { readonly lineId: string; readonly amount: number };
  if (change.amount <= 0) return false;
  const priced = await pricedAgainstList(db, op);
  // Only the servisan's first price: one that already had a price kept to the list at intake.
  if (priced === null || priced.counting.find((line) => line.amount > 0)?.id !== change.lineId) {
    return false;
  }
  return belowList(
    priced.counting.map((line) => line.amount),
    await priced.floor(),
  );
}

/**
 * Whether changing a priced servisan's repairs or phone left its price below the list's for what it
 * now is (a battery job turned into an LCD one, an A10 corrected to an iPhone 14). Not refused: the
 * counter may have agreed the price before the change, as with a first price; the server flags it.
 */
export async function changeBelowList(db: Db, op: SignedOperation): Promise<boolean> {
  const priced = await pricedAgainstList(db, op);
  if (priced === null) return false;
  return belowList(
    priced.counting.map((line) => line.amount),
    await priced.floor(),
  );
}

/**
 * Whether this Selesai finished a priced servisan with no repair type (owner decision 2026-12-09):
 * repair types are optional at intake and in the rules, so the list's floor never judged its price.
 * A servisan taken in at Rp 0 and finished is priced later, so a price change giving a finished one
 * its first price is judged the same. Not refused; the server flags it for an owner in Perlu dicek.
 * A warranty claim is free.
 */
export async function pricedWithoutRepairType(db: Db, op: SignedOperation): Promise<boolean> {
  const ticket = await db
    .selectFrom('repairTickets')
    .select(['repairTypesJson', 'quoteTotal', 'claimOfTicketId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (ticket === undefined || ticket.claimOfTicketId !== null) return false;
  const unjudged =
    Number(ticket.quoteTotal) > 0 &&
    (JSON.parse(ticket.repairTypesJson) as readonly unknown[]).length === 0;
  if (!unjudged || op.type !== REPAIR_OP.quoteChanged) return unjudged;
  const state = await findTicket(db, op);
  if (state === undefined || !(await finishedOf(db, op, state))) return false;
  // Only its first price: one priced before its Selesai was judged by that Selesai.
  const { lineId } = op.payload as { readonly lineId: string };
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['id', 'amount'])
    .where('ticketId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('status', 'in', ['intake', 'applied'])
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return lines.find((line) => Number(line.amount) > 0)?.id === lineId;
}

/**
 * Whether this cancel, or change to a cancel's fee, charges less than the servisan should have cost
 * while its record does not show that cut: the store's fee recorded beside it is not the one these
 * records give (the fees in force when it was cancelled, and whether work had started), or the
 * servisan was finished and the fee is below its price. The owners' list of cancels flags only a fee
 * unlike the one recorded beside it, and the device writing the cancel names that one. Not refused,
 * since a phone without internet may honestly have known older fees or not known work started; the
 * server flags it for an owner in Perlu dicek. The same for a phone given back as beyond repair below
 * the store's fee for it. Read after the push is folded.
 */
export async function cancelFeeUnflagged(db: Db, op: SignedOperation): Promise<boolean> {
  const row = await db
    .selectFrom('repairTickets')
    .select(['cancelStandardFee', 'cancelledAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  const ticket = await findTicket(db, op);
  if (row === undefined || ticket === undefined || ticket.outcome !== 'cancelled') return false;
  const { fee, standardFee } = payloadOf<{ fee?: number; standardFee?: number }>(op);
  const cancelled = op.type === REPAIR_OP.ticketCancelled;
  const charged = fee ?? 0;
  const recorded = cancelled
    ? (standardFee ?? null)
    : row.cancelStandardFee === null
      ? null
      : Number(row.cancelStandardFee);
  const at = cancelled || row.cancelledAt === null ? op.timestamp : Number(row.cancelledAt);
  // The fees in force then, as the log has them: a later change is not what it was charged under.
  const { rows } = await sql<{ signedCoreJcs: string }>`
    SELECT signed_core_jcs AS "signedCoreJcs" FROM operations
    WHERE tenant_id = ${op.tenantId} AND type = ${REPAIR_OP.storeCancelFeesChanged}
      AND entity_id = ${storeOf(op)} AND timestamp_ms <= ${at}
    ORDER BY timestamp_ms DESC, device_id DESC, seq DESC
    LIMIT 1
  `.execute(db);
  const inForce =
    rows[0] === undefined
      ? NO_CANCEL_FEES
      : {
          ...NO_CANCEL_FEES,
          ...(JSON.parse(rows[0].signedCoreJcs) as { payload: CancelFees }).payload,
        };
  const standard = standardCancelFee(
    {
      workStarted: (await lastStartedAt(db, op)) > 0,
      claimOfTicketId: ticket.claimOfTicketId,
      quoteTotal: ticket.quoteTotal,
      unrepairableReason: ticket.unrepairableReason,
    },
    inForce,
  );
  // Beyond repair it costs the store's fee, finished once before or not.
  if (op.type === REPAIR_OP.unrepairableMarked) return charged < standard;
  const base = cancelBase({
    standard,
    finished: await finishedOf(db, op, ticket),
    quoteTotal: ticket.quoteTotal,
  });
  return charged < base && recorded !== base;
}

/**
 * Whether this correction of intake's record took an accessory off the servisan's list (owner
 * decision 2026-12-09): the handover no longer asks for it, so an owner checks who removed what.
 * Read from the history entry the fold wrote for this op.
 */
export async function accessoriesRemoved(db: Db, op: SignedOperation): Promise<boolean> {
  const event = await db
    .selectFrom('repairTicketEvents')
    .select('detailJson')
    .where('id', '=', op.id)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  return event !== undefined && removedAccessories(JSON.parse(event.detailJson)).length > 0;
}

/** The op's servisan as the list judges it, after the push is folded; null for a warranty claim. */
async function pricedAgainstList(db: Db, op: SignedOperation) {
  const ticket = await db
    .selectFrom('repairTickets')
    .select(['id', 'deviceBrand', 'deviceModel', 'repairTypesJson', 'claimOfTicketId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (ticket === undefined || ticket.claimOfTicketId !== null) return null;
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['id', 'amount', 'loweredBy', 'status', 'createdAt'])
    .where('ticketId', '=', ticket.id)
    .where('tenantId', '=', op.tenantId)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return {
    // What a correction took off passed the discount's permission and limit, so like a discount line
    // it does not count as a price below the list.
    counting: lines
      .filter((line) => line.status === 'intake' || line.status === 'applied')
      .map((line) => ({
        ...line,
        amount: Number(line.amount) + Number(line.loweredBy ?? 0),
      })),
    floor: () =>
      listFloorAt(
        db,
        op,
        { brand: ticket.deviceBrand, model: ticket.deviceModel },
        JSON.parse(ticket.repairTypesJson) as RecordedRepairType[],
        op.timestamp,
      ),
  };
}

/**
 * A priced servisan's parts and labour never come to less than the list asks for its repairs: a
 * price comes down only by a discount line or a correction, which the discount permission and limit govern. A
 * servisan at Rp 0 waits for its price, and a warranty claim is free.
 */
function requireListFloor(amounts: readonly number[], floor: number): void {
  if (!belowList(amounts, floor)) return;
  throw refuse('belowList', {
    code: 'VALIDATION_FAILED',
    details: { field: 'quoteLines', issue: `parts and labour below the list's ${floor}` },
    message: `the price is below the list's ${floor}`,
  });
}

/**
 * What the discounts still standing on the op's ticket take off, besides line `exceptLineId`, and
 * what corrections took off its prices: the price drops already on the servisan, which its limit
 * counts together with a new one (a discount, a price put right lower, or a cancel fee below the
 * store's).
 */
async function discountsStanding(db: Db, op: TicketRef, exceptLineId?: string) {
  let query = db
    .selectFrom('repairQuoteLines')
    .select(
      sql<number>`coalesce(sum(CASE WHEN amount < 0 THEN -amount ELSE coalesce(lowered_by, 0) END), 0)`.as(
        'drop',
      ),
    )
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('status', '!=', 'declined');
  if (exceptLineId !== undefined) query = query.where('id', '!=', exceptLineId);
  const row = await query.executeTakeFirst();
  return Number(row?.drop ?? 0);
}

/**
 * A limited role (a manager) uses an owner's decision only as far as its store's limit goes
 * (core authz/limits.ts), on this servisan and in the day; owners have no limit. The author holds `permissionId` already: the op
 * type's permission, or a check just made.
 */
async function requireWithinLimit(
  op: SignedOperation,
  ctx: Pick<Parameters<Rule>[1], 'withinLimit'>,
  permissionId: string,
  amount: number,
  record: string | null = op.entityId,
): Promise<void> {
  if (await ctx.withinLimit(op.userId, permissionId, amount, { record })) return;
  throw refuse('overLimit', {
    code: 'PERMISSION_DENIED',
    details: { permissionId, issue: `above the limit for ${amount}` },
    message: `user ${op.userId} may not use ${permissionId} for ${amount}`,
  });
}

/**
 * A warranty claim is free unless an owner says otherwise, at intake and after: a price change that
 * adds to one needs an owner. A technician may still propose it; applying it is the owner's.
 */
async function requireClaimChargePermission(
  op: SignedOperation,
  holdsPermission: Parameters<Rule>[1]['holdsPermission'],
  ticket: TicketState,
  amount: number,
): Promise<void> {
  if (ticket.claimOfTicketId === null || amount <= 0) return;
  if (await holdsPermission(op.userId, REPAIR_PERMISSION.warrantyException)) return;
  throw refuse('claimChargeOwnerOnly', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: REPAIR_PERMISSION.warrantyException },
    message: `user ${op.userId} cannot charge for warranty claim ${ticket.ticketNumber}`,
  });
}

// ── shared checks (also used by the commands to word their own input errors) ─────────────────────

/**
 * A repaired servisan that costs nothing and is not a warranty claim goes home only with an owner,
 * so a free repair is never the counter's call. A Rp 0 intake ("cek dulu") stays open to everyone.
 */
export function freeHandoverNeedsOwner(
  ticket: Pick<TicketState, 'outcome' | 'quoteTotal' | 'claimOfTicketId'>,
): boolean {
  return (
    ticket.outcome === 'repaired' && ticket.claimOfTicketId === null && ticket.quoteTotal === 0
  );
}

/** Parts and labour add to the price, discounts subtract; adjustments may go either way. */
export function checkLineSign(kind: QuoteLineKind, amount: number): void {
  const ok = kind === 'discount' ? amount <= 0 : kind === 'adjustment' ? true : amount >= 0;
  if (!ok) {
    throw refuse('wrongSign', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: `${kind} amount has the wrong sign` },
      message: `a ${kind} line cannot have amount ${amount}`,
    });
  }
}

/**
 * The agreed price can come down to nothing, but never below: the store would owe the customer.
 * Only a line that lowers the total is refused, so a total that offline merges already pushed
 * below zero can still be corrected upwards.
 */
export function checkTotal(current: number, change: number): void {
  const total = current + change;
  if (change < 0 && total < 0) {
    throw refuse('belowZero', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: 'the total price would be negative' },
      message: `the total price cannot be ${total}`,
    });
  }
}

/**
 * Once a servisan is charged (it went home and a handover was taken back), its price never goes
 * below what the bill still says: the handover would charge nothing more and refund nothing, so the
 * lower price would never reach the ledger. A lower bill is money's "Kurangi tagihan" instead.
 */
async function requireNotBelowCharged(
  db: Db,
  op: TicketRef,
  ticket: TicketState,
  change: number,
  event: string,
): Promise<void> {
  if (change >= 0) return;
  const money = db as unknown as Kysely<never>;
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ticket.id };
  const charged = await documentTotal(money, storeOf(op), document, 'charge_recorded');
  if (charged === 0) return;
  const billed = charged - (await documentTotal(money, storeOf(op), document, 'charge_reduced'));
  if (ticket.quoteTotal + change < billed) {
    throw invalidTransition(ticket, event, 'priceBelowCharged', 'the bill is already charged');
  }
}

/**
 * A down payment cannot be more than the price quoted, which catches an extra zero typed at the
 * counter. With no price yet (a total of 0) any amount is allowed: the customer may pay up front
 * before the technician has priced the repair.
 */
export function checkDownPayment(amount: number, total: number): void {
  if (total > 0 && amount > total) {
    throw refuse('downPaymentAboveTotal', {
      code: 'VALIDATION_FAILED',
      details: { field: 'downPayment', issue: 'the down payment is more than the price' },
      message: `a down payment of ${amount} is more than the total ${total}`,
    });
  }
}

/** The ticket fields the rules judge by. */
export interface TicketState {
  readonly id: string;
  readonly ticketNumber: string;
  readonly outcome: RepairOutcome;
  readonly location: DeviceLocation;
  readonly technicianId: string | null;
  readonly quoteTotal: number;
  readonly cancelFee: number | null;
  /** The servisan this one is a warranty claim on; null for an ordinary one. */
  readonly claimOfTicketId: string | null;
  /** When it was first handed over; kept when a handover is taken back. */
  readonly returnedAt: number | null;
  /** When it was finished (repaired or cancelled); null while it is worked on. */
  readonly readyAt: number | null;
  /** When it was cancelled; null while it is not. */
  readonly cancelledAt: number | null;
  /** Why its technician could not repair it; null on any other servisan. */
  readonly unrepairableReason: string | null;
  /** Whose phone it is. */
  readonly customerId: string;
  /** Since when it is out for repair elsewhere; null while it is in the store. */
  readonly outAt: number | null;
  /** Who has it meanwhile. */
  readonly outTo: string | null;
}

export function invalidTransition(
  ticket: TicketState,
  event: string,
  reason: RepairRefusal,
  why: string,
): DomainError {
  return refuse(reason, {
    details: {
      machine: REPAIR_TICKET_ENTITY,
      from: `${ticket.outcome}/${ticket.location}`,
      event,
      entityId: ticket.id,
    },
    message: `ticket ${ticket.ticketNumber}: ${why}`,
  });
}

/**
 * Refuses `step` when the servisan's state does not allow it, by the one machine the screens offer
 * steps from (machine.ts).
 */
export function requireStep<S extends TicketStepName>(
  ticket: TicketState,
  step: S,
  facts: TicketStepFacts[S],
  event: string,
): void {
  const refusal = stepRefusal(step, facts);
  if (refusal !== null) throw invalidTransition(ticket, event, refusal.reason, refusal.why);
}

export function missingPhotos(stage: WorkPhotoStage, why: string): DomainError {
  return refuse(stage === 'before' ? 'needsBeforePhoto' : 'needsAfterPhoto', {
    code: 'VALIDATION_FAILED',
    details: { field: `${stage}Photos`, issue: 'at least one photo is required' },
    message: why,
  });
}

// ── reads ───────────────────────────────────────────────────────────────────────────────────────

const NOT_FOUND: Readonly<Record<string, RepairRefusal>> = {
  [REPAIR_CUSTOMER_ENTITY]: 'customerNotFound',
  [REPAIR_TICKET_ENTITY]: 'ticketNotFound',
  repair_quote_line: 'priceChangeNotFound',
  [REPAIR_BOOKING_ENTITY]: 'bookingNotFound',
};

function notFound(entityType: string, entityId: string): DomainError {
  return refuse(NOT_FOUND[entityType] ?? 'ticketNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { entityType, entityId },
  });
}

function alreadyRecorded(field: string, id: string): DomainError {
  return refuse('alreadyRecorded', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'already exists' },
    message: `${field} ${id} already exists`,
  });
}

export async function findTicket(db: Db, op: TicketRef): Promise<TicketState | undefined> {
  const row = await db
    .selectFrom('repairTickets')
    .select([
      'id',
      'ticketNumber',
      'outcome',
      'location',
      'technicianId',
      'quoteTotal',
      'cancelFee',
      'claimOfTicketId',
      'returnedAt',
      'readyAt',
      'cancelledAt',
      'unrepairableReason',
      'customerId',
      'outAt',
      'outTo',
    ])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (row === undefined) return undefined;
  return {
    id: row.id,
    ticketNumber: row.ticketNumber,
    outcome: row.outcome as RepairOutcome,
    location: row.location as DeviceLocation,
    technicianId: row.technicianId,
    quoteTotal: Number(row.quoteTotal),
    cancelFee: row.cancelFee === null ? null : Number(row.cancelFee),
    claimOfTicketId: row.claimOfTicketId,
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
    readyAt: row.readyAt === null ? null : Number(row.readyAt),
    cancelledAt: row.cancelledAt === null ? null : Number(row.cancelledAt),
    unrepairableReason: row.unrepairableReason,
    customerId: row.customerId,
    outAt: row.outAt === null ? null : Number(row.outAt),
    outTo: row.outTo,
  };
}

async function loadTicket(db: Db, op: TicketRef): Promise<TicketState> {
  const ticket = await findTicket(db, op);
  if (ticket === undefined) throw notFound(REPAIR_TICKET_ENTITY, op.entityId);
  return ticket;
}

/** Repair ops are store-scoped, so a null store never matches a row. */
function storeOf(op: { readonly storeId: string | null }): string {
  return op.storeId ?? '';
}

/** A servisan as rules find it: the op's, or the one an approval request is about. */
type TicketRef = Pick<SignedOperation, 'tenantId' | 'storeId' | 'entityId'>;

async function customerExists(db: Db, op: SignedOperation, customerId: string): Promise<boolean> {
  const row = await db
    .selectFrom('repairCustomers')
    .select('id')
    .where('id', '=', customerId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  return row !== undefined;
}

/** Whether a record with this id already exists anywhere the judging side can see. */
async function idTaken(
  db: Db,
  table:
    'repairCustomers' | 'repairTickets' | 'repairQuoteLines' | 'repairBookings' | 'repairStoreJobs',
  id: string,
): Promise<boolean> {
  return (
    (await db.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst()) !== undefined
  );
}

export interface QuoteLineState {
  readonly id: string;
  readonly kind: QuoteLineKind;
  readonly description: string;
  readonly amount: number;
  readonly typedAmount: number | null;
  readonly status: QuoteLineStatus;
  /** The offer of a few prices it belongs to. */
  readonly choiceId: string | null;
}

async function findLine(
  db: Db,
  op: TicketRef,
  lineId: string,
): Promise<QuoteLineState | undefined> {
  const row = await db
    .selectFrom('repairQuoteLines')
    .select(['id', 'kind', 'description', 'amount', 'typedAmount', 'status', 'choiceId'])
    .where('id', '=', lineId)
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : {
        ...row,
        kind: row.kind as QuoteLineKind,
        amount: Number(row.amount),
        typedAmount: row.typedAmount === null ? null : Number(row.typedAmount),
        status: row.status as QuoteLineStatus,
      };
}

/** What a price line is for, as the servisan names it; null when it has no such line. */
export async function lineDescription(
  db: Db,
  ref: TicketRef,
  lineId: string,
): Promise<string | null> {
  return (await findLine(db, ref, lineId))?.description ?? null;
}

/** The open proposal `lineId` on `ticket`, or the error the command and the rule both raise. */
export function requireProposal(
  ticket: TicketState,
  line: { readonly id: string; readonly status: QuoteLineStatus } | undefined,
  lineId: string,
  event: string,
): void {
  if (line === undefined) throw notFound('repair_quote_line', lineId);
  if (line.status !== 'proposed') {
    throw invalidTransition(
      ticket,
      event,
      'priceChangeDecided',
      `quote line ${lineId} is ${line.status}`,
    );
  }
}

/**
 * The agreed price line a correction puts right, or the error the command and the rule both raise.
 * A discount is not a price, and a line still waiting for the customer is declined and typed again.
 */
export function requireCorrectable<
  L extends Pick<QuoteLineState, 'kind' | 'amount' | 'typedAmount' | 'status'>,
>(
  ticket: TicketState,
  line: L | undefined,
  asked: { readonly lineId: string; readonly was: number; readonly amount: number },
): L {
  const { lineId, was, amount } = asked;
  if (line === undefined) throw notFound('repair_quote_line', lineId);
  if (line.amount !== was) {
    throw invalidTransition(
      ticket,
      REPAIR_OP.quoteCorrected,
      'priceCorrectedSince',
      `quote line ${lineId} is ${line.amount}, not ${was}`,
    );
  }
  if (!correctableLine(line) || amount < 0) {
    throw refuse('priceNotCorrectable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'lineId', issue: `a ${line.status} ${line.kind} line of ${line.amount}` },
    });
  }
  if (amount === was) {
    throw refuse('nothingChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: 'the price is the same' },
    });
  }
  return line;
}

/**
 * Each price offered to pick from is for the whole servisan, so another price waits for the pick:
 * otherwise the customer would pick one on top of a price already agreed.
 */
async function requireNoChoiceWaiting(
  db: Db,
  ref: TicketRef,
  ticket: TicketState,
  event: string,
): Promise<void> {
  const waiting = await db
    .selectFrom('repairQuoteLines')
    .select('id')
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .where('status', '=', 'proposed')
    .where('choiceId', 'is not', null)
    .executeTakeFirst();
  if (waiting !== undefined) {
    throw invalidTransition(
      ticket,
      event,
      'choicesWaiting',
      `the customer is still to pick a price for servisan ${ticket.id}`,
    );
  }
}

async function requireFreshLine(db: Db, ticket: TicketState, lineId: string, event: string) {
  if (await idTaken(db, 'repairQuoteLines', lineId)) {
    throw invalidTransition(
      ticket,
      event,
      'alreadyRecorded',
      `quote line ${lineId} already exists`,
    );
  }
}

async function hasWorkPhoto(db: Db, op: SignedOperation, stage: WorkPhotoStage, since = 0) {
  const row = await db
    .selectFrom('repairTicketPhotos')
    .select('slot')
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('slot', 'like', `${stage}:%`)
    .where('addedAt', '>=', since)
    .executeTakeFirst();
  return row !== undefined;
}

/** When work on the ticket was last (re)started, or 0 if never. */
async function lastStartedAt(db: Db, op: TicketRef): Promise<number> {
  const row = await db
    .selectFrom('repairTicketEvents')
    .select((eb) => eb.fn.max('at').as('at'))
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('kind', 'in', WORK_START_KINDS)
    .executeTakeFirst();
  return row?.at === null || row?.at === undefined ? 0 : Number(row.at);
}

async function pendingProposals(db: Db, op: SignedOperation): Promise<number> {
  const row = await db
    .selectFrom('repairQuoteLines')
    .select((eb) => eb.fn.countAll().as('count'))
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('status', '=', 'proposed')
    .executeTakeFirst();
  return Number(row?.count ?? 0);
}

// ── the rules, one per op type ──────────────────────────────────────────────────────────────────

type Payload<S extends z.ZodType> = z.output<S>;

export const customerRegisteredRule: Rule = async (op, { db }) => {
  if (await idTaken(db, 'repairCustomers', op.entityId)) {
    throw alreadyRecorded('customerId', op.entityId);
  }
};

/**
 * A customer's details are corrected while one of their servisans is still in the store, like the
 * servisan's own details: once everything went home, the slips they signed are the record.
 */
export const customerDetailsCorrectedRule: Rule = async (op, { db }) => {
  if (!(await customerExists(db, op, op.entityId))) {
    throw notFound(REPAIR_CUSTOMER_ENTITY, op.entityId);
  }
  await requireRenamable(db, op, op.entityId);
};

/**
 * Pelanggan's fix needs only the customer: the permission is the owner's or Manajer's. A number is
 * changed, never taken away: Reseller, Grosir and bon go by it, and so do the reminders.
 */
export const customerEditedRule: Rule = async (op, { db }) => {
  const customer = await db
    .selectFrom('repairCustomers')
    .select(['phone'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (customer === undefined) throw notFound(REPAIR_CUSTOMER_ENTITY, op.entityId);
  const { phone } = payloadOf<{ phone?: string | null }>(op);
  if (customer.phone !== null && phone === null) {
    throw refuse('phoneKept', {
      code: 'VALIDATION_FAILED',
      details: { field: 'phone', issue: 'a number is changed, never removed' },
    });
  }
};

export const customerNotedRule: Rule = async (op, { db }) => {
  if (!(await customerExists(db, op, op.entityId))) {
    throw notFound(REPAIR_CUSTOMER_ENTITY, op.entityId);
  }
};

/**
 * A customer recorded twice is joined into the record that is kept, which stands on its own, so
 * every joined record names the kept one directly.
 */
export const customerJoinedRule: Rule = async (op, { db }) => {
  const { into } = payloadOf<{ into: string }>(op);
  const invalid = (reason: 'joinSelf' | 'joinedAlready' | 'joinHasOthers', issue: string) =>
    refuse(reason, { code: 'INVALID_TRANSITION', details: { field: 'into', issue } });
  if (into === op.entityId) throw invalid('joinSelf', 'the same record');
  const rows = await db
    .selectFrom('repairCustomers')
    .select(['id', 'joinedInto'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where((eb) => eb.or([eb('id', 'in', [op.entityId, into]), eb('joinedInto', '=', op.entityId)]))
    .execute();
  for (const id of [op.entityId, into]) {
    const row = rows.find((one) => one.id === id);
    if (row === undefined) throw notFound(REPAIR_CUSTOMER_ENTITY, id);
    if (row.joinedInto !== null) throw invalid('joinedAlready', `${id} is joined into another`);
  }
  if (rows.some((row) => row.joinedInto === op.entityId)) {
    throw invalid('joinHasOthers', 'other records are joined into this one');
  }
};

/**
 * Two records are separated while each still covers what was spent from its own Titipan: money of
 * one that paid for the other cannot be told apart again.
 */
export const customerSeparatedRule: Rule = async (op, { db }) => {
  const row = await db
    .selectFrom('repairCustomers')
    .select(['joinedInto'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (row === undefined) throw notFound(REPAIR_CUSTOMER_ENTITY, op.entityId);
  if (row.joinedInto === null) {
    throw refuse('notJoined', {
      code: 'INVALID_TRANSITION',
      details: { entityType: REPAIR_CUSTOMER_ENTITY, entityId: op.entityId },
    });
  }
  const money = db as unknown as Kysely<MoneyDatabase>;
  const own = await depositHeld(money, storeOf(op), [op.entityId]);
  const together = await depositLeft(money, storeOf(op), op.entityId);
  if ((own < 0 && together - own > 0) || (own > 0 && together - own < 0)) {
    throw refuse('depositSpentTogether', {
      code: 'INVALID_TRANSITION',
      details: { entityType: REPAIR_CUSTOMER_ENTITY, entityId: op.entityId },
    });
  }
};

/**
 * A customer's own record is renamed only while it names one servisan, still in the store, and
 * never handed over: a rename would otherwise rewrite who a signed slip or a debt belongs to. A
 * servisan opened elsewhere while offline counts too, once it syncs.
 */
async function requireRenamable(db: Db, op: SignedOperation, customerId: string): Promise<void> {
  const tickets = await db
    .selectFrom('repairTickets')
    .select(['location', 'returnedAt'])
    .where('customerId', '=', customerId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .execute();
  if (tickets.length > 1) {
    throw refuse('customerShared', {
      code: 'INVALID_TRANSITION',
      details: { entityType: REPAIR_CUSTOMER_ENTITY, entityId: customerId },
      message: 'the customer has more than one servisan',
    });
  }
  if (tickets.some((ticket) => ticket.location === 'returned' || ticket.returnedAt !== null)) {
    throw refuse('returned', {
      code: 'INVALID_TRANSITION',
      details: { entityType: REPAIR_CUSTOMER_ENTITY, entityId: op.entityId },
      message: 'a servisan of this customer was handed over',
    });
  }
}

/**
 * Every payload of `type` the log holds for `entityId`, oldest first. Both sides keep each op's
 * signed text, so a rule can see what a setting was before its last change: a device that was
 * offline acted on one of those, and refusing it would lose work done in good faith.
 */
async function pastPayloads<T>(db: Db, type: string, entityId: string): Promise<T[]> {
  const { rows } = await sql<{ signedCoreJcs: string }>`
    SELECT signed_core_jcs AS "signedCoreJcs" FROM operations
    WHERE type = ${type} AND entity_id = ${entityId}
    ORDER BY timestamp_ms, device_id, seq
  `.execute(db);
  return rows.map((row) => (JSON.parse(row.signedCoreJcs) as { payload: T }).payload);
}

/**
 * Every version one franchise intake list has had: the built-in ones, each one the owner saved, and
 * the one these records hold now.
 */
async function listVersions(
  db: Db,
  op: SignedOperation,
  list: IntakeOptionList,
  current: readonly IntakeOption[],
): Promise<(readonly IntakeOption[])[]> {
  const saved = (
    await pastPayloads<{ list: string } & SavedList>(
      db,
      REPAIR_OP.intakeOptionsChanged,
      op.tenantId,
    )
  ).filter((payload) => payload.list === list);
  // Each save as its own device had it, and as every device had it once the saves met.
  let met: readonly IntakeOption[] | null = null;
  const versions = saved.flatMap((payload) => {
    met = listAfterSave(list, payload, met);
    return [payload.items, met];
  });
  return [
    ...(list === 'repairTypes' ? [EARLIER_REPAIR_TYPES] : []),
    DEFAULT_INTAKE_OPTIONS[list],
    ...versions,
    current,
  ];
}

/** Every version of the franchise lists a repair type's terms are judged against. */
interface TermVersions {
  readonly repairTypes: readonly (readonly IntakeOption[])[];
  readonly grades: readonly (readonly IntakeOption[])[];
}

async function termVersions(
  db: Db,
  op: SignedOperation,
  lists: IntakeOptionSettings['lists'],
): Promise<TermVersions> {
  return {
    repairTypes: await listVersions(db, op, 'repairTypes', lists.repairTypes),
    grades: await listVersions(db, op, 'grades', lists.grades),
  };
}

/**
 * Whether a repair type newly put on a servisan carries terms the owner gave it: some version of
 * the franchise list had it under that name with at least as much warranty, and no more need for
 * the ownership video, than recorded. A type with a grade takes its warranty from that grade on
 * the type, and the grade's name from some version of the grades list. Any version counts, since
 * the counter may have picked it offline before the owner changed the list; terms no version ever
 * gave (more warranty days, or no video for a type that always needed one) were not the owner's.
 */
function hasListTerms(type: RecordedRepairType, versions: TermVersions): boolean {
  const grade = type.grade ?? null;
  if (
    grade !== null &&
    !versions.grades.some((offered) =>
      offered.some((item) => item.id === grade.item && item.label === grade.label),
    )
  ) {
    return false;
  }
  return versions.repairTypes.some((offered) => {
    const option = offered.find((item) => item.id === type.item);
    if (option === undefined || option.label !== type.label) return false;
    if (!type.needsVideo && option.needsVideo === true) return false;
    const days =
      grade === null
        ? option.warrantyDays
        : option.grades?.find((terms) => terms.id === grade.item)?.warrantyDays;
    return days !== undefined && type.warrantyDays <= days;
  });
}

/**
 * The repair types an op records take their terms from the owner's list, never from the device that
 * signed it: one already on the servisan in the same grade (`kept`) keeps exactly the terms it was
 * given, so a promise already made never changes, and a new one, or one in another grade, has terms
 * some version of the list gave it.
 */
function requireRepairTypeTerms(
  types: readonly RecordedRepairType[],
  versions: TermVersions,
  kept: readonly RecordedRepairType[] = [],
): void {
  for (const type of types) {
    const recorded = kept.find(
      (other) => other.item === type.item && gradeOf(other) === gradeOf(type),
    );
    const ok =
      recorded === undefined
        ? hasListTerms(type, versions)
        : type.warrantyDays === recorded.warrantyDays &&
          type.needsVideo === recorded.needsVideo &&
          (type.grade?.label ?? null) === (recorded.grade?.label ?? null);
    if (!ok) {
      throw refuse('repairTypeTerms', {
        code: 'VALIDATION_FAILED',
        details: { field: 'repairTypes', issue: `${type.item} does not carry the list's terms` },
      });
    }
  }
}

/**
 * An intake has a photo for every angle the store asked for in some version of its lists (the
 * franchise's angles, less what the store hid then), so one taken offline before the owner added
 * an angle still counts: the phone is in the store and its ticket must not be lost.
 */
async function requireIntakePhotos(
  db: Db,
  op: SignedOperation,
  settings: IntakeOptionSettings,
  slots: readonly string[],
): Promise<void> {
  const taken = new Set(slots);
  const angles = await listVersions(db, op, 'photoAngles', settings.lists.photoAngles);
  const hidden = (
    await pastPayloads<{ list: string; hidden: string[]; before?: string[] }>(
      db,
      REPAIR_OP.storeIntakeOptionsChanged,
      storeOf(op),
    )
  ).filter((payload) => payload.list === 'photoAngles');
  let met: readonly string[] = [];
  const hiddenVersions = [
    [],
    ...hidden.flatMap((payload) => {
      met = hiddenAfterSave(payload, met);
      return [payload.hidden, met];
    }),
    settings.hidden.photoAngles,
  ];
  const covered = angles.some((photoAngles) =>
    hiddenVersions.some((hiddenAngles) =>
      storeIntakeOptions({
        lists: { ...settings.lists, photoAngles },
        hidden: { ...settings.hidden, photoAngles: hiddenAngles },
      }).photoAngles.every((angle) => taken.has(angle.id)),
    ),
  );
  if (!covered) {
    throw refuse('intakePhotoMissing', {
      code: 'VALIDATION_FAILED',
      details: { field: 'photos', issue: 'a photo angle the store asks for is missing' },
    });
  }
}

/**
 * The repair types of an open servisan, set after the diagnosis: by the counter, who took it in, or
 * a technician, who found what is wrong. Not once the phone left or the servisan was cancelled,
 * since the warranty the customer took home must not change, and never on a warranty claim.
 */
export const ticketRepairTypesChangedRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'repairTypes', ticket, op.type);
  if (
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.intake)) &&
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.work))
  ) {
    throw refuse('repairTypesNotYours', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: REPAIR_PERMISSION.work },
      message: `user ${op.userId} neither takes in nor works on phones`,
    });
  }
  // The prices waiting are for the repairs as they stand.
  await requireNoChoiceWaiting(db, op, ticket, op.type);
  const { repairTypes } = payloadOf<{ repairTypes: RecordedRepairType[] }>(op);
  requireInstallAlone(repairTypes);
  const row = await db
    .selectFrom('repairTickets')
    .select('repairTypesJson')
    .where('id', '=', ticket.id)
    .executeTakeFirstOrThrow();
  const kept = JSON.parse(row.repairTypesJson) as RecordedRepairType[];
  const { lists } = await readIntakeOptionSettings(db, op.tenantId, storeOf(op));
  requireRepairTypeTerms(repairTypes, await termVersions(db, op, lists), kept);
  if (!installSwitched(ticket, kept, repairTypes)) return;
  // The owner's permission is asked only of who needs it: using it takes their PIN.
  const counter =
    op.userId !== ticket.technicianId &&
    (await holdsPermission(op.userId, REPAIR_PERMISSION.intake));
  if (counter || (await holdsPermission(op.userId, REPAIR_PERMISSION.warrantyException))) return;
  throw installSwitchNotYours();
};

/**
 * Whether a priced servisan becomes an installation, or stops being one. Only the counter or an owner
 * may do that, and never its own technician: their share is counted another way on each.
 */
export function installSwitched(
  ticket: { readonly quoteTotal: number },
  from: readonly Pick<RecordedRepairType, 'item'>[],
  to: readonly Pick<RecordedRepairType, 'item'>[],
): boolean {
  return isInstallJob(from) !== isInstallJob(to) && ticket.quoteTotal > 0;
}

export function installSwitchNotYours(): DomainError {
  return refuse('installSwitchNotYours', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: REPAIR_PERMISSION.intake },
  });
}

/** The servisan a claim names, as far as the claim rule needs it. */
export interface ClaimedServisan {
  readonly outcome: string;
  readonly location: string;
  readonly returnedAt: number | null;
  readonly repairTypes: readonly RecordedRepairType[];
  readonly claimOfTicketId: string | null;
  readonly customerId: string;
  readonly deviceImei: string | null;
  readonly deviceBrand: string;
  readonly deviceModel: string;
  /** Whether a claim on it still has the phone in the store. */
  readonly claimInStore: boolean;
}

/** What a new claim brings: who and which phone, what it picks, and what it costs. */
export interface ClaimRequest {
  readonly customerId: string;
  readonly imei: string | null;
  readonly brand: string;
  readonly model: string;
  readonly repairTypes: readonly unknown[];
  readonly total: number;
  /** When it was signed. */
  readonly at: number;
}

/**
 * A warranty claim: a new servisan for a phone that went home repaired. It names the servisan it
 * claims on, never another claim, so the warranty always counts from that first pickup and a
 * claim cannot stretch it. It carries no repair types of its own: it repairs what that servisan
 * did. Free while the warranty runs; a claim after it ended, or one the customer pays for, needs an
 * owner (owner decision).
 *
 * Returns why this claim cannot be opened, or null when it can: `owner` reasons fall away for
 * someone holding the warranty exception. Shared by the rule and the demo runtime so they judge
 * alike.
 */
export function claimProblem(
  original: ClaimedServisan,
  claim: ClaimRequest,
): { readonly reason: RepairRefusal; readonly owner: boolean } | null {
  if (original.location !== 'returned' || original.outcome !== 'repaired') {
    return { reason: 'claimNotReturned', owner: false };
  }
  if (original.claimOfTicketId !== null) return { reason: 'claimOfClaim', owner: false };
  if (claim.repairTypes.length > 0) return { reason: 'claimWithTypes', owner: false };
  // The warranty covers that customer's phone, not another one brought in under its number.
  const imei = (value: string | null): string => (value ?? '').trim();
  if (claim.customerId !== original.customerId) return { reason: 'claimOtherPhone', owner: false };
  if (
    imei(claim.imei) !== '' &&
    imei(original.deviceImei) !== '' &&
    imei(claim.imei) !== imei(original.deviceImei)
  ) {
    return { reason: 'claimOtherImei', owner: false };
  }
  // Nor another model: a phone with no IMEI written down is still the brand and model it was.
  if (
    !sameModelAnySpelling(
      { brand: original.deviceBrand, model: original.deviceModel },
      { brand: claim.brand, model: claim.model },
    )
  ) {
    return { reason: 'claimOtherPhone', owner: false };
  }
  // The phone is in the store once: its claim there is finished or cancelled and collected first.
  if (original.claimInStore) return { reason: 'claimStillOpen', owner: false };
  if (claim.total > 0) return { reason: 'claimChargeOwnerOnly', owner: true };
  const until = warrantyUntil(original.repairTypes, original.returnedAt);
  // Signed between pickup and the warranty's end, by the phone's time: a claim taken offline in time
  // stands however late it reaches the server, which flags one that arrives after the end
  // (`claimArrivedLate`) for the owner to check against how long the phone was offline.
  const covered =
    until !== null &&
    original.returnedAt !== null &&
    claim.at >= original.returnedAt &&
    claim.at <= until;
  return covered ? null : { reason: 'warrantyEnded', owner: true };
}

async function requireClaimable(
  db: Db,
  op: SignedOperation,
  claimOf: string,
  claim: Omit<ClaimRequest, 'at'>,
  { holdsPermission }: Pick<Parameters<Rule>[1], 'holdsPermission'>,
): Promise<void> {
  const original = await db
    .selectFrom('repairTickets')
    .select([
      'outcome',
      'location',
      'returnedAt',
      'repairTypesJson',
      'claimOfTicketId',
      'customerId',
      'deviceImei',
      'deviceBrand',
      'deviceModel',
    ])
    .where('id', '=', claimOf)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (original === undefined) throw notFound(REPAIR_TICKET_ENTITY, claimOf);
  const inStore = await db
    .selectFrom('repairTickets')
    .select('id')
    .where('claimOfTicketId', '=', claimOf)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('location', '=', 'in_store')
    .where('id', '!=', op.entityId)
    .executeTakeFirst();
  const problem = claimProblem(
    {
      ...original,
      claimInStore: inStore !== undefined,
      returnedAt: original.returnedAt === null ? null : Number(original.returnedAt),
      repairTypes: JSON.parse(original.repairTypesJson) as RecordedRepairType[],
    },
    { ...claim, at: op.timestamp },
  );
  if (problem === null) return;
  if (!problem.owner) {
    throw refuse(problem.reason, {
      code: 'VALIDATION_FAILED',
      details: { field: 'claimOf', issue: problem.reason },
    });
  }
  if (await holdsPermission(op.userId, REPAIR_PERMISSION.warrantyException)) return;
  throw refuse(problem.reason, {
    code: 'PERMISSION_DENIED',
    details: { permissionId: REPAIR_PERMISSION.warrantyException },
    message: `user ${op.userId} cannot open this claim on ticket ${claimOf}`,
  });
}

/** An installation stands alone: its warranty, its part and its technician's share are its own. */
export function requireInstallAlone(types: readonly Pick<RecordedRepairType, 'item'>[]): void {
  if (!installMixed(types.map((type) => type.item))) return;
  throw refuse('installMixed', {
    code: 'VALIDATION_FAILED',
    details: { field: 'repairTypes', issue: 'an installation is the only repair on its servisan' },
  });
}

/**
 * An installation's parts are items of Barang, each at least at the Jual price this customer buys at
 * by what the phone knew. Who may not read Jual prices leaves their check to the server.
 */
async function requireInstallParts(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  payload: Payload<typeof ticketOpenedPayload>,
): Promise<void> {
  if (ctx.readHere?.(SALES_PERMISSION.read) === false) return;
  const lines = payload.quoteLines.map((line) => ({
    kind: line.kind,
    amount: line.amount,
    itemId: (line as { readonly itemId?: string | null }).itemId ?? null,
  }));
  const problem = installPartsProblem(
    lines,
    await lowestPricesKnown(ctx.db as never, op, ctx, payload.customerId, [
      ...new Set(lines.flatMap((line) => line.itemId ?? [])),
    ]),
  );
  if (problem === null) return;
  throw refuse(problem, {
    code: 'VALIDATION_FAILED',
    details: { field: 'quoteLines', issue: problem },
  });
}

/**
 * Whether a finished, priced installation charges less for its parts than the Jual price of those
 * taken for it: a dearer one than the customer agreed to, or a price lowered without a discount; or
 * charges nothing for a part at all, so its fee holds more than the fee. Not refused, since the phone
 * is already done; the server flags it for an owner in Perlu dicek.
 */
export async function installPartsUndercharged(db: Db, op: SignedOperation): Promise<boolean> {
  const ticket = await db
    .selectFrom('repairTickets')
    .select(['customerId', 'repairTypesJson', 'claimOfTicketId', 'createdAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (
    ticket === undefined ||
    ticket.claimOfTicketId !== null ||
    !isInstallJob(JSON.parse(ticket.repairTypesJson) as RecordedRepairType[])
  ) {
    return false;
  }
  const state = op.type === REPAIR_OP.markedRepaired ? undefined : await findTicket(db, op);
  if (state !== undefined && !(await finishedOf(db, op, state))) return false;
  const taken = await partsOnUse(db, op);
  const scope = { tenantId: op.tenantId, storeId: storeOf(op) };
  const pricesAt = async (at: number) => {
    const categoryId = await customerCategoryAt(db as never, scope, ticket.customerId, at);
    const prices = await loadPrices(db as never, scope, [...taken.keys()], at);
    return (itemId: string) => sellPrice(prices, itemId, categoryId, op.tenantId);
  };
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['kind', 'amount', 'loweredBy'])
    .where('ticketId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('status', 'in', ['intake', 'applied'])
    .execute();
  if (!lines.some((line) => Number(line.amount) > 0)) return false;
  // What a correction took off passed the discount's permission and limit, as in `pricedAgainstList`.
  const charged = lines
    .filter((line) => line.kind === 'part')
    .reduce((sum, line) => sum + Number(line.amount) + Number(line.loweredBy ?? 0), 0);
  if (charged <= 0) return true;
  // A price changed while the phone was here counts at whichever of the two was lower.
  const then = await pricesAt(Number(ticket.createdAt));
  const now = await pricesAt(op.timestamp);
  const asked = [...taken].reduce((sum, [itemId, qty]) => {
    const prices = [then(itemId), now(itemId)].filter((price) => price !== null);
    return sum + (prices.length === 0 ? 0 : qty * Math.min(...prices));
  }, 0);
  return charged < asked;
}

/** How many of each item this servisan has taken and not put back. */
async function partsOnUse(db: Db, op: SignedOperation): Promise<ReadonlyMap<string, number>> {
  const rows = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('useKind', '=', PART_USE_KINDS[0])
    .where('useId', '=', op.entityId)
    .execute();
  const taken = new Map<string, number>();
  for (const row of rows) taken.set(row.itemId, (taken.get(row.itemId) ?? 0) - Number(row.qty));
  return new Map([...taken].filter(([, qty]) => qty > 0));
}

/**
 * A new ticket: a fresh id, a customer of this store, a price that adds up, and a ticket number
 * this device minted (its own code, or an earlier registration's it carried changes over from) and
 * has not used before. The number is printed for the customer, so it is the device's to mint offline
 * but never another device's to reuse.
 */
export const ticketOpenedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<Payload<typeof ticketOpenedPayload>>(op);
  if (await idTaken(db, 'repairTickets', op.entityId)) {
    throw alreadyRecorded('ticketId', op.entityId);
  }
  if (!(await customerExists(db, op, payload.customerId))) {
    throw notFound(REPAIR_CUSTOMER_ENTITY, payload.customerId);
  }
  for (const line of payload.quoteLines) checkLineSign(line.kind, line.amount);
  await requireDiscountPermission(
    op,
    ctx,
    payload.quoteLines.map((line) => line.amount),
    'none',
  );
  const total = payload.quoteLines.reduce((sum, line) => sum + line.amount, 0);
  checkTotal(0, total);
  // From v2 a ticket names its photo angles and from v3 its repair types, each as some version of
  // the store's lists asked (v1 had the six fixed angles and no types).
  if (op.schemaVersion >= 2) {
    const settings = await readIntakeOptionSettings(db, op.tenantId, storeOf(op));
    await requireIntakePhotos(
      db,
      op,
      settings,
      payload.photos.map((photo) => photo.slot),
    );
    if (op.schemaVersion >= 3 && payload.repairTypes.length > 0) {
      requireRepairTypeTerms(payload.repairTypes, await termVersions(db, op, settings.lists));
    }
  }
  // From v4 the customer's ownership video comes with the intake that needs one.
  if (
    op.schemaVersion >= 4 &&
    payload.ownershipVideo === null &&
    needsOwnershipVideo(payload.repairTypes)
  ) {
    throw ownershipVideoNeeded();
  }
  // v1 and v2 intakes were signed before claims.
  const claimOf = (payload as { claimOf?: string | null }).claimOf ?? null;
  if (claimOf !== null) {
    await requireClaimable(
      db,
      op,
      claimOf,
      {
        customerId: payload.customerId,
        imei: payload.device.imei,
        brand: payload.device.brand,
        model: payload.device.model,
        repairTypes: payload.repairTypes,
        total,
      },
      ctx,
    );
  }
  // From v3 a servisan names its repairs, which the price list prices.
  if (op.schemaVersion >= 3 && claimOf === null) {
    requireListFloor(
      payload.quoteLines.map((line) => line.amount),
      await listFloorAt(db, op, payload.device, payload.repairTypes, op.timestamp),
    );
  }
  if (op.schemaVersion >= 3) {
    requireInstallAlone(payload.repairTypes);
    if (isInstallJob(payload.repairTypes)) await requireInstallParts(op, ctx, payload);
  }
  for (const line of payload.quoteLines) {
    if (await idTaken(db, 'repairQuoteLines', line.lineId)) {
      throw alreadyRecorded('quoteLines', line.lineId);
    }
  }
  // A re-enrolled phone carries over tickets its earlier registration numbered offline.
  const number = payload.ticketNumber;
  await requireDeviceNumber(db, op, {
    number,
    prefix: '',
    table: 'repair_tickets',
    column: 'ticket_number',
    notThisDevice: () =>
      refuse('numberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'ticketNumber', issue: 'not minted by this device' },
        message: `ticket number ${number} does not belong to device ${op.deviceId}`,
      }),
    used: () =>
      refuse('numberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'ticketNumber', issue: 'already used' },
        message: `ticket number ${number} is already used by this device`,
      }),
  });
};

/**
 * Take a servisan. v2 takes it only from whom it names (nobody, or the technician the person saw):
 * when someone else took it in the meantime, on another device, the claim is refused and that
 * person keeps it. v1 takes it from whoever holds it.
 */
export const ticketClaimedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'claim', ticket, op.type);
  if (ticket.technicianId === op.userId) {
    throw invalidTransition(ticket, op.type, 'alreadyYours', 'already yours');
  }
  if (op.schemaVersion >= 2) {
    const { from } = payloadOf<Payload<typeof ticketClaimedPayload>>(op);
    if (ticket.technicianId !== from) {
      throw invalidTransition(ticket, op.type, 'takenElsewhere', 'someone else took it meanwhile');
    }
  }
};

/**
 * Assign a technician. The picker only lists people who can do repair work; a crafted or stale
 * assignment must not park a customer's phone with someone who can never start it.
 */
export const technicianAssignedRule: Rule = async (op, { db, holdsPermission }) => {
  const { technicianId } = payloadOf<Payload<typeof technicianAssignedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'assign', ticket, op.type);
  if (ticket.technicianId === technicianId) {
    throw invalidTransition(ticket, op.type, 'alreadyAssigned', 'already assigned to them');
  }
  if (!(await holdsPermission(technicianId, REPAIR_PERMISSION.work))) {
    throw refuse('notTechnician', {
      code: 'VALIDATION_FAILED',
      details: { field: 'technicianId', issue: 'cannot do repair work in this store' },
      message: `user ${technicianId} cannot do repair work`,
    });
  }
};

/** The customer waits for a phone still being worked on in the store. */
export const customerWaitingSetRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'waiting', ticket, op.type);
};

/** Another day for a phone still being worked on. */
export const readyByChangedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'readyBy', ticket, op.type);
};

/** Another number for the customer, while the phone is in the store. */
export const otherPhoneSetRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'correct', ticket, op.type);
};

async function requireCounterOrBench(
  userId: string,
  holdsPermission: Parameters<Rule>[1]['holdsPermission'],
): Promise<void> {
  if (
    !(await holdsPermission(userId, REPAIR_PERMISSION.intake)) &&
    !(await holdsPermission(userId, REPAIR_PERMISSION.work))
  ) {
    throw refuse('noteNotYours', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: REPAIR_PERMISSION.work },
      message: `user ${userId} neither takes in phones nor repairs them`,
    });
  }
}

/** A note or a call by the counter or a technician, while the phone is the store's to answer for. */
export const noteAddedRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'note', ticket, op.type);
  await requireCounterOrBench(op.userId, holdsPermission);
};

/** What the shop broke, said by whoever was there, while the phone is the store's to answer for. */
export const shopDamageSetRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'shopDamage', ticket, op.type);
  await requireCounterOrBench(op.userId, holdsPermission);
};

/** The risks the customer agreed to, written down by whoever told them, before the work is done. */
export const risksAgreedRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'risks', ticket, op.type);
  await requireCounterOrBench(op.userId, holdsPermission);
};

/** The customer's yes or no to automatic messages, while the phone is in the store. */
export const messagesAgreedSetRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'agreeMessages', ticket, op.type);
};

/** The customer is asked about a price that waits for them. */
export const priceChangeAskedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  const waiting = await db
    .selectFrom('repairQuoteLines')
    .select('id')
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('status', '=', 'proposed')
    .execute();
  requireStep(ticket, 'askPrice', { ...ticket, pendingProposals: waiting.length }, op.type);
};

/** An automatic message that failed: only the server sends those, so only it knows. */
export const messageFailedRule: Rule = async (op, { db, bySystem }) => {
  if (bySystem !== true) {
    throw refuse('messageOnlyByServer', {
      code: 'PERMISSION_DENIED',
      details: { field: 'type', issue: 'written only by the server' },
    });
  }
  await loadTicket(db, op);
};

// ── bookings (Janji servis) ─────────────────────────────────────────────────────────────────────

/** A booking's time must still be ahead, or the hour running now, and not months away. */
function requireSlot(op: SignedOperation, at: number): void {
  const refusal = slotRefusal(at, op.timestamp);
  if (refusal === null) return;
  throw refuse(refusal, {
    code: 'VALIDATION_FAILED',
    details: { field: 'at', issue: 'not a time a booking can be made for' },
  });
}

async function requireBookingStep(
  db: Db,
  op: SignedOperation,
  step: BookingStep,
): Promise<{ readonly slotAt: number }> {
  const booking = await db
    .selectFrom('repairBookings')
    .select(['slotAt', 'cancelledAt', 'arrivedAt', 'requestedAt', 'confirmedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (booking === undefined) throw notFound(REPAIR_BOOKING_ENTITY, op.entityId);
  const refusal = bookingStepRefusal(step, booking);
  if (refusal !== null) {
    throw refuse(refusal, {
      details: {
        machine: REPAIR_BOOKING_ENTITY,
        from: bookingStatus({ ...booking, at: Number(booking.slotAt) }, op.timestamp),
        event: op.type,
        entityId: op.entityId,
      },
    });
  }
  return { slotAt: Number(booking.slotAt) };
}

export const bookingMadeRule: Rule = async (op, { db }) => {
  if (await idTaken(db, 'repairBookings', op.entityId)) {
    throw alreadyRecorded('bookingId', op.entityId);
  }
  requireSlot(op, payloadOf<Payload<typeof bookingDetailsPayload>>(op).at);
};

/** Its details may be put right at any time before the customer comes; a new time must be ahead. */
export const bookingChangedRule: Rule = async (op, { db }) => {
  const { at } = payloadOf<Payload<typeof bookingDetailsPayload>>(op);
  const { slotAt } = await requireBookingStep(db, op, 'change');
  if (at !== slotAt) requireSlot(op, at);
};

/** A step that says nothing but itself. */
export function bookingStepRule(step: BookingStep): Rule {
  return async (op, { db }) => {
    await requireBookingStep(db, op, step);
  };
}

/** v2 says whether it turns down a request, which a colleague may have agreed to meanwhile. */
export const bookingCancelledRule: Rule = async (op, { db }) => {
  const declines =
    op.schemaVersion >= 2 && payloadOf<Payload<typeof bookingCancelledPayload>>(op).declines;
  await requireBookingStep(db, op, declines ? 'decline' : 'cancel');
};

/** "Setujui" and "Usulkan jam lain" on a customer's request, each for a time still ahead. */
export function bookingAnsweredRule(step: 'confirm' | 'propose'): Rule {
  return async (op, { db }) => {
    await requireBookingStep(db, op, step);
    requireSlot(op, payloadOf<Payload<typeof bookingTimePayload>>(op).at);
  };
}

/** The part a booking's repair needs, as long as the customer may still bring the phone. */
export const bookingPartSetRule: Rule = async (op, { db }) => {
  await requireBookingStep(db, op, 'part');
  const { part } = payloadOf<Payload<typeof bookingPartSetPayload>>(op);
  if (part !== null) await requireListedPart(db, op, part.itemId);
};

/** A customer's request from the store's page: written only by the server, while the page is on. */
export const bookingRequestedRule: Rule = async (op, ctx) => {
  if (ctx.bySystem !== true) {
    throw refuse('bookingOnlyByServer', {
      code: 'PERMISSION_DENIED',
      details: { field: 'type', issue: 'written only by the server' },
    });
  }
  const link = await ctx.db
    .selectFrom('repairBookingLinks')
    .select('code')
    .where('storeId', '=', storeOf(op))
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (link?.code == null) {
    throw refuse('bookingLinkOff', {
      code: 'VALIDATION_FAILED',
      details: { field: 'storeId', issue: 'no booking page on' },
    });
  }
  await bookingMadeRule(op, ctx);
};

/** A code is the hash of its nonce and the store, so another page's code cannot be recorded here. */
export const bookingLinkSetRule: Rule = async (op, ctx) => {
  await ownStoreSettingRule(op, ctx);
  const { nonce, code } = payloadOf<Payload<typeof bookingLinkSetPayload>>(op);
  if (nonce === null) return;
  if (code !== bookingCodeFor({ tenantId: op.tenantId, storeId: storeOf(op) }, nonce, ctx.sha256)) {
    throw refuse('bookingLinkCode', {
      code: 'VALIDATION_FAILED',
      details: { field: 'code', issue: 'not the code of this nonce here' },
    });
  }
};

/** Dates of this store still standing. */
export const storeClosureCancelledRule: Rule = async (op, { db }) => {
  const closure = await db
    .selectFrom('repairStoreClosures')
    .select('voidedAt')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (closure === undefined) {
    throw refuse('closureNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: REPAIR_STORE_CLOSURE_ENTITY, entityId: op.entityId },
    });
  }
  if (closure.voidedAt !== null) {
    throw refuse('closureCancelled', { details: { entityId: op.entityId } });
  }
};

/** The customer came: the booking becomes one servisan of this store, which came from no other. */
export const bookingArrivedRule: Rule = async (op, { db }) => {
  await requireBookingStep(db, op, 'arrive');
  const { ticketId } = payloadOf<Payload<typeof bookingArrivedPayload>>(op);
  if ((await findTicket(db, { ...op, entityId: ticketId })) === undefined) {
    throw notFound(REPAIR_TICKET_ENTITY, ticketId);
  }
  const other = await db
    .selectFrom('repairBookings')
    .select('id')
    .where('ticketId', '=', ticketId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (other !== undefined) throw alreadyRecorded('ticketId', ticketId);
};

/** Before photos come with a (re)start, after photos with marking the repair done. */
export const workPhotosAddedRule: Rule = async (op, { db }) => {
  const { stage } = payloadOf<Payload<typeof workPhotosAddedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'photos', { ...ticket, stage }, op.type);
};

/** Start, resume or reopen work: someone has taken the ticket, and a before photo exists. */
export const workStartedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'start', ticket, op.type);
  if (ticket.technicianId === null) {
    throw invalidTransition(ticket, op.type, 'noTechnician', 'nobody has taken the ticket');
  }
  // v2: the work is whoever holds it; someone else takes it over first (startWork does).
  if (op.schemaVersion >= 2 && ticket.technicianId !== op.userId) {
    throw invalidTransition(ticket, op.type, 'takenElsewhere', 'someone else holds it');
  }
  if (!(await hasWorkPhoto(db, op, 'before'))) {
    throw missingPhotos('before', `ticket ${ticket.ticketNumber} has no before photo yet`);
  }
};

/** One of the business's parts still on its list, so the store can get it in and be told of it. */
async function requireListedPart(db: Db, op: SignedOperation, itemId: string): Promise<void> {
  const item = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', itemId)
    .where('archived', '=', 0)
    .executeTakeFirst();
  if (item === undefined) {
    throw refuse('pricePartNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
    });
  }
}

/**
 * Waiting for parts, from received or in repair. A part it names (v2) is one of the business's parts
 * still on its list, so the store can be told when it comes in.
 */
export const workPausedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'pause', ticket, op.type);
  const { part } = payloadOf<{ part?: { itemId: string } }>(op);
  if (part !== undefined) await requireListedPart(db, op, part.itemId);
};

/**
 * Done, with at least one after photo taken since work last (re)started (owner decision). From v2,
 * by whoever holds the servisan: someone else takes it over first (markRepaired does). From v3, a
 * warranty claim says why the phone came back, and nothing else does.
 */
export const markedRepairedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'finish', ticket, op.type);
  if (op.schemaVersion >= 2 && ticket.technicianId !== op.userId) {
    throw invalidTransition(ticket, op.type, 'takenElsewhere', 'someone else holds it');
  }
  const startedAt = await lastStartedAt(db, op);
  if (!(await hasWorkPhoto(db, op, 'after', startedAt))) {
    throw missingPhotos(
      'after',
      `ticket ${ticket.ticketNumber} has no after photo for this repair`,
    );
  }
  if (op.schemaVersion < 3) return;
  const { claimReason } = payloadOf<{ claimReason: ClaimReason | null }>(op);
  if (ticket.claimOfTicketId === null) {
    if (claimReason === null) return;
    throw refuse('claimReasonOnlyClaim', {
      code: 'VALIDATION_FAILED',
      details: { field: 'claimReason', issue: 'not a warranty claim' },
    });
  }
  if (claimReason === null) {
    throw refuse('claimReasonNeeded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'claimReason', issue: 'a warranty claim says why it came back' },
    });
  }
  await requireClaimPart(db, op, ticket.claimOfTicketId, claimReason);
};

/** A failed part is one taken for the servisan claimed on, or for a claim on it since. */
async function requireClaimPart(
  db: Db,
  op: SignedOperation,
  claimOf: string,
  { part }: ClaimReason,
): Promise<void> {
  if (part === null) return;
  const chain = await db
    .selectFrom('repairTickets')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where((eb) => eb.or([eb('id', '=', claimOf), eb('claimOfTicketId', '=', claimOf)]))
    .execute();
  const taken = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('itemId', '=', part.itemId)
    .where('kind', '=', 'taken')
    .where(
      'useId',
      'in',
      chain.map((ticket) => ticket.id),
    )
    .executeTakeFirst();
  if (taken !== undefined) return;
  throw refuse('claimPartNotUsed', {
    code: 'VALIDATION_FAILED',
    details: { field: 'claimReason.part', issue: 'not taken for this repair' },
  });
}

/** Why a finished claim came back, put right by an owner or Manajer. */
export const claimReasonChangedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'claimReason', ticket, op.type);
  const { claimReason } = payloadOf<{ claimReason: ClaimReason }>(op);
  await requireClaimPart(db, op, ticket.claimOfTicketId ?? '', claimReason);
};

/**
 * Whether a finish blames a failed part that the claim never put into Rusak: the part cannot be
 * claimed from its supplier, or it did not fail. An owner or Manajer looks at it.
 */
export async function claimPartMissing(db: Db, op: SignedOperation): Promise<boolean> {
  if (op.type !== REPAIR_OP.markedRepaired) return false;
  const { claimReason } = payloadOf<{ claimReason?: ClaimReason | null }>(op);
  if (claimReason?.reason !== 'part') return false;
  return !(await claimPutIntoRusak(db, { tenantId: op.tenantId, ticketId: op.entityId }));
}

/**
 * Cancel an open ticket. A fee below the store's standard fee is a price drop: an owner's to give,
 * and a limited role's (a manager's) within its store's limit, together with the servisan's
 * discounts. The standard fee is the store's as these records have it, not the payload's, which the
 * device writing it could set to anything.
 */
export const ticketCancelledRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  requireStep(ticket, 'cancel', ticket, op.type);
  // v1, from before fees, names no fee and charges nothing (the applier records no fee): a drop
  // of the whole standard fee, which an older phone must not get past the limit with.
  const { fee: named, standardFee } = payloadOf<{ fee?: number; standardFee?: number }>(op);
  const fee = named ?? 0;
  const standard = await standardFeeOf(ctx.db, op, ticket);
  // The record keeps both fees, and the owners' cancel list flags a fee below the store's, so the
  // store's fee recorded must be one the store has had: a device offline may have known an older
  // one, or not yet known that work started. A fee the store never had was forged. Whatever it
  // names, a limited role's drop is measured from the store's fee now.
  const versions = [
    NO_CANCEL_FEES,
    ...(await pastPayloads<CancelFees>(ctx.db, REPAIR_OP.storeCancelFeesChanged, storeOf(op))),
  ];
  // Capped at a repair price it has had, or not at all: a phone from before the cap.
  const prices = await pricesHad(ctx.db, op, ticket);
  const known = versions.some((version) =>
    [false, true].some((workStarted) =>
      prices.some(
        (quoteTotal) =>
          standardCancelFee(
            { workStarted, claimOfTicketId: ticket.claimOfTicketId, quoteTotal },
            version,
          ) === standardFee,
      ),
    ),
  );
  if (named !== undefined && standardFee !== standard && !known) {
    throw refuse('cancelFeeChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'standardFee', issue: `the store never had a fee of ${standardFee}` },
      message: `ticket ${ticket.ticketNumber}: the store's cancellation fee is ${standard}`,
    });
  }
  const basis = {
    standard,
    finished: await finishedOf(ctx.db, op, ticket),
    quoteTotal: ticket.quoteTotal,
  };
  const counted = cancelDrop(basis, fee, await discountsStanding(ctx.db, op));
  await requireWithinLimit(op, ctx, REPAIR_PERMISSION.cancel, counted);
};

/**
 * Tidak bisa diperbaiki: only by whoever holds the servisan, once work started, with a photo taken
 * since then. It charges the store's own fee and nothing else, so a technician never sets what a
 * customer pays: one the store has had, since a device offline may have known an older one.
 */
export const unrepairableMarkedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'giveUp', ticket, op.type);
  if (ticket.technicianId !== op.userId) {
    throw invalidTransition(ticket, op.type, 'takenElsewhere', 'someone else holds it');
  }
  if (!(await hasWorkPhoto(db, op, 'after', await lastStartedAt(db, op)))) {
    throw missingPhotos('after', `ticket ${ticket.ticketNumber} has no photo of why`);
  }
  const { fee } = payloadOf<Payload<typeof unrepairableMarkedPayload>>(op);
  const versions = [
    NO_CANCEL_FEES,
    ...(await pastPayloads<Partial<CancelFees>>(db, REPAIR_OP.storeCancelFeesChanged, storeOf(op))),
  ];
  const prices = await pricesHad(db, op, ticket);
  const known = versions.some(({ unrepairable = 0 }) =>
    // Capped at a price it has had: another device may have changed it since the technician's knew.
    prices.some(
      (quoteTotal) =>
        unrepairableFee(
          { claimOfTicketId: ticket.claimOfTicketId, quoteTotal },
          { unrepairable },
        ) === fee,
    ),
  );
  if (!known) {
    throw refuse('unrepairableFeeChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'fee', issue: `the store never had a fee of ${fee}` },
    });
  }
};

/**
 * Every repair price a servisan has had, now's and none at all with it: each line counts from when
 * it was agreed, at what it was then, and each correction from when it was made.
 */
async function pricesHad(db: Db, ref: TicketRef, ticket: TicketState): Promise<readonly number[]> {
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['amount', 'typedAmount', 'createdAt', 'decidedAt'])
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .where('status', 'in', ['intake', 'applied'])
    .execute();
  const prices = new Set([0, ticket.quoteTotal]);
  let total = 0;
  let from: number | null = null;
  const agreed = lines.map((line) => ({
    amount: Number(line.typedAmount ?? line.amount),
    at: Number(line.decidedAt ?? line.createdAt),
  }));
  const corrected = (await priceCorrections(db, ref)).map(({ was, amount, at }) => ({
    amount: amount - was,
    at,
  }));
  for (const { amount, at } of [...agreed, ...corrected].sort((a, b) => a.at - b.at)) {
    // Lines of one moment (an intake's) were one price.
    if (from !== null && at !== from) prices.add(total);
    from = at;
    total += amount;
  }
  return [...prices];
}

/** The prices put right on the ticket, oldest first. */
async function priceCorrections(db: Db, ref: TicketRef) {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['at', 'detailJson'])
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .where('kind', '=', REPAIR_OP.quoteCorrected)
    .orderBy('at')
    .orderBy('id')
    .execute();
  return events.map((event) => ({
    ...(JSON.parse(event.detailJson) as { readonly was: number; readonly amount: number }),
    at: Number(event.at),
  }));
}

/** Whether the ticket was finished (`finishedRepair`), read from its history. */
async function finishedOf(db: Db, ref: TicketRef, ticket: TicketState): Promise<boolean> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'detailJson'])
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .execute();
  return finishedRepair({
    outcome: ticket.outcome,
    unrepairableReason: ticket.unrepairableReason,
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      detail: JSON.parse(event.detailJson) as Record<string, unknown>,
    })),
  });
}

/** What a cancel of this ticket, or a change to its fee, counts from (`cancelDrop`). */
async function cancelBasis(db: Db, ref: TicketRef, ticket: TicketState): Promise<CancelBasis> {
  return {
    standard: await standardFeeOf(db, ref, ticket),
    finished: await finishedOf(db, ref, ticket),
    quoteTotal: ticket.quoteTotal,
  };
}

/** The store's cancellation fee for this ticket as these records have it now. */
async function standardFeeOf(db: Db, ref: TicketRef, ticket: TicketState): Promise<number> {
  const fees = await db
    .selectFrom('repairStoreCancelFees')
    .select(['beforeWork', 'afterWork', 'unrepairable'])
    .where('storeId', '=', storeOf(ref))
    .executeTakeFirst();
  return standardCancelFee(
    {
      workStarted: (await lastStartedAt(db, ref)) > 0,
      claimOfTicketId: ticket.claimOfTicketId,
      quoteTotal: ticket.quoteTotal,
      unrepairableReason: ticket.unrepairableReason,
    },
    fees === undefined ? NO_CANCEL_FEES : cancelFeesOf(fees),
  );
}

/**
 * What an approval request about a servisan depends on (approvals/kinds.ts): where it is, how it
 * stands, its price and whose it is. Null when this store has no such servisan. A permit (Bayar
 * nanti) holds only while this stands, so a debt approved for one customer and price is never
 * left by another.
 */
export async function ticketApprovalBasis(db: Db, ref: TicketRef): Promise<string | null> {
  const ticket = await findTicket(db, ref);
  if (ticket === undefined) return null;
  // Lines and corrections are only ever added, so a price that comes back to the same total still
  // moves the basis.
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(sql<number>`count(*)`.as('count'))
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .executeTakeFirst();
  return [
    ticket.outcome,
    ticket.location,
    ticket.quoteTotal,
    Number(lines?.count ?? 0) + (await priceCorrections(db, ref)).length,
    ticket.customerId,
  ].join('|');
}

/** What the price drops standing on a servisan take off (`discountsStanding`). */
export async function ticketDiscounts(db: Db, ref: TicketRef): Promise<number> {
  return discountsStanding(db, ref);
}

/** What a cancel of this open servisan is measured from now, or null when it cannot be cancelled. */
export async function cancelBasisOf(db: Db, ref: TicketRef): Promise<CancelBasis | null> {
  const ticket = await findTicket(db, ref);
  // Whether it can still be cancelled is the ask's `blocked` (requireTicketStepAt); this is only its amount.
  if (ticket === undefined || !servisanOpen(ticket)) return null;
  return cancelBasis(db, ref, ticket);
}

/**
 * What a change to a cancelled servisan's fee counts from (`cancelFeeChangedRule`), or null when
 * there is no fee to change: not cancelled, or already charged, when a lower bill is a cut off the
 * charge instead (money's own, with its own limit).
 */
export async function cancelledFeeBasis(db: Db, ref: TicketRef): Promise<CancelBasis | null> {
  const ticket = await findTicket(db, ref);
  if (ticket === undefined || ticket.outcome !== 'cancelled') return null;
  const charged = await documentTotal(
    db as unknown as Kysely<never>,
    storeOf(ref),
    { kind: REPAIR_DOCUMENT_KIND, id: ref.entityId },
    'charge_recorded',
  );
  return charged > 0 ? null : cancelBasis(db, ref, ticket);
}

/** What a servisan bills now: what was charged on it, less what was taken off the bill. */
export async function ticketBilled(db: Db, ref: TicketRef): Promise<number> {
  const money = db as unknown as Kysely<never>;
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ref.entityId };
  return (
    (await documentTotal(money, storeOf(ref), document, 'charge_recorded')) -
    (await documentTotal(money, storeOf(ref), document, 'charge_reduced'))
  );
}

/**
 * What a cancelled servisan bills now, once it is charged (the charge less what was taken off it):
 * what Ubah biaya lowers then. Null while nothing is charged or when it is not cancelled.
 */
export async function cancelledFeeBilled(db: Db, ref: TicketRef): Promise<number | null> {
  const ticket = await findTicket(db, ref);
  if (ticket === undefined || ticket.outcome !== 'cancelled') return null;
  const charged = await documentTotal(
    db as unknown as Kysely<never>,
    storeOf(ref),
    { kind: REPAIR_DOCUMENT_KIND, id: ref.entityId },
    'charge_recorded',
  );
  return charged === 0 ? null : ticketBilled(db, ref);
}

/** What a fee change is asked against: the servisan, and the fee it has now. */
export async function cancelFeeApprovalBasis(db: Db, ref: TicketRef): Promise<string | null> {
  const basis = await ticketApprovalBasis(db, ref);
  const ticket = await findTicket(db, ref);
  return basis === null || ticket === undefined ? null : `${basis}|${ticket.cancelFee ?? ''}`;
}

/** A technician's suggestion; one the cashier could never apply would only block handover. */
export const quoteChangeProposedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const line = payloadOf<Payload<typeof quoteChangeProposedPayload>>(op);
  checkLineSign(line.kind, line.amount);
  await requireDiscountPermission(op, ctx, [line.amount], { exceptLine: line.lineId });
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'price', ticket, op.type);
  checkTotal(ticket.quoteTotal, line.amount);
  await requireNotBelowCharged(db, op, ticket, line.amount, op.type);
  await requireNoChoiceWaiting(db, op, ticket, op.type);
  await requireFreshLine(db, ticket, line.lineId, op.type);
};

/**
 * A few prices the customer picks one from: only for a servisan that charges nothing yet, by the
 * counter or a technician, each repair type with the terms the owner gave it.
 */
export const priceChoicesOfferedRule: Rule = async (op, { db, holdsPermission }) => {
  const { choices } = payloadOf<Payload<typeof priceChoicesOfferedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'price', ticket, op.type);
  if (
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.quoteChange)) &&
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.work))
  ) {
    throw refuse('choicesNotYours', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: REPAIR_PERMISSION.work },
      message: `user ${op.userId} neither prices nor repairs phones`,
    });
  }
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['amount', 'status'])
    .where('ticketId', '=', ticket.id)
    .where('storeId', '=', storeOf(op))
    .execute();
  const quoteLines = lines.map((line) => ({
    amount: Number(line.amount),
    status: line.status as QuoteLineStatus,
  }));
  if (!choicesOpen({ claimOfTicketId: ticket.claimOfTicketId, quoteLines })) {
    throw invalidTransition(
      ticket,
      op.type,
      'choicesOnlyUnpriced',
      `servisan ${ticket.id} already has a price, or one waiting`,
    );
  }
  for (const { lineId } of choices) await requireFreshLine(db, ticket, lineId, op.type);
  const types = choices.flatMap(({ repairType }) => (repairType === null ? [] : [repairType]));
  if (types.length === 0) return;
  const row = await db
    .selectFrom('repairTickets')
    .select('repairTypesJson')
    .where('id', '=', ticket.id)
    .executeTakeFirstOrThrow();
  const kept = JSON.parse(row.repairTypesJson) as RecordedRepairType[];
  for (const type of types) requireInstallAlone(withPickedType(kept, type));
  const { lists } = await readIntakeOptionSettings(db, op.tenantId, storeOf(op));
  requireRepairTypeTerms(types, await termVersions(db, op, lists), kept);
};

/**
 * A price change by the cashier: a new line, or applying a technician's open proposal. Applying a
 * proposal is the customer agreeing to it; a new line waits exactly when the customer has not
 * agreed yet. A v1 line has no `waitsForCustomer` and counts at once, so it needs the customer's
 * yes too (synced v1 history replays through the applier, which no rule judges).
 */
export const quoteChangedRule: Rule = async (op, ctx) => {
  const { db, holdsPermission } = ctx;
  const line = payloadOf<Payload<typeof quoteChangedPayload>>(op);
  checkLineSign(line.kind, line.amount);
  // Recording the customer's yes to a discount an approval already allowed takes no right to give
  // one: the request behind the line is for this very amount.
  if (!line.fromProposal || !(await approvedDiscountLine(db, op, line))) {
    await requireDiscountPermission(op, ctx, [line.amount], { exceptLine: line.lineId });
  }
  const waits = op.schemaVersion >= 2 && line.waitsForCustomer;
  const agreementMismatch = line.fromProposal
    ? !line.customerAgreed
    : waits !== !line.customerAgreed;
  if (agreementMismatch) {
    throw refuse('customerAgreementMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'customerAgreed', issue: 'does not match how the change counts' },
    });
  }
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'price', ticket, op.type);
  checkTotal(ticket.quoteTotal, line.amount);
  await requireNotBelowCharged(db, op, ticket, line.amount, op.type);
  await requireClaimChargePermission(op, holdsPermission, ticket, line.amount);
  if (!line.fromProposal) {
    await requireNoChoiceWaiting(db, op, ticket, op.type);
    await requireFreshLine(db, ticket, line.lineId, op.type);
    return;
  }
  const proposal = await findLine(db, op, line.lineId);
  requireProposal(ticket, proposal, line.lineId, op.type);
  if (proposal!.kind !== line.kind) {
    throw invalidTransition(
      ticket,
      op.type,
      'priceChangeDifferent',
      `quote line ${line.lineId} is a ${proposal!.kind}`,
    );
  }
  // A technician's price may be settled at another; one the customer picked is the price offered.
  if (
    proposal!.choiceId !== null &&
    (proposal!.amount !== line.amount || proposal!.description !== line.description)
  ) {
    throw invalidTransition(
      ticket,
      op.type,
      'priceChangeDifferent',
      `quote line ${line.lineId} was offered at ${String(proposal!.amount)}`,
    );
  }
};

/** What a correction must stand on, at the counter and before an owner is asked for it. */
async function correctionOf(
  db: Db,
  ref: TicketRef,
  asked: { readonly lineId: string; readonly was: number; readonly amount: number },
) {
  const ticket = await loadTicket(db, ref);
  requireStep(ticket, 'price', ticket, REPAIR_OP.quoteCorrected);
  const line = requireCorrectable(ticket, await findLine(db, ref, asked.lineId), asked);
  const change = asked.amount - asked.was;
  checkTotal(ticket.quoteTotal, change);
  await requireNotBelowCharged(db, ref, ticket, change, REPAIR_OP.quoteCorrected);
  await requireNoChoiceWaiting(db, ref, ticket, REPAIR_OP.quoteCorrected);
  return { ticket, line, change };
}

/** Refuses a lower price asked for that approving could not record, as the correction's rule would. */
export async function requireCorrectionAskable(
  ...asked: Parameters<typeof correctionOf>
): Promise<void> {
  await correctionOf(...asked);
}

/**
 * A mistyped price put right on its own line. A lower one is a price drop like a discount: its
 * permission and its limit, counted with the servisan's other drops. A higher one is what the
 * customer agreed to pay.
 */
export const quoteCorrectedRule: Rule = async (op, ctx) => {
  const asked = payloadOf<Payload<typeof quoteCorrectedPayload>>(op);
  await requireDiscountPermission(op, ctx, [asked.amount - asked.was], 'all');
  const { ticket, line, change } = await correctionOf(ctx.db, op, asked);
  if (line.description !== asked.description) {
    throw invalidTransition(
      ticket,
      op.type,
      'priceCorrectedSince',
      `quote line ${line.id} is named otherwise`,
    );
  }
  if (change > 0 && !asked.customerAgreed) {
    throw refuse('customerAgreementMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'customerAgreed', issue: 'a higher price needs the customer to agree' },
    });
  }
  await requireClaimChargePermission(op, ctx.holdsPermission, ticket, change);
};

/** A proposal is decided only while the servisan is open, as applying it is. */
export const quoteProposalDeclinedRule: Rule = async (op, { db }) => {
  const { lineId } = payloadOf<Payload<typeof quoteProposalDeclinedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'price', ticket, op.type);
  requireProposal(ticket, await findLine(db, op, lineId), lineId, op.type);
};

/**
 * Hand the device back, once it is repaired or cancelled. On a repaired ticket open technician
 * proposals must be decided first, because they could change what the customer owes; on a
 * cancelled one they can no longer be decided, so they must not keep the phone in the store.
 */
export const deviceReturnedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const ticket = await loadTicket(db, op);
  requireStep(
    ticket,
    'handover',
    { ...ticket, pendingProposals: await pendingProposals(db, op) },
    op.type,
  );
  if (
    freeHandoverNeedsOwner(ticket) &&
    !(await ctx.holdsPermission(op.userId, REPAIR_PERMISSION.warrantyException)) &&
    !(await freeHandoverPermitted(op, ctx))
  ) {
    throw refuse('freeHandoverOwnerOnly', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: REPAIR_PERMISSION.warrantyException },
      message: `user ${op.userId} cannot hand over ticket ${ticket.ticketNumber} for free`,
    });
  }
  // Every version: an older payload carries no reason, so it hands over only a paid phone.
  await requirePaid(op, ctx, ticket);
  // Before v3 there was no checklist to judge.
  if (op.schemaVersion >= 3) await requireHandoverChecks(db, op);
  // Before v5 no signature came from paper, and older ones stand as they were.
  if (op.schemaVersion >= 5) requireOwnProof(op);
};

/**
 * Whether an owner's approved "Serah terima gratis" lets this phone go: one for the servisan as it
 * stands now, worth at least what the list asks for its repairs, so one approved before a repair was
 * added or the phone changed no longer does. A list price the op's device had not heard of counts as
 * it stood when it last knew.
 */
async function freeHandoverPermitted(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
): Promise<boolean> {
  const permit = await approvedPermit(ctx.db as unknown as Kysely<never>, {
    tenantId: op.tenantId,
    storeId: storeOf(op),
    kind: REPAIR_APPROVAL_KIND.freeHandover,
    targetId: op.entityId,
    basis: (await ticketApprovalBasis(ctx.db, op)) ?? '',
  });
  if (permit === null) return false;
  if (permit >= ((await freeHandoverListPrice(ctx.db, op)) ?? 0)) return true;
  const { device, types } = await listedRepairs(ctx.db, op);
  const rows = await pricesForModels({ db: ctx.db, tenantId: op.tenantId, storeId: storeOf(op) }, [
    device,
  ]);
  const since = await knownFrom(
    op,
    ctx,
    [REPAIR_OP.priceSaved, REPAIR_OP.storePricesSet],
    [storeOf(op), ...rows.map((row) => row.id)],
  );
  return permit >= (await listFloorAt(ctx.db, op, device, types, since));
}

/** Its customer signed the phone over to the shop. */
const givenUp = (op: SignedOperation): boolean =>
  payloadOf<{ readonly signature?: unknown }>(op).signature != null;

/**
 * Lepas HP (owner decision 2026-12-01): an owner lets go of a finished phone nobody collected, once
 * it has waited the store's days (the "Lama belum diambil" flag). The time is the earlier of the signing
 * phone's clock and the server's, so a clock set forward cannot make a phone wait long enough.
 * A phone its customer gave to the shop waits for nothing: their signature stands in for the days.
 */
export const deviceReleasedRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  const at = Math.min(op.timestamp, ctx.receivedAt ?? op.timestamp);
  const days = await storeUncollectedDays(ctx.db, { tenantId: op.tenantId, storeId: storeOf(op) });
  // The same line the board's "Lama belum diambil" draws (flows.ts `uncollectedDays`).
  const forStore = await storeJobHere(ctx.db, {
    tenantId: op.tenantId,
    storeId: storeOf(op),
    ticketId: ticket.id,
  });
  requireStep(
    ticket,
    'release',
    {
      ...ticket,
      forStore,
      waitedFrom: releasableFrom(givenUp(op), uncollectedBefore(days, at)),
    },
    op.type,
  );
  requireOwnProof(op);
};

/**
 * The photo of the phone, the signature and the photo of the paper it was signed on are each their
 * own, and there is no signed paper without its signature.
 */
function requireOwnProof(op: SignedOperation): void {
  const payload = payloadOf<{
    photo?: MediaRef;
    handoverPhoto?: MediaRef;
    signature?: MediaRef | null;
    signaturePaper?: MediaRef | null;
  }>(op);
  const { signature = null, signaturePaper = null } = payload;
  const given = [payload.photo ?? payload.handoverPhoto, signature, signaturePaper].flatMap(
    (ref) => (ref == null ? [] : [ref.mediaId]),
  );
  if (new Set(given).size < given.length || (signaturePaper !== null && signature === null)) {
    throw refuse('customerAgreementMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'signature', issue: 'is not its own picture' },
    });
  }
}

/**
 * HP hilang (owner decision 2026-12-08): an owner closes a servisan whose phone is truly gone, while
 * the store still holds it on record: in the store, or flagged "Tidak ditemukan" by a Cek HP (which
 * leaves it in the store). Whatever its status; nothing is charged.
 */
export const deviceLostRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  requireStep(ticket, 'markLost', ticket, op.type);
};

/**
 * Servis di luar (owner decision 2026-12-24): the counter, or the technician who holds the servisan
 * (any technician when nobody does), sends the phone out.
 */
export const deviceSentOutRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'sendOut', ticket, op.type);
  await requireCounterOrHolder(op, holdsPermission, ticket);
};

/**
 * Whoever is in the store when the phone comes back takes it in: the counter or any technician. Two
 * devices that did not hear each other may both say it of one trip: the second stands, whatever the
 * servisan went on to, because the cash paid with it names it. So does one of a phone another device
 * recorded lost meanwhile: the servisan stays closed, and an owner sees both changes.
 */
export const deviceCameBackRule: Rule = async (op, ctx) => {
  const { db, holdsPermission } = ctx;
  const ticket = await loadTicket(db, op);
  const { from, storeJobId, trip } = op.payload as {
    readonly from?: string;
    readonly storeJobId?: string | null;
    readonly trip?: string;
  };
  const again = trip === undefined ? undefined : await tripEndedUnheard(ctx, op, ticket, trip);
  if (again === undefined) requireStep(ticket, 'takeBack', ticket, op.type);
  if (
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.intake)) &&
    !(await holdsPermission(op.userId, REPAIR_PERMISSION.work))
  ) {
    throw outsideNotYours(op);
  }
  // Back from another store it says which job of theirs, so their bill is what it costs.
  const at = { tenantId: op.tenantId, storeId: storeOf(op), ticketId: op.entityId };
  const out = again ?? {
    trip: openTrip(await tripsOf(db, op))?.id,
    from: ticket.outTo,
    storeJobId: (await openStoreJob(db, at, ticket.outAt))?.id ?? null,
  };
  const named = storeJobId ?? null;
  if (
    (from !== undefined && from !== out.from) ||
    // An older app names the job still open whoever has the phone.
    (named !== out.storeJobId && (named === null || named !== (await openStoreJob(db, at))?.id)) ||
    (trip !== undefined && trip !== out.trip)
  ) {
    throw refuse('outsideOther', {
      code: 'VALIDATION_FAILED',
      details: { field: 'from', issue: 'the phone is not with them' },
    });
  }
};

/** A servisan's trips out and back, oldest first. */
async function tripsOf(
  db: Db,
  ref: TicketRef,
): Promise<readonly (TripEvent & { readonly at: number })[]> {
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'at', 'detailJson'])
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .where('kind', 'in', [REPAIR_OP.deviceSentOut, REPAIR_OP.deviceCameBack])
    .orderBy('at')
    .orderBy('id')
    .execute();
  return events.map(({ id, kind, at, detailJson }) => ({
    id,
    kind,
    at: Number(at),
    detail: JSON.parse(detailJson) as Record<string, unknown>,
  }));
}

/**
 * The trip a return names, when another device already recorded that return, or the phone as lost,
 * and this one had not heard: who had the phone, and which other store's job it was. Undefined
 * otherwise.
 */
async function tripEndedUnheard(
  ctx: Parameters<Rule>[1],
  op: SignedOperation,
  ticket: Pick<Awaited<ReturnType<typeof loadTicket>>, 'location'>,
  trip: string,
): Promise<{ trip: string; from: unknown; storeJobId: string | null } | undefined> {
  const trips = await tripsOf(ctx.db, op);
  const sent = trips.find((one) => one.id === trip && one.kind === REPAIR_OP.deviceSentOut);
  const back = trips.find((one) => one.detail['trip'] === trip);
  if (sent === undefined) return undefined;
  if (back === undefined) {
    if (ticket.location !== 'lost' || !(await lossUnheard(ctx, op))) return undefined;
    return {
      trip,
      from: sent.detail['sentTo'],
      storeJobId: await storeJobSentAt(ctx.db, op, sent.at),
    };
  }
  if (!(await isUnheard(ctx, [op.entityId]))) return undefined;
  const said = await ctx.db
    .selectFrom('repairOutsideJobs')
    .select('storeJobId')
    .where('id', 'in', [...((await returnsOf(ctx.db, op, back.id)) ?? [back.id])])
    .executeTakeFirst();
  return { trip, from: sent.detail['sentTo'], storeJobId: said?.storeJobId ?? null };
}

/**
 * Whether the op's device had not pulled that its phone was recorded lost, whatever time the op
 * says. Asked of the loss itself: another change it had not pulled says nothing of that.
 */
async function lossUnheard(ctx: Parameters<Rule>[1], op: SignedOperation): Promise<boolean> {
  return (await ctx.pulled?.([op.entityId], [REPAIR_OP.deviceLost])) === false;
}

/** The other store's job a trip out opened, closed since or not: both are recorded at one time. */
async function storeJobSentAt(db: Db, op: TicketRef, at: number): Promise<string | null> {
  const job = await db
    .selectFrom('repairStoreJobs')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('ticketId', '=', op.entityId)
    .where('sentAt', '=', at)
    .executeTakeFirst();
  return job?.id ?? null;
}

/** Every return that says what return `id` of this servisan says (`sameOutsideJobs`). */
async function returnsOf(
  db: Db,
  op: TicketRef,
  id: string,
): Promise<readonly string[] | undefined> {
  const scope = { tenantId: op.tenantId, storeId: storeOf(op) };
  return (await sameOutsideJobs(db, scope, [op.entityId])).get(id);
}

/**
 * What an outside technician asks: said or put right by the counter, or by whoever holds the
 * servisan (any technician when nobody does). What was paid on it stays paid, so a price put right
 * after leaves the rest to pay, or shows what was paid too much.
 */
export const outsidePricedRule: Rule = async (op, { db, holdsPermission }) => {
  const ticket = await loadTicket(db, op);
  const { jobId } = op.payload as { readonly jobId: string };
  const job = await db
    .selectFrom('repairOutsideJobs')
    .select(['id', 'storeJobId'])
    .where('id', 'in', [...((await returnsOf(db, op, jobId)) ?? [jobId])])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (job === undefined) {
    throw refuse('outsideJobNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: REPAIR_TICKET_ENTITY, entityId: op.entityId },
    });
  }
  // Another store's bill is its own to say; one it never recorded is filled in here.
  if (job.storeJobId !== null && (await storeJobPrice(db, job.storeJobId)) !== null) {
    throw refuse('outsidePriceTheirs', {
      code: 'VALIDATION_FAILED',
      details: { field: 'price', issue: 'the other store said what it costs' },
    });
  }
  await requireCounterOrHolder(op, holdsPermission, ticket);
};

/** The counter, or the technician who holds the servisan (any technician when nobody does). */
async function requireCounterOrHolder(
  op: SignedOperation,
  holdsPermission: Parameters<Rule>[1]['holdsPermission'],
  ticket: Pick<TicketState, 'technicianId'>,
): Promise<void> {
  if (await holdsPermission(op.userId, REPAIR_PERMISSION.intake)) return;
  const technician = await holdsPermission(op.userId, REPAIR_PERMISSION.work);
  if (technician && (ticket.technicianId === null || ticket.technicianId === op.userId)) return;
  throw outsideNotYours(op);
}

function storeJobNotFound(op: Pick<SignedOperation, 'entityId'>): DomainError {
  return refuse('storeJobNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { entityType: REPAIR_STORE_JOB_ENTITY, entityId: op.entityId },
  });
}

/** The job an op of the store that repairs it is about, as the store that sent it named both. */
async function jobSentHere(db: Db, op: SignedOperation, fromStoreId: string) {
  const job = await db
    .selectFrom('repairStoreJobs')
    .select(['takenTicketId', 'closedAt', 'ticketId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', fromStoreId)
    .where('toStoreId', '=', storeOf(op))
    .where('sentAt', 'is not', null)
    .executeTakeFirst();
  if (job === undefined) throw storeJobNotFound(op);
  return job;
}

/**
 * The phone just sent out goes to another of the business's shops: the servisan is this store's, its
 * phone is out, and no other store has it. Whoever may send the phone out records it.
 */
export const storeJobSentRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<Payload<typeof storeJobSentPayload>>(op);
  if (await idTaken(db, 'repairStoreJobs', op.entityId)) {
    throw alreadyRecorded('storeJobId', op.entityId);
  }
  // A store this side does not know yet is the server's to judge.
  const kind = await ctx.storeKind(payload.toStoreId);
  if (payload.toStoreId === storeOf(op) || (kind !== null && kind !== 'store')) {
    throw refuse('storeNotAShop', {
      code: 'VALIDATION_FAILED',
      details: { field: 'toStoreId', issue: 'takes no servisan' },
    });
  }
  if (await ctx.storeClosed(payload.toStoreId, ctx.receivedAt ?? op.timestamp)) {
    throw refuse('storeClosed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'toStoreId', issue: 'has closed' },
    });
  }
  const ticket = await loadTicket(db, { ...op, entityId: payload.ticketId });
  const out = { tenantId: op.tenantId, storeId: storeOf(op), ticketId: ticket.id };
  if (
    // Its own trip, recorded in the same step: when the server refused that one, another device's
    // trip has the phone, with someone else.
    ticket.outAt !== op.timestamp ||
    ticket.ticketNumber !== payload.ticketNumber ||
    // Before v2 it said nothing of a claim.
    (op.schemaVersion >= 2 && payload.claimOf !== ticket.claimOfTicketId) ||
    (await openStoreJob(db, out)) !== null
  ) {
    throw invalidTransition(ticket, op.type, 'notOutside', 'the phone is not on its way there');
  }
  await requireCounterOrHolder(op, ctx.holdsPermission, ticket);
};

/**
 * The other store takes the phone in, once, while the first has not taken it back. One that worked
 * offline while the phone came and went stands, flagged for an owner, so its bill reaches the first
 * store, unless the phone was back there before it says it took it in. Of a lost phone the time says
 * nothing: it turned up.
 */
export const storeJobTakenRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const { fromStoreId, ticketId } = payloadOf<Payload<typeof storeJobTakenPayload>>(op);
  const job = await jobSentHere(db, op, fromStoreId);
  if (job.takenTicketId !== null) throw alreadyRecorded('storeJobId', op.entityId);
  if (job.closedAt !== null) {
    const takenBack = refuse('storeJobTakenBack', { details: { entityId: op.entityId } });
    // Its time is the device's word, and a phone set back some days would make a closed job look
    // unheard of. So one that had pulled the close is refused: it sends its take-ins before it
    // pulls. The price is an honest one made in the seconds a long pull was running, entered again
    // as an ordinary servisan; one that never pulled the close stands, for an owner to look at.
    const mayBeTrue =
      (op.timestamp <= Number(job.closedAt) || (await sentPhoneLost(db, op, job.ticketId))) &&
      (await ctx.pulled?.([op.entityId])) !== true;
    if (!mayBeTrue) throw takenBack;
    await refuseUnlessUnheard(ctx, takenBack, [op.entityId]);
  }
  const at = { tenantId: op.tenantId, storeId: storeOf(op), ticketId };
  // The servisan opened for it in that same intake: never one of the store's own customers' put on
  // the first store's bill afterwards.
  const opened = await db
    .selectFrom('repairTickets')
    .select('id')
    .where('id', '=', ticketId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('createdBy', '=', op.userId)
    .where('createdAt', '=', op.timestamp)
    .executeTakeFirst();
  if (opened === undefined) throw notFound(REPAIR_TICKET_ENTITY, ticketId);
  if ((await storeJobHere(db, at)) !== null) throw alreadyRecorded('ticketId', ticketId);
};

/** Whether the store that sent a phone recorded it as lost (HP hilang), by the server's records. */
async function sentPhoneLost(
  db: Db,
  op: SignedOperation,
  ticketId: string | null,
): Promise<boolean> {
  const ticket = await db
    .selectFrom('repairTickets')
    .select('location')
    .where('id', '=', ticketId ?? '')
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  return ticket?.location === 'lost';
}

/** The other store gives the phone back: handed over, at what its servisan was charged. */
export const storeJobReturnedRule: Rule = async (op, { db }) => {
  const payload = payloadOf<Payload<typeof storeJobReturnedPayload>>(op);
  const { takenTicketId } = await jobSentHere(db, op, payload.fromStoreId);
  if (takenTicketId === null) throw storeJobNotFound(op);
  const ticket = await loadTicket(db, { ...op, entityId: takenTicketId });
  if (ticket.location !== 'returned') {
    throw invalidTransition(ticket, op.type, 'notReturned', 'the phone has not been handed over');
  }
  const bill = await ticketBilled(db, { ...op, entityId: takenTicketId });
  if (payload.price !== bill || payload.repaired !== (ticket.outcome === 'repaired')) {
    throw refuse('storeJobPrice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'price', issue: 'not what the servisan came to' },
    });
  }
};

/** The server alone says it, of a servisan whose phone is not handed over any more. */
export const storeJobWithdrawnRule: Rule = async (op, { db, bySystem }) => {
  const payload = payloadOf<Payload<typeof storeJobWithdrawnPayload>>(op);
  const { takenTicketId } = await jobSentHere(db, op, payload.fromStoreId);
  if (bySystem !== true || takenTicketId === null) throw storeJobNotFound(op);
  const ticket = await loadTicket(db, { ...op, entityId: takenTicketId });
  if (ticket.location === 'returned' || payload.lost !== (ticket.location === 'lost')) {
    throw invalidTransition(ticket, op.type, 'notReturned', 'its phone is not where this says');
  }
};

/** The first store has the phone again, or closed its servisan: said once, by whoever may do it. */
export const storeJobClosedRule: Rule = async (op, ctx) => {
  const { db, holdsPermission } = ctx;
  const { toStoreId } = payloadOf<Payload<typeof storeJobClosedPayload>>(op);
  const job = await db
    .selectFrom('repairStoreJobs')
    .select(['ticketId', 'closedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .where('toStoreId', '=', toStoreId)
    .executeTakeFirst();
  if (job === undefined || job.ticketId === null) throw storeJobNotFound(op);
  // Two devices recorded the phone back: the second return stands (`deviceCameBackRule`), and so
  // does this beside it.
  if (job.closedAt !== null && !(await isUnheard(ctx, [op.entityId]))) {
    throw alreadyRecorded('storeJobId', op.entityId);
  }
  const ticket = await loadTicket(db, { ...op, entityId: job.ticketId });
  if (ticket.outAt !== null && ticket.location === 'in_store') {
    throw invalidTransition(ticket, op.type, 'outside', 'the phone is still there');
  }
  for (const permission of [
    REPAIR_PERMISSION.intake,
    REPAIR_PERMISSION.work,
    REPAIR_PERMISSION.releaseDevice,
  ]) {
    if (await holdsPermission(op.userId, permission)) return;
  }
  throw outsideNotYours(op);
};

function outsideNotYours(op: Pick<SignedOperation, 'userId'>): DomainError {
  return refuse('outsideNotYours', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: REPAIR_PERMISSION.work },
    message: `user ${op.userId} is neither its technician nor the counter`,
  });
}

/** A limited role (a Manajer) never covers this: only an unlimited canceller, an owner. */
const OWNERS_ONLY = Number.MAX_SAFE_INTEGER;

/**
 * A change to a cancelled servisan dated as the cancel or before it would fold ahead of the cancel it
 * changes: only a phone that never saw the cancel, or one whose clock was set back, writes one.
 */
function requireSignedAfterCancel(
  ticket: TicketState,
  op: Pick<SignedOperation, 'type' | 'timestamp'>,
): void {
  if (ticket.cancelledAt !== null && op.timestamp <= ticket.cancelledAt) {
    throw invalidTransition(ticket, op.type, 'beforeCancel', 'it is dated before the cancel');
  }
}

/**
 * Buka lagi (owner decision 2026-12-08): an owner takes a cancel back while the phone is still in the
 * store, never handed over, and nothing was charged for the cancel. Owners only: a Manajer's cancel is
 * limited, and so is taking one back.
 */
export const ticketReopenedRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  requireStep(ticket, 'reopenCancelled', ticket, op.type);
  requireSignedAfterCancel(ticket, op);
  await requireWithinLimit(op, ctx, REPAIR_PERMISSION.cancel, OWNERS_ONLY, null);
  const charged = await documentTotal(
    ctx.db as unknown as Kysely<never>,
    storeOf(op),
    { kind: REPAIR_DOCUMENT_KIND, id: op.entityId },
    'charge_recorded',
  );
  if (charged > 0) {
    throw invalidTransition(ticket, op.type, 'feeBelowCharged', 'the cancel is already charged');
  }
};

/**
 * What a cancelled servisan costs, changed afterwards (owner decision), before or after pickup. A
 * fee below the store's counts against a limited role's (a manager's) cancel limit, as at cancel.
 */
export const cancelFeeChangedRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  requireStep(ticket, 'cancelFee', ticket, op.type);
  requireSignedAfterCancel(ticket, op);
  const { fee } = payloadOf<Payload<typeof cancelFeeChangedPayload>>(op);
  if (fee === (ticket.cancelFee ?? 0)) {
    throw refuse('nothingChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'fee', issue: 'the fee is already this' },
    });
  }
  // Only a lower fee lets the customer off more: raising it counts against no limit, so a Manajer
  // may put back what an owner's cancel left off.
  if (fee < (ticket.cancelFee ?? 0)) {
    const basis = await cancelBasis(ctx.db, op, ticket);
    const counted = cancelDrop(basis, fee, await discountsStanding(ctx.db, op));
    await requireWithinLimit(op, ctx, REPAIR_PERMISSION.cancel, counted);
  }
  // Once charged, the fee is what was charged: a lower bill is a cut off the charge (money's
  // charge_reduced, judged by its own limit), never a lower fee, so fee and ledger never part.
  const charged = await documentTotal(
    ctx.db as unknown as Kysely<never>,
    storeOf(op),
    { kind: REPAIR_DOCUMENT_KIND, id: op.entityId },
    'charge_recorded',
  );
  if (fee < charged) {
    throw invalidTransition(ticket, op.type, 'feeBelowCharged', 'the fee is already charged');
  }
  // After pickup the fee is charged in the same step, for the difference this phone saw. One that had
  // not heard of the pickup or of another fee would charge a wrong difference, or none, and the fee
  // would stand without its charge.
  if (
    ticket.location === 'returned' &&
    (await ctx.unheardFrom?.(
      [REPAIR_OP.cancelFeeChanged, REPAIR_OP.deviceReturned],
      [op.entityId],
    )) != null
  ) {
    throw invalidTransition(ticket, op.type, 'feeChangedElsewhere', 'changed on another device');
  }
};

/**
 * Taking a handover back (owner decision): only one that happened, and not once a warranty claim
 * was opened on it, since that claim already counts from this pickup.
 */
export const handoverReversedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const ticket = await loadTicket(db, op);
  // The server holds it to when it received the undo too, so a phone clock set back cannot stretch it.
  const at = Math.max(op.timestamp, ctx.receivedAt ?? op.timestamp);
  requireStep(ticket, 'undoHandover', { ...ticket, at, claimed: await hasClaim(db, op) }, op.type);
  // Like a cancel, a limited role (a Manajer) takes back only a handover of a bill within its
  // limit: what the customer was charged, less what was taken off it. It takes nothing off by
  // itself, so it counts in no day.
  await requireWithinLimit(op, ctx, REPAIR_PERMISSION.cancel, await ticketBilled(db, op), null);
};

/** Whether a warranty claim names this servisan: its pickup is then where that warranty counts from. */
async function hasClaim(db: Db, ref: TicketRef): Promise<boolean> {
  const claim = await db
    .selectFrom('repairTickets')
    .select('id')
    .where('claimOfTicketId', '=', ref.entityId)
    .where('tenantId', '=', ref.tenantId)
    .where('storeId', '=', storeOf(ref))
    .executeTakeFirst();
  return claim !== undefined;
}

/**
 * Refuses a servisan's step an approval asks for that cannot be taken at `at`, as the step's own
 * rule does (limits aside: whoever approves is judged by theirs then).
 */
export async function requireTicketStepAt(
  db: Db,
  ref: TicketRef,
  step: 'cancel' | 'cancelFee' | 'undoHandover',
  at: number,
): Promise<void> {
  const ticket = await loadTicket(db, ref);
  switch (step) {
    case 'cancel':
      requireStep(ticket, 'cancel', ticket, REPAIR_OP.ticketCancelled);
      return;
    case 'cancelFee':
      requireStep(ticket, 'cancelFee', ticket, REPAIR_OP.cancelFeeChanged);
      requireSignedAfterCancel(ticket, { type: REPAIR_OP.cancelFeeChanged, timestamp: at });
      return;
    case 'undoHandover':
      requireStep(
        ticket,
        'undoHandover',
        { ...ticket, at, claimed: await hasClaim(db, ref) },
        REPAIR_OP.handoverReversed,
      );
  }
}

/**
 * Refuses a discount asked for that approving could not record, as the price change's own rule
 * would, or that was already approved and only waits for the customer's answer.
 */
export async function requireDiscountAskable(
  db: Db,
  ref: TicketRef,
  asked: Pick<Payload<typeof quoteChangedPayload>, 'kind' | 'description' | 'amount'>,
): Promise<void> {
  const ticket = await loadTicket(db, ref);
  requireStep(ticket, 'price', ticket, REPAIR_OP.quoteChanged);
  const waiting = await db
    .selectFrom('repairQuoteLines')
    .select('id')
    .where('ticketId', '=', ref.entityId)
    .where('storeId', '=', storeOf(ref))
    .where('status', '=', 'proposed')
    .where('kind', '=', asked.kind)
    .where('description', '=', asked.description)
    .where('amount', '=', asked.amount)
    .execute();
  for (const line of waiting) {
    if (await approvedDiscountLine(db, ref, { ...asked, lineId: line.id })) {
      throw invalidTransition(
        ticket,
        REPAIR_OP.quoteChanged,
        'discountWaitsCustomer',
        `the approved discount ${line.id} waits for the customer`,
      );
    }
  }
  checkTotal(ticket.quoteTotal, asked.amount);
  await requireNotBelowCharged(db, ref, ticket, asked.amount, REPAIR_OP.quoteChanged);
}

/**
 * Whether the waiting line is one an approved request put there, for this very discount: approving
 * writes its line under the request's id. A discount an owner only suggested has no such request.
 */
async function approvedDiscountLine(
  db: Db,
  ref: TicketRef,
  line: Pick<Payload<typeof quoteChangedPayload>, 'lineId' | 'kind' | 'description' | 'amount'>,
): Promise<boolean> {
  const approved = (await approvedInput(db as unknown as Kysely<never>, {
    tenantId: ref.tenantId,
    storeId: storeOf(ref),
    kind: REPAIR_APPROVAL_KIND.discount,
    targetId: ref.entityId,
    requestId: line.lineId,
  })) as Partial<typeof line> | null;
  return (
    approved !== null &&
    approved.kind === line.kind &&
    approved.description === line.description &&
    approved.amount === line.amount
  );
}

/**
 * The status and technician changes Batalkan takes back, each with the permission it was made
 * under: taking one back needs that permission still, so it never lets anyone do what they may not.
 */
export const UNDOABLE_CHANGES: Readonly<Record<string, string>> = {
  [REPAIR_OP.ticketClaimed]: REPAIR_PERMISSION.work,
  [REPAIR_OP.technicianAssigned]: REPAIR_PERMISSION.assign,
  [REPAIR_OP.workPhotosAdded]: REPAIR_PERMISSION.work,
  [REPAIR_OP.workStarted]: REPAIR_PERMISSION.work,
  [REPAIR_OP.workPaused]: REPAIR_PERMISSION.work,
  [REPAIR_OP.markedRepaired]: REPAIR_PERMISSION.work,
};

/**
 * Batalkan takes back the person's own last change on a servisan (one command's ops): only theirs,
 * only status and technician changes, only while nothing else has happened to the servisan since,
 * and only right after it. Judged against the server's record, so a phone that missed a colleague's
 * change in between is refused rather than undoing over it.
 */
export const changeRevertedRule: Rule = async (op, { db, holdsPermission }) => {
  const { undoes } = payloadOf<Payload<typeof changeRevertedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'undo', ticket, op.type);
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'kind', 'actorId', 'at'])
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .orderBy('at')
    .orderBy('id')
    .execute();
  const taken = new Set(undoes);
  const targets = events.filter((event) => taken.has(event.id));
  if (targets.length !== taken.size) {
    throw invalidTransition(ticket, op.type, 'undoChangedSince', 'a change to undo is not here');
  }
  // Nothing else since the first of them: the slip is still the servisan's latest change.
  const first = events.findIndex((event) => taken.has(event.id));
  if (events.slice(first).some((event) => !taken.has(event.id))) {
    throw invalidTransition(ticket, op.type, 'undoChangedSince', 'the servisan changed since');
  }
  if (targets.some((event) => event.actorId !== op.userId)) {
    throw invalidTransition(ticket, op.type, 'undoNotYours', 'someone else made the change');
  }
  const latestAt = Math.max(...targets.map((event) => Number(event.at)));
  // A clock set back would date the undo before its change and fold it first, undoing nothing.
  if (op.timestamp <= latestAt) {
    throw invalidTransition(
      ticket,
      op.type,
      'undoChangedSince',
      'the undo is dated before the change',
    );
  }
  if (op.timestamp - latestAt > REPAIR_UNDO_GRACE_MS) {
    throw invalidTransition(ticket, op.type, 'undoExpired', 'the change was too long ago');
  }
  for (const event of targets) {
    const permission = UNDOABLE_CHANGES[event.kind];
    if (permission === undefined || !(await holdsPermission(op.userId, permission))) {
      throw invalidTransition(ticket, op.type, 'undoChangedSince', `${event.kind} is not undone`);
    }
  }
  if (targets.every((event) => event.kind === REPAIR_OP.workPhotosAdded)) {
    throw invalidTransition(ticket, op.type, 'undoChangedSince', 'only photos to undo');
  }
};

/**
 * Intake's record is corrected only while the phone is in the store: after pickup the slip the
 * customer signed is the record. A claim is for the phone its servisan repaired, so its brand,
 * model and IMEI stay as they are. A correction says what changed; moving the servisan to another
 * customer is a correction too, and like the rest it ends at pickup.
 */
export const ticketDetailsCorrectedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'correct', ticket, op.type);
  const payload = payloadOf<Payload<typeof ticketDetailsCorrectedPayload>>(op);
  if (Object.keys(payload).every((field) => field === 'reason')) {
    throw refuse('nothingChanged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'device', issue: 'nothing to correct' },
    });
  }
  // After a handover (since taken back) the slip the customer signed names them and that phone.
  const handedOver = ticket.returnedAt !== null;
  if (handedOver && (payload.customer !== undefined || payload.customerId !== undefined)) {
    throw invalidTransition(ticket, op.type, 'handedOverBefore', 'it was handed over before');
  }
  if (payload.customerId !== undefined) {
    // The history's "now" must be the customer the servisan moves to.
    const target = await db
      .selectFrom('repairCustomers')
      .select(['name', 'phone'])
      .where('id', '=', payload.customerId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirst();
    if (target === undefined) throw notFound(REPAIR_CUSTOMER_ENTITY, payload.customerId);
    if (
      payload.customer === undefined ||
      payload.customer.name !== target.name ||
      payload.customer.phone !== target.phone
    ) {
      throw refuse('customerMismatch', {
        code: 'VALIDATION_FAILED',
        details: { field: 'customer', issue: 'not the customer it moves to' },
      });
    }
    // Its "before" is the servisan's own customer, as their record reads: a move never hides whose
    // servisan it was. Another device may have moved it or renamed them since this one heard.
    const { customerOf, customerWas } = payload;
    if (customerOf !== undefined) {
      const from = refuse('customerMismatch', {
        code: 'VALIDATION_FAILED',
        details: { field: 'customerOf', issue: 'not the customer it moves from' },
      });
      if (customerOf !== ticket.customerId) await refuseUnlessUnheard(ctx, from, [op.entityId]);
      if (!(await customerExists(db, op, customerOf))) {
        throw notFound(REPAIR_CUSTOMER_ENTITY, customerOf);
      }
      // A servisan of joined records reads as the one kept (`customerContact`).
      const records = [...(await customerRecords(db, storeOf(op))).all(customerOf)];
      const read = await db
        .selectFrom('repairCustomers')
        .select(['name', 'phone'])
        .where('storeId', '=', storeOf(op))
        .where('id', 'in', records)
        .execute();
      if (
        !read.some((row) => row.name === customerWas?.name) ||
        !read.some((row) => row.phone === customerWas?.phone)
      ) {
        await refuseUnlessUnheard(ctx, from, records);
      }
    }
  } else if (payload.customer !== undefined) {
    // Without a move their own customer is renamed in place, under the same rule as a rename: the
    // one named, whoever the servisan has moved to on another device meanwhile.
    const customerId = payload.customerOf ?? ticket.customerId;
    if (!(await customerExists(db, op, customerId))) {
      throw notFound(REPAIR_CUSTOMER_ENTITY, customerId);
    }
    await requireRenamable(db, op, customerId);
  }
  const lockedPhone = ticket.claimOfTicketId !== null || handedOver;
  if (lockedPhone && payload.device !== undefined) {
    const row = await db
      .selectFrom('repairTickets')
      .select(['deviceBrand', 'deviceModel', 'deviceImei'])
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', storeOf(op))
      .executeTakeFirstOrThrow();
    if (
      row.deviceBrand !== payload.device.brand ||
      row.deviceModel !== payload.device.model ||
      row.deviceImei !== payload.device.imei
    ) {
      throw refuse(handedOver ? 'handedOverBefore' : 'claimSamePhone', {
        code: 'VALIDATION_FAILED',
        details: { field: 'device', issue: 'the phone is the one on the signed slip' },
      });
    }
  }
};

function ownershipVideoNeeded(): DomainError {
  return refuse('ownershipVideoNeeded', {
    code: 'VALIDATION_FAILED',
    details: { field: 'ownershipVideo', issue: 'a repair type needs the ownership video' },
  });
}

/** Every accessory left at intake is on the checklist, and whatever is not ticked has a note. */
async function requireHandoverChecks(db: Db, op: SignedOperation): Promise<void> {
  const { checklist, note } = payloadOf<Payload<typeof deviceReturnedPayload>>(op);
  const row = await db
    .selectFrom('repairTickets')
    .select('peripheralsJson')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirstOrThrow();
  const accessories = (JSON.parse(row.peripheralsJson) as unknown[]).map(recordedOption);
  const problem = handoverProblem(checklist, accessories, note);
  if (problem !== null) {
    throw refuse(problem, {
      code: 'VALIDATION_FAILED',
      details: { field: problem === 'handoverAccessories' ? 'checklist' : 'note' },
    });
  }
}

/**
 * The phone leaves only once the servisan is charged what it costs and nothing is left to pay,
 * unless an owner lets it go as a debt, or it fits the customer's bon limit. The charge and payments are the ops just before this one
 * (`returnDeviceHandler`), and the server judges each on its own: a refused charge or payment
 * leaves a balance, so this is refused too.
 */
async function requirePaid(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  ticket: TicketState,
): Promise<void> {
  const unpaidReason =
    payloadOf<Partial<Payload<typeof deviceReturnedPayload>>>(op).unpaidReason ?? null;
  const { owed, balance, expected, charged } = await ticketLedger(ctx.db, op);
  if (!owed && balance <= 0) return;
  // Paid before the counter handed back what was over: a payment cancelled on another phone, unheard,
  // leaves the customer owing what went back (money `refundPaidRule`), and the phone is gone. Never
  // more than was cancelled: any other refund leaves a debt.
  if (!owed && balance <= (await handedBackWith(ctx.db, op))) {
    const cancelled = await cancelledUnheard(
      ctx.db as unknown as Kysely<MoneyDatabase>,
      ctx,
      storeOf(op),
      {
        kind: REPAIR_DOCUMENT_KIND,
        id: op.entityId,
      },
    );
    if (balance <= cancelled.amount) return;
  }
  // A cancel that crossed an offline paid handover refuses its charge, not the money or the phone:
  // paid at least the fee, it leaves, and Kas shows the rest as owed back.
  if (ticket.outcome === 'cancelled' && balance + expected - charged <= 0) return;
  if (unpaidReason === null) {
    throw refuse('notPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'payments', issue: 'the servisan is not paid in full' },
    });
  }
  // An owner's approved "Bayar nanti" lets anyone at the counter leave a debt up to its amount.
  // Only one approved for the servisan as it stands now (`ticketApprovalBasis`).
  const permit = await approvedPermit(ctx.db as unknown as Kysely<never>, {
    tenantId: op.tenantId,
    storeId: storeOf(op),
    kind: REPAIR_APPROVAL_KIND.payLater,
    targetId: op.entityId,
    basis: (await ticketApprovalBasis(ctx.db, op)) ?? '',
  });
  // Another of the business's stores pays what it owes later without an owner's word each time: the
  // debt stays on this servisan, and that store sees the same amount to pay.
  const between = await storeJobHere(ctx.db, {
    tenantId: op.tenantId,
    storeId: storeOf(op),
    ticketId: op.entityId,
  });
  // A customer with a bon limit takes it home on bon up to that limit, as goods in Jual. What they
  // already owe is not judged here either (sales/rules.ts, `requireBonAllowed`): two devices offline
  // may each stay within it, and Perlu dicek lists who is over it with everything added up.
  const permitted =
    between !== null ||
    (permit !== null && permit >= balance) ||
    balance <= (await customerBonLimit(op, ctx, ctx.db as never, ticket.customerId));
  if (!permitted && !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.extendCredit))) {
    throw refuse('unpaidOwnerOnly', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.extendCredit },
    });
  }
  // A debt is what the customer owes, so the full price is on the books first.
  if (owed) {
    throw refuse('notPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'charge', issue: 'the servisan is not charged' },
    });
  }
  if (permitted) return;
  // A limited role (a manager) lets a phone go only for a debt within its store's limit.
  await requireWithinLimit(op, ctx, MONEY_PERMISSION.extendCredit, balance);
}

/** What the handover itself gave back to the customer: one command's records share their time. */
async function handedBackWith(db: Db, op: SignedOperation): Promise<number> {
  const row = await (db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('amount'), eb.lit(0)).as('sum'))
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', 'refund_paid')
    .where('documentKind', '=', REPAIR_DOCUMENT_KIND)
    .where('documentId', '=', op.entityId)
    .where('createdBy', '=', op.userId)
    .where('createdAt', '=', op.timestamp)
    .executeTakeFirstOrThrow();
  return Number(row.sum);
}

/** Whether the servisan is charged less than it costs, and what is left to pay on what it is. */
async function ticketLedger(db: Db, ref: TicketRef) {
  const lookup = { tenantId: ref.tenantId, storeId: storeOf(ref), documentId: ref.entityId };
  const ledger = db as unknown as Kysely<never>;
  const expected = await repairMoneyDocument.charge(ledger, lookup);
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ref.entityId };
  const charged = await documentTotal(ledger, lookup.storeId, document, 'charge_recorded');
  const balance = await documentBalance(ledger, lookup.storeId, document);
  return {
    expected: expected?.amount ?? 0,
    charged,
    owed: (expected?.amount ?? 0) > charged,
    balance,
  };
}

/**
 * What the customer would owe if the phone left now unpaid: its price or fee, less what they paid.
 * Null unless it is ready to collect (repaired or cancelled, still in the store).
 */
export async function handoverDebt(db: Db, ref: TicketRef): Promise<number | null> {
  const ticket = await findTicket(db, ref);
  if (ticket === undefined || !readyToCollect(ticket)) return null;
  const { expected, charged, balance } = await ticketLedger(db, ref);
  return Math.max(0, Math.max(0, expected - charged) + balance);
}

/**
 * What a repaired servisan at Rp 0 would cost by the price list now (its repairs on its phone): what
 * an owner gives away by letting it go free ("Serah terima gratis"). Null when it is not such a
 * servisan in the store.
 */
export async function freeHandoverListPrice(db: Db, ref: TicketRef): Promise<number | null> {
  const ticket = await findTicket(db, ref);
  if (ticket === undefined || ticket.location !== 'in_store' || !freeHandoverNeedsOwner(ticket)) {
    return null;
  }
  const { device, types } = await listedRepairs(db, ref);
  if (types.length === 0) return 0;
  const rows = await pricesForModels({ db, tenantId: ref.tenantId, storeId: storeOf(ref) }, [
    device,
  ]);
  return types.reduce((sum, type) => sum + (floorRow(rows, type)?.amount ?? 0), 0);
}

/** The phone and repairs of a servisan, as the price list is read for them. */
async function listedRepairs(db: Db, ref: TicketRef) {
  const row = await db
    .selectFrom('repairTickets')
    .select(['deviceBrand', 'deviceModel', 'repairTypesJson'])
    .where('id', '=', ref.entityId)
    .where('tenantId', '=', ref.tenantId)
    .where('storeId', '=', storeOf(ref))
    .executeTakeFirstOrThrow();
  return {
    device: { brand: row.deviceBrand, model: row.deviceModel },
    types: JSON.parse(row.repairTypesJson) as RecordedRepairType[],
  };
}

/** One franchise list, written to the tenant's single options record and meeting the list rules. */
export const intakeOptionsChangedRule: Rule = (op) => {
  const { list, items } = payloadOf<z.output<typeof intakeOptionsChangedPayload>>(op);
  const problems = intakeListProblems(list, items);
  if (op.entityId !== op.tenantId || problems.length > 0) {
    return Promise.reject(
      refuse('invalidOptions', {
        code: 'VALIDATION_FAILED',
        details: { field: 'items', issue: problems.join(', ') || 'entity is not the tenant' },
      }),
    );
  }
  return Promise.resolve();
};

/**
 * A price row names a repair type the owner's list has had: the price list follows that list, and a
 * row priced for a type no version ever offered would never be quoted. Any version counts, as a
 * type the owner renamed or took off may still be on an offline device's list.
 */
export const priceSavedRule: Rule = async (op, { db }) => {
  const { repairType, grade } = payloadOf<{ repairType: string; grade: string | null }>(op);
  const { lists } = await readIntakeOptionSettings(db, op.tenantId, null);
  const versions = await listVersions(db, op, 'repairTypes', lists.repairTypes);
  if (!versions.some((items) => items.some((item) => item.id === repairType))) {
    throw refuse('priceRepairType', {
      code: 'VALIDATION_FAILED',
      details: { field: 'repairType', issue: `${repairType} was never a repair type` },
    });
  }
  if (grade === null) return;
  const grades = await listVersions(db, op, 'grades', lists.grades);
  if (!grades.some((items) => items.some((item) => item.id === grade))) {
    throw refuse('priceGrade', {
      code: 'VALIDATION_FAILED',
      details: { field: 'grade', issue: `${grade} was never a part grade` },
    });
  }
};

/** Whether the price list holds this row, removed or not. */
async function priceExists(db: Db, tenantId: string, priceId: string, active: boolean) {
  let query = db
    .selectFrom('repairPrices')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('id', '=', priceId);
  if (active) query = query.where('removed', '=', 0);
  return (await query.executeTakeFirst()) !== undefined;
}

function priceNotFound(priceId: string): DomainError {
  return refuse('priceNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { entityType: REPAIR_PRICE_ENTITY, entityId: priceId },
  });
}

/** Only a row on the list can come off it. */
export const priceRemovedRule: Rule = async (op, { db }) => {
  if (!(await priceExists(db, op.tenantId, op.entityId, true))) throw priceNotFound(op.entityId);
};

/**
 * A store sets prices for itself only, and only for rows the list has (a row since removed still
 * counts: the store may have priced it before it heard of the removal).
 */
export const storePricesSetRule: Rule = async (op, ctx) => {
  await ownStoreSettingRule(op, ctx);
  const { prices } = payloadOf<{ prices: readonly { priceId: string }[] }>(op);
  for (const { priceId } of prices) {
    if (!(await priceExists(ctx.db, op.tenantId, priceId, false))) throw priceNotFound(priceId);
  }
};

/** The business's margin is one record, named by the business itself. */
export const priceMarginSetRule: Rule = (op) =>
  op.entityId === op.tenantId
    ? Promise.resolve()
    : Promise.reject(
        refuse('notThisStore', {
          code: 'PERMISSION_DENIED',
          details: { reason: 'restriction_violated', entityId: op.entityId },
        }),
      );

/** A price is kept only on a row the list has. */
export const priceCostKeptRule: Rule = async (op, { db }) => {
  if (!(await priceExists(db, op.tenantId, op.entityId, true))) throw priceNotFound(op.entityId);
};

/**
 * The owner names the part a row's margin watches: a row on the list, and a part of the business
 * still on its list (or none, to learn the part from servisan again).
 */
export const pricePartSetRule: Rule = async (op, { db }) => {
  if (!(await priceExists(db, op.tenantId, op.entityId, true))) throw priceNotFound(op.entityId);
  const { itemId } = payloadOf<{ itemId: string | null }>(op);
  if (itemId === null) return;
  const item = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', itemId)
    .where('archived', '=', 0)
    .executeTakeFirst();
  if (item === undefined) {
    throw refuse('pricePartNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
    });
  }
};

/** A store changes only its own settings: the record it writes is the op's own store. */
export const ownStoreSettingRule: Rule = (op) =>
  op.storeId !== null && op.entityId === op.storeId
    ? Promise.resolve()
    : Promise.reject(
        refuse('notThisStore', {
          code: 'PERMISSION_DENIED',
          details: { reason: 'restriction_violated', entityId: op.entityId },
        }),
      );

/**
 * A down payment taken at intake or later: once per ticket, while the servisan is open (in the
 * store and not cancelled), and no more than the price. Changing a recorded amount is an owner's correction, since a lower figure is
 * how cash would go missing.
 */
export const downPaymentReceivedRule: Rule = async (op, { db }) => {
  const { amount } = payloadOf<Payload<typeof downPaymentReceivedPayload>>(op);
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'downPayment', ticket, op.type);
  const row = await db
    .selectFrom('repairTickets')
    .select('downPayment')
    .where('id', '=', ticket.id)
    .executeTakeFirst();
  if (row?.downPayment !== null && row?.downPayment !== undefined) {
    throw invalidTransition(ticket, op.type, 'downPaymentRecorded', 'a down payment is recorded');
  }
  checkDownPayment(amount, ticket.quoteTotal);
};

/**
 * An owner's correction, at any time, of a ticket in this store (older devices; newer ones void
 * and re-record the payment in the ledger, which the refund limit counts). Lowering it is an
 * owner's alone: nothing counts it with the servisan's other price drops, and no phone that knows
 * limited roles (managers) writes it, so no limit covers it.
 */
export const downPaymentCorrectedRule: Rule = async (op, ctx) => {
  const ticket = await loadTicket(ctx.db, op);
  requireStep(ticket, 'correctDownPayment', ticket, op.type);
  const { amount } = payloadOf<Payload<typeof downPaymentCorrectedPayload>>(op);
  const row = await ctx.db
    .selectFrom('repairTickets')
    .select('downPayment')
    .where('id', '=', ticket.id)
    .executeTakeFirst();
  const drop = Number(row?.downPayment ?? 0) - amount;
  const judged = drop > 0 ? Number.MAX_SAFE_INTEGER : drop;
  await requireWithinLimit(op, ctx, REPAIR_PERMISSION.correctDownPayment, judged);
};

/**
 * Any slip of a ticket in this store. The handover slip is the customer's bill and receipt, so it
 * exists only once the phone is ready to collect or gone.
 */
export const slipPrintedRule: Rule = async (op, { db }) => {
  const { slip } = payloadOf<Payload<typeof slipPrintedPayload>>(op);
  const ticket = await loadTicket(db, op);
  if (slip === 'handover') requireStep(ticket, 'handoverSlip', ticket, op.type);
};

/** Any servisan of this store, at any stage: a part may be found wrong after the handover too. */
export const partGradesCheckedRule: Rule = async (op, { db }) => {
  await loadTicket(db, op);
};

/**
 * One status link per servisan, made with it: a second would leave a printed link dead. Its code
 * must be the one its nonce gives this servisan, so a code copied off another store's slip is
 * refused.
 */
export const statusLinkMadeRule: Rule = async (op, { db, sha256 }) => {
  const { code, nonce } = payloadOf<z.infer<typeof statusLinkMadePayload>>(op);
  const owner = { tenantId: op.tenantId, storeId: storeOf(op), ticketId: op.entityId };
  if (code !== statusCodeFor(owner, nonce, sha256)) {
    throw refuse('statusLinkMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'code', issue: 'does not match its nonce' },
      message: `status link of ${op.entityId} does not match its nonce`,
    });
  }
  await loadTicket(db, op);
  const row = await db
    .selectFrom('repairTickets')
    .select('statusCode')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if ((row?.statusCode ?? null) !== null) {
    throw alreadyRecorded('statusLink', op.entityId);
  }
};

/** Servisan read per statement when a check's phones are looked up. */
const CHECK_LOOKUP_PAGE = 200;

/**
 * A check names each phone once, at least one of them, and only this store's servisan. Whether a
 * phone is still in the store is not judged: a handover another phone recorded offline may reach
 * the server first, and the check of the shelf stays true of the moment it was made.
 */
export const phonesCheckedRule: Rule = async (op, { db }) => {
  const { found, missing } = payloadOf<z.infer<typeof phonesCheckedPayload>>(op);
  const ids = [...found, ...missing];
  if (ids.length === 0) {
    throw refuse('checkEmpty', {
      code: 'VALIDATION_FAILED',
      details: { field: 'found', issue: 'names no phone' },
    });
  }
  const unique = new Set(ids);
  if (unique.size !== ids.length) {
    throw refuse('checkTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'found', issue: 'names a phone twice' },
    });
  }
  const taken = await db
    .selectFrom('repairPhoneChecks')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('check', op.entityId);
  const known = new Set<string>();
  for (let at = 0; at < ids.length; at += CHECK_LOOKUP_PAGE) {
    const rows = await db
      .selectFrom('repairTickets')
      .select('id')
      .where('id', 'in', ids.slice(at, at + CHECK_LOOKUP_PAGE))
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', storeOf(op))
      .execute();
    for (const row of rows) known.add(row.id);
  }
  const unknown = ids.find((id) => !known.has(id));
  if (unknown !== undefined) throw notFound(REPAIR_TICKET_ENTITY, unknown);
};

/** A phone without a slip is noted once: a second note of the same id changes nothing. */
export const unlistedPhoneFoundRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('repairUnlistedPhones')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('unlistedPhone', op.entityId);
};

/**
 * A pickup reminder is for a phone waiting in the store to be collected: repaired, or cancelled
 * and to be taken back.
 */
export const pickupRemindedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'remindPickup', ticket, op.type);
};

/**
 * A follow-up after pickup (the warranty ends soon, or how the phone is doing): a phone that went
 * home repaired, not a warranty claim, and each kind once per servisan.
 */
export const followUpSentRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'followUp', ticket, op.type);
  const sent = await db
    .selectFrom('repairTicketEvents')
    .select('id')
    .where('ticketId', '=', op.entityId)
    .where('storeId', '=', storeOf(op))
    .where('kind', '=', op.type)
    .executeTakeFirst();
  if (sent !== undefined) {
    throw invalidTransition(ticket, op.type, 'followUpAlreadySent', 'already followed up');
  }
};

/**
 * A review is asked for a phone that went home repaired, and once per customer: a customer asked
 * on any of their servisan in this store is not asked again.
 */
export const reviewAskedRule: Rule = async (op, { db }) => {
  const ticket = await loadTicket(db, op);
  requireStep(ticket, 'askReview', ticket, op.type);
  const asked = await db
    .selectFrom('repairTicketEvents as a')
    .innerJoin('repairTickets as o', 'o.id', 'a.ticketId')
    .select('a.id')
    .where(sameCustomerSql('o.customerId', sql.val(ticket.customerId)))
    .where('o.storeId', '=', storeOf(op))
    .where('a.kind', '=', REPAIR_OP.reviewAsked)
    .executeTakeFirst();
  if (asked !== undefined) {
    throw invalidTransition(ticket, op.type, 'reviewAlreadyAsked', 'customer already asked');
  }
};
