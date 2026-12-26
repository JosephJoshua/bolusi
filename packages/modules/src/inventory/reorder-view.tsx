// A part's reordering in this store, on the phone and the PC (reorder.ts): how long it lasts, what
// to order, where from and how soon it arrives, and the form for the owner's "Pesan saat sisa" (or
// never again). The screens only draw them.
import { useMemo, useState } from 'react';

import { formatDayInText, joinFactsWhole } from '@bolusi/i18n';

import { useSupplierChoices } from '../purchasing/supplier-choices.js';
import type { PickOption } from '../screen-kit/pick-options.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { parseMinimum } from './constants.js';
import { ti } from './i18n.js';
import type { ItemPack } from './item-pack.js';
import type { PartFilter } from './queries.js';
import type {
  ItemRow,
  ReorderRow,
  ReorderSourcesView,
  SlowItem,
  SourceArrival,
} from './queries.js';
import {
  DEFAULT_ORDER_EVERY_DAYS,
  MAX_ARRIVAL_DAYS,
  MAX_ORDER_EVERY_DAYS,
  REORDER_USE_DAYS,
  arrivalDays,
} from './reorder.js';
import { sourceKey, type ReorderSource } from './reorder-supplies.js';
import { useInventoryQuery, useInventoryRuntime, type InventoryRuntime } from './runtime.js';
import { useStores } from './transfers/stores.js';

/** This store's reorder numbers for the part, counted on this device's clock. */
export function useItemReorder(itemId: string): QueryState<ReorderRow | null> {
  const now = useInventoryRuntime().now?.() ?? Date.now();
  // Counted back by the hour, so an open page is not re-read on every render.
  const hour = Math.floor(now / 3_600_000);
  return useInventoryQuery(
    async (rt) => (await rt.query('itemReorders', { itemIds: [itemId], now })).rows[0] ?? null,
    `reorder:${itemId}:${String(hour)}`,
  );
}

/** The reorder numbers of many parts, read 200 at a time, by part. */
export async function reordersOf(
  runtime: Pick<InventoryRuntime, 'query'>,
  itemIds: readonly string[],
  now: number,
): Promise<ReadonlyMap<string, ReorderRow>> {
  const out = new Map<string, ReorderRow>();
  for (let at = 0; at < itemIds.length; at += 200) {
    const page = await runtime.query('itemReorders', { itemIds: itemIds.slice(at, at + 200), now });
    for (const row of page.rows) out.set(row.itemId, row);
  }
  return out;
}

/**
 * A row of the Perlu dipesan list, under the part's name: what to order and how long the shelf
 * lasts ("Pesan 12 · Cukup 4 hari lagi"); null when the part is not to order.
 */
export function reorderListFact(row: ReorderRow, pack: ItemPack | null): string | null {
  if (!row.needed) return null;
  return joinFactsWhole([
    row.qty > 0 ? orderText(row.qty, pack) : ti('inventory.reorder.drafted'),
    daysLeftText(row) ?? '',
  ]);
}

/** Longer facts than "Tidak dipesan lagi" wrap between their words, not inside one. */
const STILL_WHOLE = 18;

/** A slow part's line: how long it has sat ("Tidak keluar sejak 3 Sep"). */
export function stillText(slow: Pick<SlowItem, 'lastMovedAt'>, now: number): string {
  return slow.lastMovedAt === null
    ? ti('inventory.reorder.neverMoved')
    : ti('inventory.reorder.stillSince', { date: formatDayInText(slow.lastMovedAt, now) });
}

/**
 * The line under each part's name in a stock view, by part: on Perlu dipesan what to order and how
 * long it lasts; on the slow view how long it has sat, and whether it is no longer ordered; on Tidak
 * dipesan lagi how long it has sat, if it is slow. Null for a part with nothing to say, and every
 * part of another view.
 */
