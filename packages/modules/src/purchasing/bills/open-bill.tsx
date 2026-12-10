// The bill form opened on an order, on the phone and the PC alike.
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import type { OrderDetailRow } from '../queries.js';
import type { PurchasingRuntime } from '../runtime.js';
import { billDraftFromOrder, type BillDraft } from './bill-form.js';

/**
 * The first bill of an order starts at the prices typed when its parts arrived, for whoever reads
 * costs. Once it has a bill, those costs carry its charges, so a later bill starts empty.
 */
export async function billDraftForOrder(
  rt: PurchasingRuntime,
  order: OrderDetailRow,
): Promise<BillDraft> {
  if (!rt.hasPermission(INVENTORY_PERMISSION.readCost)) return billDraftFromOrder(order);
  try {
    const billed = await rt.query('listBills', {
      filter: 'open',
      orderId: order.id,
      limit: 1,
      offset: 0,
    });
    if (billed.rows.length > 0) return billDraftFromOrder(order);
    return billDraftFromOrder(order, (await rt.query('orderCosts', { orderId: order.id })).rows);
  } catch {
    return billDraftFromOrder(order);
  }
}
