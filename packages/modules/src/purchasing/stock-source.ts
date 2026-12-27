// Purchasing's say over parts coming into stock from a receipt. The inventory receive rule calls
// this on the device and on the server: a part comes in only as a receipt in this store lists it,
// in its quantity, recorded by the same person. Inventory refuses a second movement for it.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from '../inventory/schema.js';
import type { StockSourceTarget } from '../inventory/stock-source.js';
import { landedCostOf } from './bills/landed.js';
import { PURCHASING_OP, PURCHASING_PERMISSION, PURCHASING_RECEIPT_ENTITY } from './constants.js';
import { voidCoversReturned } from './queries.js';
import { sentBackOf } from './returns/sent-back.js';
import { PURCHASING_REFUSALS } from './rules.js';
import type { PurchasingDatabase } from './schema.js';

const { refuse } = PURCHASING_REFUSALS;

export const purchaseReceiptSource: StockSourceTarget = {
  pricedBy: PURCHASING_PERMISSION.buy,
  // The bill is what the store owes: it replaces a price typed at receiving (owner decision 2026-12-10).
  systemCostWins: true,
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
  // Pieces of the order already sent back to the supplier left by that return: voiding the delivery
  // they came in would take them out of stock twice.
  async checkVoid({ db, tenantId, storeId, sourceId, itemId, qty }) {
    const purchasing = db as Kysely<PurchasingDatabase>;
    const receipt = await purchasing
      .selectFrom('purchasingReceipts')
      .select('orderId')
      .where('id', '=', sourceId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (receipt === undefined) return;
    const returned =
      (await sentBackOf(purchasing, tenantId, [receipt.orderId]))
        .get(receipt.orderId)
        ?.get(itemId) ?? 0;
    const came = await purchasing
      .selectFrom('purchasingReceiptLines as l')
      .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
      .select((eb) => eb.fn.sum<number | string>('l.qty').as('qty'))
      .where('r.tenantId', '=', tenantId)
      .where('r.orderId', '=', receipt.orderId)
      .where('l.itemId', '=', itemId)
      .where('r.voidedAt', 'is', null)
      .executeTakeFirst();
    const received = Number(came?.qty ?? 0);
    if (!voidCoversReturned([{ itemId, qty }], [{ itemId, received, returned }])) {
      throw refuse('receiptReturned', {
        code: 'VALIDATION_FAILED',
        details: { field: 'receiptId', issue: `${String(returned)} already returned` },
      });
    }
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

/** The part of the server's own log read here: what each accepted op of a bill said. */
interface BillLog {
  readonly operations: {
    readonly tenantId: string;
    readonly entityId: string;
    readonly type: string;
    readonly payload: { readonly orderId?: string | null };
  };
}

/**
 * The standing deliveries, in its store, of every order a bill is or was entered for: a delivery
 * counted in before its bill reached the server is priced once the bill does, one priced by hand is
 * repriced to the bill, and a bill voided or moved to another order leaves the order's other bills
 * to say the price.
 */
export async function billDeliveries(
  /** The server's records and log. */
  db: Kysely<never>,
  tenantId: string,
  billId: string,
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  const said = await (db as unknown as Kysely<BillLog>)
    .selectFrom('operations')
    .select('payload')
    .where('tenantId', '=', tenantId)
    .where('entityId', '=', billId)
    .where('type', 'in', [PURCHASING_OP.billRecorded, PURCHASING_OP.billEdited])
    .execute();
  const orderIds = [...new Set(said.flatMap(({ payload }) => payload.orderId ?? []))];
  if (orderIds.length === 0) return [];
  return (db as unknown as Kysely<PurchasingDatabase & InventoryDatabase>)
    .selectFrom('purchasingBills as b')
    .innerJoin('purchasingReceipts as r', (join) =>
      join.onRef('r.storeId', '=', 'b.storeId').onRef('r.tenantId', '=', 'b.tenantId'),
    )
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'r.id')
        .onRef('m.storeId', '=', 'r.storeId')
        .onRef('m.tenantId', '=', 'r.tenantId')
        .on('m.useKind', '=', 'purchase_receipt')
        .on('m.kind', '=', 'received'),
    )
    .select(['m.storeId', 'm.id as movementId'])
    .where('b.id', '=', billId)
    .where('b.tenantId', '=', tenantId)
    .where('r.orderId', 'in', orderIds)
    .where('r.voidedAt', 'is', null)
    .orderBy('m.id')
    .execute();
}
