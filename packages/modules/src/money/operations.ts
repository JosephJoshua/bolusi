// The `money` op registry: payload schemas, reversal notes, appliers and rules.
//
// Records are store-scoped: money is taken, given and counted in one store, and every line carries
// that store even when it lands in a central account. Central accounts themselves are
// tenant-scoped, so every store's devices know them. Payloads are strict; money is integer IDR.
import { z } from 'zod';

import {
  entityUnit,
  type OperationConcerns,
  type OperationDeclaration,
  type OperationUnit,
} from '@bolusi/core';
import { zMediaRef, zMoneyIdr, zUuid, zUuidV7 } from '@bolusi/schemas';

import {
  accountSavedApplier,
  bookRecordedApplier,
  cardSettlementCorrectedApplier,
  cardSettlementVoidedApplier,
  bookVoidedApplier,
  cashMoveVoidedApplier,
  categoriesChangedApplier,
  costLimitSetApplier,
  entryRecordedApplier,
  paymentCheckedApplier,
  ownerPayoutApplier,
  ownerPayoutVoidedApplier,
  depositKasbonRecordedApplier,
  paymentVoidedApplier,
  depositOpeningVoidedApplier,
  payoutVoidedApplier,
} from './applier.js';
import {
  CASH_MOVE_KINDS,
  CASH_MOVE_KINDS_V1,
  CATEGORY_KINDS,
  COUNT_SHIFTS,
  BANK_NUMBER,
  MAX_ACCOUNT_NAME,
  MAX_BANK_HOLDER,
  MAX_AMOUNT,
  MAX_BANK_LINE,
  MAX_DRAWER_ROLES,
  MAX_REASON,
  MAX_REFERENCE,
  MONEY_ACCOUNT_ENTITY,
  MONEY_COST_LIMIT_ENTITY,
  MONEY_ACCOUNT_KINDS,
  MONEY_CATEGORIES_ENTITY,
  MONEY_RECURRING_ENTITY,
  MONEY_ENTRY_ENTITY,
  MONEY_FEE_RATE_ENTITY,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_PERMISSION,
  PAYMENT_ACCOUNT_KINDS,
  PAYMENT_CHECK_OUTCOMES,
  PAYMENT_PROVIDERS,
  CHARGE_ACCOUNTS,
  REVENUE_ACCOUNTS,
  DEPOSIT_DOCUMENT_KIND,
  SYSTEM_ACCOUNT,
} from './constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';

import { REPAIR_SUPPLIES_CATEGORY, zCategoryId, zCategoryItems } from './categories.js';
import { zDocument, type MoneyDocument, type MoneyDocumentSources } from './documents.js';
import type { MoneyPayoutSources, PayoutKind } from './payouts.js';
import {
  bankFeeRecordedApplier,
  bankFeeRecordedPayload,
  bankFeeRecordedRule,
  feeRateSetApplier,
  feeRateSetPayload,
  feeRateSetRule,
} from './bank-fees.js';
import {
  bankCashTakenPayload,
  bankChargeUnit,
  bankChargedApplier,
  bankChargedPayload,
  bankChargedPayloadV1,
  bankMoveUnit,
  bankMoveVoidedApplier,
  bankMovedApplier,
  bankMovedPayload,
  bankMovedPayloadV1,
  ownerMoneyMovedApplier,
  ownerMoneyMovedPayload,
} from './bank-moves.js';
import { bookRecordedPayload, bookRecordedPayloadV1, bookRecordedPayloadV2 } from './books.js';
import { zCostMonths } from './cost-months.js';
import { zLateDay } from './late.js';
import { loanDueSetApplier, loanDueSetPayload } from './loan-due.js';
import {
  accountSavedRule,
  bookRecordedRule,
  bankChargedRule,
  bankMoveVoidedRule,
  bankMovedRule,
  ownerMoneyMovedRule,
  bookVoidedRule,
  loanDueSetRule,
  categoriesChangedRule,
  costLimitSetRule,
  centralAccountSavedRule,
  createMoneyRules,
} from './rules.js';
import type { OutsideJobSource } from './outside-job.js';
import type { MoneyDatabase } from './schema.js';
import {
  recurringCostSavedApplier,
  recurringCostSavedPayload,
  recurringCostSavedPayloadV1,
  recurringCostSavedRule,
  recurringCostSettledApplier,
  recurringCostSettledPayload,
  recurringCostSettledRule,
} from './recurring.js';

export const zAmount = zMoneyIdr.min(1).max(MAX_AMOUNT);
/** A role's id, as the directory names it. */
export const zRoleId = z.string().min(1).max(64);
export const zReason = z.string().trim().min(1).max(MAX_REASON);
const zNote = z.string().trim().max(MAX_REASON);
const zReference = z.string().trim().min(1).max(MAX_REFERENCE).nullable();
/** `cash` (the store's drawer) or `account:<uuid>`. */
export const zAccountRef = z.union([
  z.literal('cash'),
  z.string().regex(/^account:[0-9a-f-]{36}$/),
]);

const accountFields = {
  kind: z.enum(PAYMENT_ACCOUNT_KINDS),
  name: z.string().trim().min(1).max(MAX_ACCOUNT_NAME),
  active: z.boolean(),
};

/** The bank account behind a transfer method, as a customer's bill names it. */
export const zBankAccount = z
  .object({
    bank: z.string().trim().min(1).max(MAX_ACCOUNT_NAME),
    /** Digits alone: how they are grouped is the reader's. */
    number: z.string().regex(BANK_NUMBER),
    holder: z.string().trim().min(1).max(MAX_BANK_HOLDER),
  })
  .strict();
