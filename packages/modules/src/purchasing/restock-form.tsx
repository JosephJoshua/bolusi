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
import type { ItemPack } from '../inventory/item-pack.js';
import type { PickOption } from '../screen-kit/pick-options.js';
import { MAX_LINE_QTY, MAX_ORDER_LINES } from './constants.js';
import { tp } from './i18n.js';
import { idleOffer, type IdleOffer } from './idle-stock.js';
import { supplierOptions } from './order-form.js';
import type { SupplierRow } from './queries.js';
import { usePurchasingQuery, usePurchasingRuntime, type PurchasingRuntime } from './runtime.js';

export interface RestockLine {
  /** The line on the form: a part can stand both with its supplier and with a store asked for some. */
  readonly key: string;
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
  /** The most that can be ordered here: what the store asked has to spare. */
  readonly max: number;
  /** Left out this time: shown to take back in, not saved. */
  readonly left: boolean;
  /** Its supplier was chosen here, and can be changed. */
  readonly chosen: boolean;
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
  if (groups.length === 0) return tp('purchasing.restock.saveNone');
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
  readonly line: Omit<RestockLine, 'key' | 'max' | 'left' | 'chosen'>;
  readonly source: {
    readonly kind: 'store' | 'supplier';
    readonly id: string;
    readonly name: string;
  } | null;
  /** The store it comes from, for someone who may not ask it: they choose a supplier instead. */
  readonly usualStore: string | null;
  readonly offer: IdleOffer | null;
}

export interface RestockNeeds {
  readonly needs: readonly RestockNeed[];
  readonly drafts: ReadonlyMap<string, NonNullable<RestockGroup['draft']>>;
  readonly suppliers: readonly SupplierRow[];
}

/** What the person changed on the plan before saving it. A line is known by its `key`. */
export interface RestockEdits {
  /** Parts moved between the supplier and the store that has them lying still. */
  readonly swapped: ReadonlySet<string>;
  /** The count typed for a line. */
  readonly counts: ReadonlyMap<string, number>;
  /** Lines left out this time. */
  readonly left: ReadonlySet<string>;
  /** The supplier chosen for a part with no source, by part. */
  readonly suppliers: ReadonlyMap<string, string>;
  /** Lines saved by a try that failed later on: they are not saved again. */
  readonly saved: ReadonlySet<string>;
}

export const NO_EDITS: RestockEdits = {
  swapped: new Set(),
  counts: new Map(),
  left: new Set(),
  suppliers: new Map(),
  saved: new Set(),
};

/** Whether the plan differs from what it offered. */
export function restockChanged({ swapped, counts, left, suppliers }: RestockEdits): boolean {
  return swapped.size + counts.size + left.size + suppliers.size > 0;
}

/** The count typed for a line; back at what the plan offered, it is no change. */
export function withCount(
  needs: RestockNeeds,
  edits: RestockEdits,
  key: string,
  count: number,
): RestockEdits {
  const counts = new Map(edits.counts);
  counts.delete(key);
  const offered = arrangeRestock(needs, { ...edits, counts });
  const line = [...offered.groups, ...offered.asks, { lines: offered.unknown }]
    .flatMap((place) => place.lines)
    .find((one) => one.key === key);
  if (line?.qty !== count) counts.set(key, count);
  return { ...edits, counts };
}

const toggled = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

/**
 * The restock form on the phone and the PC: the plan, read through the parts list, this store's
 * orders and, while there is a connection, what other stores have lying still; the changes to it;
 * and saving it. `onDone` gets what to say once all of it is saved.
 */
export function useRestock(onDone: (done: string) => void): {
  readonly query: QueryState<RestockPlan>;
  /** What saving does: the plan without the lines left out; null until read. */
  readonly work: RestockPlan | null;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  readonly swap: (itemId: string) => void;
  readonly setCount: (key: string, count: number) => void;
  /** Leaves a line out, or takes it back in. */
  readonly leave: (key: string) => void;
  readonly setSupplier: (itemId: string, supplierId: string) => void;
  /** The suppliers a part can be given. */
  readonly suppliers: readonly PickOption[];
  readonly retry: () => void;
  readonly save: () => void;
} {
  const inventory = useInventoryRuntime();
  const purchasing = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reload, setReload] = useState(0);
  const query = usePurchasingQuery(
    (rt) => restockNeeds(inventory, rt),
    `restock:${String(reload)}`,
  );
  const [edits, setEdits] = useState(NO_EDITS);
  const plan = query.status === 'ready' ? arrangeRestock(query.data, edits) : null;
  const work = plan === null ? null : restockWork(plan);
  return {
    query: query.status === 'ready' ? { ...query, data: arrangeRestock(query.data, edits) } : query,
    work,
    dirty: restockChanged(edits),
    runner,
    swap: (itemId) => setEdits((now) => ({ ...now, swapped: toggled(now.swapped, itemId) })),
    setCount: (key, count) =>
      setEdits((now) => {
        if (query.status !== 'ready') return now;
        return withCount(query.data, now, key, count);
      }),
    leave: (key) => setEdits((now) => ({ ...now, left: toggled(now.left, key) })),
    setSupplier: (itemId, supplierId) =>
      setEdits((now) => ({ ...now, suppliers: new Map(now.suppliers).set(itemId, supplierId) })),
    suppliers: query.status === 'ready' ? supplierOptions(query.data.suppliers) : [],
    retry: () => setReload((n) => n + 1),
    save: () => {
      if (work === null) return;
      const onSaved = (keys: readonly string[]): void =>
        setEdits((now) => ({ ...now, saved: new Set([...now.saved, ...keys]) }));
      void runner
        .run(async () => {
          // The drafts first: a request cannot be unsent by trying again.
          const drafted =
            work.groups.length === 0 ? null : await saveRestock(purchasing, work.groups, onSaved);
          const asked = await sendRestockAsks(inventory, work.asks, onSaved);
          return [drafted, asked].filter((note) => note !== null).join(' ');
        })
        .then((done) => {
          if (done !== undefined) onDone(done);
        });
    },
  };
}

