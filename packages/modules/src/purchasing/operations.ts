// The `purchasing` op types. Suppliers are tenant-scoped (one list for the business); orders and
// receipts are store-scoped. Payloads are `.strict()` and carry nulls rather than absent keys.
//
// Quantities only: what a part cost travels in its own op type, read by owners alone, so a store
// phone sees an order arrive without ever holding what it cost. Suppliers, orders, receipts and the
// nota photos kept on an order are read by whoever receives deliveries: the person counting a box in
// holds its paper nota anyway. Writing the photos and the supplier's words stays with the buyers.
import { z } from 'zod';

import { entityUnit, type OperationDeclaration } from '@bolusi/core';
import { zMediaRef, zUuidV7 } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { inStockUnit, payloadLines } from '../inventory/rules.js';
import {
  notaPhotographedApplier,
  supplierWordsKeptApplier,
  orderCancelledApplier,
  orderDraftedApplier,
  orderEditedApplier,
  orderPlacedApplier,
  orderReceivedApplier,
  receiptVoidedApplier,
  supplierAddedApplier,
  supplierEditedApplier,
} from './applier.js';
import {
  MAX_LINE_NAME,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_NAME,
  MAX_SUPPLIER_PHONE,
  PURCHASING_OP,
  PURCHASING_ORDER_ENTITY,
  PURCHASING_PERMISSION,
  PURCHASING_RECEIPT_ENTITY,
  PURCHASING_SUPPLIER_ENTITY,
} from './constants.js';
import {
  notaPhotographedRule,
  supplierWordsKeptRule,
  orderCancelledRule,
  orderDraftedRule,
  orderEditedRule,
  orderPlacedRule,
  orderReceivedRule,
  receiptVoidedRule,
  supplierAddedRule,
  supplierEditedRule,
} from './rules.js';
import type { PurchasingDatabase } from './schema.js';
import { foldNota, MAX_NOTA_WORD } from './nota-match.js';
import { zItemPack } from '../inventory/item-pack.js';
import { zOptionalPayloadText } from '../shared/optional-text.js';

const zQty = z.number().int().min(1).max(MAX_LINE_QTY);

/** `PO-K7Q-0001`: the drafting device's code and its own counter. */
export const ORDER_NUMBER_PATTERN = /^PO-[0-9A-Z]{3}-\d{4,9}$/;

export const supplierDetailsPayload = z
  .object({
    name: z.string().trim().min(1).max(MAX_SUPPLIER_NAME),
    phone: zOptionalPayloadText(MAX_SUPPLIER_PHONE),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
  })
  .strict();

export const supplierEditedPayload = supplierDetailsPayload
  .extend({ archived: z.boolean() })
  .strict();

/** Each part once: a second line for the same part is the same order twice. */
const zOrderLines = z
  .array(
    z
      .object({
        itemId: zUuidV7,
        name: z.string().trim().min(1).max(MAX_LINE_NAME),
        /** Always pieces. */
        qty: zQty,
        /** Ordered in this pack ("Satuan beli"): `qty` is a whole number of them. Absent = pieces. */
        inPack: zItemPack.optional(),
      })
      .strict()
      .refine((line) => line.inPack === undefined || line.qty % line.inPack.size === 0, {
        message: 'not whole packs',
      }),
  )
  .min(1)
  .max(MAX_ORDER_LINES)
  .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
    message: 'a part twice',
  });

export const orderDetailsPayload = z
  .object({
    supplierId: zUuidV7,
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    lines: zOrderLines,
  })
  .strict();

export const orderDraftedPayload = orderDetailsPayload
  .extend({ orderNumber: z.string().regex(ORDER_NUMBER_PATTERN) })
  .strict();

/**
 * Placing a draft. An order written and placed at once names its number: the same draft kept on
 * another device first is a different order's words, and this placing is not for those.
 */
export const orderPlacedPayload = z
  .object({ orderNumber: z.string().regex(ORDER_NUMBER_PATTERN).optional() })
  .strict();

export const orderCancelledPayload = z
  .object({ reason: zOptionalPayloadText(MAX_PURCHASING_NOTE) })
  .strict();

export const orderReceivedPayload = z
  .object({
    orderId: zUuidV7,
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: zQty }).strict())
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'a part twice',
      }),
  })
  .strict();

export const receiptVoidedPayload = z
  .object({ reason: zOptionalPayloadText(MAX_PURCHASING_NOTE) })
  .strict();

export const notaPhotographedPayload = z.object({ photo: zMediaRef }).strict();