export type BankAccount = z.output<typeof zBankAccount>;
/** Transfer methods only; null to take it off, absent to leave it as it was. */
export const zMethodBank = zBankAccount.nullable().optional();
/** What ties a method to the bank account its money ends up in; absent to leave each as it was. */
export const methodLinks = {
  bank: zMethodBank,
  /** QRIS and card machines only: the transfer method it pays into; null while nobody knows. */
  paidInto: zUuid.nullable().optional(),
  /** Transfer methods only: whether customers transfer to it themselves. */
  takesTransfers: z.boolean().optional(),
};

/** A store's own account: a payment method, or one of its cash drawers. */
export const accountSavedPayload = z
  .object({
    ...accountFields,
    kind: z.enum(MONEY_ACCOUNT_KINDS),
    /** Drawers only: the roles that use it; empty for every role. */
    roleIds: z.array(zRoleId).max(MAX_DRAWER_ROLES).optional(),
    /** A drawer's own limit, saved until 2026-12-31. The store's one limit replaced it (`costLimitSet`). */
    cashOutLimit: zMoneyIdr.min(0).max(MAX_AMOUNT).nullable().optional(),
    ...methodLinks,
  })
  .strict();
/** Central accounts are payment methods: a drawer is always one store's. */
export const centralAccountSavedPayload = z
  .object({
    ...accountFields,
    /** The stores that use it; empty for every store. */
    storeIds: z.array(zUuid).max(500),
    ...methodLinks,
  })
  .strict();

/** v1: revenue accounts only. */
export const chargeRecordedPayloadV1 = z
  .object({ document: zDocument, amount: zAmount, account: z.enum(REVENUE_ACCOUNTS) })
  .strict();

/** v2: also the opening balance, for a bon owed from before Bolusi. */
export const chargeRecordedPayload = z
  .object({ document: zDocument, amount: zAmount, account: z.enum(CHARGE_ACCOUNTS) })
  .strict();

const chargeReducedFields = { document: zDocument, amount: zAmount, reason: zReason };
export const chargeReducedPayload = z
  .object({
    ...chargeReducedFields,
    /** Made room for an owner's refund, which names it (`reducedBy`): neither stands alone. */
    forRefund: z.literal(true).optional(),
    /** The share of a sale's cancel or return, whose unit it is in: neither stands alone. */
    goodsBack: z.literal(true).optional(),
  })
  .strict()
  .refine((payload) => payload.forRefund === undefined || payload.goodsBack === undefined, {
    message: 'made for a refund or for goods brought back, not both',
    path: ['goodsBack'],
  });

/** Where a customer's payment went: an account, or their own deposit ("Titipan"). */
export const zPaymentAccountRef = z.union([
  zAccountRef,
  z.literal(SYSTEM_ACCOUNT.customerDeposits),
  z.literal(SYSTEM_ACCOUNT.exchangedSale),
]);

/** `chargeReducedPayload` with the sale of the goods taken instead, which its unit shares. */
export const chargeExchangedPayload = z
  .object({ ...chargeReducedFields, exchangeTo: zUuid })
  .strict();

export const paymentReceivedPayload = z
  .object({
    document: zDocument,
    account: zPaymentAccountRef,
    /** With `customerDeposits` only: the customer whose deposit pays (the document's customer). */
    depositOf: zUuid.optional(),
    amount: zAmount,
    reference: zReference,
    /** Cash handed over, when typed, so the slip can show the change. */
    tendered: zMoneyIdr.min(1).max(MAX_AMOUNT).nullable(),
    /** The payment this one is recorded in place of (a corrected DP), voided right after it. */
    replaces: zUuid.optional(),
    /**
     * Confirmed by its provider: only the server records these (qris/service.ts), signed by the
     * tenant's system device. A device's payment naming one is refused (rules.ts).
     */
    provider: z.enum(PAYMENT_PROVIDERS).optional(),
  })
  .strict();

// `null` puts a payment back to unchecked: the undo of an answer given by mistake.
export const paymentCheckedPayload = z
  .object({ outcome: z.enum(PAYMENT_CHECK_OUTCOMES).nullable() })
  .strict();

export const paymentVoidedPayload = z.object({ reason: zReason }).strict();

export const refundPaidPayload = z
  .object({
    document: zDocument,
    /** `customerDeposits`: back to the deposit that paid the document. */
    account: zPaymentAccountRef,
    amount: zAmount,
    reason: zReason,
    reference: zReference,
    /** With `exchangedSale` only: the sale the value of goods brought back moves to. */
    exchangeTo: zUuid.optional(),
    /** The `money.charge_reduced` that made room for it, when it gives back money still charged. */
    reducedBy: zUuid.optional(),
  })
  .strict();

const cashMovedFields = {
  amount: zAmount,
  reason: zReason,
  /** The account a deposit went into, or the drawer a transfer went to; null for every other kind. */
  account: zAccountRef.nullable(),
  /** The drawer the cash left or entered; the main drawer when absent. */
  drawer: zAccountRef.optional(),
};

export const cashMovedPayloadV1 = z
  .object({ kind: z.enum(CASH_MOVE_KINDS_V1), ...cashMovedFields })
  .strict();

/** v2: other money coming in (`income`), and the category a cost or income is filed under. */
const cashMovedV2Fields = {
  kind: z.enum(CASH_MOVE_KINDS),
  ...cashMovedFields,
  /** Costs and income only: one of the business's categories, or null for "Lainnya". */
  category: zCategoryId.nullable(),
};

export const cashMovedPayloadV2 = z.object(cashMovedV2Fields).strict();

/** v3: the photo of a store cost's receipt (or of what was bought); null for every other kind. */
const cashMovedV3Fields = { ...cashMovedV2Fields, receipt: zMediaRef.nullable() };
export const cashMovedPayloadV3 = z.object(cashMovedV3Fields).strict();

/**
 * v4: a store cost that paid a supplier return's shipping names that return, and then stands only
 * beside the return's own record of it (`shippingReturnOf`); null for every other cash move.
 */
