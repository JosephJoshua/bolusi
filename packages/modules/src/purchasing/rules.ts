// The `purchasing` op rules, run by the device before saving and by the server before accepting a
// push (core module/op-rules.ts). Every read is constrained to the op's tenant, and orders to the
// op's store, so an op naming another business's supplier or another store's order finds nothing.
//
// - An order's lines change only while it is a draft; once Dipesan it is fixed, and only receiving
//   it or cancelling it changes it.
// - Only a placed order is received. A receipt a phone recorded before someone cancelled the order
//   (by phone time) still counts: the parts are on the shelf, so refusing it would leave the stock
//   wrong. Receiving more than was ordered is allowed (two phones offline, or the supplier sent
//   extra); the order then reads "Diterima lebih", and the server flags the delivery for the
//   owner in Perlu dicek (receiptMakesOrderOver). So is receiving a part of the business's list
//   that was never ordered: it is flagged too, and never counts toward what was ordered. An order
//   that came in full cannot be cancelled.
// - An order number is the drafting device's own (shared/device-number.ts).
import type { Kysely } from 'kysely';

import { defineRefusals, isUnheard, type OpRule } from '@bolusi/core';
import type { MediaRef, SignedOperation } from '@bolusi/schemas';

import { requireReversed, requireVoidReason } from '../inventory/rules.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { requireDeviceNumber } from '../shared/device-number.js';
import {
  PURCHASING_ORDER_ENTITY,
  PURCHASING_RECEIPT_ENTITY,
  PURCHASING_SUPPLIER_ENTITY,
  type OrderStatus,
} from './constants.js';
import { orderActions } from './order-form.js';
import { ownershipRefusal } from '../inventory/ownership-machine.js';
import { extraPieces, orderStage } from './queries.js';
import { sentBackOf } from './returns/sent-back.js';
import type { PurchasingDatabase } from './schema.js';

type Rule = OpRule<PurchasingDatabase>;
type Db = Parameters<Rule>[1]['db'];

/** Every reason a purchasing change is refused, each with copy at `purchasing.refusal.<reason>`. */
export const PURCHASING_REFUSALS = defineRefusals(
  'purchasing',
  [
    'alreadyRecorded',
    'supplierNotFound',
    'orderNotFound',
    'receiptNotFound',
    'receiptVoided',
    'receiptReturned',
    'itemNotFound',
    'notDraft',
    'notOrdered',
    'alreadyCancelled',
    'receiptMismatch',
    'nothingToCancel',
    'numberNotThisDevice',
    'numberUsed',
    'billNotFound',
    'billVoid',
    'orderOtherSupplier',
    'wrongPack',
    'orderNotPlaced',
    'billNumberNotThisDevice',
    'billNumberUsed',
    'notaUsed',
    // A nota owed from before Bolusi (bills/rules.ts).
    'openingBillFixed',
    'openingBillOwners',
    'openingBillPaid',
    'billOtherSupplier',
    'sourceNotUsable',
    'paymentNotFound',
    'paymentVoided',
    'drawerSettled',
    'moneyNotRecorded',
    // Money a supplier gave back (payments/refunds.ts).
    'aboveCredit',
    // Returns to suppliers (returns/rules.ts, returns/stock.ts).
    'returnNotFound',
    'returnMismatch',
    'returnNumberNotThisDevice',
    'returnNumberUsed',
    'returnOtherSupplier',
    'notOnReturn',
    'moreThanOut',
    'returnSettled',
    'returnAnswered',
    'cancelIncomplete',
    'returnCancelled',
    'creditNotAllowed',
    'creditMissing',
    'creditNotFound',
    'creditVoided',
    'creditRefunded',
    'settlementNotCredit',
    'answerNotFound',
    'answerUndone',
    'answerBackdated',
    'answerIsCredit',
    // Sending a return and noting how it travels (returns/rules.ts, claims/operations.ts).
    'returnSendNotAllowed',
    'returnShippingPaid',
    // Paying a Gudang (gudang/rules.ts).
    'notAGudang',
    // Titip jual (consignment/operations.ts).
    'consignmentMismatch',
    'consignedItem',
    'notConsignedHere',
  ] as const,
  // A draft names a part archived since it was written: the order itself stays valid. A supplier's
  // name is taken: two devices offline may still each add it. A payment's credit was given back: a
  // refund recorded offline meanwhile leaves the bills owing it again (payments/balances.ts).
  ['partArchived', 'supplierNameUsed', 'paymentRefunded'] as const,
);
const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

