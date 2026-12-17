// The bill rules, run on the device before saving and on the server before accepting a push.
//
// - A bill names a supplier of this business and parts on its list. When it bills an order, that
//   order is this store's, placed (a draft has nothing to bill yet), and from the same supplier.
//   It may bill more or less than arrived: a nota can come before the parts, or bill only some.
//   The screens show the difference; nothing here refuses it.
// - A supplier's nota is on one standing bill only, compared whatever its case.
// - A void bill stays as history and is never edited or voided again.
// - A bill number is the recording device's own (shared/device-number.ts).
// - A nota owed from before Bolusi is a bill with no parts, recorded by the owners: it is voided
//   and recorded again, never edited, and only the owners void it.
import type { SignedOperation } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { PURCHASING_BILL_ENTITY, PURCHASING_ORDER_ENTITY } from '../constants.js';
import {
  PURCHASING_REFUSALS,
  alreadyRecorded,
  requireItems,
  requireOwnGoods,
  requireOrder,
  requireSupplier,
} from '../rules.js';
import { requireDeviceNumber } from '../../shared/device-number.js';
import { MONEY_PERMISSION } from '../../money/constants.js';
import type { BillDetails } from './applier.js';
import type { OpRule } from '@bolusi/core';
import type { PurchasingDatabase } from '../schema.js';
import type { InventoryDatabase } from '../../inventory/schema.js';

type Rule = OpRule<PurchasingDatabase>;
type Db = Parameters<Rule>[1]['db'];

const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

/** The bill, in the op's store, still standing. */
async function requireOpenBill(db: Db, op: SignedOperation) {
  const bill = await db
    .selectFrom('purchasingBills')
    .select(['id', 'status', 'billNumber'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (bill === undefined) {
    throw refuse('billNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_BILL_ENTITY, entityId: op.entityId },
    });
  }
  if (bill.status === 'void') {
    throw refuse('billVoid', {
      details: { entityType: PURCHASING_BILL_ENTITY, entityId: op.entityId },
      message: `bill ${bill.billNumber} is void`,
    });
  }
  return bill;
}

/**
 * A supplier's nota is billed once in a store: two owners entering it offline would pay it twice.
 * Compared whatever its case, among standing bills other than this one.
 */
/**
 * A nota is entered once per supplier while it stands. A debt from before Bolusi (`opening`) is
 * matched by the supplier's name too: two devices importing one sheet offline each add
 * the supplier, and the nota would otherwise be owed twice.
 */
async function requireNewNota(
  db: Db,
  op: SignedOperation,
  payload: Pick<BillDetails, 'supplierId' | 'supplierRef'>,
  opening = false,
): Promise<void> {
  if (payload.supplierRef === null) return;
  let suppliers = [payload.supplierId];
  if (opening) {
    const named = await db
      .selectFrom('purchasingSuppliers as same')
      .innerJoin('purchasingSuppliers as given', (join) =>
        join.onRef('given.tenantId', '=', 'same.tenantId'),
      )
      .select('same.id')
      .where('given.id', '=', payload.supplierId)
      .where('given.tenantId', '=', op.tenantId)
      .where(sql<string>`lower(trim(same.name))`, '=', sql<string>`lower(trim(given.name))`)
      .execute();
    suppliers = [...new Set([payload.supplierId, ...named.map((row) => row.id)])];
  }
  const same = await db
    .selectFrom('purchasingBills')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('supplierId', 'in', suppliers)
    .where('status', '=', 'open')
    .where('id', '!=', op.entityId)
    .where(sql<string>`lower(supplier_ref)`, '=', payload.supplierRef.toLowerCase())
    .executeTakeFirst();
  if (same !== undefined) {
    throw refuse('notaUsed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'supplierRef', issue: 'already recorded' },
    });
  }
}

/**
 * A line written in packs names a size the part is bought in: the part's own pack, the pack it was
 * ordered in on the billed order, or the one this bill already had for it. Any other size would
 * move what each piece cost while the bill's total still matched the nota.
 */
