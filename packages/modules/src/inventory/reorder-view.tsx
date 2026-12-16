// A part's reordering in this store, on the phone and the PC (reorder.ts): how long it lasts, what
// to order, where from and how soon it arrives, and the form for the owner's "Pesan saat sisa" (or
// never again). The screens only draw them.
import { useState } from 'react';

import { joinFactsWhole } from '@bolusi/i18n';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { parseMinimum } from './constants.js';
import { ti } from './i18n.js';
import type { ItemPack } from './item-pack.js';
import type { ItemRow, ReorderRow } from './queries.js';
import { REORDER_USE_DAYS } from './reorder.js';
import { useInventoryQuery, useInventoryRuntime, type InventoryRuntime } from './runtime.js';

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
  const value =
    row.set === 0
      ? ti('inventory.reorder.neverState')
      : row.needed && row.qty > 0
        ? orderText(row.qty, pack)
        : row.needed
          ? ti('inventory.reorder.drafted')
          : row.perDay === 0 && row.set === null
            ? ti('inventory.reorder.unused', { days: REORDER_USE_DAYS })
            : (lasts ?? ti('inventory.reorder.enough'));
  const facts = [
    // At zero the stock and its chip already say "Stok habis".
    row.needed && row.onHand > 0 && lasts !== null ? lasts : '',
    row.used > 0 ? ti('inventory.reorder.used', { count: row.used, days: REORDER_USE_DAYS }) : '',
    row.set === 0 ? '' : sourceFact(row),
    row.set === 0 || row.orderAt === 0
      ? ''
      : ti('inventory.reorder.orderAt', { count: row.orderAt }),
  ].filter((fact) => fact !== '');
  return { value, facts };
}

/** "Dari Gudang Jakarta, sampai ±10 hari", or how long a supply takes when its source is unknown. */
function sourceFact(row: ReorderRow): string {
  const days =
    row.arrival.from === 'set'
      ? ti('inventory.reorder.arrivesSet', { count: row.arrival.days })
      : ti('inventory.reorder.arrives', { count: row.arrival.days });
  return row.source?.name == null
    ? days
    : ti('inventory.reorder.from', { name: row.source.name, arrives: days });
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
  readonly dirty: boolean;
  readonly save: () => void;
  readonly useWorked: () => void;
}

/** Changing "Pesan saat sisa": a number, never again, or back to Bolusi's. `onDone` runs after. */
export function useReorderForm(itemId: string, row: ReorderRow, onDone: () => void): ReorderForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [text, setText] = useState(row.set === 0 ? String(row.worked) : String(row.orderAt));
  const [never, setNever] = useState(row.set === 0);
  const [attempted, setAttempted] = useState(false);
  const parsed = parseMinimum(text);
  const valid = parsed !== null && parsed > 0;

  const send = (value: number | null): void => {
    void runner
      .run(() => runtime.run('setMinimum', { itemId, minimum: value }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  return {
    runner,
    text,
    setText: (typed) => setText(typed.replace(/\D/g, '').slice(0, 4)),
    never,
    setNever,
    error: attempted && !never && !valid ? ti('inventory.reorder.bad') : undefined,
    offersWorked: row.set !== null,
    worked: row.worked,
    dirty: never !== (row.set === 0) || (!never && text !== String(row.orderAt)),
    save: () => {
      if (runner.busy) return;
      if (never) {
        if (row.set === 0) onDone();
        else send(0);
        return;
      }
      if (!valid) {
        setAttempted(true);
        return;
      }
      // The same number as now changes nothing.
      if (parsed === row.orderAt && row.set !== null) {
        onDone();
        return;
      }
      send(parsed);
    },
    useWorked: () => {
      if (!runner.busy) send(null);
    },
  };
}
