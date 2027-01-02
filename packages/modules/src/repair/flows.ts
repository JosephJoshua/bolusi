// Pure decisions behind the repair screens on every client (phone today, desktop next): which
// tickets a board view shows, what a user may do next on a ticket, and how an intake draft becomes
// an `openTicket` input. Platform-free so each client reuses them and each rule is tested directly.
import { AUTH_PERMISSION, PLATFORM_PERMISSION } from '@bolusi/core';
import { formatPhone } from '@bolusi/i18n';
import type { MediaRefMime, ThumbnailRef, VideoMime } from '@bolusi/schemas';
import {
  storeClock,
  storeDayBounds,
  storeTime,
  zMediaRef,
  zVideoRef,
  type StoreHours,
} from '@bolusi/schemas';
import { z } from 'zod';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { dayClock, reminderStep, type ReminderStep } from './reminders.js';
import type { StorePlaces } from './places.js';
import {
  acceptsRupiahText as acceptsRupiahTextUpTo,
  parseRupiah as parseRupiahUpTo,
} from '../shared/rupiah.js';
import { splitViews, type SplitViews } from '../shared/split-views.js';
import type { PartUse } from '../inventory/part-use.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import {
  chosenMethod,
  depositExceeded,
  type PaymentDeposit,
  methodMissing,
  NO_METHOD,
  referenceMissing,
} from '../money/payment-entry.js';
import type { PaymentAccountRow } from '../money/queries.js';
import type { ApprovalSubject } from '../approvals/kinds.js';
import type { ApprovalRow } from '../approvals/queries.js';
import type { MoneyTarget } from '../money/kas.js';
import type { VideoMediaRef } from '../screen-kit/media.js';
import type { CorrectTicketDetailsInput, OpenTicketInput } from './commands.js';
import { agreedRisks, zAgreedRisks } from './agreed-risks.js';
import { shopDamage } from './shop-damage.js';
import { imeiInvalid, phoneInvalid } from './contact.js';
import { REPAIR_DOCUMENT_KIND, ticketCharge } from './money-document.js';
import { tn, type RepairKey } from './i18n.js';
import {
  CHECKLIST_STATES,
  IN_PROGRESS_OUTCOMES,
  LATE_OUTCOMES,
  MAX_LINE_AMOUNT,
  QUOTE_LINE_KINDS,
  REPAIR_OP,
  REPAIR_PERMISSION,
  isOwnershipVideoSlot,
  workPhotoStage,
  type ChecklistState,
  type QuoteLineKind,
  type RepairOutcome,
  type SlipPage,
  type WorkPhotoStage,
  REPAIR_APPROVAL_KIND,
  CANCEL_KINDS,
} from './constants.js';
import {
  gradeChoices,
  readyDays,
  warrantyUntil,
  type GradePicks,
  type IntakeOption,
  type IntakeOptionLists,
} from './intake-options.js';
import type { DonorPhone } from '../inventory/queries.js';
import { belowList } from './listed-quote.js';
import { releasableFrom, standingOf, stepAllowed } from './machine.js';
import { choiceWaits } from './price-choices.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { SCREEN_LOCK_KINDS, decodeScreenLock, encodeScreenLock } from './screen-lock.js';
import type { BookingRow } from './bookings.queries.js';
import type {
  ListTicketsInput,
  QuoteLineRow,
  TicketDetailRow,
  TicketPhotoRow,
  TicketSummaryRow,
} from './queries.js';
import { currentHours, NO_HOURS_SET, openDayFrom, openOn } from './store-hours.js';
import { installMixed, installPartsProblem, installsPart } from './install-job.js';

// ── board ─────────────────────────────────────────────────────────────────────────────────────

export const BOARD_VIEWS = [
  'active',
  'mine',
  'unassigned',
  'late',
  'pickup',
  'remind',
  'uncollected',
  'inStore',
  'outside',
  'missing',
  'returned',
  'review',
  'cancelled',
] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];

/**
 * The status a view's name already says ("Siap diambil" is finished work): its rows show a status
 * chip only when theirs differs, such as a cancelled phone waiting to go back.
 */
export const VIEW_STATUS: Readonly<Partial<Record<BoardView, TicketStatus>>> = {
  pickup: 'repaired',
  remind: 'repaired',
  uncollected: 'repaired',
  outside: 'outside',
  returned: 'returned',
  cancelled: 'cancelled',
};

/** What an empty view says: what is not there, never a generic "no data". */
export const BOARD_EMPTY_KEY = {
  active: 'repair.board.empty.active',
  mine: 'repair.board.empty.mine',
  unassigned: 'repair.board.empty.unassigned',
  late: 'repair.board.empty.late',
  pickup: 'repair.board.empty.pickup',
  remind: 'repair.board.empty.remind',
  uncollected: 'repair.board.empty.uncollected',
  inStore: 'repair.board.empty.inStore',
  outside: 'repair.board.empty.outside',
  missing: 'repair.board.empty.missing',
  returned: 'repair.board.empty.returned',
  review: 'repair.board.empty.review',
  cancelled: 'repair.board.empty.cancelled',
} as const satisfies Record<BoardView, RepairKey>;

const BOARD_VIEW_KEY = {
  active: 'repair.board.view.active',
  mine: 'repair.board.view.mine',
  unassigned: 'repair.board.view.unassigned',
  late: 'repair.board.view.late',
  pickup: 'repair.board.view.pickup',
  remind: 'repair.board.view.remind',
  uncollected: 'repair.board.view.uncollected',
  inStore: 'repair.board.view.inStore',
  outside: 'repair.board.view.outside',
  missing: 'repair.board.view.missing',
  returned: 'repair.board.view.returned',
  review: 'repair.board.view.review',
  cancelled: 'repair.board.view.cancelled',
} as const satisfies Record<BoardView, RepairKey>;

/** How many servisan wait in the views that carry a count on their tab. */
export interface BoardCounts {
  /** Phones done or cancelled and still in the store; null when this user is not told. */
  readonly pickup: number | null;
  /** Customers due a pickup reminder today; null when this user is not told. */
  readonly remind?: number | null | undefined;
  /** Unfinished work past the store's late limit; null when not counted. */
  readonly late?: number | null | undefined;
  /** Unfinished work nobody has claimed yet; null when not counted. */
  readonly unassigned?: number | null | undefined;
}

/**
 * A view's tab label and its count, which the tab shows as a badge. Phones waiting for pickup carry
 * their count, so the counter sees customers are due even from a queue that leaves finished phones
 * out (QA round E).
 */
export function boardViewLabel(
  view: BoardView,
  counts: BoardCounts,
): { readonly key: RepairKey; readonly count: number | undefined } {
  const count =
    view === 'pickup'
      ? counts.pickup
      : view === 'remind'
        ? (counts.remind ?? null)
        : view === 'late'
          ? (counts.late ?? null)
          : view === 'unassigned'
            ? (counts.unassigned ?? null)
            : null;
  return { key: BOARD_VIEW_KEY[view], count: count !== null && count > 0 ? count : undefined };
}

/** Whoever hands phones back is told how many wait for pickup; technicians need not be. */
export function countsPickup(can: Pick<RepairAbilities, 'handover'>): boolean {
  return can.handover;
}

/**
 * Whether an empty board points to the phones waiting for pickup: the active queue leaves finished
 * phones out, so "no active servisan" alone reads as nothing to do while customers are due.
 */
export function pointsToPickup(
  view: BoardView,
  searching: boolean,
  pickup: number | null,
): boolean {
  return view === 'active' && !searching && pickup !== null && pickup > 0;
}

/**
 * Whether an empty "Tugas saya" points to the work nobody has claimed: a technician lands on their
 * own queue, and "no tasks" alone reads as nothing to do while phones wait for one.
 */
export function pointsToUnassigned(
  view: BoardView,
  searching: boolean,
  unassigned: number | null,
): boolean {
  return view === 'mine' && !searching && unassigned !== null && unassigned > 0;
}

/**
 * The views this user gets: every cancel, with who and what it charged, is for owners only; phones
 * nobody collected are for the counter and owners, who call the customer. Requests waiting on an
 * answer are Perlu dicek's, not a queue here.
 */
export function boardViews(can: RepairAbilities, asksReviews = false): readonly BoardView[] {
  return BOARD_VIEWS.filter((view) => {
    if (view === 'cancelled') return can.follows;
    if (view === 'uncollected' || view === 'remind') return flagsUncollected(can);
    if (view === 'missing') return flagsMissing(can);
    // Nobody gives a servisan to someone who repairs nothing, so theirs would always be empty.
    if (view === 'mine') return can.work;
    // Whoever takes in phones messages customers; the list shows once the store has a review link.
    if (view === 'review') return can.intake && asksReviews;
    return true;
  });
}

/** The lists opened now and then: they wait under "Lainnya", so the day's own stay few. */
const RARE_VIEW_HINT = {
  remind: 'repair.board.viewHint.remind',
  uncollected: 'repair.board.viewHint.uncollected',
  inStore: 'repair.board.viewHint.inStore',
  outside: 'repair.board.viewHint.outside',
  missing: 'repair.board.viewHint.missing',
  returned: 'repair.board.viewHint.returned',
  review: 'repair.board.viewHint.review',
  cancelled: 'repair.board.viewHint.cancelled',
} as const satisfies Partial<Record<BoardView, RepairKey>>;
type RareView = keyof typeof RARE_VIEW_HINT;
const RARE_BOARD_VIEWS: ReadonlySet<BoardView> = new Set(
  Object.keys(RARE_VIEW_HINT) as readonly RareView[],
);
const isRare = (view: BoardView): view is RareView => RARE_BOARD_VIEWS.has(view);

/** The board's lists in view and those under "Lainnya", each with its name and count. */
export function boardTabs(
  can: RepairAbilities,
  view: BoardView,
  counts: BoardCounts,
  asksReviews = false,
): SplitViews<{
  readonly value: BoardView;
  readonly label: string;
  /** What is in it, said under its name in "Lainnya". */
  readonly detail?: string;
  readonly count?: number;
}> {
  return splitViews(
    boardViews(can, asksReviews).map((value) => {
      const { key, count } = boardViewLabel(value, counts);
      return {
        value,
        label: tn(key),
        ...(isRare(value) ? { detail: tn(RARE_VIEW_HINT[value]) } : {}),
        ...(count === undefined ? {} : { count }),
      };
    }),
    RARE_BOARD_VIEWS,
    view,
  );
}

/** The lists whose servisan can still go to a technician, so many may be ticked and given at once. */
const BULK_ASSIGN_VIEWS: ReadonlySet<BoardView> = new Set(['active', 'mine', 'unassigned']);

/** Whether the board offers ticking servisan to give them to a technician together. */
export function assignsInBulk(can: RepairAbilities, view: BoardView, searching: boolean): boolean {
  return can.assign && !searching && BULK_ASSIGN_VIEWS.has(view);
}

/**
 * The cancelled view lists the latest cancel first, phones not collected the longest waiting
 * first, the work queues in the order work is done; every other list the newest ticket first.
 */
export function boardSort(view: BoardView): ListTicketsInput['sort'] {
  if (view === 'cancelled') return 'cancelledAt.desc';
  if (view === 'uncollected' || view === 'remind') return 'readyAt.asc';
  // The longest late first.
  if (view === 'late') return 'createdAt.asc';
  // Sent out the longest ago first.
  if (view === 'outside') return 'outAt.asc';
  // In the order they sit on the shelves.
  if (view === 'inStore' || view === 'missing') return 'number.asc';
  // A technician's work and the work nobody took yet, in the order it should be done (queue.ts).
  if (view === 'mine' || view === 'unassigned') return 'queue.asc';
  return 'createdAt.desc';
}

const IN_PROGRESS = IN_PROGRESS_OUTCOMES;
/** One day, for counting whole days since a time. */
export const DAY_MS = 86_400_000;
/** How often an open screen re-reads which phones are not collected, as days pass with no change. */
export const UNCOLLECTED_REFRESH_MS = 3_600_000;

/**
 * Who has Perlu dicek: whoever may answer a request, since those are what it is first for. These
 * are the decision permissions of every request kind (repair's, the ledger's with a cash-out's,
 * and a kasbon's), and approving a stock opname, which waits there for its approver.
 */
export function opensAttention(reader: { hasPermission(permissionId: string): boolean }): boolean {
  // Perlu dicek reads the servisan its requests are on; a kasbon and a cash-out are answered in
  // it, the others on their servisan's page. No reading servisan, no Perlu dicek.
  if (!reader.hasPermission(REPAIR_PERMISSION.read)) return false;
  return [
    REPAIR_PERMISSION.discount,
    REPAIR_PERMISSION.cancel,
    REPAIR_PERMISSION.correctDownPayment,
    MONEY_PERMISSION.refund,
    MONEY_PERMISSION.voidPayment,
    MONEY_PERMISSION.extendCredit,
    MONEY_PERMISSION.manageAccounts,
    PAY_PERMISSION.advances,
    INVENTORY_PERMISSION.approveOpname,
  ].some((id) => reader.hasPermission(id));
}

/**
 * Who starts the day on Beranda: owners, who read what the stores owe their suppliers. A Manajer
 * still starts on Perlu dicek (owner decision 2026-12-05); everyone reaches Beranda from its tab.
 * An accountant has nothing else to start on.
 */
export function landsOnBeranda(reader: { hasPermission(permissionId: string): boolean }): boolean {
  return (
    reader.hasPermission(PURCHASING_PERMISSION.bills) ||
    (reader.hasPermission(PLATFORM_PERMISSION.readBooks) &&
      !reader.hasPermission(PLATFORM_PERMISSION.viewOverview))
  );
}

/** Phones nobody collected are flagged to the counter and owners, who call the customer. */
export function flagsUncollected(can: Pick<RepairAbilities, 'intake' | 'follows'>): boolean {
  return can.intake || can.follows;
}

/**
 * Whoever hands phones back checks the shelves and answers for what is not there; owners are told
 * too. A technician is neither, so a phone they hold never waits on their own check.
 */
export function flagsMissing(can: Pick<RepairAbilities, 'handover' | 'follows'>): boolean {
  return can.handover || can.follows;
}

/** Whole days a phone has been out for repair elsewhere; null while it is in the store or gone. */
export function outsideDays(
  ticket: Pick<TicketSummaryRow, 'location' | 'outAt'>,
  now: number,
): number | null {
  if (ticket.location !== 'in_store' || ticket.outAt === null) return null;
  return Math.max(
    0,
    Math.round((storeDayBounds(now).start - storeDayBounds(ticket.outAt).start) / DAY_MS),
  );
}

/** Who walks the shelves and ticks off the phones: whoever hands them back. */
export function checksPhones(can: Pick<RepairAbilities, 'handover'>): boolean {
  return can.handover;
}

/**
 * How long past the not-collected days a customer may still be reminded. A last reminder on the very
 * day a phone is flagged (30 and 30) keeps a day to go out in, also past a day the store is closed.
 */
export const REMINDED_PAST_LIMIT_MS = 2 * DAY_MS;

