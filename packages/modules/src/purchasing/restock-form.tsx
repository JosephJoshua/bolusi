// "Pesan dari Hampir habis" on the phone and the PC: the parts running low in this store, each at what
// brings it back to its minimum less what suppliers are already sending, grouped by the supplier it
// was last ordered from. Saving makes one order draft per supplier, to check and send from Belanja;
// parts no supplier was ever asked for are listed apart, to add to an order by hand. The screens only
// draw it.
import { joinFactsWhole } from '@bolusi/i18n';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { useInventoryRuntime, type InventoryRuntime } from '../inventory/runtime.js';
import { lowStockLines, waitingCaption } from '../inventory/transfers/request-forms.js';
import { MAX_ORDER_LINES } from './constants.js';
import { itemOwnership, ownershipAllows } from '../inventory/ownership-machine.js';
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
  /** The servisan here waiting for it, by number; empty when it only runs low. */
  readonly waiting: readonly string[];
}

/** Under a part's name: its stock, and what is already ordered when some is ("Stok 1 · 2 sudah dipesan"). */
export function restockCaption(line: RestockLine): string {
  return joinFactsWhole([
    waitingCaption(line.waiting) ?? '',
    tp('purchasing.restock.stock', { count: line.onHand }),
    line.coming > 0 ? tp('purchasing.restock.coming', { count: line.coming }) : '',
  ]);
}

export interface RestockGroup {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly lines: readonly RestockLine[];
  /**
   * The newest draft not yet sent to this supplier: the parts are added to it rather than to a new
   * one. `others` counts the older drafts to the same supplier (two devices that each started one
   * while offline), so the person merges or cancels them in Belanja before sending.
   */
  readonly draft: {
    readonly orderId: string;
    readonly orderNumber: string;
    readonly others: number;
  } | null;
}

/**
 * Under a supplier's name when its parts go onto a draft already started ("Masuk ke draf …"), and
 * how many other drafts to it wait in Belanja when there are more.
 */
export function restockGroupCaption(group: RestockGroup): string | null {
  if (group.draft === null) return null;
  const into = tp('purchasing.restock.toDraft', { number: group.draft.orderNumber });
  return group.draft.others === 0
    ? into
    : joinFactsWhole([into, tp('purchasing.restock.otherDrafts', { count: group.draft.others })]);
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
    // Titip jual is never ordered: its supplier leaves more at the store.
    if (part !== undefined && !ownershipAllows(itemOwnership(part), 'buy')) continue;
    const coming = part?.coming ?? 0;
    const qty = line.qty - coming;
    if (qty <= 0) continue;
    const restock = {
      itemId: line.itemId,
      name: line.name,
      qty,
      onHand: line.onHand,
      coming,
      waiting: line.waiting ?? [],
    };
    if (part?.supplierId == null || part.supplierName === null) {
      unknown.push(restock);
      continue;
    }
    const group = groups.get(part.supplierId) ?? { supplierName: part.supplierName, lines: [] };
    if (group.lines.length < MAX_ORDER_LINES) group.lines.push(restock);
    groups.set(part.supplierId, group);
  }
  // The newest draft to each supplier, if any (listed newest first), and how many more there are.
  const drafts = new Map<string, { orderId: string; orderNumber: string; others: number }>();
  if (groups.size > 0) {
    const open = await purchasing.query('listOrders', {
      filter: 'open',
      stages: ['draft'],
      supplierIds: [...groups.keys()],
      limit: 100,
    });
    for (const order of open.rows) {
      const newest = drafts.get(order.supplierId);
      if (newest === undefined) {
        drafts.set(order.supplierId, {
          orderId: order.id,
          orderNumber: order.orderNumber,
          others: 0,
        });
      } else {
        drafts.set(order.supplierId, { ...newest, others: newest.others + 1 });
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
        .run(() => saveRestock(runtime, groups))
        .then((done) => {
          if (done !== undefined) onDone(done);
        });
    },
  };
}

/**
 * Saves the groups as `useMakeRestockDrafts` says, returning the done note. Everything is read
 * first, so a draft that cannot take the parts is known before anything is saved: a part archived
 * since it went on a draft is taken off it (it cannot be ordered again), and the parts a full draft
 * has no room for go on a new one.
 */
export async function saveRestock(
  runtime: Pick<PurchasingRuntime, 'run' | 'query'>,
  groups: readonly RestockGroup[],
): Promise<string> {
  const drafts = await Promise.all(
    groups.map(async (group) => {
      if (group.draft === null) return undefined;
      const draft = (await runtime.query('getOrder', { orderId: group.draft.orderId })).rows[0];
      return draft?.status === 'draft' ? draft : undefined;
    }),
  );
  const held = drafts.flatMap((draft) => draft?.lines.map((line) => line.itemId) ?? []);
  const archived = new Set(
    held.length === 0
      ? []
      : (await runtime.query('orderItems', { itemIds: held })).rows
          .filter((item) => item.archived)
          .map((item) => item.id),
  );
  let made = 0;
  let into = 0;
  let removed = 0;
  for (const [index, group] of groups.entries()) {
    const lines = group.lines.map((line) => ({ itemId: line.itemId, qty: line.qty }));
    const draft = drafts[index];
    const merged =
      draft === undefined
        ? { lines: [], rest: lines, removed: 0 }
        : mergeLines(draft.lines, lines, archived);
    if (draft !== undefined) {
      await runtime.run('editOrder', {
        orderId: draft.id,
        supplierId: draft.supplierId,
        note: draft.note,
        lines: merged.lines,
        place: false,
      });
      into += 1;
      removed += merged.removed;
    }
    if (merged.rest.length > 0) {
      await runtime.run('draftOrder', {
        supplierId: group.supplierId,
        note: null,
        lines: merged.rest,
        place: false,
      });
      made += 1;
    }
  }
  const done = tp(into > 0 ? 'purchasing.restock.doneInto' : 'purchasing.restock.done', {
    count: made + into,
  });
  return removed === 0
    ? done
    : `${done} ${tp('purchasing.restock.archivedRemoved', { count: removed })}`;
}

/**
 * A draft's lines with the restock's added: more of a part it has, the rest after, within its limit.
 * A part in `archived` is taken off (counted in `removed`); what finds no room is left in `rest`.
 */
export function mergeLines(
  had: readonly { readonly itemId: string; readonly qty: number }[],
  more: readonly { readonly itemId: string; readonly qty: number }[],
  archived: ReadonlySet<string> = new Set(),
): {
  lines: { itemId: string; qty: number }[];
  rest: { itemId: string; qty: number }[];
  removed: number;
} {
  const kept = had.filter((line) => !archived.has(line.itemId));
  const lines = kept.map((line) => ({ itemId: line.itemId, qty: line.qty }));
  const rest: { itemId: string; qty: number }[] = [];
  for (const line of more) {
    const same = lines.find((one) => one.itemId === line.itemId);
    if (same !== undefined) same.qty += line.qty;
    else if (lines.length < MAX_ORDER_LINES) lines.push({ ...line });
    else rest.push({ ...line });
  }
  return { lines, rest, removed: had.length - kept.length };
}