export function alreadyRecorded(field: string): Error {
  return refuse('alreadyRecorded', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'already exists' },
  });
}

export async function requireSupplier(
  db: Db,
  op: SignedOperation,
  supplierId: string,
): Promise<void> {
  const row = await db
    .selectFrom('purchasingSuppliers')
    .select('id')
    .where('id', '=', supplierId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (row === undefined) {
    throw refuse('supplierNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_SUPPLIER_ENTITY, entityId: supplierId },
    });
  }
}

/** Every part on the lines is on this business's list (archived ones too: the list is history). */
export async function requireItems(
  db: Db,
  op: SignedOperation,
  itemIds: readonly string[],
): Promise<void> {
  const found = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', itemIds)
    .execute();
  const known = new Set(found.map((row) => row.id));
  const missing = itemIds.find((id) => !known.has(id));
  if (missing !== undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: 'inventory_item', entityId: missing },
    });
  }
}

/**
 * Every part on the lines is the business's own to buy: a supplier's Titip jual is never ordered
 * or billed, it is left at the store and paid as it sells (consignment/).
 */
export async function requireOwnGoods(
  db: Db,
  op: SignedOperation,
  itemIds: readonly string[],
): Promise<void> {
  if (itemIds.length === 0) return;
  const items = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select(['id', 'consignmentSupplierId'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', itemIds)
    .execute();
  for (const item of items) {
    if (ownershipRefusal(item.consignmentSupplierId, { step: 'buy' }) === null) continue;
    throw refuse('consignedItem', {
      code: 'VALIDATION_FAILED',
      details: { entityType: 'inventory_item', entityId: item.id },
    });
  }
}

/** The order, in the op's store. */
export async function requireOrder(db: Db, op: SignedOperation, orderId: string) {
  const order = await db
    .selectFrom('purchasingOrders')
    .select(['id', 'status', 'orderNumber', 'orderedAt', 'cancelledAt'])
    .where('id', '=', orderId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (order === undefined) {
    throw refuse('orderNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: orderId },
    });
  }
  return { ...order, status: order.status as OrderStatus };
}

async function requireDraft(db: Db, op: SignedOperation) {
  const order = await requireOrder(db, op, op.entityId);
  if (order.status !== 'draft') {
    throw refuse('notDraft', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: op.entityId },
      message: `order ${order.orderNumber} is ${order.status}`,
    });
  }
  return order;
}

interface OrderDetails {
  readonly supplierId: string;
  readonly lines: readonly { readonly itemId: string }[];
}

async function requireDetails(db: Db, op: SignedOperation): Promise<void> {
  const payload = payloadOf<OrderDetails>(op);
  await requireSupplier(db, op, payload.supplierId);
  const itemIds = payload.lines.map((line) => line.itemId);
  await requireItems(db, op, itemIds);
  await requireOwnGoods(db, op, itemIds);
}

export const supplierAddedRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('purchasingSuppliers')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('supplierId');
};

export const supplierEditedRule: Rule = async (op, { db }) => {
  await requireSupplier(db, op, op.entityId);
};

export const orderDraftedRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('purchasingOrders')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('orderId');
  await requireDetails(db, op);
  // The number is printed on what goes to the supplier and labels the stock it brings: this
  // device's to mint offline, never another's, never twice.
  const { orderNumber } = payloadOf<{ readonly orderNumber: string }>(op);
  await requireDeviceNumber(db, op, {
    number: orderNumber,
    prefix: 'PO-',
    table: 'purchasing_orders',
    column: 'order_number',
    notThisDevice: () =>
      refuse('numberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'orderNumber', issue: 'not minted by this device' },
        message: `order number ${orderNumber} does not belong to device ${op.deviceId}`,
      }),
    used: () =>
      refuse('numberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'orderNumber', issue: 'already used' },
        message: `order number ${orderNumber} is already used by this device`,
      }),
  });
};

export const orderEditedRule: Rule = async (op, { db }) => {
  await requireDraft(db, op);
  await requireDetails(db, op);
};

export const orderPlacedRule: Rule = async (op, { db }) => {
  const order = await requireDraft(db, op);
  const { orderNumber } = payloadOf<{ readonly orderNumber?: string }>(op);
  if (orderNumber !== undefined && orderNumber !== order.orderNumber) {
    throw alreadyRecorded('orderId');
  }
};