/** Phones ready to collect before this time are not collected: `days` (the store's) before `now`. */
export function uncollectedBefore(days: number, now: number): number {
  return now - days * DAY_MS;
}

/**
 * Whole days a finished phone has waited in the store, when it has waited at least the store's
 * `days`; null when it is not flagged (still worked on, back with its owner, or not long enough).
 */
export function uncollectedDays(
  ticket: Pick<TicketSummaryRow, 'location' | 'readyAt'>,
  days: number,
  now: number,
): number | null {
  if (ticket.location !== 'in_store' || ticket.readyAt === null) return null;
  if (ticket.readyAt >= uncollectedBefore(days, now)) return null;
  return Math.floor((now - ticket.readyAt) / DAY_MS);
}

/** Servisan received before this time and still not finished are late: `days` (the store's) before `now`. */
export function lateBefore(days: number, now: number): number {
  return now - days * DAY_MS;
}

/**
 * Whole days since an unfinished servisan came in, when that is more than the store's `days`; null
 * when it is not late (finished, waiting for a part, back with its owner, or not long enough).
 */
export function lateDays(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'createdAt'>,
  days: number,
  now: number,
): number | null {
  if (ticket.location !== 'in_store') return null;
  if (!(LATE_OUTCOMES as readonly RepairOutcome[]).includes(ticket.outcome)) return null;
  if (ticket.createdAt >= lateBefore(days, now)) return null;
  return Math.floor((now - ticket.createdAt) / DAY_MS);
}

/**
 * Whether a row says the customer waits in the store: only while the phone is still being worked on,
 * since a finished one is simply handed over.
 */
export function customerWaits(
  ticket: Pick<TicketSummaryRow, 'waiting' | 'outcome' | 'location' | 'outAt'>,
): boolean {
  return ticket.waiting && stepAllowed('waiting', standingOf(ticket));
}

/**
 * What a servisan's page says about the customer waiting: while the phone is being worked on, the
 * counter sees and changes it; others see it only when the customer waits. Null when not shown.
 */
export function waitingFact(
  ticket: Pick<TicketSummaryRow, 'waiting' | 'outcome' | 'location' | 'outAt'>,
  canChange: boolean,
): { readonly waiting: boolean; readonly canChange: boolean } | null {
  if (!stepAllowed('waiting', standingOf(ticket)) || (!ticket.waiting && !canChange)) return null;
  return { waiting: ticket.waiting, canChange };
}

/**
 * What a servisan's page says about automatic WhatsApp messages: the customer's answer, or that
 * nobody asked yet at a store that sends them. Null when not shown: the phone has left, no number
 * takes WhatsApp, or the store sends none and nobody was asked.
 */
export function messagesFact(
  ticket: Pick<
    TicketSummaryRow,
    'messagesAgreed' | 'location' | 'outAt' | 'outcome' | 'customerPhone'
  >,
  sendsMessages: boolean,
  canChange: boolean,
): { readonly agreed: boolean | null; readonly canChange: boolean } | null {
  if (!stepAllowed('agreeMessages', standingOf(ticket))) return null;
  if (whatsAppNumber(ticket.customerPhone) === null) return null;
  if (ticket.messagesAgreed === null && !sendsMessages) return null;
  return { agreed: ticket.messagesAgreed, canChange };
}

/**
 * The hour the customer booked, said on a servisan still being worked on, since it decides its
 * place in the queue; null when they did not book, waits in the store (which goes before it), or
 * came on another day than booked.
 */
export function bookedHour(
  ticket: Pick<
    TicketSummaryRow,
    'waiting' | 'outcome' | 'location' | 'outAt' | 'bookedAt' | 'createdAt'
  >,
): number | null {
  const { bookedAt } = ticket;
  if (bookedAt === null || !stepAllowed('waiting', standingOf(ticket)) || ticket.waiting)
    return null;
  return storeDayBounds(bookedAt).start === storeDayBounds(ticket.createdAt).start
    ? bookedAt
    : null;
}

/** What a servisan row warns about time: work gone late, or a finished phone nobody collected. */
export type Overdue = { readonly kind: 'late' | 'uncollected'; readonly days: number };

/** What each time warning says, with its whole days. */
export const OVERDUE_KEY = {
  late: 'repair.board.late',
  uncollected: 'repair.board.waited',
} as const satisfies Record<Overdue['kind'], RepairKey>;

/**
 * The time warning on a row, by the store's limits: late work to everyone, and a phone nobody
 * collected to those who call the customer (`flagsUncollected`). The two never meet on one row.
 */
export function overdue(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'createdAt' | 'readyAt'>,
  limits: { readonly late: number; readonly uncollected: number | null; readonly now: number },
): Overdue | null {
  const late = lateDays(ticket, limits.late, limits.now);
  if (late !== null) return { kind: 'late', days: late };
  if (limits.uncollected === null) return null;
  const waited = uncollectedDays(ticket, limits.uncollected, limits.now);
  return waited === null ? null : { kind: 'uncollected', days: waited };
}

/** What the time-based views count against: now, the store's reminder days and late cut-off. */
export interface BoardDue {
  readonly now: number;
  readonly pickupDays: readonly number[];
  readonly reviewDays: number;
  /** Unfinished servisan received before this are late (`lateBefore`). */
  readonly lateBefore: number;
}

/** On the reminder view, how long a listed phone has waited and which reminder it is due; else null. */
export function boardReminderStep(
  view: BoardView,
  ticket: Pick<TicketSummaryRow, 'readyAt'>,
  due: BoardDue,
): ReminderStep | null {
  if (view !== 'remind' || ticket.readyAt === null) return null;
  const step = reminderStep(ticket.readyAt, due.pickupDays, dayClock(due.now));
  // Before the first reminder day it is listed for a message that failed, which its row says.
  return step.nth === 0 ? null : step;
}

/** An id no servisan has: a view that does not know its settings yet lists nothing. */
const NO_TICKET = 'none';

/** The most servisan Perlu dicek lists requests for at once (`listTickets` takes up to 100 ids). */
export const APPROVALS_VIEW_MAX = 100;

/**
 * The `listTickets` filter behind each board view. `readyBefore` is the not-collected cut-off
 * (`uncollectedBefore`), read by that view only.
 */
export function boardFilter(
  view: BoardView,
  userId: string,
  readyBefore: number,
  due: BoardDue | null = null,
): ListTicketsInput['filter'] {
  switch (view) {
    case 'remind':
      // Waiting to be collected, not long flagged as not collected, and some reminder day has come;
      // and whoever an automatic message did not reach.
      return due === null
        ? {
            ids: [NO_TICKET],
            pickupDue: { days: [], readyFrom: 0, readyBefore: 0, ...dayClock(0) },
          }
        : {
            location: 'in_store',
            pickupDue: {
              days: [...due.pickupDays],
              readyFrom: readyBefore - REMINDED_PAST_LIMIT_MS,
              readyBefore: due.now,
              ...dayClock(due.now),
            },
          };
    case 'review':
      return due === null
        ? { ids: [NO_TICKET] }
        : { reviewDue: { days: due.reviewDays, ...dayClock(due.now) } };
    case 'active':
      return { outcomes: [...IN_PROGRESS], location: 'in_store' };
    case 'mine':
      return { outcomes: [...IN_PROGRESS], location: 'in_store', technicianId: userId };
    case 'unassigned':
      return { outcomes: [...IN_PROGRESS], location: 'in_store', unassigned: true };
    case 'late':
      return due === null
        ? { ids: [NO_TICKET] }
        : { outcomes: [...LATE_OUTCOMES], location: 'in_store', receivedBefore: due.lateBefore };
    case 'pickup':
      return { outcomes: ['repaired', 'cancelled'], location: 'in_store' };
    case 'uncollected':
      return { outcomes: ['repaired', 'cancelled'], location: 'in_store', readyBefore };
    case 'inStore':
      return { location: 'in_store', outside: false };
    case 'outside':
      return { location: 'in_store', outside: true };
    case 'missing':
      return { location: 'in_store', outside: false, missing: true };
    case 'returned':
      return { location: 'returned' };
    case 'cancelled':
      return { outcomes: ['cancelled'] };
  }
}

/** What "Ambil servisan berikutnya" may take: nobody's work, and in the store, as `claim` asks. */
export function takeableFilter(userId: string): ListTicketsInput['filter'] {
  return { ...boardFilter('unassigned', userId, 0), outside: false };
}

/** Technicians start on their own queue; everyone else on all active repairs. */
export function defaultBoardView(can: RepairAbilities): BoardView {
  return can.work && !can.intake ? 'mine' : 'active';
}

// ── status ────────────────────────────────────────────────────────────────────────────────────

/**
 * One label for where a ticket stands: the outcome ("unrepairable" for a cancel that is its technician
 * giving up) while the phone is in the store, else where it is: "outside" for repair elsewhere, or
 * gone ("returned" to its owner, "released" by an owner when nobody collected it, or "lost").
 */
export type TicketStatus =
  RepairOutcome | 'unrepairable' | 'outside' | 'returned' | 'released' | 'lost';

export function ticketStatus(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'outAt' | 'unrepairableReason'>,
): TicketStatus {
  return ticket.location === 'in_store' && ticket.outAt !== null
    ? 'outside'
    : customerTicketStatus(ticket);
}

/** The same label for the customer: whoever repairs their phone, it is this store's repair to them. */
export function customerTicketStatus(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'unrepairableReason'>,
): Exclude<TicketStatus, 'outside'> {
  if (ticket.location !== 'in_store') return ticket.location;
  return ticket.unrepairableReason === null ? ticket.outcome : 'unrepairable';
}

/**
 * How the repair of a phone that has left the store ended, when it ended unrepaired: "returned"
 * alone does not say why its price is the fee, or Rp 0. Null for every other servisan.
 */
export function endedUnrepaired(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'unrepairableReason'>,
): 'cancelled' | 'unrepairable' | null {
  if (ticket.outcome !== 'cancelled') return null;
  if (ticket.location !== 'returned' && ticket.location !== 'released') return null;
  return ticket.unrepairableReason === null ? 'cancelled' : 'unrepairable';
}

export function statusTone(status: TicketStatus): 'neutral' | 'warning' | 'danger' | 'success' {
  switch (status) {
    case 'waiting_for_parts':
    case 'outside':
      return 'warning';
    case 'repaired':
    case 'returned':
      return 'success';
    // A cancel is settled, not a problem to act on: grey like a cancelled bill, not red.
    case 'cancelled':
    case 'unrepairable':
    case 'released':
    case 'lost':
    case 'received':
    case 'in_repair':
      return 'neutral';
  }
}

// ── what a user may do next ─────────────────────────────────────────────────────────────────

/** The repair permissions a screen shows actions for. Commands still enforce them. */
export interface RepairAbilities {
  readonly read: boolean;
  readonly intake: boolean;
  readonly work: boolean;
  readonly assign: boolean;
  readonly quoteChange: boolean;
  readonly cancel: boolean;
  /** Sees every cancel, and phones not collected or missing, also on a visit that takes no step. */
  readonly follows: boolean;
  /** Lower a price (owners). */
  readonly discount: boolean;
  readonly handover: boolean;
  /** Edit the franchise's intake lists (tenant-wide). */
  readonly manageIntakeOptions: boolean;
  /** Hide intake list items at this store. */
  readonly hideIntakeOptions: boolean;
  /** Set this store's cancellation fees. */
  readonly setCancelFees: boolean;
  /** Change or remove a down payment already recorded (owners). */
  readonly correctDownPayment: boolean;
  /** Edit what this store's slips print. */
  readonly setPrintSettings: boolean;
  /** Set after how many days a phone nobody collected is flagged here. */
  readonly setUncollectedDays: boolean;
  /** Open a warranty claim after the warranty ended, or charge for one (owners). */
  readonly warrantyException: boolean;
  /** Let go of a phone nobody collected (Lepas HP), or close one that was lost (owners). */
  readonly release: boolean;
  /** Take a cancel back (Buka lagi): an owner, who cancels without a limit. */
  readonly reopenCancelled: boolean;
  /** Choose which repairs each technician takes (owners and Manajer). */
  readonly setSkills: boolean;
  /** Links the store's WhatsApp number: the main owner alone, as the server asks. */
  readonly linkWhatsApp: boolean;
}

/**
 * `limitOf` is `ModulePort.limitOf` (null when not limited, 0 when not held); without it, nothing
 * that is the owners' alone by their missing limit is offered. `holds` is what the person may do
 * whatever a store visit hides (`readerAbilities`).
 */
export function repairAbilities(
  hasPermission: (id: string) => boolean,
  limitOf: (id: string) => number | null = () => 0,
  holds: (id: string) => boolean = hasPermission,
): RepairAbilities {
  const P = REPAIR_PERMISSION;
  return {
    read: hasPermission(P.read),
    intake: hasPermission(P.intake),
    work: hasPermission(P.work),
    assign: hasPermission(P.assign),
    quoteChange: hasPermission(P.quoteChange),
    cancel: hasPermission(P.cancel),
    follows: holds(P.cancel),
    discount: hasPermission(P.discount),
    handover: hasPermission(P.handover),
    manageIntakeOptions: hasPermission(P.manageIntakeOptions),
    hideIntakeOptions: hasPermission(P.hideIntakeOptions),
    setCancelFees: hasPermission(P.setCancelFees),
    correctDownPayment: hasPermission(P.correctDownPayment),
    setPrintSettings: hasPermission(P.setPrintSettings),
    setUncollectedDays: hasPermission(P.setUncollectedDays),
    warrantyException: hasPermission(P.warrantyException),
    release: hasPermission(P.releaseDevice),
    reopenCancelled: hasPermission(P.cancel) && limitOf(P.cancel) === null,
    setSkills: hasPermission(P.setSkills),
    linkWhatsApp: hasPermission(AUTH_PERMISSION.roleManage),
  };
}

/** The abilities of whoever is at the runtime: on a store visit its steps go, its lists stay. */
export function readerAbilities(rt: {
  readonly userId: string;
  readonly hasPermission: (id: string) => boolean;
  readonly limitOf: (id: string) => number | null;
  readonly colleagueHasPermission: (userId: string, id: string) => boolean;
}): RepairAbilities {
  return repairAbilities(rt.hasPermission, rt.limitOf, (id) =>
    rt.colleagueHasPermission(rt.userId, id),
  );
}

/**
 * Which repair settings pages the person may open, on the phone and the PC alike. A Gudang has no
 * servisan, so none.
 */
export function repairSettingsAccess(
  abilities: RepairAbilities,
  places: Pick<StorePlaces, 'servisan'>,
): {
  readonly intakeOptions: boolean;
  readonly cancelFees: boolean;
  readonly uncollected: boolean;
  readonly storeHours: boolean;
  readonly messages: boolean;
  readonly whatsAppNumber: boolean;
  readonly printSettings: boolean;
  readonly skills: boolean;
} {
  return {
    intakeOptions:
      places.servisan && (abilities.manageIntakeOptions || abilities.hideIntakeOptions),
    cancelFees: places.servisan && abilities.setCancelFees,
    uncollected: places.servisan && abilities.setUncollectedDays,
    storeHours: places.servisan && abilities.setUncollectedDays,
    messages: places.servisan && abilities.setUncollectedDays,
    whatsAppNumber: places.servisan && abilities.linkWhatsApp,
    printSettings: places.servisan && abilities.setPrintSettings,
    skills: places.servisan && abilities.setSkills,
  };
}