export async function restockNeeds(
  inventory: Pick<InventoryRuntime, 'query' | 'now' | 'hasPermission' | 'stockElsewhere'>,
  purchasing: Pick<PurchasingRuntime, 'query'>,
): Promise<RestockNeeds> {
  const mayAsk = inventory.hasPermission(INVENTORY_PERMISSION.transfer);
  const low = await lowStockLines(inventory, new Set(), 200);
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
        source === null || source.name === null || (source.kind === 'store' && !mayAsk)
          ? null
          : { kind: source.kind, id: source.id, name: source.name },
      usualStore: source?.kind === 'store' && !mayAsk ? source.name : null,
      offer: offers.get(line.itemId) ?? null,
    };
  });
  // Of every supplier, as one can still be chosen for a part. The newest draft to each (listed newest first), and how many more there are.
  const drafts = new Map<string, NonNullable<RestockGroup['draft']>>();
  if (needs.length > 0) {
    const open = await purchasing.query('listOrders', {
      filter: 'open',
      stages: ['draft'],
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
  const suppliers = needs.length > 0 ? (await purchasing.query('listSuppliers', {})).rows : [];
  return { needs, drafts, suppliers };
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

export type RestockForm = ReturnType<typeof useRestock>;

/** A part with nowhere to get it from yet: it waits for a supplier to be chosen. */
export const lineWithoutSource = (line: Pick<RestockLine, 'key'>): boolean =>
  line.key.startsWith(':');

/** Why there is nothing to save: nothing is to order, or every part waits for a supplier or was left out. */
export function noneText(query: QueryState<RestockPlan>): string {
  if (query.status !== 'ready') return tp('purchasing.restock.none');
  const { groups, asks, unknown } = query.data;
  if (groups.length + asks.length > 0) return tp('purchasing.restock.allLeft');
  return tp(unknown.length > 0 ? 'purchasing.restock.pickFirst' : 'purchasing.restock.none');
}

/** The needs grouped by where each comes from, with what the person changed. */
export function arrangeRestock(
  { needs, drafts, suppliers }: RestockNeeds,
  edits: RestockEdits = NO_EDITS,
): RestockPlan {
  const groups = new Map<string, { supplierName: string; lines: RestockLine[] }>();
  const asks = new Map<string, { storeName: string; lines: RestockLine[] }>();
  const unknown: RestockLine[] = [];
  const savedInPart = new Set([...edits.saved].map((key) => key.slice(key.indexOf(':') + 1)));
  /**
   * The line as the form shows it in one place; null once it is saved there. A part saved in one
   * place keeps the rest where it was asked: moving it would order pieces twice, or not at all.
   */
  const lineIn = (place: string, part: RestockNeed['line'], max = MAX_LINE_QTY) => {
    const key = `${place}:${part.itemId}`;
    if (edits.saved.has(key)) return null;
    const { swap, ...fixed } = part;
    const moves = !savedInPart.has(part.itemId);
    return {
      ...fixed,
      ...(moves && swap !== undefined ? { swap } : {}),
      key,
      max,
      qty: Math.min(max, edits.counts.get(key) ?? part.qty),
      left: edits.left.has(key),
      chosen: moves && edits.suppliers.has(part.itemId),
    };
  };
  const ask = (storeId: string, storeName: string, part: RestockNeed['line'], max?: number) => {
    const line = lineIn(storeId, part, max);
    if (line === null) return;
    const one = asks.get(storeId) ?? { storeName, lines: [] };
    one.lines.push(line);
    asks.set(storeId, one);
  };
  for (const { line: part, source: usual, usualStore, offer } of needs) {
    if (usual?.kind === 'store') {
      ask(usual.id, usual.name, part);
      continue;
    }
    const picked = edits.suppliers.get(part.itemId);
    const source = usual ?? suppliers.find((one) => one.id === picked) ?? null;
    const fromStore = offer !== null && offer.first !== edits.swapped.has(part.itemId);
    let line =
      usualStore === null
        ? part
        : { ...part, note: tp('purchasing.restock.usualStore', { name: usualStore }) };
    if (offer !== null) {
      const { storeId, storeName: name, qty: count, rest } = offer;
      const why = tp('purchasing.restock.idle', { days: SLOW_DAYS, name });
      if (fromStore) {
        ask(
          storeId,
          name,
          {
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
          },
          count,
        );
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
    const placed = lineIn(source?.id ?? '', line);
    if (placed === null) continue;
    if (source === null) {
      unknown.push(placed);
      continue;
    }
    const group = groups.get(source.id) ?? { supplierName: source.name, lines: [] };
    if (group.lines.length < MAX_ORDER_LINES) group.lines.push(placed);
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

/** What saving the plan does: its groups and requests without the lines left out. */
export function restockWork(plan: RestockPlan): RestockPlan {
  const kept = <T extends { readonly lines: readonly RestockLine[] }>(all: readonly T[]): T[] =>
    all.flatMap((one) => {
      const lines = one.lines.filter((line) => !line.left);
      return lines.length === 0 ? [] : [{ ...one, lines }];
    });
  return { groups: kept(plan.groups), asks: kept(plan.asks), unknown: plan.unknown };
}

/** Sends one Permintaan barang per store (more when one has more parts than a request holds). */
export async function sendRestockAsks(
  inventory: Pick<InventoryRuntime, 'run'>,
  asks: readonly RestockAsk[],
  /** Told the lines of each request once it is sent. */
  onSaved: (keys: readonly string[]) => void = () => undefined,
): Promise<string | null> {
  let sent = 0;
  for (const ask of asks) {
    for (let at = 0; at < ask.lines.length; at += MAX_TRANSFER_LINES) {
      const lines = ask.lines.slice(at, at + MAX_TRANSFER_LINES);
      await inventory.run('requestStock', {
        fromStoreId: ask.storeId,
        note: null,
        lines: lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
      });
      onSaved(lines.map((line) => line.key));
      sent += 1;
    }
  }
  return sent === 0 ? null : tp('purchasing.restock.asked', { count: sent });
}

/**
 * Puts each supplier group on an order draft: the one already started for that supplier, adding to
 * a part it has, or a new one. Returns the done note. Everything is read
 * first, so a draft that cannot take the parts is known before anything is saved: a part archived
 * since it went on a draft is taken off it (it cannot be ordered again), and the parts a full draft
 * has no room for go on a new one.
 */
export async function saveRestock(
  runtime: Pick<PurchasingRuntime, 'run' | 'query'>,
  groups: readonly RestockGroup[],
  /** Told the lines of each draft once it is saved, so trying again after an error skips them. */
  onSaved: (keys: readonly string[]) => void = () => undefined,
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
      const later = new Set(merged.rest.map((line) => line.itemId));
      onSaved(group.lines.filter((line) => !later.has(line.itemId)).map((line) => line.key));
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
      onSaved(group.lines.map((line) => line.key));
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

/** An order line as `editOrder` takes it. */
interface MergedLine {
  readonly itemId: string;
  readonly qty: number;
  readonly inPack: ItemPack | null;
}

/**
 * A draft's lines with the restock's added: more of a part it has, the rest after, within its limit.
 * A line in packs stays so while the total is whole packs, else it counts pieces.
 * A part in `archived` is taken off (counted in `removed`); what finds no room is left in `rest`.
 */
export function mergeLines(
  had: readonly MergedLine[],
  more: readonly { readonly itemId: string; readonly qty: number }[],
  archived: ReadonlySet<string> = new Set(),
): {
  lines: MergedLine[];
  rest: { itemId: string; qty: number }[];
  removed: number;
} {
  const kept = had.filter((line) => !archived.has(line.itemId));
  const lines = kept.map(({ itemId, qty, inPack }) => ({ itemId, qty, inPack }));
  const rest: { itemId: string; qty: number }[] = [];
  for (const line of more) {
    const same = lines.findIndex((one) => one.itemId === line.itemId);
    if (same >= 0) {
      const { itemId, qty: before, inPack } = lines[same]!;
      const qty = Math.min(MAX_LINE_QTY, before + line.qty);
      lines[same] = {
        itemId,
        qty,
        inPack: inPack !== null && qty % inPack.size === 0 ? inPack : null,
      };
    } else if (lines.length < MAX_ORDER_LINES) lines.push({ ...line, inPack: null });
    else rest.push({ ...line });
  }
  return { lines, rest, removed: had.length - kept.length };
}
