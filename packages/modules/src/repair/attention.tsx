// Perlu dicek: what waits on an owner or Manajer across the store's places, read in one go. The
// requests they may answer come first, one row each, then the servisans holding a part in another
// Kualitas than agreed; then the cash records and stock counts the server flagged; the rest are
// counts that open the list where they are worked off (phones a check did not find, phones not
// collected, stock below zero, orders partly in, transfers the sending owner must settle, a stock
// opname waiting on this approver). Every part is read only for whoever may act on it, so nobody is
// shown a number they cannot act on.
import { useMemo, useState } from 'react';

import { normalizeText } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';
import { damageText } from './shop-damage.js';
import { STORE_UTC_OFFSET_MS, storeDayBounds, storeDayStart as startOfDay } from '@bolusi/schemas';
import {
  formatDay,
  formatDayInText,
  formatMoney,
  formatShortDate,
  formatTime,
  keepCodeWhole,
  keepNumbersWhole,
  t,
  translateErrorCode,
} from '@bolusi/i18n';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { approvalKindKey, ta } from '../approvals/i18n.js';
import {
  cashOutCategoryName,
  describeRepairApproval,
  type CashOutPlaces,
} from './approval-copy.js';
import { describePayApproval, isOwnDayApproval, type KasbonAsked } from '../pay/approval-copy.js';
import { departedOf, kasbonWith, salaryNow } from '../pay/forms.js';
import { tpay } from '../pay/i18n.js';
import { repairApprovalKinds } from './approval-kinds.js';
import { type ApprovalDescription, type RoomOf, approvalBeyondLimit } from '../approvals/copy.js';
import {
  accountLabel,
  CASH_MOVE_LABEL,
  dayStart as storeDayStart,
  differenceToSettle,
  isOpeningMoney,
  drawerSourceLine,
  recordsCosts,
  seesExpected,
} from '../money/kas.js';
import type { OutsideJobMoney } from './outside-jobs.js';
import { wrongGradeLines, wrongPartText } from './part-grade-notice.js';
import type { ApprovalRow } from '../approvals/queries.js';
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_PERMISSION,
  type RusakCause,
} from '../inventory/constants.js';
import { ITEM_RECORD_KIND, TRANSFER_RECORD_KIND } from '../inventory/everywhere.js';
import { SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { useRecordPress, type NamedRecordRef } from '../screen-kit/record-links.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import { ti } from '../inventory/i18n.js';
import { rusakCauseLabel } from '../inventory/labels.js';
import { claimReasonLabel, historyEntry, statusLabel, unrepairableReasonLabel } from './labels.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import { readIntoRusak, type IntoRusak } from '../inventory/into-rusak.js';
import { readFlaggedCounts, type FlaggedCount } from '../inventory/lowered-counts.js';
import { readOverDeliveries, type OverDelivery } from '../purchasing/over-orders.js';
import { readOftenFaulty, type OftenFaulty } from '../inventory/often-faulty.js';
import { readOddCosts, type OddCost } from '../purchasing/odd-costs.js';
import { readIncompleteDeliveries, type IncompleteDeliveryRow } from '../purchasing/incomplete.js';
import { readRepricedDeliveries, type RepricedDelivery } from '../purchasing/repriced.js';
import {
  readCountChanges,
  readCountsShrunk,
  readPaidTwice,
  readRecurringTwice,
  type CountChange,
  type PaidTwiceChange,
  type RecurringTwiceChange,
} from '../money/count-changes.js';
import type { MoneyEntryRow } from '../money/queries.js';
import { readFarClocks, type FarClock } from '../pay/attendance-flags.js';
import { readOverpaidCommission, type OverpaidCommission } from '../pay/commission-flags.js';
import {
  readStandingPay,
  type AdvanceStands,
  type ExtraStands,
  type PayoutStands,
  type StandingPay,
} from '../pay/stands-flags.js';
import { readOverpaidKasbon, type OverpaidKasbon } from '../pay/kasbon-flags.js';
import { PAY_APPROVAL_KIND, PAY_PERMISSION } from '../pay/constants.js';
import type { ThrToPayRow } from '../pay/queries.js';
import { monthText, thrFacts, thrNotice } from '../pay/statement-view.js';
import { readArrivedLate, type ArrivedLate } from './arrived-late-flags.js';
import { readDayLimitPassed, type DayLimitPassed } from './day-limit-flags.js';
import { readQuotesSoldTwice, type QuoteSoldTwice } from './quote-sold-twice-flags.js';
import { readFlaggedTransfers, type FlaggedTransfer } from '../inventory/transfers/flags.js';
import { clockFarCopy, timeOffWhy } from '../pay/attendance-view.js';
import {
  CASH_ACCOUNT,
  MONEY_APPROVAL_KIND,
  MONEY_CONFLICT_KEY,
  MONEY_PERMISSION,
  NOTA_OLD_DAYS,
} from '../money/constants.js';
import { waitsOnApprover } from '../inventory/opname/view.js';
import { transferLate } from '../inventory/transfers/tracking-view.js';
import type { TakenFieldValueRow } from '../inventory/queries.js';
import { opensPurchasing } from '../purchasing/constants.js';
import { useFaultCounts } from '../purchasing/often-faulty.js';
import { readClaimReminders, type ClaimReminders } from '../purchasing/claims/attention.js';
import { claimChip, type ClaimGroup } from '../purchasing/claims/claim-list.js';
import type { ReturnRow } from '../purchasing/returns/queries.js';
import { tp } from '../purchasing/i18n.js';
import type { OrderRow } from '../purchasing/queries.js';
import {
  APPROVALS_VIEW_MAX,
  boardFilter,
  lateBefore,
  flagsMissing,
  flagsUncollected,
  photoThumbnailRef,
  readerAbilities,
  ticketStatus,
  uncollectedBefore,
} from './flows.js';
import {
  readAccessoryRemovals,
  readHandoverPhotoFlags,
  readBelowList,
  readCancelFeesLow,
  readNoRepairType,
  readTwoDeviceChanges,
  readClaimPartsMissing,
  readPartsAfterCancel,
  readTakenBackStoreJobs,
  readUnrepairable,
  readShopDamage,
  type ClaimPartMissing,
  type AccessoryRemoval,
  type TakenBackStoreJob,
  type BelowListTicket,
  type CancelFeeLow,
  type HandoverPhotoFlag,
  type NoRepairTypeTicket,
  type TwoDeviceChange,
  type PartAfterCancel,
  type UnrepairableFlag,
  type ShopDamageFlag,
} from './below-list-flags.js';
import { marginDetail, marginPart, readMarginFlags, type MarginFlag } from './price-margins.js';
import { tn, type RepairKey } from './i18n.js';
import {
  GRADE_FIELD_LABEL,
  agreedTypes,
  gradeCheckSince,
  wrongGradeParts,
  type WrongGradePart,
} from './part-grade-check.js';
import type { RecordedRepairType } from './intake-options.js';
import { TICKET_GRADES_MAX, type TicketSummaryRow } from './queries.js';
import {
  useActionRunner,
  useBulkRunner,
  useDoneNote,
  useLiveQuery,
  type ActionRunner,
  type BulkRunner,
  type LiveSource,
  type ThumbnailRef,
} from '../screen-kit/index.js';
import { tm } from '../money/i18n.js';
import { readHandovers } from '../money/handovers.js';
import { isLate, recurringDueCopy } from '../money/recurring-forms.js';
import type { RecurringDue } from '../money/recurring.js';
import type { QueryState } from '../screen-kit/query-state.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

/**
 * The approval requests a screen shows: a servisan's (`targetId`), or the ones waiting on this
 * user. None for someone without approvals, so their board and servisan still read.
 */
export async function readApprovals(
  runtime: RepairRuntime,
  now: number,
  targetId?: string,
): Promise<readonly ApprovalRow[]> {
  if (!runtime.approvals.hasPermission(APPROVAL_PERMISSION.use)) return [];
  const input = targetId === undefined ? { now } : { now, targetId };
  return (await runtime.approvals.query('approvalRequests', input)).rows;
}

const NO_SOURCE: LiveSource = { subscribe: () => () => undefined };

/** Those this person may allow. One above their limit waits for an owner: they may only refuse it. */
export const requestsToAnswer = (
  requests: readonly ApprovalRow[],
  roomOf: RoomOf,
): readonly ApprovalRow[] =>
  requests.filter((row) => row.canDecide && approvalBeyondLimit(row, roomOf) === null);

/**
 * How many approval requests wait for this person's answer, kept live: the count on Perlu dicek,
 * shown wherever they are in the app, since a colleague and a customer wait at the counter for it.
 */
export function useRequestsWaiting(runtime: RepairRuntime | null): number {
  const state = useLiveQuery<LiveSource, number>(
    runtime ?? NO_SOURCE,
    async () =>
      runtime === null
        ? 0
        : requestsToAnswer(await readApprovals(runtime, Date.now()), runtime.approvals.roomOf)
            .length,
    'requestsWaiting',
  );
  return state.status === 'ready' ? state.data : 0;
}

/** The requests this person may answer: their own never wait for them. */
async function readToAnswer(rt: RepairRuntime, now: number): Promise<readonly ApprovalRow[]> {
  return (await readApprovals(rt, now)).filter((row) => row.canDecide);
}

/** What this device holds for "Menunggu Anda": each request, and each list that waits on a decision. */
export async function readWaitingHere(runtime: RepairRuntime): Promise<number> {
  const { inventory } = runtime;
  const broken = (await readSettled(inventory))?.some((row) => row.brokenQty > 0) === true;
  const opnames =
    inventory?.hasPermission(INVENTORY_PERMISSION.approveOpname) === true &&
    (await readOpnameWaiting(inventory)) > 0;
  const asked = (await readToAnswer(runtime, Date.now())).length;
  return asked + Number(broken) + Number(opnames);
}

/** Lines under "Menunggu Anda" on this device, with the refused changes it shows. */
export function useWaitingHere(runtime: RepairRuntime | null, refused: number): number {
  const state = useLiveQuery<LiveSource, number>(
    runtime ?? NO_SOURCE,
    async () => (runtime === null ? 0 : readWaitingHere(runtime)),
    'waitingHere',
  );
  return (state.status === 'ready' ? state.data : 0) + Number(refused > 0);
}

/** A request this person may answer, with the servisan it is on (null when it is not here yet). */
export interface AttentionRequest {
  readonly request: ApprovalRow;
  readonly ticket: TicketSummaryRow | null;
  /** A cash-out's drawer and bank account by name; null for every other kind. */
  readonly places: CashOutPlaces | null;
  /** What a kasbon adds to and where its money comes from; absent for every other kind. */
  readonly kasbon?: KasbonAsked | undefined;
}

/**
 * How a request reads where it is answered, with a cash-out's drawer and account named. Answered
 * away from its servisan (another store's, from this device), it names the servisan first.
 */
export function describeAttentionRequest(
  item: AttentionRequest,
  options: { readonly namesTicket?: boolean } = {},
): ApprovalDescription {
  const described =
    item.kasbon === undefined
      ? describeRepairApproval(item.request, item.places)
      : describePayApproval(item.request, item.kasbon);
  if (options.namesTicket !== true || item.ticket === null) return described;
  return { ...described, notes: [ticketLine(item.ticket), ...described.notes] };
}

/** Names a cash-out's drawer and, for a deposit, its bank account, as the store named them. */
async function cashOutPlaces(
  rt: RepairRuntime,
  requests: readonly ApprovalRow[],
): Promise<(request: ApprovalRow) => CashOutPlaces | null> {
  const asked = requests.filter((row) => row.kind === MONEY_APPROVAL_KIND.cashOut);
  if (asked.length === 0) return () => null;
  const drawers = rt.money.hasPermission(MONEY_PERMISSION.read)
    ? (await rt.money.query('drawers', { includeInactive: true })).rows
    : [];
  const accounts = rt.money.colleagueHasPermission(rt.money.userId, MONEY_PERMISSION.receive)
    ? (await rt.money.query('paymentAccounts', { includeInactive: true })).rows
    : [];
  const several = drawers.filter((row) => row.active).length > 1;
  const reads = rt.money.hasPermission(MONEY_PERMISSION.read);
  const categories = reads
    ? ((await rt.money.query('moneyCategories', {})).rows[0]?.expense ?? null)
    : null;
  // What each asker had already spent on costs that day, before this one: summed by the store's
  // records, out of any drawer, as the limit counts it.
  const spentBefore = new Map<string, number>();
  if (rt.money.hasPermission(MONEY_PERMISSION.manageAccounts)) {
    for (const request of asked) {
      const { requestedBy: userId, requestedAt } = request;
      const day = { userId, from: storeDayStart(requestedAt), before: requestedAt };
      const total = (await rt.money.query('costsTaken', day)).rows[0]?.total;
      if (total !== undefined) spentBefore.set(request.id, total);
    }
  }
  // What each drawer holds now, for a reader who sees that figure (kas.ts `seesExpected`).
  const holds = new Map<string, number>();
  const seesCash = seesExpected(
    (permission) => rt.money.hasPermission(permission),
    (permission) => rt.money.limitOf(permission),
  );
  if (seesCash && rt.money.hasPermission(MONEY_PERMISSION.countCash)) {
    for (const ref of new Set(asked.map((one) => String(one.input['drawer'] ?? CASH_ACCOUNT)))) {
      const book = (await rt.money.query('cashDrawer', { drawer: ref, counts: 0 })).rows[0];
      if (book !== undefined) holds.set(ref, book.expected);
    }
  }
  return (request) => {
    if (request.kind !== MONEY_APPROVAL_KIND.cashOut) return null;
    const drawerRef = String(request.input['drawer'] ?? CASH_ACCOUNT);
    const drawer = drawers.find((row) => row.ref === drawerRef) ?? null;
    const account = request.input['account'];
    const categoryId = request.input['category'];
    const item = categories?.find((row) => row.id === categoryId);
    return {
      category:
        request.input['kind'] !== 'expense' || categories === null ? null : (item ?? 'other'),
      spentBefore: spentBefore.get(request.id) ?? null,
      holds: holds.get(drawerRef) ?? null,
      from: drawer === null ? null : drawerSourceLine(drawer, several),
      to:
        typeof account === 'string'
          ? (accounts.find((row) => `account:${row.id}` === account)?.name ?? null)
          : null,
    };
  };
}

/** Each kasbon asked, with its source named and the monthly cut it would come to. */
async function kasbonsAsked(
  rt: RepairRuntime,
  requests: readonly ApprovalRow[],
): Promise<ReadonlyMap<string, KasbonAsked>> {
  const asked = requests.filter((row) => row.kind === PAY_APPROVAL_KIND.advance);
  const { pay } = rt;
  if (asked.length === 0 || pay === undefined) return new Map();
  const drawers = rt.money.hasPermission(MONEY_PERMISSION.read)
    ? (await rt.money.query('drawers', { includeInactive: true })).rows
    : [];
  // As cashOutPlaces: who gives kasbon may not take payments, and still decides the request.
  const accounts = rt.money.hasPermission(MONEY_PERMISSION.receive)
    ? (await rt.money.query('paymentAccounts', { includeInactive: true })).rows
    : [];
  const several = drawers.filter((row) => row.active).length > 1;
  const out = new Map<string, KasbonAsked>();
  for (const request of asked) {
    const account = String(request.input['account'] ?? CASH_ACCOUNT);
    const drawer = drawers.find((row) => row.ref === account) ?? null;
    const before = (await pay.query('kasbon', { userId: request.targetId })).rows[0] ?? null;
    out.set(request.id, {
      from:
        account === CASH_ACCOUNT || drawer !== null
          ? drawerSourceLine(drawer, several)
          : tpay('pay.approval.from', { place: accountLabel(account, accounts, []) }),
      cut: kasbonWith(before, {
        amount: request.amount,
        installment: Number(request.input['installment'] ?? 0),
      }).installment,
      salary: pay.hasPermission(PAY_PERMISSION.read)
        ? await salaryNow(pay, request.targetId)
        : null,
    });
  }
  return out;
}

/** A servisan holding parts in another Kualitas than its customer agreed to. */
export interface WrongGradeTicket {
  readonly ticket: TicketSummaryRow;
  /** Its repair types that agreed a grade: what the customer was promised. */
  readonly agreed: readonly RecordedRepairType[];
  readonly parts: readonly WrongGradePart[];
  /** When the latest of its parts was taken. */
  readonly takenAt: number;
}

/** A customer whose bon needs following up: past its due date, above their limit, or both. */
export interface BonCustomer {
  readonly customerId: string;
  readonly name: string;
  /** What is past its due date; 0 when only the limit is passed. */
  readonly overdue: number;
  /** When the oldest unpaid bon fell due; null when nothing is overdue. */
  readonly dueAt: number | null;
  /** What they owe on bon and their limit, when above it; null when within it. */
  readonly overLimit: { readonly owed: number; readonly limit: number } | null;
}

export interface Attention {
  readonly requests: readonly AttentionRequest[];
  /**
   * Repairs outside technicians did that are not priced, not paid in full or paid too much; null for
   * whoever does not record the store's costs. Each leaves by itself once it is settled.
   */
  readonly outsidePay: readonly OutsideJobMoney[] | null;
  /** Null for whoever may not mark them checked: they could not act on it. */
  readonly wrongGrades: readonly WrongGradeTicket[] | null;
  /** Null where this person is not told: they could not act on it. */
  readonly uncollected: number | null;
  /** Phones still in the store that the latest check of them did not find. */
  readonly missing: number | null;
  /** Phones out of the store for repair elsewhere. */
  readonly outside: number | null;
  readonly belowZero: number | null;
  readonly partlyReceived: number | null;
  /** Orders nothing of which has arrived, past the days their supplier usually takes. */
  readonly ordersOverdue: number | null;
  /**
   * Transfers this store sent where more is accounted for than was sent: only the sending owner
   * settles them, so they wait on whoever may settle.
   */
  readonly transfersOver: number | null;
  /** Kiriman this store sent with pieces reported broken: whoever may settle says who pays. */
  readonly transfersBroken: number | null;
  /** Kiriman to or from this store still on their way after the day they should have arrived by. */
  readonly transfersLate: number | null;
  /** The store's stock opname, when its counting ended and it waits on this person to approve it. */
  readonly opnameWaiting: number | null;
  /** Approved opnames whose stock changes did not all arrive, for whoever approves them. */
  readonly opnameUnapplied: number | null;
  /**
   * Customers with bon past its due date or above their limit (offline sales add up), most overdue
   * first; null for whoever does not keep customers' terms. A state, not a flag: each leaves by
   * itself once paid back or within the limit, so nothing marks it checked.
   */
  readonly bon: readonly BonCustomer[] | null;
  /**
   * Months of the store's monthly costs ("Biaya rutin") due and not recorded yet, oldest first; null
   * for whoever does not record store costs. A state too: each leaves once recorded or skipped.
   */
  readonly recurring: readonly RecurringDue[] | null;
  /**
   * Cash handed to the owner ("Setor ke pemilik") that no owner said they got, and what they said
   * they did not; null for whoever is no owner. A state: each leaves once received or settled.
   */
  readonly handovers: readonly MoneyEntryRow[] | null;
  /**
   * THR near its last day or past it, the soonest first; null for whoever does not pay it. A state:
   * each leaves once paid.
   */
  readonly thr: readonly ThrToPayRow[] | null;
  /** Drawers whose last count is off and not settled yet, for whoever settles a difference. */
  readonly kasDifference: number | null;
  /** What those counts are off by together, over or short; null with `kasDifference`. */
  readonly kasDifferenceAmount: number | null;
  /** Drawers whose first count found money from before Bolusi, still to be confirmed as that. */
  readonly kasOpening: number | null;
  /**
   * Claim deadlines about to pass and returns a supplier has not answered; null for whoever does
   * not buy parts. States like `bon`: each leaves once sent or settled.
   */
  readonly claims: ClaimReminders | null;
  /** What the server flagged for an owner to look at, by kind; only kinds with something in them. */
  readonly flagged: readonly FlaggedGroup[];
  /**
   * Price rows whose part now costs too much for the owner's margin; null for whoever does not
   * check them, and until they are read (`useAttention`).
   */
  readonly margins: readonly MarginFlag[] | null;
  /**
   * Orders whose goods are here without a buy price or a bill; null for whoever keeps no bills, and
   * until they are read (`useAttention`). A state: each leaves once both are in.
   */
  readonly incomplete: readonly IncompleteDeliveryRow[] | null;
}

/**
 * The kinds of record the server flags for an owner: cash that came in after a count it predates,
 * store costs their nota does not back, counts that lowered stock, parts put into Rusak by hand,
 * servisan whose first price came in below the price list, servisan finished with a price and no
 * repair type, cancels charging less than their record shows, and accessories taken off a
 * servisan's list, and servisan two devices changed at once. Each is checked off the same way.
 */
export const FLAGGED_KINDS = [
  'paidAfterCancel',
  'paidTwice',
  'refundedTwice',
  'quoteSoldTwice',
  'dayLimit',
  'cash',
  'countRedone',
  'cardAfterMatch',
  'voidedAfterMatch',
  'recurringTwice',
  'cashOutBackdated',
  'accountClosed',
  'refundedUnheard',
  'refundedForRefused',
  'takenOffTwice',
  'refundedTooMuch',
  'outsideJobMissing',
  'nota',
  'stock',
  'oddCount',
  'rusak',
  'price',
  'noRepairType',
  'cancelFee',
  'partAfterCancel',
  'claimPart',
  'oftenFaulty',
  'accessory',
  'storeJobBack',
  'unrepairable',
  'shopDamage',
  'handoverPhoto',
  'order',
  'billPrice',
  'oddCost',
  'clock',
  'kasbonOverpaid',
  'commissionOverpaid',
  'payOffline',
  'transferLost',
  'arrivalVoided',
  'rusakBack',
  'arrivedLate',
  'twoDevices',
] as const;
export type FlaggedKind = (typeof FLAGGED_KINDS)[number];

/**
 * One row of Perlu dicek, drawn the same way in every section, on the phone and the PC: what happened
 * in bold with its value beside it, what it is on under it, then who and when, muted.
 */
export interface AttentionLine {
  readonly what: string;
  /** An amount or a count's shortfall, right of `what`; null when there is none. */
  readonly value: string | null;
  /** The servisan, item or record it is on, in text colour; null when there is nothing to name. */
  readonly on: string | null;
  /** Why: the reason given or what was agreed, in text colour under `on`; null when none. */
  readonly note: string | null;
  /** The note is what went wrong (a cost above its nota), so it reads in warning colour. */
  readonly noteWarns?: true | undefined;
  /** The note is a deadline drawn as a chip with its icon: close in `warning`, passed in `danger`. */
  readonly noteChip?: 'warning' | 'danger' | undefined;
  /** Who and when, muted: "Siti Rahayu · 20 menit lalu". */
  readonly meta: string;
  /**
   * `warning` marks what went wrong (a part in another Kualitas); `struck` a voided record, whose
   * value alone is struck through: its words still say what it was.
   */
  readonly tone: 'text' | 'warning' | 'struck';
}

/**
 * A " · " list that wraps between its parts, not inside a short one, so a name, a phone model or a
 * time is never split over two lines ("Oppo / A18"), and each dot stays at the end of the line
 * before. A part longer than `longest` may still wrap where it has to.
 */
export function unbrokenParts(text: string, longest = 20): string {
  return text
    .split(' · ')
    .map((part) => (part.length <= longest ? part.replaceAll(' ', '\u00A0') : part))
    .join('\u00A0· ');
}

/** One flagged record, as Perlu dicek lists it on the phone and the PC. */
/** Where in Laporan a flagged record is counted: the report, opened with this table first. */
export interface ReportSpot {
  readonly id: 'returns';
  readonly table: 'returnParts' | 'returnSuppliers';
}

export interface FlaggedRow {
  readonly conflictId: string;
  /** The record's other flags, checked off with it (a clock both far and late to arrive). */
  readonly otherConflictIds?: readonly string[] | undefined;
  /** The record's own id, which names its row. */
  readonly entityId: string;
  /** Its name in a bulk result ("Biaya toko", a part). */
  readonly label: string;
  /** When the record was made, which its row shows and orders it by. */
  readonly at: number;
  /** The rupiah that may be lost on it, which ranks it; null when no one can put a figure on it. */
  readonly stake: number | null;
  readonly line: AttentionLine;
  /** What the opened record shows beyond its row: when it was made and when it came in, or the
   * count against what it should have been. */
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  /**
   * The photo the owner checks it against (a store cost's nota, a damaged part); null when there
   * is none.
   */
  readonly photo: MediaRef | ThumbnailRef | null;
  /**
   * Two photos to hold against each other, in place of `photo`: the phone as it was left and as
   * it was handed back (the server's handover photo check). Either is null when it is gone.
   */
  readonly compare?:
    { readonly before: ThumbnailRef | null; readonly after: ThumbnailRef | null } | undefined;
  /** What the photo is of, which names it on screen; `nota` where absent. */
  readonly photoOf?: 'nota' | 'part' | 'person' | 'damage' | undefined;
  /** The supplier order a delivery came on, which the opened record offers to open. */
  readonly orderId?: string | undefined;
  /** The report that counts what the record is about, which the opened record offers to open. */
  readonly report?: ReportSpot | undefined;
  /** What keeps coming back faulty, on a "Sering rusak" row. */
  readonly faultyKind?: OftenFaulty['kind'] | undefined;
  /** The servisan the record is on, which the opened record offers to open (to undo or reopen). */
  readonly ticketId?: string | undefined;
  /** A cash record, which the opened record offers to open in Kas. */
  readonly kasEntry?: MoneyEntryRow | undefined;
  /** What Kas opens `kasEntry` for: to cancel it, or only to read it. */
  readonly kasFor?: 'cancel' | 'read' | undefined;
  /**
   * Any other record it is about, which the opened row offers to open: what a payment was for, the
   * item counted, the Kiriman, the sale.
   */
  readonly record?: NamedRecordRef | undefined;
  /** The person whose pay the record is on, which the opened record offers to open in Gaji. */
  readonly payUserId?: string | undefined;
  /**
   * A move into Rusak: why the parts broke as recorded (null on a move made before causes were
   * asked), and whether this person may say otherwise (an owner).
   */
  readonly rusak?:
    | {
        readonly cause: RusakCause | null;
        readonly mayChange: boolean;
        readonly movementIds: readonly string[];
      }
    | undefined;
}

const OPEN_RECORD: Readonly<Record<string, RepairKey>> = {
  [REPAIR_DOCUMENT_KIND]: 'repair.attention.openTicket',
  [SALES_DOCUMENT_KIND]: 'repair.attention.openSale',
  [ITEM_RECORD_KIND]: 'repair.attention.openItem',
  [TRANSFER_RECORD_KIND]: 'repair.attention.openTransfer',
};

/** The way to a flagged row's `record`; null where the person here cannot open it. */
export function useOpenRecord(): (
  row: FlaggedRow,
) => { readonly label: string; readonly open: () => void } | null {
  const pressOf = useRecordPress();
  return ({ record }) => {
    const key = record === undefined ? undefined : OPEN_RECORD[record.kind];
    const open = record === undefined ? undefined : pressOf(record);
    return key === undefined || open === undefined ? null : { label: tn(key), open };
  };
}

/**
 * Something on the servisan, a record or in someone's pay is still to be put right, so opening it leads and
 * "Tandai sudah dicek" stands second: checked first, the flag would go with nothing done about it.
 */
export function recordLeads(row: FlaggedRow): boolean {
  return (
    (row.ticketId !== undefined ||
      row.payUserId !== undefined ||
      row.report !== undefined ||
      row.kasEntry !== undefined ||
      row.record !== undefined) &&
    row.line.noteWarns === true
  );
}

export interface FlaggedGroup {
  readonly kind: FlaggedKind;
  readonly rows: readonly FlaggedRow[];
}

/** A time that never splits at its dot ("08." over "00"). */
function wholeTime(at: number): string {
  return formatTime(at).replaceAll('.', '.\u2060');
}

/**
 * A fact's date and time, each kept whole: in a half-width fact at a large font the time may go
 * under its date, but neither splits.
 */
function factDateTime(at: number): string {
  return `${keepNumbersWhole(formatDay(at))} ${wholeTime(at)}`;
}

/** Midnight of the store day `at` falls on. */
function dayStart(at: number): number {
  return storeDayBounds(at).start;
}

/**
 * When something happened, one form across Perlu dicek so a column of them reads evenly: "Hari ini
 * 14.30", "Kemarin 20.31", then "27 Nov 18.25", with the year only when it is not this one.
 */
export function attentionTime(at: number, readAt: number): string {
  const time = formatTime(at);
  const days = daysBefore(at, readAt);
  if (days <= 0) return tn('repair.attention.today', { time });
  if (days === 1) return tn('repair.attention.yesterday', { time });
  return attentionDateTime(at, readAt);
}

/** Whole days between the day `at` falls on and the day of `readAt`. */
export function daysBefore(at: number, readAt: number): number {
  return Math.round((dayStart(readAt) - dayStart(at)) / (24 * 60 * 60 * 1000));
}

/** "27 Nov 18.25", with the year only when it is not this one: for a column that must not mix forms. */
export function attentionDateTime(at: number, readAt: number): string {
  // "27 Nov", the year only when it is not this one, joined to the time so the two never part.
  return `${keepNumbersWhole(formatShortDate(at, readAt))}\u00A0${wholeTime(at)}`;
}

/** Who and when, the same on every row; someone the device does not know is left out. */
function metaLine(name: string | null, at: number, readAt: number): string {
  return [...(name === null ? [] : [name]), attentionTime(at, readAt)].join(' · ');
}

function cashRow(change: CountChange, readAt: number): FlaggedRow {
  const label = tm(change.line.label);
  // A detail that only repeats the label in other words (a category named like the kind) goes, and
  // who recorded it moves to the muted line, as on every row.
  const by = change.entry.createdByName;
  const on = change.line.details.filter(
    (detail) => !normalizeText(label).includes(normalizeText(detail)) && detail !== by,
  );
  const { documentKind, documentId } = change.entry;
  return {
    conflictId: change.conflictId,
    entityId: change.entry.id,
    ...(documentKind === null || documentId === null
      ? {}
      : { record: { kind: documentKind, id: documentId, at: change.entry.createdAt } }),
    label,
    photo: null,
    at: change.entry.createdAt,
    stake: change.entry.amountHidden ? null : change.entry.amount,
    line: {
      what: label,
      value: change.line.amount,
      on: on.length === 0 ? null : keepCodeWhole(on.join(' · ')),
      note: null,
      meta: metaLine(by, change.entry.createdAt, readAt),
      tone: change.line.voided ? 'struck' : 'text',
    },
    facts: [
      {
        label: tn('repair.attention.fact.recordedAt'),
        value: factDateTime(change.entry.createdAt),
      },
      { label: tn('repair.attention.fact.arrivedAt'), value: factDateTime(change.detectedAt) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * A payment that came in on a servisan already cancelled: the payment as a cash row reads it, and
 * under it that the counter does not give it back until this is checked.
 */
function paidAfterCancelRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.paidAfterCancel.note'), noteWarns: true },
  };
}

/**
 * A payment another device also recorded: the payment, then whose the other is, how much and when,
 * and the way to Kas to cancel one if the customer paid once.
 */
function paidTwiceRow(twice: PaidTwiceChange, readAt: number): FlaggedRow {
  return {
    ...twiceRow(twice, readAt, 'paidTwice'),
    kasEntry: twice.change.cancellable ? twice.change.entry : undefined,
    kasFor: 'cancel',
  };
}

/**
 * Money another device also gave back on the same document: the refund, then whose the other is. The
 * cash left both times, so there is nothing to cancel: the document shows what the customer now owes.
 */
const refundedTwiceRow = (twice: PaidTwiceChange, readAt: number): FlaggedRow =>
  twiceRow(twice, readAt, 'refundedTwice');

/** A record and the latest of those it may repeat, named in its note; any more are listed. */
function twiceRow(
  { change, others }: PaidTwiceChange,
  readAt: number,
  kind: 'paidTwice' | 'refundedTwice',
): FlaggedRow {
  const row = cashRow(change, readAt);
  const someone = tn('repair.attention.paidTwice.someone');
  const other = others[0]!;
  return {
    ...row,
    line: {
      ...row.line,
      note: tn(`repair.attention.${kind}.note`, {
        name: other.createdByName ?? someone,
        amount: formatMoney(other.amount),
        time: factDateTime(other.createdAt),
      }),
      noteWarns: true,
    },
    facts: [
      ...row.facts,
      ...others.slice(1).map((entry) => ({
        label: tn(`repair.attention.${kind}.other`),
        value: [
          formatMoney(entry.amount),
          entry.createdByName ?? someone,
          factDateTime(entry.createdAt),
        ].join(' · '),
      })),
    ],
  };
}

/**
 * A penawaran, or an order sent to the cashier, another device sold too: this sale, then the other's number, who made it and when. It
 * opens the sale, to cancel it if the customer bought once; with one of them cancelled already,
 * there is nothing left to warn of.
 */
function quoteSoldTwiceRow(twice: QuoteSoldTwice, readAt: number): FlaggedRow {
  const someone = tn('repair.attention.paidTwice.someone');
  const other = twice.cancelled ? undefined : twice.others[0];
  const what =
    twice.quoteNumber === null
      ? tn('repair.attention.quoteSoldTwice.order', { name: twice.sentByName ?? someone })
      : tn('repair.attention.quoteSoldTwice.quote', { number: keepCodeWhole(twice.quoteNumber) });
  return {
    conflictId: twice.conflictId,
    entityId: twice.saleId,
    record: { kind: SALES_DOCUMENT_KIND, id: twice.saleId, at: twice.soldAt },
    label: what,
    photo: null,
    at: twice.soldAt,
    stake: other === undefined ? null : twice.total,
    line: {
      what,
      value: formatMoney(twice.total),
      on: unbrokenParts(
        [twice.customerName, keepCodeWhole(twice.saleNumber)]
          .filter((part) => part !== null)
          .join(' · '),
      ),
      note:
        other === undefined
          ? tn('repair.attention.quoteSoldTwice.settled')
          : tn('repair.attention.quoteSoldTwice.note', {
              number: keepCodeWhole(other.saleNumber),
            }),
      ...(other === undefined ? {} : { noteWarns: true as const }),
      meta: metaLine(twice.byName, twice.soldAt, readAt),
      tone: 'text',
    },
    // The sales side by side, said alike, so the one to cancel is plain.
    facts: [twice, ...twice.others].map((sale) => ({
      label: tn('repair.attention.quoteSoldTwice.sale', {
        number: keepCodeWhole(sale.saleNumber),
      }),
      value: unbrokenParts(
        [formatMoney(sale.total), sale.byName ?? someone, factDateTime(sale.soldAt)].join(' · '),
      ),
    })),
  };
}

const DAY_LIMIT_USE_KEY: Readonly<Record<DayLimitPassed['uses'][number]['use'], RepairKey>> = {
  priceDrop: 'repair.attention.dayLimit.priceDrop',
  refund: 'repair.attention.dayLimit.refund',
  credit: 'repair.attention.dayLimit.credit',
  // An owner's alone, so nobody's day has any.
  ownersOnly: 'repair.attention.dayLimit.priceDrop',
};

/**
 * A discount, a refund or Bayar nanti past the day's limit of whoever gave it, on a device that had
 * not heard of the others: the servisan or sale it was on, which it opens.
 */
function dayLimitRow(passed: DayLimitPassed, readAt: number): FlaggedRow {
  const [conflictId, ...otherConflictIds] = passed.conflictIds;
  const someone = passed.byName ?? tn('repair.attention.paidTwice.someone');
  const amount = passed.uses.reduce((sum, use) => sum + use.amount, 0);
  return {
    conflictId,
    otherConflictIds,
    entityId: passed.entityId,
    ...(passed.record?.kind === REPAIR_DOCUMENT_KIND
      ? { ticketId: passed.record.id }
      : { record: passed.record ?? undefined }),
    label: [someone, passed.number].filter((part) => part !== null).join(' · '),
    photo: null,
    at: passed.arrivedAt,
    stake: amount,
    line: {
      what: someone,
      value: amount === 0 ? null : formatMoney(amount),
      on:
        unbrokenParts(
          [passed.number === null ? null : keepCodeWhole(passed.number), passed.customerName]
            .filter((part) => part !== null && part !== '')
            .join(' · '),
        ) || null,
      note: tn('repair.attention.dayLimit.note'),
      noteWarns: true,
      meta: metaLine(null, passed.arrivedAt, readAt),
      tone: 'text',
    },
    facts: [
      ...passed.uses.map((one) => ({
        label: tn(DAY_LIMIT_USE_KEY[one.use]),
        value: formatMoney(one.amount),
      })),
      ...(passed.day === null
        ? []
        : [
            {
              label: tn('repair.attention.dayLimit.day'),
              value: keepNumbersWhole(formatDay(startOfDay(passed.day))),
            },
          ]),
      { label: tn('repair.attention.fact.arrivedAt'), value: factDateTime(passed.arrivedAt) },
    ],
  };
}

/** A card payment that came in after its machine's settlement was matched without it. */
function cardAfterMatchRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  // Put right already: cancelled.
  if (change.line.voided) return row;
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.cardAfterMatch.note'), noteWarns: true },
  };
}

/** A payment cancelled after its money was found: why, who cancelled it, and to look again. */
function voidedAfterMatchRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  const { voidedAt, voidedByName } = change.entry;
  if (voidedAt === null) return row;
  return {
    ...row,
    kasEntry: change.entry,
    kasFor: 'read',
    line: {
      ...row.line,
      note: tn('repair.attention.voidedAfterMatch.note'),
      noteWarns: true,
      meta: metaLine(voidedByName, voidedAt, readAt),
    },
    facts: [
      {
        label: tn('repair.attention.fact.recordedAt'),
        value: factDateTime(change.entry.createdAt),
      },
      { label: tn('repair.attention.fact.cancelledAt'), value: factDateTime(voidedAt) },
      ...(voidedByName === null
        ? []
        : [{ label: tn('repair.attention.voidedAfterMatch.by'), value: voidedByName }]),
    ],
  };
}