/** A servisan parts are drawn for: being worked on or waiting for a part, and still in the store. */
export function partsInWork(ticket: {
  readonly outcome: string;
  readonly location: string;
}): boolean {
  return (
    (ticket.outcome === 'in_repair' || ticket.outcome === 'waiting_for_parts') &&
    ticket.location === 'in_store'
  );
}

/**
 * Whether this user may take or put back parts on the ticket now: the client side of repair's
 * part-use rule (part-use.ts), for showing the actions. The rule decides again on save. Owners may
 * correct any ticket past intake, so they see the actions on finished and cancelled ones too.
 */
export function canUseParts(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'technicianId'>,
  userId: string,
  hasPermission: (id: string) => boolean,
): boolean {
  if (!hasPermission(INVENTORY_PERMISSION.useParts)) return false;
  if (hasPermission(INVENTORY_PERMISSION.correctUse)) return true;
  // A received one holds parts only when its start was taken back: those still go back.
  if (!partsInWork(ticket) && ticket.outcome !== 'received') return false;
  return ticket.technicianId === userId || hasPermission(REPAIR_PERMISSION.assign);
}

/** Whether this user may take a new part for the ticket now: never before work, once cancelled or lost. */
export function canTakeParts(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'technicianId'>,
  userId: string,
  hasPermission: (id: string) => boolean,
): boolean {
  return (
    ticket.outcome !== 'cancelled' &&
    ticket.outcome !== 'received' &&
    ticket.location !== 'lost' &&
    canUseParts(ticket, userId, hasPermission)
  );
}

/** The servisan as stock records it: parts taken for it carry its number. */
export function partUse(ticket: Pick<TicketSummaryRow, 'id' | 'ticketNumber'>): PartUse {
  return { kind: 'repair_ticket', id: ticket.id, label: ticket.ticketNumber };
}

/** The phone as stock names it once the shop may keep it (Lepas HP); null for every other servisan. */
export function donorPhone(
  ticket: Pick<TicketSummaryRow, 'id' | 'ticketNumber' | 'location'>,
): DonorPhone | null {
  return stepAllowed('salvage', ticket) ? { id: ticket.id, label: ticket.ticketNumber } : null;
}

export type TicketAction =
  | 'decidePrice'
  | 'claim'
  | 'start'
  | 'resume'
  | 'reopen'
  | 'waitForParts'
  | 'markRepaired'
  | 'markUnrepairable'
  | 'sendOut'
  | 'takeBack'
  | 'assign'
  | 'changePrice'
  | 'proposePrice'
  | 'handover'
  | 'correctDetails'
  | 'undoHandover'
  | 'changeCancelFee'
  | 'release'
  /** The customer gives the phone to the shop: Lepas HP before the store's days, signed. */
  | 'giveToShop'
  | 'markLost'
  | 'reopenCancelled'
  | 'changeReadyBy'
  | 'agreeRisks'
  | 'shopDamage'
  | 'addNote'
  | 'logCall'
  | 'cancel';

/**
 * The actions to offer, most likely next step first. Whether the servisan's state allows a step is
 * the rules' own machine (machine.ts), so a button never leads to a refusal its state would give;
 * who may take it is the person's abilities, and the command stays the authority.
 */
export function ticketActions(
  ticket: Pick<
    TicketDetailRow,
    | 'outcome'
    | 'location'
    | 'outAt'
    | 'technicianId'
    | 'pendingProposals'
    | 'returnedAt'
    | 'readyAt'
    | 'claims'
    | 'forStore'
  > & { readonly quoteLines?: TicketDetailRow['quoteLines'] | undefined },
  can: RepairAbilities,
  userId: string,
  now: number = Date.now(),
  /** The store's days before a phone counts as not collected; null while not read (no Lepas HP). */
  uncollectedLimit: number | null = null,
  /** The approval kinds asked about this servisan that wait for someone else's answer. */
  waitingAsks: readonly string[] = [],
): TicketAction[] {
  const actions: TicketAction[] = [];
  const pricing = stepAllowed('price', ticket);
  const working = can.work && stepAllowed('start', ticket);

  // A technician's proposal waits on the counter, and on a repaired phone it holds up the handover.
  if (pricing && can.quoteChange && ticket.pendingProposals > 0) actions.push('decidePrice');
  if (can.handover && stepAllowed('handover', ticket)) actions.push('handover');
  if ((can.intake || can.work) && stepAllowed('takeBack', ticket)) actions.push('takeBack');
  if (can.work && stepAllowed('finish', ticket)) actions.push('markRepaired');
  if (working && ticket.outcome === 'received') actions.push('start');
  if (working && ticket.outcome === 'waiting_for_parts') actions.push('resume');
  if (can.work && stepAllowed('pause', ticket)) actions.push('waitForParts');
  if (can.work && stepAllowed('giveUp', ticket)) actions.push('markUnrepairable');
  // The counter, or whoever holds the servisan (any technician when nobody does).
  const theirs = ticket.technicianId === null || ticket.technicianId === userId;
  if ((can.intake || (can.work && theirs)) && stepAllowed('sendOut', ticket)) {
    actions.push('sendOut');
  }
  // claimTicket would also take a repaired phone, but there is no work left to take over; only a
  // reopen brings it back to a technician, so the board does not offer it.
  if (
    can.work &&
    stepAllowed('claim', ticket) &&
    ticket.technicianId !== userId &&
    ticket.outcome !== 'repaired'
  ) {
    actions.push('claim');
  }
  // An unassigned repair waits on the counter to pick a technician, so that comes before pricing.
  const assigning = can.assign && stepAllowed('assign', ticket);
  const assignFirst = ticket.technicianId === null;
  if (assigning && assignFirst) actions.push('assign');
  // Each price offered to pick from is for the whole servisan, so nothing joins it until the pick.
  const priced = pricing && !choiceWaits(ticket.quoteLines ?? []);
  if (priced && can.quoteChange) actions.push('changePrice');
  else if (priced && can.work) actions.push('proposePrice');
  if (assigning && !assignFirst) actions.push('assign');
  if (working && ticket.outcome === 'repaired') actions.push('reopen');
  // What intake wrote down is put right while the phone is here; after pickup the signed slip is
  // the record.
  if (can.intake && stepAllowed('correct', ticket)) actions.push('correctDetails');
  if (can.intake && stepAllowed('readyBy', ticket)) actions.push('changeReadyBy');
  if ((can.intake || can.work) && stepAllowed('note', ticket)) actions.push('logCall', 'addNote');
  if ((can.intake || can.work) && stepAllowed('risks', ticket)) actions.push('agreeRisks');
  if ((can.intake || can.work) && stepAllowed('shopDamage', ticket)) actions.push('shopDamage');
  // The counter, who cannot cancel, asks an owner to (an approval request).
  if ((can.cancel || can.intake) && stepAllowed('cancel', ticket)) actions.push('cancel');
  if (
    can.cancel &&
    stepAllowed('undoHandover', { ...ticket, at: now, claimed: ticket.claims.length > 0 })
  ) {
    actions.push('undoHandover');
  }
  if (can.cancel && stepAllowed('cancelFee', ticket)) actions.push('changeCancelFee');
  if (can.reopenCancelled && stepAllowed('reopenCancelled', ticket)) {
    actions.push('reopenCancelled');
  }
  if (
    can.release &&
    uncollectedLimit !== null &&
    stepAllowed('release', { ...ticket, waitedFrom: uncollectedBefore(uncollectedLimit, now) })
  ) {
    actions.push('release');
  } else if (
    can.release &&
    stepAllowed('release', { ...ticket, waitedFrom: releasableFrom(true, now) })
  ) {
    actions.push('giveToShop');
  }
  if (can.release && stepAllowed('markLost', ticket)) actions.push('markLost');
  // A step already asked of someone else waits on the page, where its asker may take it back:
  // asking again would only be refused.
  return actions.filter(
    (action) => !(ASKED_AS[action] ?? []).some((kind) => waitingAsks.includes(kind)),
  );
}

/** The approval kinds each step is asked as, when the person may not take it alone. */
const ASKED_AS: Partial<Record<TicketAction, readonly string[]>> = {
  cancel: [REPAIR_APPROVAL_KIND.cancel],
  changeCancelFee: [REPAIR_APPROVAL_KIND.cancelFee, REPAIR_APPROVAL_KIND.cancelFeeCharged],
  undoHandover: [REPAIR_APPROVAL_KIND.undoHandover],
};

/** The outcome each work step leaves a servisan in, as its applier writes it. */
const OUTCOME_OF_EVENT: Readonly<Record<string, RepairOutcome>> = {
  'repair.work_started': 'in_repair',
  'repair.device_sent_out': 'in_repair',
  'repair.work_paused': 'waiting_for_parts',
  'repair.marked_repaired': 'repaired',
  'repair.ticket_cancelled': 'cancelled',
  'repair.unrepairable_marked': 'cancelled',
};

/**
 * Where Buka lagi returns a cancelled servisan: its outcome just before its latest cancel, folded from
 * its history as the applier does (`ticketReopenedApplier`). An undo or an earlier Buka lagi wrote
 * the outcome it went back to; a cancel holds until a Buka lagi takes it back. A history the device
 * holds only part of falls back on whether work ever started.
 */
export function reopenTarget(
  ticket: Pick<TicketDetailRow, 'events' | 'workStarted'>,
): RepairOutcome {
  const cancels = ticket.events.filter((event) => CANCEL_KINDS.includes(event.kind));
  const last = cancels.at(-1);
  const before =
    last === undefined ? ticket.events : ticket.events.slice(0, ticket.events.indexOf(last));
  let outcome: RepairOutcome | null = null;
  for (const event of before) {
    const written =
      event.kind === 'repair.change_reverted' || event.kind === 'repair.ticket_reopened'
        ? (event.detail['outcome'] as RepairOutcome | undefined)
        : OUTCOME_OF_EVENT[event.kind];
    if (written === undefined) continue;
    if (outcome === 'cancelled' && event.kind !== 'repair.ticket_reopened') continue;
    outcome = written;
  }
  return outcome ?? (ticket.workStarted ? 'in_repair' : 'received');
}

/**
 * Whether a servisan was finished: it is repaired, or its history holds a Selesai no undo took back.
 * A finished phone was to be paid its price, so a cancel (and a later Ubah biaya) is measured from
 * that price wherever it stands now: reopening the work first must not make the store's fee the
 * base. The rule, an approval request and each step read it here.
 */
export function finishedRepair(ticket: {
  readonly outcome: RepairOutcome;
  readonly unrepairableReason: string | null;
  readonly events: readonly {
    readonly id: string;
    readonly kind: string;
    readonly detail: Readonly<Record<string, unknown>>;
  }[];
}): boolean {
  // Its last word is that it could not be repaired: the price was never earned.
  if (ticket.unrepairableReason !== null) return false;
  if (ticket.outcome === 'repaired') return true;
  const undone = new Set(
    ticket.events.flatMap((event) =>
      event.kind === 'repair.change_reverted' && Array.isArray(event.detail['undoes'])
        ? (event.detail['undoes'] as string[])
        : [],
    ),
  );
  return ticket.events.some(
    (event) => event.kind === 'repair.marked_repaired' && !undone.has(event.id),
  );
}

/**
 * Final moves, or taking a handover back: last and in red in "Lainnya" (phone) and "⋯" (PC), in this
 * order, so HP hilang, the rarest, comes last.
 */
export const FINAL_ACTIONS: ReadonlySet<TicketAction> = new Set([
  'release',
  'giveToShop',
  'cancel',
  'undoHandover',
  'markLost',
]);

/** The rare ones wait in the menu only: the end of the page keeps one red link, not a stack of them. */
const MENU_ONLY_FINALS: ReadonlySet<TicketAction> = new Set(['giveToShop', 'markLost']);

/** The final moves offered, for the menu or for the end of the page. */
export function finalActions(
  actions: readonly TicketAction[],
  place: 'menu' | 'page',
): TicketAction[] {
  return [...FINAL_ACTIONS].filter(
    (action) => actions.includes(action) && (place === 'menu' || !MENU_ONLY_FINALS.has(action)),
  );
}

/** Actions that change one fact, offered beside it (the technician, the price), never in a row. */
export const CONTEXTUAL_ACTIONS: ReadonlySet<TicketAction> = new Set([
  'assign',
  'changePrice',
  'proposePrice',
  'correctDetails',
  'changeCancelFee',
  'changeReadyBy',
]);

/**
 * Whether an action sits beside the fact it changes. A cancelled servisan's details are rarely
 * touched again, so "Ubah data" goes under "Lainnya" there instead of beside the customer's name.
 */
export function besideFact(
  action: TicketAction,
  ticket: Pick<TicketSummaryRow, 'outcome'> & Partial<Pick<TicketDetailRow, 'events'>>,
): boolean {
  // Beside what was agreed; under "Lainnya" while nothing is.
  if (action === 'agreeRisks') return agreedRisks({ events: ticket.events ?? [] }) !== null;
  if (action === 'shopDamage') return shopDamage({ events: ticket.events ?? [] }) !== null;
  if (action === 'correctDetails' && ticket.outcome === 'cancelled') return false;
  return CONTEXTUAL_ACTIONS.has(action);
}

/**
 * The offered actions laid out by what this user does next, not as a row of every status change:
 * one next step, at most one real alternative to it, and the rarer moves kept under "Lainnya".
 * Cancelling is not here: it is final, so screens keep it apart at the end.
 */
export interface TicketActionLayout {
  readonly next: TicketAction | null;
  readonly alternative: TicketAction | null;
  readonly more: readonly TicketAction[];
}

/** The steps that move a repair forward, likeliest first. */
const FORWARD: readonly TicketAction[] = [
  'decidePrice',
  'takeBack',
  'handover',
  'markRepaired',
  'start',
  'resume',
];
/** Bench work: offered only on a repair that is this user's or nobody's yet. */
const BENCH_WORK: ReadonlySet<TicketAction> = new Set([
  'start',
  'resume',
  'markRepaired',
  'markUnrepairable',
  'waitForParts',
]);

export function arrangeTicketActions(
  actions: readonly TicketAction[],
  ticket: Pick<TicketSummaryRow, 'outcome' | 'technicianId'> &
    Partial<Pick<TicketDetailRow, 'events'>>,
  userId: string,
): TicketActionLayout {
  // Someone else's repair is theirs to work on; this user first takes it over ("Ambil alih").
  const mine = ticket.technicianId === null || ticket.technicianId === userId;
  const offered = actions.filter(
    (action) =>
      !FINAL_ACTIONS.has(action) &&
      !besideFact(action, ticket) &&
      (mine || !BENCH_WORK.has(action)),
  );
  const forward = FORWARD.filter((action) => offered.includes(action));
  // With nothing to push forward, picking a technician is what an unassigned repair waits on.
  const assignNext = ticket.technicianId === null && actions.includes('assign');
  const next = forward[0] ?? (assignNext ? 'assign' : null);
  // Parts running out is the one real fork while working; before work starts it is rare.
  const alternative =
    forward[1] ??
    (ticket.outcome === 'in_repair' && offered.includes('waitForParts') ? 'waitForParts' : null);
  return {
    next,
    alternative,
    more: offered.filter((action) => action !== next && action !== alternative),
  };
}