/** A nota photo belongs to an order placed with the supplier and not cancelled. */
export const notaPhotographedRule: Rule = async (op, { db }) => {
  const order = await requireOrder(db, op, op.entityId);
  if (order.status !== 'ordered') {
    throw refuse('notOrdered', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: op.entityId },
      message: `order ${order.orderNumber} is ${order.status}`,
    });
  }
  // Saved again as it was, by whoever took it: a photo here is never another's, nor another picture.
  const { photo } = payloadOf<{ readonly photo: MediaRef }>(op);
  const kept = await db
    .selectFrom('purchasingNotaPhotos')
    .select(['addedBy', 'mediaSha256'])
    .where('mediaId', '=', photo.mediaId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (kept !== undefined && (kept.addedBy !== op.userId || kept.mediaSha256 !== photo.sha256)) {
    throw alreadyRecorded('photo');
  }
};

/** A supplier's words name parts of this business's list, for a supplier it keeps. */
export const supplierWordsKeptRule: Rule = async (op, { db }) => {
  const { words } = op.payload as { readonly words: readonly { readonly itemId: string }[] };
  await requireSupplier(db, op, op.entityId);
  await requireItems(
    db,
    op,
    words.map((word) => word.itemId),
  );
};

export const orderCancelledRule: Rule = async (op, { db }) => {
  const order = await requireOrder(db, op, op.entityId);
  if (order.status === 'cancelled') {
    throw refuse('alreadyCancelled', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: op.entityId },
    });
  }
  // Once every part came there is nothing to stop waiting for, and an order that came over keeps
  // saying so until the owner corrects the stock.
  // The same stage and actions the screens offer, so the device never offers a cancel refused here.
  if (
    order.status === 'ordered' &&
    !orderActions(orderStage(order.status, await linesArrived(db, op, order.id))).includes('cancel')
  ) {
    throw refuse('nothingToCancel', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: op.entityId },
      message: `order ${order.orderNumber} has arrived in full`,
    });
  }
};

/** Each line of the order with what has arrived of it. */
async function linesArrived(
  db: Db,
  op: SignedOperation,
  orderId: string,
): Promise<{ readonly qty: number; readonly received: number }[]> {
  const lines = await db
    .selectFrom('purchasingOrderLines')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('orderId', '=', orderId)
    .execute();
  const came = await db
    .selectFrom('purchasingReceiptLines as l')
    .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
    .select(['l.itemId', (eb) => eb.fn.sum<number>('l.qty').as('qty')])
    .where('r.tenantId', '=', op.tenantId)
    .where('r.orderId', '=', orderId)
    .where('r.voidedAt', 'is', null)
    .groupBy('l.itemId')
    .execute();
  const arrived = new Map(came.map((row) => [row.itemId, Number(row.qty)]));
  return lines.map((line) => ({ qty: line.qty, received: arrived.get(line.itemId) ?? 0 }));
}

export const orderReceivedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('purchasingReceipts')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('receiptId');
  const payload = payloadOf<{
    readonly orderId: string;
    readonly lines: readonly { readonly itemId: string }[];
  }>(op);
  const order = await requireOrder(db, op, payload.orderId);
  // Only an order that was placed. One cancelled meanwhile still takes a delivery a phone counted
  // in before it heard of the cancel: the parts are on the shelf, so they go into stock, and the
  // server flags it for the owner to send back or bill (receiptMakesOrderOver). A phone that knew
  // of the cancel is not offered receiving.
  const placed =
    order.status === 'ordered' ||
    (order.status === 'cancelled' &&
      order.orderedAt !== null &&
      op.timestamp >= Number(order.orderedAt));
  if (!placed) {
    throw refuse('notOrdered', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: payload.orderId },
      message: `order ${order.orderNumber} is ${order.status}`,
    });
  }
  const onOrder = new Set(
    (
      await db
        .selectFrom('purchasingOrderLines')
        .select('itemId')
        .where('orderId', '=', payload.orderId)
        .where('tenantId', '=', op.tenantId)
        .execute()
    ).map((row) => row.itemId),
  );
  // Goods the supplier sent that were never ordered are on the shelf too: they come in with the
  // delivery, and the server flags it for the owner (receiptMakesOrderOver).
  const unordered = payload.lines.map((line) => line.itemId).filter((id) => !onOrder.has(id));
  if (unordered.length === 0) return;
  await requireItems(db, op, unordered);
  // One made Titip jual while the phone was offline stands: refusing it would leave the ordered
  // parts of the delivery out of stock too, and the owner sees it flagged with the rest.
  const known: string[] = [];
  for (const itemId of unordered) if (!(await isUnheard(ctx, [itemId]))) known.push(itemId);
  await requireOwnGoods(db, op, known);
};