const cashMovedV4Fields = { ...cashMovedV3Fields, shippingOfReturn: zUuidV7.nullable() };
const onlyCostPaysShipping = {
  message: "only a store cost pays a return's shipping",
  path: ['shippingOfReturn'],
};
export const cashMovedPayloadV4 = z
  .object(cashMovedV4Fields)
  .strict()
  .refine(
    (payload) => payload.shippingOfReturn === null || payload.kind === 'expense',
    onlyCostPaysShipping,
  );

/** v5: a store cost that pays an outside technician names the repair it pays (outside-job.ts). */
const cashMovedV5Fields = { ...cashMovedV4Fields, outsideJob: zUuid.nullable() };
const onlyCostPaysTechnician = {
  message: 'only a store cost pays an outside technician',
  path: ['outsideJob'],
};
export const cashMovedPayloadV5 = z
  .object(cashMovedV5Fields)
  .strict()
  .refine(
    (payload) => payload.shippingOfReturn === null || payload.kind === 'expense',
    onlyCostPaysShipping,
  )
  .refine(
    (payload) => payload.outsideJob === null || payload.kind === 'expense',
    onlyCostPaysTechnician,
  );

/**
 * v6: the earlier day money through a bank account moved, when recorded late (late.ts); and the
 * bank's words of the statement line it is recorded from, which stand in for a cost's receipt.
 */
const cashMovedV6Fields = {
  ...cashMovedV5Fields,
  on: zLateDay,
  bankLine: z.string().trim().min(1).max(MAX_BANK_LINE).nullable(),
};
export const cashMovedPayloadV6 = z
  .object(cashMovedV6Fields)
  .strict()
  .refine(
    (payload) => payload.shippingOfReturn === null || payload.kind === 'expense',
    onlyCostPaysShipping,
  )
  .refine(
    (payload) => payload.outsideJob === null || payload.kind === 'expense',
    onlyCostPaysTechnician,
  );

/** v7: a store cost that pays for several months names them (cost-months.ts). */
const cashMovedV7Fields = { ...cashMovedV6Fields, months: zCostMonths.nullable() };
const onlyCostCoversMonths = {
  message: 'only a store cost pays for several months',
  path: ['months'],
};
export const cashMovedPayloadV7 = z
  .object(cashMovedV7Fields)
  .strict()
  .refine(
    (payload) => payload.shippingOfReturn === null || payload.kind === 'expense',
    onlyCostPaysShipping,
  )
  .refine(
    (payload) => payload.outsideJob === null || payload.kind === 'expense',
    onlyCostPaysTechnician,
  )
  .refine((payload) => payload.months === null || payload.kind === 'expense', onlyCostCoversMonths);

/** v8: supplies bought for repair work name the technician who took the cash (`takenBy`). */
export const cashMovedPayload = z
  .object({ ...cashMovedV7Fields, takenBy: zUuid.nullable() })
  .strict()
  .refine(
    (payload) => payload.shippingOfReturn === null || payload.kind === 'expense',
    onlyCostPaysShipping,
  )
  .refine(
    (payload) => payload.outsideJob === null || payload.kind === 'expense',
    onlyCostPaysTechnician,
  )
  .refine((payload) => payload.months === null || payload.kind === 'expense', onlyCostCoversMonths)
  .refine(
    (payload) =>
      payload.takenBy === null ||
      (payload.kind === 'expense' && payload.category === REPAIR_SUPPLIES_CATEGORY),
    { message: 'only repair supplies name who took the cash', path: ['takenBy'] },
  );

/**
 * The unit of a store cost that pays a return's shipping: the return it names, shared with
 * purchasing's record of the shipping, so neither is accepted without the other (core
 * op-units.ts). Every other cash move names none and stays outside any unit.
 */
export function shippingReturnOf(op: { readonly payload: unknown }): string | null {
  const named = (op.payload as { readonly shippingOfReturn?: unknown } | null)?.shippingOfReturn;
  return typeof named === 'string' ? named : null;
}

/** What one person spends on this store's costs in a day without asking, replacing the last amount. */
export const costLimitSetPayload = z.object({ amount: zMoneyIdr.min(0).max(MAX_AMOUNT) }).strict();

/** The whole of one of the business's category lists, replacing the previous one. */
export const categoriesChangedPayload = z
  .object({ kind: z.enum(CATEGORY_KINDS), items: zCategoryItems })
  .strict();

const cashCountedV1Fields = {
  counted: zMoneyIdr.min(0).max(MAX_AMOUNT),
  note: zNote,
  /** The drawer counted; the main drawer when absent. */
  drawer: zAccountRef.optional(),
};
export const cashCountedPayloadV1 = z.object(cashCountedV1Fields).strict();

const cashCountedV2Fields = {
  ...cashCountedV1Fields,
  firstCounted: zMoneyIdr.min(0).max(MAX_AMOUNT).nullable(),
};
/**
 * v2: a blind count checked against the drawer and counted again keeps its first checked figure,
 * so the owner sees both; null for a count made once.
 */
export const cashCountedPayloadV2 = z.object(cashCountedV2Fields).strict();

/**
 * v3: a blind count is saved when it is checked against the drawer, so leaving the form never
 * takes the figure away. The count saved after it (counted again, or the difference explained)
 * names it in `checkedCount`, and its `firstCounted` is that check's figure where it differs.
 */
const cashCountedV3Fields = { ...cashCountedV2Fields, checkedCount: zUuid.nullable() };
export const cashCountedPayloadV3 = z.object(cashCountedV3Fields).strict();

/**
 * v4: what the drawer should have held as the counting device knew it when the count was saved.
 * A check that came out even there is no open check, though a change made elsewhere before it
 * and synced later moves its difference: the counter never saw one, so nothing follows it.
 */
