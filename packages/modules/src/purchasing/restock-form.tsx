// "Buat pesanan dari Perlu dipesan" on the phone and the PC: the parts this store should get in, each
// at what Perlu dipesan says (enough until the next order, less what is already coming, asked for or
// on a draft), grouped by where it is restocked from. Saving makes or adds to one order draft per
// supplier, to check and send from Belanja, and sends one Permintaan barang to each store (the
// Gudang) the rest come from, for whoever may ask; parts with no source yet are listed apart, to add
// to an order by hand. A part another store has lying still is asked of that store instead of bought
// (idle-stock.ts), with one tap back to the supplier. The screens only draw it.
import { joinFactsWhole } from '@bolusi/i18n';
import { MAX_STOCK_ELSEWHERE_ITEMS } from '@bolusi/schemas';

import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { useInventoryRuntime, type InventoryRuntime } from '../inventory/runtime.js';
import { INVENTORY_PERMISSION, MAX_TRANSFER_LINES } from '../inventory/constants.js';
import { DEFAULT_ARRIVAL_DAYS } from '../inventory/reorder.js';
import { SLOW_DAYS } from '../inventory/slow-items.js';
import {
  lowStockLines,
  waitingCaption,
  type LowStockLine,
} from '../inventory/transfers/request-forms.js';
import { MAX_ORDER_LINES } from './constants.js';
import { tp } from './i18n.js';
import { idleOffer, type IdleOffer } from './idle-stock.js';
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
  /** Asked of a store that has it lying still: "Stok di sini" then, beside that store's name. */
  readonly idle?: boolean;
  /** On its own line: why it is offered or asked of that store, or what is asked beside this. */
  readonly note?: string;
  /** Its button to get it from the other place instead: "Minta 12 dari Sorong". */
  readonly swap?: string;
}