export async function stockViewFacts(
  runtime: Pick<InventoryRuntime, 'query'>,
  view: PartFilter,
  rows: readonly Pick<ItemRow, 'id' | 'pack'>[],
  now: number,
): Promise<ReadonlyMap<string, string | null>> {
  const ids = rows.map((row) => row.id);
  if (ids.length === 0 || (view !== 'low' && view !== 'slow' && view !== 'notOrdered')) {
    return new Map();
  }
  if (view === 'low') {
    const reorders = await reordersOf(runtime, ids, now);
    return new Map(
      rows.map((row) => {
        const reorder = reorders.get(row.id);
        return [row.id, reorder === undefined ? null : reorderListFact(reorder, row.pack)];
      }),
    );
  }
  const slow = new Map<string, SlowItem>();
  for (let at = 0; at < ids.length; at += 200) {
    const page = await runtime.query('slowParts', { itemIds: ids.slice(at, at + 200), now });
    for (const row of page.rows) slow.set(row.itemId, row);
  }
  const reorders = view === 'slow' ? await reordersOf(runtime, ids, now) : null;
  return new Map(
    ids.map((id) => {
      const still = slow.get(id);
      const never = reorders?.get(id)?.set === 0;
      const facts = [
        still === undefined ? '' : stillText(still, now),
        never ? ti('inventory.reorder.neverState') : '',
      ];
      // "Tidak keluar sejak 16 Jan" may wrap between its words at a large font; its date stays whole.
      return [id, facts.some((fact) => fact !== '') ? joinFactsWhole(facts, STILL_WHOLE) : null];
    }),
  );
}

/** The part's warning chip: none, "Stok habis" at zero, or "Perlu dipesan" when it is to order. */
export function reorderChip(part: Pick<ItemRow, 'onHand'>, row: ReorderRow): string | null {
  if (!row.needed) return null;
  return part.onHand <= 0 ? ti('inventory.filter.outOfStock') : ti('inventory.list.low');
}

/** How long the shelf lasts: "Stok habis", "Habis hari ini", "Cukup 4 hari lagi"; null if it stays. */
export function daysLeftText(row: Pick<ReorderRow, 'onHand' | 'daysLeft'>): string | null {
  if (row.onHand <= 0) return ti('inventory.filter.outOfStock');
  if (row.daysLeft === null) return null;
  return row.daysLeft === 0
    ? ti('inventory.reorder.lastDay')
    : ti('inventory.reorder.daysLeft', { count: row.daysLeft });
}

/** "Pesan 12", or "Pesan 24 (2 Dus)" for a part bought by the pack. */
export function orderText(qty: number, pack: ItemPack | null): string {
  return pack === null || qty % pack.size !== 0
    ? ti('inventory.reorder.order', { count: qty })
    : ti('inventory.reorder.orderPacks', { count: qty, packs: qty / pack.size, name: pack.name });
}

/**
 * The part's reordering in a bold line and quieter facts, one a line so none is cut. The bold line
 * is what to do: order ("Pesan 12"), nothing as it is on a draft, never again, or how long it lasts.
 * The facts say why.
 */
export function reorderLines(
  row: ReorderRow,
  pack: ItemPack | null,
): { readonly value: string; readonly facts: readonly string[] } {
  const lasts = daysLeftText(row);
  // Under "Pesan saat sisa", only what is on its way makes it enough.
  const coversWithComing = row.coming > 0 && row.onHand < row.orderAt;
  const value =
    row.needed && row.qty > 0
      ? orderText(row.qty, pack)
      : row.needed
        ? ti('inventory.reorder.drafted')
        : row.set === 0
          ? ti('inventory.reorder.neverState')
          : row.perDay === 0 && row.set === null
            ? isNew(row)
              ? ti('inventory.reorder.notYetUsed')
              : ti('inventory.reorder.unused', { days: REORDER_USE_DAYS })
            : (lasts ?? (coversWithComing ? comingEnough(row) : ti('inventory.reorder.enough')));
  const facts = [
    // At zero the stock and its chip already say "Stok habis".
    row.needed && row.onHand > 0 && lasts !== null ? lasts : '',
    row.coming > 0 && value !== comingEnough(row)
      ? ti('inventory.reorder.coming', { count: row.coming })
      : '',
    row.used > 0 ? ti('inventory.reorder.used', { count: row.used, days: REORDER_USE_DAYS }) : '',
    row.set === 0 && !row.needed ? '' : sourceFact(row),
    row.archivedPin === null ? '' : ti('inventory.reorder.pinArchived', { name: row.archivedPin }),
    row.set === 0 || row.orderAt === 0
      ? ''
      : ti('inventory.reorder.orderAt', { count: row.orderAt }),
  ].filter((fact) => fact !== '');
  return { value, facts };
}

