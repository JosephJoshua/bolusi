// Many ticked items at once, the same on the phone and the PC: move them to another category,
// archive them, make archived ones active again, or stop ordering them ("Jangan dipesan lagi") and
// start again. Each item is its own `editItem` or `setMinimum`, checked by the server like a single
// change, and Batalkan puts every one back as it was. The screens only draw it.
import { useState } from 'react';

import { useBulkRunner, useDoneNote, type BulkOutcome, type BulkRow } from '../screen-kit/index.js';

import { formatNamesItem } from './categories.js';
import { ti } from './i18n.js';
import { itemDetails, type CategoryRow, type ItemDetailRow } from './queries.js';
import { reordersOf } from './reorder-view.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

/** Where ticked items go: a category, or none. */
export type MoveTarget = CategoryRow | null;

/** How many of `items` hold details the target category has no field for (they would be dropped). */
export function losingValues(items: readonly ItemDetailRow[], target: MoveTarget): number {
  const kept = new Set((target?.fields ?? []).map((field) => field.id));
  return items.filter(
    (item) =>
      item.categoryId !== (target?.id ?? null) &&
      Object.entries(item.values).some(([id, values]) => values.length > 0 && !kept.has(id)),
  ).length;
}

/**
 * An item's details for `editItem` with only the category changed. The new category names it only
 * when that says as much as before; else the name it has stays, as a typed one.
 */
export function movedDetails(item: ItemDetailRow, target: MoveTarget) {
  const details = itemDetails(item);
  const nameAuto =
    item.nameAuto &&
    target !== null &&
    losingValues([item], target) === 0 &&
    formatNamesItem(target, item.values, item.models);
  return {
    ...details,
    categoryId: target?.id ?? null,
    nameAuto,
    name: nameAuto ? '' : item.name,
  };
}

export function useItemsBulk(onDone: (outcome: BulkOutcome) => void) {
  const runtime = useInventoryRuntime();
  const bulk = useBulkRunner();
  const { say } = useDoneNote();
  const [reloadNonce, setReloadNonce] = useState(0);
  const categories = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', {})).rows,
    `items.bulk.categories:${String(reloadNonce)}`,
  );

  const read = async (itemId: string): Promise<ItemDetailRow> => {
    const row = (await runtime.query('getItem', { itemId })).rows[0];
    if (row === undefined) throw new Error('ENTITY_NOT_FOUND');
    return row;
  };
  const save = (item: ItemDetailRow, details: ReturnType<typeof itemDetails>, archived: boolean) =>
    runtime.run('editItem', { itemId: item.id, archived, ...details });

  /** Runs `change` on each item; says `message` for those changed, with Batalkan for them all. */
  const each = (
    items: readonly BulkRow[],
    change: (
      item: ItemDetailRow,
    ) => { details: ReturnType<typeof itemDetails>; archived: boolean } | null,
    message: (count: number) => string,
  ): void => {
    const before = new Map<string, ItemDetailRow>();
    void bulk
      .run(items, async (itemId) => {
        const item = await read(itemId);
        const next = change(item);
        // Already as asked: nothing to change, and nothing to take back.
        if (next === null) return;
        await save(item, next.details, next.archived);
        before.set(itemId, item);
      })
      .then((outcome) => {
        if (outcome === null) return;
        if (before.size > 0) {
          say(
            message(before.size),
            async () => {
              let failure: unknown = undefined;
              for (const item of before.values()) {
                try {
                  await save(item, itemDetails(item), item.archived);
                } catch (error) {
                  failure ??= error;
                }
              }
              if (failure !== undefined) throw failure;
            },
            [...before.keys()],
          );
        }
        onDone(outcome);
      });
  };

  /** A move that would drop details some items hold, waiting for a yes. */
  const [losing, setLosing] = useState<{
    items: readonly BulkRow[];
    target: MoveTarget;
    count: number;
  } | null>(null);
  const move = (items: readonly BulkRow[], target: MoveTarget): void => {
    setLosing(null);
    each(
      items,
      (item) =>
        item.categoryId === (target?.id ?? null)
          ? null
          : { details: movedDetails(item, target), archived: item.archived },
      (count) =>
        ti('inventory.many.moved', {
          count,
          name: target?.name ?? ti('inventory.list.noCategory'),
        }),
    );
  };

  /**
   * "Jangan dipesan lagi" (`never`) sets each part's "Pesan saat sisa" to 0; "Pesan lagi" takes that
   * away, so Bolusi's number counts again. Batalkan puts back each part's own number.
   */
  const setNeverOrdered = (items: readonly BulkRow[], never: boolean): void => {
    const before = new Map<string, number | null>();
    void (async () => {
      const now = runtime.now?.() ?? Date.now();
      const pins = await reordersOf(
        runtime,
        items.map((row) => row.id),
        now,
      ).catch(() => new Map());
      const outcome = await bulk.run(items, async (itemId) => {
        const pin: number | null = pins.get(itemId)?.set ?? null;
        // Already as asked: nothing to change, and nothing to take back.
        if ((pin === 0) === never) return;
        await runtime.run('setMinimum', { itemId, minimum: never ? 0 : null });
        before.set(itemId, pin);
      });
      if (outcome === null) return;
      if (before.size > 0) {
        say(
          ti(never ? 'inventory.many.neverDone' : 'inventory.many.againDone', {
            count: before.size,
          }),
          async () => {
            let failure: unknown = undefined;
            for (const [itemId, minimum] of before) {
              try {
                await runtime.run('setMinimum', { itemId, minimum });
              } catch (error) {
                failure ??= error;
              }
            }
            if (failure !== undefined) throw failure;
          },
          [...before.keys()],
        );
      }
      onDone(outcome);
    })();
  };

  return {
    bulk,
    categories,
    setNeverOrdered,
    retryCategories: () => setReloadNonce((n) => n + 1),
    losing,
    /** Moves the items to `target`, first asking when some would lose details there. */
    pickMove: (items: readonly BulkRow[], target: MoveTarget): void => {
      void Promise.all(items.map((row) => read(row.id).catch(() => null))).then((found) => {
        const count = losingValues(
          found.filter((item): item is ItemDetailRow => item !== null),
          target,
        );
        if (count === 0) move(items, target);
        else setLosing({ items, target, count });
      });
    },
    confirmMove: (): void => {
      if (losing !== null) move(losing.items, losing.target);
    },
    cancelMove: () => setLosing(null),
    setArchived: (items: readonly BulkRow[], archived: boolean): void =>
      each(
        items,
        (item) => (item.archived === archived ? null : { details: itemDetails(item), archived }),
        (count) => ti(archived ? 'inventory.many.archived' : 'inventory.many.restored', { count }),
      ),
  };
}
