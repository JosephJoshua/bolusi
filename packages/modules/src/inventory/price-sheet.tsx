// "Ubah harga" and "Isi harga": the sell prices of many items on one sheet, the same on the phone
// and the PC. An item has a row; the options of one product share its price and so its row, and an
// option priced apart from its product has its own. Only changed prices are saved, in runs, so one
// item the device refuses does not hold up the rest. Each app only draws it.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { formatMoney, formatNumber, translateFailure } from '@bolusi/i18n';
import { useEffect, useMemo, useState } from 'react';

import type { QueryState } from '../screen-kit/index.js';
import { useDoneNote } from '../screen-kit/index.js';
import { MAX_ITEMS_PRICED } from '../sales/commands.js';
import { MAX_PRICES_PER_SAVE, MAX_SELL_PRICE } from '../sales/constants.js';
import { tsales } from '../sales/i18n.js';
import {
  priceDrafts,
  priceEditors,
  readPriceLines,
  type PriceEdit,
  type PriceLine,
  type PriceList,
} from '../sales/item-prices.js';
import { useOptionalSalesRuntime, useSalesRuntime } from '../sales/runtime.js';

import { readAmount, type CellProblem } from './bulk-entry.js';
import { stockedField, withoutValue } from './categories.js';
import { INVENTORY_PERMISSION } from './constants.js';
import { ti } from './i18n.js';
import { costFar } from './odd-cost.js';
import type { ItemRow, OptionRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

/** Items one sheet holds: what its reads take at once. */
export const MAX_SHEET_ITEMS = 200;

export type PricedItem = Pick<ItemRow, 'id' | 'name' | 'code' | 'productId'>;

/** Which list "Ubah harga" changes for this person: the business's, else their store's; or none. */
export function usePriceSheetList(): PriceList | null {
  const sales = useOptionalSalesRuntime();
  return sales === null ? null : (priceEditors(sales)[0] ?? null);
}

/** One row as read: an item, a product with all its options, or an option priced apart. */
export interface PriceSheetSource {
  /** What the prices are kept under: the item's id, or its product's. */
  readonly id: string;
  readonly name: string;
  /** The names a pasted line may call it by. */
  readonly names: readonly string[];
  readonly edit: PriceEdit;
  readonly lines: readonly PriceLine[];
  /** What it costs this store; the dearest option's; null when unread or unknown. */
  readonly cost: number | null;
}

/** The rows for `items`, in their order. `options` are every option of the products among them. */
export function priceSheetRows(
  items: readonly PricedItem[],
  list: PriceList,
  read: {
    readonly lines: ReadonlyMap<string, readonly PriceLine[]>;
    readonly averages: ReadonlyMap<string, number | null>;
    /** A product's name by its id. */
    readonly products: ReadonlyMap<string, string>;
  },
): PriceSheetSource[] {
  const costOf = (ids: readonly string[]): number | null => {
    const known = ids.flatMap((id) => read.averages.get(id) ?? []);
    return known.length === 0 ? null : Math.max(...known);
  };
  const rows: PriceSheetSource[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const lines = read.lines.get(item.id) ?? [];
    // On this sheet's own list: an option's price on the other one is not changed here.
    const own = list === 'list' ? 'optionList' : 'optionStore';
    const apart = item.productId !== null && lines.some((line) => line[own] !== null);
    const id = item.productId === null || apart ? item.id : item.productId;
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === item.id) {
      rows.push({
        id,
        name: item.name,
        names: item.code === null ? [item.name] : [item.name, item.code],
        edit: apart ? (list === 'list' ? 'option' : 'storeOption') : list,
        lines,
        cost: costOf([id]),
      });
      continue;
    }
    const options = items.filter(
      (other) =>
        other.productId === id &&
        !(read.lines.get(other.id) ?? []).some((line) => line[own] !== null),
    );
    const product = read.products.get(id) ?? item.name;
    rows.push({
      id,
      name: tsales('sales.prices.allOptions', { name: product }),
      // A supplier's list names the options; their shared price is this row's.
      names: [
        product,
        ...options.flatMap((one) => (one.code === null ? [one.name] : [one.name, one.code])),
      ],
      edit: list,
      lines: read.lines.get(id) ?? [],
      cost: costOf(options.map((option) => option.id)),
    });
  }
  return rows;
}