/**
 * A monthly cost recorded for a month already done: the cost, with whose record or skip came first,
 * and the way to cancel it in Kas. Once only one stands, there is nothing left to warn of.
 */
function recurringTwiceRow(
  { change, name, month, other, skipped }: RecurringTwiceChange,
  readAt: number,
): FlaggedRow {
  const row = cashRow(change, readAt);
  const onMonth = { ...row, line: { ...row.line, on: `${name} · ${monthText(month)}` } };
  if (change.line.voided || (other === null && skipped === null)) return onMonth;
  const someone = tn('repair.attention.recurringTwice.someone');
  return {
    ...onMonth,
    kasEntry: change.cancellable ? change.entry : undefined,
    kasFor: 'cancel',
    line: {
      ...onMonth.line,
      note:
        other === null
          ? tn('repair.attention.recurringTwice.skipped', { name: skipped?.byName ?? someone })
          : tn('repair.attention.recurringTwice.paid', { name: other.createdByName ?? someone }),
      noteWarns: true,
    },
    facts: [
      ...row.facts,
      ...(other === null
        ? []
        : [
            {
              label: tn('repair.attention.recurringTwice.other'),
              value: `${formatMoney(other.amount)} · ${factDateTime(other.createdAt)}`,
            },
          ]),
    ],
  };
}

