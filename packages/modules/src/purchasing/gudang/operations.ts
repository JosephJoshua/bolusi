// Gudang payment op types. Store-scoped at the paying store, and held by the Gudang as well
// (`otherStore`); read only with "Tagihan supplier", as supplier payments are. The same command
// first records money's `money.gudang_paid` under the payment's id, and the payment requires it.
import { z } from 'zod';

import { entityUnit, type OperationDeclaration } from '@bolusi/core';
import { zUuidV7 } from '@bolusi/schemas';

import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  PURCHASING_GUDANG_PAYMENT_ENTITY,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
} from '../constants.js';
import { zPaymentSource } from '../payments/operations.js';
import type { PurchasingDatabase } from '../schema.js';
import { gudangPaidApplier, gudangPaymentVoidedApplier } from './applier.js';
import { gudangPaidRule, gudangPaymentVoidedRule } from './rules.js';

export const gudangPaidPayload = z
  .object({
    gudangId: zUuidV7,
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    source: zPaymentSource,
    reference: zOptionalPayloadText(MAX_PAYMENT_REFERENCE),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
  })
  .strict();

/** The cancel names the Gudang again, so the Gudang's devices hold it beside the payment. */
export const gudangPaymentVoidedPayload = z
  .object({ gudangId: zUuidV7, reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE) })
  .strict();

const P = PURCHASING_PERMISSION;
const gudangOf = (payload: unknown): string => (payload as { gudangId: string }).gudangId;

export const GUDANG_PAYMENT_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<PurchasingDatabase>>
> = {
  [PURCHASING_OP.gudangPaid]: {
    // What a closed store still owes a Gudang is paid by an owner at another one.
    anyStore: 'closed',
    schemaVersion: 1,
    unit: entityUnit('close'),
    payload: gudangPaidPayload,
    otherStore: gudangOf,
    reversal: 'Cancelled by purchasing.gudang_payment_voided.',
    apply: gudangPaidApplier,
    rule: gudangPaidRule,
    permission: P.paySuppliers,
    read: P.bills,
    entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
  },
  [PURCHASING_OP.gudangPaymentVoided]: {
    anyStore: 'closed',
    schemaVersion: 1,
    unit: entityUnit('close'),
    payload: gudangPaymentVoidedPayload,
    otherStore: gudangOf,
    reversal: 'Final: a payment cancelled by mistake is recorded again instead.',
    apply: gudangPaymentVoidedApplier,
    rule: gudangPaymentVoidedRule,
    permission: P.paySuppliers,
    read: P.bills,
    entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
  },
};
