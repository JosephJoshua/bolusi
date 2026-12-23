// What an order would do to the money expected (money/spend-check.ts), said on the order form and
// on Perlu dipesan before it is made.
import type { AheadSpendReq } from '@bolusi/schemas';

import type { SpendWarning } from '../money/spend-check.js';
import { useSpendWarning } from '../money/spend-warning.js';

import { usePurchasingRuntime } from './runtime.js';

/** Orders about to be made: each supplier's parts, in pieces. */
export function useOrderSpendWarning(
  orders: readonly {
    readonly supplierId: string;
    readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
  }[],
): SpendWarning | null {
  const asked: AheadSpendReq = {
    kind: 'order',
    orders: orders
      .filter((order) => order.lines.length > 0)
      .map((order) => ({
        supplierId: order.supplierId,
        lines: order.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
      })),
  };
  return useSpendWarning(
    usePurchasingRuntime().checkSpend,
    asked.orders.length === 0 ? null : asked,
  );
}

/** The one order a form holds; nothing until it has a supplier. */
export const draftOrders = (
  supplierId: string | null,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
) => (supplierId === null ? [] : [{ supplierId, lines }]);