/** Cash taken out, or a drawer counted, under a clock set back: the record, and what to look at. */
function cashOutBackdatedRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  // Put right already: cancelled.
  if (change.line.voided) return row;
  return {
    ...row,
    // A count's amount is all the drawer held, not what may be missing from it.
    stake: change.entry.kind === 'cash_counted' ? null : row.stake,
    kasEntry: change.entry,
    kasFor: 'read',
    line: {
      ...row.line,
      note: tn(
        change.entry.kind === 'cash_counted'
          ? 'repair.attention.cashOutBackdated.count'
          : 'repair.attention.cashOutBackdated.note',
        {
          name: change.entry.createdByName ?? tn('repair.attention.cashOutBackdated.someone'),
        },
      ),
      noteWarns: true,
    },
  };
}

/**
 * A count that shows less of a difference than the unsettled one before it: the count as a cash
 * row reads it (a first figure under it, when it has one), and that the drawer is worth checking.
 */
function countRedoneRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  const on = [row.line.on, change.line.firstCount].filter((part) => part !== null);
  return {
    ...row,
    // Its amount is all the drawer held, not what is missing from it.
    stake: null,
    // Its own arrival says nothing: the flag may come from an earlier count that came in later.
    facts: row.facts.filter(({ label }) => label !== tn('repair.attention.fact.arrivedAt')),
    line: {
      ...row.line,
      on: on.length === 0 ? null : on.join(' · '),
      note: tn('repair.attention.countRedone.note'),
      noteWarns: true,
    },
  };
}

/**
 * Money recorded offline through an account turned off meanwhile: the record as a cash row reads it,
 * its account with it, and that an owner checks the money really went there. A cancelled one is
 * struck, put right already.
 */
function accountClosedRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  // Put right already: cancelled, or its account is on again.
  if (change.line.voided || change.closed === null) return row;
  const { name, into } = change.closed;
  return {
    ...row,
    line: {
      ...row.line,
      note: tn(
        into ? 'repair.attention.accountClosed.into' : 'repair.attention.accountClosed.outOf',
        { account: name },
      ),
      noteWarns: true,
    },
  };
}

/** Money given back at a handover that had not heard of a new fee: the refund, and where to look. */
function refundedUnheardRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.refundedUnheard.note'), noteWarns: true },
  };
}

/** Money given back at a cancel or handover the server refused: the refund, and what to look for. */
function refundedForRefusedRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.refundedForRefused.note'), noteWarns: true },
  };
}

/** Goods taken back by a phone that had not heard their bill was lowered: what came off, and where to look. */
function takenOffTwiceRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.takenOffTwice.note'), noteWarns: true },
  };
}

/** Cash given back for a return, cancel or payment that no longer stands: what, and where to look. */
function refundedTooMuchRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.refundedTooMuch.note'), noteWarns: true },
  };
}

/** Cash paid for an outside repair that is not on record: the cost, and what to check. */
function outsideJobMissingRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  // Put right already: cancelled.
  if (change.line.voided) return row;
  return {
    ...row,
    line: { ...row.line, note: tn('repair.attention.outsideJobMissing.note'), noteWarns: true },
  };
}

/** A `YYYY-MM-DD` the AI read off a nota, as the device's date reads it. */
function notaDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
}

/**
 * A store cost its nota does not back: the cost as a cash row reads it, with what is wrong under
 * it ("Total nota Rp 40.000", "Nota tanggal 09/09/2024", or "Nota tidak terbaca" for one the server
 * could not read for sure) and the nota's facts in the opened record.
 */
function notaRow(change: CountChange, readAt: number): FlaggedRow {
  const row = cashRow(change, readAt);
  const nota = change.nota ?? { totalRp: null, date: null };
  const total = nota.totalRp === null ? null : formatMoney(nota.totalRp);
  const date = nota.date === null ? null : keepNumbersWhole(formatDay(notaDay(nota.date)));
  const over = nota.totalRp !== null && change.entry.amount > nota.totalRp;
  const old =
    nota.date !== null &&
    dayStart(change.entry.createdAt) - notaDay(nota.date) > NOTA_OLD_DAYS * 24 * 60 * 60 * 1000;
  const gapDays = Math.round(
    (dayStart(change.entry.createdAt) - notaDay(nota.date ?? '1970-01-01')) / (24 * 60 * 60 * 1000),
  );
  const wrong = [
    ...(over && total !== null
      ? [
          tn('repair.attention.notaMismatch.total', {
            amount: total,
            gap: formatMoney(change.entry.amount - (nota.totalRp ?? 0)),
          }),
        ]
      : []),
    ...(old && date !== null
      ? [tn('repair.attention.notaMismatch.date', { date, days: gapDays })]
      : []),
  ];
  const by = change.entry.createdByName;
  return {
    ...row,
    photo: change.entry.receipt,
    // A nota that backs part of the cost leaves only the rest in question.
    stake: over ? change.entry.amount - (nota.totalRp ?? 0) : change.entry.amount,
    // What went wrong, said with how far off it is, in warning colour.
    // Flagged with nothing found wrong: the server could not read the nota for sure.
    line: {
      ...row.line,
      note: wrong.length === 0 ? tn('repair.attention.notaMismatch.unread') : wrong.join(' · '),
      noteWarns: true,
    },
    // What the row already says is not said again; the rest of the nota is.
    facts: [
      ...(total === null || over
        ? []
        : [{ label: tn('repair.attention.fact.notaTotal'), value: total }]),
      ...(date === null || old
        ? []
        : [{ label: tn('repair.attention.fact.notaDate'), value: date }]),
      {
        label: tn('repair.attention.fact.recordedAt'),
        value: factDateTime(change.entry.createdAt),
      },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/** What `qty` pieces cost the store, in words under the row; empty for whoever may not read costs. */
function worthText(worth: number | null): readonly string[] {
  return worth === null ? [] : [tn('repair.attention.worth', { amount: formatMoney(worth) })];
}

function stockRow(
  { conflictId, movement }: FlaggedCount,
  readAt: number,
  worth: number | null,
): FlaggedRow {
  const counted = movement.counted ?? 0;
  const more = movement.qty > 0;
  return {
    conflictId,
    entityId: movement.id,
    record: { kind: ITEM_RECORD_KIND, id: movement.itemId },
    label: movement.itemName,
    photo: null,
    at: movement.at,
    stake: worth,
    line: {
      what: movement.itemName,
      value: tn(
        more ? 'repair.attention.oddCounts.value' : 'repair.attention.loweredCounts.value',
        {
          count: Math.abs(movement.qty),
        },
      ),
      on: [
        tn('repair.attention.loweredCounts.counted', {
          counted,
          expected: counted - movement.qty,
        }),
        ...worthText(worth),
      ].join(' · '),
      // The reason given is what the owner checks, so it reads in text colour.
      note: movement.note,
      meta: metaLine(movement.userName, movement.at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.countedAt'), value: factDateTime(movement.at) },
      ...(movement.userName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: movement.userName }]),
    ],
  };
}

/**
 * Parts put into Rusak: the part and how many, where from (a servisan or a sale it came back from,
 * or set aside from stock), what was wrong with it, then who and when. Its photo, when there is one,
 * is in the opened record.
 */
function rusakRow(
  { conflictId, movement }: IntoRusak,
  readAt: number,
  mayChange: boolean,
  worth: number | null,
): FlaggedRow {
  const fromUse =
    (movement.kind === 'put_back' || movement.kind === 'sold') && movement.useLabel !== null;
  const cause = movement.rusakCause;
  return {
    rusak: { cause, mayChange, movementIds: [movement.id] },
    conflictId,
    entityId: movement.id,
    record: { kind: ITEM_RECORD_KIND, id: movement.itemId },
    label: movement.itemName,
    photo: movement.photo,
    photoOf: 'part',
    at: movement.at,
    stake: worth,
    line: {
      what: movement.itemName,
      value: tn('repair.attention.intoRusak.value', { count: movement.qty }),
      on: [
        fromUse
          ? tn('repair.attention.intoRusak.putBack', { use: movement.useLabel ?? '' })
          : tn('repair.attention.intoRusak.setAside'),
        rusakCauseLabel(cause),
        ...worthText(worth),
      ].join(' · '),
      // What was wrong with it is what the owner checks, so it reads in text colour.
      note: movement.note,
      meta: metaLine(movement.userName, movement.at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(movement.at) },
      ...(movement.userName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: movement.userName }]),
    ],
  };
}

/** A flagged record's pair of photos, each with its name: the phone as left, then as handed back. */
export function comparePhotos(compare: NonNullable<FlaggedRow['compare']>): readonly {
  readonly key: 'before' | 'after';
  readonly label: string;
  readonly photo: ThumbnailRef | null;
}[] {
  return [
    { key: 'before', label: tn('repair.attention.handoverPhoto.before'), photo: compare.before },
    { key: 'after', label: tn('repair.attention.handoverPhoto.after'), photo: compare.after },
  ];
}

/** How a flagged record's photo is named: its label, and the hint over the tile that opens it. */
export function flaggedPhotoCopy(row: Pick<FlaggedRow, 'photoOf'>): {
  readonly label: string;
  readonly hint: string;
} {
  if (row.photoOf === 'person') {
    return {
      label: tn('repair.attention.clockFar.photo'),
      hint: tn('repair.attention.clockFar.photoHint'),
    };
  }
  if (row.photoOf === 'damage') {
    return {
      label: tn('repair.attention.unrepairable.photo'),
      hint: tn('repair.attention.unrepairable.photoHint'),
    };
  }
  return row.photoOf === 'part'
    ? {
        label: tn('repair.attention.intoRusak.photo'),
        hint: tn('repair.attention.intoRusak.photoHint'),
      }
    : {
        label: tn('repair.attention.notaMismatch.photo'),
        hint: tn('repair.attention.notaMismatch.photoHint'),
      };
}

function priceRow(
  { conflictId, ticket, repairs, listed, install }: BelowListTicket,
  readAt: number,
): FlaggedRow {
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim(), repairs]
      .filter((part) => part !== '')
      .join(' · '),
    at: ticket.updatedAt,
    stake: listed === null ? null : Math.max(0, listed - ticket.quoteTotal),
    ticketId: ticket.id,
    line: {
      what: repairs === '' ? ticket.ticketNumber : repairs,
      value: formatMoney(ticket.quoteTotal),
      on: ticketLine(ticket),
      // What the list asks is what the owner weighs the price against, so it reads in text colour.
      note: install
        ? tn('repair.attention.belowList.install')
        : listed === null
          ? null
          : tn('repair.attention.belowList.listed', { amount: formatMoney(listed) }),
      meta: metaLine(null, ticket.updatedAt, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(ticket.updatedAt) },
    ],
  };
}

/**
 * A priced servisan finished with no repair type: what it was for and its price, the servisan, then
 * who finished it and when. Nothing the list asks to weigh it against, so the owner reads the job.
 */
function noRepairTypeRow(
  { conflictId, ticket, finishedBy, finishedAt }: NoRepairTypeTicket,
  readAt: number,
): FlaggedRow {
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at: finishedAt,
    stake: null,
    ticketId: ticket.id,
    line: {
      what: ticket.complaint.trim() === '' ? ticket.ticketNumber : ticket.complaint,
      value: formatMoney(ticket.quoteTotal),
      on: ticketLine(ticket),
      note: null,
      meta: metaLine(finishedBy, finishedAt, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.finishedAt'), value: factDateTime(finishedAt) },
      ...(finishedBy === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: finishedBy }]),
    ],
  };
}

/**
 * A servisan two devices changed at once: both changes, the servisan, how it stands now that both
 * are in, then who made them and when the later one was.
 */
