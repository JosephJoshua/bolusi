// The `money` commands, and the op builders other modules use to record money inside their own
// commands (a handover records the charge and the payments next to the handover itself). Whether
// each op may be recorded is its type's rule (rules.ts), run on the device and again on the server.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zMediaRef, zUuid, zUuidV7 } from '@bolusi/schemas';

import { chargeVoids, createMoveBankMoneyHandler, isOwnerMoney } from './bank-moves.js';
import {
  CASH_ACCOUNT,
  COUNT_SHIFTS,
  CASH_MOVE_KINDS,
  CATEGORY_KINDS,
  DRAWER_KIND,
  MAX_ACCOUNT_NAME,
  MAX_CATEGORY_NAME,
  MAX_AMOUNT,
  MAX_BANK_LINE,
  MAX_DRAWER_ROLES,
  MAX_REASON,
  MAX_REFERENCE,
  MONEY_ACCOUNT_ENTITY,
  MONEY_COST_LIMIT_ENTITY,
  MONEY_ACCOUNT_KINDS,
  MONEY_CATEGORIES_ENTITY,
  MONEY_ENTRY_ENTITY,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_FEE_RATE_ENTITY,
  MONEY_OP,
  MONEY_RECURRING_ENTITY,
  MONEY_PERMISSION,
  PAYMENT_ACCOUNT_KINDS,
  MAX_CHECKED_AT_ONCE,
  PAYMENT_CHECK_OUTCOMES,
  SYSTEM_ACCOUNT,
  depositDocument,
  drawerAccountId,
  drawerRef,
  goesThroughAccount,
  hasCategory,
  movesOut,
  type CashMoveKind,
  type ChargeAccount,
} from './constants.js';
import { zLateDay } from './late.js';
import { takesForRepairs, zCategoryId } from './categories.js';
import { feeRateSetPayload } from './bank-fees.js';
import { zDocument, type MoneyDocument } from './documents.js';
import {
  zAccountRef,
  costLimitSetPayload,
  zSettledFrom,
  zAmount,
  zSlipTotal,
  methodLinks,
  zPaymentAccountRef,
  zReason,
  zRoleId,
} from './operations.js';
import {
  countDrawerQuery,
  drawerUntouchedQuery,
  documentMoneyQuery,
  drawerForMoveQuery,
  drawersQuery,
  moneyCategoriesQuery,
  methodNamed,
  type PaymentAccountRow,
  paymentAccountsQuery,
} from './queries.js';
import { MONEY_REFUSALS } from './rules.js';
import { zCostMonths, zMonth } from './cost-months.js';
import {
  DUE_MONTH_ISSUE,
  MAX_RECURRING_NAME,
  namesDueMonth,
  RECURRING_DUE_DAY_MAX,
  zRecurringEvery,
} from './recurring.js';
import { seesExpected } from './kas.js';

type OpDraft = ReturnType<CommandContext['op']>;

/** A payment's reference (an EDC approval code, a transfer note): blank means none. */
export const zReference = z
  .string()
  .trim()
  .max(MAX_REFERENCE)
  .nullable()
  .default(null)
  .transform((ref) => (ref === null || ref === '' ? null : ref));

function entryOp(ctx: CommandContext, type: string, payload: object, entityId = ctx.newId()) {
  return ctx.op({
    type,
    entityType: MONEY_ENTRY_ENTITY,
    entityId,
    payload: payload as Record<string, unknown>,
  });
}

// ── op builders for other modules' commands ────────────────────────────────────────────────────

export interface PaymentDraft {
  readonly account: string;
  readonly amount: number;
  readonly reference: string | null;
  readonly tendered: number | null;
  /** The payment this one is recorded in place of; void that one right after. */
  readonly replaces?: string;
  /** Paid from this customer's deposit (`account` is `customerDeposits`). */
  readonly depositOf?: string | undefined;
}

/** What a customer is charged for a document: exactly what its module says (documents.ts). */
export function chargeOp(
  ctx: CommandContext,
  document: MoneyDocument,
  amount: number,
  account: ChargeAccount,
): OpDraft {
  return entryOp(ctx, MONEY_OP.chargeRecorded, { document, amount, account });
}

