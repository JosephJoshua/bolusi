// Asking once about a typed buy price that stands far from the item's last one: the first save says
// which, a second saves it. Shared by every form a buy price is typed on, on the phone and the PC;
// each only shows `message` and the note by the field. Silent for who may not see buy prices.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { INVENTORY_PERMISSION } from './constants.js';
import { ti } from './i18n.js';
import { costFar } from './odd-cost.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

export interface TypedCost {
  readonly itemId: string;
  readonly name: string;
  readonly unitCost: number | null;
}

export interface OddCostCheck {
  /** Said by a price far from the last one ("Harga terakhir Rp 45.000"); null when it is near. */
  readonly noteOf: (itemId: string) => string | null;
  /** What the first save asks; null before it, and once a price changed. */
  readonly message: string | null;
  /** Whether the prices may be saved now: near the last ones, or asked about already. */
  readonly passes: () => boolean;
}

export function useOddCostCheck(
  typed: readonly TypedCost[],
  /** The delivered part being priced, when it is one already recorded. */
  beforeMovementId: string | null = null,
): OddCostCheck {
  const sees = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.readCost);
  const itemIds = [...new Set(typed.map((line) => line.itemId))].sort();
  const query = useInventoryQuery(
    async (rt) =>
      sees && itemIds.length > 0
        ? (await rt.query('lastCosts', { itemIds, beforeMovementId })).rows
        : [],
    `lastCosts:${String(sees)}:${beforeMovementId ?? ''}:${itemIds.join(',')}`,
  );
  const last = new Map(
    query.status === 'ready' ? query.data.map((row) => [row.itemId, row.unitCost]) : [],
  );
  const odd = typed.flatMap((line) => {
    const before = last.get(line.itemId);
    return line.unitCost === null || before === undefined || !costFar(line.unitCost, before)
      ? []
      : [{ ...line, before }];
  });
  // The prices asked about, as they stood: a change to any asks again.
  const key = odd.map((line) => `${line.itemId}:${String(line.unitCost)}`).join(',');
  const [asked, setAsked] = useState<string | null>(null);
  const [first] = odd;
  return {
    noteOf: (itemId) => {
      const line = odd.find((one) => one.itemId === itemId);
      return line === undefined
        ? null
        : ti('inventory.cost.oddLast', { last: formatMoney(line.before) });
    },
    message:
      first === undefined || asked !== key
        ? null
        : odd.length === 1
          ? ti('inventory.cost.oddAsk', { name: first.name, last: formatMoney(first.before) })
          : ti('inventory.cost.oddAskMany', { count: odd.length, name: first.name }),
    passes: () => {
      if (first === undefined || asked === key) return true;
      setAsked(key);
      return false;
    },
  };
}