function twoDevicesRow(change: TwoDeviceChange, readAt: number): FlaggedRow {
  const { conflictId, ticket, changes, at } = change;
  const status = tn('repair.attention.twoDevices.now', {
    status: statusLabel(ticketStatus(ticket)),
  });
  const people = [...new Set(changes.flatMap((event) => event.actorName ?? []))];
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: ticket.ticketNumber,
    at,
    stake: null,
    ticketId: ticket.id,
    line: {
      what:
        changes.length === 0
          ? ticket.ticketNumber
          : changes
              .map((event, n) => {
                const { title } = historyEntry(event);
                return n === 0 ? title : `${title.charAt(0).toLowerCase()}${title.slice(1)}`;
              })
              .join(` ${tn('repair.attention.twoDevices.and')} `),
      value: null,
      on: ticketLine(ticket),
      note: status,
      meta: metaLine(people.length === 0 ? null : people.join(', '), at, readAt),
      tone: 'text',
    },
    // Who did what, so two short names head the columns.
    facts: changes.map((event) => ({
      label: event.actorName ?? tn('repair.attention.fact.by'),
      value: `${historyEntry(event).title} · ${factDateTime(event.at)}`,
    })),
  };
}

/**
 * A cancel charging less than its servisan should have cost: the complaint and the fee charged, the
 * servisan, what it is measured from (its price once finished, else the store's fee) and the reason
 * given, then who cancelled it and when.
 */
function cancelFeeRow(low: CancelFeeLow, readAt: number): FlaggedRow {
  const { conflictId, ticket, fee, base, finished, reason, by, at } = low;
  const measured = tn(
    finished ? 'repair.attention.cancelFeeLow.price' : 'repair.attention.cancelFeeLow.storeFee',
    { amount: formatMoney(base) },
  );
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: Math.max(0, base - fee),
    ticketId: ticket.id,
    line: {
      what: ticket.complaint,
      value: formatMoney(fee),
      on: ticketLine(ticket),
      note: reason === null || reason === '' ? measured : `${measured} · ${reason}`,
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.cancelledAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * A servisan its technician could not repair: why, the fee when it costs one, the servisan, the
 * technician's own words and how many they gave up on lately, then who and when, with their photo.
 */
function unrepairableRow(flag: UnrepairableFlag, readAt: number): FlaggedRow {
  const { conflictId, ticket, photo, by, at, count } = flag;
  const fee = ticket.cancelFee ?? 0;
  const often =
    by === null || count === 0
      ? null
      : tn('repair.attention.unrepairable.count', { name: by, count });
  const words = ticket.outcomeNote?.trim() ?? '';
  // An owner may have opened it again since (Buka lagi).
  const standing = ticket.unrepairableReason !== null;
  return {
    conflictId,
    entityId: ticket.id,
    photo: photo === null ? null : photoThumbnailRef(photo),
    photoOf: 'damage',
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: standing ? ticket.quoteTotal : null,
    ticketId: ticket.id,
    line: {
      what:
        ticket.unrepairableReason !== null
          ? unrepairableReasonLabel(ticket.unrepairableReason)
          : tn('repair.attention.unrepairable.reopened'),
      value: standing && fee > 0 ? formatMoney(fee) : null,
      on: ticketLine(ticket),
      note:
        [...(standing && words !== '' ? [words] : []), ...(often === null ? [] : [often])].join(
          ' · ',
        ) || null,
      // The count already names the technician.
      meta: metaLine(often === null ? by : null, at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.closedAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/** A phone the shop damaged while repairing it: what broke, its cost, the servisan, who and when. */
function shopDamageRow(flag: ShopDamageFlag, readAt: number): FlaggedRow {
  const { conflictId, ticket, damage, said, changedBy, by, at } = flag;
  const unknown = damage !== null && damage.cost === null;
  const changed =
    said === null
      ? null
      : tn('repair.damage.saidFirst', { was: damageText(said), name: changedBy ?? '' }).trim();
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: damage?.cost ?? said?.cost ?? null,
    ticketId: ticket.id,
    line: {
      what: damage === null ? tn('repair.damage.takenAway') : damage.what,
      value: damage === null || damage.cost === null ? null : formatMoney(damage.cost),
      on: ticketLine(ticket),
      note: changed ?? (unknown ? tn('repair.damage.costUnknown') : null),
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }],
  };
}

/**
 * A part taken for a servisan after another device cancelled it: the parts still out on it, the
 * servisan, what to do (warning-coloured), then who took it and when.
 */
function partAfterCancelRow(taken: PartAfterCancel, readAt: number): FlaggedRow {
  const { conflictId, ticket, parts, by, at } = taken;
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: taken.cost,
    ticketId: ticket.id,
    line: {
      what:
        parts.length === 0
          ? tn('repair.attention.partAfterCancel.returned')
          : parts.map((part) => `${part.name}\u00a0×${String(part.out)}`).join(', '),
      value: null,
      on: ticketLine(ticket),
      note: tn('repair.attention.partAfterCancel.note'),
      noteWarns: true,
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: [
      ...(ticket.cancelledAt === null
        ? []
        : [
            {
              label: tn('repair.attention.fact.cancelledAt'),
              value: factDateTime(ticket.cancelledAt),
            },
          ]),
      { label: tn('repair.attention.partAfterCancel.takenAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * A claim finished as a failed part that nobody put into Rusak: the part, the servisan, what to do
 * (or that it is settled by now), then who finished it and when.
 */
function claimPartRow(claim: ClaimPartMissing, readAt: number): FlaggedRow {
  const { conflictId, ticket, reason, inRusak, by, at } = claim;
  const settled = inRusak
    ? tn('repair.attention.claimPart.inRusak')
    : reason?.reason === 'part'
      ? null
      : reason === null
        ? tn('repair.attention.claimPart.notFinished')
        : tn('repair.attention.claimPart.changed', { reason: claimReasonLabel(reason) });
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: null,
    ticketId: ticket.id,
    line: {
      what: reason?.part?.name ?? tn('repair.claimReason.part'),
      value: null,
      on: ticketLine(ticket),
      note: settled ?? tn('repair.attention.claimPart.note'),
      ...(settled === null ? { noteWarns: true as const } : {}),
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.finishedAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * A part or supplier whose pieces keep coming back faulty: which, that it is far more than usual
 * (how many, once {@link useFaultyCounts} has read it), then when it was noticed. The opened record
 * offers its report in Laporan.
 */
function oftenFaultyRow(found: OftenFaulty, readAt: number): FlaggedRow {
  return {
    faultyKind: found.kind,
    conflictId: found.conflictId,
    entityId: found.id,
    photo: null,
    label: found.name,
    at: found.at,
    stake: null,
    report: {
      id: 'returns',
      table: found.kind === 'supplier' ? 'returnSuppliers' : 'returnParts',
    },
    line: {
      what: found.name,
      value: null,
      on: null,
      note: tn(`repair.attention.oftenFaulty.${found.kind}`),
      noteWarns: true,
      meta: metaLine(null, found.at, readAt),
      tone: 'text',
    },
    facts: [{ label: tn('repair.attention.fact.noticedAt'), value: factDateTime(found.at) }],
  };
}

function accessoryRow(removal: AccessoryRemoval, readAt: number): FlaggedRow {
  const { conflictId, ticket, removed, by, at, reason } = removal;
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, removed].filter((part) => part !== '').join(' · '),
    at,
    stake: null,
    ticketId: ticket.id,
    line: {
      what: removed === '' ? ticket.ticketNumber : removed,
      value: null,
      on: ticketLine(ticket),
      note: reason,
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.removedAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * Another store's phone taken in here after that store recorded it back or lost: the phone and what
 * the repair is billed at, the servisan, then when that store closed it and who took it in.
 */
function storeJobBackRow(
  { conflictId, ticket, closedAt }: TakenBackStoreJob,
  readAt: number,
): FlaggedRow {
  const device = `${ticket.deviceBrand} ${ticket.deviceModel}`.trim();
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    label: [ticket.ticketNumber, device].filter((part) => part !== '').join(' · '),
    at: ticket.createdAt,
    stake: null,
    ticketId: ticket.id,
    line: {
      what: device,
      value: ticket.quoteTotal === 0 ? null : formatMoney(ticket.quoteTotal),
      on: ticketLine(ticket),
      note: tn('repair.attention.storeJobBack.note', { name: ticket.customerName }),
      meta: metaLine(null, ticket.createdAt, readAt),
      tone: 'text',
    },
    facts: [
      {
        label: tn('repair.attention.storeJobBack.takenIn'),
        value: factDateTime(ticket.createdAt),
      },
      ...(closedAt === null
        ? []
        : [
            {
              label: tn('repair.attention.storeJobBack.closed', { name: ticket.customerName }),
              value: factDateTime(closedAt),
            },
          ]),
    ],
  };
}

/**
 * A handover whose photo does not look like the intake photo: what the look saw, the servisan,
 * then who handed it back and when. The opened record shows the two photos side by side.
 */
function handoverPhotoRow(flag: HandoverPhotoFlag, readAt: number): FlaggedRow {
  const { conflictId, ticket, saw, before, after, by, at } = flag;
  return {
    conflictId,
    entityId: ticket.id,
    photo: null,
    compare: {
      before: before === null ? null : photoThumbnailRef(before),
      after: after === null ? null : photoThumbnailRef(after),
    },
    label: [ticket.ticketNumber, `${ticket.deviceBrand} ${ticket.deviceModel}`.trim()]
      .filter((part) => part !== '')
      .join(' · '),
    at,
    stake: null,
    ticketId: ticket.id,
    line: {
      what: tn(
        saw === 'otherPhone'
          ? 'repair.attention.handoverPhoto.otherPhone'
          : 'repair.attention.handoverPhoto.newDamage',
      ),
      value: null,
      on: ticketLine(ticket),
      note: tn('repair.attention.handoverPhoto.note'),
      meta: metaLine(by, at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.handoverPhoto.returnedAt'), value: factDateTime(at) },
      ...(by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: by }]),
    ],
  };
}

/**
 * A delivery that came in above the order: the parts over and by how many, the order and its
 * supplier, the receiver's note, then who received it and when. Each part's ordered and arrived
 * counts are in the opened record.
 */
function orderRow(delivery: OverDelivery, readAt: number): FlaggedRow {
  const { receipt, over } = delivery;
  const extra = over.reduce((sum, line) => sum + line.extra, 0);
  const parts = over.map((line) => line.name).join(', ');
  const sentBack = over.reduce((sum, line) => sum + line.returned, 0);
  return {
    conflictId: delivery.conflictId,
    entityId: receipt.id,
    label: delivery.orderNumber,
    photo: null,
    orderId: delivery.orderId,
    at: receipt.at,
    stake: null,
    line: {
      what: parts,
      value: tn(
        over.every((line) => line.ordered === 0)
          ? 'repair.attention.orderOver.unorderedValue'
          : 'repair.attention.orderOver.value',
        { count: extra },
      ),
      on: `${delivery.orderNumber} · ${delivery.supplierName}`,
      note:
        [
          delivery.cancelled ? tn('repair.attention.orderOver.cancelled') : null,
          sentBack === 0
            ? null
            : tn('repair.attention.orderOver.sentBackNote', { count: sentBack }),
          receipt.note,
        ]
          .filter(Boolean)
          .join(' ') || null,
      meta: metaLine(receipt.userName, receipt.at, readAt),
      tone: 'text',
    },
    facts: [
      // One part over (the usual case) reads as two short facts; several name each part.
      ...(over.length === 1
        ? [
            {
              label: tn('repair.attention.fact.ordered'),
              value:
                over[0]!.ordered === 0
                  ? tn('repair.attention.orderOver.never')
                  : String(over[0]!.ordered),
            },
            { label: tn('repair.attention.fact.arrived'), value: String(over[0]!.received) },
            ...(over[0]!.returned === 0
              ? []
              : [
                  {
                    label: tn('repair.attention.fact.sentBack'),
                    value: String(over[0]!.returned),
                  },
                ]),
          ]
        : over.map((line) => ({
            label: line.name,
            value:
              line.ordered === 0
                ? [
                    tn('repair.attention.orderOver.unordered', { received: line.received }),
                    ...(line.returned === 0
                      ? []
                      : [tn('repair.attention.orderOver.sentBack', { count: line.returned })]),
                  ].join(', ')
                : tn('repair.attention.orderOver.arrived', {
                    received: line.received,
                    ordered: line.ordered,
                  }),
          }))),
      { label: tn('repair.attention.fact.receivedAt'), value: factDateTime(receipt.at) },
      ...(receipt.userName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: receipt.userName }]),
    ],
  };
}

/**
 * A delivery the server repriced to its bill: the part with how much a piece moved, the price typed
 * at receiving against the bill's, then the order and who received it. The order opens to fix the
 * bill if the bill was the wrong one.
 */
function billPriceRow(delivery: RepricedDelivery, readAt: number): FlaggedRow {
  const moved = delivery.unitCost - delivery.typedCost;
  return {
    conflictId: delivery.conflictId,
    entityId: delivery.movementId,
    label: delivery.itemName,
    photo: null,
    orderId: delivery.orderId,
    at: delivery.receivedAt,
    stake: Math.abs(moved) * delivery.qty,
    line: {
      what: delivery.itemName,
      value: tn('repair.attention.billRepriced.value', {
        amount: `${moved > 0 ? '+' : '\u2212'}${formatMoney(Math.abs(moved))}`,
      }),
      on: `${delivery.orderNumber} · ${delivery.supplierName}`,
      // Both prices are what the owner weighs, so they read in text colour.
      note: tn('repair.attention.billRepriced.typed', {
        typed: formatMoney(delivery.typedCost),
        billed: formatMoney(delivery.unitCost),
      }),
      meta: metaLine(delivery.typedBy, delivery.receivedAt, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.arrived'), value: String(delivery.qty) },
      { label: tn('repair.attention.fact.receivedAt'), value: factDateTime(delivery.receivedAt) },
      ...(delivery.typedBy === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: delivery.typedBy }]),
    ],
  };
}

/**
 * A buy price typed far from the item's last one: both prices, then who typed it and when. The order
 * it came in on opens to put it right.
 */
function oddCostRow(odd: OddCost, readAt: number): FlaggedRow {
  return {
    conflictId: odd.conflictId,
    entityId: odd.movementId,
    label: odd.itemName,
    photo: null,
    orderId: odd.orderId ?? undefined,
    at: odd.typedAt,
    stake: Math.abs(odd.unitCost - odd.lastCost) * odd.qty,
    line: {
      what: odd.itemName,
      value: tn('repair.attention.billRepriced.value', { amount: formatMoney(odd.unitCost) }),
      on: tn('repair.attention.oddCosts.last', { last: formatMoney(odd.lastCost) }),
      note: null,
      meta: metaLine(odd.typedBy, odd.typedAt, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.arrived'), value: String(odd.qty) },
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(odd.typedAt) },
      ...(odd.typedBy === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: odd.typedBy }]),
    ],
  };
}

/**
 * A flagged clock: who and how far, or how far its time was from when it reached the server; clock in
 * or out, then when. The photo they took is in the opened record, with where the device was.
 */
function clockRow(flag: FarClock, readAt: number): FlaggedRow {
  const { conflictIds, clock, why, detectedAt, syncedAt } = flag;
  const [conflictId = '', ...otherConflictIds] = conflictIds;
  const copy = clockFarCopy(clock);
  const timeOff = why === 'timeOff' ? timeOffWhy(flag) : null;
  return {
    conflictId,
    otherConflictIds,
    entityId: clock.id,
    label: copy.name,
    photo: clock.photo,
    photoOf: 'person',
    at: clock.at,
    stake: null,
    line: {
      what: copy.name,
      value: timeOff?.value ?? copy.distance,
      on: copy.kind,
      note: timeOff?.note ?? null,
      meta: metaLine(null, clock.at, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(clock.at) },
      ...(why === 'timeOff'
        ? [
            { label: tn('repair.attention.clockFar.reachedAt'), value: factDateTime(detectedAt) },
            ...(syncedAt === null
              ? []
              : [
                  {
                    label: tn('repair.attention.arrivedLate.syncedAt'),
                    value: factDateTime(syncedAt),
                  },
                ]),
          ]
        : []),
      ...copy.facts,
    ],
  };
}

/**
 * A month's pay that paid more commission than was owed: whose, and how much went over as it reads
 * now; on it, which month and the commission paid; under it that the next pay takes it back.
 */
function commissionOverpaidRow(
  { conflictId, payout, detectedAt }: OverpaidCommission,
  readAt: number,
): FlaggedRow {
  const over = Math.max(0, -payout.owed);
  const name = payout.name ?? tn('repair.attention.commissionOverpaid.someone');
  return {
    conflictId,
    entityId: payout.id,
    payUserId: payout.userId,
    label: name,
    photo: null,
    at: payout.createdAt,
    stake: over,
    line: {
      what: name,
      value:
        over > 0
          ? tn('repair.attention.commissionOverpaid.value', { amount: formatMoney(over) })
          : tn('repair.attention.commissionOverpaid.settled'),
      on: tn('repair.attention.commissionOverpaid.paid', {
        month: monthText(payout.month),
        amount: formatMoney(payout.commission),
      }),
      ...(over > 0 ? { note: tn('repair.attention.commissionOverpaid.note') } : { note: null }),
      meta: metaLine(payout.createdByName, payout.createdAt, readAt),
      tone: payout.voidedAt === null ? 'text' : 'struck',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(payout.createdAt) },
      { label: tn('repair.attention.fact.arrivedAt'), value: factDateTime(detectedAt) },
      ...(payout.createdByName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: payout.createdByName }]),
    ],
  };
}

const PAY_OFFLINE_NOTE = {
  monthPaid: 'repair.attention.payOffline.monthPaid',
  salaryAboveTerms: 'repair.attention.payOffline.salaryChanged',
  salaryBelowTermsNote: 'repair.attention.payOffline.salaryChanged',
  bpjsNotAsSet: 'repair.attention.payOffline.bpjsChanged',
  taxNotAsSet: 'repair.attention.payOffline.taxChanged',
  bonusNotOpen: 'repair.attention.payOffline.bonusChanged',
  thrPaid: 'repair.attention.payOffline.thrPaid',
  thrChangedNote: 'repair.attention.payOffline.thrChanged',
  notStaff: 'repair.attention.payOffline.left',
} as const satisfies Record<PayoutStands | ExtraStands | AdvanceStands, RepairKey>;

/** The rupiah handed out beyond what was due, when one figure says it. */
function payOfflineStake(one: StandingPay): number | null {
  if (one.kind === 'advance') return one.advance.voidedAt === null ? one.advance.amount : null;
  if (one.kind === 'extra') {
    return one.why !== 'thrChangedNote' && one.extra.voidedAt === null ? one.extra.amount : null;
  }
  const { paid, salary, salarySet, voidedAt } = one.payout;
  if (voidedAt !== null) return null;
  if (one.why === 'monthPaid') return paid;
  return one.why === 'salaryAboveTerms' ? Math.max(0, salary - salarySet) : null;
}

/** How far off the salary paid was, when that is what changed; else what was handed over. */
function payOfflineValue(one: StandingPay): string {
  if (one.kind === 'advance') return formatMoney(one.advance.amount);
  if (one.kind === 'extra') return formatMoney(one.extra.amount);
  const { paid, salary, salarySet } = one.payout;
  const changed = one.why === 'salaryAboveTerms' || one.why === 'salaryBelowTermsNote';
  if (!changed || salary === salarySet) return formatMoney(paid);
  return tn(
    salary > salarySet ? 'repair.attention.payOffline.over' : 'repair.attention.payOffline.under',
    { amount: formatMoney(Math.abs(salary - salarySet)) },
  );
}

/**
 * Pay or kasbon recorded offline that another device's change made wrong: whose and how much went
 * out; under it, why it needs an owner. A cancelled one is struck, put right already.
 */
function payOfflineRow(one: StandingPay, readAt: number): FlaggedRow {
  const { conflictId, detectedAt } = one;
  const record =
    one.kind === 'payout' ? one.payout : one.kind === 'extra' ? one.extra : one.advance;
  const name = record.name ?? tn('repair.attention.payOffline.someone');
  const voided = record.voidedAt !== null;
  return {
    conflictId,
    entityId: record.id,
    payUserId: record.userId,
    label: name,
    photo: null,
    at: record.createdAt,
    stake: payOfflineStake(one),
    line: {
      what: name,
      value: payOfflineValue(one),
      on:
        one.kind === 'payout'
          ? tn('repair.attention.payOffline.pay', {
              month: monthText(one.payout.month),
              amount: formatMoney(one.payout.paid),
            })
          : one.kind === 'extra'
            ? tn(
                one.extra.kind === 'thr'
                  ? 'repair.attention.payOffline.thr'
                  : 'repair.attention.payOffline.bonus',
              )
            : tn('repair.attention.payOffline.kasbon'),
      ...(voided
        ? { note: null }
        : {
            note:
              one.kind === 'payout'
                ? tn(PAY_OFFLINE_NOTE[one.why], {
                    set: formatMoney(one.payout.salarySet),
                  })
                : one.kind === 'extra'
                  ? tn(PAY_OFFLINE_NOTE[one.why])
                  : tn(PAY_OFFLINE_NOTE[one.why], {
                      amount: formatMoney(one.advance.balance),
                    }),
            noteWarns: true as const,
          }),
      meta: metaLine(record.createdByName, record.createdAt, readAt),
      tone: voided ? 'struck' : 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(record.createdAt) },
      { label: tn('repair.attention.fact.arrivedAt'), value: factDateTime(detectedAt) },
      ...(record.createdByName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: record.createdByName }]),
    ],
  };
}