/**
 * An owner takes `amount` off what a customer was charged for a document, saying why. `goodsBack`:
 * as the share of a sale's cancel or return, which it stands or falls with.
 */
export function reduceChargeOp(
  ctx: CommandContext,
  document: MoneyDocument,
  amount: number,
  reason: string,
  { goodsBack = false }: { readonly goodsBack?: boolean } = {},
): OpDraft {
  return entryOp(ctx, MONEY_OP.chargeReduced, {
    document,
    amount,
    reason,
    ...(goodsBack ? { goodsBack } : {}),
  });
}

/** An exchange's pieces off the sale they came from (`money.charge_exchanged`). */
export function exchangeChargeOp(
  ctx: CommandContext,
  document: MoneyDocument,
  amount: number,
  reason: string,
  exchangeTo: string,
): OpDraft {
  return entryOp(ctx, MONEY_OP.chargeExchanged, { document, amount, reason, exchangeTo });
}

export function paymentOp(ctx: CommandContext, document: MoneyDocument, payment: PaymentDraft) {
  return entryOp(ctx, MONEY_OP.paymentReceived, {
    document,
    account: payment.account,
    amount: payment.amount,
    reference: payment.reference,
    tendered: payment.tendered,
    ...(payment.replaces === undefined ? {} : { replaces: payment.replaces }),
    ...(payment.depositOf === undefined ? {} : { depositOf: payment.depositOf }),
  });
}

/** A payment taken back, by an owner: the entry stays, its lines are reversed. */
export function voidOp(ctx: CommandContext, entryId: string, reason: string): OpDraft {
  return entryOp(ctx, MONEY_OP.paymentVoided, { reason }, entryId);
}

export function refundOp(
  ctx: CommandContext,
  document: MoneyDocument,
  refund: {
    account: string;
    amount: number;
    reason: string;
    reference: string | null;
    exchangeTo?: string;
    reducedBy?: string;
  },
): OpDraft {
  return entryOp(ctx, MONEY_OP.refundPaid, { document, ...refund });
}

/** One payment as a screen sends it. */
export const zPaymentInput = z
  .object({
    account: zPaymentAccountRef,
    amount: zAmount,
    reference: zReference,
    tendered: zAmount.nullable().default(null),
    /** With the customer's deposit ("Titipan") only: whose deposit pays. */
    depositOf: zUuid.optional(),
  })
  .strict()
  .refine(
    (payment) =>
      (payment.account === SYSTEM_ACCOUNT.customerDeposits) === (payment.depositOf !== undefined),
    { path: ['depositOf'], message: 'a deposit payment names whose deposit pays, and only it' },
  );
export type PaymentInput = z.input<typeof zPaymentInput>;

// ── accounts ───────────────────────────────────────────────────────────────────────────────────

const accountFields = {
  /** Absent for a new account. */
  accountId: zUuid.optional(),
  kind: z.enum(PAYMENT_ACCOUNT_KINDS),
  name: z.string().trim().min(1).max(MAX_ACCOUNT_NAME),
  active: z.boolean().default(true),
};

export const saveAccountInput = z
  .object({
    ...accountFields,
    kind: z.enum(MONEY_ACCOUNT_KINDS),
    /** Drawers only: the roles that use it; empty for every role. */
    roleIds: z.array(zRoleId).max(MAX_DRAWER_ROLES).default([]),
    ...methodLinks,
  })
  .strict();

/**
 * Two methods in use with one name cannot be told apart at the counter. Asked on the device that
 * saves, offline too. The server takes a second one that another device added meanwhile: refusing it
 * would refuse the payments already taken through it.
 */
async function requireFreeMethodName(
  input: {
    readonly accountId?: string | undefined;
    readonly name: string;
    readonly active: boolean;
  },
  scope: Pick<PaymentAccountRow, 'central' | 'storeIds'>,
  ctx: CommandContext,
): Promise<void> {
  if (!input.active) return;
  const { rows } = await ctx.query(paymentAccountsQuery, {
    includeInactive: false,
    everyStore: scope.central,
  });
  if (methodNamed(rows, { ...scope, id: input.accountId, name: input.name }) !== undefined) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'name', issue: 'already in use' },
      'another payment method has this name',
    );
  }
}

