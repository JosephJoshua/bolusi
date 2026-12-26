// Many ticked items at once, the same on the phone and the PC: move them to another category,
// archive them, make archived ones active again, or stop ordering them ("Jangan dipesan lagi") and
// start again. Each item is its own `editItem` or `setMinimum`, checked by the server like a single
// change; a product's options change category in one `moveOptions`, since they share it. Batalkan
// puts every one back as it was. The screens only draw it.
import { useState } from 'react';

import { useBulkRunner, useDoneNote, type BulkOutcome, type BulkRow } from '../screen-kit/index.js';

import { formatNamesItem, stockedField, valueKey } from './categories.js';
import { ti } from './i18n.js';
import { itemDetails, type CategoryRow, type ItemDetailRow } from './queries.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import { reordersOf } from './reorder-view.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

/** Where ticked items go: a category, or none. */
export type MoveTarget = CategoryRow | null;

/**
 * Whether the target tells options apart by the same field as the item's category does ("Warna"),
 * so an option stays the option it is there.
 */
export function sameStockedField(item: ItemDetailRow, target: MoveTarget): boolean {
  const from = item.category === null ? null : stockedField(item.category);
  const to = target === null ? null : stockedField(target);
  return from !== null && to !== null && valueKey(from.label) === valueKey(to.label);
}

/** The item's values with its option's under the target's field for it, where there is one. */
function carriedValues(item: ItemDetailRow, target: MoveTarget): ItemDetailRow['values'] {
  if (!sameStockedField(item, target)) return item.values;
  const from = stockedField(item.category!)!.id;
  const { [from]: option, ...rest } = item.values;
  return option === undefined ? rest : { ...rest, [stockedField(target!)!.id]: option };
}

/** How many of `items` hold details the target category has no field for (they would be dropped). */
export function losingValues(items: readonly ItemDetailRow[], target: MoveTarget): number {
  const kept = new Set((target?.fields ?? []).map((field) => field.id));
  return items.filter(
    (item) =>
      item.categoryId !== (target?.id ?? null) &&
      Object.entries(carriedValues(item, target)).some(
        ([id, values]) => values.length > 0 && !kept.has(id),
      ),
  ).length;
}

/**
 * An item's details for `editItem` with only the category changed. The new category names it only
 * when that says as much as before; else the name it has stays, as a typed one.
 */
export function movedDetails(item: ItemDetailRow, target: MoveTarget) {
  const values = carriedValues(item, target);
  const nameAuto =
    item.nameAuto &&
    target !== null &&
    losingValues([item], target) === 0 &&
    formatNamesItem(target, values, item.models);
  return {
    ...itemDetails(item),
    values: Object.fromEntries(Object.entries(values).map(([id, v]) => [id, [...v]])),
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

  /** The product's options that move with it: archived ones whose value is in use again stay. */
  const optionsOf = async (productId: string): Promise<ItemDetailRow[]> => {
    const { rows } = await runtime.query('productOptions', { productIds: [productId] });
    const options = await Promise.all(rows.map((row) => read(row.id)));
    const valueOf = (item: ItemDetailRow): string => {
      const field = item.category === null ? null : stockedField(item.category);
      return valueKey(field === null ? '' : (item.values[field.id]?.[0] ?? ''));
    };
    const active = options.filter((item) => !item.archived);
    const held = new Set(active.map(valueOf));
    return [...active, ...options.filter((item) => item.archived && !held.has(valueOf(item)))];
  };
  const saveOptions = (
    items: readonly ItemDetailRow[],
    categoryId: string,
    detailsOf: (item: ItemDetailRow) => ReturnType<typeof itemDetails>,
  ) =>
    runtime.run('moveOptions', {
      categoryId,
      options: items.map((item) => {
        const { name, nameAuto, code, barcode, values, tags, fits } = detailsOf(item);
        return {
          name,
          nameAuto,
          code,
          barcode,
          values,
          tags,
          fits,
          itemId: item.id,
          archived: item.archived,
        };
      }),
    });

  /** Changes made, and how they are taken back. */
  interface Changed {
    readonly ids: readonly string[];
    readonly undo: () => Promise<unknown>;
  }
  const changeOne = async (
    item: ItemDetailRow,
    details: ReturnType<typeof itemDetails>,
    archived: boolean,
  ): Promise<Changed> => {
    await save(item, details, archived);
    return { ids: [item.id], undo: () => save(item, itemDetails(item), item.archived) };
  };

  /** Runs `change` on each item; says `message` for those changed, with Batalkan for them all. */
  const each = (
    items: readonly BulkRow[],
    change: (item: ItemDetailRow) => Promise<Changed | null>,
    message: (count: number) => string,
  ): void => {
    const made: Changed[] = [];
    void bulk
      .run(items, async (itemId) => {
        const next = await change(await read(itemId));
        // Already as asked: nothing to change, and nothing to take back.
        if (next !== null) made.push(next);
      })
      .then((outcome) => {
        if (outcome === null) return;
        const ids = made.flatMap((one) => one.ids);
        if (ids.length > 0) {
          say(
            message(ids.length),
            async () => {
              let failure: unknown = undefined;
              for (const { undo } of made) {
                try {
                  await undo();
                } catch (error) {
                  failure ??= error;
                }
              }
              if (failure !== undefined) throw failure;
            },
            ids,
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
      async (item) => {
        if (item.categoryId === (target?.id ?? null)) return null;
        if (item.productId === null) {
          return changeOne(item, movedDetails(item, target), item.archived);
        }
        if (target === null || !sameStockedField(item, target)) {
          throw INVENTORY_REFUSALS.refuse('optionsNeedField');
        }
        // Its options move with it, ticked or not: the ones ticked too are there by their turn.
        const options = await optionsOf(item.productId);
        await saveOptions(options, target.id, (option) => movedDetails(option, target));
        return {
          ids: options.map((option) => option.id),
          undo: () => saveOptions(options, item.categoryId!, itemDetails),
        };
      },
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
      void (async () => {
        const moving = new Map<string, ItemDetailRow>();
        for (const row of items) {
          if (moving.has(row.id)) continue;
          const item = await read(row.id).catch(() => null);
          if (item === null) continue;
          // An option the category cannot keep stays where it is, so it loses nothing.
          if (item.productId !== null && !sameStockedField(item, target)) continue;
          const together =
            item.productId === null ? [item] : await optionsOf(item.productId).catch(() => [item]);
          for (const one of together) moving.set(one.id, one);
        }
        const count = losingValues([...moving.values()], target);
        if (count === 0) move(items, target);
        else setLosing({ items, target, count });
      })();
    },
    confirmMove: (): void => {
      if (losing !== null) move(losing.items, losing.target);
    },
    cancelMove: () => setLosing(null),
    setArchived: (items: readonly BulkRow[], archived: boolean): void =>
      each(
        items,
        async (item) =>
          item.archived === archived ? null : changeOne(item, itemDetails(item), archived),
        (count) => ti(archived ? 'inventory.many.archived' : 'inventory.many.restored', { count }),
      ),
  };
}
