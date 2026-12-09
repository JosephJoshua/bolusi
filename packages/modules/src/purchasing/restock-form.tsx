// "Pesan dari Hampir habis" on the phone and the PC: the parts running low in this store, each at what
// brings it back to its minimum less what suppliers are already sending, grouped by the supplier it
// was last ordered from. Saving makes one order draft per supplier, to check and send from Belanja;
// parts no supplier was ever asked for are listed apart, to add to an order by hand. The screens only
// draw it.
import { joinFactsWhole } from '@bolusi/i18n';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { useInventoryRuntime, type InventoryRuntime } from '../inventory/runtime.js';
import { lowStockLines } from '../inventory/transfers/request-forms.js';
import { MAX_ORDER_LINES } from './constants.js';
import { tp } from './i18n.js';
import { usePurchasingQuery, usePurchasingRuntime, type PurchasingRuntime } from './runtime.js';

export interface RestockLine {
  readonly itemId: string;
  readonly name: string;
  /** To order. */
  readonly qty: number;
  /** On the shelf here now. */
  readonly onHand: number;
  /** Already ordered and still to arrive, or on a draft. */
  readonly coming: number;
}

/** Under a part's name: its stock, and what is already ordered when some is ("Stok 1 · 2 sudah dipesan"). */
export function restockCaption(line: RestockLine): string {
  const stock = tp('purchasing.restock.stock', { count: line.onHand });
  return line.coming > 0
    ? joinFactsWhole([stock, tp('purchasing.restock.coming', { count: line.coming })])
    : stock;
}

export interface RestockGroup {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly lines: readonly RestockLine[];
}

export interface RestockPlan {
  readonly groups: readonly RestockGroup[];
  /** Running low, but never ordered from a supplier still on the list. */
  readonly unknown: readonly RestockLine[];
}

/** The plan, read through the parts list and this store's orders. */
export function useRestockPlan(reload: number): QueryState<RestockPlan> {
  const inventory = useInventoryRuntime();
  return usePurchasingQuery(
    (purchasing) => restockPlan(inventory, purchasing),
    `restock:${String(reload)}`,
  );
}

async function restockPlan(
  inventory: InventoryRuntime,
  purchasing: PurchasingRuntime,
): Promise<RestockPlan> {
  const low = await lowStockLines(inventory, new Set(), 200);
  const parts = (
    await purchasing.query('restockParts', { itemIds: low.map((line) => line.itemId) })
  ).rows;
  const byItem = new Map(parts.map((part) => [part.itemId, part]));
  const groups = new Map<string, { supplierName: string; lines: RestockLine[] }>();
  const unknown: RestockLine[] = [];
  for (const line of low) {
    const part = byItem.get(line.itemId);
    const coming = part?.coming ?? 0;
    const qty = line.qty - coming;
    if (qty <= 0) continue;
    const restock = { itemId: line.itemId, name: line.name, qty, onHand: line.onHand, coming };
    if (part?.supplierId == null || part.supplierName === null) {
      unknown.push(restock);
      continue;
    }
    const group = groups.get(part.supplierId) ?? { supplierName: part.supplierName, lines: [] };
    if (group.lines.length < MAX_ORDER_LINES) group.lines.push(restock);
    groups.set(part.supplierId, group);
  }
  return {
    groups: [...groups.entries()]
      .map(([supplierId, group]) => ({ supplierId, ...group }))
      .sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    unknown,
  };
}

/** Makes one order draft per supplier group; `onDone` gets how many it made. */
export function useMakeRestockDrafts(onDone: (count: number) => void): {
  readonly runner: ActionRunner;
  readonly make: (groups: readonly RestockGroup[]) => void;
} {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  return {
    runner,
    make: (groups) => {
      void runner
        .run(async () => {
          let made = 0;
          for (const group of groups) {
            await runtime.run('draftOrder', {
              supplierId: group.supplierId,
              note: null,
              lines: group.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
              place: false,
            });
            made += 1;
          }
          return made;
        })
        .then((made) => {
          if (made !== undefined) onDone(made);
        });
    },
  };
}