/** Recording the first down payment, more of it later, or putting a recorded one right. */
export type DownPaymentMode = 'record' | 'add' | 'correct';

export interface DownPaymentOffer {
  /** Money the customer leaves now: the first ("Catat DP"), or more of it ("Tambah DP"). */
  readonly take: 'record' | 'add' | null;
  /**
   * Putting the recorded one right: here ("Ubah"), or in Kas once the bill is recorded or part of it
   * was given back, where each payment is put right by itself.
   */
  readonly fix: 'correct' | 'kas' | null;
}

/**
 * What this user may do about the down payment, shown beside it. Mirrors the commands: anyone at
 * the counter takes one, or more of it up to the price, while the servisan is open; only an owner
 * changes what is recorded, since a lower figure is how cash would go missing, and the counter asks
 * one to.
 */
export function downPaymentActions(
  ticket: Pick<
    TicketSummaryRow,
    'location' | 'outAt' | 'outcome' | 'downPayment' | 'paymentsReadable' | 'quoteTotal'
  > &
    Partial<Pick<TicketDetailRow, 'claimOfTicketId' | 'downPaymentSettled'>>,
  can: RepairAbilities,
): DownPaymentOffer {
  const none: DownPaymentOffer = { take: null, fix: null };
  // Once the phone is back with its owner the DP is part of the bill it paid, not a figure to edit;
  // once let go of (Lepas HP) it stays with the store as it is.
  if (ticket.location !== 'in_store') return none;
  // Whether one was recorded already is not known.
  if (!ticket.paymentsReadable) return none;
  // Nothing to pay ahead for on a free warranty claim.
  const free = ticket.claimOfTicketId != null && ticket.quoteTotal <= 0;
  const takes = can.intake && !free && stepAllowed('downPayment', ticket);
  const paid = ticket.downPayment;
  if (paid === null) return { take: takes ? 'record' : null, fix: null };
  // With no price yet any amount may be left; with one, no more than it.
  const room = ticket.quoteTotal <= 0 || paid < ticket.quoteTotal;
  return {
    take: takes && room ? 'add' : null,
    // The counter asks an owner to fix it (repair approval-kinds.ts).
    fix:
      !can.correctDownPayment && !can.intake
        ? null
        : ticket.downPaymentSettled === true
          ? 'kas'
          : 'correct',
  };
}

/** The servisan as the money ledger names it, and whose money goes back. */
export function ticketMoneyTarget(
  ticket: Pick<TicketSummaryRow, 'id' | 'ticketNumber' | 'customerName'>,
): MoneyTarget {
  return {
    document: { kind: REPAIR_DOCUMENT_KIND, id: ticket.id, label: ticket.ticketNumber },
    customer: ticket.customerName,
  };
}

/**
 * What may be done with a servisan's money once the phone went home or was lost (refund.tsx has the
 * details):
 * give back an overpayment (the counter) or any of what was paid (an owner), and an owner lowers
 * what is still owed.
 *
 * `refund` says where giving money back is offered: `due` as the page's main step when the customer
 * paid too much (`ticketMainStep`), `correction` under "Lainnya" when an owner may give back a
 * bill that was settled (rare, so it never reads as the next step).
 */
export function ticketMoneyActions(
  ticket: Pick<
    TicketSummaryRow,
    | 'location'
    | 'outcome'
    | 'cancelFee'
    | 'quoteTotal'
    | 'reduced'
    | 'downPayment'
    | 'paymentsReadable'
  >,
  hasPermission: (permission: string) => boolean,
): {
  readonly refund: 'due' | 'correction' | null;
  readonly reduce: boolean;
  /** Whoever takes payments in Kas takes what is still owed from the servisan too. */
  readonly receive: boolean;
} {
  const lost = ticket.location === 'lost';
  if (ticket.location !== 'returned' && !lost) {
    return { refund: null, reduce: false, receive: false };
  }
  const owner = hasPermission(MONEY_PERMISSION.refund);
  const paid = ticket.downPayment ?? 0;
  const balance = ticketBalance(ticket);
  const owes = owedAfterPickup(ticket) > 0;
  // Money going back is the counter's command, so even an owner needs `receive` (manifest.ts).
  const mayReceive = hasPermission(MONEY_PERMISSION.receive);
  return {
    refund:
      mayReceive && balance?.kind === 'refund'
        ? 'due'
        : mayReceive && owner && paid > 0
          ? 'correction'
          : null,
    reduce: owner && owes,
    receive: mayReceive && owes,
  };
}

/**
 * Whether taking a part for this servisan is a correction rather than work: once the phone went
 * home or became the shop's, an owner putting the record right finds it under "Lainnya", not beside the parts.
 */
export function takePartIsCorrection(ticket: Pick<TicketSummaryRow, 'location'>): boolean {
  return ticket.location !== 'in_store';
}

/**
 * Whether this user may change what is being repaired now. Mirrors the op's rule: the counter or a
 * technician, while the servisan is open (the warranty taken home must not change), and not while the
 * customer picks from a few prices for the repairs as they stand.
 */
export function canSetRepairTypes(
  ticket: Pick<
    TicketDetailRow,
    'location' | 'outAt' | 'outcome' | 'claimOfTicketId' | 'quoteLines'
  >,
  can: Pick<RepairAbilities, 'intake' | 'work'>,
): boolean {
  return (
    (can.intake || can.work) &&
    stepAllowed('repairTypes', ticket) &&
    !choiceWaits(ticket.quoteLines)
  );
}

/** Whether this user may put right why a finished claim's phone came back. Mirrors the op's rule. */
export function canChangeClaimReason(
  ticket: Pick<TicketDetailRow, 'location' | 'outAt' | 'outcome' | 'claimOfTicketId'>,
  can: Pick<RepairAbilities, 'warrantyException'>,
): boolean {
  return can.warrantyException && stepAllowed('claimReason', ticket);
}

/**
 * Whether the counter can open a warranty claim on this servisan now: `free` while its warranty
 * runs, `owner` once it ended (only an owner may still open one), null when it cannot be claimed
 * (still in the store, cancelled, itself a claim, a claim on it still in the store) or not by this
 * user. Mirrors the claim rule.
 */
export function warrantyClaimAction(
  ticket: Pick<
    TicketDetailRow,
    'outcome' | 'location' | 'claimOfTicketId' | 'repairTypes' | 'returnedAt' | 'claims'
  >,
  can: Pick<RepairAbilities, 'intake' | 'warrantyException'>,
  now: number,
): 'free' | 'owner' | null {
  if (!can.intake || ticket.location !== 'returned' || ticket.outcome !== 'repaired') return null;
  if (ticket.claimOfTicketId !== null) return null;
  if (ticket.claims.some((claim) => claim.inStore)) return null;
  const until = warrantyUntil(ticket.repairTypes, ticket.returnedAt);
  if (until !== null && now <= until) return 'free';
  return can.warrantyException ? 'owner' : null;
}

/**
 * A warranty claim's intake, started from the servisan it claims on: the same customer and phone,
 * and a free line for the repair. The counter still records the complaint, checks and photos,
 * since the phone comes back in whatever state it is in now.
 */
export function claimIntakeDraft(ticket: TicketDetailRow, lineDescription: string): IntakeDraft {
  return {
    ...emptyIntakeDraft(),
    customer: {
      kind: 'existing',
      customerId: ticket.customerId,
      name: ticket.customerName,
      phone: ticket.customerPhone,
    },
    otherPhone: otherPhone(ticket),
    device: {
      brand: ticket.deviceBrand,
      model: ticket.deviceModel,
      color: ticket.deviceColor,
      imei: ticket.deviceImei ?? '',
      // Asked again: the customer may have changed it, and the old one is not kept in sight.
      lockKind: 'none',
      passcode: '',
    },
    lines: [{ kind: 'labour', description: lineDescription, amount: 0 }],
    claimOf: {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      warrantyUntil: warrantyUntil(ticket.repairTypes, ticket.returnedAt),
      imei: (ticket.deviceImei ?? '').trim(),
    },
  };
}

/** A servisan's screen lock as the form holds it; one saved before lock kinds shows as a password. */
export function recordedLock(
  ticket: Pick<TicketDetailRow, 'devicePasscode'>,
): Pick<IntakeDraft['device'], 'lockKind' | 'passcode'> {
  if (ticket.devicePasscode === null) return { lockKind: 'none', passcode: '' };
  const lock = decodeScreenLock(ticket.devicePasscode);
  return { lockKind: lock.kind === 'unknown' ? 'password' : lock.kind, passcode: lock.value };
}

/**
 * The next phone a customer hands over at the same visit, started from the servisan just taken in:
 * who they are is known, and all the rest is asked again, since every phone is a servisan of its
 * own with its own slip, handover and payment. Null for a phone another store sent, whose
 * customer is that store.
 */
export function nextPhoneIntakeDraft(
  ticket: Pick<
    TicketDetailRow,
    'customerId' | 'customerName' | 'customerPhone' | 'messagesAgreed' | 'forStore' | 'events'
  >,
): IntakeDraft | null {
  if (ticket.forStore !== null) return null;
  return {
    ...emptyIntakeDraft(),
    step: INTAKE_STEPS.indexOf('device'),
    customer: {
      kind: 'existing',
      customerId: ticket.customerId,
      name: ticket.customerName,
      phone: ticket.customerPhone,
    },
    otherPhone: otherPhone(ticket),
    // Answered a moment ago by the same person.
    messagesAgreed: ticket.messagesAgreed,
  };
}

/** The intake of a customer picked on their own page: who they are is known, the rest is asked. */
export function customerIntakeDraft(customer: {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
}): IntakeDraft {
  return {
    ...emptyIntakeDraft(),
    customer: {
      kind: 'existing',
      customerId: customer.id,
      name: customer.name,
      phone: customer.phone,
    },
  };
}

/**
 * The intake of a customer who booked: who they are, their phone, what is wrong and the repairs they
 * asked for, all still open to change. Repairs the store no longer offers (`options`) are left out.
 */
export function bookingIntakeDraft(
  booking: BookingRow,
  options: Pick<IntakeOptionLists, 'repairTypes'> | null,
): IntakeDraft {
  const empty = emptyIntakeDraft();
  const offered = options === null ? null : new Set(options.repairTypes.map((type) => type.id));
  return {
    ...empty,
    customer: {
      kind: 'new',
      name: booking.customerName,
      phone: booking.customerPhone === null ? '' : phoneText(formatPhone(booking.customerPhone)),
    },
    device: { ...empty.device, brand: booking.deviceBrand, model: booking.deviceModel },
    complaint: booking.problem,
    repairTypes: booking.repairTypes
      .map((type) => type.item)
      .filter((id) => offered === null || offered.has(id)),
    bookingId: booking.id,
  };
}

/** Whether both drafts were started from one servisan's claim, one booking, one phone from another store or one answer (whose id it takes). */
export function sameIntakeSource(a: IntakeDraft, b: IntakeDraft): boolean {
  return (
    (a.claimOf !== null && a.claimOf.ticketId === b.claimOf?.ticketId) ||
    (a.bookingId !== null && a.bookingId === b.bookingId) ||
    (a.storeJob !== null && a.storeJob.id === b.storeJob?.id) ||
    (a.ticketId !== undefined && a.ticketId === b.ticketId)
  );
}

/** What is asked before this draft takes the place of an intake waiting unsaved. */
export function replacesIntakeText(draft: IntakeDraft): {
  readonly title: RepairKey;
  readonly confirm: RepairKey;
} {
  if (draft.bookingId !== null) {
    return { title: 'repair.booking.replaceTitle', confirm: 'repair.booking.replaceConfirm' };
  }
  if (draft.storeJob !== null) {
    return { title: 'repair.storeJob.replaceTitle', confirm: 'repair.storeJob.replaceConfirm' };
  }
  if (draft.claimOf !== null) {
    return {
      title: 'repair.warrantyClaim.replaceTitle',
      confirm: 'repair.warrantyClaim.replaceConfirm',
    };
  }
  return { title: 'repair.aiIntake.replaceTitle', confirm: 'repair.aiIntake.replaceConfirm' };
}

// ── correcting what intake wrote down ───────────────────────────────────────────────────────

/** The correction form, filled with the servisan as saved: intake's own fields, edited in place. */
export function correctionDraft(ticket: TicketDetailRow): IntakeDraft {
  return {
    ...emptyIntakeDraft(),
    customer: { kind: 'new', name: ticket.customerName, phone: ticket.customerPhone ?? '' },
    otherPhone: otherPhone(ticket),
    device: {
      brand: ticket.deviceBrand,
      model: ticket.deviceModel,
      color: ticket.deviceColor,
      imei: ticket.deviceImei ?? '',
      ...recordedLock(ticket),
    },
    complaint: ticket.complaint,
    peripherals: ticket.peripherals.map((option) => option.item),
    claimOf:
      ticket.claimOfTicketId === null
        ? null
        : {
            ticketId: ticket.claimOfTicketId,
            ticketNumber: '',
            warrantyUntil: null,
            // A claim stays on the claimed phone: its IMEI is not one to correct here.
            imei: ticket.deviceImei ?? '',
          },
  };
}

/** What still blocks a correction: intake's own checks on the customer, the phone and the complaint. */
export function correctionProblems(
  draft: IntakeDraft,
  options: IntakeOptionLists,
): IntakeProblem[] {
  return (['customer', 'device', 'condition'] as const).flatMap((step) =>
    stepProblems(draft, step, options),
  );
}

/**
 * The store's lists for a correction: an accessory recorded on this servisan that the store no
 * longer offers stays on offer, with the label it was recorded with, so it can still be unticked.
 */
export function correctionOptions(
  options: IntakeOptionLists,
  ticket: Pick<TicketDetailRow, 'peripherals'>,
): IntakeOptionLists {
  const offered = new Set(options.accessories.map((option) => option.id));
  const gone = ticket.peripherals
    .filter((option) => !offered.has(option.item))
    .map((option) => ({ id: option.item, label: option.label }));
  return { ...options, accessories: [...options.accessories, ...gone] };
}

/**
 * The `correctTicketDetails` input for a correction with no problems, against the lists from
 * `correctionOptions`. The command sends on only what differs.
 */
