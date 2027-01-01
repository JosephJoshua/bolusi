// The PC's sheet for entering many items at once (bulk-entry.ts reads each row): the chosen
// category, the rows, the phone catalog's answer for each phone typed, and saving the ready rows in
// runs of `addItems`, so a thousand rows go in without one bad row holding up the rest. Rows that
// were saved leave the sheet; a row the device refused stays, saying why.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { translateFailure } from '@bolusi/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';

import { categoryName } from '../sales/category-settings.js';
import { priceEditors } from '../sales/item-prices.js';
import { useOptionalSalesRuntime } from '../sales/runtime.js';
import { compactModel } from '../shared/model-key.js';
import {
  bulkColumns,
  splitList,
  readRow,
  type CellProblem,
  type BulkColumn,
  type BulkPriceCategory,
  type FitMatch,
  type ReadRow,
} from './bulk-entry.js';
import { valueKey } from './categories.js';
import { INVENTORY_PERMISSION, MAX_ITEMS_PER_ADD, TAG_FACET } from './constants.js';
import { ti } from './i18n.js';
import type { CategoryRow, FacetValueRow, SameItemRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

export interface BulkRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, string>>;
}

let rowSeq = 0;
export const newBulkRow = (): BulkRow => ({ id: `bulk${String((rowSeq += 1))}`, cells: {} });

export interface BulkProgress {
  readonly done: number;
  readonly total: number;
}

export interface BulkEntry {
  readonly categories: readonly CategoryRow[];
  readonly category: CategoryRow | null;
  readonly pickCategory: (categoryId: string | null) => void;
  readonly columns: readonly BulkColumn[];
  readonly rows: readonly BulkRow[];
  readonly setRows: (rows: readonly BulkRow[]) => void;
  /** Each row read, in the rows' order. */
  readonly read: readonly ReadRow[];
  readonly filled: number;
  readonly ready: number;
  /** Values to offer while typing in a column, most used first. */
  readonly suggestions: (column: BulkColumn) => readonly string[];
  /** Why the device refused a row's save, by row id. */
  readonly refused: ReadonlyMap<string, string>;
  readonly canCount: boolean;
  /** Set while saving. */
  readonly progress: BulkProgress | null;
  /** What the last save did, and which rows still keep it from being whole. */
  readonly notice: string | null;
  /** How many filled rows cannot be saved as they are. */
  readonly blocked: number;
  readonly clearNotice: () => void;
  /** Changes when saved rows leave the sheet, so the sheet's undo forgets them. */
  readonly saves: number;
  readonly save: () => Promise<void>;
}

/**
 * The catalog's answer for a typed phone: the same spelling, else the closest model. A model typed
 * with no maker is that phone only when one maker has it: "A5" may be Oppo's or Samsung's.
 */
export async function lookUpFit(
  search: (text: string, limit: number) => Promise<readonly { brand: string; model: string }[]>,
  typed: string,
): Promise<FitMatch> {
  const found = await search(typed, 20).catch(() => []);
  const key = compactModel(typed);
  const sameModel = found.filter((option) => compactModel(option.model) === key);
  const exact =
    found.find((option) => compactModel(option.brand, option.model) === key) ??
    (sameModel.length === 1 ? sameModel[0] : undefined);
  const pick = (o: { brand: string; model: string } | undefined) =>
    o === undefined ? null : { brand: o.brand, model: o.model };
  return { exact: pick(exact), near: exact === undefined ? pick(found[0]) : null };
}

/** Names or codes asked of the list at once: SQLite caps how many values one statement binds. */
const ASKED_AT_ONCE = 200;

/** The active items that already have a name or barcode of these rows, read once typing rests. */
function useSameItems(rows: readonly ReadRow[]): readonly SameItemRow[] {
  const [names, barcodes] = useMemo(() => {
    const filled = rows.filter((row) => row.filled);
    return [
      [...new Set(filled.map(rowName).filter((name) => name !== ''))],
      [...new Set(filled.flatMap(({ item }) => (item.barcode === null ? [] : [item.barcode])))],
    ];
  }, [rows]);
  const found = useInventoryQuery<readonly SameItemRow[]>(
    async (rt) => {
      const pages: SameItemRow[] = [];
      for (let at = 0; at < Math.max(names.length, barcodes.length); at += ASKED_AT_ONCE) {
        const page = await rt.query('sameItems', {
          names: names.slice(at, at + ASKED_AT_ONCE),
          barcodes: barcodes.slice(at, at + ASKED_AT_ONCE),
        });
        pages.push(...page.rows);
      }
      return pages;
    },
    `bulk.same:${JSON.stringify([names, barcodes])}`,
  );
  return found.status === 'ready' ? found.data : NO_ITEMS;
}
const NO_ITEMS: readonly SameItemRow[] = [];
const NO_PRICES: readonly BulkPriceCategory[] = [];

const rowName = (row: ReadRow): string => (row.item.nameAuto ? row.builtName : row.item.name);