export async function saveAccountHandler(
  input: z.output<typeof saveAccountInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ accountId: string }>> {
  if (input.kind !== DRAWER_KIND) {
    await requireFreeMethodName(input, { central: false, storeIds: [] }, ctx);
  }
  return savedAccount(input, ctx);
}

/** The links a save names: one left out stays as it was. */
function linksOf({
  bank,
  paidInto,
  takesTransfers,
}: Pick<z.output<typeof saveAccountInput>, keyof typeof methodLinks>) {
  return {
    ...(bank === undefined ? {} : { bank }),
    ...(paidInto === undefined ? {} : { paidInto }),
    ...(takesTransfers === undefined ? {} : { takesTransfers }),
  };
}

function savedAccount(
  input: z.output<typeof saveAccountInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ accountId: string }> {
  const accountId = input.accountId ?? ctx.newId();
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.accountSaved,
        entityType: MONEY_ACCOUNT_ENTITY,
        entityId: accountId,
        payload: {
          kind: input.kind,
          name: input.name,
          active: input.active,
          ...(input.kind === DRAWER_KIND ? { roleIds: [...new Set(input.roleIds)].sort() } : {}),
          ...linksOf(input),
        },
      }),
    ],
    result: { accountId },
  };
}

export const setMethodFeeInput = feeRateSetPayload;

/** What the bank keeps of a method, from a day on ("Biaya bank"). */
function setFee(
  type: typeof MONEY_OP.feeRateSet | typeof MONEY_OP.centralFeeRateSet,
  input: z.output<typeof setMethodFeeInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [
      ctx.op({
        type,
        entityType: MONEY_FEE_RATE_ENTITY,
        entityId: ctx.newId(),
        payload: { ...input },
      }),
    ],
    result: null,
  };
}
export const setMethodFeeHandler = (
  input: z.output<typeof setMethodFeeInput>,
  ctx: CommandContext,
) => setFee(MONEY_OP.feeRateSet, input, ctx);
export const setCentralMethodFeeHandler = (
  input: z.output<typeof setMethodFeeInput>,
  ctx: CommandContext,
) => setFee(MONEY_OP.centralFeeRateSet, input, ctx);

export const saveDrawerInput = z
  .object({
    /** The drawer: absent for a new one, `cash` for the store's main drawer. */
    drawer: zAccountRef.optional(),
    name: z.string().trim().min(1).max(MAX_ACCOUNT_NAME),
    active: z.boolean().default(true),
    roleIds: z.array(zRoleId).max(MAX_DRAWER_ROLES).default([]),
  })
  .strict();

/** Add a drawer, or rename one and set the roles that use it; the main drawer's settings too. */
export function saveDrawerHandler(
  input: z.output<typeof saveDrawerInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ drawer: string }> {
  const store = ctx.storeId ?? '';
  const accountId =
    input.drawer === undefined ? ctx.newId() : (drawerAccountId(input.drawer, store) ?? '');
  const { ops } = savedAccount(
    {
      accountId,
      kind: DRAWER_KIND,
      name: input.name,
      active: input.active,
      roleIds: input.roleIds,
    },
    ctx,
  );
  return { ops, result: { drawer: drawerRef(accountId, store) } };
}

export const setCostLimitInput = costLimitSetPayload;

/** Set what one person spends on this store's costs in a day without asking. */
export function setCostLimitHandler(
  input: z.output<typeof setCostLimitInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.costLimitSet,
        entityType: MONEY_COST_LIMIT_ENTITY,
        entityId: ctx.storeId ?? '',
        payload: { amount: input.amount },
      }),
    ],
    result: null,
  };
}

export const saveCentralAccountInput = z
  .object({ ...accountFields, storeIds: z.array(zUuid).max(500).default([]), ...methodLinks })
  .strict();