export function toCorrectionInput(
  ticket: TicketDetailRow,
  /** The form as it opened: a name or number left as it was takes the servisan's own by now. */
  initial: IntakeDraft,
  draft: IntakeDraft,
  options: IntakeOptionLists,
  reason: string,
): CorrectTicketDetailsInput {
  const { lockKind, passcode: typed } = draft.device;
  const passcode =
    lockKind === 'none' || typed === '' ? null : encodeScreenLock({ kind: lockKind, value: typed });
  // A lock saved as plain text before lock kinds is unchanged when its text is.
  const sameLock =
    passcode === ticket.devicePasscode ||
    (ticket.devicePasscode !== null &&
      decodeScreenLock(ticket.devicePasscode).kind === 'unknown' &&
      typed === ticket.devicePasscode);
  const opened = initial.customer.kind === 'new' ? initial.customer : null;
  const other = draft.otherPhone?.trim() || null;
  return {
    ticketId: ticket.id,
    customer:
      draft.customer.kind === 'existing'
        ? { customerId: draft.customer.customerId }
        : {
            name:
              draft.customer.name === opened?.name
                ? ticket.customerName
                : draft.customer.name.trim(),
            phone:
              draft.customer.phone === opened?.phone
                ? ticket.customerPhone
                : draft.customer.phone.trim() || null,
          },
    device: {
      brand: draft.device.brand.trim(),
      model: draft.device.model.trim(),
      color: draft.device.color.trim(),
      imei: draft.device.imei.trim() || null,
    },
    ...(draft.otherPhone === initial.otherPhone ? {} : { otherPhone: other }),
    ...(sameLock ? {} : { passcode }),
    complaint: draft.complaint.trim(),
    // One already recorded keeps its recorded label, so a renamed list entry is not a change.
    peripherals: chosenAccessories(draft, options.accessories).map(({ id, label }) => ({
      item: id,
      label: ticket.peripherals.find((option) => option.item === id)?.label ?? label,
    })),
    reason: reason.trim(),
  };
}

/**
 * Whether a claim's warranty has ended by now, so only an owner can open it. Judged when shown, not
 * when the intake started: an intake kept overnight may have outlived the warranty.
 */
export function claimWarrantyEnded(
  claimOf: NonNullable<IntakeDraft['claimOf']>,
  now: number,
): boolean {
  return claimOf.warrantyUntil === null || now > claimOf.warrantyUntil;
}

/** Why an open correction of a claim's reason can no longer finish: its finish was taken back. */
export function claimReasonStale(
  ticket: Pick<TicketDetailRow, 'location' | 'outAt' | 'outcome' | 'claimOfTicketId'>,
  can: Pick<RepairAbilities, 'warrantyException'>,
): StaleStep | null {
  return canChangeClaimReason(ticket, can) ? null : { kind: 'changed' };
}

/** Why an open repair type step can no longer finish. */
export function repairTypesStale(
  ticket: Pick<
    TicketDetailRow,
    'location' | 'outAt' | 'outcome' | 'claimOfTicketId' | 'quoteLines'
  >,
  can: Pick<RepairAbilities, 'intake' | 'work'>,
): StaleStep | null {
  if (canSetRepairTypes(ticket, can)) return null;
  if (ticket.location === 'returned') return { kind: 'returned' };
  return { kind: ticket.outcome === 'cancelled' ? 'cancelled' : 'changed' };
}

/**
 * What the customer owes: the cancellation fee on a cancelled servisan, else the agreed total, less
 * what an owner took off it once charged.
 */
export function amountOwed(
  row: Pick<TicketSummaryRow, 'location' | 'outcome' | 'cancelFee' | 'quoteTotal' | 'reduced'>,
): number {
  // A lost phone (HP hilang) is charged nothing: everything paid on it goes back.
  if (row.location === 'lost') return 0;
  // What the money ledger charges once the outcome is settled; the agreed price while it is open.
  return (ticketCharge(row)?.amount ?? row.quoteTotal) - row.reduced;
}

/** What is left to pay (`due`), or what goes back to the customer (`refund`). */
export interface Balance {
  readonly kind: 'due' | 'refund';
  readonly amount: number;
}

/** What a servisan's balance is read from. */
export type BalancedTicket = Pick<
  TicketSummaryRow,
  | 'outcome'
  | 'location'
  | 'cancelFee'
  | 'quoteTotal'
  | 'reduced'
  | 'downPayment'
  | 'paymentsReadable'
>;

/**
 * What is left to pay on the bill, or what goes back, given what was paid so far. Null while there
 * is none to say: the work is open and not priced yet, so a DP is only held; or an owner let the
 * phone go (Lepas HP), so nothing is owed and the DP stays. A lost phone is charged nothing: all
 * that was paid on it goes back. Null too for a reader who may not read what was paid.
 */
export function ticketBalance(ticket: BalancedTicket): Balance | null {
  if (!ticket.paymentsReadable) return null;
  const paid = ticket.downPayment ?? 0;
  if (ticket.location === 'released') return null;
  if (ticket.location === 'lost') return paid > 0 ? { kind: 'refund', amount: paid } : null;
  const owed = amountOwed(ticket);
  return ticketCharge(ticket) === null
    ? quoteBalance(owed, paid)
    : balanceAfterDownPayment(owed, paid);
}

/** The balance under a price still being agreed: null until it has one ("cek dulu"). */
export function quoteBalance(total: number, paid: number): Balance | null {
  return total <= 0 ? null : balanceAfterDownPayment(total, paid);
}

/**
 * What the customer still owes on a phone they took home (Bayar nanti, bon); 0 for any other, and
 * for a reader who may not read what was paid.
 */
export function owedAfterPickup(ticket: BalancedTicket): number {
  const balance = ticket.location === 'returned' ? ticketBalance(ticket) : null;
  return balance?.kind === 'due' ? balance.amount : 0;
}

/**
 * What a list says of a servisan's money beside its total: still owed after pickup, or what is left
 * to collect on a finished phone whose DP covered part of it. Null when the total says it all.
 */
export function rowBalance(
  ticket: BalancedTicket,
): { readonly kind: 'owed' | 'collect'; readonly amount: number } | null {
  const owed = owedAfterPickup(ticket);
  if (owed > 0) return { kind: 'owed', amount: owed };
  if (ticket.location !== 'in_store' || ticketCharge(ticket) === null) return null;
  const balance = ticketBalance(ticket);
  return balance?.kind === 'due' && (ticket.downPayment ?? 0) > 0
    ? { kind: 'collect', amount: balance.amount }
    : null;
}

/** Whether a proposed price can still be agreed to: not once the servisan was cancelled or the phone left. */
export function pricesOpen(ticket: Pick<TicketSummaryRow, 'outcome' | 'location'>): boolean {
  return ticket.outcome !== 'cancelled' && ticket.location === 'in_store';
}

/** Whether the repair's price is not charged: cancelled (its fee is), let go of, or lost. */
export function repairNotCharged(ticket: Pick<TicketSummaryRow, 'outcome' | 'location'>): boolean {
  return (
    ticket.outcome === 'cancelled' || ticket.location === 'released' || ticket.location === 'lost'
  );
}

/**
 * What the last money row under a total is called: what is left to pay, or what goes back. Before
 * pickup an overpaid DP goes back at the handover ("Kembalikan"); refunds a handover paid out are
 * already off what was paid, so money left to give back on a phone that went home is still owed
 * ("Lebih bayar"), never done.
 */
export function balanceLabelKey(kind: 'due' | 'refund', returned: boolean): RepairKey {
  if (kind === 'due') return 'repair.price.balance';
  return returned ? 'repair.price.owedBack' : 'repair.price.refundDue';
}

/**
 * What the money already paid on a servisan is called: its DP while the phone is in the store,
 * what was paid in all (DP and the rest) once it went home.
 */
/**
 * What marking a servisan repaired says: ready for the customer, or, while a price change still
 * waits for them, that it needs their answer first.
 */
export function repairedDoneKey(
  ticket: Pick<TicketSummaryRow, 'pendingProposals'> | undefined,
): RepairKey {
  return ticket !== undefined && ticket.pendingProposals > 0
    ? 'repair.done.repairedPriceWaiting'
    : 'repair.done.repaired';
}

export function paidLabelKey(
  ticket: Pick<TicketDetailRow, 'location' | 'downPayment' | 'deposit'>,
): RepairKey {
  if (ticket.location === 'returned') return 'repair.price.paid';
  return ticket.deposit !== null && ticket.deposit.paid >= (ticket.downPayment ?? 0)
    ? 'repair.price.downPaymentDeposit'
    : 'repair.price.downPayment';
}

/** Why an open down payment step can no longer finish: what it would do is no longer offered. */
export function downPaymentStale(
  ticket: Pick<
    TicketSummaryRow,
    'location' | 'outAt' | 'outcome' | 'downPayment' | 'paymentsReadable' | 'quoteTotal'
  > &
    Partial<Pick<TicketDetailRow, 'claimOfTicketId' | 'downPaymentSettled'>>,
  can: RepairAbilities,
  mode: DownPaymentMode,
): StaleStep | null {
  const { take, fix } = downPaymentActions(ticket, can);
  if (take === mode || fix === mode) return null;
  return { kind: ticket.location === 'returned' ? 'returned' : 'changed' };
}

/** What still stands between a typed down payment and saving it; null when it can be saved. */
export type DownPaymentGap =
  | 'aboveTotal'
  | 'amount'
  | 'method'
  | 'deposit'
  | 'reference'
  | 'correctAmount'
  | 'same'
  | 'reason'
  | 'wrongPayment'
  | 'wrongPaymentShort';

/**
 * A down payment being recorded or corrected, as typed. A new one is at least Rp 1; a correction
 * may bring it to nothing (removing it) but must change it and say why. Never above the total.
 */
export function downPaymentEntry(input: {
  readonly mode: DownPaymentMode;
  /** The typed amount; null when nothing is typed. */
  readonly typed: number | null;
  readonly reason: string;
  readonly current: number | null;
  readonly total: number;
  /** No method picked yet, where the store takes more than cash. */
  readonly methodMissing?: boolean;
  /** A new DP's method still lacks the reference it takes (an EDC's approval code). */
  readonly referenceMissing?: boolean;
  /** It is paid from the customer's deposit, and is more than they have left in it. */
  readonly depositExceeded?: boolean;
  /**
   * Lowering one paid by several methods: whether the wrong payment is still to be picked, or the
   * picked one holds less than the drop.
   */
  readonly wrongPayment?: 'unsaid' | 'short' | null;
}): {
  readonly amount: number | null;
  readonly aboveTotal: boolean;
  readonly gap: DownPaymentGap | null;
} {
  const correcting = input.mode === 'correct';
  const amount = input.typed ?? (correcting ? null : 0);
  const after = (amount ?? 0) + (input.mode === 'add' ? (input.current ?? 0) : 0);
  const aboveTotal = amount !== null && input.total > 0 && after > input.total;
  const gap: DownPaymentGap | null = aboveTotal
    ? 'aboveTotal'
    : !correcting
      ? amount === null || amount <= 0
        ? 'amount'
        : input.methodMissing === true
          ? 'method'
          : input.depositExceeded === true
            ? 'deposit'
            : input.referenceMissing === true
              ? 'reference'
              : null
      : amount === null
        ? 'correctAmount'
        : amount === input.current
          ? 'same'
          : amount > 0 && input.wrongPayment === 'unsaid'
            ? 'wrongPayment'
            : amount > 0 && input.wrongPayment === 'short'
              ? 'wrongPaymentShort'
              : input.reason.trim() === ''
                ? 'reason'
                : amount > 0 && input.methodMissing === true
                  ? 'method'
                  : amount > 0 && input.depositExceeded === true
                    ? 'deposit'
                    : amount > 0 && input.referenceMissing === true
                      ? 'reference'
                      : null;
  return { amount, aboveTotal, gap };
}

/**
 * The slips a ticket can print: the intake receipt always, the handover slip once it is ready, and
 * while the phone is out the paper that travels with it.
 */
export function printableSlips(
  ticket: Pick<TicketSummaryRow, 'outcome' | 'location' | 'outAt'>,
): readonly SlipPage[] {
  if (ticket.outAt !== null) return ['intake', 'travel'];
  return stepAllowed('handoverSlip', ticket) ? ['intake', 'handover'] : ['intake'];
}

/** How many times a slip was printed before; the travelling paper is not counted. */
export function timesPrinted(ticket: Pick<TicketDetailRow, 'slipPrints'>, slip: SlipPage): number {
  return slip === 'travel' ? 0 : ticket.slipPrints[slip];
}

/**
 * What the customer still owes once a down payment is taken off the total, or what the store gives
 * back when the down payment was more (a cancelled servisan whose fee is below it).
 */
export function balanceAfterDownPayment(
  total: number,
  downPayment: number,
): { readonly kind: 'due' | 'refund'; readonly amount: number } {
  return downPayment > total
    ? { kind: 'refund', amount: downPayment - total }
    : { kind: 'due', amount: total - downPayment };
}

/** What a cancelled servisan's customer gets back at pickup: the DP above the fee, if any. */
export function cancelRefund(downPayment: number, fee: number | null): number {
  return fee === null ? 0 : Math.max(0, downPayment - fee);
}

// ── an open step after the ticket changed ────────────────────────────────────────────────────

/**
 * A step the ticket opens full screen, named by what it finishes. `before` starts (or resumes,
 * or reopens) the work; `after` marks it repaired; `proposal` decides one proposed line and
 * `correctPrice` puts an agreed one right.
 */
export type TicketStep =
  | {
      readonly kind:
        | 'before'
        | 'after'
        | 'markUnrepairable'
        | 'sendOut'
        | 'takeBack'
        | 'waitForParts'
        | 'cancel'
        | 'assign'
        | 'changePrice'
        | 'proposePrice'
        | 'handover'
        | 'correctDetails'
        | 'undoHandover'
        | 'changeCancelFee'
        | 'release'
        | 'markLost'
        | 'reopenCancelled'
        | 'changeReadyBy'
        | 'agreeRisks'
        | 'shopDamage'
        | 'addNote'
        | 'logCall'
        /** Two or three prices for the customer to pick from. */
        | 'offerPrices';
    }
  | { readonly kind: 'proposal'; readonly lineId: string }
  /** `was`: what the line counted at when the step opened. */
  | { readonly kind: 'correctPrice'; readonly lineId: string; readonly was: number };

/** Why an open step can no longer finish, said in terms of what happened to the ticket. */
export type StaleStep =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'returned' }
  /** An owner let the phone go (Lepas HP). */
  | { readonly kind: 'released' }
  /** An owner closed the servisan as lost (HP hilang). */
  | { readonly kind: 'lost' }
  | { readonly kind: 'proposalDecided'; readonly decision: 'applied' | 'declined' }
  | { readonly kind: 'proposalPending' }
  /** Anything else, such as another technician starting first or the ticket reopened. */
  | { readonly kind: 'changed' };

