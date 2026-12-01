// The business's price categories, the same on the phone and the PC: reading the list and the
// main owner's form that saves it whole. Each app only draws it.
//
// Umum always leads and cannot be removed; it can be renamed (a business may call it "Eceran"). A
// category taken off the list puts its customers back at Umum, so removing one asks first.
import { useMemo, useState } from 'react';

import { normalizeText } from '@bolusi/core';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { parseRupiah } from '../shared/rupiah.js';

import { MAX_BON_LIMIT, MAX_PRICE_CATEGORIES, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import type { PriceCategoryRow } from './queries.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** Whether this person keeps the business's category list (the main owner). */
export function managesPriceCategories(runtime: Pick<SalesRuntime, 'hasPermission'>): boolean {
  return runtime.hasPermission(SALES_PERMISSION.manageCategories);
}

/** A category's name as it shows: Umum before the list was ever saved has none of its own. */
export function categoryName(row: Pick<PriceCategoryRow, 'name'>): string {
  return row.name ?? tsales('sales.category.umum');
}

/** The list, kept live; a new `retry` reads it again after a failure. */
export function usePriceCategories(retry = 0): QueryState<readonly PriceCategoryRow[]> {
  return useSalesQuery(
    async (rt) => (await rt.query('priceCategories', {})).rows,
    `priceCategories:${retry}`,
  );
}

/** One row of the form. `id` null for a category added here and not saved yet. */
export interface CategoryDraft {
  /** Stable while the form is open, for keys and test ids. */
  readonly key: string;
  readonly id: string | null;
  readonly isUmum: boolean;
  readonly name: string;
  /** The bon limit as typed, digits only; empty is Rp 0. */
  readonly bonDigits: string;
}

export interface CategoryProblems {
  readonly name: string | null;
  readonly bon: string | null;
}

export interface PriceCategoriesForm {
  readonly runner: ActionRunner;
  readonly rows: readonly CategoryDraft[];
  /** What is wrong with each row once a save was tried, by key. */
  readonly problems: ReadonlyMap<string, CategoryProblems>;
  readonly dirty: boolean;
  readonly canAdd: boolean;
  readonly add: () => void;
  readonly setName: (key: string, name: string) => void;
  readonly setBon: (key: string, digits: string) => void;
  /** Takes a row off the form; a saved one's customers go back to Umum once saved. */
  readonly remove: (key: string) => void;
  /** Whether the row was saved before, so removing it asks first. */
  readonly isSaved: (key: string) => boolean;
  /** Saves the whole list; `onDone` gets the notice. Nothing changed just calls `onUnchanged`. */
  readonly save: (onDone: (notice: string) => void, onUnchanged?: () => void) => void;
  readonly reset: () => void;
}

function draftsOf(rows: readonly PriceCategoryRow[]): CategoryDraft[] {
  return rows.map((row) => ({
    key: row.id,
    id: row.id,
    isUmum: row.isUmum,
    name: categoryName(row),
    bonDigits: String(row.bonLimit),
  }));
}

const shapeOf = (rows: readonly CategoryDraft[]): string =>
  JSON.stringify(rows.map((row) => [row.id, row.name.trim(), Number(row.bonDigits || '0')]));

/** The main owner's form for the whole list, starting from `saved`. */
export function usePriceCategoriesForm(saved: readonly PriceCategoryRow[]): PriceCategoriesForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const start = useMemo(() => draftsOf(saved), [saved]);
  const [rows, setRows] = useState<CategoryDraft[]>(start);
  const [tried, setTried] = useState(false);
  const [added, setAdded] = useState(0);

  const problems = useMemo(() => {
    const out = new Map<string, CategoryProblems>();
    const seen = new Map<string, number>();
    for (const row of rows) {
      const key = normalizeText(row.name).trim();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    for (const row of rows) {
      const typed = row.name.trim();
      const name =
        typed === ''
          ? tsales('sales.categories.nameRequired')
          : (seen.get(normalizeText(row.name).trim()) ?? 0) > 1
            ? tsales('sales.categories.nameTaken')
            : null;
      const bon =
        row.bonDigits !== '' && parseRupiah(row.bonDigits, MAX_BON_LIMIT) === null
          ? tsales('sales.categories.bonTooHigh')
          : null;
      if (name !== null || bon !== null) out.set(row.key, { name, bon });
    }
    return out;
  }, [rows]);

  const update = (key: string, change: Partial<CategoryDraft>): void =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const dirty = shapeOf(rows) !== shapeOf(start);

  const save = (onDone: (notice: string) => void, onUnchanged?: () => void): void => {
    setTried(true);
    if (problems.size > 0) return;
    if (!dirty) {
      onUnchanged?.();
      return;
    }
    const bonOf = (row: CategoryDraft): number => parseRupiah(row.bonDigits, MAX_BON_LIMIT) ?? 0;
    const [umum, ...others] = rows;
    void runner
      .run(() =>
        runtime.run('setPriceCategories', {
          umum: { name: umum!.name.trim(), bonLimit: bonOf(umum!) },
          others: others.map((row) => ({
            ...(row.id === null ? {} : { id: row.id }),
            name: row.name.trim(),
            bonLimit: bonOf(row),
          })),
        }),
      )
      .then((result) => {
        if (result === undefined) return;
        // The rows added here now carry the ids they were saved under, so a second save keeps
        // them (and their customers) instead of adding them again.
        const ids = result.categoryIds;
        setRows((current) =>
          current.map((row, index) =>
            row.isUmum ? row : { ...row, id: ids[index - 1]!, key: ids[index - 1]! },
          ),
        );
        onDone(tsales('sales.categories.saved'));
      });
  };

  return {
    runner,
    rows,
    problems: tried ? problems : new Map(),
    dirty,
    canAdd: rows.length < MAX_PRICE_CATEGORIES,
    add: () => {
      if (rows.length >= MAX_PRICE_CATEGORIES) return;
      const key = `new-${added}`;
      setAdded(added + 1);
      setRows([...rows, { key, id: null, isUmum: false, name: '', bonDigits: '' }]);
    },
    setName: (key, name) => update(key, { name }),
    setBon: (key, digits) => update(key, { bonDigits: digits.replace(/\D/g, '') }),
    remove: (key) => setRows((current) => current.filter((row) => row.key !== key || row.isUmum)),
    isSaved: (key) => start.some((row) => row.key === key),
    save,
    reset: () => {
      setRows(start);
      setTried(false);
    },
  };
}