/**
 * An owner voids a delivery recorded by mistake, once, with why, after its parts were taken back out
 * of stock. The order then waits for them again.
 */
export const receiptVoidedRule: Rule = async (op, { db }) => {
  requireVoidReason(op);
  const receipt = await db
    .selectFrom('purchasingReceipts')
    .select(['voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (receipt === undefined) {
    throw refuse('receiptNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_RECEIPT_ENTITY, entityId: op.entityId },
    });
  }
  if (receipt.voidedAt !== null) {
    throw refuse('receiptVoided', {
      code: 'VALIDATION_FAILED',
      details: { field: 'receiptId', issue: 'already voided' },
    });
  }
  const lines = await db
    .selectFrom('purchasingReceiptLines')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('receiptId', '=', op.entityId)
    .execute();
  await requireReversed(
    db as unknown as Kysely<InventoryDatabase>,
    op,
    lines.map((line) => ({ itemId: line.itemId, qty: Number(line.qty) })),
  );
};

/**
 * Whether an accepted delivery brought a part the order never asked for, or one above what it asked
 * for, counting every delivery on the order so far. Read after the delivery is folded, so it counts itself; a
 * later delivery of other parts on an order already over does not flag it again.
 */
export async function receiptMakesOrderOver(db: Db, op: SignedOperation): Promise<boolean> {
  const payload = payloadOf<{
    readonly orderId: string;
    readonly lines: readonly { readonly itemId: string }[];
  }>(op);
  const brought = new Set(payload.lines.map((line) => line.itemId));
  // After a cancel nothing more was ordered, so all of it is extra.
  const order = await db
    .selectFrom('purchasingOrders')
    .select(['status', 'cancelledAt'])
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', payload.orderId)
    .executeTakeFirst();
  if (order?.status === 'cancelled' && op.timestamp >= Number(order.cancelledAt ?? Infinity)) {
    return true;
  }
  const ordered = await db
    .selectFrom('purchasingOrderLines')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('orderId', '=', payload.orderId)
    .execute();
  const asked = new Set(ordered.map((line) => line.itemId));
  if (payload.lines.some((line) => !asked.has(line.itemId))) return true;
  const came = await db
    .selectFrom('purchasingReceiptLines as l')
    .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
    .select(['l.itemId', (eb) => eb.fn.sum<number>('l.qty').as('qty')])
    .where('r.tenantId', '=', op.tenantId)
    .where('r.orderId', '=', payload.orderId)
    .where('r.voidedAt', 'is', null)
    .groupBy('l.itemId')
    .execute();
  const arrived = new Map(came.map((row) => [row.itemId, Number(row.qty)]));
  const back = (await sentBackOf(db, op.tenantId, [payload.orderId])).get(payload.orderId);
  return ordered.some(
    (line) =>
      brought.has(line.itemId) &&
      extraPieces({
        qty: Number(line.qty),
        received: arrived.get(line.itemId) ?? 0,
        returned: back?.get(line.itemId) ?? 0,
      }) > 0,
  );
}

/**
 * Whether accepted price `op` (`inventory.stock_costed`) replaced a different price on a supplier's
 * delivery: the server's own reprice to the bill over a price typed at receiving. Read after the op
 * is folded, so the price row is the op's own and keeps the price it replaced.
 */
export async function deliveryRepricedToBill(db: Db, op: SignedOperation): Promise<boolean> {
  const row = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryCosts as c')
    .innerJoin('inventoryMovements as m', (join) =>
      join.onRef('m.id', '=', 'c.movementId').onRef('m.tenantId', '=', 'c.tenantId'),
    )
    .select('c.replacedCost')
    .where('c.movementId', '=', op.entityId)
    .where('c.tenantId', '=', op.tenantId)
    .where('c.userId', '=', op.userId)
    .where('m.useKind', '=', 'purchase_receipt')
    .executeTakeFirst();
  return row !== undefined && row.replacedCost !== null;
}