export async function saveCentralAccountHandler(
  input: z.output<typeof saveCentralAccountInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ accountId: string }>> {
  await requireFreeMethodName(input, { central: true, storeIds: input.storeIds }, ctx);
  const accountId = input.accountId ?? ctx.newId();
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.centralAccountSaved,
        entityType: MONEY_ACCOUNT_ENTITY,
        entityId: accountId,
        payload: {
          kind: input.kind,
          name: input.name,
          active: input.active,
          storeIds: [...new Set(input.storeIds)].sort(),
          ...linksOf(input),
        },
      }),
    ],
    result: { accountId },
  };
}

// ── payments and refunds on a document ─────────────────────────────────────────────────────────

export const receivePaymentsInput = z
  .object({ document: zDocument, payments: z.array(zPaymentInput).min(1).max(10) })
  .strict();
export type ReceivePaymentsInput = z.input<typeof receivePaymentsInput>;

/** A customer pays (part of) what they owe, in one or more methods: a debt paid off later. */
export function receivePaymentsHandler(
  input: z.output<typeof receivePaymentsInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ entryIds: string[] }> {
  const ops = input.payments.map((payment) => paymentOp(ctx, input.document, payment));
  return { ops, result: { entryIds: ops.map((op) => op.entityId) } };
}

export const receiveDebtsInput = z
  .object({ receipts: z.array(receivePaymentsInput).min(1).max(500) })
  .strict();

/**
 * One payment over several of a customer's debts, recorded as one: all of it is saved or none, so
 * trying again after a refusal never takes the first debt's part twice.
 */
export function receiveDebtsHandler(
  input: z.output<typeof receiveDebtsInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ entryIds: string[] }> {
  const ops = input.receipts.flatMap(({ document, payments }) =>
    payments.map((payment) => paymentOp(ctx, document, payment)),
  );
  return { ops, result: { entryIds: ops.map((op) => op.entityId) } };
}

export const voidPaymentInput = z.object({ entryId: zUuid, reason: zReason }).strict();

export function voidPaymentHandler(
  input: z.output<typeof voidPaymentInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [voidOp(ctx, input.entryId, input.reason)],
    result: null,
  };
}

export const checkPaymentInput = z
  .object({ entryId: zUuid, outcome: z.enum(PAYMENT_CHECK_OUTCOMES).nullable() })
  .strict();

/**
 * An owner ticks a non-cash payment off against the statement, or flags it as not there, or says
 * whether cash handed to them reached them; `null`
 * takes an answer back (Batalkan), so the payment waits for a check again.
 */
export function checkPaymentHandler(
  input: z.output<typeof checkPaymentInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [entryOp(ctx, MONEY_OP.paymentChecked, { outcome: input.outcome }, input.entryId)],
    result: null,
  };
}

export const checkPaymentsInput = z
  .object({
    entryIds: z.array(zUuid).min(1).max(MAX_CHECKED_AT_ONCE),
    outcome: z.enum(PAYMENT_CHECK_OUTCOMES).nullable(),
  })
  .strict();

/** The payments of a QRIS day answered for together: all of them, or none when one is refused. */
export function checkPaymentsHandler(
  input: z.output<typeof checkPaymentsInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [...new Set(input.entryIds)].map((entryId) =>
      entryOp(ctx, MONEY_OP.paymentChecked, { outcome: input.outcome }, entryId),
    ),
    result: null,
  };
}

export const writeOffDepositInput = z
  .object({ depositId: zUuid, amount: zAmount, account: zSettledFrom, reason: zReason })
  .strict();

/**
 * "Catat sebagai kerugian": an owner settles a deposit found missing from the statement, or cash
 * handed to them that never came, as the store's loss. Its amount and account are the deposit's
 * (`settledFrom`), as the rule checks.
 */
export function writeOffDepositHandler(
  input: z.output<typeof writeOffDepositInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ entryId: string }> {
  const op = entryOp(ctx, MONEY_OP.depositLossRecorded, {
    deposit: input.depositId,
    amount: input.amount,
    account: input.account,
    reason: input.reason,
  });
  return { ops: [op], result: { entryId: op.entityId } };
}