const STEP_ACTIONS: Readonly<Record<TicketStep['kind'], readonly TicketAction[]>> = {
  before: ['start', 'resume', 'reopen'],
  after: ['markRepaired'],
  markUnrepairable: ['markUnrepairable'],
  sendOut: ['sendOut'],
  takeBack: ['takeBack'],
  waitForParts: ['waitForParts'],
  cancel: ['cancel'],
  assign: ['assign'],
  changePrice: ['changePrice'],
  correctPrice: ['changePrice'],
  proposePrice: ['proposePrice'],
  offerPrices: ['changePrice', 'proposePrice'],
  handover: ['handover'],
  correctDetails: ['correctDetails'],
  undoHandover: ['undoHandover'],
  changeCancelFee: ['changeCancelFee'],
  release: ['release', 'giveToShop'],
  markLost: ['markLost'],
  reopenCancelled: ['reopenCancelled'],
  changeReadyBy: ['changeReadyBy'],
  agreeRisks: ['agreeRisks'],
  shopDamage: ['shopDamage'],
  addNote: ['addNote'],
  logCall: ['logCall'],
  proposal: ['decidePrice'],
};

/**
 * Whether an open step still leads somewhere, given the ticket as it reads now. A step stays open
 * while a colleague's change syncs in, so it is checked against the same rule that offered it
 * (`ticketActions`): `null` while it can still finish, otherwise what changed, so the step can say
 * so instead of letting the user fill it in for a refusal.
 */
export function staleStep(
  step: TicketStep,
  ticket: Pick<
    TicketDetailRow,
    | 'outcome'
    | 'location'
    | 'outAt'
    | 'technicianId'
    | 'pendingProposals'
    | 'quoteLines'
    | 'returnedAt'
    | 'readyAt'
    | 'claims'
    | 'forStore'
  >,
  can: RepairAbilities,
  userId: string,
  now: number = Date.now(),
  uncollectedLimit: number | null = null,
): StaleStep | null {
  const actions = ticketActions(ticket, can, userId, now, uncollectedLimit);
  const line =
    step.kind === 'proposal' ? ticket.quoteLines.find((row) => row.id === step.lineId) : undefined;
  const lineOpen =
    step.kind === 'proposal'
      ? line?.status === 'proposed'
      : step.kind !== 'correctPrice' ||
        ticket.quoteLines.some(
          (row) => row.id === step.lineId && row.amount === step.was && correctableLine(row),
        );
  if (lineOpen && STEP_ACTIONS[step.kind].some((action) => actions.includes(action))) return null;

  if (
    ticket.location === 'returned' &&
    step.kind !== 'undoHandover' &&
    step.kind !== 'changeCancelFee'
  ) {
    return { kind: 'returned' };
  }
  if (ticket.location === 'released') return { kind: 'released' };
  if (ticket.location === 'lost') return { kind: 'lost' };
  if (line !== undefined && (line.status === 'applied' || line.status === 'declined')) {
    return { kind: 'proposalDecided', decision: line.status };
  }
  if (ticket.outcome === 'cancelled') return { kind: 'cancelled' };
  if (step.kind === 'handover' && ticket.pendingProposals > 0) return { kind: 'proposalPending' };
  return { kind: 'changed' };
}

/** The customer's other number, kept since their own phone stays in the store; null without one. */
export function otherPhone(ticket: Pick<TicketDetailRow, 'events'>): string | null {
  const set = ticket.events.filter((event) => event.kind === REPAIR_OP.otherPhoneSet).at(-1);
  const phone = set?.detail['otherPhone'];
  return typeof phone === 'string' ? phone : null;
}

/** Every number the customer can be rung on, their own first. */
export function phonesOf(ticket: Pick<TicketDetailRow, 'customerPhone' | 'events'>): string[] {
  return [ticket.customerPhone, otherPhone(ticket)].filter((phone) => phone !== null);
}

/** Who took a phone that is home, when it was not its customer; else null. */
export function collectedBy(ticket: Pick<TicketDetailRow, 'location' | 'events'>): string | null {
  if (ticket.location !== 'returned') return null;
  const handover = ticket.events.filter((event) => event.kind === 'repair.device_returned').at(-1);
  const name = handover?.detail['collectedBy'];
  return typeof name === 'string' ? name : null;
}

// ── photos ──────────────────────────────────────────────────────────────────────────────────

/** A stored photo as a verifiable thumbnail ref: its hash rode in the signed op (06 §6). */
export function photoThumbnailRef(photo: TicketPhotoRow): ThumbnailRef {
  return {
    kind: 'signed',
    mediaId: photo.mediaId,
    sha256: photo.mediaSha256,
    mime: photo.mediaMime as MediaRefMime,
  };
}

export function workPhotos(
  ticket: Pick<TicketDetailRow, 'photos'>,
  stage: WorkPhotoStage,
): TicketPhotoRow[] {
  return ticket.photos
    .filter((photo) => workPhotoStage(photo.slot) === stage)
    .sort((a, b) => a.capturedAt - b.capturedAt);
}

/** The ticket's ownership video: the latest clip taken, or null when there is none. */
export function ownershipVideoOf(ticket: Pick<TicketDetailRow, 'photos'>): TicketPhotoRow | null {
  return (
    ticket.photos
      .filter((photo) => isOwnershipVideoSlot(photo.slot))
      .sort((a, b) => b.capturedAt - a.capturedAt)[0] ?? null
  );
}

export function videoRefOf(photo: TicketPhotoRow): VideoMediaRef {
  return { mediaId: photo.mediaId, sha256: photo.mediaSha256, mime: photo.mediaMime as VideoMime };
}

export function photoInSlot(
  ticket: Pick<TicketDetailRow, 'photos'>,
  slot: string,
): TicketPhotoRow | null {
  return ticket.photos.find((photo) => photo.slot === slot) ?? null;
}

export { capturedThumbnailRef } from '../screen-kit/media.js';

// ── money ───────────────────────────────────────────────────────────────────────────────────

/**
 * Whole rupiah from what was typed ("650.000", "Rp 650000"); null when there are no digits or the
 * amount is more than a line may carry.
 */
export function parseRupiah(text: string): number | null {
  return parseRupiahUpTo(text, MAX_LINE_AMOUNT);
}

/** Whether a keystroke in an amount field should be kept: a too-long amount is not typed at all. */
export function acceptsRupiahText(text: string): boolean {
  return acceptsRupiahTextUpTo(text, MAX_LINE_AMOUNT);
}

/** Kinds offered when adding a price line. Adjustments (either sign) stay a back-office tool. */
export const PRICE_KINDS = [
  'part',
  'labour',
  'discount',
] as const satisfies readonly QuoteLineKind[];
export type PriceKind = (typeof PRICE_KINDS)[number];

/** The kinds a user may add: a discount lowers the price, so only those who may discount see it. */
export function priceKinds(discount: boolean): readonly PriceKind[] {
  return PRICE_KINDS.filter((kind) => kind !== 'discount' || discount);
}

/**
 * Whether a discount or a cancel goes to an owner instead: this user may not do it at all, or it
 * is beyond their limit (`limit` as `ModulePort.limitOf` gives it, null when not limited).
 */
export function asksApproval(holds: boolean, limit: number | null, amount: number): boolean {
  return !holds || (limit !== null && amount > limit);
}

/**
 * What the price drops still standing on a servisan take off: its discounts (all but declined ones)
 * and what corrections took off its prices. A discount limit is per servisan, so they count with the
 * next one (repair rules, `discountsStanding`).
 */
export function discountsStanding(
  lines: readonly Pick<QuoteLineRow, 'amount' | 'status' | 'loweredBy'>[],
): number {
  return lines.reduce(
    (sum, line) =>
      line.status === 'declined' ? sum : sum + (line.amount < 0 ? -line.amount : line.loweredBy),
    0,
  );
}

/** Whether a price line may be put right (Koreksi harga): a price that counts, not a discount. */
export function correctableLine(
  line: Pick<QuoteLineRow, 'kind' | 'amount' | 'typedAmount' | 'status'>,
): boolean {
  return (
    (line.status === 'intake' || line.status === 'applied') &&
    line.kind !== 'discount' &&
    // One put down to nothing by a correction is put right by another.
    (line.amount > 0 || line.typedAmount !== null)
  );
}

/** Why it is asked: the user may not do it, or it is beyond their limit. */
export function askedBecauseKey(holds: boolean): RepairKey {
  return holds ? 'repair.approval.overLimit' : 'repair.approval.needsApproval';
}

/** What the approver of a Bayar nanti reads besides the debt: the customer's bon, when they have one. */
export function handoverSubjectOf(
  ticketNumber: string,
  terms: { readonly bonLimit: number; readonly bonOwed: number } | undefined,
): ApprovalSubject {
  return {
    label: ticketNumber,
    lines: [],
    bon:
      terms === undefined || terms.bonLimit <= 0
        ? null
        : { limit: terms.bonLimit, owed: terms.bonOwed },
  };
}

/** What the approver of a discount reads besides it: the servisan's price now. */
export function discountSubjectOf(ticket: {
  readonly ticketNumber: string;
  readonly quoteTotal: number;
}): ApprovalSubject {
  return { label: ticket.ticketNumber, lines: [], total: Number(ticket.quoteTotal) };
}

/** What the approver of a price put right reads besides it: the line and the servisan's price now. */
export function correctionSubjectOf(
  ticket: Parameters<typeof discountSubjectOf>[0],
  line: string | null,
): ApprovalSubject {
  return { ...discountSubjectOf(ticket), ...(line === null ? {} : { line }) };
}

/**
 * What the approver of a cancel reads, as the asker saw it: the fee it charges and what of the
 * down payment goes back. `downPayment` null when this reader may not read money.
 */
export function cancelSubjectOf(
  ticketNumber: string,
  fee: number,
  downPayment: number | null,
): ApprovalSubject {
  return {
    label: ticketNumber,
    lines: [],
    cancel: {
      fee,
      ...(downPayment === null ? {} : { refund: cancelRefund(downPayment, fee) }),
    },
  };
}

/** An answered cancel as the servisan's history holds it: its fee, and opened again since. */
export function cancelStanding(
  /** The cancels and reopenings recorded with or after the answer, oldest first. */
  events: readonly {
    readonly kind: string;
    readonly detail: Readonly<Record<string, unknown>>;
  }[],
): { readonly fee: number | null; readonly undone: boolean } | null {
  const at = events.findIndex((event) => event.kind === REPAIR_OP.ticketCancelled);
  const cancelled = events[at];
  if (cancelled === undefined) return null;
  const fee = cancelled.detail['fee'];
  return {
    fee: typeof fee === 'number' ? fee : null,
    undone: events.slice(at + 1).some((event) => event.kind === REPAIR_OP.ticketReopened),
  };
}

/** What an answered cancel reads: the fee it charged, never the store's fee as it is now. */
export function cancelAnsweredSubject(
  ticketNumber: string,
  decided: ReturnType<typeof cancelStanding>,
): ApprovalSubject {
  return {
    label: ticketNumber,
    lines: [],
    ...(decided === null || decided.fee === null ? {} : { cancel: { fee: decided.fee } }),
    ...(decided?.undone === true ? { undone: true } : {}),
  };
}

/**
 * Whether the counter may let the phone go unpaid now ("Bayar nanti"), and if not, where asking
 * stands. `requests` are the servisan's Bayar nanti requests, newest first.
 * - `own`: they may, within their limit;
 * - `bon`: it fits what is left of the customer's bon limit, so anyone at the counter may;
 * - `permitted`: an owner approved it for at least what is due (`by` names them);
 * - `waiting`: they asked, and the answer has not come (`short`: a colleague asked for less than is
 *   left now, and only they can take that back);
 * - `ask`: they may ask (`rejected` is the last answer when it was no; `asked` is their own open
 *   request, which covers less than is left now and which a new one replaces);
 * - `none`: they can neither do it nor ask.
 * `payNow` is what must be paid now for an open request or approval to cover the rest.
 */
export type PayLaterAccess =
  | { readonly kind: 'own' }
  | { readonly kind: 'bon' }
  | { readonly kind: 'permitted'; readonly by: string | null; readonly payNow: number }
  | { readonly kind: 'waiting'; readonly payNow: number; readonly short: boolean }
  | {
      readonly kind: 'ask';
      readonly because: RepairKey;
      readonly rejected: ApprovalRow | null;
      readonly asked: ApprovalRow | null;
      readonly payNow: number;
    }
  | { readonly kind: 'none' };

/** The newest Bayar nanti request still open: waiting, or approved and not used yet. */
export function openPayLater(requests: readonly ApprovalRow[]): ApprovalRow | null {
  return (
    requests.find(
      (row) => row.status === 'waiting' || (row.status === 'approved' && row.openPermit),
    ) ?? null
  );
}

export function payLaterAccess(args: {
  readonly holds: boolean;
  readonly limit: number | null;
  readonly canAsk: boolean;
  /** What stays unpaid. */
  readonly due: number;
  /** All there is to pay, with what is paid now; what stays unpaid when left out. */
  readonly total?: number;
  readonly requests: readonly ApprovalRow[];
  /** What the customer may still take on bon; null without a bon limit, or with bon past due. */
  readonly bonRoom?: number | null;
}): PayLaterAccess {
  const { holds, limit, canAsk, due, total = due, requests, bonRoom = null } = args;
  const payNow = (row: ApprovalRow): number => Math.max(0, total - row.amount);
  if (bonRoom !== null && due <= bonRoom) return { kind: 'bon' };
  // Only a permit whose servisan still stands as approved (`openPermit`): one for another
  // customer or price has lapsed.
  const permit = requests.find(
    (row) => row.status === 'approved' && row.openPermit && row.amount >= due,
  );
  if (permit !== undefined) {
    return { kind: 'permitted', by: permit.decidedByName, payNow: payNow(permit) };
  }
  if (!asksApproval(holds, limit, due)) return { kind: 'own' };
  if (!canAsk) return { kind: 'none' };
  const waiting = requests.find((row) => row.status === 'waiting');
  if (waiting !== undefined && (waiting.amount >= due || !waiting.mine)) {
    return { kind: 'waiting', payNow: payNow(waiting), short: waiting.amount < due };
  }
  const last = requests[0];
  const open = openPayLater(requests);
  return {
    kind: 'ask',
    because: askedBecauseKey(holds),
    rejected: last?.status === 'rejected' ? last : null,
    asked: waiting ?? null,
    payNow: open === null ? 0 : payNow(open),
  };
}

/**
 * What a phone field keeps of what was typed or pasted: digits, spaces and dashes, and a "+" only
 * at the start. Android's phone keypad also offers ". , ( ) * # N /", which no number here needs.
 */
export function phoneText(text: string): string {
  return text.replace(/[^\d\s+-]/g, '').replace(/(?!^)\+/g, '');
}

/** The signed amount a line contributes: discounts subtract. Adjustments are entered signed. */
export function signedAmount(kind: QuoteLineKind, amount: number): number {
  return kind === 'discount' ? -Math.abs(amount) : amount;
}

/**
 * How far a typed price line takes a charged servisan's total below its bill (charged less what
 * was taken off), which "Kurangi tagihan" then lowers; 0 when it stays at or above it, nothing is
 * charged, or no amount is typed yet.
 */
export function belowBillBy(
  bill: { readonly billed: number; readonly quoteTotal: number } | null,
  kind: QuoteLineKind,
  amount: number | null,
): number {
  if (bill === null || amount === null) return 0;
  return Math.max(0, bill.billed - (bill.quoteTotal + signedAmount(kind, amount)));
}

