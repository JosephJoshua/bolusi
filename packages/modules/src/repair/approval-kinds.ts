// The servisan decisions an owner may hand out through an approval request (approvals/kinds.ts):
// a price drop (a discount, or a mistyped price put right lower), a cancel (with its fee), a cancelled servisan's lower fee (before and after it is
// charged), a down payment fix and a handover taken back.
// Approving runs the same command the owner would, as the owner, so its rules (a manager's limit
// included) judge it as if they had done it at the counter. "Bayar nanti" is a permit instead:
// approved, the counter lets the phone go unpaid at handover (`requirePaid`). A request depends on
// the servisan's state and price: once either moves, it closes.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { RuleRefusal } from '@bolusi/core';

import {
  approvalKind,
  blockOf,
  type ApprovalKinds,
  type ApprovalScope,
  type ApprovalSubject,
  type DecisionOp,
  type DecisionBlock,
} from '../approvals/kinds.js';
import { documentBasis } from '../money/approval-kinds.js';
import {
  CASH_ACCOUNT,
  MONEY_OP,
  MONEY_PERMISSION,
  paymentAccountIdOf,
  SYSTEM_ACCOUNT,
} from '../money/constants.js';
import {
  documentBalance,
  documentTotal,
  takenOffByVoids,
  takenOffDocument,
} from '../money/rules.js';
import type { MoneyDatabase } from '../money/schema.js';
import { handoverBonTerms } from '../sales/queries.js';
import {
  cancelTicketHandler,
  cancelTicketInput,
  changeCancelFeeHandler,
  changeCancelFeeInput,
  changeQuoteHandler,
  changeQuoteInput,
  correctDownPaymentHandler,
  correctDownPaymentInput,
  correctPriceHandler,
  correctPriceInput,
  undoHandoverHandler,
  undoHandoverInput,
} from './commands.js';
import {
  REPAIR_APPROVAL_KIND,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
} from './constants.js';
import {
  downPaymentBasis,
  downPaymentFix,
  downPaymentFixRefusal,
  downPaymentSubject,
  fixAsAsked,
  fixCounted,
  paymentsAskedOf,
  type LivePayment,
  type VoidsOfFix,
} from './down-payment-fix.js';
import {
  cancelAnsweredSubject,
  cancelStanding,
  cancelSubjectOf,
  correctionSubjectOf,
  discountSubjectOf,
  handoverSubjectOf,
} from './flows.js';
import { REPAIR_DOCUMENT_KIND, repairMoneyDocument } from './money-document.js';
import { cancelBase, cancelDrop } from './queries.js';
import {
  cancelFeeApprovalBasis,
  cancelledFeeBilled,
  cancelBasisOf,
  cancelledFeeBasis,
  findTicket,
  freeHandoverListPrice,
  handoverDebt,
  REPAIR_REFUSALS,
  lineDescription,
  requireCorrectionAskable,
  requireDiscountAskable,
  requireTicketStepAt,
  ticketApprovalBasis,
  ticketBilled,
  ticketDiscounts,
  type RepairRefusal,
} from './rules.js';
import type { RepairDatabase } from './schema.js';

function ticketRef(db: Kysely<never>, scope: ApprovalScope, ticketId: string) {
  return {
    db: db as unknown as Kysely<RepairDatabase>,
    ref: { tenantId: scope.tenantId, storeId: scope.storeId, entityId: ticketId },
  };
}

function ticketTarget(input: { readonly ticketId: string }) {
  return { entityType: REPAIR_TICKET_ENTITY, entityId: input.ticketId };
}

/** The servisan's bill, as a money entry names it. */
function ticketDocumentRef(input: { readonly ticketId: string }) {
  return { kind: REPAIR_DOCUMENT_KIND, id: input.ticketId };
}