/** Under a part's name: its stock, and what is already ordered when some is ("Stok 1 · 2 sudah dipesan"). */
export function restockCaption(line: RestockLine): string {
  return joinFactsWhole([
    waitingCaption(line.waiting) ?? '',
    tp(line.idle === true ? 'purchasing.restock.stockHere' : 'purchasing.restock.stock', {
      count: line.onHand,
    }),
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
  const asks = plan?.asks.length ?? 0;
  if (asks > 0) {
    return groups.length > 0
      ? tp('purchasing.restock.saveBoth')
      : tp('purchasing.restock.saveAsks', { count: asks });
  }
  if (!groups.some((group) => group.draft !== null)) {
    return tp('purchasing.restock.save', { count: groups.length });
  }
  return groups.length === 1
    ? tp('purchasing.restock.saveOne')
    : tp('purchasing.restock.saveInto', { count: groups.length });
}

/** The parts asked for from one store (the Gudang): sent as a Permintaan barang on save. */
export interface RestockAsk {
  readonly storeId: string;
  readonly storeName: string;
  readonly lines: readonly RestockLine[];
}

export interface RestockPlan {
  readonly groups: readonly RestockGroup[];
  /** Parts restocked from another store, when the person may ask stores for parts. */
  readonly asks: readonly RestockAsk[];
  /** To get in, but never ordered from a supplier still on the list nor asked from a store. */
  readonly unknown: readonly RestockLine[];
}

/** A part to get in, where it comes from, and what another store has lying still of it. */
interface RestockNeed {
  readonly line: RestockLine;
  readonly source: {
    readonly kind: 'store' | 'supplier';
    readonly id: string;
    readonly name: string;
  } | null;
  readonly offer: IdleOffer | null;
}

export interface RestockNeeds {
  readonly needs: readonly RestockNeed[];
  readonly drafts: ReadonlyMap<string, NonNullable<RestockGroup['draft']>>;
}

/**
 * The plan, read through the parts list and this store's orders, and what other stores have lying
 * still while there is a connection. `swap` moves a part between the supplier and the store that has
 * it lying still.
 */
export function useRestockPlan(reload: number): {
  readonly query: QueryState<RestockPlan>;
  readonly swap: (itemId: string) => void;
} {
  const inventory = useInventoryRuntime();
  const query = usePurchasingQuery(
    (purchasing) => restockNeeds(inventory, purchasing),
    `restock:${String(reload)}`,
  );
  const [swapped, setSwapped] = useState<ReadonlySet<string>>(new Set());
  return {
    query:
      query.status === 'ready' ? { ...query, data: arrangeRestock(query.data, swapped) } : query,
    swap: (itemId) =>
      setSwapped((now) => {
        const next = new Set(now);
        if (!next.delete(itemId)) next.add(itemId);
        return next;
      }),
  };
}

export async function restockNeeds(
  inventory: Pick<InventoryRuntime, 'query' | 'now' | 'hasPermission' | 'stockElsewhere'>,
  purchasing: Pick<PurchasingRuntime, 'query'>,
): Promise<RestockNeeds> {
  const mayAsk = inventory.hasPermission(INVENTORY_PERMISSION.transfer);
  const low = await lowStockLines(
    inventory,
    new Set(),
    200,
    (source) => source === null || source.kind === 'supplier' || mayAsk,
  );
  const bought = low.filter((line) => line.source?.kind !== 'store');
  const offers = mayAsk ? await idleOffers(inventory, bought) : new Map<string, IdleOffer>();
  const needs = low.map((line): RestockNeed => {
    const { source } = line;
    return {
      line: {
        itemId: line.itemId,
        name: line.name,
        qty: line.qty,
        onHand: line.onHand,
        coming: line.coming,
        waiting: line.waiting ?? [],
      },
      source:
        source === null || source.name === null
          ? null
          : { kind: source.kind, id: source.id, name: source.name },
      offer: offers.get(line.itemId) ?? null,
    };
  });
  const suppliers = new Set(
    needs.flatMap(({ source }) => (source?.kind === 'supplier' ? [source.id] : [])),
  );
  // The newest draft to each supplier, if any (listed newest first), and how many more there are.
  const drafts = new Map<string, NonNullable<RestockGroup['draft']>>();
  if (suppliers.size > 0) {
    const open = await purchasing.query('listOrders', {
      filter: 'open',
      stages: ['draft'],
      supplierIds: [...suppliers],
      limit: 100,
    });
    for (const order of open.rows) {
      const newest = drafts.get(order.supplierId);
      drafts.set(
        order.supplierId,
        newest === undefined
          ? { orderId: order.id, orderNumber: order.orderNumber, others: 0 }
          : { ...newest, others: newest.others + 1 },
      );
    }
  }
  return { needs, drafts };
}

/** How long the other stores' stock is waited for; without it the parts are simply ordered. */
const ELSEWHERE_MS = 5_000;

/** What other stores have lying still of these parts, by part; none without a connection. */
async function idleOffers(
  inventory: Pick<InventoryRuntime, 'query' | 'now' | 'stockElsewhere'>,
  lines: readonly LowStockLine[],
): Promise<ReadonlyMap<string, IdleOffer>> {
  const offers = new Map<string, IdleOffer>();
  const read = inventory.stockElsewhere;
  if (read === undefined || lines.length === 0) return offers;
  const chunks: LowStockLine[][] = [];
  for (let at = 0; at < lines.length; at += MAX_STOCK_ELSEWHERE_ITEMS) {
    chunks.push(lines.slice(at, at + MAX_STOCK_ELSEWHERE_ITEMS));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ELSEWHERE_MS);
  });
  const outcomes = await Promise.race([
    Promise.all(chunks.map((chunk) => read(chunk.map((line) => line.itemId)))).catch(() => null),
    late,
  ]);
  clearTimeout(timer);
  if (outcomes === null) return offers;
  const now = inventory.now?.() ?? Date.now();
  const sources = (await inventory.query('reorderSources', { now })).rows[0]?.sources ?? [];
  const storeDays = (storeId: string): number =>
    sources.find((one) => one.kind === 'store' && one.id === storeId)?.arrival.days ??
    DEFAULT_ARRIVAL_DAYS;
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.kind !== 'listed') continue;
    for (const line of chunks[index] ?? []) {
      const offer = idleOffer(line, outcome.res, storeDays);
      if (offer !== null) offers.set(line.itemId, offer);
    }
  }
  return offers;
}