/** A sheet row's typed cells by column: `name`, `cost`, then each price category's id. */
export interface PriceSheetRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, string>>;
}

const shown = (price: number | null): string => (price === null ? '' : formatNumber(price));

function startRow(source: PriceSheetSource): PriceSheetRow {
  const prices = priceDrafts(source.edit, source.lines, source.cost).map(
    ({ categoryId, digits }) => [categoryId, shown(digits === '' ? null : Number(digits))] as const,
  );
  return {
    id: source.id,
    cells: { name: source.name, cost: shown(source.cost), ...Object.fromEntries(prices) },
  };
}

export interface PriceChange {
  readonly itemId: string;
  readonly categoryId: string;
  readonly price: number | null;
}

/** One row read: what it changes, what is wrong in which cell, and what each empty cell means. */
export interface ReadPriceRow {
  readonly changes: readonly PriceChange[];
  /** The prices those changes replace, to put back. */
  readonly before: readonly PriceChange[];
  readonly problems: Readonly<Record<string, CellProblem>>;
  readonly emptyMeans: Readonly<Record<string, number | null>>;
  /** A price typed now reads as a slip: under cost, or far from the one it replaces. */
  readonly doubtful: boolean;
}

export function readPriceRow(
  source: PriceSheetSource,
  start: PriceSheetRow,
  row: PriceSheetRow,
): ReadPriceRow {
  const problems: Record<string, CellProblem> = {};
  const typed: Record<string, string> = {};
  const changes: PriceChange[] = [];
  const before: PriceChange[] = [];
  for (const { categoryId } of source.lines) {
    const text = (row.cells[categoryId] ?? '').trim();
    const was = (start.cells[categoryId] ?? '').trim();
    const price = text === '' ? null : readAmount(text);
    const wrong =
      text === ''
        ? null
        : price === null
          ? ti('inventory.bulk.problem.amount')
          : price === 0
            ? ti('inventory.bulk.problem.priceZero')
            : price > MAX_SELL_PRICE
              ? ti('inventory.bulk.problem.tooMany', { max: formatMoney(MAX_SELL_PRICE) })
              : null;
    typed[categoryId] = wrong !== null || price === null ? '' : String(price);
    if (wrong !== null) {
      problems[categoryId] = { tone: 'danger', message: wrong };
      continue;
    }
    const old = was === '' ? null : readAmount(was);
    if (price === old) continue;
    changes.push({ itemId: source.id, categoryId, price });
    before.push({ itemId: source.id, categoryId, price: old });
  }
  const drafts = priceDrafts(source.edit, source.lines, source.cost, typed);
  let doubtful = false;
  for (const draft of drafts) {
    if (problems[draft.categoryId] !== undefined) continue;
    // Said only of a price typed now: one that was already so is no news.
    if (!changes.some((change) => change.categoryId === draft.categoryId)) continue;
    const old = before.find((change) => change.categoryId === draft.categoryId)?.price ?? null;
    const now = changes.find((change) => change.categoryId === draft.categoryId)?.price ?? null;
    const slip =
      draft.belowCost ??
      (old !== null && now !== null && costFar(now, old)
        ? ti('inventory.priceSheet.far', { amount: formatMoney(old) })
        : null);
    if (slip !== null) doubtful = true;
    const message =
      slip ??
      (draft.storeNow === null
        ? null
        : tsales('sales.prices.storeNow', { amount: formatMoney(draft.storeNow) }));
    if (message !== null) problems[draft.categoryId] = { tone: 'warning', message };
  }
  return {
    changes,
    before,
    problems,
    emptyMeans: Object.fromEntries(drafts.map((d) => [d.categoryId, d.emptyMeans])),
    doubtful,
  };
}