/** A cancelled servisan's fee, or what it rose by, on the bill. */
function feeCharged(input: { readonly ticketId: string }, amount: number): DecisionOp {
  return {
    type: MONEY_OP.chargeRecorded,
    payload: {
      document: ticketDocumentRef(input),
      amount,
      account: SYSTEM_ACCOUNT.cancelFeeRevenue,
    },
  };
}

/** What only waits: the phone comes back, the bill comes down. Anything else is over for good. */
const PASSES: ReadonlySet<string> = new Set(
  (['outside', 'priceBelowCharged', 'beforeCancel'] satisfies RepairRefusal[]).map(
    (reason) => `repair.refusal.${reason}`,
  ),
);
const overForGood = (refusal: RuleRefusal): boolean => !PASSES.has(refusal.refusal);

/** Runs a servisan's own check: null when it passes, else what it refuses with. */
async function blockedBy(check: () => Promise<void>): Promise<DecisionBlock | null> {
  try {
    await check();
    return null;
  } catch (error) {
    return blockOf(error, overForGood);
  }
}

/** The same over the made-up store's records, which are read at once (demo-approval-kinds.ts). */
export function ticketBlocked(check: () => void): DecisionBlock | null {
  try {
    check();
    return null;
  } catch (error) {
    return blockOf(error, overForGood);
  }
}

/** What stops the servisan's `step` at `at`, as its own rule holds it. */
function stepBlocked(step: Parameters<typeof requireTicketStepAt>[2]) {
  return (
    db: Kysely<never>,
    scope: ApprovalScope,
    input: { readonly ticketId: string },
    at: number,
  ) => {
    const ticket = ticketRef(db, scope, input.ticketId);
    return blockedBy(() => requireTicketStepAt(ticket.db, ticket.ref, step, at));
  };
}

async function basisOf(db: Kysely<never>, scope: ApprovalScope, ticketId: string) {
  const at = ticketRef(db, scope, ticketId);
  return ticketApprovalBasis(at.db, at.ref);
}