const comingEnough = (row: ReorderRow): string =>
  ti('inventory.reorder.comingEnough', { count: row.coming });

/** Never bought and not on the shelf for all of the days counted: too new to say it goes unused. */
const isNew = (row: ReorderRow): boolean =>
  row.lastSource === null && row.shelfDays < REORDER_USE_DAYS;

/**
 * "Dari Gudang Jakarta, datang dalam sekitar 10 hari", or how long an order takes when its source is
 * unknown; nothing for a part with no source that nobody uses, which has no order to wait for.
 */
function sourceFact(row: ReorderRow): string {
  if (row.source?.name == null && row.used === 0 && !row.needed) return '';
  const days =
    row.arrival.from === 'set'
      ? ti('inventory.reorder.arrivesSet', { count: row.arrival.days })
      : ti('inventory.reorder.arrives', { count: row.arrival.days });
  return row.source?.name == null
    ? ti('inventory.reorder.fromUnknown', { arrives: days })
    : ti('inventory.reorder.from', { name: row.source.name, arrives: days });
}

/** A place the owner can pin a part to: `auto` (where it usually comes from) or a source's key. */
export const AUTO_SOURCE = 'auto';

/** The store's "Pesan tiap" and each source's arrival days, read live for the reorder form. */
export function useReorderSources(): QueryState<ReorderSourcesView | null> {
  const now = useInventoryRuntime().now?.() ?? Date.now();
  const hour = Math.floor(now / 3_600_000);
  return useInventoryQuery(
    async (rt) => (await rt.query('reorderSources', { now })).rows[0] ?? null,
    `reorderSources:${String(hour)}`,
  );
}

interface SourceChoice extends ReorderSource {
  readonly name: string;
}

/**
 * Where a part can be ordered from: "Otomatis" first (where it usually comes from), then the stores
 * (asked for with Minta barang), then the suppliers, each named once.
 */
export function sourceOptions(
  row: Pick<ReorderRow, 'source' | 'lastSource'>,
  stores: readonly { readonly id: string; readonly name: string }[],
  suppliers: readonly { readonly id: string; readonly name: string }[],
  known: readonly SourceArrival[],
): {
  readonly options: readonly PickOption[];
  readonly choices: ReadonlyMap<string, SourceChoice>;
} {
  const choices = new Map<string, SourceChoice>();
  const add = (source: ReorderSource, name: string | null): void => {
    const key = sourceKey(source);
    if (name === null || name === '' || choices.has(key)) return;
    choices.set(key, { kind: source.kind, id: source.id, name });
  };
  for (const store of stores) add({ kind: 'store', id: store.id }, store.name);
  for (const one of known.filter((source) => source.kind === 'store')) add(one, one.name);
  for (const supplier of suppliers) add({ kind: 'supplier', id: supplier.id }, supplier.name);
  for (const one of known.filter((source) => source.kind === 'supplier')) add(one, one.name);
  // A pinned source stays a choice even when no list names it (a supplier this person cannot read).
  if (row.source !== null) add(row.source, row.source.name);
  const last = row.lastSource;
  const auto: PickOption = {
    id: AUTO_SOURCE,
    title: ti('inventory.reorder.sourceAuto'),
    detail:
      last === null
        ? ti('inventory.reorder.sourceAutoNone')
        : ti('inventory.reorder.sourceAutoLast', {
            name: last.name ?? choices.get(sourceKey(last))?.name ?? '',
          }),
  };
  const sorted = [...choices].sort(([, a], [, b]) =>
    a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'store' ? -1 : 1,
  );
  return {
    options: [
      auto,
      ...sorted.map(([key, choice]) => ({
        id: key,
        title: choice.name,
        detail:
          choice.kind === 'store'
            ? ti('inventory.reorder.sourceStore')
            : ti('inventory.reorder.sourceSupplier'),
      })),
    ],
    choices,
  };
}