/** Each nota line, folded by `foldNota`, and the part a person received it as. */
export const supplierWordsKeptPayload = z
  .object({
    words: z
      .array(
        z
          .object({
            word: z
              .string()
              .min(1)
              .max(MAX_NOTA_WORD)
              .refine((word) => word === foldNota(word), 'not folded'),
            itemId: z.string().min(1),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine((words) => new Set(words.map((w) => w.word)).size === words.length, 'a word twice'),
  })
  .strict();

const P = PURCHASING_PERMISSION;
// Suppliers and orders reach whoever receives deliveries too (a Kasir counting one in), never the
// stored prices: those travel as inventory costs, read with `inventory.read_cost`. One read per
// entity type, since a person store holds or leaves a table whole (core sync/person-store.ts).
const I = INVENTORY_PERMISSION;

export const PURCHASING_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<PurchasingDatabase>>
> = {
  [PURCHASING_OP.supplierAdded]: {
    schemaVersion: 1,
    payload: supplierDetailsPayload,
    scope: 'tenant',
    reversal: 'Taken off the list by purchasing.supplier_edited with archived = true.',
    apply: supplierAddedApplier,
    rule: supplierAddedRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_SUPPLIER_ENTITY,
  },
  [PURCHASING_OP.supplierEdited]: {
    schemaVersion: 1,
    payload: supplierEditedPayload,
    scope: 'tenant',
    reversal: 'Reversed by another purchasing.supplier_edited with the previous details.',
    apply: supplierEditedApplier,
    rule: supplierEditedRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_SUPPLIER_ENTITY,
    conflict: { key: 'purchasing_supplier.details', severity: 'minor' },
  },
  [PURCHASING_OP.orderDrafted]: {
    schemaVersion: 1,
    payload: orderDraftedPayload,
    reversal: 'Withdrawn by purchasing.order_cancelled.',
    apply: orderDraftedApplier,
    rule: orderDraftedRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_ORDER_ENTITY,
  },
  [PURCHASING_OP.orderEdited]: {
    schemaVersion: 1,
    payload: orderDetailsPayload,
    reversal: 'Reversed by another purchasing.order_edited with the previous lines.',
    apply: orderEditedApplier,
    rule: orderEditedRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_ORDER_ENTITY,
    conflict: { key: 'purchasing_order.details', severity: 'minor' },
  },
  [PURCHASING_OP.orderPlaced]: {
    schemaVersion: 1,
    payload: orderPlacedPayload,
    reversal: 'Withdrawn by purchasing.order_cancelled; a placed order is not a draft again.',
    apply: orderPlacedApplier,
    rule: orderPlacedRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_ORDER_ENTITY,
  },
  [PURCHASING_OP.orderCancelled]: {
    schemaVersion: 1,
    payload: orderCancelledPayload,
    reversal: 'Final: a new order is drafted instead. What already arrived stays received.',
    apply: orderCancelledApplier,
    rule: orderCancelledRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_ORDER_ENTITY,
  },
  [PURCHASING_OP.orderReceived]: {
    schemaVersion: 1,
    // Closes its parts coming into stock (inventory.stock_received), and stands only with each line.
    unit: inStockUnit('purchase_receipt', payloadLines),
    payload: orderReceivedPayload,
    reversal: 'Corrected by a stock count, or later by a return to the supplier.',
    apply: orderReceivedApplier,
    rule: orderReceivedRule,
    permission: I.receive,
    read: I.receive,
    entityType: PURCHASING_RECEIPT_ENTITY,
  },
  [PURCHASING_OP.receiptVoided]: {
    schemaVersion: 1,
    // Closes the parts taken back out of stock before it (inventory.receipt_reversed).
    unit: entityUnit('close'),
    payload: receiptVoidedPayload,
    reversal: 'Final: the parts are received again as a new delivery when they really come.',
    apply: receiptVoidedApplier,
    rule: receiptVoidedRule,
    permission: I.voidReceipt,
    read: I.receive,
    entityType: PURCHASING_RECEIPT_ENTITY,
  },
  [PURCHASING_OP.notaPhotographed]: {
    schemaVersion: 1,
    payload: notaPhotographedPayload,
    reversal: 'Not reversible: a nota photo is evidence and is never removed.',
    apply: notaPhotographedApplier,
    rule: notaPhotographedRule,
    permission: P.buy,
    read: I.receive,
    // It prints what each part cost.
    mediaRead: P.buy,
    entityType: PURCHASING_ORDER_ENTITY,
  },
  [PURCHASING_OP.supplierWordsKept]: {
    schemaVersion: 1,
    payload: supplierWordsKeptPayload,
    scope: 'tenant',
    reversal: 'Replaced by the next receipt that takes the same words as another part.',
    apply: supplierWordsKeptApplier,
    rule: supplierWordsKeptRule,
    permission: P.buy,
    read: I.receive,
    entityType: PURCHASING_SUPPLIER_ENTITY,
  },
};