const cashCountedV4Fields = {
  ...cashCountedV3Fields,
  expectedSeen: zMoneyIdr.min(-MAX_AMOUNT).max(MAX_AMOUNT).nullable(),
};
export const cashCountedPayloadV4 = z.object(cashCountedV4Fields).strict();

/** v5: what the count did to the drawer: opened it, closed it, or passed it to the next cashier. */
export const cashCountedPayload = z
  .object({ ...cashCountedV4Fields, shift: z.enum(COUNT_SHIFTS) })
  .strict();

const cashAdjustedV1Fields = {
  /** More cash than the book (positive) or less (negative). */
  amount: zMoneyIdr
    .min(-MAX_AMOUNT)
    .max(MAX_AMOUNT)
    .refine((n) => n !== 0, { message: 'an adjustment changes something' }),
  countId: zUuid.nullable(),
  reason: zReason,
};
/** v1 named only the count; its drawer was read from the count when folded. */
export const cashAdjustedPayloadV1 = z.object(cashAdjustedV1Fields).strict();
/** v2 names the drawer it corrects, so it folds the same whether or not its count is here yet. */
const cashAdjustedV2Fields = { ...cashAdjustedV1Fields, drawer: zAccountRef };
export const cashAdjustedPayloadV2 = z.object(cashAdjustedV2Fields).strict();
/**
 * v3 names when its count was made: the short or over is booked on the count's day, however much
 * later it is settled (Joseph 2026-12-10), the same whether or not the count is here yet.
 */
const cashAdjustedV3Fields = { ...cashAdjustedV2Fields, countedAt: z.number().int().positive() };
export const cashAdjustedPayloadV3 = z.object(cashAdjustedV3Fields).strict();
/**
 * v4 names how much of it the drawer already held when the store started on Bolusi (`opening`,
 * rules.ts `openingParts`): that part is no profit. One that is nothing else needs no reason.
 */
export const cashAdjustedPayload = z
  .object({
    ...cashAdjustedV3Fields,
    opening: zMoneyIdr.min(0).max(MAX_AMOUNT),
    reason: zReason.nullable(),
  })
  .strict()
  .refine((payload) => payload.opening <= Math.max(0, payload.amount), {
    message: 'opening money is part of what was over',
    path: ['opening'],
  })
  .refine((payload) => payload.reason !== null || payload.opening === payload.amount, {
    message: 'a difference is settled with its reason',
    path: ['reason'],
  });

/** What a drawer held at its very first count, made in the same command, its book still empty. */
export const drawerOpenedPayload = z
  .object({ drawer: zAccountRef, amount: zAmount, countId: zUuid })
  .strict();

/** A card machine's settlement slip: the machine, the total it prints and its photo. */
/** What a slip prints; 0 on a day whose payments all went back. */
export const zSlipTotal = zMoneyIdr.min(0).max(MAX_AMOUNT);

export const cardSettledPayload = z
  .object({ account: zAccountRef, amount: zSlipTotal, receipt: zMediaRef })
  .strict();
export const cardSettlementCorrectedPayload = cardSettledPayload.omit({ account: true }).strict();

/** Where a payout is paid from: the drawer, a bank account, or the owner's own money. */
export const zPayoutAccount = z.union([zAccountRef, z.literal(SYSTEM_ACCOUNT.ownerCapital)]);

/** Money paid out for another module's record, under that record's own id (payouts.ts). */
export const supplierPaidPayload = z.object({ amount: zAmount, account: zPayoutAccount }).strict();

/**
 * A kasbon may also be one a person already owed when the store started on Bolusi: no money moves,
 * the owners' starting balance stands against it (pay's `giveAdvance`).
 */
export const kasbonGrantedPayloadV3 = z
  .object({
    amount: zAmount,
    account: z.union([zPayoutAccount, z.literal(SYSTEM_ACCOUNT.openingBalance)]),
  })
  .strict();

/** v4: or cash handed to the owner that never reached them, off what the owner took. */
export const kasbonGrantedPayload = z
  .object({
    amount: zAmount,
    account: z.union([
      zPayoutAccount,
      z.literal(SYSTEM_ACCOUNT.openingBalance),
      z.literal(SYSTEM_ACCOUNT.ownerDraw),
    ]),
  })
  .strict();

/**
 * Kasbon paid back, under pay's repayment id: into the drawer or a bank, held back from pay (the
 * salaries account) or written off (an expense).
 */
export const kasbonSettledPayload = z
  .object({
    amount: zAmount,
    account: z.union([
      zAccountRef,
      z.literal(SYSTEM_ACCOUNT.salaries),
      z.literal(SYSTEM_ACCOUNT.expense),
    ]),
  })
  .strict();

/** Where a missing deposit was said to be: its bank account, or with the owner (`settledFrom`). */
export const zSettledFrom = z.union([zAccountRef, z.literal(SYSTEM_ACCOUNT.ownerDraw)]);

/** "Catat sebagai kerugian": the deposit it settles, its amount, where it was to be, and why. */
export const depositLossRecordedPayload = z
  .object({ deposit: zUuid, amount: zAmount, account: zSettledFrom, reason: zReason })
  .strict();
export const depositLossRecordedPayloadV1 = depositLossRecordedPayload
  .extend({ account: zAccountRef })
  .strict();

/** A customer's deposit from before Bolusi: their deposit document, the amount and a note. */
export const depositOpenedPayload = z
  .object({ document: zDocument, amount: zAmount, note: zReason.nullable() })
  .strict();

/** "Jadikan kasbon": the deposit the kasbon recorded under this id settles. */
export const depositKasbonRecordedPayload = z.object({ deposit: zUuid }).strict();

/** The new sale's id on an op of an exchange, which its whole unit shares; null on any other. */
const exchangeOf: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly exchangeTo?: unknown }).exchangeTo;
  return typeof id === 'string' ? id : null;
};