export const openDepositInput = z
  .object({ customerId: zUuid, amount: zAmount, note: zReason.nullable().default(null) })
  .strict();

/**
 * "Mulai menggunakan Bolusi": money a customer had left with the store before it started with Bolusi,
 * held for them from the opening balance, to spend or take back like any Titipan.
 */
export function openDepositHandler(
  input: z.output<typeof openDepositInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ entryId: string }> {
  const op = entryOp(ctx, MONEY_OP.depositOpened, {
    document: depositDocument(input.customerId),
    amount: input.amount,
    note: input.note,
  });
  return { ops: [op], result: { entryId: op.entityId } };
}

export const voidDepositOpeningInput = voidPaymentInput;

/** An owner cancels a deposit from before Bolusi entered by mistake, while none of it was used. */
export function voidDepositOpeningHandler(
  input: z.output<typeof voidDepositOpeningInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [entryOp(ctx, MONEY_OP.depositOpeningVoided, { reason: input.reason }, input.entryId)],
    result: null,
  };
}

export const voidCashMoveInput = voidPaymentInput;

/**
 * An owner cancels a cash move typed wrong; the drawer reads as if it was never recorded. One out of
 * a bank account takes the bank's charge for it back too (an owner's: nobody else can cancel it).
 */
export async function voidCashMoveHandler(
  input: z.output<typeof voidCashMoveInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  const { entryId, reason } = input;
  const owner = ctx.colleagueHasPermission(ctx.userId, MONEY_PERMISSION.recordAccountMoney);
  return {
    ops: [
      entryOp(ctx, MONEY_OP.cashMoveVoided, { reason }, entryId),
      ...(owner ? await chargeVoids(ctx, entryId, reason) : []),
    ],
    result: null,
  };
}

export const refundInput = z
  .object({
    document: zDocument,
    account: zPaymentAccountRef,
    amount: zAmount,
    reason: zReason,
    reference: zReference,
  })
  .strict();
export type RefundInput = z.input<typeof refundInput>;

/**
 * Give money back. What the customer paid beyond their charges goes back as it is; an owner giving
 * back more first takes the difference off the charges, so the customer does not end up owing it.
 * Nobody gives back more than the customer paid.
 */
export async function refundHandler(
  input: z.output<typeof refundInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ entryIds: string[] }>> {
  const { kind, id } = input.document;
  const money = (await ctx.query(documentMoneyQuery, { kind, id })).rows[0]!;
  const credit = Math.max(0, -money.balance);
  // Never lower the bill past what was paid: beyond that the refund's own rule refuses it.
  const backed = Math.min(input.amount, Math.max(0, money.paid));
  let reduction: OpDraft | null = null;
  if (backed > credit && ctx.colleagueHasPermission(ctx.userId, MONEY_PERMISSION.refund)) {
    reduction = entryOp(ctx, MONEY_OP.chargeReduced, {
      document: input.document,
      amount: backed - credit,
      reason: input.reason,
      forRefund: true,
    });
  }
  const refund = refundOp(ctx, input.document, {
    account: input.account,
    amount: input.amount,
    reason: input.reason,
    reference: input.reference,
    ...(reduction === null ? {} : { reducedBy: reduction.entityId }),
  });
  return {
    ops: reduction === null ? [refund] : [reduction, refund],
    result: { entryIds: [refund.entityId] },
  };
}

export const reduceChargeInput = z
  .object({ document: zDocument, amount: zAmount, reason: zReason })
  .strict();
export type ReduceChargeInput = z.input<typeof reduceChargeInput>;

/** An owner forgives (part of) what a customer owes. */
export function reduceChargeHandler(
  input: z.output<typeof reduceChargeInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return { ops: [entryOp(ctx, MONEY_OP.chargeReduced, input)], result: null };
}

// ── the drawer ─────────────────────────────────────────────────────────────────────────────────