// ── intake ──────────────────────────────────────────────────────────────────────────────────
//
// Every list the counter picks from (checks, accessories, photo angles, brands, ready-by) is the
// store's current `IntakeOptionLists` (intake-options.ts), handed in by the screen. The draft keys
// its answers by option id, so a list that syncs in mid-intake keeps whatever still applies.

/** When a phone promised for a day is ready: five in the afternoon, or closing time where earlier. */
const READY_MINUTES = 17 * 60;

/**
 * What a ready-by choice promises: 17.00 on the store's clock, or its closing hour where that is
 * earlier; null when not known yet. `ready` is a ready-by option id: its number of days. A day the
 * store is closed promises its next open day instead. Today stands: the phone is taken in on it.
 */
export function readyAtFor(
  ready: string,
  now: number,
  hours: StoreHours = currentHours(NO_HOURS_SET),
): number | null {
  const days = readyDays(ready);
  if (days === null) return null;
  const today = storeClock(now);
  const wanted = storeTime(today.year, today.month, today.day + days, 0);
  const day = days === 0 ? wanted : openDayFrom(hours, wanted);
  const at = day + Math.min(READY_MINUTES, openOn(hours, day)?.close ?? READY_MINUTES) * 60_000;
  // "Today" taken in after five still has to be later than now: a couple of hours, on the hour.
  return at > now ? at : storeTime(today.year, today.month, today.day, today.hours + 2);
}

const zLineDraft = z.strictObject({
  kind: z.enum(QUOTE_LINE_KINDS),
  description: z.string(),
  amount: z.number().int(),
  /** The repair and grade (`type|grade`) whose list price filled this line; absent when typed in. */
  listed: z.string().optional(),
  /**
   * The item of Barang a line of "Beli + pasang sparepart" sells, with its Jual price for this
   * customer: null without one, absent until it is read.
   */
  part: z
    .strictObject({ itemId: z.string(), price: z.number().int().nullable().optional() })
    .optional(),
  /** It holds the price told to Tanya AI (`toldPrice`), which the list's price does not replace. */
  told: z.literal(true).optional(),
});

/** The ready-by answers drafts held before the choices were editable, as their option ids. */
const LEGACY_READY: Readonly<Record<string, string>> = {
  today: '0',
  tomorrow: '1',
  threeDays: '3',
};

/**
 * An intake in progress. Kept across an idle lock like a notes draft (SEC-AUTH-08), so the shape is
 * parsed on restore rather than trusted; a value that does not parse restores nothing.
 */