/** Each row with a note where its name or barcode is another row's or already on the list. */
export function markRepeats(
  rows: readonly ReadRow[],
  onList: readonly SameItemRow[],
): readonly ReadRow[] {
  const key = (text: string | null): string => (text === null ? '' : valueKey(text));
  const names = new Map(onList.map((item) => [key(item.name), item.name]));
  const codes = new Map(onList.map((item) => [key(item.barcode), item.name]));
  const firstName = new Map<string, number>();
  const firstCode = new Map<string, number>();
  return rows.map((row, i) => {
    if (!row.filled) return row;
    const problems: Record<string, CellProblem> = { ...row.problems };
    const note = (
      column: 'name' | 'barcode',
      value: string,
      first: Map<string, number>,
      listed: ReadonlyMap<string, string>,
    ): void => {
      if (value === '') return;
      const before = first.get(value);
      if (before === undefined) first.set(value, i);
      if (problems[column] !== undefined) return;
      const item = listed.get(value);
      if (before !== undefined) {
        problems[column] = {
          tone: 'warning',
          message: ti('inventory.bulk.problem.sameAsRow', { n: before + 1 }),
        };
      } else if (item !== undefined) {
        problems[column] = {
          tone: 'warning',
          message: ti(
            column === 'name'
              ? 'inventory.bulk.problem.nameListed'
              : 'inventory.bulk.problem.barcodeListed',
            { name: item },
          ),
        };
      }
    };
    note('name', key(rowName(row)), firstName, names);
    note('barcode', key(row.item.barcode), firstCode, codes);
    return { ...row, problems };
  });
}

