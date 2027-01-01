// The money decisions an owner may hand out through an approval request (approvals/kinds.ts):
// cancelling a payment recorded by mistake, giving money back, and lowering a bill. The counter
// that took a payment asks to cancel it from Kas; a manager asks for a refund or a lower bill
// beyond their limit from the servisan. Approving runs the same command as the approver, whose
// refund limit its rules count (`takenOffDocument`). Each request is about the money's document (a
// servisan), so it waits where the servisan's other requests do.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { zUuid, zUuidV7 } from '@bolusi/schemas';

import {
  approvalKind,
  type ApprovalKinds,
  type ApprovalScope,
  type ApprovalSubject,
} from '../approvals/kinds.js';
import {
  reduceChargeHandler,
  reduceChargeInput,
  refundHandler,
  refundInput,
  voidPaymentHandler,
  voidPaymentInput,
} from './commands.js';
import {
  CASH_ACCOUNT,
  CASH_OUT_REQUEST_KINDS,
  isCashOut,
  MONEY_APPROVAL_KIND,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_PERMISSION,
  paymentAccountIdOf,
} from './constants.js';
import { zCategoryId } from './categories.js';
import { zCostMonths, zMonth } from './cost-months.js';
import type { MoneyDocumentSources } from './documents.js';
import { zAccountRef, zAmount, zReason } from './operations.js';
import {
  documentBalance,
  documentTotal,
  isStoreDrawer,
  takenOffDocument,
  voidCounted,
} from './rules.js';
import type { MoneyDatabase } from './schema.js';

export const voidPaymentRequestInput = voidPaymentInput
  .extend({
    /** The payment's document, which the request is about. */
    document: z.object({ kind: z.string().min(1).max(40), id: zUuid }).strict(),
  })
  .strict();
type Input = z.output<typeof voidPaymentRequestInput>;

