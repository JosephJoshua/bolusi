// "Belanja datang lebih": deliveries that brought a part in above what was ordered, or never ordered
// (server sync/purchasing-conflicts.ts). The owner looks at each, sends the extra back from the order
// if it should go, and marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { PURCHASING_CONFLICT_KEY, PURCHASING_PERMISSION } from './constants.js';
import type { PurchasingModule } from './manifest.js';
import type { InventoryModule } from '../inventory/manifest.js';
import {
  cameOver,
  extraPieces,
  isUnordered,
  orderGoods,
  type OrderDetailRow,
  type ReceiptRow,
} from './queries.js';
import { overReturnDraft, type ReturnDraft } from './returns/return-form.js';

export interface OverDelivery {
  readonly conflictId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly supplierName: string;
  /** The delivery that tipped it over: when, by whom, and its note. */
  readonly receipt: ReceiptRow;
  /** The parts it brought above what was ordered, as they stand now. */
  readonly over: readonly OverLine[];
  /** The order was cancelled, so all it brought is extra. */
  readonly cancelled: boolean;
}

/** One part a delivery brought in over the order. */
export interface OverLine {
  readonly name: string;
  /** 0 when it was never ordered. */
  readonly ordered: number;
  /** What all the order's deliveries brought of it. */
  readonly received: number;
  /** This delivery's pieces among those over. */
  readonly extra: number;
  /** Those of `extra` that went back since, of a part never ordered; 0 for an ordered one. */
  readonly returned: number;
}

/**
 * What each flagged delivery of an order still leaves over, by delivery id: the pieces over (all it
 * brought, once the order was cancelled) counted from the newest delivery back, so a piece is
 * listed once. A voided delivery, or an ordered part whose extra went back, leaves nothing. A part
 * never ordered stays with what went back of it, so sending it out again hides it from nobody.
 */
export function overByDelivery(
  order: Pick<OrderDetailRow, 'status' | 'cancelledAt' | 'lines' | 'unordered' | 'receipts'>,
  flagged: ReadonlySet<string>,
): ReadonlyMap<string, readonly OverLine[]> {
  const standing = order.receipts
    .filter((receipt) => receipt.voidedAt === null)
    .sort((a, b) => b.at - a.at);
  const afterCancel = (receipt: ReceiptRow): boolean =>
    order.status === 'cancelled' && receipt.at >= (order.cancelledAt ?? Infinity);
  const out = new Map<string, OverLine[]>();
  for (const line of orderGoods(order)) {
    // After a cancel nothing more was ordered: what came since is over, less what went back.
    const since = standing
      .filter(afterCancel)
      .flatMap((receipt) => receipt.lines)
      .filter((one) => one.itemId === line.itemId)
      .reduce((sum, one) => sum + one.qty, 0);
    const returned = isUnordered(line) ? line.returned : 0;
    let gone = returned;
    let left = Math.max(extraPieces(line) + returned, since === 0 ? 0 : since - line.returned);
    for (const receipt of standing) {
      if (left <= 0) break;
      if (!flagged.has(receipt.id)) continue;
      const brought = receipt.lines
        .filter((one) => one.itemId === line.itemId)
        .reduce((sum, one) => sum + one.qty, 0);
      const extra = Math.min(left, brought);
      if (extra <= 0) continue;
      left -= extra;
      const back = Math.min(gone, extra);
      gone -= back;
      const { name, qty: ordered, received } = line;
      out.set(receipt.id, [
        ...(out.get(receipt.id) ?? []),
        { name, ordered, received, extra, returned: back },
      ]);
    }
  }
  return out;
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
      limit: CONFLICTS_PAGE_MAX,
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
  const overs = new Map(
    [...orders].flatMap(([orderId, order]) =>
      order === undefined ? [] : [[orderId, overByDelivery(order, new Set(byReceipt.keys()))]],
    ),
  );
  return receipts.flatMap(({ receiptId, orderId }) => {
    const conflictId = byReceipt.get(receiptId);
    const order = orders.get(orderId);
    const receipt = order?.receipts.find((row) => row.id === receiptId);
    const over = overs.get(orderId)?.get(receiptId);
    if (
      conflictId === undefined ||
      order === undefined ||
      receipt === undefined ||
      over === undefined
    ) {
      return [];
    }
    return [
      {
        conflictId,
        orderId,
        orderNumber: order.orderNumber,
        supplierName: order.supplierName,
        receipt,
        over,
        cancelled: order.status === 'cancelled',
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
  order: Pick<OrderDetailRow, 'id' | 'orderNumber' | 'supplierId' | 'lines' | 'unordered'>,
): Promise<ReturnDraft> {
  const over = orderGoods(order).filter((line) => cameOver([line]));
  const items = await Promise.all(
    over.map(async (line) => (await inventory.query('getItem', { itemId: line.itemId })).rows[0]),
  );
  return overReturnDraft(
    { ...order, lines: over },
    items.flatMap((item) => (item === undefined ? [] : [item])),
  );
}
