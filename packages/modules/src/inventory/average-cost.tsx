// The item's average cost per piece in this store, for a screen that weighs a price against it
// (sell prices under cost). Asked only for people who may see buy prices, else null.
import { INVENTORY_PERMISSION } from './constants.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

export function useAverageCost(itemId: string): number | null {
  const sees = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.readCost);
  const query = useInventoryQuery(
    async (rt) =>
      sees ? ((await rt.query('itemCost', { itemId })).rows[0]?.average ?? null) : null,
    `averageCost:${itemId}:${String(sees)}`,
  );
  return query.status === 'ready' ? query.data : null;
}
