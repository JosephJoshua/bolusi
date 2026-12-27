// The supplier payment op types. Store-scoped, and read only with "Tagihan supplier": who the store
// paid, how much and from where is the owner's, so a store device holds none of it. The same command
// first records money's `money.supplier_paid` under the payment's id, so the account's book shows
// the money leaving, and the payment requires it.
import { z } from 'zod';

import { entityUnit, type OperationDeclaration } from '@bolusi/core';
import { zUuidV7 } from '@bolusi/schemas';

import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  OWNER_FUNDS,
  PURCHASING_OP,
  PURCHASING_PAYMENT_ENTITY,
  PURCHASING_PERMISSION,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { zOptionalPayloadText } from '../../shared/optional-text.js';
import { supplierPaidApplier, supplierPaymentVoidedApplier } from './applier.js';
import { supplierPaidRule, supplierPaymentVoidedRule } from './rules.js';

/** The drawer, a store bank account, or the owner's own money. */
export const zPaymentSource = z.union([
  z.literal('cash'),
  z.string().regex(/^account:[0-9a-f-]{36}$/),
  z.literal(OWNER_FUNDS),
]);

export const supplierPaidPayloadV2 = z
  .object({
    supplierId: zUuidV7,
    /** The bill it pays; null when paid ahead of any bill (it is then the supplier's credit). */
    billId: zUuidV7.nullable(),
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    source: zPaymentSource,
    reference: zOptionalPayloadText(MAX_PAYMENT_REFERENCE),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
  })
  .strict();

/** v3 says whether it was paid through "Bayar titip jual": such money names no bill. */
export const supplierPaidPayload = supplierPaidPayloadV2
  .extend({ consignment: z.boolean() })
  .strict()
  .refine((payment) => !payment.consignment || payment.billId === null, {
    message: 'money for Titip jual names no bill',
  });

export const supplierPaymentVoidedPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE) })
  .strict();

const P = PURCHASING_PERMISSION;

export const PAYMENT_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<PurchasingDatabase>>
> = {
  [PURCHASING_OP.supplierPaid]: {
    // What a closed store still owes is paid by an owner at another one.
    anyStore: 'closed',
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    // v3: says whether it pays Titip jual.
    schemaVersion: 3,
    unit: entityUnit('close'),
    payload: supplierPaidPayload,
    payloadByVersion: { 1: supplierPaidPayloadV2, 2: supplierPaidPayloadV2 },
    minPushVersion: 2,
    reversal: 'Cancelled by purchasing.supplier_payment_voided.',
    apply: supplierPaidApplier,
    rule: supplierPaidRule,
    permission: P.paySuppliers,
    read: P.bills,
    entityType: PURCHASING_PAYMENT_ENTITY,
  },
  [PURCHASING_OP.supplierPaymentVoided]: {
    anyStore: 'closed',
    // v2: follows its money, recorded first (rules.ts `requireMoney`), and stands only with it.
    schemaVersion: 2,
    unit: entityUnit('close'),
    payload: supplierPaymentVoidedPayload,
    payloadByVersion: { 1: supplierPaymentVoidedPayload },
    minPushVersion: 2,
    reversal: 'Final: a payment cancelled by mistake is recorded again instead.',
    apply: supplierPaymentVoidedApplier,
    rule: supplierPaymentVoidedRule,
    permission: P.paySuppliers,
    read: P.bills,
    entityType: PURCHASING_PAYMENT_ENTITY,
  },
};