export function useBulkEntry(): BulkEntry {
  const runtime = useInventoryRuntime();
  const canCount = runtime.hasPermission(INVENTORY_PERMISSION.count);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly BulkRow[]>(() => [newBulkRow()]);
  const [strict, setStrict] = useState(false);
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const [progress, setProgress] = useState<BulkProgress | null>(null);
  // How many rows the last save put on the list; null before one is tried and once dismissed.
  const [saved, setSaved] = useState<number | null>(null);
  const [saves, setSaves] = useState(0);
  const [fits, setFits] = useState<ReadonlyMap<string, FitMatch>>(new Map());
  // One lookup per phone, kept as its promise so a save waits for one still under way.
  const asked = useRef(new Map<string, Promise<FitMatch>>());

  const categoryList = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', {})).rows,
    'bulk.categories',
  );
  const categories = categoryList.status === 'ready' ? categoryList.data : [];
  const category = categories.find((c) => c.id === categoryId) ?? null;
  const facetList = useInventoryQuery<readonly FacetValueRow[]>(
    async (rt) => [
      ...(categoryId === null
        ? []
        : (await rt.query('facetValues', { categoryId })).rows.filter(
            (row) => row.facet !== TAG_FACET,
          )),
      ...(await rt.query('facetValues', {})).rows.filter((row) => row.facet === TAG_FACET),
    ],
    `bulk.facets:${categoryId ?? ''}`,
  );
  const facets = facetList.status === 'ready' ? facetList.data : [];
  const canCost = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  // Prices go on the business's list, or in this store for whoever keeps only its own.
  const sales = useOptionalSalesRuntime();
  const priceList = sales === null ? null : (priceEditors(sales)[0] ?? null);
  const priced = useInventoryQuery<readonly BulkPriceCategory[]>(
    async () =>
      sales === null || priceList === null
        ? []
        : (await sales.query('priceCategories', {})).rows.map((row) => ({
            id: row.id,
            name: categoryName(row),
            isUmum: row.isUmum,
          })),
    `bulk.prices:${priceList ?? ''}`,
  );
  const priceCategories = priced.status === 'ready' ? priced.data : NO_PRICES;
  const columns = useMemo(
    () => bulkColumns(category, { count: canCount, cost: canCost, priceCategories }),
    [category, canCount, canCost, priceCategories],
  );

  // A field's own choices first, then what items already hold; tags as the list spells them.
  const known = useMemo(() => {
    const byFacet = new Map<string, string[]>();
    const add = (facet: string, value: string): void => {
      const list = byFacet.get(facet) ?? [];
      if (!list.some((v) => valueKey(v) === valueKey(value))) list.push(value);
      byFacet.set(facet, list);
    };
    for (const field of category?.fields ?? []) for (const o of field.options) add(field.id, o);
    for (const row of facets) add(row.facet, row.value);
    return byFacet;
  }, [category, facets]);
  const spellings = useMemo(() => {
    const map = new Map<string, string>();
    for (const [facet, values] of known) {
      for (const value of values) map.set(`${facet}\u0000${valueKey(value)}`, value);
    }
    return map;
  }, [known]);

  // Each phone typed in the sheet, looked up once in the catalog.
  const fitsColumn = columns.some((c) => c.kind === 'fits');
  const typedPhones = useMemo(() => {
    if (!fitsColumn) return [];
    const all = new Set<string>();
    for (const row of rows) for (const typed of splitList(row.cells['fits'] ?? '')) all.add(typed);
    return [...all];
  }, [rows, fitsColumn]);
  const lookUp = async (phones: readonly string[]): Promise<Map<string, FitMatch>> => {
    const search = runtime.searchModels;
    const found = new Map<string, FitMatch>();
    if (search === undefined) return found;
    let fresh = false;
    for (const typed of phones) {
      const key = compactModel(typed);
      let pending = asked.current.get(key);
      if (pending === undefined) {
        pending = lookUpFit(search, typed);
        asked.current.set(key, pending);
        fresh = true;
      }
      found.set(key, await pending);
    }
    if (fresh) setFits((current) => new Map([...current, ...found]));
    return found;
  };
  useEffect(() => {
    void lookUp(typedPhones);
  }, [typedPhones]);

  const readAll = (strictNow: boolean, known: ReadonlyMap<string, FitMatch>): ReadRow[] =>
    rows.map((row) =>
      readRow(row.cells, {
        category,
        columns,
        strict: strictNow,
        spelling: (facet, value) => spellings.get(`${facet}\u0000${valueKey(value)}`),
        fit: (typed) =>
          runtime.searchModels === undefined
            ? { exact: { brand: '', model: typed }, near: null }
            : known.get(compactModel(typed)),
      }),
    );
  const readRows = useMemo(
    () => readAll(strict, fits),
    [rows, category, columns, strict, spellings, fits],
  );
  const same = useSameItems(readRows);
  const read = useMemo(() => markRepeats(readRows, same), [readRows, same]);

  const save = async (): Promise<void> => {
    if (progress !== null) return;
    setStrict(true);
    setSaved(null);
    // Phones still being looked up are looked up first, so none is saved as typed by accident.
    const latest = new Map([...fits, ...(await lookUp(typedPhones))]);
    const now = readAll(true, latest);
    const ready = rows.map((row, i) => ({ row, read: now[i]! })).filter(({ read: r }) => r.ready);
    const waiting = now.filter((r) => r.filled && !r.ready).length;
    if (ready.length === 0) {
      setSaved(0);
      return;
    }
    setProgress({ done: 0, total: ready.length });
    const done = new Set<string>();
    const failed = new Map<string, string>();
    const send = (batch: typeof ready) =>
      runtime.run('addItems', {
        items: batch.map(({ read: r }) => r.item),
        priceList: priceList ?? 'list',
      });
    for (let at = 0; at < ready.length; at += MAX_ITEMS_PER_ADD) {
      const batch = ready.slice(at, at + MAX_ITEMS_PER_ADD);
      try {
        await send(batch);
        for (const { row } of batch) done.add(row.id);
      } catch {
        // One save is all or none: find the rows the device refuses, and save the rest.
        for (const one of batch) {
          try {
            await send([one]);
            done.add(one.row.id);
          } catch (error) {
            failed.set(
              one.row.id,
              translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
            );
          }
        }
      }
      setProgress({ done: done.size + failed.size, total: ready.length });
    }
    setRows((current) => {
      const kept = current.filter((row) => !done.has(row.id));
      return kept.length === 0 ? [newBulkRow()] : kept;
    });
    setRefused(failed);
    setSaves((n) => n + 1);
    setProgress(null);
    // The rows left are the ones to fix; nothing to say about them until saving is tried again.
    setStrict(failed.size > 0 || waiting > 0);
    setSaved(done.size);
  };

  // Counted from the sheet as it is now, so the notice and the foot of the sheet never disagree.
  const stuck = rows.flatMap((row, i) => {
    const r = read[i];
    if (r === undefined || !r.filled) return [];
    const red = Object.values(r.problems).some((problem) => problem.tone === 'danger');
    return red || refused.has(row.id) ? [i + 1] : [];
  });
  const notice =
    saved === null
      ? ''
      : [
          saved > 0 ? ti('inventory.bulk.saved', { count: saved }) : '',
          stuck.length > 0 ? ti('inventory.bulk.left', { count: stuck.length, n: stuck[0]! }) : '',
        ]
          .filter((s) => s !== '')
          .join(' ');

  return {
    categories,
    category,
    pickCategory: (id) => {
      setCategoryId(id);
      setRows([newBulkRow()]);
      setStrict(false);
      setRefused(new Map());
      setSaved(null);
      setSaves((n) => n + 1);
    },
    columns,
    rows,
    setRows: (next) => {
      setRows(next);
      if (refused.size > 0) {
        // A refused row that was changed may be fine now: the next save says.
        const same = new Set(next.filter((row) => rows.includes(row)).map((row) => row.id));
        setRefused(new Map([...refused].filter(([id]) => same.has(id))));
      }
    },
    read,
    filled: read.filter((r) => r.filled).length,
    ready: read.filter((r, i) => r.ready && !refused.has(rows[i]?.id ?? '')).length,
    suggestions: (column) =>
      column.kind === 'tags'
        ? (known.get(TAG_FACET) ?? [])
        : column.kind === 'field' && column.field !== undefined && column.field.kind !== 'text'
          ? (known.get(column.field.id) ?? [])
          : [],
    refused,
    canCount,
    progress,
    notice: notice === '' ? null : notice,
    blocked: stuck.length,
    clearNotice: () => setSaved(null),
    saves,
    save,
  };
}