/** Rows gathered into saves the device takes: so many items, and so many prices, in each. */
export function priceBatches<T extends { readonly changes: readonly PriceChange[] }>(
  rows: readonly T[],
): T[][] {
  const batches: T[][] = [];
  let prices = 0;
  for (const row of rows) {
    const last = batches.at(-1);
    if (
      last === undefined ||
      last.length >= MAX_ITEMS_PRICED ||
      prices + row.changes.length > MAX_PRICES_PER_SAVE
    ) {
      batches.push([row]);
      prices = row.changes.length;
    } else {
      last.push(row);
      prices += row.changes.length;
    }
  }
  return batches;
}

export interface PriceSheet {
  readonly query: QueryState<readonly PriceSheetSource[]>;
  readonly retry: () => void;
  readonly list: PriceList;
  readonly categories: readonly Pick<PriceLine, 'categoryId' | 'name' | 'isUmum'>[];
  /** Whether the person may see what each item costs. */
  readonly costs: boolean;
  readonly rows: readonly PriceSheetRow[];
  readonly setRows: (rows: readonly PriceSheetRow[]) => void;
  readonly setPrice: (rowId: string, categoryId: string, text: string) => void;
  readonly namesOf: (rowId: string) => readonly string[];
  /** Each row read, by its id. */
  readonly read: ReadonlyMap<string, ReadPriceRow>;
  /** Rows with a price to save. */
  readonly changed: number;
  /** Rows with a price that reads as a slip. */
  readonly doubtful: number;
  readonly dirty: boolean;
  readonly busy: boolean;
  /** Why the device refused a row's save, by row id. */
  readonly refused: ReadonlyMap<string, string>;
  /** After a save that left rows behind: how many. */
  readonly left: string | null;
  /** Changes when prices were saved, so the sheet's undo starts over. */
  readonly saves: number;
  readonly save: () => Promise<void>;
}

const NO_SOURCES: readonly PriceSheetSource[] = [];