export const moveCashInput = z
  .object({
    kind: z.enum(CASH_MOVE_KINDS),
    amount: zAmount,
    reason: zReason,
    /** A deposit's account, or the drawer a transfer goes to. */
    account: zAccountRef.nullable().default(null),
    /** The drawer the cash leaves or enters. */
    drawer: zAccountRef.default(CASH_ACCOUNT),
    /** A cost's or other income's category; null for "Lainnya". */
    category: zCategoryId.nullable().default(null),
    /** The id a store owner approved this cash-out under (`MONEY_APPROVAL_KIND.cashOut`). */
    entryId: zUuidV7.optional(),
    /** A store cost's receipt photo; ignored for every other kind. */
    receipt: zMediaRef.nullable().default(null),
    /** The month of a monthly cost ("Biaya rutin") this store cost pays; costs only. */
    recurring: z.object({ id: zUuid, month: zMonth }).strict().nullable().default(null),
    /** The months this store cost pays for, when several. */
    months: zCostMonths.nullable().default(null),
    /** The supplier return whose shipping this store cost pays (purchasing records it beside). */
    shippingOfReturn: zUuidV7.nullable().default(null),
    /** The outside technician's repair this store cost pays (repair outside-jobs.ts). */
    outsideJob: zUuid.nullable().default(null),
    /** The technician who took the cash for repair supplies; ignored for every other category. */
    takenBy: zUuid.nullable().default(null),
    /** The earlier day money through a bank account moved (late.ts); null for today. */
    on: zLateDay.default(null),
    /** The bank's words of the statement line it is recorded from, in place of a receipt. */
    bankLine: z.string().trim().min(1).max(MAX_BANK_LINE).nullable().default(null),
  })
  .strict();

/**
 * Cash out of or into the drawer, or an owner's move through a bank account (`goesThroughAccount`).
 * Nobody who sees the drawer takes out more than the book says is in it: the server records cash as it really moved (an offline device's moves may cross), so it
 * is stopped here. Someone counting blind is not checked (`cashMoveCheck`).
 */
export async function moveCashHandler(
  input: z.output<typeof moveCashInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ entryId: string }>> {
  const kind: CashMoveKind = input.kind;
  // Not for someone counting blind: the refusal would give the drawer away a try at a time.
  const blind = !seesExpected(
    (permission) => ctx.colleagueHasPermission(ctx.userId, permission),
    (permission) => ctx.limitOf(permission),
  );
  // What goes through a bank account takes nothing out of a drawer.
  const throughAccount =
    goesThroughAccount(kind) &&
    input.drawer !== CASH_ACCOUNT &&
    !(await ctx.query(drawersQuery, { includeInactive: true })).rows.some(
      (row) => row.ref === input.drawer,
    );
  if (movesOut(kind) && !blind && !throughAccount) {
    const drawer =
      (await ctx.query(drawerForMoveQuery, { counts: 0, drawer: input.drawer })).rows[0]
        ?.expected ?? 0;
    if (input.amount > drawer) {
      throw MONEY_REFUSALS.refuseOnDevice('moveAboveDrawer', {
        code: 'VALIDATION_FAILED',
        details: { field: 'amount', issue: `at most ${Math.max(0, drawer)}` },
      });
    }
  }
  // The owner's own money through a bank is the owners' business alone: their book keeps it, off the
  // store's devices (bank-moves.ts). Apps from before still send it as a cash move.
  if (throughAccount && isOwnerMoney(kind)) {
    const own = ctx.op({
      type: MONEY_OP.ownerMoneyMoved,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
      entityId: input.entryId ?? ctx.newId(),
      payload: {
        kind,
        account: input.drawer,
        amount: input.amount,
        reason: input.reason,
        on: input.on,
        bankLine: input.bankLine,
      },
    });
    return { ops: [own], result: { entryId: own.entityId } };
  }
  const op = entryOp(
    ctx,
    MONEY_OP.cashMoved,
    {
      kind,
      amount: input.amount,
      reason: input.reason,
      account: kind === 'deposit' || kind === 'transfer' ? input.account : null,
      ...(input.drawer === CASH_ACCOUNT ? {} : { drawer: input.drawer }),
      category: hasCategory(kind) ? input.category : null,
      receipt: kind === 'expense' ? input.receipt : null,
      shippingOfReturn: kind === 'expense' ? input.shippingOfReturn : null,
      outsideJob: kind === 'expense' ? input.outsideJob : null,
      on: input.on,
      bankLine: input.bankLine,
      months: kind === 'expense' ? input.months : null,
      takenBy: takesForRepairs(kind, input.category) ? input.takenBy : null,
    },
    input.entryId,
  );
  // The month of a monthly cost it pays, done with it (recurring.ts).
  const settled =
    kind === 'expense' && input.recurring !== null
      ? [
          ctx.op({
            type: MONEY_OP.recurringCostSettled,
            entityType: MONEY_RECURRING_ENTITY,
            entityId: input.recurring.id,
            payload: { month: input.recurring.month, entryId: op.entityId },
          }),
        ]
      : [];
  return { ops: [op, ...settled], result: { entryId: op.entityId } };
}