const zIntakeDraft = z.strictObject({
  kind: z.literal('intake'),
  step: z.number().int().min(0),
  customer: z.union([
    z.strictObject({
      kind: z.literal('existing'),
      customerId: z.string(),
      name: z.string(),
      phone: z.string().nullable(),
    }),
    z.strictObject({ kind: z.literal('new'), name: z.string(), phone: z.string() }),
  ]),
  /** Another number for the customer, as typed; null until its field is opened. */
  otherPhone: z.string().nullable().default(null),
  /** The risks the customer agrees to; null until that part of the form is opened. */
  agreedRisks: zAgreedRisks.nullable().default(null),
  device: z
    .strictObject({
      brand: z.string(),
      model: z.string(),
      color: z.string(),
      imei: z.string(),
      /** How the phone is locked; `passcode` holds the PIN, password or pattern (screen-lock.ts). */
      lockKind: z.enum(['none', ...SCREEN_LOCK_KINDS]).optional(),
      passcode: z.string(),
    })
    // A draft saved before lock kinds kept a typed passcode only.
    .transform(({ lockKind, ...device }) => ({
      ...device,
      lockKind: lockKind ?? (device.passcode === '' ? ('none' as const) : ('password' as const)),
    })),
  complaint: z.string(),
  /** The repair type ids picked; a draft saved before repair types has none. */
  repairTypes: z.array(z.string()).default([]),
  /** The part grade picked per repair type id; a draft saved before grades has none. */
  grades: z.record(z.string(), z.string()).default({}),
  intakeNotes: z.string(),
  checks: z.record(z.string(), z.enum(CHECKLIST_STATES)),
  peripherals: z.array(z.string()),
  /** Photo per angle id. */
  photos: z.record(z.string(), zMediaRef),
  /** The customer's ownership video, when a picked repair type asks for one. */
  ownershipVideo: zVideoRef.nullable().default(null),
  lines: z.array(zLineDraft),
  /** The list lines (`type|grade`) the counter took out, so they are not filled in again. */
  unlisted: z.array(z.string()).default([]),
  /** Rupiah the customer paid up front, as typed; '' when nothing was paid. */
  downPayment: z.string().default(''),
  /** How the DP came in: `cash` or `account:<id>`. */
  downPaymentAccount: z.string().default(NO_METHOD),
  /** The DP's reference, as an EDC's approval code; '' when none. */
  downPaymentReference: z.string().default(''),
  /** The ready-by option id picked, or '' while the store's default stands. */
  ready: z.string().transform((ready) => LEGACY_READY[ready] ?? ready),
  /** The id the ticket will get, taken when the intake starts so it can only be opened once. */
  ticketId: z.string().optional(),
  /** The servisan this intake is a warranty claim on; null for an ordinary intake. */
  claimOf: z
    .strictObject({
      ticketId: z.string(),
      ticketNumber: z.string(),
      /** When that servisan's warranty ends; null when it had none. */
      warrantyUntil: z.number().int().nullable(),
      /** The IMEI that servisan wrote down, fixed on the claim; '' when it had none. */
      imei: z.string().default(''),
      /** Only in a draft kept by an earlier version of the app: false while its lock was not asked. */
      lockAsked: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  /**
   * Who started it. An unfinished intake belongs to the device, so a colleague may carry on with
   * it; the servisan is recorded under whoever saves it (Joseph, 2026-10-31).
   */
  startedBy: z.strictObject({ userId: z.string(), name: z.string() }).nullable().default(null),
  /** The customer waits in the store for the phone; a draft saved before the queue had none. */
  waiting: z.boolean().default(false),
  /** Ya or Tidak to automatic WhatsApp messages; null while not asked. */
  messagesAgreed: z.boolean().nullable().default(null),
  /** The technician the counter gives the work to; null leaves it to be taken. */
  technicianId: z.string().nullable().default(null),
  /** The booking this customer came for; null for one who came without. */
  bookingId: z.string().nullable().default(null),
  /** The phone another of the business's stores sent here; null for a customer's own. */
  storeJob: z.strictObject({ id: z.string(), fromStoreId: z.string() }).nullable().default(null),
  /** The Tanya AI answer that filled it in; null for one started by hand. */
  aiTurnId: z.string().nullable().default(null),
  /** The whole price that was told to it; null when none was. */
  toldPrice: z.number().int().nullable().default(null),
});

export type IntakeDraft = z.infer<typeof zIntakeDraft>;

/**
 * The draft as the device keeps it, naming who started it the first time it is kept (once their
 * name is known: the staff list may still be loading).
 */
export function keptIntakeDraft(
  draft: IntakeDraft,
  person: { readonly userId: string; readonly name: string },
): IntakeDraft {
  return draft.startedBy !== null || person.name === ''
    ? draft
    : { ...draft, startedBy: { userId: person.userId, name: person.name } };
}

/** Who started this intake, when it was someone other than `userId`; null otherwise. */
export function startedByOther(draft: IntakeDraft | null, userId: string): string | null {
  const started = draft?.startedBy ?? null;
  return started === null || started.userId === userId ? null : started.name;
}
export type QuoteLineDraft = z.infer<typeof zLineDraft>;

export function parseIntakeDraft(value: unknown): IntakeDraft | null {
  const parsed = zIntakeDraft.safeParse(value);
  if (!parsed.success) return null;
  const draft = parsed.data;
  // An earlier version filled in the lock of the servisan claimed on; the customer is asked it anew.
  return draft.claimOf?.lockAsked === false
    ? { ...draft, device: { ...draft.device, lockKind: 'none', passcode: '' } }
    : draft;
}

/**
 * A handover in progress: what was ticked, paid, photographed and signed. Kept like an intake, so
 * a lock, a system font change (the screens remount) or Android recreating the app does not make
 * the counter take the customer's signature again.
 */
const zHandoverDraft = z.strictObject({
  kind: z.literal('handover'),
  ticketId: z.string(),
  photo: zMediaRef.nullable(),
  signature: zMediaRef.nullable(),
  note: z.string(),
  /** Who takes the phone when not its customer; absent until someone says so. */
  collectedBy: z.string().optional(),
  /** The checklist lines ticked, as `kind:item`. */
  ticked: z.array(z.string()),
  payment: z.strictObject({
    /** The payment lines as typed; null while the counter has not touched them. */
    lines: z
      .array(
        // Not strict: a line kept by an earlier build held its QR besides, which is dropped.
        z.object({
          key: z.string(),
          account: z.string(),
          amount: z.string(),
          amountTyped: z.boolean().optional(),
          tendered: z.string(),
          reference: z.string(),
        }),
      )
      .nullable(),
    payLater: z.boolean(),
    unpaidReason: z.string(),
  }),
});

export type HandoverDraft = z.infer<typeof zHandoverDraft>;

/** The repair work a user has in progress: one intake or one handover at a time. */
export type RepairDraft = IntakeDraft | HandoverDraft;

export function parseRepairDraft(value: unknown): RepairDraft | null {
  const parsed = z.union([zIntakeDraft, zHandoverDraft]).safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function emptyIntakeDraft(): IntakeDraft {
  return {
    kind: 'intake',
    step: 0,
    customer: { kind: 'new', name: '', phone: '' },
    otherPhone: null,
    agreedRisks: null,
    device: { brand: '', model: '', color: '', imei: '', lockKind: 'none', passcode: '' },
    complaint: '',
    repairTypes: [],
    grades: {},
    intakeNotes: '',
    checks: {},
    peripherals: [],
    photos: {},
    ownershipVideo: null,
    lines: [],
    unlisted: [],
    downPayment: '',
    downPaymentAccount: NO_METHOD,
    downPaymentReference: '',
    ready: '',
    claimOf: null,
    startedBy: null,
    waiting: false,
    messagesAgreed: null,
    technicianId: null,
    bookingId: null,
    storeJob: null,
    aiTurnId: null,
    toldPrice: null,
  };
}

/** The price told to Tanya AI, while the lines come to another total: the price step says it. */
export function toldPriceLeft(draft: Pick<IntakeDraft, 'lines' | 'toldPrice'>): number | null {
  return draft.toldPrice === null || intakeTotal(draft.lines) === draft.toldPrice
    ? null
    : draft.toldPrice;
}

/** Whether the draft holds anything worth keeping or asking before discarding. */
/** The draft without line `index`; a line the list filled stays out once taken out. */
export function withoutLine(
  draft: Pick<IntakeDraft, 'lines' | 'unlisted'>,
  index: number,
): Pick<IntakeDraft, 'lines' | 'unlisted'> {
  const listed = draft.lines[index]?.listed;
  return {
    lines: draft.lines.filter((_, i) => i !== index),
    unlisted:
      listed === undefined || draft.unlisted.includes(listed)
        ? draft.unlisted
        : [...draft.unlisted, listed],
  };
}

/**
 * Line `index`, typed below its list price, back at the list's price with the difference as a
 * discount line under it, so the lower price stands as the discount it is.
 */
export function listedAsDiscount(
  lines: readonly QuoteLineDraft[],
  index: number,
  listAmount: number,
  description: string,
): QuoteLineDraft[] {
  const line = lines[index];
  if (line === undefined || line.amount >= listAmount) return [...lines];
  const discount: QuoteLineDraft = {
    kind: 'discount',
    description,
    amount: listAmount - line.amount,
  };
  return [
    ...lines.slice(0, index),
    { ...line, amount: listAmount },
    discount,
    ...lines.slice(index + 1),
  ];
}

export function intakeDirty(draft: IntakeDraft): boolean {
  const empty = emptyIntakeDraft();
  return JSON.stringify({ ...draft, step: 0, ticketId: undefined }) !== JSON.stringify(empty);
}

/**
 * The ready-by choice in force: the one picked if the store still offers it, otherwise the
 * store's default, "tomorrow" when offered (what the counter promised most before), else the first.
 */
export function chosenReady(
  draft: Pick<IntakeDraft, 'ready'>,
  readyBy: readonly IntakeOption[],
): string {
  if (readyBy.some((option) => option.id === draft.ready)) return draft.ready;
  return (readyBy.find((option) => option.id === '1') ?? readyBy[0])?.id ?? '';
}

export const INTAKE_STEPS = [
  'customer',
  'device',
  'condition',
  'photos',
  'price',
  'review',
] as const;
export type IntakeStep = (typeof INTAKE_STEPS)[number];

/** What still blocks a step, as the fields to point at. Empty means the step is complete. */
export type IntakeProblem =
  | 'customerName'
  | 'customerPhone'
  | 'otherPhone'
  | 'messagesAgreed'
  | 'deviceBrand'
  | 'deviceImei'
  | 'deviceModel'
  | 'screenLock'
  | 'complaint'
  | 'grade'
  | 'installMixed'
  | 'photos'
  /** Taken on the paired phone and not here yet (`withPhotoProgress`). */
  | 'photosComing'
  | 'ownershipVideo'
  | 'quoteLines'
  | 'incompleteLine'
  | 'negativeTotal'
  | 'belowList'
  | 'installPart'
  | 'installPartPrice'
  | 'installFee'
  | 'downPaymentAboveTotal'
  | 'downPaymentMethod'
  | 'downPaymentDeposit'
  | 'downPaymentReference';

/** What each problem says, on the phone and on the PC. */
export const INTAKE_PROBLEM_KEY: Readonly<Record<IntakeProblem, RepairKey>> = {
  customerName: 'repair.problem.customerName',
  customerPhone: 'repair.problem.customerPhone',
  otherPhone: 'repair.problem.customerPhone',
  messagesAgreed: 'repair.problem.messagesAgreed',
  deviceBrand: 'repair.problem.deviceBrand',
  deviceModel: 'repair.problem.deviceModel',
  deviceImei: 'repair.problem.deviceImei',
  screenLock: 'repair.problem.screenLock',
  complaint: 'repair.problem.complaint',
  grade: 'repair.problem.grade',
  installMixed: 'repair.problem.installMixed',
  photos: 'repair.problem.photos',
  photosComing: 'repair.problem.photosComing',
  ownershipVideo: 'repair.problem.ownershipVideo',
  quoteLines: 'repair.problem.quoteLines',
  incompleteLine: 'repair.problem.incompleteLine',
  negativeTotal: 'repair.problem.negativeTotal',
  belowList: 'repair.problem.belowList',
  installPart: 'repair.problem.installPart',
  installPartPrice: 'repair.problem.installPartPrice',
  installFee: 'repair.problem.installFee',
  downPaymentAboveTotal: 'repair.problem.downPaymentAboveTotal',
  downPaymentMethod: 'repair.problem.downPaymentMethod',
  downPaymentDeposit: 'repair.problem.downPaymentDeposit',
  downPaymentReference: 'repair.problem.downPaymentReference',
};

/**
 * Whether intake asks the customer about automatic WhatsApp messages: the store sends them, and
 * their number can take one.
 */
export function asksMessages(
  draft: Pick<IntakeDraft, 'customer'>,
  sendsMessages: boolean,
): boolean {
  return sendsMessages && whatsAppNumber(draft.customer.phone) !== null;
}

export function stepProblems(
  draft: IntakeDraft,
  step: IntakeStep,
  options: IntakeOptionLists,
  /** The store's payment methods besides cash, for the DP's reference. */
  accounts: readonly PaymentAccountRow[] = [],
  /** What the price list asks for the picked repairs (listed-quote.ts), 0 when it has none. */
  floor = 0,
  /** The customer's deposit ("Titipan"), which may pay the DP. */
  deposit: PaymentDeposit | null = null,
  /** The store's WhatsApp sends by itself, so the customer is asked first. */
  sendsMessages = false,
): IntakeProblem[] {
  const problems: IntakeProblem[] = [];
  switch (step) {
    case 'customer':
      if (draft.customer.kind === 'new' && draft.customer.name.trim() === '') {
        problems.push('customerName');
      }
      if (draft.customer.kind === 'new' && phoneInvalid(draft.customer.phone)) {
        problems.push('customerPhone');
      }
      if (phoneInvalid(draft.otherPhone ?? '')) problems.push('otherPhone');
      if (asksMessages(draft, sendsMessages) && draft.messagesAgreed === null) {
        problems.push('messagesAgreed');
      }
      break;
    case 'device':
      if (draft.device.brand.trim() === '') problems.push('deviceBrand');
      if (draft.device.model.trim() === '') problems.push('deviceModel');
      if (imeiInvalid(draft.device.imei)) problems.push('deviceImei');
      // A chosen lock with nothing entered (a pattern shorter than Android allows is kept as '')
      // would save as no lock; the counter picks "Tidak ada" for that.
      if (draft.device.lockKind !== 'none' && draft.device.passcode === '') {
        problems.push('screenLock');
      }
      break;
    case 'condition':
      if (draft.complaint.trim() === '') problems.push('complaint');
      if (draft.claimOf === null && gradesMissing(draft.repairTypes, draft.grades, options)) {
        problems.push('grade');
      }
      if (draft.claimOf === null && installMixed(draft.repairTypes)) problems.push('installMixed');
      break;
    case 'photos':
      if (nextMissingPhoto(draft, options.photoAngles) !== null) problems.push('photos');
      if (intakeNeedsVideo(draft, options) && draft.ownershipVideo === null) {
        problems.push('ownershipVideo');
      }
      break;
    case 'price': {
      const install = installsPart(draft) ? installProblem(draft.lines) : null;
      // An amount with no description would be dropped on save, so it is named, not lost.
      if (draft.lines.some((line) => line.description.trim() === '' && line.amount !== 0)) {
        problems.push('incompleteLine');
      }
      if (quotedLines(draft).length === 0) {
        problems.push(installsPart(draft) ? 'installPart' : 'quoteLines');
      }
      // Mirrors `openTicket`: discounts can bring the price to nothing, never below it.
      else if (intakeTotal(draft.lines) < 0) problems.push('negativeTotal');
      // Mirrors `openTicket`: a price comes down from the list only by a discount.
      else if (belowList(quoteAmounts(draft.lines), floor)) problems.push('belowList');
      else if (install !== null) problems.push(install);
      // Mirrors `openTicket`: more than a known price up front is change, not a payment. With no
      // price yet (to be checked first), any deposit stands.
      else if (
        intakeTotal(draft.lines) > 0 &&
        intakeDownPayment(draft) > intakeTotal(draft.lines)
      ) {
        problems.push('downPaymentAboveTotal');
      }
      if (
        intakeDownPayment(draft) > 0 &&
        methodMissing(draft.downPaymentAccount, accounts, deposit)
      ) {
        problems.push('downPaymentMethod');
      } else if (
        depositExceeded(draft.downPaymentAccount, intakeDownPayment(draft), accounts, deposit)
      ) {
        problems.push('downPaymentDeposit');
      } else if (
        intakeDownPayment(draft) > 0 &&
        referenceMissing(draft.downPaymentAccount, draft.downPaymentReference, accounts, deposit)
      ) {
        problems.push('downPaymentReference');
      }
      break;
    }
    case 'review':
      for (const earlier of INTAKE_STEPS.slice(0, -1)) {
        problems.push(
          ...stepProblems(draft, earlier, options, accounts, floor, deposit, sendsMessages),
        );
      }
      break;
  }
  return problems;
}

/** What an installation's lines still need: its sparepart, at the Jual price, and its fee. */
function installProblem(lines: readonly QuoteLineDraft[]): IntakeProblem | null {
  const sold = validLines(lines);
  const problem = installPartsProblem(
    sold.map((line) => ({
      kind: line.kind,
      amount: signedAmount(line.kind, line.amount),
      itemId: line.part?.itemId ?? null,
    })),
    // A part sold twice, its second line not priced yet, is held to the price of its first.
    new Map(
      sold
        .flatMap(({ part }): [string, number | null][] =>
          part === undefined ? [] : [[part.itemId, part.price ?? null]],
        )
        .sort(([, a], [, b]) => Number(a !== null) - Number(b !== null)),
    ),
  );
  if (problem === 'installPartNotPicked') return 'installPart';
  if (problem === 'installPartUnpriced') return 'installPartPrice';
  if (problem === 'installPartBelowPrice') return 'belowList';
  const charged = sold.some((line) => line.kind === 'part' && line.amount > 0);
  const fee = sold.some((line) => line.kind === 'labour' && line.amount > 0);
  return charged && !fee ? 'installFee' : null;
}

function validLines(lines: readonly QuoteLineDraft[]): QuoteLineDraft[] {
  return lines.filter((line) => line.description.trim() !== '');
}

/** The lines a servisan opens with: a warranty claim whose lines were cleared stays its free repair. */
function quotedLines(draft: Pick<IntakeDraft, 'claimOf' | 'lines'>): QuoteLineDraft[] {
  const lines = validLines(draft.lines);
  return lines.length > 0 || draft.claimOf === null
    ? lines
    : [{ kind: 'labour', description: tn('repair.warrantyClaim.line'), amount: 0 }];
}

/** The first intake photo still missing, in the order the counter walks round the phone. */
export function nextMissingPhoto(
  draft: Pick<IntakeDraft, 'photos'>,
  angles: readonly IntakeOption[],
): IntakeOption | null {
  return angles.find((angle) => draft.photos[angle.id] === undefined) ?? null;
}

/** Whether a repair type picked for this intake asks for the customer's ownership video. */
export function intakeNeedsVideo(
  draft: Pick<IntakeDraft, 'repairTypes' | 'claimOf'>,
  options: Pick<IntakeOptionLists, 'repairTypes'>,
): boolean {
  return (
    draft.claimOf === null &&
    chosenRepairTypes(draft, options.repairTypes).some((type) => type.needsVideo === true)
  );
}

/** Every check not yet answered marked OK, after the counter has called out the ones with issues. */
export function restOfChecksOk(
  checks: IntakeDraft['checks'],
  offered: readonly IntakeOption[],
): IntakeDraft['checks'] {
  return {
    ...checks,
    ...Object.fromEntries(
      offered.map(({ id }) => [
        id,
        checks[id] === undefined || checks[id] === 'not_checked' ? 'ok' : checks[id],
      ]),
    ),
  };
}

/** The checks answered with an issue, in list order. */
export function checksWithIssue(
  draft: Pick<IntakeDraft, 'checks'>,
  offered: readonly IntakeOption[],
): IntakeOption[] {
  return offered.filter(({ id }) => draft.checks[id] === 'issue');
}

/** The accessories ticked, in list order (one the list no longer offers is left out). */
export function chosenAccessories(
  draft: Pick<IntakeDraft, 'peripherals'>,
  offered: readonly IntakeOption[],
): IntakeOption[] {
  return offered.filter(({ id }) => draft.peripherals.includes(id));
}

/** `items` with `item` added, or taken out when it is there: a chip toggled on or off. */
export function toggled(items: readonly string[], item: string): string[] {
  return items.includes(item) ? items.filter((i) => i !== item) : [...items, item];
}

/** The repair types picked, in list order (one the list no longer offers is left out). */
export function chosenRepairTypes(
  draft: Pick<IntakeDraft, 'repairTypes'>,
  offered: readonly IntakeOption[],
): IntakeOption[] {
  return offered.filter(({ id }) => draft.repairTypes.includes(id));
}

/** A picked repair type that asks for a part grade, and the grades it is done with. */
export interface GradeQuestion {
  readonly type: IntakeOption;
  readonly choices: (IntakeOption & { readonly warrantyDays: number })[];
}

/**
 * The grade each picked repair type asks for, in list order, on intake and when the repair types
 * change. A type with no grades on offer asks nothing.
 */
export function gradeQuestions(
  picked: readonly string[],
  offered: readonly IntakeOption[],
  grades: readonly IntakeOption[],
): GradeQuestion[] {
  return offered.flatMap((type) => {
    if (!picked.includes(type.id)) return [];
    const choices = gradeChoices(type, grades);
    return choices.length === 0 ? [] : [{ type, choices }];
  });
}

/** Whether a picked repair type still has no grade, or one it no longer offers. */
export function gradesMissing(
  picked: readonly string[],
  picks: GradePicks,
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): boolean {
  return gradeQuestions(picked, options.repairTypes, options.grades).some(
    ({ type, choices }) => !choices.some((choice) => choice.id === picks[type.id]),
  );
}

/** The grade picks the command takes: one per picked type that asks, nothing for the rest. */
export function pickedGrades(
  picked: readonly string[],
  picks: GradePicks,
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): Record<string, string> {
  return Object.fromEntries(
    gradeQuestions(picked, options.repairTypes, options.grades).flatMap(({ type }) =>
      picks[type.id] === undefined ? [] : [[type.id, picks[type.id]!]],
    ),
  );
}

/** The lines' signed amounts, as the servisan will record them. */
export function quoteAmounts(lines: readonly QuoteLineDraft[]): number[] {
  return validLines(lines).map((line) => signedAmount(line.kind, line.amount));
}

export function intakeTotal(lines: readonly QuoteLineDraft[]): number {
  return validLines(lines).reduce((sum, line) => sum + signedAmount(line.kind, line.amount), 0);
}

/**
 * Whether the intake asks for a DP: not on a free warranty claim, whose customer has nothing to pay
 * ahead for. A charge an owner puts on the claim brings it back.
 */
export function asksDownPayment(draft: Pick<IntakeDraft, 'claimOf' | 'lines'>): boolean {
  return draft.claimOf === null || intakeTotal(draft.lines) > 0;
}

/** The down payment typed at intake, 0 when none. */
export function intakeDownPayment(
  draft: Pick<IntakeDraft, 'claimOf' | 'lines' | 'downPayment'>,
): number {
  return asksDownPayment(draft) ? (parseRupiah(draft.downPayment) ?? 0) : 0;
}

/**
 * What is left to pay after the DP typed at intake; null while there is no price, or when the DP is
 * above it (refused beside the field, so nothing goes back).
 */
export function intakeBalance(
  draft: Pick<IntakeDraft, 'claimOf' | 'lines' | 'downPayment'>,
): Balance | null {
  const balance = quoteBalance(intakeTotal(draft.lines), intakeDownPayment(draft));
  return balance?.kind === 'due' ? balance : null;
}

/**
 * The `openTicket` input for a complete draft, against the lists the counter was shown. Each
 * check, accessory and photo carries its label as shown, so the ticket keeps it. Call only when
 * `review` has no problems.
 */
export function toOpenTicketInput(
  draft: IntakeDraft,
  options: IntakeOptionLists,
  now: number,
  accounts: readonly PaymentAccountRow[],
  /** The drawer this device takes cash into: a cash DP goes there. */
  drawer: string,
  deposit: PaymentDeposit | null = null,
  /** When the store is open: a phone is promised for an open day. */
  hours?: StoreHours,
): OpenTicketInput {
  const downPayment = intakeDownPayment(draft);
  const method =
    downPayment > 0
      ? chosenMethod(
          draft.downPaymentAccount,
          draft.downPaymentReference,
          accounts,
          drawer,
          deposit,
        )
      : { account: drawer, reference: null };
  const checklist = options.checks.flatMap(({ id, label }) => {
    const state: ChecklistState | undefined = draft.checks[id];
    return state === undefined ? [] : [{ item: id, label, state, note: '' }];
  });
  return {
    ...(draft.ticketId === undefined ? {} : { ticketId: draft.ticketId }),
    customer:
      draft.customer.kind === 'existing'
        ? { customerId: draft.customer.customerId }
        : { name: draft.customer.name.trim(), phone: draft.customer.phone.trim() || null },
    otherPhone: draft.otherPhone?.trim() || null,
    agreedRisks: draft.agreedRisks,
    device: {
      brand: draft.device.brand.trim(),
      model: draft.device.model.trim(),
      color: draft.device.color.trim(),
      imei: (draft.claimOf?.imei || draft.device.imei).trim() || null,
      passcode:
        draft.device.lockKind === 'none' || draft.device.passcode === ''
          ? null
          : encodeScreenLock({ kind: draft.device.lockKind, value: draft.device.passcode }),
    },
    complaint: draft.complaint.trim(),
    // A claim repairs what its servisan did, so it carries that one's types, not its own.
    repairTypes:
      draft.claimOf === null
        ? chosenRepairTypes(draft, options.repairTypes).map(({ id }) => id)
        : [],
    grades:
      draft.claimOf === null
        ? pickedGrades(
            chosenRepairTypes(draft, options.repairTypes).map(({ id }) => id),
            draft.grades,
            options,
          )
        : {},
    claimOf: draft.claimOf?.ticketId ?? null,
    intakeNotes: draft.intakeNotes.trim(),
    checklist,
    peripherals: chosenAccessories(draft, options.accessories).map(({ id, label }) => ({
      item: id,
      label,
    })),
    estimatedReadyAt: readyAtFor(chosenReady(draft, options.readyBy), now, hours),
    quoteLines: quotedLines(draft).map((line) => ({
      kind: line.kind,
      description: line.description.trim(),
      amount: signedAmount(line.kind, line.amount),
      ...(installsPart(draft) ? { itemId: line.part?.itemId ?? null } : {}),
    })),
    photos: options.photoAngles.map(({ id, label }) => ({
      slot: id,
      label,
      ref: draft.photos[id]!,
    })),
    // A clip taken for a type the counter then unpicked is not this servisan's.
    ownershipVideo: intakeNeedsVideo(draft, options) ? draft.ownershipVideo : null,
    downPayment,
    downPaymentAccount: method.account,
    downPaymentReference: method.reference,
    waiting: draft.waiting,
    // An answer given before the number was taken out has nothing to send to.
    messagesAgreed: asksMessages(draft, true) ? draft.messagesAgreed : null,
    technicianId: draft.technicianId,
    bookingId: draft.bookingId,
    storeJob: draft.storeJob,
  };
}
