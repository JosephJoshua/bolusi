// The bill op types. Store-scoped, and read only with "Tagihan supplier": a bill carries what parts
// cost to buy, so a store device holds orders and deliveries without their bills.
import { z } from 'zod';

import type { OperationDeclaration } from '@bolusi/core';
import { zUuidV7 } from '@bolusi/schemas';

import {
  MAX_BILL_CHARGES,
  MAX_LINE_NAME,
  MAX_LINE_PIECES,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_REF,
  MAX_UNIT_PRICE,
  PURCHASING_BILL_ENTITY,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { zItemPack } from '../../inventory/item-pack.js';
import { zOptionalPayloadText } from '../../shared/optional-text.js';
import { MONEY_PERMISSION } from '../../money/constants.js';
import {
  billEditedApplier,
  billRecordedApplier,
  billVoidedApplier,
  openingBillRecordedApplier,
} from './applier.js';
import {
  billEditedRule,
  billRecordedRule,
  billVoidedRule,
  openingBillRecordedRule,
} from './rules.js';

/** `TG-K7Q-0001`: the recording device's code and its own counter. */
export const BILL_NUMBER_PATTERN = /^TG-[0-9A-Z]{3}-\d{4,9}$/;

/**
 * A day, as ms epoch at the start of that day where it was recorded: a nota dated 2020 to 2099,
 * due up to a year later. A day either side spans every time zone; enough to catch a mistyped year.
 */
export const zBillDay = z
  .number()
  .int()
  .min(Date.UTC(2019, 11, 31))
  .max(Date.UTC(2101, 0, 2));

const zBillLine = z.object({
  itemId: zUuidV7,
  name: z.string().trim().min(1).max(MAX_LINE_NAME),
  /** In packs when `pack` is set, else in pieces. */
  qty: z.number().int().min(1).max(MAX_LINE_QTY),
  /** Whole rupiah for one of `qty`: a piece, or a pack. */
  unitPrice: z.number().int().min(0).max(MAX_UNIT_PRICE),
});

/** Each part once: the same part twice is one line with both counts. */
const billLines = <T extends z.ZodTypeAny>(line: T) =>
  z
    .array(line)
    .min(1)
    .max(MAX_ORDER_LINES)
    .refine(
      (lines) =>
        new Set(lines.map((one) => (one as { itemId: string }).itemId)).size === lines.length,
      { message: 'a part twice' },
    );

const zBillLines = billLines(
  zBillLine
    .extend({
      /** The pack the line was written in ("Satuan beli"), as it was then; absent = pieces. */
      pack: zItemPack.optional(),
    })
    .strict()
    .refine((line) => line.qty * (line.pack?.size ?? 1) <= MAX_LINE_PIECES, {
      message: 'too many pieces',
    }),
);

const billFields = {
  supplierId: zUuidV7,
  orderId: zUuidV7.nullable(),
  supplierRef: zOptionalPayloadText(MAX_SUPPLIER_REF),
  billedOn: zBillDay,
  dueOn: zBillDay.nullable(),
  charges: z.number().int().min(0).max(MAX_BILL_CHARGES),
  note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
};

/** A discount taken off the whole nota ("Diskon nota"), whole rupiah: never more than its parts. */
const zBillDiscount = z.number().int().min(0).max(MAX_BILL_CHARGES);

/** The discount comes off the parts: it cannot take more than they come to. */
const discountWithinParts = (bill: {
  discount: number;
  lines: readonly { qty: number; unitPrice: number }[];
}): boolean =>
  bill.discount <= bill.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
const discountIssue = { message: 'discount above the parts', path: ['discount'] };

const billDetails = z
  .object({ ...billFields, discount: zBillDiscount, lines: zBillLines })
  .strict();

/** Before the nota's discount. */
const billDetailsV2 = z.object({ ...billFields, lines: zBillLines }).strict();

/** Before packs: every line in pieces. */
const billDetailsV1 = z.object({ ...billFields, lines: billLines(zBillLine.strict()) }).strict();

/** "Tempo" runs from the nota's date: never before it. */
const dueAfterBilled = (bill: { billedOn: number; dueOn: number | null }): boolean =>
  bill.dueOn === null || bill.dueOn >= bill.billedOn;
const dueIssue = { message: 'due before the bill date', path: ['dueOn'] };

export const billDetailsPayload = billDetails
  .refine(dueAfterBilled, dueIssue)
  .refine(discountWithinParts, discountIssue);

export const billRecordedPayload = billDetails
  .extend({ billNumber: z.string().regex(BILL_NUMBER_PATTERN) })
  .strict()
  .refine(dueAfterBilled, dueIssue)
  .refine(discountWithinParts, discountIssue);

const billDetailsPayloadV2 = billDetailsV2.refine(dueAfterBilled, dueIssue);
const billRecordedPayloadV2 = billDetailsV2
  .extend({ billNumber: z.string().regex(BILL_NUMBER_PATTERN) })
  .strict()
  .refine(dueAfterBilled, dueIssue);

const billDetailsPayloadV1 = billDetailsV1.refine(dueAfterBilled, dueIssue);
const billRecordedPayloadV1 = billDetailsV1
  .extend({ billNumber: z.string().regex(BILL_NUMBER_PATTERN) })
  .strict()
  .refine(dueAfterBilled, dueIssue);

/**
 * A supplier's nota still owed when the store started on Bolusi: what is left to pay on it, and
 * when it falls due. Its parts are already in the store's stock (the opening count), so it has none.
 */
export const openingBillRecordedPayload = z
  .object({
    supplierId: zUuidV7,
    supplierRef: zOptionalPayloadText(MAX_SUPPLIER_REF),
    billedOn: zBillDay,
    dueOn: zBillDay.nullable(),
    amount: z.number().int().min(1).max(MAX_BILL_CHARGES),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    billNumber: z.string().regex(BILL_NUMBER_PATTERN),
  })
  .strict()
  .refine(dueAfterBilled, dueIssue);

export const billVoidedPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE) })
  .strict();