/** An owner moves money out of a bank account, into another or into a drawer (bank-moves.ts). */
export const moveBankMoneyHandler = createMoveBankMoneyHandler({
  isDrawer: async (ref, ctx) =>
    ref === CASH_ACCOUNT ||
    (await ctx.query(drawersQuery, { includeInactive: true })).rows.some((row) => row.ref === ref),
});

// ── monthly costs ("Biaya rutin") ──────────────────────────────────────────────────────────────

export const saveRecurringCostInput = z
  .object({
    /** The cost changed; absent for a new one. */
    id: zUuid.optional(),
    name: z.string().trim().min(1).max(MAX_RECURRING_NAME),
    category: zCategoryId.nullable(),
    amount: zAmount,
    dueDay: z.number().int().min(1).max(RECURRING_DUE_DAY_MAX),
    everyMonths: zRecurringEvery.default(1),
    dueMonth: zMonth.nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict()
  .refine(namesDueMonth, DUE_MONTH_ISSUE);
export type SaveRecurringCostInput = z.input<typeof saveRecurringCostInput>;

/** An owner lists a monthly cost, or changes or stops one. */
export function saveRecurringCostHandler(
  input: z.output<typeof saveRecurringCostInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ id: string }> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', { field: 'storeId', issue: 'no store' });
  }
  const id = input.id ?? ctx.newId();
  const op = ctx.op({
    type: MONEY_OP.recurringCostSaved,
    entityType: MONEY_RECURRING_ENTITY,
    entityId: id,
    payload: {
      name: input.name,
      category: input.category,
      amount: input.amount,
      dueDay: input.dueDay,
      everyMonths: input.everyMonths,
      dueMonth: input.dueMonth,
      active: input.active,
    },
  });
  return { ops: [op], result: { id } };
}

export const skipRecurringMonthInput = z.object({ id: zUuid, month: zMonth }).strict();

/** An owner says a month of a monthly cost needs no record here (paid elsewhere, or waived). */
export function skipRecurringMonthHandler(
  input: z.output<typeof skipRecurringMonthInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  const op = ctx.op({
    type: MONEY_OP.recurringCostSettled,
    entityType: MONEY_RECURRING_ENTITY,
    entityId: input.id,
    payload: { month: input.month, entryId: null },
  });
  return { ops: [op], result: null };
}

export const saveCategoryInput = z
  .object({
    kind: z.enum(CATEGORY_KINDS),
    /** The category: absent for a new one. */
    category: zCategoryId.optional(),
    /** What the owner typed; null keeps a built-in's app name. */
    name: z.string().trim().min(1).max(MAX_CATEGORY_NAME).nullable(),
    active: z.boolean().default(true),
  })
  .strict();

/**
 * Add a category to the business's list, or rename or switch one off: the whole list is saved
 * with that one change, onto the list as this device has it.
 */
export async function saveCategoryHandler(
  input: z.output<typeof saveCategoryInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ category: string }>> {
  const lists = (await ctx.query(moneyCategoriesQuery, {})).rows[0]!;
  const id = input.category ?? ctx.newId();
  const item = { id, name: input.name, active: input.active };
  const before = lists[input.kind];
  const items = before.some((row) => row.id === id)
    ? before.map((row) => (row.id === id ? item : row))
    : [...before, item];
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.categoriesChanged,
        entityType: MONEY_CATEGORIES_ENTITY,
        entityId: ctx.tenantId,
        payload: { kind: input.kind, items },
      }),
    ],
    result: { category: id },
  };
}