/** The needs grouped by where each comes from, the parts in `swapped` the other way round. */
export function arrangeRestock(
  { needs, drafts }: RestockNeeds,
  swapped: ReadonlySet<string> = new Set(),
): RestockPlan {
  const groups = new Map<string, { supplierName: string; lines: RestockLine[] }>();
  const asks = new Map<string, { storeName: string; lines: RestockLine[] }>();
  const unknown: RestockLine[] = [];
  const ask = (storeId: string, storeName: string, line: RestockLine): void => {
    const one = asks.get(storeId) ?? { storeName, lines: [] };
    one.lines.push(line);
    asks.set(storeId, one);
  };
  for (const { line: part, source, offer } of needs) {
    if (source?.kind === 'store') {
      ask(source.id, source.name, part);
      continue;
    }
    const fromStore = offer !== null && offer.first !== swapped.has(part.itemId);
    let line = part;
    if (offer !== null) {
      const { storeId, storeName: name, qty: count, rest } = offer;
      const why = tp('purchasing.restock.idle', { days: SLOW_DAYS, name });
      if (fromStore) {
        ask(storeId, name, {
          ...part,
          qty: count,
          idle: true,
          note: why,
          swap:
            source === null
              ? tp('purchasing.restock.notAsked', { name })
              : tp(
                  rest > 0 ? 'purchasing.restock.allSupplier' : 'purchasing.restock.fromSupplier',
                  {
                    count: part.qty,
                    name: source.name,
                  },
                ),
        });
        if (rest === 0) continue;
        line = { ...part, qty: rest, note: tp('purchasing.restock.askedToo', { count, name }) };
      } else {
        line = {
          ...part,
          note: why,
          swap: tp(rest > 0 ? 'purchasing.restock.someStore' : 'purchasing.restock.fromStore', {
            count,
            name,
          }),
        };
      }
    }
    if (source === null) {
      unknown.push(line);
      continue;
    }
    const group = groups.get(source.id) ?? { supplierName: source.name, lines: [] };
    if (group.lines.length < MAX_ORDER_LINES) group.lines.push(line);
    groups.set(source.id, group);
  }
  return {
    groups: [...groups.entries()]
      .map(([supplierId, group]) => ({
        supplierId,
        ...group,
        draft: drafts.get(supplierId) ?? null,
      }))
      .sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    asks: [...asks.entries()]
      .map(([storeId, one]) => ({ storeId, ...one }))
      .sort((a, b) => a.storeName.localeCompare(b.storeName)),
    unknown,
  };
}

/**
 * Puts each supplier group on an order draft: the one already started for that supplier, adding to
 * a part it has, or a new one; and asks each store for its parts. `onDone` gets what to say about it.
 */
export function useMakeRestockDrafts(onDone: (done: string) => void): {
  readonly runner: ActionRunner;
  readonly make: (plan: RestockPlan) => void;
} {
  const runtime = usePurchasingRuntime();
  const inventory = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    make: (plan) => {
      void runner
        .run(async () => {
          const asked = await sendRestockAsks(inventory, plan.asks);
          const drafted = plan.groups.length === 0 ? null : await saveRestock(runtime, plan.groups);
          return [drafted, asked].filter((note) => note !== null).join(' ');
        })
        .then((done) => {
          if (done !== undefined) onDone(done);
        });
    },
  };
}

/** Sends one Permintaan barang per store (more when one has more parts than a request holds). */
export async function sendRestockAsks(
  inventory: Pick<InventoryRuntime, 'run'>,
  asks: readonly RestockAsk[],
): Promise<string | null> {
  let sent = 0;
  for (const ask of asks) {
    for (let at = 0; at < ask.lines.length; at += MAX_TRANSFER_LINES) {
      await inventory.run('requestStock', {
        fromStoreId: ask.storeId,
        note: null,
        lines: ask.lines
          .slice(at, at + MAX_TRANSFER_LINES)
          .map((line) => ({ itemId: line.itemId, qty: line.qty })),
      });
      sent += 1;
    }
  }
  return sent === 0 ? null : tp('purchasing.restock.asked', { count: sent });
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