/**
 * Kasbon paid back beyond what was handed out: whose, and how much the store owes them now; under it
 * what to do: give it back and cancel the payment in Gaji. Who took it and when are its facts.
 */
function kasbonOverpaidRow(
  { conflictId, repayment, detectedAt }: OverpaidKasbon,
  readAt: number,
): FlaggedRow {
  const over = Math.max(0, -repayment.balance);
  const name = repayment.name ?? tn('repair.attention.kasbonOverpaid.someone');
  return {
    conflictId,
    entityId: repayment.id,
    payUserId: repayment.userId,
    label: name,
    photo: null,
    at: repayment.createdAt,
    stake: over,
    line: {
      what: name,
      value:
        over > 0
          ? tn('repair.attention.kasbonOverpaid.value', { amount: formatMoney(over) })
          : tn('repair.attention.kasbonOverpaid.settled'),
      on: tn('repair.attention.kasbonOverpaid.paid', { amount: formatMoney(repayment.amount) }),
      ...(over > 0
        ? { note: tn('repair.attention.kasbonOverpaid.note'), noteWarns: true as const }
        : { note: null }),
      meta: metaLine(repayment.createdByName, repayment.createdAt, readAt),
      tone: 'text',
    },
    facts: [
      { label: tn('repair.attention.fact.recordedAt'), value: factDateTime(repayment.createdAt) },
      { label: tn('repair.attention.fact.arrivedAt'), value: factDateTime(detectedAt) },
      ...(repayment.createdByName === null
        ? []
        : [{ label: tn('repair.attention.fact.by'), value: repayment.createdByName }]),
    ],
  };
}

/**
 * A Kiriman flagged: the parts written off as lost, those a voided arrival had counted in, or broken ones
 * another store sent back or charged to this one, with how many; the Kiriman; why; then who did it and when. A voided arrival also says who received it.
 */
function transferRow(
  { conflictId, otherConflictIds, record }: FlaggedTransfer,
  readAt: number,
): FlaggedRow {
  const count = record.lines.reduce((sum, line) => sum + line.qty, 0);
  const parts = record.lines.map((line) => line.name).join(', ');
  const lost = record.kind === 'lost';
  const voided = record.kind === 'arrivalVoided';
  return {
    conflictId,
    otherConflictIds,
    entityId: record.id,
    record: { kind: TRANSFER_RECORD_KIND, id: record.transferId },
    label: record.transferNumber,
    photo: null,
    at: record.at,
    stake: null,
    line: {
      what: parts === '' ? record.transferNumber : parts,
      value: tn(
        lost
          ? 'repair.attention.transferLost.value'
          : voided
            ? 'repair.attention.arrivalVoided.value'
            : record.kind === 'rusakCharged'
              ? 'repair.attention.rusakBack.charged'
              : 'repair.attention.rusakBack.value',
        {
          count,
        },
      ),
      on: record.transferNumber,
      note: record.reason,
      meta: metaLine(record.userName, record.at, readAt),
      tone: 'text',
    },
    facts: [
      // Several parts name each; one reads in the row already.
      ...(record.lines.length > 1
        ? record.lines.map((line) => ({ label: line.name, value: String(line.qty) }))
        : []),
      ...(record.arrivedAt === null
        ? []
        : [
            {
              label: tn('repair.attention.fact.receivedAt'),
              value: factDateTime(record.arrivedAt),
            },
            ...(record.arrivedByName === null
              ? []
              : [
                  {
                    label: tn('repair.attention.arrivalVoided.receivedBy'),
                    value: record.arrivedByName,
                  },
                ]),
          ]),
      {
        label: tn(
          lost
            ? 'repair.attention.transferLost.recordedAt'
            : voided
              ? 'repair.attention.fact.cancelledAt'
              : 'repair.attention.fact.receivedAt',
        ),
        value: factDateTime(record.at),
      },
      ...(record.userName === null
        ? []
        : [
            {
              label: tn(
                lost
                  ? 'repair.attention.fact.by'
                  : voided
                    ? 'repair.attention.arrivalVoided.cancelledBy'
                    : 'repair.attention.arrivalVoided.receivedBy',
              ),
              value: record.userName,
            },
          ]),
    ],
  };
}