export const countCashInput = z
  .object({
    counted: z.number().int().min(0).max(MAX_AMOUNT),
    note: z.string().trim().max(MAX_REASON).default(''),
    drawer: zAccountRef.default(CASH_ACCOUNT),
    /** A blind count counted again: the first figure checked against the drawer. */
    firstCounted: z.number().int().min(0).max(MAX_AMOUNT).nullable().default(null),
    /** The blind count saved at its check that this count follows (`money.cash_counted` v3). */
    checkedCount: zUuid.nullable().default(null),
    /** What the drawer should have held as this device knew it at the count (v4). */
    expectedSeen: z.number().int().min(-MAX_AMOUNT).max(MAX_AMOUNT).nullable().default(null),
    /** What the count does to the drawer (v5). */
    shift: z.enum(COUNT_SHIFTS).default('close'),
  })
  .strict();

/**
 * A drawer's count. The very first one of a drawer whose book is still empty also records what it
 * holds as the drawer's opening money, so nobody has to settle it.
 */
export async function countCashHandler(
  input: z.output<typeof countCashInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ entryId: string }>> {
  const { drawer, ...count } = input;
  const op = entryOp(ctx, MONEY_OP.cashCounted, {
    ...count,
    ...(drawer === CASH_ACCOUNT ? {} : { drawer }),
  });
  const { untouched } = (await ctx.query(drawerUntouchedQuery, { drawer })).rows[0]!;
  const opened =
    untouched && input.counted > 0
      ? [
          entryOp(ctx, MONEY_OP.drawerOpened, {
            drawer,
            amount: input.counted,
            countId: op.entityId,
          }),
        ]
      : [];
  return { ops: [op, ...opened], result: { entryId: op.entityId } };
}

export const settleCardsInput = z
  .object({ account: zAccountRef, amount: zSlipTotal, receipt: zMediaRef })
  .strict();

/** The counter records a card machine's settlement slip: its total and photo. */
export function settleCardsHandler(
  input: z.output<typeof settleCardsInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ entryId: string }> {
  const op = entryOp(ctx, MONEY_OP.cardSettled, input);
  return { ops: [op], result: { entryId: op.entityId } };
}

export const correctCardSettlementInput = z
  .object({ entryId: zUuid, amount: zSlipTotal, receipt: zMediaRef })
  .strict();

/** The slip's total typed wrong, put right before an owner checks it. */
export function correctCardSettlementHandler(
  { entryId, ...slip }: z.output<typeof correctCardSettlementInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return { ops: [entryOp(ctx, MONEY_OP.cardSettlementCorrected, slip, entryId)], result: null };
}

/** An owner cancels a settlement recorded by mistake (the wrong machine, the same slip twice). */
export function voidCardSettlementHandler(
  input: z.output<typeof voidPaymentInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [entryOp(ctx, MONEY_OP.cardSettlementVoided, { reason: input.reason }, input.entryId)],
    result: null,
  };
}

export const adjustCashInput = z
  .object({
    amount: z
      .number()
      .int()
      .min(-MAX_AMOUNT)
      .max(MAX_AMOUNT)
      .refine((n) => n !== 0),
    countId: zUuid,
    /** Why the count was off; null when all of it is opening money. */
    reason: zReason.nullable(),
  })
  .strict();

export async function adjustCashHandler(
  input: z.output<typeof adjustCashInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ entryId: string }>> {
  // A count not on this device is refused by the rule; the drawer and time named here are then moot.
  const count = (await ctx.query(countDrawerQuery, { countId: input.countId })).rows[0];
  const op = entryOp(ctx, MONEY_OP.cashAdjusted, {
    ...input,
    drawer: count?.drawer ?? CASH_ACCOUNT,
    countedAt: count?.countedAt ?? 1,
    opening: count?.opening ?? 0,
  });
  return { ops: [op], result: { entryId: op.entityId } };
}
