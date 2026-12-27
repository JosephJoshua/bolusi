// The supplier return op types, store-scoped. A return and its settlements carry parts and counts,
// read by whoever buys for the store; a credit note carries money, read only with "Tagihan
// supplier", as bills and payments are. The parts move in the same save as stock's own ops
// (`inventory.stock_returned` out, `inventory.stock_received` back in).
import { z } from 'zod';

import type { OperationDeclaration } from '@bolusi/core';
import { zUuidV7 } from '@bolusi/schemas';
import { entityUnit } from '@bolusi/core';

import { INVENTORY_PERMISSION, STOCK_PLACES } from '../../inventory/constants.js';
import { inStockUnit, payloadLines } from '../../inventory/rules.js';
import {
  MAX_LINE_NAME,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  MAX_RETURN_REASON,
  PURCHASING_CREDIT_ENTITY,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  PURCHASING_RETURN_ENTITY,
  PURCHASING_RETURN_SETTLEMENT_ENTITY,
  RETURN_ANSWERS,
  RETURN_OUTCOMES,
  RETURN_STOCK_SOURCE,
  bringsStock,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  returnAnswerVoidedApplier,
  returnSentApplier,
  returnSettledApplier,
  returnSettlementVoidedApplier,
  supplierCreditVoidedApplier,
  supplierCreditedApplier,
} from './applier.js';
import {
  returnAnswerVoidedRule,
  returnSentRule,
  returnSettledRule,
  returnSettlementVoidedRule,
  supplierCreditVoidedRule,
  supplierCreditedRule,
} from './rules.js';

/** `RT-K7Q-0001`: the recording device's code and its own counter. */
export const RETURN_NUMBER_PATTERN = /^RT-[0-9A-Z]{3}-\d{4,9}$/;

const zQty = z.number().int().min(1).max(MAX_LINE_QTY);

/** Each part once. */
function onceEach<T extends { readonly itemId: string }>(lines: readonly T[]): boolean {
  return new Set(lines.map((line) => line.itemId)).size === lines.length;
}

export const returnSentPayload = z
  .object({
    returnNumber: z.string().regex(RETURN_NUMBER_PATTERN),
    supplierId: zUuidV7,
    orderId: zUuidV7.nullable(),
    reason: z.string().trim().min(1).max(MAX_RETURN_REASON),
    lines: z
      .array(
        z
          .object({
            itemId: zUuidV7,
            name: z.string().trim().min(1).max(MAX_LINE_NAME),
            qty: zQty,
            place: z.enum(STOCK_PLACES),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine(onceEach, { message: 'a part twice' }),
  })
  .strict();

const returnSettledV1 = z
  .object({
    returnId: zUuidV7,
    outcome: z.enum(['replaced', 'refused', 'credited']),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: zQty }).strict())
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine(onceEach, { message: 'a part twice' }),
  })
  .strict();

/** `unbilled`: the supplier has them and no bill counts them, so nothing is owed or credited. */
const returnSettledV2 = returnSettledV1.extend({ outcome: z.enum(RETURN_ANSWERS) }).strict();

/** `cancelled`: the return was recorded by mistake, with why as its note. */
export const returnSettledPayload = returnSettledV1
  .extend({ outcome: z.enum(RETURN_OUTCOMES) })
  .strict();

export const supplierCreditedPayload = z
  .object({
    supplierId: zUuidV7,
    /** The bill it lowers; null to hold it as the supplier's credit. */
    billId: zUuidV7.nullable(),
    /** The return it is for; null for a credit note on its own. */
    returnId: zUuidV7.nullable(),
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    reference: zOptionalPayloadText(MAX_PAYMENT_REFERENCE),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
  })
  .strict();

/** Why a credit note or an answer entered wrong is undone, kept with it. */
export const creditVoidedPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_RETURN_REASON) })
  .strict();