/** A span of time in its largest whole unit: "40 menit", "5 jam", "3 hari". */
function spanText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return tn('repair.attention.arrivedLate.minutes', { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return tn('repair.attention.arrivedLate.hours', { count: hours });
  return tn('repair.attention.arrivedLate.days', { count: Math.round(hours / 24) });
}

/**
 * What the owner checks: a change stamped before its phone last synced was made after that sync, so
 * the phone's clock was set back; else how long after the deadline it arrived.
 */
function arrivedLateNote(late: ArrivedLate): string {
  if (late.syncedAt !== null && late.syncedAt > late.at) {
    return tn('repair.attention.arrivedLate.clockBack');
  }
  return late.deadline === null
    ? tn('repair.attention.arrivedLate.noteNoDeadline')
    : tn('repair.attention.arrivedLate.note', { span: spanText(late.arrivedAt - late.deadline) });
}

/**
 * A change that reached the server after its deadline: what it was and on what, how long its phone
 * had been offline before, its deadline, then who made it and when. The opened record lays the four
 * times side by side.
 */
function arrivedLateRow(late: ArrivedLate, readAt: number): FlaggedRow {
  const what = tn(
    late.kind === 'return'
      ? 'repair.attention.arrivedLate.return'
      : 'repair.attention.arrivedLate.claim',
  );
  return {
    conflictId: late.conflictId,
    entityId: late.entityId,
    record: late.record,
    label: `${what} ${late.number}`,
    photo: null,
    at: late.at,
    stake: null,
    line: {
      what,
      value:
        late.syncedAt === null
          ? null
          : tn('repair.attention.arrivedLate.offline', {
              span: spanText(late.arrivedAt - late.syncedAt),
            }),
      on: late.subject === null ? late.number : unbrokenParts(`${late.number} · ${late.subject}`),
      note: arrivedLateNote(late),
      noteWarns: true,
      meta: metaLine(late.by, late.at, readAt),
      tone: 'text',
    },
    // In the order they happened, so the gap reads as what it was.
    facts: [
      ...(late.syncedAt === null
        ? []
        : [
            {
              label: tn('repair.attention.arrivedLate.syncedAt'),
              value: factDateTime(late.syncedAt),
            },
          ]),
      { label: tn('repair.attention.arrivedLate.madeAt'), value: factDateTime(late.at) },
      ...(late.deadline === null
        ? []
        : [
            {
              label: tn('repair.attention.arrivedLate.deadline'),
              value: factDateTime(late.deadline),
            },
          ]),
      { label: tn('repair.attention.arrivedLate.arrivedAt'), value: factDateTime(late.arrivedAt) },
      ...(late.by === null ? [] : [{ label: tn('repair.attention.fact.by'), value: late.by }]),
    ],
  };
}

/** The flagged records this person may check, grouped by kind, empty kinds left out. */
/** This store's average cost a piece of each part; none for whoever may not read costs. */
async function readPieceCosts(
  inventory: RepairRuntime['inventory'],
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (inventory?.hasPermission(INVENTORY_PERMISSION.readCost) !== true) return new Map();
  const costs = await Promise.all(
    [...new Set(itemIds)].map(async (itemId) => {
      const average = (await inventory.query('itemCost', { itemId })).rows[0]?.average ?? null;
      return average === null ? [] : [[itemId, average] as const];
    }),
  );
  return new Map(costs.flat());
}

async function readFlagged(rt: RepairRuntime, now: number): Promise<readonly FlaggedGroup[]> {
  const [
    paidAfterCancel,
    paidTwice,
    refundedTwice,
    quoteSoldTwice,
    dayLimit,
    cash,
    countRedone,
    cardAfterMatch,
    voidedAfterMatch,
    recurringTwice,
    cashOutBackdated,
    accountClosed,
    refundedUnheard,
    refundedForRefused,
    takenOffTwice,
    refundedTooMuch,
    outsideJobMissing,
    nota,
    stock,
    oddCount,
    rusak,
    price,
    noRepairType,
    cancelFee,
    partAfterCancel,
    claimPart,
    oftenFaulty,
    accessory,
    storeJobBack,
    unrepairable,
    damaged,
    handoverPhoto,
    order,
    billPrice,
    oddCost,
    clock,
    kasbon,
    commission,
    payOffline,
    transfers,
    arrivedLate,
    twoDevices,
  ] = await Promise.all([
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.paidAfterCancel),
    readPaidTwice(rt.money, rt.conflicts),
    readPaidTwice(rt.money, rt.conflicts, 'refundedTwice'),
    readQuotesSoldTwice(rt, rt.conflicts),
    readDayLimitPassed(rt, rt.conflicts),
    readCountChanges(rt.money, rt.conflicts),
    readCountsShrunk(rt.money, rt.conflicts),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.cardAfterMatch),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.voidedAfterMatch),
    readRecurringTwice(rt.money, rt.conflicts),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.cashOutBackdated),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.accountClosed),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.refundedUnheard),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.refundedForRefused),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.takenOffTwice),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.refundedTooMuch),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.outsideJobMissing),
    readCountChanges(rt.money, rt.conflicts, MONEY_CONFLICT_KEY.notaMismatch),
    readFlaggedCounts(rt.inventory, rt.conflicts, INVENTORY_CONFLICT_KEY.stockLowered),
    readFlaggedCounts(rt.inventory, rt.conflicts, INVENTORY_CONFLICT_KEY.oddCount),
    readIntoRusak(rt.inventory, rt.conflicts),
    readBelowList(rt, rt.conflicts),
    readNoRepairType(rt, rt.conflicts),
    readCancelFeesLow(rt, rt.conflicts),
    readPartsAfterCancel(rt, rt.conflicts),
    readClaimPartsMissing(rt, rt.conflicts),
    readOftenFaulty(rt.inventory, rt.purchasing, rt.conflicts),
    readAccessoryRemovals(rt, rt.conflicts),
    readTakenBackStoreJobs(rt, rt.conflicts),
    readUnrepairable(rt, rt.conflicts, now),
    readShopDamage(rt, rt.conflicts),
    readHandoverPhotoFlags(rt, rt.conflicts),
    opensPurchasing(rt.inventory, rt.purchasing)
      ? readOverDeliveries(rt.purchasing, rt.conflicts)
      : null,
    opensPurchasing(rt.inventory, rt.purchasing)
      ? readRepricedDeliveries(rt.purchasing, rt.conflicts)
      : null,
    readOddCosts(rt.inventory, rt.purchasing, rt.conflicts),
    readFarClocks(rt.pay, rt.conflicts),
    readOverpaidKasbon(rt.pay, rt.conflicts),
    readOverpaidCommission(rt.pay, rt.conflicts, now),
    readStandingPay(rt.pay, rt.conflicts, now),
    readFlaggedTransfers(rt.inventory, rt.conflicts),
    readArrivedLate(rt, rt.conflicts),
    readTwoDeviceChanges(rt, rt.conflicts),
  ]);
  const costs = await readPieceCosts(
    rt.inventory,
    [...(stock ?? []), ...(oddCount ?? []), ...(rusak ?? [])].map(
      ({ movement }) => movement.itemId,
    ),
  );
  const worth = ({ itemId, qty }: { readonly itemId: string; readonly qty: number }) => {
    const cost = costs.get(itemId);
    return cost === undefined ? null : cost * Math.abs(qty);
  };
  // Oldest first by the time each row shows, as requests are.
  const byTime = (rows: FlaggedRow[]): FlaggedRow[] => rows.sort((a, b) => a.at - b.at);
  const groups: FlaggedGroup[] = [
    {
      kind: 'paidAfterCancel',
      rows: byTime((paidAfterCancel ?? []).map((change) => paidAfterCancelRow(change, now))),
    },
    {
      kind: 'paidTwice',
      rows: byTime((paidTwice ?? []).map((twice) => paidTwiceRow(twice, now))),
    },
    {
      kind: 'refundedTwice',
      rows: byTime((refundedTwice ?? []).map((twice) => refundedTwiceRow(twice, now))),
    },
    {
      kind: 'quoteSoldTwice',
      rows: byTime((quoteSoldTwice ?? []).map((twice) => quoteSoldTwiceRow(twice, now))),
    },
    {
      kind: 'dayLimit',
      rows: byTime((dayLimit ?? []).map((passed) => dayLimitRow(passed, now))),
    },
    { kind: 'cash', rows: byTime((cash ?? []).map((change) => cashRow(change, now))) },
    {
      kind: 'countRedone',
      rows: byTime((countRedone ?? []).map((change) => countRedoneRow(change, now))),
    },
    {
      kind: 'cardAfterMatch',
      rows: byTime((cardAfterMatch ?? []).map((change) => cardAfterMatchRow(change, now))),
    },
    {
      kind: 'voidedAfterMatch',
      rows: byTime((voidedAfterMatch ?? []).map((change) => voidedAfterMatchRow(change, now))),
    },
    {
      kind: 'recurringTwice',
      rows: byTime((recurringTwice ?? []).map((twice) => recurringTwiceRow(twice, now))),
    },
    {
      kind: 'cashOutBackdated',
      rows: byTime((cashOutBackdated ?? []).map((change) => cashOutBackdatedRow(change, now))),
    },
    {
      kind: 'accountClosed',
      rows: byTime((accountClosed ?? []).map((change) => accountClosedRow(change, now))),
    },
    {
      kind: 'refundedUnheard',
      rows: byTime((refundedUnheard ?? []).map((change) => refundedUnheardRow(change, now))),
    },
    {
      kind: 'refundedForRefused',
      rows: byTime((refundedForRefused ?? []).map((change) => refundedForRefusedRow(change, now))),
    },
    {
      kind: 'takenOffTwice',
      rows: byTime((takenOffTwice ?? []).map((change) => takenOffTwiceRow(change, now))),
    },
    {
      kind: 'refundedTooMuch',
      rows: byTime((refundedTooMuch ?? []).map((change) => refundedTooMuchRow(change, now))),
    },
    {
      kind: 'outsideJobMissing',
      rows: byTime((outsideJobMissing ?? []).map((change) => outsideJobMissingRow(change, now))),
    },
    { kind: 'nota', rows: byTime((nota ?? []).map((change) => notaRow(change, now))) },
    {
      kind: 'stock',
      rows: byTime((stock ?? []).map((count) => stockRow(count, now, worth(count.movement)))),
    },
    {
      kind: 'rusak',
      rows: byTime(
        (rusak ?? []).map((move) =>
          rusakRow(
            move,
            now,
            rt.inventory?.hasPermission(INVENTORY_PERMISSION.restoreRusak) === true,
            worth(move.movement),
          ),
        ),
      ),
    },
    { kind: 'price', rows: byTime((price ?? []).map((ticket) => priceRow(ticket, now))) },
    {
      kind: 'noRepairType',
      rows: byTime((noRepairType ?? []).map((ticket) => noRepairTypeRow(ticket, now))),
    },
    {
      kind: 'cancelFee',
      rows: byTime((cancelFee ?? []).map((low) => cancelFeeRow(low, now))),
    },
    {
      kind: 'partAfterCancel',
      rows: byTime((partAfterCancel ?? []).map((taken) => partAfterCancelRow(taken, now))),
    },
    {
      kind: 'claimPart',
      rows: byTime((claimPart ?? []).map((claim) => claimPartRow(claim, now))),
    },
    {
      kind: 'oftenFaulty',
      rows: byTime((oftenFaulty ?? []).map((found) => oftenFaultyRow(found, now))),
    },
    {
      kind: 'accessory',
      rows: byTime((accessory ?? []).map((removal) => accessoryRow(removal, now))),
    },
    {
      kind: 'storeJobBack',
      rows: byTime((storeJobBack ?? []).map((job) => storeJobBackRow(job, now))),
    },
    {
      kind: 'unrepairable',
      rows: byTime((unrepairable ?? []).map((flag) => unrepairableRow(flag, now))),
    },
    {
      kind: 'shopDamage',
      rows: byTime((damaged ?? []).map((flag) => shopDamageRow(flag, now))),
    },
    {
      kind: 'handoverPhoto',
      rows: byTime((handoverPhoto ?? []).map((flag) => handoverPhotoRow(flag, now))),
    },
    { kind: 'order', rows: byTime((order ?? []).map((delivery) => orderRow(delivery, now))) },
    {
      kind: 'billPrice',
      rows: byTime((billPrice ?? []).map((delivery) => billPriceRow(delivery, now))),
    },
    { kind: 'oddCost', rows: byTime((oddCost ?? []).map((odd) => oddCostRow(odd, now))) },
    { kind: 'clock', rows: byTime((clock ?? []).map((far) => clockRow(far, now))) },
    {
      kind: 'kasbonOverpaid',
      rows: byTime((kasbon ?? []).map((over) => kasbonOverpaidRow(over, now))),
    },
    {
      kind: 'commissionOverpaid',
      rows: byTime((commission ?? []).map((over) => commissionOverpaidRow(over, now))),
    },
    {
      kind: 'payOffline',
      rows: byTime((payOffline ?? []).map((one) => payOfflineRow(one, now))),
    },
    {
      kind: 'transferLost',
      rows: byTime((transfers?.lost ?? []).map((one) => transferRow(one, now))),
    },
    {
      kind: 'arrivalVoided',
      rows: byTime((transfers?.arrivalVoided ?? []).map((one) => transferRow(one, now))),
    },
    {
      kind: 'rusakBack',
      rows: byTime(
        (transfers?.rusakBack ?? []).map((one) => ({
          ...transferRow(one, now),
          // What came broken from another store is claimed here, so its owner says why it broke.
          ...(one.record.rusak === null
            ? {}
            : {
                rusak: {
                  ...one.record.rusak,
                  mayChange:
                    rt.inventory?.hasPermission(INVENTORY_PERMISSION.restoreRusak) === true,
                },
              }),
        })),
      ),
    },
    {
      kind: 'arrivedLate',
      rows: byTime((arrivedLate ?? []).map((late) => arrivedLateRow(late, now))),
    },
    {
      kind: 'twoDevices',
      rows: byTime((twoDevices ?? []).map((change) => twoDevicesRow(change, now))),
    },
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/** The pages of open orders read to count the partly received ones; enough for any real store. */
const ORDER_PAGE = 200;
const ORDER_PAGES_MAX = 5;

/**
 * Everything Perlu dicek lists except the prices under the margin, which need what parts cost: on
 * a store's device that comes down only after the owner signs in, and nothing else waits for it.
 */
export async function readAttention(rt: RepairRuntime, now: number): Promise<Attention> {
  const waiting = await readToAnswer(rt, now);
  // Every servisan a request is on, read a page of ids at a time.
  const ids = [...new Set(waiting.map((row) => row.targetId))];
  const tickets: TicketSummaryRow[] = [];
  for (let at = 0; at < ids.length; at += APPROVALS_VIEW_MAX) {
    const page = await rt.query('listTickets', {
      filter: { ids: ids.slice(at, at + APPROVALS_VIEW_MAX) },
      sort: 'createdAt.desc',
      limit: APPROVALS_VIEW_MAX,
    });
    tickets.push(...page.rows);
  }
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const placesOf = await cashOutPlaces(rt, waiting);
  const kasbonOf = await kasbonsAsked(rt, waiting);
  // Oldest first: whoever asked first has waited longest.
  const requests = [...waiting]
    .sort((a, b) => a.requestedAt - b.requestedAt)
    .map((request) => ({
      request,
      ticket: byId.get(request.targetId) ?? null,
      places: placesOf(request),
      kasbon: kasbonOf.get(request.id),
    }));

  const can = readerAbilities(rt);
  let uncollected: number | null = null;
  if (flagsUncollected(can)) {
    const days = (await rt.query('uncollectedDays', {})).rows[0]!.days;
    uncollected =
      (
        await rt.query('countTickets', {
          filter: boardFilter('uncollected', rt.userId, uncollectedBefore(days, now)),
        })
      ).rows[0]?.count ?? 0;
  }

  // Out as long as makes a servisan late: a phone sent out yesterday is nothing to check yet.
  const late = (await rt.query('lateDays', {})).rows[0]!.days;
  const outside =
    (
      await rt.query('countTickets', {
        filter: { ...boardFilter('outside', rt.userId, 0), outBefore: lateBefore(late, now) },
      })
    ).rows[0]?.count ?? 0;
  const missing = flagsMissing(can)
    ? ((
        await rt.query('countTickets', {
          filter: boardFilter('missing', rt.userId, 0),
        })
      ).rows[0]?.count ?? 0)
    : null;

  const inventory = rt.inventory;
  const belowZero =
    inventory?.hasPermission(INVENTORY_PERMISSION.manageItems) === true
      ? ((await inventory.query('countBelowZero', {})).rows[0]?.count ?? 0)
      : null;

  const purchasing = rt.purchasing;
  let partlyReceived: number | null = null;
  let ordersOverdue: number | null = null;
  if (purchasing !== undefined && opensPurchasing(inventory, purchasing)) {
    let open: OrderRow[] = [];
    let offset = 0;
    for (let n = 0; n < ORDER_PAGES_MAX; n += 1) {
      const page = await purchasing.query('listOrders', {
        filter: 'open',
        now,
        limit: ORDER_PAGE,
        offset,
      });
      open = [...open, ...page.rows];
      if (page.nextCursor === null) break;
      offset = Number(page.nextCursor);
    }
    partlyReceived = open.filter((order) => order.stage === 'partial').length;
    ordersOverdue = open.filter((order) => order.overdueDays !== null).length;
  }

  // Only "over" and broken pieces wait on the sender: what is still on its way waits on the
  // receiving store.
  const settled = await readSettled(inventory);
  const transfersOver = settled?.filter((row) => row.stage === 'over').length ?? null;
  const transfersBroken = settled?.filter((row) => row.brokenQty > 0).length ?? null;

  // Late ones wait on whoever sends or receives them: they chase the carrier or the other store.
  const transfersLate =
    inventory !== undefined &&
    (inventory.hasPermission(INVENTORY_PERMISSION.transfer) ||
      inventory.hasPermission(INVENTORY_PERMISSION.receive))
      ? (await inventory.query('listTransfers', { direction: 'all', filter: 'open' })).rows.filter(
          (row) => transferLate(row, now),
        ).length
      : null;

  const approvesOpnames = inventory?.hasPermission(INVENTORY_PERMISSION.approveOpname) === true;
  const opnameWaiting =
    approvesOpnames && inventory !== undefined ? await readOpnameWaiting(inventory) : null;
  // Approved opnames whose stock changes did not all arrive: shown to whoever approves.
  const opnameUnapplied =
    approvesOpnames && inventory !== undefined
      ? (await inventory.query('listOpnames', {})).rows.filter((row) => row.unapplied > 0).length
      : null;

  const sales = rt.sales;
  const keepsTerms = sales?.hasPermission(SALES_PERMISSION.setCustomerCategory) === true;
  const bon =
    keepsTerms && sales !== undefined && sales !== null ? await readBon(sales, now) : null;

  const outsidePay = recordsCosts(rt.money)
    ? (await rt.query('outsideJobs', { ticketId: null })).rows
    : null;

  const recurring = recordsCosts(rt.money)
    ? ((await rt.money.query('recurringDue', { at: now })).rows as readonly RecurringDue[])
    : null;

  const handovers = await readHandovers(rt.money);
  const thr = await readThrToPay(rt.pay, now);

  const kasDifference = rt.money.hasPermission(MONEY_PERMISSION.adjustCash)
    ? await readKasDifferences(rt.money)
    : null;

  const wrongGrades = can.warrantyException ? await readWrongGrades(rt, now) : null;
  const flagged = await readFlagged(rt, now);

  return {
    requests,
    outsidePay,
    wrongGrades,
    uncollected,
    missing,
    outside,
    belowZero,
    partlyReceived,
    ordersOverdue,
    transfersOver,
    transfersBroken,
    transfersLate,
    opnameWaiting,
    opnameUnapplied,
    bon,
    recurring,
    handovers,
    thr,
    kasDifference: kasDifference?.drawers ?? null,
    kasDifferenceAmount: kasDifference?.amount ?? null,
    kasOpening: kasDifference?.openings ?? null,
    claims: await readClaimReminders(inventory, purchasing, now),
    flagged,
    margins: null,
    incomplete: null,
  };
}

/** The THR of the people working here now that is near its last day; null for who does not pay it. */
async function readThrToPay(
  pay: RepairRuntime['pay'],
  now: number,
): Promise<readonly ThrToPayRow[] | null> {
  if (
    pay === undefined ||
    !pay.hasPermission(PAY_PERMISSION.manage) ||
    !pay.hasPermission(PAY_PERMISSION.read)
  ) {
    return null;
  }
  const former = await pay.formerStaff();
  const departed = departedOf(former, now);
  const { rows } = await pay.query('thrToPay', { at: now, departed });
  return rows.filter(
    (row) =>
      departed[row.userId] !== undefined ||
      pay.colleagueHasPermission(row.userId, PAY_PERMISSION.own),
  );
}

/** Customers past their bon's due date or above their limit, the longest overdue first. */
async function readBon(
  sales: NonNullable<RepairRuntime['sales']>,
  now: number,
): Promise<readonly BonCustomer[]> {
  const [overdue, over] = await Promise.all([
    sales.query('bonOverdue', { now }),
    sales.query('bonOverLimit', {}),
  ]);
  const overOf = new Map(over.rows.map((row) => [row.customerId, row]));
  const rows: BonCustomer[] = overdue.rows.map((row) => {
    const limit = overOf.get(row.customerId);
    return {
      customerId: row.customerId,
      name: row.name,
      overdue: row.bonOverdue,
      dueAt: row.bonDueAt,
      overLimit: limit === undefined ? null : { owed: limit.bonOwed, limit: limit.bonLimit },
    };
  });
  const listed = new Set(rows.map((row) => row.customerId));
  for (const row of over.rows) {
    if (listed.has(row.customerId)) continue;
    rows.push({
      customerId: row.customerId,
      name: row.name,
      overdue: 0,
      dueAt: null,
      overLimit: { owed: row.bonOwed, limit: row.bonLimit },
    });
  }
  return rows;
}

/** The store's drawers whose latest count is off and still waits to be settled, and by how much. */
async function readKasDifferences(
  money: RepairRuntime['money'],
): Promise<{ readonly drawers: number; readonly amount: number; readonly openings: number }> {
  const drawers = (await money.query('drawers', {})).rows.filter((row) => row.active);
  let waiting = 0;
  let amount = 0;
  let openings = 0;
  for (const drawer of drawers) {
    const read = (await money.query('cashDrawer', { drawer: drawer.ref })).rows[0];
    const count = read === undefined ? null : differenceToSettle(read.counts);
    if (count === null) continue;
    if (isOpeningMoney(count)) {
      openings += 1;
      continue;
    }
    waiting += 1;
    amount += Math.abs(count.difference - count.opening);
  }
  return { drawers: waiting, amount, openings };
}

/** 1 when the store's open opname waits on an owner's approval, else 0. */
async function readSettled(inventory: RepairRuntime['inventory']) {
  return inventory?.hasPermission(INVENTORY_PERMISSION.settleTransfer) === true
    ? (await inventory.query('listTransfers', { direction: 'out', filter: 'open' })).rows
    : null;
}

async function readOpnameWaiting(
  inventory: NonNullable<RepairRuntime['inventory']>,
): Promise<number> {
  const opname = (await inventory.query('currentOpname', {})).rows[0];
  return opname !== undefined && waitsOnApprover(opname) ? 1 : 0;
}

/**
 * The servisans holding a recent part whose Kualitas is none of their agreed grades, newest take
 * first. Only parts with a Kualitas are judged, and only their servisans are read.
 */
export async function readWrongGrades(rt: RepairRuntime, now: number): Promise<WrongGradeTicket[]> {
  const inventory = rt.inventory;
  if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return [];
  const taken: readonly TakenFieldValueRow[] = (
    await inventory.query('takenFieldValues', {
      useKind: 'repair_ticket',
      fieldLabel: GRADE_FIELD_LABEL,
      since: gradeCheckSince(now),
    })
  ).rows.filter((row) => row.values.length > 0);
  const ids = [...new Set(taken.map((row) => row.useId))];
  const flagged = new Map<string, Omit<WrongGradeTicket, 'ticket' | 'takenAt'>>();
  for (let at = 0; at < ids.length; at += TICKET_GRADES_MAX) {
    const page = await rt.query('ticketGrades', { ids: ids.slice(at, at + TICKET_GRADES_MAX) });
    for (const ticket of page.rows) {
      const parts = wrongGradeParts(ticket, taken);
      if (parts.length > 0) flagged.set(ticket.id, { agreed: agreedTypes(ticket), parts });
    }
  }
  const lastTaken = (id: string): number =>
    Math.max(...taken.filter((row) => row.useId === id).map((row) => row.lastTakenAt));
  const flaggedIds = [...flagged.keys()].sort((a, b) => lastTaken(b) - lastTaken(a));
  const out: WrongGradeTicket[] = [];
  for (let at = 0; at < flaggedIds.length; at += APPROVALS_VIEW_MAX) {
    const page = await rt.query('listTickets', {
      filter: { ids: flaggedIds.slice(at, at + APPROVALS_VIEW_MAX) },
      sort: 'createdAt.desc',
      limit: APPROVALS_VIEW_MAX,
    });
    for (const ticket of page.rows) {
      out.push({ ticket, takenAt: lastTaken(ticket.id), ...flagged.get(ticket.id)! });
    }
  }
  return out.sort((a, b) => lastTaken(b.ticket.id) - lastTaken(a.ticket.id));
}

/** The other things Perlu dicek counts, each opening where it is worked off. */
export const ATTENTION_COUNTS = [
  'missing',
  'outside',
  'uncollected',
  'belowZero',
  'ordersOverdue',
  'partlyReceived',
  'transfersOver',
  'transfersBroken',
  'transfersLate',
  'opnameWaiting',
  'opnameUnapplied',
  'kasDifference',
  'kasOpening',
  'refused',
] as const;
export type AttentionCount = (typeof ATTENTION_COUNTS)[number];

export const ATTENTION_COUNT_KEY: Readonly<Record<AttentionCount, RepairKey>> = {
  missing: 'repair.attention.missing',
  outside: 'repair.attention.outside',
  uncollected: 'repair.attention.uncollected',
  belowZero: 'repair.attention.belowZero',
  ordersOverdue: 'repair.attention.ordersOverdue',
  partlyReceived: 'repair.attention.partlyReceived',
  transfersOver: 'repair.attention.transfersOver',
  transfersBroken: 'repair.attention.transfersBroken',
  transfersLate: 'repair.attention.transfersLate',
  opnameWaiting: 'repair.attention.opnameWaiting',
  opnameUnapplied: 'repair.attention.opnameUnapplied',
  kasDifference: 'repair.attention.kasDifference',
  kasOpening: 'repair.attention.kasOpening',
  refused: 'repair.attention.refused',
};

/** How many wait, with what they are, for the PC's Jumlah column, where a bare number says little. */
export const ATTENTION_COUNTED_KEY: Readonly<Record<AttentionCount, RepairKey>> = {
  missing: 'repair.attention.counted.phones',
  outside: 'repair.attention.counted.phones',
  uncollected: 'repair.attention.counted.phones',
  belowZero: 'repair.attention.counted.items',
  ordersOverdue: 'repair.attention.counted.orders',
  partlyReceived: 'repair.attention.counted.orders',
  transfersOver: 'repair.attention.counted.transfers',
  transfersBroken: 'repair.attention.counted.transfers',
  transfersLate: 'repair.attention.counted.transfers',
  opnameWaiting: 'repair.attention.counted.opnames',
  opnameUnapplied: 'repair.attention.counted.opnames',
  kasDifference: 'repair.attention.counted.drawers',
  kasOpening: 'repair.attention.counted.drawers',
  refused: 'repair.attention.counted.changes',
};

/**
 * The lists a store visit works on (owner decision 2026-12-11): each is an owner's decision on a
 * record (settling a Selisih kas, approving an opname, settling a Kiriman), which a visit writes
 * there. The rest need hands at the store and stay with its own devices.
 */
export const VISIT_DECIDES: ReadonlySet<AttentionCount> = new Set<AttentionCount>([
  'kasDifference',
  'kasOpening',
  'opnameWaiting',
  'opnameUnapplied',
  'transfersOver',
  'transfersBroken',
]);

/** How many of `key` wait; `refused` is this person's own refused changes, which the shell knows. */
export function attentionCount(key: AttentionCount, attention: Attention, refused: number): number {
  switch (key) {
    case 'missing':
      return attention.missing ?? 0;
    case 'outside':
      return attention.outside ?? 0;
    case 'uncollected':
      return attention.uncollected ?? 0;
    case 'belowZero':
      return attention.belowZero ?? 0;
    case 'ordersOverdue':
      return attention.ordersOverdue ?? 0;
    case 'partlyReceived':
      return attention.partlyReceived ?? 0;
    case 'transfersOver':
      return attention.transfersOver ?? 0;
    case 'transfersBroken':
      return attention.transfersBroken ?? 0;
    case 'transfersLate':
      return attention.transfersLate ?? 0;
    case 'opnameWaiting':
      return attention.opnameWaiting ?? 0;
    case 'opnameUnapplied':
      return attention.opnameUnapplied ?? 0;
    case 'kasDifference':
      return attention.kasDifference ?? 0;
    case 'kasOpening':
      return attention.kasOpening ?? 0;
    case 'refused':
      return refused;
  }
}

/**
 * Perlu dicek on the phone and the PC. `prices` is null once the prices under the margin are in the
 * list; until then it is why they are not (still coming down, or no internet).
 */
export function useAttention(
  now: () => number,
  key: string,
): {
  readonly query: QueryState<Attention>;
  readonly prices: Exclude<QueryState<never>, { status: 'ready' }> | null;
} {
  const read = useFaultyCounts(useRepairQuery((rt) => readAttention(rt, now()), key));
  const margins = useRepairQuery((rt) => readMarginFlags(rt, now()), `${key}:margins`);
  const flags = margins.status === 'ready' ? margins.data : null;
  // Bills and buy prices reach a store's device with the owner too, so nothing waits for these either.
  const deliveries = useRepairQuery(
    (rt) => readIncompleteDeliveries(rt.purchasing),
    `${key}:incomplete`,
  );
  const incomplete = deliveries.status === 'ready' ? deliveries.data : null;
  const query = useMemo(
    (): QueryState<Attention> =>
      read.status === 'ready' && (flags !== null || incomplete !== null)
        ? { ...read, data: { ...read.data, margins: flags, incomplete } }
        : read,
    [read, flags, incomplete],
  );
  return { query, prices: margins.status === 'ready' ? null : margins };
}

/** The line under Perlu dicek's rows while the prices under the margin are not among them. */
export function pricesWaitText(prices: {
  readonly status: string;
  readonly code?: string;
}): string {
  if (prices.status === 'loading') return tn('repair.attention.margins.checking');
  if (prices.code === 'NOT_ON_DEVICE') return tn('repair.attention.margins.offline');
  const unchecked = tn('repair.attention.margins.unchecked');
  return prices.code === 'PIN_REFUSED'
    ? `${unchecked} ${translateErrorCode(prices.code)}`
    : unchecked;
}

/** Perlu dicek with how many came back beside each "Sering rusak", once the server says. */
function useFaultyCounts(query: QueryState<Attention>): QueryState<Attention> {
  const { purchasing } = useRepairRuntime();
  const asks =
    query.status === 'ready' && query.data.flagged.some((group) => group.kind === 'oftenFaulty');
  const counts = useFaultCounts(asks ? purchasing?.oftenFaulty : undefined);
  return useMemo(() => {
    if (query.status !== 'ready' || counts === null) return query;
    const counted = (row: FlaggedRow): FlaggedRow => {
      const found = counts[row.faultyKind === 'supplier' ? 'suppliers' : 'items'].find(
        (one) => one.id === row.entityId,
      );
      if (found === undefined) return row;
      const { faulty, used } = found;
      // Pieces fitted before the days counted may outnumber those used in them.
      const note =
        used > faulty
          ? tn('repair.attention.oftenFaulty.counted', { faulty, used, days: counts.days })
          : tn('repair.attention.oftenFaulty.times', { faulty, days: counts.days });
      return { ...row, line: { ...row.line, note } };
    };
    const flagged = query.data.flagged.map((group) =>
      group.kind === 'oftenFaulty' ? { ...group, rows: group.rows.map(counted) } : group,
    );
    return { ...query, data: { ...query.data, flagged } };
  }, [query, counts]);
}

/** Whether anything waits at all: an empty Perlu dicek says so instead of showing empty sections. */
export function attentionEmpty(attention: Attention, refused: number): boolean {
  return (
    attention.requests.length === 0 &&
    attention.flagged.length === 0 &&
    (attention.margins ?? []).length === 0 &&
    (attention.incomplete ?? []).length === 0 &&
    (attention.wrongGrades ?? []).length === 0 &&
    (attention.bon ?? []).length === 0 &&
    (attention.outsidePay ?? []).length === 0 &&
    (attention.recurring ?? []).length === 0 &&
    (attention.handovers ?? []).length === 0 &&
    (attention.thr ?? []).length === 0 &&
    (attention.claims?.claims ?? []).length === 0 &&
    (attention.claims?.unanswered ?? []).length === 0 &&
    ATTENTION_COUNTS.every((key) => attentionCount(key, attention, refused) === 0)
  );
}

/** Marks every flag of a record checked: a second one left standing would bring it back. */
async function acknowledgeFlags(
  conflicts: NonNullable<ReturnType<typeof useRepairRuntime>['conflicts']>,
  row: Pick<FlaggedRow, 'conflictId' | 'otherConflictIds'>,
): Promise<void> {
  for (const conflictId of [row.conflictId, ...(row.otherConflictIds ?? [])]) {
    await conflicts.run('acknowledgeConflict', { conflictId, note: null });
  }
}

/**
 * Marking a flagged record checked, for Perlu dicek on the phone and the PC: one at a time,
 * refused where the server would refuse it, and `onDone` once it is recorded so the list reads again.
 */
export function useMarkCountChecked(onDone: () => void): {
  readonly runner: ActionRunner;
  readonly mark: (row: FlaggedRow) => Promise<void>;
} {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const mark = async (row: FlaggedRow): Promise<void> => {
    const conflicts = runtime.conflicts;
    if (conflicts === undefined) return;
    const done = await runner.run(async () => {
      await acknowledgeFlags(conflicts, row);
      return true;
    });
    if (done === undefined) return;
    say(tn('repair.attention.countChanges.checked'));
    onDone();
  };
  return { runner, mark };
}

/**
 * An owner's word on why parts in Rusak broke, from the opened "Masuk Rusak" record: saved at once
 * when another cause is picked, and shown as picked while the list reads again. Whether it may be
 * changed is the op's rule, on the device and the server.
 */
export function useChangeRusakCause(onDone: () => void): {
  readonly runner: ActionRunner;
  /** The cause to show for a row: the one just picked, or the recorded one. */
  readonly causeOf: (row: FlaggedRow) => RusakCause | null;
  readonly change: (row: FlaggedRow, cause: RusakCause) => void;
} {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const [picked, setPicked] = useState<ReadonlyMap<string, RusakCause>>(new Map());
  const shown = (row: FlaggedRow): RusakCause | null =>
    picked.get(row.entityId) ?? row.rusak?.cause ?? null;
  const change = (row: FlaggedRow, cause: RusakCause): void => {
    const inventory = runtime.inventory;
    const before = shown(row);
    if (inventory === undefined || cause === before) return;
    const record = async (to: RusakCause): Promise<true> => {
      for (const movementId of row.rusak?.movementIds ?? []) {
        await inventory.run('changeRusakCause', { movementId, cause: to });
      }
      return true;
    };
    void runner
      .run(() => record(cause))
      .then((done) => {
        if (done === undefined) return;
        setPicked((was) => new Map(was).set(row.entityId, cause));
        // Batalkan records the cause it had; a move that never had one cannot go back to none.
        const undo =
          before === null
            ? undefined
            : async (): Promise<void> => {
                await record(before);
                setPicked((was) => new Map(was).set(row.entityId, before));
                onDone();
              };
        say(ti('inventory.rusak.causeChanged'), undo, [row.entityId]);
        onDone();
      });
  };
  return { runner, causeOf: shown, change };
}

/**
 * Every flagged record of a kind marked checked at once, after the owner has looked down the list: each
 * its own acknowledgement the server checks, said in one toast. There is no Batalkan (a checked
 * record cannot be unchecked), so the screens ask first.
 */
export function useMarkAllCountsChecked(onDone: () => void): {
  readonly bulk: BulkRunner;
  readonly markAll: (rows: readonly FlaggedRow[]) => void;
} {
  const runtime = useRepairRuntime();
  const bulk = useBulkRunner();
  const { say } = useDoneNote();
  const markAll = (rows: readonly FlaggedRow[]): void => {
    const conflicts = runtime.conflicts;
    if (conflicts === undefined) return;
    void bulk
      .run(
        rows.map((row) => ({ id: row.conflictId, name: row.label })),
        async (conflictId) => {
          const row = rows.find((one) => one.conflictId === conflictId);
          if (row !== undefined) await acknowledgeFlags(conflicts, row);
        },
      )
      .then((outcome) => {
        if (outcome === null) return;
        if (outcome.done.length > 0) {
          say(tn('repair.attention.countChanges.checkedAll', { count: outcome.done.length }));
        }
        onDone();
      });
  };
  return { bulk, markAll };
}

/** `A-0012 · Budi · Samsung Galaxy A14`: which servisan a row is on. */
export function ticketLine(
  ticket: Pick<TicketSummaryRow, 'ticketNumber' | 'customerName' | 'deviceBrand' | 'deviceModel'>,
): string {
  return [
    ticket.ticketNumber,
    ticket.customerName,
    [ticket.deviceBrand, ticket.deviceModel].filter((s) => s !== '').join(' '),
  ]
    .filter((s) => s !== '')
    .join(' · ');
}

/** Cash someone handed to the owner: who, how much and when, and whether it is still missing. */
function handoverLine(entry: MoneyEntryRow, readAt: number): AttentionLine {
  const missing = entry.checkedOutcome === 'missing';
  return {
    what: entry.createdByName ?? tm(CASH_MOVE_LABEL.withdrawal),
    value: formatMoney(entry.amount),
    on: null,
    note: tn(
      missing ? 'repair.attention.handoverMissing.flagged' : 'repair.attention.handover.ask',
    ),
    meta: attentionTime(entry.createdAt, readAt),
    tone: missing ? 'warning' : 'text',
  };
}

/**
 * The kinds of row in Perlu dicek, in the order the phone and the PC offer them to read one at a
 * time. All of them together are ranked by `rankedAttention`.
 */
export const ATTENTION_SECTIONS = [
  'requests',
  'handover',
  'handoverMissing',
  'wrongGrades',
  'bon',
  'outsidePay',
  'recurring',
  'thr',
  'claimSoon',
  'unanswered',
  'paidAfterCancel',
  'paidTwice',
  'refundedTwice',
  'quoteSoldTwice',
  'dayLimit',
  'cash',
  'countRedone',
  'cardAfterMatch',
  'voidedAfterMatch',
  'recurringTwice',
  'cashOutBackdated',
  'accountClosed',
  'refundedUnheard',
  'refundedForRefused',
  'takenOffTwice',
  'refundedTooMuch',
  'outsideJobMissing',
  'nota',
  'stock',
  'oddCount',
  'rusak',
  'price',
  'noRepairType',
  'cancelFee',
  'partAfterCancel',
  'claimPart',
  'oftenFaulty',
  'margins',
  'accessory',
  'storeJobBack',
  'unrepairable',
  'shopDamage',
  'handoverPhoto',
  'order',
  'incomplete',
  'billPrice',
  'oddCost',
  'clock',
  'kasbonOverpaid',
  'commissionOverpaid',
  'payOffline',
  'transferLost',
  'arrivalVoided',
  'rusakBack',
  'arrivedLate',
  'twoDevices',
] as const;
export type AttentionSection = (typeof ATTENTION_SECTIONS)[number];

/** Each section's title and the testID segment of its rows (its section adds an "s"). */
export const ATTENTION_SECTION_COPY: Readonly<
  Record<AttentionSection, { readonly title: RepairKey; readonly id: string }>
> = {
  requests: { title: 'repair.attention.requests', id: 'request' },
  wrongGrades: { title: 'repair.attention.wrongGrades', id: 'wrongGrade' },
  bon: { title: 'repair.attention.bon.title', id: 'bonCustomer' },
  outsidePay: { title: 'repair.attention.outsidePay.title', id: 'outsidePay' },
  recurring: { title: 'repair.attention.recurring.title', id: 'recurringCost' },
  handover: { title: 'repair.attention.handover.title', id: 'handover' },
  handoverMissing: { title: 'repair.attention.handoverMissing.title', id: 'handoverMissing' },
  thr: { title: 'repair.attention.thr.title', id: 'thr' },
  claimSoon: { title: 'repair.attention.claimSoon.title', id: 'claimSoon' },
  unanswered: { title: 'repair.attention.unanswered.title', id: 'unanswered' },
  paidAfterCancel: { title: 'repair.attention.paidAfterCancel.title', id: 'paidAfterCancel' },
  paidTwice: { title: 'repair.attention.paidTwice.title', id: 'paidTwice' },
  refundedTwice: { title: 'repair.attention.refundedTwice.title', id: 'refundedTwice' },
  quoteSoldTwice: { title: 'repair.attention.quoteSoldTwice.title', id: 'quoteSoldTwice' },
  dayLimit: { title: 'repair.attention.dayLimit.title', id: 'dayLimit' },
  cash: { title: 'repair.attention.countChanges.title', id: 'countChange' },
  countRedone: { title: 'repair.attention.countRedone.title', id: 'countRedone' },
  cardAfterMatch: { title: 'repair.attention.cardAfterMatch.title', id: 'cardAfterMatch' },
  voidedAfterMatch: { title: 'repair.attention.voidedAfterMatch.title', id: 'voidedAfterMatch' },
  recurringTwice: { title: 'repair.attention.recurringTwice.title', id: 'recurringTwice' },
  cashOutBackdated: { title: 'repair.attention.cashOutBackdated.title', id: 'cashOutBackdated' },
  accountClosed: { title: 'repair.attention.accountClosed.title', id: 'accountClosed' },
  refundedUnheard: { title: 'repair.attention.refundedUnheard.title', id: 'refundedUnheard' },
  refundedForRefused: {
    title: 'repair.attention.refundedForRefused.title',
    id: 'refundedForRefused',
  },
  takenOffTwice: { title: 'repair.attention.takenOffTwice.title', id: 'takenOffTwice' },
  refundedTooMuch: { title: 'repair.attention.refundedTooMuch.title', id: 'refundedTooMuch' },
  outsideJobMissing: {
    title: 'repair.attention.outsideJobMissing.title',
    id: 'outsideJobMissing',
  },
  nota: { title: 'repair.attention.notaMismatch.title', id: 'notaMismatch' },
  stock: { title: 'repair.attention.loweredCounts.title', id: 'loweredCount' },
  oddCount: { title: 'repair.attention.oddCounts.title', id: 'oddCount' },
  rusak: { title: 'repair.attention.intoRusak.title', id: 'intoRusak' },
  price: { title: 'repair.attention.belowList.title', id: 'belowList' },
  noRepairType: { title: 'repair.attention.noRepairType.title', id: 'noRepairType' },
  cancelFee: { title: 'repair.attention.cancelFeeLow.title', id: 'cancelFeeLow' },
  partAfterCancel: { title: 'repair.attention.partAfterCancel.title', id: 'partAfterCancel' },
  claimPart: { title: 'repair.attention.claimPart.title', id: 'claimPart' },
  oftenFaulty: { title: 'repair.attention.oftenFaulty.title', id: 'oftenFaulty' },
  accessory: { title: 'repair.attention.accessoryRemoved.title', id: 'accessoryRemoved' },
  storeJobBack: { title: 'repair.attention.storeJobBack.title', id: 'storeJobBack' },
  unrepairable: { title: 'repair.attention.unrepairable.title', id: 'unrepairable' },
  shopDamage: { title: 'repair.damage.title', id: 'shopDamage' },
  handoverPhoto: { title: 'repair.attention.handoverPhoto.title', id: 'handoverPhoto' },
  margins: { title: 'repair.attention.margins.title', id: 'margin' },
  order: { title: 'repair.attention.orderOver.title', id: 'orderOver' },
  incomplete: { title: 'repair.attention.incomplete.title', id: 'incomplete' },
  billPrice: { title: 'repair.attention.billRepriced.title', id: 'billRepriced' },
  oddCost: { title: 'repair.attention.oddCosts.title', id: 'oddCost' },
  clock: { title: 'repair.attention.clockFar.title', id: 'clockFar' },
  kasbonOverpaid: { title: 'repair.attention.kasbonOverpaid.title', id: 'kasbonOverpaid' },
  commissionOverpaid: {
    title: 'repair.attention.commissionOverpaid.title',
    id: 'commissionOverpaid',
  },
  payOffline: { title: 'repair.attention.payOffline.title', id: 'payOffline' },
  transferLost: { title: 'repair.attention.transferLost.title', id: 'transferLost' },
  arrivalVoided: { title: 'repair.attention.arrivalVoided.title', id: 'arrivalVoided' },
  rusakBack: { title: 'repair.attention.rusakBack.title', id: 'rusakBack' },
  arrivedLate: { title: 'repair.attention.arrivedLate.title', id: 'arrivedLate' },
  twoDevices: { title: 'repair.attention.twoDevices.title', id: 'twoDevice' },
};

/** One row of a section, with what it opens. */
export type AttentionItem = AttentionRank & AttentionRecord;

/** What ranks a row among all the others (`rankedAttention`). */
interface AttentionRank {
  /** The rupiah that may be lost on it; null when no one can put a figure on it. */
  readonly stake: number | null;
  /** Since when it waits. */
  readonly since: number;
}

type AttentionRecord =
  | {
      readonly section: 'requests';
      readonly id: string;
      readonly line: AttentionLine;
      readonly request: AttentionRequest;
    }
  | {
      readonly section: 'wrongGrades';
      readonly id: string;
      readonly line: AttentionLine;
      readonly ticket: WrongGradeTicket;
    }
  | {
      readonly section: FlaggedKind;
      readonly id: string;
      readonly line: AttentionLine;
      readonly flagged: FlaggedRow;
    }
  | {
      readonly section: 'bon';
      readonly id: string;
      readonly line: AttentionLine;
      readonly bon: BonCustomer;
    }
  | {
      readonly section: 'outsidePay';
      readonly id: string;
      readonly line: AttentionLine;
      readonly job: OutsideJobMoney;
    }
  | {
      readonly section: 'incomplete';
      readonly id: string;
      readonly line: AttentionLine;
      readonly delivery: IncompleteDeliveryRow;
    }
  | {
      readonly section: 'recurring';
      readonly id: string;
      readonly line: AttentionLine;
      readonly due: RecurringDue;
    }
  | {
      readonly section: 'handover';
      readonly id: string;
      readonly line: AttentionLine;
      readonly entry: MoneyEntryRow;
    }
  | {
      readonly section: 'handoverMissing';
      readonly id: string;
      readonly line: AttentionLine;
      readonly entry: MoneyEntryRow;
    }
  | {
      readonly section: 'thr';
      readonly id: string;
      readonly line: AttentionLine;
      readonly thr: ThrToPayRow;
    }
  | {
      readonly section: 'margins';
      readonly id: string;
      readonly line: AttentionLine;
      readonly margin: MarginFlag;
    }
  | {
      readonly section: 'claimSoon';
      readonly id: string;
      readonly line: AttentionLine;
      readonly claim: ClaimGroup;
    }
  | {
      readonly section: 'unanswered';
      readonly id: string;
      readonly line: AttentionLine;
      readonly waiting: ReturnRow;
    };

export interface AttentionGroup {
  readonly section: AttentionSection;
  readonly items: readonly AttentionItem[];
}

/** A request as a row: what is asked and its amount, the servisan, why, then who asked and when. */
function requestLine(row: AttentionRequest, readAt: number): AttentionLine {
  const { request, ticket, places } = row;
  const description = describeAttentionRequest(row);
  return {
    what: ta(approvalKindKey(request.kind)),
    value: description.amount,
    // A cash-out is on a drawer: what it is and where it leaves from. A servisan request whose
    // servisan this device does not hold says so; any other request (a sale's return) says what it
    // is about, with its lines.
    on:
      places !== null
        ? [
            description.title,
            cashOutCategoryName(places),
            places.from,
            places.to === null ? null : tm('money.cashOut.toAccount', { account: places.to }),
          ]
            .filter((part) => part !== null)
            .join(' · ')
        : ticket !== null
          ? ticketLine(ticket)
          : ((isOwnDayApproval(request) ? description.title : request.targetName) ??
            (request.kind in repairApprovalKinds
              ? t('core.errors.NOT_ON_DEVICE')
              : request.subject === null
                ? description.title
                : [description.title, ...description.notes].join(' · '))),
    // The reason is what the owner decides on, so it reads in text colour, not with who and when.
    note: request.reason,
    // A forgotten clock or leave is its own person's ask, named in what it is about already.
    meta: metaLine(
      isOwnDayApproval(request) ? null : request.requestedByName,
      request.requestedAt,
      readAt,
    ),
    tone: 'text',
  };
}

/** A part in another Kualitas: what was taken, warning-coloured, the servisan, what was agreed, then
 * the technician and when. */
function wrongGradeLine(row: WrongGradeTicket, readAt: number): AttentionLine {
  return {
    what: row.parts.map(wrongPartText).join(', '),
    value: null,
    on: ticketLine(row.ticket),
    note: wrongGradeLines(row.parts, row.agreed).agreed,
    meta: metaLine(row.ticket.technicianName, row.takenAt, readAt),
    tone: 'warning',
  };
}

/**
 * A price under the margin: the repair and its price now, the phones with the part and what it
 * costs now, then the margin left against the minimum, in text colour since that is what the owner
 * weighs. No one did anything, so there is no who and when.
 */
/**
 * A customer's bon to follow up: their name with what is overdue (or owed, when only above the
 * limit), how long it is late, the limit passed, then when it fell due.
 */
function bonLine(bon: BonCustomer, readAt: number): AttentionLine {
  const late = bon.dueAt === null ? null : Math.max(0, daysBefore(bon.dueAt, readAt));
  const over =
    bon.overLimit === null
      ? null
      : tn('repair.attention.bon.overLimit', { limit: formatMoney(bon.overLimit.limit) });
  const lateText =
    late === null
      ? null
      : late === 0
        ? tn('repair.attention.bon.dueToday')
        : tn('repair.attention.bon.late', { days: late });
  return {
    what: bon.name,
    value: formatMoney(bon.overdue > 0 ? bon.overdue : (bon.overLimit?.owed ?? 0)),
    // Overdue reads as what went wrong; a limit passed too sits above it.
    on: lateText === null ? null : over,
    note: lateText ?? over,
    noteWarns: true,
    meta: '',
    tone: 'text',
  };
}

/** Noon of a monthly cost's due day, in the store's time. */
function recurringDueAt(due: RecurringDue): number {
  return Date.parse(`${due.dueOn}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/**
 * A month of a monthly cost still to pay: what it is and what it usually costs, then its due date,
 * or once the month is past how many days late it is, in warning colour.
 */
export function recurringLine(due: RecurringDue, readAt: number): AttentionLine {
  const copy = recurringDueCopy(due);
  return {
    what: copy.title,
    value: copy.amount,
    // The due date names its month already. A past month says how late it is, in words too.
    on: null,
    ...(isLate(due, readAt)
      ? {
          note: tn('repair.attention.bon.late', {
            days: daysBefore(recurringDueAt(due), readAt),
          }),
          noteWarns: true as const,
        }
      : { note: copy.since }),
    meta: '',
    tone: 'text',
  };
}

/** A THR to be paid: whose, how much, for which holiday, and by when, in warning colour. */
export function thrLine(row: ThrToPayRow): AttentionLine {
  const facts = thrFacts(row);
  return {
    what: tn('repair.attention.thr.what', {
      name: row.name ?? tn('repair.attention.payOffline.someone'),
    }),
    value: facts.amount,
    on: facts.holiday,
    note: thrNotice(row),
    noteWarns: true,
    meta: '',
    tone: 'text',
  };
}

/** Goods here without a price or a bill: whose, on which order, what is missing, and who took them in. */
function incompleteLine(delivery: IncompleteDeliveryRow, readAt: number): AttentionLine {
  const { unpriced, unbilled } = delivery;
  return {
    what: delivery.supplierName,
    value: null,
    on: delivery.orderNumber,
    note: tn(
      unpriced > 0 && unbilled > 0
        ? 'repair.attention.incomplete.both'
        : unpriced > 0
          ? 'repair.attention.incomplete.price'
          : 'repair.attention.incomplete.bill',
    ),
    noteWarns: true,
    meta: metaLine(delivery.receivedBy, delivery.receivedAt, readAt),
    tone: 'text',
  };
}

/** An outside technician's repair to price, pay or look at: who, what is left, and its servisan. */
function outsidePayLine(job: OutsideJobMoney): AttentionLine {
  const left = job.price === null ? null : Math.abs(job.price - job.paid);
  return {
    what: tn(
      job.stage === 'unpriced'
        ? 'repair.attention.outsidePay.unpriced'
        : job.stage === 'overpaid'
          ? 'repair.attention.outsidePay.overpaid'
          : 'repair.attention.outsidePay.owed',
      { name: job.technician },
    ),
    value: left === null ? null : formatMoney(left),
    on: ticketLine({ ...job, customerName: '' }),
    note: null,
    meta: tn(`repair.attention.outsidePay.${job.lost ? 'handed' : 'back'}`, {
      day: formatDayInText(job.backAt),
    }),
    tone: job.stage === 'overpaid' ? 'warning' : 'text',
  };
}

/**
 * A supplier's claim running out: the supplier and how many pieces, the parts, then the soonest
 * deadline as its chip, red once it has passed. Nobody did anything, so there is no who and when.
 */
function claimLine(group: ClaimGroup, readAt: number): AttentionLine {
  const chip = claimChip(group.lots[0]!, readAt);
  return {
    what: group.supplierName ?? tp('purchasing.claim.unknownSupplier'),
    value: tp('purchasing.attention.claimSoon.value', { count: group.pieces }),
    on: [...new Set(group.lots.map((lot) => lot.itemName))].join(' · '),
    note: chip?.label ?? null,
    noteChip: chip?.tone === 'danger' ? 'danger' : 'warning',
    meta: '',
    tone: 'text',
  };
}

/** A return still at its supplier: who has it and how many pieces, its number, and how long ago. */
function unansweredLine(row: ReturnRow, readAt: number): AttentionLine {
  return {
    what: row.supplierName,
    value: tp('purchasing.attention.unanswered.value', { count: row.open }),
    on: row.returnNumber,
    note: tp('purchasing.attention.unanswered.sent', { days: daysBefore(row.sentAt, readAt) }),
    noteWarns: true,
    meta: '',
    tone: 'text',
  };
}

export function marginLine({ row, title, phones }: MarginFlag): AttentionLine {
  return {
    what: title,
    value: formatMoney(row.row.amount),
    on: [phones, marginPart(row)].filter((part) => part !== '').join(' · '),
    note: marginDetail(row),
    meta: '',
    tone: 'text',
  };
}

/** The row a tapped notification opens: the request, or the record this flag is on, once it is here. */
export function askedItem(
  attention: Attention,
  readAt: number,
  id: string,
): AttentionItem | undefined {
  return attentionGroups(attention, readAt)
    .flatMap((group) => group.items)
    .find((item) =>
      item.section === 'requests'
        ? item.request.request.id === id
        : 'flagged' in item && item.flagged.conflictId === id,
    );
}

/** The sections with something in them, in `ATTENTION_SECTIONS` order, each row ready to draw. */
export function attentionGroups(attention: Attention, readAt: number): readonly AttentionGroup[] {
  const groups: AttentionGroup[] = [
    {
      section: 'requests',
      items: attention.requests.map((request) => ({
        section: 'requests' as const,
        id: request.request.id,
        line: requestLine(request, readAt),
        stake: null,
        since: request.request.requestedAt,
        request,
      })),
    },
    {
      section: 'wrongGrades',
      items: (attention.wrongGrades ?? []).map((ticket) => ({
        section: 'wrongGrades' as const,
        id: ticket.ticket.id,
        line: wrongGradeLine(ticket, readAt),
        stake: null,
        since: ticket.takenAt,
        ticket,
      })),
    },
    {
      section: 'bon',
      items: (attention.bon ?? []).map((bon) => ({
        section: 'bon' as const,
        id: bon.customerId,
        line: bonLine(bon, readAt),
        stake: bon.overdue > 0 ? bon.overdue : (bon.overLimit?.owed ?? 0),
        since: bon.dueAt ?? readAt,
        bon,
      })),
    },
    {
      section: 'outsidePay',
      items: (attention.outsidePay ?? []).map((job) => ({
        section: 'outsidePay' as const,
        id: job.id,
        line: outsidePayLine(job),
        stake: null,
        since: job.backAt,
        job,
      })),
    },
    {
      section: 'incomplete',
      items: (attention.incomplete ?? []).map((delivery) => ({
        section: 'incomplete' as const,
        id: delivery.id,
        line: incompleteLine(delivery, readAt),
        stake: null,
        since: delivery.receivedAt,
        delivery,
      })),
    },
    {
      section: 'recurring',
      items: (attention.recurring ?? []).map((due) => ({
        section: 'recurring' as const,
        id: `${due.cost.id}.${due.month}`,
        line: recurringLine(due, readAt),
        stake: null,
        since: recurringDueAt(due),
        due,
      })),
    },
    ...(['handover', 'handoverMissing'] as const).map((section) => ({
      section,
      items: (attention.handovers ?? [])
        .filter((entry) => (entry.checkedOutcome === 'missing') === (section === 'handoverMissing'))
        .map((entry) => ({
          section,
          id: entry.id,
          line: handoverLine(entry, readAt),
          stake: entry.amount,
          since: entry.createdAt,
          entry,
        })),
    })),
    {
      section: 'thr',
      items: (attention.thr ?? []).map((row) => ({
        section: 'thr' as const,
        id: row.userId,
        line: thrLine(row),
        stake: null,
        since: Date.parse(`${row.deadline}T12:00:00Z`) - STORE_UTC_OFFSET_MS,
        thr: row,
      })),
    },
    {
      section: 'margins',
      items: (attention.margins ?? []).map((margin) => ({
        section: 'margins' as const,
        id: margin.row.id,
        line: marginLine(margin),
        // Nothing is lost on it yet: it is what the next repair leaves.
        stake: null,
        since: readAt,
        margin,
      })),
    },
    {
      section: 'claimSoon',
      items: (attention.claims?.claims ?? []).map((claim) => ({
        section: 'claimSoon' as const,
        id: claim.key,
        line: claimLine(claim, readAt),
        stake: null,
        since: readAt,
        claim,
      })),
    },
    {
      section: 'unanswered',
      items: (attention.claims?.unanswered ?? []).map((waiting) => ({
        section: 'unanswered' as const,
        id: waiting.id,
        line: unansweredLine(waiting, readAt),
        stake: null,
        since: waiting.sentAt,
        waiting,
      })),
    },
    ...attention.flagged.map((group) => ({
      section: group.kind,
      items: group.rows.map((flagged) => ({
        section: group.kind,
        id: flagged.entityId,
        line: flagged.line,
        stake: flagged.stake,
        since: flagged.at,
        flagged,
      })),
    })),
  ];
  return ATTENTION_SECTIONS.flatMap((section) =>
    groups.filter((group) => group.section === section && group.items.length > 0),
  );
}