/** A typed number of days, or null when the box is empty; NaN when it is not 1 to `max`. */
function daysOf(text: string, max: number): number | null {
  if (text.trim() === '') return null;
  const days = Number(text);
  return Number.isInteger(days) && days >= 1 && days <= max ? days : Number.NaN;
}

/**
 * What "Pesan saat sisa" saves: the number typed, null for Bolusi's (a part ordered again), nothing
 * when the number shown was not touched, so a form opened for another setting leaves it counted by
 * Bolusi, also for a part with no sales yet, whose number is 0.
 */
export function typedMinimum(
  row: Pick<ReorderRow, 'set'>,
  shown: string,
  text: string,
): number | null | undefined | 'bad' {
  if (text === shown) return row.set === 0 ? null : undefined;
  const typed = parseMinimum(text);
  return typed === null || typed === 0 ? 'bad' : typed;
}

export interface ReorderForm {
  readonly runner: ActionRunner;
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** "Jangan dipesan lagi": the part is not ordered again. */
  readonly never: boolean;
  readonly setNever: (never: boolean) => void;
  /** Why the number cannot be saved, once a save was tried. */
  readonly error: string | undefined;
  /** The owner's own number (or never again) is set, so Bolusi's is offered back. */
  readonly offersWorked: boolean;
  readonly worked: number;
  /** "Pesan dari": `AUTO_SOURCE` or a source's key, among `sourceOptions`. */
  readonly source: string;
  readonly setSource: (key: string) => void;
  readonly sourceOptions: readonly PickOption[];
  /**
   * How long a supply from the source picked takes, for every part from it: the field's label, the
   * days typed, and what Bolusi works out; null while no source is known or the settings load.
   */
  readonly arrival: {
    readonly label: string;
    readonly hint: string;
    readonly text: string;
    readonly setText: (typed: string) => void;
    readonly error: string | undefined;
  } | null;
  /** The store's "Pesan tiap", for every part here; null while it loads. */
  readonly orderEvery: {
    readonly text: string;
    readonly setText: (typed: string) => void;
    readonly error: string | undefined;
  } | null;
  readonly dirty: boolean;
  readonly save: () => void;
  readonly useWorked: () => void;
}

const digits = (typed: string, length: number): string => typed.replace(/\D/g, '').slice(0, length);

/**
 * Changing a part's reordering: "Pesan saat sisa" (a number, never again, or back to Bolusi's), where
 * it is ordered from, how long a supply from there takes, and the store's "Pesan tiap". Only what
 * changed is saved. `onDone` runs after.
 */