/** `unbilled` undoes an answer that brought nothing in, so it stands without a stock change. */
export const returnAnswerVoidedPayload = creditVoidedPayload
  .extend({ unbilled: z.literal(true).optional() })
  .strict();

const P = PURCHASING_PERMISSION;

export const RETURN_OPERATIONS: Readonly<Record<string, OperationDeclaration<PurchasingDatabase>>> =
  {
    [PURCHASING_OP.returnSent]: {
      schemaVersion: 1,
      payload: returnSentPayload,
      reversal:
        'Closed by purchasing.return_settled: refused parts, or all of a cancelled one, come back.',
      apply: returnSentApplier,
      rule: returnSentRule,
      // Both who buy and who return read stock; the rule asks for one of the two.
      permission: INVENTORY_PERMISSION.read,
      read: P.buy,
      entityType: PURCHASING_RETURN_ENTITY,
    },
    [PURCHASING_OP.returnSettled]: {
      schemaVersion: 3,
      // Parts back in stock come with it, all of them; a credit or `unbilled` brings none.
      unit: inStockUnit((op) => {
        const { outcome } = op.payload as z.infer<typeof returnSettledPayload>;
        return bringsStock(outcome) ? RETURN_STOCK_SOURCE[outcome] : null;
      }, payloadLines),
      payload: returnSettledPayload,
      payloadByVersion: { 1: returnSettledV1, 2: returnSettledV2 },
      reversal:
        'Undone by purchasing.return_answer_voided, or with its voided credit note. A cancelled return is final: it is sent again as a new one.',
      apply: returnSettledApplier,
      rule: returnSettledRule,
      permission: INVENTORY_PERMISSION.returnParts,
      read: P.buy,
      entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
    },
    [PURCHASING_OP.supplierCredited]: {
      schemaVersion: 1,
      payload: supplierCreditedPayload,
      reversal: 'Final: a credit note entered wrong is balanced by the next bill or payment.',
      apply: supplierCreditedApplier,
      rule: supplierCreditedRule,
      // Credit lowers what the store owes: whoever records the store's bills.
      permission: P.bills,
      read: P.bills,
      entityType: PURCHASING_CREDIT_ENTITY,
    },
    // A credit note voided comes with its settlement (the two share an id), so neither stands
    // alone: the settlement first, read by whoever buys, then the credit, read with the bills.
    [PURCHASING_OP.returnSettlementVoided]: {
      schemaVersion: 1,
      unit: entityUnit('part'),
      payload: creditVoidedPayload,
      reversal: 'Final: the parts are out again and are settled anew with the right credit.',
      apply: returnSettlementVoidedApplier,
      rule: returnSettlementVoidedRule,
      permission: P.bills,
      read: P.buy,
      entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
    },
    [PURCHASING_OP.returnAnswerVoided]: {
      schemaVersion: 2,
      // Closes the parts taken back out of stock before it (inventory.receipt_reversed).
      unit: {
        role: 'close',
        key: (op) =>
          (op.payload as z.infer<typeof returnAnswerVoidedPayload>).unbilled === true
            ? null
            : op.entityId,
      },
      payload: returnAnswerVoidedPayload,
      payloadByVersion: { 1: creditVoidedPayload },
      reversal: 'Final: the parts are out again and get the right answer.',
      apply: returnAnswerVoidedApplier,
      rule: returnAnswerVoidedRule,
      // It takes parts out of stock, as voiding a delivery does.
      permission: INVENTORY_PERMISSION.voidReceipt,
      read: P.buy,
      entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
    },
    [PURCHASING_OP.supplierCreditVoided]: {
      schemaVersion: 1,
      unit: entityUnit('close'),
      payload: creditVoidedPayload,
      reversal: 'Final: the right credit is recorded with a new settlement.',
      apply: supplierCreditVoidedApplier,
      rule: supplierCreditVoidedRule,
      permission: P.bills,
      read: P.bills,
      entityType: PURCHASING_CREDIT_ENTITY,
    },
  };