/** What a refund stands only with: its exchange, or the reduction that made room for it. */
const refundUnit: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly reducedBy?: unknown }).reducedBy;
  return typeof id === 'string' ? id : exchangeOf(op);
};
/** What a reduction stands only with: its refund, or the cancel or return of the sale it is on. */
const reductionUnit: OperationUnit['key'] = (op) => {
  const { forRefund, goodsBack, document } = op.payload as {
    readonly forRefund?: unknown;
    readonly goodsBack?: unknown;
    readonly document?: { readonly id?: unknown };
  };
  if (forRefund === true) return op.entityId;
  return goodsBack === true && typeof document?.id === 'string' ? document.id : null;
};

const NOT_REVERSIBLE = 'Not reversible: money moved. A mistake is corrected by a new record.';

export function createMoneyOperations(
  sources: MoneyDocumentSources,
  payouts: MoneyPayoutSources,
  outsideJobs: OutsideJobSource,
): Record<string, OperationDeclaration<MoneyDatabase>> {
  const rules = createMoneyRules(sources, payouts, outsideJobs);
  // Money taken or given back for a document changes how that document looks: a servisan's row
  // shows what is still owed.
  const concerns: OperationConcerns = (op) => {
    // Cash moves and counts are for no document.
    const { document, depositOf } = op.payload as {
      readonly document?: MoneyDocument;
      readonly depositOf?: string;
    };
    const source = document === undefined ? undefined : sources[document.kind];
    const deposit = sources[DEPOSIT_DOCUMENT_KIND];
    return [
      ...(document === undefined || source === undefined
        ? []
        : [{ entityType: source.entityType, entityId: document.id }]),
      // A sale paid from a deposit changes what is left of that deposit too.
      ...(depositOf === undefined || deposit === undefined
        ? []
        : [{ entityType: deposit.entityType, entityId: depositOf }]),
    ];
  };
  const entry = { entityType: MONEY_ENTRY_ENTITY, apply: entryRecordedApplier, concerns } as const;
  /** Paying the bills a closed store still owes is done from another store. */
  const settlesClosed = (kind: PayoutKind): { readonly anyStore?: 'closed' } =>
    kind === 'supplier_paid' || kind === 'gudang_paid' ? { anyStore: 'closed' } : {};
  function payoutOperations(
    kind: PayoutKind,
    recordType: string,
    reversal: string,
    /** Its cancel, beside the record's; null for a kind never cancelled (a supplier's refund). */
    voided: { readonly type: string; readonly reversal: string } | null,
  ): Record<string, OperationDeclaration<MoneyDatabase>> {
    const { permission, voidPermission } = payouts[kind];
    const payload =
      kind === 'kasbon_settled'
        ? kasbonSettledPayload
        : kind === 'kasbon_granted'
          ? kasbonGrantedPayload
          : supplierPaidPayload;
    // v2: recorded before its record and judged alone (payouts.ts); a month's pay is unchanged, and
    // a supplier's refund was born at v1 that way. A kasbon's v3 may be one owed before Bolusi, its v4
    // cash an owner never got.
    const version =
      kind === 'salary_paid' || kind === 'supplier_refunded'
        ? { schemaVersion: 1 }
        : kind === 'kasbon_granted'
          ? {
              schemaVersion: 4,
              minPushVersion: 2,
              payloadByVersion: {
                1: supplierPaidPayload,
                2: supplierPaidPayload,
                3: kasbonGrantedPayloadV3,
              },
            }
          : { schemaVersion: 2, minPushVersion: 2, payloadByVersion: { 1: payload } };
    const voidVersion =
      kind === 'salary_paid'
        ? { schemaVersion: 1 }
        : {
            schemaVersion: 2,
            minPushVersion: 2,
            payloadByVersion: { 1: paymentVoidedPayload },
          };
    // Each moves money only beside its record (core op-units.ts): a month's pay can pay nothing.
    const unit = kind === 'salary_paid' ? {} : { unit: entityUnit('part') };
    const where = settlesClosed(kind);
    return {
      [recordType]: {
        ...entry,
        ...where,
        ...version,
        ...unit,
        payload,
        reversal,
        rule: rules.payoutRule(kind),
        permission,
        read: MONEY_PERMISSION.read,
      },
      ...(voided === null
        ? {}
        : {
            [voided.type]: {
              ...where,
              ...voidVersion,
              ...unit,
              payload: paymentVoidedPayload,
              reversal: voided.reversal,
              apply: payoutVoidedApplier(kind),
              rule: rules.payoutVoidedRule(kind),
              permission: voidPermission,
              read: MONEY_PERMISSION.read,
              entityType: MONEY_ENTRY_ENTITY,
            },
          }),
    };
  }
  /**
   * The same payout through a bank account or the owner's own money, in the owners' book
   * (payouts.ts): read with the owners' own permission, so store devices never hold it.
   */
  function ownerPayoutOperations(
    kind: PayoutKind,
    recordType: string,
    reversal: string,
    /** Its cancel, beside the record's; null for a kind never cancelled (a supplier's refund). */
    voided: { readonly type: string; readonly reversal: string } | null,
  ): Record<string, OperationDeclaration<MoneyDatabase>> {
    const { permission, voidPermission } = payouts[kind];
    const unit = entityUnit('part');
    const where = settlesClosed(kind);
    return {
      [recordType]: {
        ...where,
        schemaVersion: 1,
        unit,
        payload: supplierPaidPayload,
        reversal,
        apply: ownerPayoutApplier(kind),
        rule: rules.payoutRule(kind, 'owner'),
        permission,
        read: MONEY_PERMISSION.recordAccountMoney,
        entityType: MONEY_OWNER_ENTRY_ENTITY,
      },
      ...(voided === null
        ? {}
        : {
            [voided.type]: {
              ...where,
              schemaVersion: 1,
              unit,
              payload: paymentVoidedPayload,
              reversal: voided.reversal,
              apply: ownerPayoutVoidedApplier(kind),
              rule: rules.payoutVoidedRule(kind, 'owner'),
              permission: voidPermission,
              read: MONEY_PERMISSION.recordAccountMoney,
              entityType: MONEY_OWNER_ENTRY_ENTITY,
            },
          }),
    };
  }
  return {
    [MONEY_OP.bookRecorded]: {
      schemaVersion: 3,
      payload: bookRecordedPayload,
      payloadByVersion: { 1: bookRecordedPayloadV1, 2: bookRecordedPayloadV2 },
      reversal: 'Cancelled by money.book_voided.',
      apply: bookRecordedApplier,
      rule: bookRecordedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.bookVoided]: {
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the entry again if it was real.',
      apply: bookVoidedApplier,
      rule: bookVoidedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.loanDueSet]: {
      schemaVersion: 1,
      payload: loanDueSetPayload,
      reversal: 'Superseded by the next money.loan_due_set; none is asked for with a null one.',
      apply: loanDueSetApplier,
      rule: loanDueSetRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.feeRateSet]: {
      schemaVersion: 1,
      payload: feeRateSetPayload,
      reversal: 'Superseded by the next money.fee_rate_set; nothing is counted at 0%.',
      apply: feeRateSetApplier,
      rule: feeRateSetRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_FEE_RATE_ENTITY,
    },
    [MONEY_OP.centralFeeRateSet]: {
      schemaVersion: 1,
      payload: feeRateSetPayload,
      reversal: 'Superseded by the next money.central_fee_rate_set; nothing is counted at 0%.',
      apply: feeRateSetApplier,
      rule: feeRateSetRule,
      permission: MONEY_PERMISSION.manageCentralAccounts,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_FEE_RATE_ENTITY,
      scope: 'tenant',
    },
    [MONEY_OP.bankCashTaken]: {
      ...entry,
      schemaVersion: 1,
      payload: bankCashTakenPayload,
      unit: bankMoveUnit,
      reversal: 'Cancelled by money.cash_move_voided.',
      rule: rules.bankCashTakenRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.bankMoved]: {
      schemaVersion: 2,
      payload: bankMovedPayload,
      payloadByVersion: { 1: bankMovedPayloadV1 },
      unit: bankMoveUnit,
      reversal: 'Cancelled by money.bank_move_voided.',
      apply: bankMovedApplier,
      rule: bankMovedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.ownerMoneyMoved]: {
      schemaVersion: 1,
      payload: ownerMoneyMovedPayload,
      reversal: 'Cancelled by money.bank_move_voided.',
      apply: ownerMoneyMovedApplier,
      rule: ownerMoneyMovedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.bankCharged]: {
      schemaVersion: 2,
      payload: bankChargedPayload,
      payloadByVersion: { 1: bankChargedPayloadV1 },
      unit: bankChargeUnit,
      reversal: 'Cancelled by money.bank_move_voided.',
      apply: bankChargedApplier,
      rule: bankChargedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.bankMoveVoided]: {
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the move again if it was real.',
      apply: bankMoveVoidedApplier,
      rule: bankMoveVoidedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.bankFeeRecorded]: {
      schemaVersion: 1,
      payload: bankFeeRecordedPayload,
      reversal: 'Counted again by the server when the day changes, to 0 when nothing is left.',
      apply: bankFeeRecordedApplier,
      rule: bankFeeRecordedRule,
      // Signed by the business's system device only (the rule).
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.recordAccountMoney,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
    },
    [MONEY_OP.accountSaved]: {
      schemaVersion: 1,
      payload: accountSavedPayload,
      reversal: 'Reversed by saving the account again as it was; past payments keep naming it.',
      apply: accountSavedApplier,
      rule: accountSavedRule,
      permission: MONEY_PERMISSION.manageAccounts,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ACCOUNT_ENTITY,
    },
    [MONEY_OP.centralAccountSaved]: {
      schemaVersion: 1,
      payload: centralAccountSavedPayload,
      reversal: 'Reversed by saving the account again as it was; past payments keep naming it.',
      apply: accountSavedApplier,
      rule: centralAccountSavedRule,
      permission: MONEY_PERMISSION.manageCentralAccounts,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ACCOUNT_ENTITY,
      scope: 'tenant',
    },
    [MONEY_OP.chargeRecorded]: {
      ...entry,
      schemaVersion: 2,
      payloadByVersion: { 1: chargeRecordedPayloadV1 },
      payload: chargeRecordedPayload,
      reversal: 'Lowered only by an owner with money.charge_reduced.',
      rule: rules.chargeRecordedRule,
      permission: MONEY_PERMISSION.receive,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.chargeReduced]: {
      ...entry,
      schemaVersion: 1,
      unit: { key: reductionUnit, role: 'close' },
      payload: chargeReducedPayload,
      reversal:
        'Not reversible: what the customer owes was lowered. Charging again is a new charge.',
      rule: rules.chargeReducedRule,
      permission: MONEY_PERMISSION.refund,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.chargeExchanged]: {
      ...entry,
      schemaVersion: 1,
      // Stands only with the whole exchange: pieces back, new goods out and paid (op-units.ts).
      unit: { key: exchangeOf, role: 'part' },
      payload: chargeExchangedPayload,
      reversal: 'Not reversible, as the exchange it belongs to: the goods came back.',
      rule: rules.chargeExchangedRule,
      // Whoever sells swaps goods: the rule holds it to what the sale's exchanges took off.
      permission: SALES_PERMISSION.sell,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.paymentReceived]: {
      // What customers still owe a closed store is paid to an owner at another one.
      anyStore: 'closed',
      ...entry,
      schemaVersion: 1,
      payload: paymentReceivedPayload,
      reversal:
        'Cancelled by an owner with money.payment_voided, or given back with money.refund_paid.',
      rule: rules.paymentReceivedRule,
      permission: MONEY_PERMISSION.receive,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.paymentVoided]: {
      anyStore: 'closed',
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the payment again if it was real.',
      apply: paymentVoidedApplier,
      rule: rules.paymentVoidedRule,
      permission: MONEY_PERMISSION.voidPayment,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.depositLossRecorded]: {
      // A Cocokkan mutasi decision, which an owner also makes visiting another store.
      anyStore: true,
      ...entry,
      // v2: also for cash handed to the owner that never reached them.
      schemaVersion: 2,
      payload: depositLossRecordedPayload,
      payloadByVersion: { 1: depositLossRecordedPayloadV1 },
      reversal:
        'Final: the loss stays recorded. A deposit found later is recorded as other income.',
      rule: rules.depositLossRecordedRule,
      permission: MONEY_PERMISSION.checkPayments,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.depositOpened]: {
      ...entry,
      schemaVersion: 1,
      payload: depositOpenedPayload,
      reversal:
        'Cancelled by an owner with money.deposit_opening_voided while none of it was used.',
      rule: rules.depositOpenedRule,
      // What the store started with is the owner's to say, as for its bank and kasbon openings.
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.depositOpeningVoided]: {
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the deposit again if it was real.',
      apply: depositOpeningVoidedApplier,
      rule: rules.depositOpeningVoidedRule,
      permission: MONEY_PERMISSION.recordAccountMoney,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.depositKasbonRecorded]: {
      schemaVersion: 1,
      // In the kasbon's unit (pay's kasbonFromDeposit): only beside that kasbon's money and record.
      unit: entityUnit('part'),
      payload: depositKasbonRecordedPayload,
      reversal: 'Cancelling the kasbon (pay) opens the deposit again.',
      apply: depositKasbonRecordedApplier,
      rule: rules.depositKasbonRecordedRule,
      permission: MONEY_PERMISSION.checkPayments,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.paymentChecked]: {
      anyStore: true,
      schemaVersion: 1,
      payload: paymentCheckedPayload,
      reversal: 'Checked again with the other outcome.',
      apply: paymentCheckedApplier,
      rule: rules.paymentCheckedRule,
      permission: MONEY_PERMISSION.checkPayments,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.cashMoveVoided]: {
      // An owner's decision on a record, made visiting another store too: no drawer is touched.
      anyStore: true,
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the cash move again if it was real.',
      apply: cashMoveVoidedApplier,
      rule: rules.cashMoveVoidedRule,
      // Changing what the drawer should hold is settling the book, the owner's call.
      permission: MONEY_PERMISSION.adjustCash,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.refundPaid]: {
      ...entry,
      schemaVersion: 1,
      unit: { key: refundUnit, role: 'part' },
      payload: refundPaidPayload,
      reversal: NOT_REVERSIBLE,
      rule: rules.refundPaidRule,
      permission: MONEY_PERMISSION.receive,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.cashMoved]: {
      ...entry,
      schemaVersion: 8,
      payload: cashMovedPayload,
      payloadByVersion: {
        1: cashMovedPayloadV1,
        2: cashMovedPayloadV2,
        3: cashMovedPayloadV3,
        4: cashMovedPayloadV4,
        5: cashMovedPayloadV5,
        6: cashMovedPayloadV6,
        7: cashMovedPayloadV7,
      },
      // A cost that pays a return's shipping stands only beside the return's record of it.
      unit: { key: shippingReturnOf, role: 'part' },
      // A store cost without its receipt photo is never accepted again, from any app version.
      minPushVersion: 3,
      reversal: NOT_REVERSIBLE,
      rule: rules.cashMovedRule,
      permission: MONEY_PERMISSION.moveCash,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.costLimitSet]: {
      schemaVersion: 1,
      payload: costLimitSetPayload,
      reversal: 'Reversed by setting the previous amount again.',
      apply: costLimitSetApplier,
      rule: costLimitSetRule,
      permission: MONEY_PERMISSION.manageAccounts,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_COST_LIMIT_ENTITY,
      audit: {
        fields: [
          { field: 'costLimit', after: 'amount', before: { previous: [MONEY_OP.costLimitSet] } },
        ],
      },
    },
    [MONEY_OP.categoriesChanged]: {
      schemaVersion: 1,
      payload: categoriesChangedPayload,
      reversal: 'Reversed by saving the previous list again; past records keep their category.',
      apply: categoriesChangedApplier,
      rule: categoriesChangedRule,
      permission: MONEY_PERMISSION.manageCategories,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_CATEGORIES_ENTITY,
      // One list of each kind for the whole business, on every device, whichever store edited it.
      // Two owners saving one list is settled by the later save.
      scope: 'tenant',
    },
    [MONEY_OP.recurringCostSaved]: {
      schemaVersion: 2,
      payload: recurringCostSavedPayload,
      payloadByVersion: { 1: recurringCostSavedPayloadV1 },
      reversal: 'Superseded by the next money.recurring_cost_saved; stopped with active false.',
      apply: recurringCostSavedApplier,
      rule: recurringCostSavedRule,
      permission: MONEY_PERMISSION.manageAccounts,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_RECURRING_ENTITY,
    },
    [MONEY_OP.recurringCostSettled]: {
      schemaVersion: 1,
      payload: recurringCostSettledPayload,
      reversal: 'A month recorded comes back when its store cost is cancelled.',
      apply: recurringCostSettledApplier,
      rule: recurringCostSettledRule,
      // Whoever records the cost settles its month with it; skipping one is an owner's (the rule).
      permission: MONEY_PERMISSION.moveCash,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_RECURRING_ENTITY,
    },
    [MONEY_OP.cashCounted]: {
      ...entry,
      schemaVersion: 5,
      payload: cashCountedPayload,
      payloadByVersion: {
        1: cashCountedPayloadV1,
        2: cashCountedPayloadV2,
        3: cashCountedPayloadV3,
        4: cashCountedPayloadV4,
      },
      // An app that keeps a checked count only on screen could hide it, so none is accepted again.
      minPushVersion: 3,
      reversal: 'Not reversible: the drawer was counted. Count again for a new figure.',
      rule: rules.cashCountedRule,
      permission: MONEY_PERMISSION.countCash,
      read: MONEY_PERMISSION.read,
      audit: {
        fields: [{ field: 'cashCount', after: 'counted', before: { key: 'expectedSeen' } }],
      },
    },
    [MONEY_OP.cashAdjusted]: {
      // Settling a counted Selisih kas is the owner's decision, made visiting another store too.
      anyStore: true,
      ...entry,
      schemaVersion: 4,
      minPushVersion: 3,
      payload: cashAdjustedPayload,
      payloadByVersion: {
        1: cashAdjustedPayloadV1,
        2: cashAdjustedPayloadV2,
        3: cashAdjustedPayloadV3,
      },
      reversal: 'Reversed by an opposite money.cash_adjusted.',
      rule: rules.cashAdjustedRule,
      permission: MONEY_PERMISSION.adjustCash,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.drawerOpened]: {
      ...entry,
      schemaVersion: 1,
      payload: drawerOpenedPayload,
      reversal: 'Not reversible: the drawer was counted. A later count settles what it is off by.',
      rule: rules.drawerOpenedRule,
      permission: MONEY_PERMISSION.countCash,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.cardSettled]: {
      ...entry,
      schemaVersion: 1,
      payload: cardSettledPayload,
      reversal:
        'Put right by money.card_settlement_corrected, or cancelled by money.card_settlement_voided.',
      rule: rules.cardSettledRule,
      permission: MONEY_PERMISSION.countCash,
      read: MONEY_PERMISSION.read,
    },
    [MONEY_OP.cardSettlementCorrected]: {
      schemaVersion: 1,
      payload: cardSettlementCorrectedPayload,
      reversal: 'Corrected again until an owner has checked it; the first total stays recorded.',
      apply: cardSettlementCorrectedApplier,
      rule: rules.cardSettlementCorrectedRule,
      permission: MONEY_PERMISSION.countCash,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    [MONEY_OP.cardSettlementVoided]: {
      // An owner's decision on a record, made visiting another store too.
      anyStore: true,
      schemaVersion: 1,
      payload: paymentVoidedPayload,
      reversal: 'Not reversible: record the settlement again if it was real.',
      apply: cardSettlementVoidedApplier,
      rule: rules.cardSettlementVoidedRule,
      permission: MONEY_PERMISSION.adjustCash,
      read: MONEY_PERMISSION.read,
      entityType: MONEY_ENTRY_ENTITY,
    },
    // Money moved for another module's record: who may is that record's own permission, and the
    // rule holds each to exactly its record.
    ...payoutOperations(
      'supplier_paid',
      MONEY_OP.supplierPaid,
      'Cancelled with its supplier payment by money.supplier_payment_voided.',
      {
        type: MONEY_OP.supplierPaymentVoided,
        reversal: 'Not reversible: pay the supplier again if the payment was real.',
      },
    ),
    ...payoutOperations(
      'gudang_paid',
      MONEY_OP.gudangPaid,
      'Cancelled with its Gudang payment by money.gudang_payment_voided.',
      {
        type: MONEY_OP.gudangPaymentVoided,
        reversal: 'Not reversible: pay the Gudang again if the payment was real.',
      },
    ),
    ...ownerPayoutOperations(
      'supplier_paid',
      MONEY_OP.ownerSupplierPaid,
      'Cancelled with its supplier payment by money.owner_supplier_payment_voided.',
      {
        type: MONEY_OP.ownerSupplierPaymentVoided,
        reversal: 'Not reversible: pay the supplier again if the payment was real.',
      },
    ),
    ...ownerPayoutOperations(
      'gudang_paid',
      MONEY_OP.ownerGudangPaid,
      'Cancelled with its Gudang payment by money.owner_gudang_payment_voided.',
      {
        type: MONEY_OP.ownerGudangPaymentVoided,
        reversal: 'Not reversible: pay the Gudang again if the payment was real.',
      },
    ),
    ...payoutOperations(
      'kasbon_granted',
      MONEY_OP.kasbonGranted,
      'Cancelled with its kasbon by money.kasbon_granted_voided.',
      {
        type: MONEY_OP.kasbonGrantedVoided,
        reversal: 'Not reversible: give the kasbon again if it was real.',
      },
    ),
    ...payoutOperations(
      'kasbon_settled',
      MONEY_OP.kasbonSettled,
      'Cancelled with its repayment by money.kasbon_settled_voided.',
      {
        type: MONEY_OP.kasbonSettledVoided,
        reversal: 'Not reversible: record the repayment again if it was real.',
      },
    ),
    ...payoutOperations(
      'salary_paid',
      MONEY_OP.salaryPaid,
      'Cancelled with its payout by money.salary_paid_voided.',
      {
        type: MONEY_OP.salaryPaidVoided,
        reversal: 'Not reversible: pay the month again if the payout was real.',
      },
    ),
    ...payoutOperations(
      'supplier_refunded',
      MONEY_OP.supplierRefunded,
      'Not reversible: money came back from the supplier. Pay them again if it was wrong.',
      null,
    ),
    ...ownerPayoutOperations(
      'supplier_refunded',
      MONEY_OP.ownerSupplierRefunded,
      'Not reversible: money came back from the supplier. Pay them again if it was wrong.',
      null,
    ),
  };
}
