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
  /** A draft not yet sent to this supplier: the parts are added to it rather than to a new one. */
  readonly draft: { readonly orderId: string; readonly orderNumber: string } | null;
}

/** Under a supplier's name when its parts go onto a draft already started ("Masuk ke draf …"). */
export function restockGroupCaption(group: RestockGroup): string | null {
  return group.draft === null
    ? null
    : tp('purchasing.restock.toDraft', { number: group.draft.orderNumber });
}

/**
 * The save button: "Buat 2 draf pesanan"; "Tambahkan ke draf pesanan" when the one supplier's draft
 * is added to; "Simpan ke 2 draf pesanan" when several are and one of them is.
 */
export function restockSaveLabel(plan: RestockPlan | null): string {
  const groups = plan?.groups ?? [];
  if (!groups.some((group) => group.draft !== null)) {
    return tp('purchasing.restock.save', { count: groups.length });
  }
  return groups.length === 1
    ? tp('purchasing.restock.saveOne')
    : tp('purchasing.restock.saveInto', { count: groups.length });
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
  // The newest draft to each supplier, if any: listed newest first.
  const drafts = new Map<string, { orderId: string; orderNumber: string }>();
  if (groups.size > 0) {
    const open = await purchasing.query('listOrders', {
      filter: 'open',
      stages: ['draft'],
      supplierIds: [...groups.keys()],
      limit: 100,
    });
    for (const order of open.rows) {
      if (!drafts.has(order.supplierId)) {
        drafts.set(order.supplierId, { orderId: order.id, orderNumber: order.orderNumber });
      }
    }
  }
  return {
    groups: [...groups.entries()]
      .map(([supplierId, group]) => ({
        supplierId,
        ...group,
        draft: drafts.get(supplierId) ?? null,
      }))
      .sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    unknown,
  };
}

/**
 * Puts each supplier group on an order draft: the one already started for that supplier, adding to
 * a part it has, or a new one. `onDone` gets what to say about it.
 */
export function useMakeRestockDrafts(onDone: (done: string) => void): {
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
          let added = false;
          for (const group of groups) {
            const lines = group.lines.map((line) => ({ itemId: line.itemId, qty: line.qty }));
            const draft =
              group.draft === null
                ? undefined
                : (await runtime.query('getOrder', { orderId: group.draft.orderId })).rows[0];
            if (draft === undefined || draft.status !== 'draft') {
              await runtime.run('draftOrder', {
                supplierId: group.supplierId,
                note: null,
                lines,
                place: false,
              });
              continue;
            }
            await runtime.run('editOrder', {
              orderId: draft.id,
              supplierId: draft.supplierId,
              note: draft.note,
              lines: mergeLines(draft.lines, lines),
              place: false,
            });
            added = true;
          }
          return tp(added ? 'purchasing.restock.doneInto' : 'purchasing.restock.done', {
            count: groups.length,
          });
        })
        .then((done) => {
          if (done !== undefined) onDone(done);
        });
    },
  };
}

/** A draft's lines with the restock's added: more of a part it has, the rest after, within its limit. */
export function mergeLines(
  had: readonly { readonly itemId: string; readonly qty: number }[],
  more: readonly { readonly itemId: string; readonly qty: number }[],
): { itemId: string; qty: number }[] {
  const lines = had.map((line) => ({ itemId: line.itemId, qty: line.qty }));
  for (const line of more) {
    const same = lines.find((one) => one.itemId === line.itemId);
    if (same !== undefined) same.qty += line.qty;
    else if (lines.length < MAX_ORDER_LINES) lines.push({ ...line });
  }
  return lines;
}