async function requirePacksKnown(db: Db, op: SignedOperation, payload: BillDetails): Promise<void> {
  const packed = payload.lines.filter((line) => line.pack !== undefined);
  if (packed.length === 0) return;
  const itemIds = packed.map((line) => line.itemId);
  const known = new Map<string, Set<number>>();
  const add = (itemId: string, size: number | string | null): void => {
    if (size === null || Number(size) < 2) return;
    known.set(itemId, (known.get(itemId) ?? new Set()).add(Number(size)));
  };
  const db2 = db as unknown as Kysely<PurchasingDatabase & InventoryDatabase>;
  for (const row of await db2
    .selectFrom('inventoryItems')
    .select(['id', 'packSize'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', itemIds)
    .execute()) {
    add(row.id, row.packSize);
  }
  if (payload.orderId !== null) {
    for (const row of await db2
      .selectFrom('purchasingOrderLines')
      .select(['itemId', 'packSize'])
      .where('tenantId', '=', op.tenantId)
      .where('orderId', '=', payload.orderId)
      .where('itemId', 'in', itemIds)
      .execute()) {
      add(row.itemId, row.packSize);
    }
  }
  for (const row of await db2
    .selectFrom('purchasingBillLines')
    .select(['itemId', 'packSize'])
    .where('tenantId', '=', op.tenantId)
    .where('billId', '=', op.entityId)
    .where('itemId', 'in', itemIds)
    .execute()) {
    add(row.itemId, row.packSize);
  }
  for (const line of packed) {
    if (!(known.get(line.itemId)?.has(line.pack!.size) ?? false)) {
      throw refuse('wrongPack', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', entityId: line.itemId, issue: `pack of ${line.pack!.size}` },
      });
    }
  }
}

/** A nota owed from before Bolusi: the only bill with no parts (a recorded bill has at least one). */
export async function isOpeningBill(db: Db, op: SignedOperation): Promise<boolean> {
  const line = await db
    .selectFrom('purchasingBillLines')
    .select('billId')
    .where('tenantId', '=', op.tenantId)
    .where('billId', '=', op.entityId)
    .executeTakeFirst();
  return line === undefined;
}

/**
 * No part the bill gains is a supplier's Titip jual: that is paid as it sells, never billed. Lines
 * the bill already had stay, so a bill from before the item became Titip jual can still be edited.
 */
async function requireOwnLines(db: Db, op: SignedOperation, payload: BillDetails): Promise<void> {
  const had = new Set(
    (
      await db
        .selectFrom('purchasingBillLines')
        .select('itemId')
        .where('tenantId', '=', op.tenantId)
        .where('billId', '=', op.entityId)
        .execute()
    ).map((line) => line.itemId),
  );
  await requireOwnGoods(
    db,
    op,
    payload.lines.map((line) => line.itemId).filter((itemId) => !had.has(itemId)),
  );
}

async function requireDetails(db: Db, op: SignedOperation): Promise<void> {
  const payload = payloadOf<BillDetails>(op);
  await requireSupplier(db, op, payload.supplierId);
  await requireNewNota(db, op, payload);
  await requireItems(
    db,
    op,
    payload.lines.map((line) => line.itemId),
  );
  await requireOwnLines(db, op, payload);
  await requirePacksKnown(db, op, payload);
  if (payload.orderId === null) return;
  const order = await requireOrder(db, op, payload.orderId);
  if (order.status === 'draft') {
    throw refuse('orderNotPlaced', {
      details: { entityType: PURCHASING_ORDER_ENTITY, entityId: payload.orderId },
      message: `order ${order.orderNumber} is still a draft`,
    });
  }
  const supplier = await db
    .selectFrom('purchasingOrders')
    .select('supplierId')
    .where('id', '=', payload.orderId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirstOrThrow();
  if (supplier.supplierId !== payload.supplierId) {
    throw refuse('orderOtherSupplier', {
      code: 'VALIDATION_FAILED',
      details: { field: 'orderId', issue: 'ordered from another supplier' },
    });
  }
}

async function requireNewBill(db: Db, op: SignedOperation): Promise<void> {
  const taken = await db
    .selectFrom('purchasingBills')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('billId');
}

async function requireBillNumber(db: Db, op: SignedOperation): Promise<void> {
  const { billNumber } = payloadOf<{ readonly billNumber: string }>(op);
  await requireDeviceNumber(db, op, {
    number: billNumber,
    prefix: 'TG-',
    table: 'purchasing_bills',
    column: 'bill_number',
    notThisDevice: () =>
      refuse('billNumberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'billNumber', issue: 'not minted by this device' },
        message: `bill number ${billNumber} does not belong to device ${op.deviceId}`,
      }),
    used: () =>
      refuse('billNumberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'billNumber', issue: 'already used' },
        message: `bill number ${billNumber} is already used by this device`,
      }),
  });
}

export const billRecordedRule: Rule = async (op, { db }) => {
  await requireNewBill(db, op);
  await requireDetails(db, op);
  await requireBillNumber(db, op);
};

export const openingBillRecordedRule: Rule = async (op, { db }) => {
  await requireNewBill(db, op);
  const payload = payloadOf<Pick<BillDetails, 'supplierId' | 'supplierRef'>>(op);
  await requireSupplier(db, op, payload.supplierId);
  await requireNewNota(db, op, payload, true);
  await requireBillNumber(db, op);
};

export const billEditedRule: Rule = async (op, { db }) => {
  await requireOpenBill(db, op);
  if (await isOpeningBill(db, op)) {
    throw refuse('openingBillFixed', {
      code: 'INVALID_TRANSITION',
      details: { entityType: PURCHASING_BILL_ENTITY, entityId: op.entityId },
    });
  }
  await requireDetails(db, op);
};

export const billVoidedRule: Rule = async (op, { db, holdsPermission }) => {
  await requireOpenBill(db, op);
  if (
    (await isOpeningBill(db, op)) &&
    !(await holdsPermission(op.userId, MONEY_PERMISSION.recordAccountMoney))
  ) {
    throw refuse('openingBillOwners', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.recordAccountMoney },
    });
  }
  // A debt from before Bolusi is cancelled only while nothing was paid on it: a payment another
  // device recorded meanwhile keeps it standing.
  if (await isOpeningBill(db, op)) {
    const paid = await db
      .selectFrom('purchasingPayments')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('billId', '=', op.entityId)
      .where('voidedAt', 'is', null)
      .executeTakeFirst();
    if (paid !== undefined) {
      throw refuse('openingBillPaid', {
        code: 'INVALID_TRANSITION',
        details: { entityType: PURCHASING_BILL_ENTITY, entityId: op.entityId },
      });
    }
  }
};