/** What an approver reads of the servisan itself. */
function ticketRow(db: Kysely<never>, scope: ApprovalScope, ticketId: string) {
  return (db as unknown as Kysely<RepairDatabase>)
    .selectFrom('repairTickets')
    .select(['ticketNumber', 'customerId', 'quoteTotal'])
    .where('id', '=', ticketId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
}

/** What a customer with a bon limit already owes on it, for the approver of one more debt. */
async function handoverSubject(
  db: Kysely<never>,
  scope: ApprovalScope,
  ticketId: string,
): Promise<ApprovalSubject | null> {
  const ticket = await ticketRow(db, scope, ticketId);
  if (ticket === undefined) return null;
  const qctx = { ...scope, db } as unknown as Parameters<typeof handoverBonTerms>[0];
  const [terms] = await handoverBonTerms(qctx, ticket.customerId, ticketId);
  return handoverSubjectOf(ticket.ticketNumber, terms);
}

/** The servisan's payments that still count, oldest first, as its money reads them. */
async function livePayments(
  db: Kysely<never>,
  scope: ApprovalScope,
  ticketId: string,
): Promise<LivePayment[]> {
  const rows = await (db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select(['id', 'account', 'amount'])
    .where('storeId', '=', scope.storeId)
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', REPAIR_DOCUMENT_KIND)
    .where('documentId', '=', ticketId)
    .where('voidedBy', 'is', null)
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

type DownPaymentInput = z.output<typeof correctDownPaymentInput>;

/** What `voids` take off the servisan's money, as money's own rule counts them. */
function takenOffByFix(
  db: Kysely<never>,
  scope: ApprovalScope,
  input: DownPaymentInput,
  voids: VoidsOfFix<LivePayment>,
): Promise<number> {
  return takenOffByVoids(
    db as unknown as Kysely<MoneyDatabase>,
    scope.storeId,
    ticketDocumentRef(input),
    // Whenever it is made, the fix comes after everything recorded now.
    { ...voids, at: Number.MAX_SAFE_INTEGER },
  );
}

/** Why the fix cannot be made on the money as it stands (`downPaymentFixRefusal`). */
async function downPaymentBlocked(
  db: Kysely<never>,
  scope: ApprovalScope,
  input: DownPaymentInput,
): Promise<DecisionBlock | null> {
  const money = db as unknown as Kysely<MoneyDatabase>;
  const document = ticketDocumentRef(input);
  const refused = downPaymentFixRefusal(
    downPaymentFix(await livePayments(db, scope, input.ticketId), input),
    {
      charged: await documentTotal(money, scope.storeId, document, 'charge_recorded'),
      refunded: (await documentTotal(money, scope.storeId, document, 'refund_paid')) > 0,
    },
  );
  return refused === null ? null : { refusal: REPAIR_REFUSALS.refuse(refused), forGood: true };
}

/** The down payment as the request was asked against, whatever was paid since. */
async function downPaymentAsked(
  db: Kysely<never>,
  scope: ApprovalScope,
  input: DownPaymentInput,
  basis: string,
): Promise<ApprovalSubject['downPayment']> {
  const money = db as unknown as Kysely<MoneyDatabase>;
  const ids = paymentsAskedOf(basis);
  if (ids.length === 0) return undefined;
  const rows = await money
    .selectFrom('moneyEntries')
    .select(['id', 'account', 'amount'])
    .where('storeId', '=', scope.storeId)
    .where('id', 'in', [...ids])
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  if (rows.length !== ids.length) return undefined;
  const before = rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  const accountId = paymentAccountIdOf(input.account ?? before[0]?.account ?? CASH_ACCOUNT);
  const named =
    accountId === null
      ? undefined
      : await money
          .selectFrom('moneyAccounts')
          .select('name')
          .where('tenantId', '=', scope.tenantId)
          .where('id', '=', accountId)
          .executeTakeFirst();
  return downPaymentSubject(before, input, () => named?.name ?? null);
}

/**
 * The fee an approved cancel charged and whether the servisan was opened again since, from its own
 * history: the store's fee may be another by now.
 */
async function cancelDecided(
  db: Kysely<never>,
  scope: ApprovalScope,
  ticketId: string,
  decidedAt: number,
): Promise<{ readonly fee: number | null; readonly undone: boolean } | null> {
  const events = await (db as unknown as Kysely<RepairDatabase>)
    .selectFrom('repairTicketEvents')
    .select(['kind', 'detailJson', 'at'])
    .where('storeId', '=', scope.storeId)
    .where('ticketId', '=', ticketId)
    .where('kind', 'in', [REPAIR_OP.ticketCancelled, REPAIR_OP.ticketReopened])
    .where('at', '>=', decidedAt)
    .orderBy('at')
    .orderBy('id')
    .execute();
  return cancelStanding(
    events.map(({ kind, detailJson }) => ({
      kind,
      detail: JSON.parse(detailJson) as Record<string, unknown>,
    })),
  );
}

/** The servisan's own money document, for counting what a cut takes off it. */
const moneySources = { [REPAIR_DOCUMENT_KIND]: repairMoneyDocument };

/** How far a charged cancelled servisan's bill comes down to `fee`; null before it is charged. */
async function chargedFeeCut(
  db: Kysely<never>,
  scope: ApprovalScope,
  input: z.output<typeof changeCancelFeeInput>,
): Promise<number | null> {
  const at = ticketRef(db, scope, input.ticketId);
  const billed = await cancelledFeeBilled(at.db, at.ref);
  return billed === null ? null : Math.max(0, billed - input.fee);
}

/** A permit's input: the servisan it lets go. */
const ticketInput = z.object({ ticketId: z.string().min(1) }).strict();

/** Bayar nanti's, with what the customer pays at the handover: only the rest is asked for. */
const payLaterInput = ticketInput.extend({ paidNow: z.number().int().min(0).default(0) }).strict();

export const repairApprovalKinds: ApprovalKinds = {
  /** A price line that lowers the price (a discount), applied as the approver's. */
  [REPAIR_APPROVAL_KIND.discount]: approvalKind({
    id: REPAIR_APPROVAL_KIND.discount,
    input: changeQuoteInput,
    handler: changeQuoteHandler,
    records: (_db, _scope, input, request) => ({
      decision: [
        {
          type: REPAIR_OP.quoteChanged,
          entityId: input.ticketId,
          payload: {
            lineId: request.id,
            kind: input.kind,
            description: input.description,
            amount: input.amount,
            reason: input.reason,
            customerAgreed: input.customerAgreed,
            fromProposal: false,
            waitsForCustomer: !input.customerAgreed,
          },
        },
      ],
    }),
    commandPermission: REPAIR_PERMISSION.quoteChange,
    permission: REPAIR_PERMISSION.discount,
    askPermission: REPAIR_PERMISSION.quoteChange,
    fits: (input) => input.amount < 0,
    target: ticketTarget,
    amount: async (db, scope, input) =>
      (await basisOf(db, scope, input.ticketId)) === null ? null : -input.amount,
    // A discount limit is per servisan: the discounts already on it count with this one.
    counted: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return (await ticketDiscounts(at.db, at.ref)) - input.amount;
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
    subject: async (db, scope, input) => {
      const ticket = await ticketRow(db, scope, input.ticketId);
      return ticket === undefined ? null : discountSubjectOf(ticket);
    },
    blocked: (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return blockedBy(() => requireDiscountAskable(at.db, at.ref, input));
    },
  }),
  /** A mistyped price put right to a lower one, as the approver's: a drop like a discount. */
  [REPAIR_APPROVAL_KIND.correctPrice]: approvalKind({
    id: REPAIR_APPROVAL_KIND.correctPrice,
    input: correctPriceInput,
    handler: correctPriceHandler,
    records: (_db, _scope, input) => ({
      decision: [
        {
          type: REPAIR_OP.quoteCorrected,
          entityId: input.ticketId,
          payload: {
            lineId: input.lineId,
            was: input.was,
            amount: input.amount,
            reason: input.reason,
            customerAgreed: input.customerAgreed,
          },
        },
      ],
    }),
    commandPermission: REPAIR_PERMISSION.quoteChange,
    permission: REPAIR_PERMISSION.discount,
    askPermission: REPAIR_PERMISSION.quoteChange,
    fits: (input) => input.amount < input.was,
    target: ticketTarget,
    amount: async (db, scope, input) =>
      (await basisOf(db, scope, input.ticketId)) === null ? null : input.was - input.amount,
    counted: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return (await ticketDiscounts(at.db, at.ref)) + input.was - input.amount;
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
    subject: async (db, scope, input) => {
      const ticket = await ticketRow(db, scope, input.ticketId);
      if (ticket === undefined) return null;
      const at = ticketRef(db, scope, input.ticketId);
      return correctionSubjectOf(ticket, await lineDescription(at.db, at.ref, input.lineId));
    },
    blocked: (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return blockedBy(() => requireCorrectionAskable(at.db, at.ref, input));
    },
  }),
  /** A cancel, at the store's fee or a lower one; what it is worth is how far below the fee. */
  [REPAIR_APPROVAL_KIND.cancel]: approvalKind({
    id: REPAIR_APPROVAL_KIND.cancel,
    input: cancelTicketInput,
    handler: cancelTicketHandler,
    records: (_db, _scope, input) => ({
      decision: [
        {
          type: REPAIR_OP.ticketCancelled,
          entityId: input.ticketId,
          // Asked at the store's fee, the cancel takes the fee it was signed with, which its rule holds.
          payload: { reason: input.reason, ...(input.fee === undefined ? {} : { fee: input.fee }) },
        },
      ],
    }),
    commandPermission: REPAIR_PERMISSION.cancel,
    permission: REPAIR_PERMISSION.cancel,
    askPermission: REPAIR_PERMISSION.intake,
    fits: () => true,
    target: ticketTarget,
    // Below the store's fee, or below the price of a repaired phone (`cancelBase`).
    amount: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const basis = await cancelBasisOf(at.db, at.ref);
      if (basis === null) return null;
      return Math.max(0, cancelBase(basis) - (input.fee ?? basis.standard));
    },
    // A smaller fee counts with the discounts already on the servisan, as the rule counts it.
    counted: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const basis = await cancelBasisOf(at.db, at.ref);
      if (basis === null) return 0;
      return cancelDrop(basis, input.fee ?? basis.standard, await ticketDiscounts(at.db, at.ref));
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
    subject: async (db, scope, input, may, request) => {
      const at = ticketRef(db, scope, input.ticketId);
      if (request.status !== 'waiting') {
        const ticket = await ticketRow(db, scope, input.ticketId);
        const decided =
          request.status !== 'approved' || request.decidedAt === null
            ? null
            : await cancelDecided(db, scope, input.ticketId, request.decidedAt);
        return ticket === undefined ? null : cancelAnsweredSubject(ticket.ticketNumber, decided);
      }
      const [ticket, basis] = [
        await ticketRow(db, scope, input.ticketId),
        await cancelBasisOf(at.db, at.ref),
      ];
      if (ticket === undefined || basis === null) return null;
      const fee = input.fee ?? basis.standard;
      if (!may(MONEY_PERMISSION.read)) return cancelSubjectOf(ticket.ticketNumber, fee, null);
      const money = db as unknown as Kysely<MoneyDatabase>;
      const balance = await documentBalance(money, scope.storeId, ticketDocumentRef(input));
      return cancelSubjectOf(ticket.ticketNumber, fee, Math.max(0, -balance));
    },
    blocked: stepBlocked('cancel'),
  }),
  /**
   * A cancelled servisan's fee lowered afterwards, before anything is charged (Ubah biaya), by a
   * manager beyond their cancel limit: counted from the store's fee with the discounts, as the
   * fee change's rule counts it. Once charged it closes: the next kind asks it then.
   */
  [REPAIR_APPROVAL_KIND.cancelFee]: approvalKind({
    id: REPAIR_APPROVAL_KIND.cancelFee,
    input: changeCancelFeeInput,
    handler: changeCancelFeeHandler,
    records: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const home = (await findTicket(at.db, at.ref))?.location === 'returned';
      return {
        decision: [
          {
            type: REPAIR_OP.cancelFeeChanged,
            entityId: input.ticketId,
            payload: { fee: input.fee, reason: input.reason },
          },
          // The phone went home uncharged: the fee is charged with it.
          ...(home && input.fee > 0 ? [feeCharged(input, input.fee)] : []),
        ],
      };
    },
    commandPermission: REPAIR_PERMISSION.cancel,
    permission: REPAIR_PERMISSION.cancel,
    // Only someone who changes the fee asks: a manager beyond their limit.
    askPermission: REPAIR_PERMISSION.cancel,
    fits: () => true,
    target: ticketTarget,
    amount: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const basis = await cancelledFeeBasis(at.db, at.ref);
      return basis === null ? null : Math.max(0, cancelBase(basis) - input.fee);
    },
    counted: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const basis = await cancelledFeeBasis(at.db, at.ref);
      if (basis === null) return 0;
      return cancelDrop(basis, input.fee, await ticketDiscounts(at.db, at.ref));
    },
    basis: (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return cancelFeeApprovalBasis(at.db, at.ref);
    },
    blocked: stepBlocked('cancelFee'),
  }),
  /**
   * The same Ubah biaya once the servisan is charged: the bill comes down to the fee as a cut off
   * the charge, so a manager's refund limit counts it with everything already taken off, as
   * Kurangi tagihan is counted. The owner reads the fee they were asked for, not the cut.
   */
  [REPAIR_APPROVAL_KIND.cancelFeeCharged]: approvalKind({
    id: REPAIR_APPROVAL_KIND.cancelFeeCharged,
    input: changeCancelFeeInput,
    handler: changeCancelFeeHandler,
    // A lower bill is a cut off the charge; a higher one is the fee raised and the rest charged.
    records: async (db, scope, input, request) => {
      const document = ticketDocumentRef(input);
      if (request.amount > 0) {
        return {
          decision: [
            {
              type: MONEY_OP.chargeReduced,
              payload: { document, amount: request.amount, reason: input.reason },
            },
          ],
        };
      }
      const at = ticketRef(db, scope, input.ticketId);
      const more = input.fee - ((await cancelledFeeBilled(at.db, at.ref)) ?? 0);
      const reduced = await documentTotal(
        db as unknown as Kysely<MoneyDatabase>,
        scope.storeId,
        document,
        'charge_reduced',
      );
      return {
        decision: [
          {
            type: REPAIR_OP.cancelFeeChanged,
            entityId: input.ticketId,
            payload: { fee: input.fee + reduced, reason: input.reason },
          },
          feeCharged(input, more),
        ],
      };
    },
    commandPermission: REPAIR_PERMISSION.cancel,
    permission: REPAIR_PERMISSION.cancel,
    limitPermission: MONEY_PERMISSION.refund,
    askPermission: REPAIR_PERMISSION.cancel,
    fits: () => true,
    target: ticketTarget,
    amount: (db, scope, input) => chargedFeeCut(db, scope, input),
    counted: async (db, scope, input) =>
      takenOffDocument(
        db as unknown as Kysely<MoneyDatabase>,
        moneySources,
        { ...scope, at: Number.MAX_SAFE_INTEGER },
        { kind: REPAIR_DOCUMENT_KIND, id: input.ticketId },
        { reduced: (await chargedFeeCut(db, scope, input)) ?? 0 },
      ),
    // The fee, and any money moving on the servisan, which changes what the cut counts.
    basis: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const fee = await cancelFeeApprovalBasis(at.db, at.ref);
      const money = await documentBasis(db as unknown as Kysely<MoneyDatabase>, scope, {
        kind: REPAIR_DOCUMENT_KIND,
        id: input.ticketId,
      });
      return fee === null || money === null ? null : `${fee}|${money}`;
    },
    blocked: stepBlocked('cancelFee'),
  }),
  /**
   * A handover taken back by a manager: counted, like a cancel, as the bill it puts back in play
   * (what was charged less what was taken off), held to their cancel limit.
   */
  [REPAIR_APPROVAL_KIND.undoHandover]: approvalKind({
    id: REPAIR_APPROVAL_KIND.undoHandover,
    input: undoHandoverInput,
    handler: undoHandoverHandler,
    records: (_db, _scope, input) => ({
      decision: [
        {
          type: REPAIR_OP.handoverReversed,
          entityId: input.ticketId,
          payload: { reason: input.reason },
        },
      ],
    }),
    commandPermission: REPAIR_PERMISSION.cancel,
    permission: REPAIR_PERMISSION.cancel,
    countsInNoDay: true,
    // Only someone who takes handovers back asks: a manager beyond their limit.
    askPermission: REPAIR_PERMISSION.cancel,
    fits: () => true,
    target: ticketTarget,
    amount: (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return ticketBilled(at.db, at.ref);
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
    blocked: stepBlocked('undoHandover'),
  }),
  /**
   * Letting the phone go unpaid at handover, up to what is left to pay after what is paid then: a
   * permit the counter uses with the customer there, so nothing happens when it is approved.
   */
  [REPAIR_APPROVAL_KIND.payLater]: approvalKind({
    id: REPAIR_APPROVAL_KIND.payLater,
    input: payLaterInput,
    commandPermission: MONEY_PERMISSION.extendCredit,
    permission: MONEY_PERMISSION.extendCredit,
    askPermission: REPAIR_PERMISSION.handover,
    fits: () => true,
    target: ticketTarget,
    amount: async (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      const debt = await handoverDebt(at.db, at.ref);
      return debt === null ? null : Math.max(0, debt - input.paidNow);
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
    subject: (db, scope, input) => handoverSubject(db, scope, input.ticketId),
  }),
  /**
   * Letting a repaired phone at Rp 0 go home free (Serah terima gratis): a permit the counter uses
   * at handover, worth what the price list asks for its repairs, for the approver to read.
   */
  [REPAIR_APPROVAL_KIND.freeHandover]: approvalKind({
    id: REPAIR_APPROVAL_KIND.freeHandover,
    input: ticketInput,
    commandPermission: REPAIR_PERMISSION.warrantyException,
    permission: REPAIR_PERMISSION.warrantyException,
    askPermission: REPAIR_PERMISSION.handover,
    fits: () => true,
    target: ticketTarget,
    amount: (db, scope, input) => {
      const at = ticketRef(db, scope, input.ticketId);
      return freeHandoverListPrice(at.db, at.ref);
    },
    basis: (db, scope, input) => basisOf(db, scope, input.ticketId),
  }),
  /**
   * A down payment fixed to another amount or method (`downPaymentFix`). Its limit counts what the
   * voids it makes take off, held to the refund limit: the drop through the same method, all of it
   * through another, and nothing when more was paid.
   */
  [REPAIR_APPROVAL_KIND.downPayment]: approvalKind({
    id: REPAIR_APPROVAL_KIND.downPayment,
    input: correctDownPaymentInput,
    handler: correctDownPaymentHandler,
    records: async (db, scope, input) => {
      const fix = downPaymentFix(await livePayments(db, scope, input.ticketId), input);
      const payment = (paying: { amount: number; account: string | null }): DecisionOp => ({
        type: MONEY_OP.paymentReceived,
        payload: {
          document: ticketDocumentRef(input),
          amount: paying.amount,
          account: paying.account ?? CASH_ACCOUNT,
        },
      });
      if (fix.kind === 'add') return { decision: [payment(fix)] };
      if (fix.kind !== 'replace') return { decision: [] };
      return {
        decision: [
          ...(fix.paying === null ? [] : [payment(fix.paying)]),
          ...fix.voiding.map((row) => ({
            type: MONEY_OP.paymentVoided,
            entityId: row.id,
            payload: { reason: input.reason },
          })),
        ],
      };
    },
    commandPermission: REPAIR_PERMISSION.correctDownPayment,
    permission: REPAIR_PERMISSION.correctDownPayment,
    limitPermission: MONEY_PERMISSION.voidPayment,
    askPermission: REPAIR_PERMISSION.intake,
    fits: () => true,
    target: ticketTarget,
    amount: async (db, scope, input) => {
      if ((await basisOf(db, scope, input.ticketId)) === null) return null;
      const live = await livePayments(db, scope, input.ticketId);
      return live.length === 0 ? null : takenOffByFix(db, scope, input, fixAsAsked(live, input));
    },
    counted: async (db, scope, input) => {
      const live = await livePayments(db, scope, input.ticketId);
      const voids = fixCounted(downPaymentFix(live, input));
      return voids === null ? 0 : takenOffByFix(db, scope, input, voids);
    },
    // The payments it voids are part of what it was asked against.
    basis: async (db, scope, input) => {
      const basis = await basisOf(db, scope, input.ticketId);
      return basis === null
        ? null
        : downPaymentBasis(basis, await livePayments(db, scope, input.ticketId));
    },
    subject: async (db, scope, input, may, request) => {
      const ticket = await ticketRow(db, scope, input.ticketId);
      if (ticket === undefined) return null;
      const asked = may(MONEY_PERMISSION.read)
        ? await downPaymentAsked(db, scope, input, request.basis)
        : undefined;
      return {
        label: ticket.ticketNumber,
        lines: [],
        ...(asked === undefined ? {} : { downPayment: asked }),
      };
    },
    blocked: (db, scope, input) => downPaymentBlocked(db, scope, input),
  }),
};
