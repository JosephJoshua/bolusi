/**
 * What the real repair rules refuse because of what is already recorded, judged over the made-up
 * store's servisan (demo.tsx) in the order the rules judge it (rules.ts). Every decision the module
 * has as a function is that function here too. `test/demo-repair-twin.test.ts` does the same steps
 * in the made-up store and in the real module and fails where one refuses and the other does not.
 */
import type { RoomOf } from '../approvals/copy.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import type { DocumentMoney } from '../money/queries.js';
import type { ClaimReason } from './claim-reason.js';
import { REPAIR_PERMISSION, type QuoteLineKind } from './constants.js';
import { amountOwed, finishedRepair } from './flows.js';
import { choiceWaits, choicesOpen } from './price-choices.js';
import { stepRefusal, type TicketStepFacts, type TicketStepName } from './machine.js';
import { cancelDrop, type QuoteLineRow, type TicketDetailRow } from './queries.js';
import {
  checkLineSign,
  checkTotal,
  freeHandoverNeedsOwner,
  REPAIR_REFUSALS,
  UNDOABLE_CHANGES,
  requireCorrectable,
} from './rules.js';

const { refuse } = REPAIR_REFUSALS;
const P = REPAIR_PERMISSION;

/** Who takes a step in the made-up store: what they hold, and how far (null: no limit). */
export interface DemoActor {
  readonly userId: string;
  readonly holds: (permission: string) => boolean;
  readonly roomOf: RoomOf;
}

interface PriceLine {
  readonly kind: QuoteLineKind;
  readonly amount: number;
}

/** Refuses a step the servisan's state does not allow, by the rules' own machine. */
export function demoStep<S extends TicketStepName>(step: S, facts: TicketStepFacts[S]): void {
  const refusal = stepRefusal(step, facts);
  if (refusal !== null) throw refuse(refusal.reason);
}

function requireWithinLimit(
  actor: DemoActor,
  permission: string,
  record: string | null,
  amount: number,
): void {
  const room = actor.roomOf(permission, record);
  if (room !== null && amount > room.amount)
    throw refuse('overLimit', { code: 'PERMISSION_DENIED' });
}

/** What the price drops standing on a servisan take off, one line aside. */
export function discountsStanding(ticket: TicketDetailRow, exceptLineId?: string): number {
  return ticket.quoteLines
    .filter((l) => l.status !== 'declined' && l.id !== exceptLineId)
    .reduce((sum, l) => sum + (l.amount < 0 ? -l.amount : l.loweredBy), 0);
}

function requireDiscount(
  actor: DemoActor,
  record: string | null,
  amounts: readonly number[],
  earlier: number,
): void {
  const drop = amounts.reduce((sum, amount) => (amount < 0 ? sum - amount : sum), 0);
  if (drop === 0) return;
  if (!actor.holds(P.discount)) throw refuse('discountOwnerOnly', { code: 'PERMISSION_DENIED' });
  requireWithinLimit(actor, P.discount, record, earlier + drop);
}

/** The price a phone is taken in at. */
export function judgeIntakePrice(actor: DemoActor, lines: readonly PriceLine[]): void {
  for (const line of lines) checkLineSign(line.kind, line.amount);
  requireDiscount(
    actor,
    null,
    lines.map((line) => line.amount),
    0,
  );
  checkTotal(
    0,
    lines.reduce((sum, line) => sum + line.amount, 0),
  );
}

/** A price change, proposed or made; `lineId` is the proposal being applied. */
export function judgePrice(
  actor: DemoActor,
  ticket: TicketDetailRow,
  line: PriceLine,
  money: DocumentMoney | null,
  {
    applies,
    lineId,
    approved = false,
  }: { readonly applies: boolean; readonly lineId?: string; readonly approved?: boolean },
): void {
  checkLineSign(line.kind, line.amount);
  if (!approved)
    requireDiscount(actor, ticket.id, [line.amount], discountsStanding(ticket, lineId));
  demoStep('price', ticket);
  judgeTotal(ticket, line.amount, money);
  if (lineId === undefined) judgeNoChoice(ticket);
  if (
    applies &&
    ticket.claimOfTicketId !== null &&
    line.amount > 0 &&
    !actor.holds(P.warrantyException)
  ) {
    throw refuse('claimChargeOwnerOnly', { code: 'PERMISSION_DENIED' });
  }
}