export function useReorderForm(itemId: string, row: ReorderRow, onDone: () => void): ReorderForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const stores = useStores();
  const suppliers = useSupplierChoices();
  const settings = useReorderSources();
  const view = settings.status === 'ready' ? settings.data : null;
  const shown = String(row.set === 0 ? row.worked : row.orderAt);
  const [text, setText] = useState(shown);
  const [never, setNever] = useState(row.set === 0);
  const pinned = row.source?.pinned === true ? sourceKey(row.source) : AUTO_SOURCE;
  const [source, setSource] = useState(pinned);
  // The days typed per source, so going back to a source keeps what was typed for it.
  const [arrivalTyped, setArrivalTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const [everyTyped, setEveryTyped] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const minimum = never ? undefined : typedMinimum(row, shown, text);

  const { options, choices } = useMemo(
    () => sourceOptions(row, stores, suppliers, view?.sources ?? []),
    [row, stores, suppliers, view],
  );
  // The source a supply comes from with this pick: the one picked, or where it usually comes from.
  const target: (ReorderSource & { readonly name: string | null }) | null =
    source === AUTO_SOURCE ? row.lastSource : (choices.get(source) ?? null);
  const targetKey = target === null ? null : sourceKey(target);
  const known = view?.sources.find((one) => targetKey !== null && sourceKey(one) === targetKey);
  const learned = known?.learned ?? arrivalDays([], null);
  const arrivalSet = known?.arrival.from === 'set' ? known.arrival.days : null;
  const arrivalText =
    targetKey === null ? '' : (arrivalTyped.get(targetKey) ?? String(arrivalSet ?? learned.days));
  const arrivalDaysTyped = daysOf(arrivalText, MAX_ARRIVAL_DAYS);
  // The box shows the days counted now: unchanged, nothing is saved.
  const arrivalChanged =
    targetKey !== null &&
    arrivalTyped.has(targetKey) &&
    (arrivalDaysTyped === null
      ? arrivalSet !== null
      : arrivalDaysTyped !== (arrivalSet ?? learned.days));
  const everyText = everyTyped ?? String(view?.orderEveryDays ?? DEFAULT_ORDER_EVERY_DAYS);
  const everyDays = daysOf(everyText, MAX_ORDER_EVERY_DAYS);
  const everyChanged =
    view !== null &&
    everyTyped !== null &&
    (everyDays === null ? view.orderEverySet : everyDays !== view.orderEveryDays);
  const sourceChanged = source !== pinned;
  const minimumChanged = never !== (row.set === 0) || text !== shown;
  const targetName =
    target === null ? null : (choices.get(sourceKey(target))?.name ?? target.name ?? null);

  const send = (minimum: number | null | undefined): void => {
    void runner
      .run(async () => {
        if (sourceChanged) {
          const pick = source === AUTO_SOURCE ? null : (choices.get(source) ?? null);
          await runtime.run('setReorderSource', {
            itemId,
            source: pick === null ? null : { kind: pick.kind, id: pick.id },
          });
        }
        if (arrivalChanged && target !== null) {
          await runtime.run('setArrivalDays', {
            source: { kind: target.kind, id: target.id },
            days: arrivalDaysTyped,
          });
        }
        if (everyChanged) await runtime.run('setOrderEvery', { days: everyDays });
        if (minimum !== undefined) await runtime.run('setMinimum', { itemId, minimum });
        return true;
      })
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  const arrivalBad = Number.isNaN(arrivalDaysTyped);
  const everyBad = Number.isNaN(everyDays);
  return {
    runner,
    text,
    setText: (typed) => setText(digits(typed, 4)),
    never,
    setNever,
    error: attempted && minimum === 'bad' ? ti('inventory.reorder.bad') : undefined,
    offersWorked: row.set !== null,
    worked: row.worked,
    source,
    setSource,
    sourceOptions: options,
    arrival:
      never || targetKey === null || targetName === null || view === null
        ? null
        : {
            label: ti('inventory.reorder.arrivalField', { name: targetName }),
            hint: `${ti('inventory.reorder.arrivalFor', { name: targetName })} ${
              learned.from === 'learned'
                ? ti('inventory.reorder.arrivalLearned', {
                    count: learned.supplies,
                    days: learned.days,
                  })
                : ti('inventory.reorder.arrivalDefault', { days: learned.days })
            }`,
            text: arrivalText,
            setText: (typed) =>
              setArrivalTyped(new Map(arrivalTyped).set(targetKey, digits(typed, 2))),
            error:
              attempted && arrivalBad
                ? ti('inventory.reorder.daysBad', { max: MAX_ARRIVAL_DAYS })
                : undefined,
          },
    orderEvery:
      never || view === null
        ? null
        : {
            text: everyText,
            setText: (typed) => setEveryTyped(digits(typed, 2)),
            error:
              attempted && everyBad
                ? ti('inventory.reorder.daysBad', { max: MAX_ORDER_EVERY_DAYS })
                : undefined,
          },
    dirty: minimumChanged || sourceChanged || arrivalChanged || everyChanged,
    save: () => {
      if (runner.busy) return;
      if (never) {
        if (row.set === 0) onDone();
        else send(0);
        return;
      }
      if (minimum === 'bad' || arrivalBad || everyBad) {
        setAttempted(true);
        return;
      }
      if (minimum === undefined && !sourceChanged && !arrivalChanged && !everyChanged) {
        onDone();
        return;
      }
      send(minimum);
    },
    useWorked: () => {
      if (!runner.busy) send(null);
    },
  };
}
