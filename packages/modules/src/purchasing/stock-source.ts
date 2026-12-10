// Purchasing's say over parts coming into stock from a receipt. The inventory receive rule calls
// this on the device and on the server: a part comes in only as a receipt in this store lists it,
// in its quantity, recorded by the same person. Inventory refuses a second movement for it.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from '../inventory/schema.js';
import type { StockSourceTarget } from '../inventory/stock-source.js';
import { landedCostOf } from './bills/landed.js';
import { PURCHASING_PERMISSION, PURCHASING_RECEIPT_ENTITY } from './constants.js';
import { PURCHASING_REFUSALS } from './rules.js';
import type { PurchasingDatabase } from './schema.js';

const { refuse } = PURCHASING_REFUSALS;

export const purchaseReceiptSource: StockSourceTarget = {
  pricedBy: PURCHASING_PERMISSION.buy,
  // What the order's standing bills say the part cost, as a bill save would price the delivery.
  async systemCost({ db, tenantId, storeId, sourceId, movementId }) {
    const receipt = await (db as Kysely<PurchasingDatabase>)
      .selectFrom('purchasingReceipts')
      .select('orderId')
      .where('id', '=', sourceId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (receipt === undefined) return null;
    return landedCostOf(
      db as Kysely<InventoryDatabase & PurchasingDatabase>,
      { tenantId, storeId },
      receipt.orderId,
      movementId,
    );
  },
  async voidedBy({ db, tenantId, storeId, sourceId }) {
    const receipt = await (db as Kysely<PurchasingDatabase>)
      .selectFrom('purchasingReceipts')
      .select('voidedBy')
      .where('id', '=', sourceId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    return receipt?.voidedBy ?? null;
  },
  async check({ op, sourceId, itemId, qty, db }) {
    const row = await (db as Kysely<PurchasingDatabase>)
      .selectFrom('purchasingReceipts as r')
      .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
      .leftJoin('purchasingReceiptLines as l', (join) =>
        join.onRef('l.receiptId', '=', 'r.id').on('l.itemId', '=', itemId),
      )
      .select(['o.orderNumber', 'r.userId', 'l.qty'])
      .where('r.id', '=', sourceId)
      .where('r.tenantId', '=', op.tenantId)
      .where('r.storeId', '=', op.storeId ?? '')
      .executeTakeFirst();
    if (row === undefined) {
      throw refuse('orderNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: PURCHASING_RECEIPT_ENTITY, entityId: sourceId },
      });
    }
    if (row.qty === null || Number(row.qty) !== qty || row.userId !== op.userId) {
      throw refuse('receiptMismatch', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: 'not as the receipt lists it' },
      });
    }
    return { label: row.orderNumber };
  },
};

/**
 * The standing deliveries of a bill's order, in its store, whose parts still wait for a price: a
 * delivery counted in before its bill reached the server, priced once the bill does.
 */
export async function unpricedDeliveries(
  /** The judging side's projection. */
  db: Kysely<never>,
  tenantId: string,
  billId: string,
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  return (db as unknown as Kysely<PurchasingDatabase & InventoryDatabase>)
    .selectFrom('purchasingBills as b')
    .innerJoin('purchasingReceipts as r', (join) =>
      join
        .onRef('r.orderId', '=', 'b.orderId')
        .onRef('r.storeId', '=', 'b.storeId')
        .onRef('r.tenantId', '=', 'b.tenantId'),
    )
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'r.id')
        .onRef('m.storeId', '=', 'r.storeId')
        .onRef('m.tenantId', '=', 'r.tenantId')
        .on('m.useKind', '=', 'purchase_receipt')
        .on('m.kind', '=', 'received'),
    )
    .leftJoin('inventoryCosts as c', (join) =>
      join.onRef('c.movementId', '=', 'm.id').onRef('c.tenantId', '=', 'm.tenantId'),
    )
    .select(['m.storeId', 'm.id as movementId'])
    .where('b.id', '=', billId)
    .where('b.tenantId', '=', tenantId)
    .where('r.voidedAt', 'is', null)
    .where('c.movementId', 'is', null)
    .orderBy('m.id')
    .execute();
}