/** The payment, while it still counts and is the document's as asked. */
function livePayment(db: Kysely<never>, scope: ApprovalScope, input: Input) {
  return (db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select(['id', 'amount', 'account', 'documentKind', 'documentId'])
    .where('id', '=', input.entryId)
    .where('storeId', '=', scope.storeId)
    .where('kind', '=', 'payment_received')
    .where('voidedBy', 'is', null)
    .where('documentKind', '=', input.document.kind)
    .where('documentId', '=', input.document.id)
    .executeTakeFirst();
}

/** `balance`: what the document owes with the payment still counted. */
export const voidBasis = (entryId: string, amount: number, balance: number): string =>
  `${entryId}|${String(amount)}|${balance + amount > 0 ? 'owes' : 'paid'}`;

export const refundRequestInput = refundInput
  .extend({
    /**
     * The method's name as the asker saw it, so the owner reads where the money goes back. Not for
     * cash, which every reader names in their own language; for any other it must be the name the
     * store gave it (`refundBasis`), so the request never reads as going back some other way.
     */
    methodLabel: z.string().trim().min(1).max(80),
  })
  .strict();

/**
 * A store cost above the store's limit, asked before it is taken: the record it will be, under the
 * id it will be recorded with, so the approval covers that one record. Deposits and drawer cash for
 * the owner were asked for before they left the limit; such a request reads as closed.
 */
export const cashOutRequestInput = z
  .object({
    entryId: zUuidV7,
    kind: z.enum(CASH_OUT_REQUEST_KINDS),
    amount: zAmount,
    reason: zReason,
    drawer: zAccountRef.default(CASH_ACCOUNT),
    /** An old deposit request's bank account; null for any other kind. */
    account: zAccountRef.nullable().default(null),
    /** A store cost's category, as it will be recorded; null for "Lainnya". */
    category: zCategoryId.nullable().default(null),
    /** The month of a monthly cost ("Biaya rutin") the store cost pays, recorded with it. */
    recurring: z.object({ id: zUuid, month: zMonth }).strict().nullable().default(null),
    /** The outside technician's repair the store cost pays. */
    outsideJob: zUuid.nullable().default(null),
    /** The technician who takes the cash for repair supplies. */
    takenBy: zUuid.nullable().default(null),
    /** The months the store cost pays for, when several. */
    months: zCostMonths.nullable().default(null),
  })
  .strict();

type Db = Kysely<MoneyDatabase>;

/** Whether the cash-out asked for is already recorded (then there is nothing left to approve). */
async function cashOutRecorded(db: Db, scope: ApprovalScope, entryId: string): Promise<boolean> {
  const row = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('id', '=', entryId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Whether a cash-out still waits on an approval: not recorded yet, and one that needs asking. A
 * deposit and drawer cash for the owner need none any more, so one asked before is closed.
 */
async function cashOutOpen(
  db: Db,
  scope: ApprovalScope,
  input: { readonly entryId: string; readonly kind: string; readonly drawer: string },
): Promise<boolean> {
  if (!isCashOut(input.kind)) return false;
  if (input.kind === 'withdrawal' && (await isStoreDrawer(db, scope.storeId, input.drawer)))
    return false;
  return !(await cashOutRecorded(db, scope, input.entryId));
}

type Document = { readonly kind: string; readonly id: string };

/** The document a decision's entry is on, whatever it is called there. */
function documentRef({ kind, id }: Document): Document {
  return { kind, id };
}

/** Whether the document still has money on it (it exists for the ledger). */
async function hasMoney(db: Db, scope: ApprovalScope, document: Document): Promise<boolean> {
  const row = await db
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', scope.storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return row !== undefined;
}

/** The document by the number its records carry (a sale's), so the approver reads which it is. */
async function documentSubject(
  db: Kysely<never>,
  scope: ApprovalScope,
  document: Document,
): Promise<ApprovalSubject | null> {
  const row = await (db as unknown as Db)
    .selectFrom('moneyEntries')
    .select('documentLabel')
    .where('storeId', '=', scope.storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .where('documentLabel', 'is not', null)
    .limit(1)
    .executeTakeFirst();
  return row?.documentLabel == null ? null : { label: row.documentLabel, lines: [] };
}

/** How many records the document has, and how many of them are voided: any money moving shows. */
async function moneyMoved(db: Db, scope: ApprovalScope, document: Document): Promise<string> {
  const moved = await db
    .selectFrom('moneyEntries')
    .select((eb) => [
      eb.fn.countAll<number>().as('all'),
      eb.fn.count<number>('voidedBy').as('voided'),
    ])
    .where('storeId', '=', scope.storeId)
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .executeTakeFirst();
  return `${Number(moved?.all ?? 0)}|${Number(moved?.voided ?? 0)}`;
}

/** Any money moving on the document changes what a refund or a lower bill would count. */
export async function documentBasis(db: Db, scope: ApprovalScope, document: Document) {
  if (!(await hasMoney(db, scope, document))) return null;
  return `${document.id}|${await moneyMoved(db, scope, document)}`;
}

/** A refund's basis; none (it cannot be asked) when its method's name is not the method's own. */
async function refundBasis(
  db: Db,
  scope: ApprovalScope,
  input: z.output<typeof refundRequestInput>,
) {
  if (input.account !== CASH_ACCOUNT) {
    const id = paymentAccountIdOf(input.account);
    const account =
      id === null
        ? undefined
        : await db
            .selectFrom('moneyAccounts')
            .select('name')
            .where('id', '=', id)
            .where('tenantId', '=', scope.tenantId)
            .executeTakeFirst();
    if (account?.name !== input.methodLabel) return null;
  }
  return documentBasis(db, scope, input.document);
}

/** How far the bill comes down to make room for a refund, as `refundHandler` works it out. */
async function refundReduction(
  db: Db,
  scope: ApprovalScope,
  document: Document,
  amount: number,
): Promise<number> {
  const charged = await documentTotal(db, scope.storeId, document, 'charge_recorded');
  const reduced = await documentTotal(db, scope.storeId, document, 'charge_reduced');
  const balance = await documentBalance(db, scope.storeId, document);
  const paid = Math.max(0, charged - reduced - balance);
  return Math.max(0, Math.min(amount, paid) - Math.max(0, -balance));
}

const latest = (scope: ApprovalScope) => ({ ...scope, at: Number.MAX_SAFE_INTEGER });

export function createMoneyApprovalKinds(sources: MoneyDocumentSources): ApprovalKinds {
  return {
    [MONEY_APPROVAL_KIND.voidPayment]: approvalKind({
      id: MONEY_APPROVAL_KIND.voidPayment,
      input: voidPaymentRequestInput,
      handler: (input, ctx) =>
        voidPaymentHandler({ entryId: input.entryId, reason: input.reason }, ctx),
      records: (_db, _scope, input) => ({
        decision: [
          {
            type: MONEY_OP.paymentVoided,
            entityId: input.entryId,
            payload: { reason: input.reason },
          },
        ],
      }),
      commandPermission: MONEY_PERMISSION.voidPayment,
      permission: MONEY_PERMISSION.voidPayment,
      // Whoever takes payments may ask to take one back.
      askPermission: MONEY_PERMISSION.receive,
      fits: () => true,
      target: (input) => ({ entityType: input.document.kind, entityId: input.document.id }),
      subject: (db, scope, input) => documentSubject(db, scope, input.document),
      amount: async (db, scope, input) => {
        const entry = await livePayment(db, scope, input);
        return entry === undefined ? null : Number(entry.amount);
      },
      // With what was already taken off the document, as the void's rule counts it.
      counted: async (db, scope, input) => {
        const entry = await livePayment(db, scope, input);
        if (entry === undefined) return 0;
        return voidCounted(db as unknown as Db, sources, latest(scope), entry);
      },
      // The payment as asked about, while it still counts, and whether the bill is still paid without
      // it. Other money on the document leaves the mistake where it is, but once one of two equal
      // payments is cancelled, cancelling the other is another question.
      basis: async (db, scope, input) => {
        const entry = await livePayment(db, scope, input);
        if (entry === undefined) return null;
        const amount = Number(entry.amount);
        const balance = await documentBalance(db as unknown as Db, scope.storeId, input.document);
        return voidBasis(input.entryId, amount, balance);
      },
    }),
    [MONEY_APPROVAL_KIND.refund]: approvalKind({
      id: MONEY_APPROVAL_KIND.refund,
      input: refundRequestInput,
      handler: ({ document, account, amount, reason, reference }, ctx) =>
        refundHandler({ document, account, amount, reason, reference }, ctx),
      records: async (db, scope, { document, account, amount, reason }) => {
        const madeRoom = await refundReduction(db as unknown as Db, scope, document, amount);
        return {
          decision: [
            {
              type: MONEY_OP.refundPaid,
              payload: { document: documentRef(document), account, amount, reason },
            },
            // Beyond the overpayment the bill comes down first, which only this refund lets it.
            ...(madeRoom > 0
              ? [
                  {
                    type: MONEY_OP.chargeReduced,
                    payload: {
                      document: documentRef(document),
                      amount: madeRoom,
                      reason,
                      forRefund: true,
                    },
                  },
                ]
              : []),
          ],
        };
      },
      commandPermission: MONEY_PERMISSION.receive,
      permission: MONEY_PERMISSION.refund,
      // Only someone who gives money back asks: a manager beyond their limit.
      askPermission: MONEY_PERMISSION.refund,
      fits: () => true,
      target: (input) => ({ entityType: input.document.kind, entityId: input.document.id }),
      subject: (db, scope, input) => documentSubject(db, scope, input.document),
      amount: async (db, scope, input) =>
        (await hasMoney(db as unknown as Db, scope, input.document)) ? input.amount : null,
      // As the refund's rules count it: beyond the overpayment the bill comes down first, and the
      // two count once, with everything already taken off the servisan.
      counted: async (db, scope, input) => {
        const money = db as unknown as Db;
        const credit = Math.max(0, -(await documentBalance(money, scope.storeId, input.document)));
        return takenOffDocument(money, sources, latest(scope), input.document, {
          reduced: Math.max(0, input.amount - credit),
          refund: { account: input.account, amount: input.amount },
        });
      },
      basis: (db, scope, input) => refundBasis(db as unknown as Db, scope, input),
    }),
    /**
     * A permit: approving records nothing, since the cash is not out yet. The counter records the
     * move under the asked id afterwards, and its rule reads the permit (`requireCashOutAllowed`).
     */
    [MONEY_APPROVAL_KIND.cashOut]: approvalKind({
      id: MONEY_APPROVAL_KIND.cashOut,
      input: cashOutRequestInput,
      commandPermission: MONEY_PERMISSION.moveCash,
      // A store owner decides; whoever takes cash out asks.
      permission: MONEY_PERMISSION.manageAccounts,
      askPermission: MONEY_PERMISSION.moveCash,
      fits: () => true,
      target: (input) => ({ entityType: MONEY_ENTRY_ENTITY, entityId: input.entryId }),
      amount: async (db, scope, input) =>
        (await cashOutOpen(db as unknown as Db, scope, input)) ? input.amount : null,
      basis: async (db, scope, input) =>
        (await cashOutOpen(db as unknown as Db, scope, input)) ? `${input.entryId}|open` : null,
    }),
    [MONEY_APPROVAL_KIND.reduceCharge]: approvalKind({
      id: MONEY_APPROVAL_KIND.reduceCharge,
      input: reduceChargeInput,
      handler: reduceChargeHandler,
      records: (_db, _scope, { document, amount, reason }) => ({
        decision: [
          {
            type: MONEY_OP.chargeReduced,
            payload: { document: documentRef(document), amount, reason },
          },
        ],
      }),
      commandPermission: MONEY_PERMISSION.refund,
      permission: MONEY_PERMISSION.refund,
      askPermission: MONEY_PERMISSION.refund,
      fits: () => true,
      target: (input) => ({ entityType: input.document.kind, entityId: input.document.id }),
      subject: (db, scope, input) => documentSubject(db, scope, input.document),
      amount: async (db, scope, input) =>
        (await hasMoney(db as unknown as Db, scope, input.document)) ? input.amount : null,
      counted: (db, scope, input) =>
        takenOffDocument(db as unknown as Db, sources, latest(scope), input.document, {
          reduced: input.amount,
        }),
      basis: (db, scope, input) => documentBasis(db as unknown as Db, scope, input.document),
    }),
  };
}