const P = PURCHASING_PERMISSION;

export const BILL_OPERATIONS: Readonly<Record<string, OperationDeclaration<PurchasingDatabase>>> = {
  // v2 lines may be written in packs, and v3 carries the nota's discount: an app from before would
  // read a pack as a piece, or owe the supplier the discount, so it must update before it reads or
  // writes a bill.
  [PURCHASING_OP.billRecorded]: {
    schemaVersion: 3,
    payload: billRecordedPayload,
    payloadByVersion: { 1: billRecordedPayloadV1, 2: billRecordedPayloadV2 },
    minPushVersion: 3,
    reversal: 'Withdrawn by purchasing.bill_voided.',
    apply: billRecordedApplier,
    rule: billRecordedRule,
    permission: P.bills,
    read: P.bills,
    entityType: PURCHASING_BILL_ENTITY,
  },
  [PURCHASING_OP.billEdited]: {
    schemaVersion: 3,
    payload: billDetailsPayload,
    payloadByVersion: { 1: billDetailsPayloadV1, 2: billDetailsPayloadV2 },
    minPushVersion: 3,
    reversal: 'Reversed by another purchasing.bill_edited with the previous details.',
    apply: billEditedApplier,
    rule: billEditedRule,
    permission: P.bills,
    read: P.bills,
    entityType: PURCHASING_BILL_ENTITY,
    conflict: { key: 'purchasing_bill.details', severity: 'minor' },
  },
  [PURCHASING_OP.openingBillRecorded]: {
    schemaVersion: 1,
    payload: openingBillRecordedPayload,
    reversal: 'Withdrawn by purchasing.bill_voided.',
    apply: openingBillRecordedApplier,
    rule: openingBillRecordedRule,
    // Only the owners say what was owed before Bolusi, as they do a bank's starting balance.
    permission: MONEY_PERMISSION.recordAccountMoney,
    read: P.bills,
    entityType: PURCHASING_BILL_ENTITY,
  },
  [PURCHASING_OP.billVoided]: {
    schemaVersion: 1,
    payload: billVoidedPayload,
    reversal: 'Final: a bill entered by mistake is recorded again instead.',
    apply: billVoidedApplier,
    rule: billVoidedRule,
    permission: P.bills,
    read: P.bills,
    entityType: PURCHASING_BILL_ENTITY,
  },
};