/** The sheet for `items`; `onSaved` is called once every changed price is saved. */
export function usePriceSheet(
  items: readonly PricedItem[],
  list: PriceList,
  onSaved: () => void,
): PriceSheet {
  const inventory = useInventoryRuntime();
  const sales = useSalesRuntime();
  const costs = inventory.hasPermission(INVENTORY_PERMISSION.readCost);
  const { say } = useDoneNote();

  const [attempt, setAttempt] = useState(0);
  const query = useInventoryQuery<readonly PriceSheetSource[]>(
    async (rt) => {
      if (items.length === 0) return [];
      const itemIds = items.map((item) => item.id);
      const productIds = [...new Set(items.flatMap((item) => item.productId ?? []))];
      const [lines, averages, options, categories] = await Promise.all([
        readPriceLines(sales, [...itemIds, ...productIds]),
        costs ? rt.query('averageCosts', { itemIds }).then((page) => page.rows) : [],
        productIds.length === 0
          ? ([] as readonly OptionRow[])
          : rt.query('productOptions', { productIds }).then((page) => page.rows),
        rt.query('listCategories', { includeArchived: true }).then((page) => page.rows),
      ]);
      const fields = new Map(categories.map((row) => [row.id, stockedField(row)]));
      const products = new Map<string, string>();
      for (const option of options) {
        if (option.productId === null || products.has(option.productId)) continue;
        const field = option.categoryId === null ? null : (fields.get(option.categoryId) ?? null);
        const value = field === null ? undefined : option.values[field.id]?.[0];
        products.set(
          option.productId,
          value === undefined ? option.name : withoutValue(option.name, value),
        );
      }
      return priceSheetRows(items, list, {
        lines,
        averages: new Map(averages.map((row) => [row.itemId, row.average])),
        products,
      });
    },
    `priceSheet:${String(attempt)}:${list}:${String(costs)}:${items.map((item) => item.id).join(',')}`,
  );

  // Read once: a sync while the sheet is open must not turn an untouched cell into a change.
  const [sources, setSources] = useState<readonly PriceSheetSource[] | null>(null);
  const [start, setStart] = useState<ReadonlyMap<string, PriceSheetRow>>(new Map());
  const [rows, setRows] = useState<readonly PriceSheetRow[]>([]);
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<string | null>(null);
  const [saves, setSaves] = useState(0);
  const first = query.status === 'ready' ? query.data : null;
  useEffect(() => {
    if (first === null || sources !== null) return;
    const started = first.map(startRow);
    setSources(first);
    setStart(new Map(started.map((row) => [row.id, row])));
    setRows(started);
  }, [first, sources]);

  const shownSources = sources ?? NO_SOURCES;
  const read = useMemo(() => {
    const byId = new Map(shownSources.map((source) => [source.id, source]));
    return new Map(
      rows.flatMap((row) => {
        const source = byId.get(row.id);
        const from = start.get(row.id);
        return source === undefined || from === undefined
          ? []
          : [[row.id, readPriceRow(source, from, row)] as const];
      }),
    );
  }, [rows, shownSources, start]);
  const changed = [...read].filter(([, row]) => row.changes.length > 0);
  const wrong = [...read.values()].filter((row) =>
    Object.values(row.problems).some((problem) => problem.tone === 'danger'),
  ).length;

  const change = (next: readonly PriceSheetRow[]): void => {
    setRows(next);
    setLeft(null);
    if (refused.size === 0) return;
    // A refused row that was changed may be fine now: the next save says.
    const same = new Set(next.filter((row) => rows.includes(row)).map((row) => row.id));
    setRefused(new Map([...refused].filter(([id]) => same.has(id))));
  };

  const send = (prices: readonly PriceChange[]): Promise<unknown> =>
    list === 'list'
      ? sales.run('setManyPrices', { prices: [...prices] })
      : sales.run('setStorePrices', { prices: [...prices] });

  const save = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setLeft(null);
    const saved: { id: string; before: readonly PriceChange[]; row: PriceSheetRow }[] = [];
    const failed = new Map<string, string>();
    const asked = changed.map(([id, row]) => ({
      ...row,
      id,
      row: rows.find((one) => one.id === id)!,
    }));
    for (const batch of priceBatches(asked)) {
      try {
        await send(batch.flatMap((row) => row.changes));
        saved.push(...batch);
      } catch {
        // One save is all or none: find the items the device refuses, and save the rest.
        for (const one of batch) {
          try {
            await send(one.changes);
            saved.push(one);
          } catch (error) {
            failed.set(
              one.id,
              translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
            );
          }
        }
      }
    }
    setStart((current) => new Map([...current, ...saved.map((one) => [one.id, one.row] as const)]));
    setRefused(failed);
    setSaves((n) => n + 1);
    setBusy(false);
    if (saved.length > 0) {
      say(
        ti('inventory.priceSheet.saved', { count: saved.length }),
        async () => {
          const back = saved.map((one) => ({ changes: one.before }));
          for (const batch of priceBatches(back)) await send(batch.flatMap((row) => row.changes));
        },
        saved.map((one) => one.id),
      );
    }
    const stuck = failed.size + wrong;
    if (stuck > 0) setLeft(ti('inventory.priceSheet.left', { count: stuck }));
    else onSaved();
  };

  return {
    query:
      sources === null
        ? query.status === 'ready'
          ? { status: 'loading' }
          : query
        : { status: 'ready', data: sources },
    retry: () => setAttempt((n) => n + 1),
    list,
    categories: shownSources[0]?.lines ?? [],
    costs,
    rows,
    setRows: change,
    setPrice: (rowId, categoryId, text) =>
      change(
        rows.map((row) =>
          row.id === rowId ? { ...row, cells: { ...row.cells, [categoryId]: text } } : row,
        ),
      ),
    namesOf: (rowId) => shownSources.find((source) => source.id === rowId)?.names ?? [],
    read,
    changed: changed.length,
    doubtful: changed.filter(([, row]) => row.doubtful).length,
    dirty: changed.length > 0 || wrong > 0,
    busy,
    refused,
    left,
    saves,
    save,
  };
}
