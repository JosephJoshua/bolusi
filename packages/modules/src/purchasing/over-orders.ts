// "Belanja datang lebih": deliveries that brought a part of an order in above what was ordered
// (server sync/purchasing-conflicts.ts). The owner looks at each, sends the extra back from the order
// if it should go, and marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { PURCHASING_CONFLICT_KEY, PURCHASING_PERMISSION } from './constants.js';
import type { PurchasingModule } from './manifest.js';
import type { InventoryModule } from '../inventory/manifest.js';
import type { OrderDetailRow, OrderLineRow, ReceiptRow } from './queries.js';
import { overReturnDraft, type ReturnDraft } from './returns/return-form.js';

/** The flags read at once; more than any store has waiting. */
const OVER_FLAGS_MAX = 200;

export interface OverDelivery {
  readonly conflictId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly supplierName: string;
  /** The delivery that tipped it over: when, by whom, and its note. */
  readonly receipt: ReceiptRow;
  /** The order's lines that came in above what was ordered, as they stand now. */
  readonly over: readonly OrderLineRow[];
}

/**
 * The flagged deliveries still to be checked, but for one this person received, which someone else
 * checks. Null for someone who cannot check them or does not buy: their Perlu dicek leaves it out.
 */
export async function readOverDeliveries(
  purchasing: ModulePort<PurchasingModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly OverDelivery[] | null> {
  if (
    purchasing === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !purchasing.hasPermission(PURCHASING_PERMISSION.buy)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: PURCHASING_CONFLICT_KEY.orderOver,
      status: 'surfaced',
      limit: OVER_FLAGS_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byReceipt = new Map(flagged.map((row) => [row.entityId, row.id]));
  const receipts = (await purchasing.query('receiptOrders', { receiptIds: [...byReceipt.keys()] }))
    .rows;
  const orders = new Map(
    await Promise.all(
      [...new Set(receipts.map((row) => row.orderId))].map(
        async (orderId) =>
          [orderId, (await purchasing.query('getOrder', { orderId })).rows[0]] as const,
      ),
    ),
  );
  return receipts.flatMap(({ receiptId, orderId }) => {
    const conflictId = byReceipt.get(receiptId);
    const order = orders.get(orderId);
    const receipt = order?.receipts.find((row) => row.id === receiptId);
    if (conflictId === undefined || order === undefined || receipt === undefined) return [];
    return [
      {
        conflictId,
        orderId,
        orderNumber: order.orderNumber,
        supplierName: order.supplierName,
        receipt,
        over: order.lines.filter((line) => line.received > line.qty),
      },
    ];
  });
}

/**
 * A return of what came in over an order, ready to send: its supplier and each extra part from
 * good stock, as much as this store still holds of it.
 */
export async function overReturnFor(
  inventory: ModulePort<InventoryModule>,
  order: Pick<OrderDetailRow, 'id' | 'orderNumber' | 'supplierId' | 'lines'>,
): Promise<ReturnDraft> {
  const over = order.lines.filter((line) => line.received > line.qty);
  const items = await Promise.all(
    over.map(async (line) => (await inventory.query('getItem', { itemId: line.itemId })).rows[0]),
  );
  return overReturnDraft(
    order,
    items.flatMap((item) => (item === undefined ? [] : [item])),
  );
}