/** The price a change leaves: not below nothing, nor below the bill already charged. */
function judgeTotal(ticket: TicketDetailRow, amount: number, money: DocumentMoney | null): void {
  checkTotal(ticket.quoteTotal, amount);
  const billed = money === null || money.charged === 0 ? null : money.charged - money.reduced;
  if (amount < 0 && billed !== null && ticket.quoteTotal + amount < billed) {
    throw refuse('priceBelowCharged');
  }
}

/** Refuses a price put right as asked where the line, the servisan or its bill does not allow it. */
export function judgeCorrectionAsk(
  ticket: TicketDetailRow,
  asked: { readonly lineId: string; readonly was: number; readonly amount: number },
  money: DocumentMoney | null,
): QuoteLineRow {
  demoStep('price', ticket);
  const line = requireCorrectable(
    ticket,
    ticket.quoteLines.find((candidate) => candidate.id === asked.lineId),
    asked,
  );
  judgeTotal(ticket, asked.amount - asked.was, money);
  judgeNoChoice(ticket);
  return line;
}

/** A mistyped price put right (`quoteCorrectedRule`). */
export function judgeCorrection(
  actor: DemoActor,
  ticket: TicketDetailRow,
  asked: Parameters<typeof judgeCorrectionAsk>[1] & { readonly customerAgreed: boolean },
  money: DocumentMoney | null,
): QuoteLineRow {
  const change = asked.amount - asked.was;
  requireDiscount(actor, ticket.id, [change], discountsStanding(ticket));
  const line = judgeCorrectionAsk(ticket, asked, money);
  if (change > 0 && !asked.customerAgreed) throw refuse('customerAgreementMismatch');
  if (change > 0 && ticket.claimOfTicketId !== null && !actor.holds(P.warrantyException)) {
    throw refuse('claimChargeOwnerOnly', { code: 'PERMISSION_DENIED' });
  }
  return line;
}

/** No other price until the customer picked one of those offered (`requireNoChoiceWaiting`). */
export function judgeNoChoice(ticket: TicketDetailRow): void {
  if (choiceWaits(ticket.quoteLines)) throw refuse('choicesWaiting');
}

/** A few prices to pick from (`priceChoicesOfferedRule`). */
export function judgeChoices(actor: DemoActor, ticket: TicketDetailRow): void {
  demoStep('price', ticket);
  if (!actor.holds(P.quoteChange) && !actor.holds(P.work)) {
    throw refuse('choicesNotYours', { code: 'PERMISSION_DENIED' });
  }
  if (!choicesOpen(ticket)) throw refuse('choicesOnlyUnpriced');
}

/** Refuses a discount asked for that approving could not record (`requireDiscountAskable`). */
export function judgeDiscountAsk(
  ticket: TicketDetailRow,
  asked: Pick<QuoteLineRow, 'kind' | 'description' | 'amount'>,
  money: DocumentMoney | null,
): void {
  demoStep('price', ticket);
  const waits = ticket.quoteLines.some(
    (line) =>
      line.approved &&
      line.status === 'proposed' &&
      line.kind === asked.kind &&
      line.description === asked.description &&
      line.amount === asked.amount,
  );
  if (waits) throw refuse('discountWaitsCustomer');
  judgeTotal(ticket, asked.amount, money);
}

/** Why a claim's phone came back: a claim needs it, an ordinary servisan has none. */
export function judgeClaimReason(
  ticket: Pick<TicketDetailRow, 'claimOfTicketId'>,
  claimReason: ClaimReason | null,
  /** Whether a part was taken for the servisan claimed on, or for a claim on it. */
  taken: (itemId: string) => boolean,
): void {
  if (ticket.claimOfTicketId === null) {
    if (claimReason !== null) throw refuse('claimReasonOnlyClaim', { code: 'VALIDATION_FAILED' });
    return;
  }
  if (claimReason === null) throw refuse('claimReasonNeeded', { code: 'VALIDATION_FAILED' });
  if (claimReason.part !== null && !taken(claimReason.part.itemId)) {
    throw refuse('claimPartNotUsed', { code: 'VALIDATION_FAILED' });
  }
}

/** A cancel at `fee`, or its fee lowered to it: how far below the bill a limited role may go. */
export function judgeCancelFee(
  actor: DemoActor,
  ticket: TicketDetailRow,
  fee: number,
  standard: number,
): void {
  const basis = { standard, finished: finishedRepair(ticket), quoteTotal: ticket.quoteTotal };
  requireWithinLimit(actor, P.cancel, ticket.id, cancelDrop(basis, fee, discountsStanding(ticket)));
}

/** "Buka lagi": an owner's, while the cancel is not charged. */
export function judgeReopen(
  actor: DemoActor,
  ticket: TicketDetailRow,
  money: DocumentMoney | null,
): void {
  demoStep('reopenCancelled', ticket);
  requireWithinLimit(actor, P.cancel, null, Number.MAX_SAFE_INTEGER);
  if ((money?.charged ?? 0) > 0) throw refuse('feeBelowCharged');
}

/** A handover taken back is held, as a cancel is, to the bill it takes back, and counts in no day. */
export function judgeHandoverUndo(
  actor: DemoActor,
  ticket: TicketDetailRow,
  money: DocumentMoney | null,
  { at, claimed }: { readonly at: number; readonly claimed: boolean },
): void {
  demoStep('undoHandover', { ...ticket, at, claimed });
  const room = actor.roomOf(P.cancel, null);
  if (room !== null && money !== null && money.charged - money.reduced > room.perRecord)
    throw refuse('overLimit', { code: 'PERMISSION_DENIED' });
}

/** What is left to pay once `payments` came in, on the bill the handover charges. */
export function handoverBalance(
  ticket: TicketDetailRow,
  money: DocumentMoney | null,
  payments: readonly { readonly amount: number }[],
): number {
  const paidNow = payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (money === null || money.charged === 0) {
    return amountOwed(ticket) - (ticket.downPayment ?? 0) - paidNow;
  }
  const bill = amountOwed({ ...ticket, reduced: 0 });
  return money.balance + Math.max(0, bill - money.charged) - paidNow;
}

/** A phone goes home free, or unpaid, only with an owner; `permits` are what one approved. */
export function judgeHandover(
  actor: DemoActor,
  ticket: TicketDetailRow,
  handover: {
    readonly balance: number;
    readonly unpaidReason: string | null;
    readonly permits: { readonly free: boolean; readonly later: number };
  },
): void {
  if (
    freeHandoverNeedsOwner(ticket) &&
    !actor.holds(P.warrantyException) &&
    !handover.permits.free
  ) {
    throw refuse('freeHandoverOwnerOnly', { code: 'PERMISSION_DENIED' });
  }
  const { balance } = handover;
  if (balance <= 0) return;
  if ((handover.unpaidReason ?? '').trim() === '') {
    throw refuse('notPaid', { code: 'VALIDATION_FAILED' });
  }
  if (handover.permits.later >= balance) return;
  if (!actor.holds(MONEY_PERMISSION.extendCredit)) {
    throw refuse('unpaidOwnerOnly', { code: 'PERMISSION_DENIED' });
  }
  requireWithinLimit(actor, MONEY_PERMISSION.extendCredit, ticket.id, balance);
}

/** "Batalkan" takes back the person's own last change, `change`. */
export function judgeUndo(actor: DemoActor, ticket: TicketDetailRow, change: unknown): void {
  demoStep('undo', ticket);
  const latest = ticket.events.at(-1);
  if (latest === undefined || latest.kind !== change) throw refuse('undoChangedSince');
  if (latest.actorId !== actor.userId) throw refuse('undoNotYours');
  const permission = UNDOABLE_CHANGES[latest.kind];
  if (permission === undefined || !actor.holds(permission)) throw refuse('undoChangedSince');
}

/** Two records of one customer, joined: each stands on its own first. */
export function judgeJoin(
  { customerId, into }: { readonly customerId: string; readonly into: string },
  exists: (customerId: string) => boolean,
  joinedInto: ReadonlyMap<string, string>,
): void {
  const invalid = (reason: 'joinSelf' | 'joinedAlready' | 'joinHasOthers') =>
    refuse(reason, { code: 'INVALID_TRANSITION' });
  if (into === customerId) throw invalid('joinSelf');
  for (const id of [customerId, into]) {
    if (!exists(id)) throw refuse('customerNotFound', { code: 'ENTITY_NOT_FOUND' });
    if (joinedInto.has(id)) throw invalid('joinedAlready');
  }
  if ([...joinedInto.values()].includes(customerId)) throw invalid('joinHasOthers');
}

/** A customer renamed from a servisan has only that one, never handed over. */
export function judgeRename(tickets: readonly TicketDetailRow[]): void {
  if (tickets.length > 1) throw refuse('customerShared', { code: 'INVALID_TRANSITION' });
  if (tickets.some((t) => t.location === 'returned' || t.returnedAt !== null)) {
    throw refuse('returned', { code: 'INVALID_TRANSITION' });
  }
}
