// The business's price categories, the same on the phone and the PC: the list, and the main owner's
// edit of one category at a time, saved at once (review 2026-12-10). Each app only draws it.
//
// Umum always leads and cannot be removed; it can be renamed (a business may call it "Eceran"). A
// category taken off the list puts its customers back at Umum, so removing one asks first, and the
// answer saves.
import { useMemo, useState } from 'react';

import { normalizeText } from '@bolusi/core';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { formatMoney } from '@bolusi/i18n';

import { parseRupiah } from '../shared/rupiah.js';

import {
  DEFAULT_BON_DAYS,
  MAX_BON_DAYS,
  MAX_BON_LIMIT,
  MAX_PRICE_CATEGORIES,
  SALES_PERMISSION,
} from './constants.js';
import { tsales } from './i18n.js';
import { priceCategoriesBasisOf, type PriceCategoryRow } from './queries.js';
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

/** A category's bon limit as the list shows it: 0 is no bon at all, never "Rp 0". */
export function bonLimitText(bonLimit: number): string {
  return bonLimit === 0 ? tsales('sales.categories.noBon') : formatMoney(bonLimit);
}

/**
 * What a category changes, under its name: Umum is the base price, the others their own; with bon,
 * how many days it may stay unpaid.
 */
export function categoryEffect(
  row: Pick<PriceCategoryRow, 'isUmum' | 'bonLimit' | 'bonDays'>,
): string {
  const effect = tsales(
    row.isUmum ? 'sales.categories.effectUmum' : 'sales.categories.effectOther',
  );
  return row.bonLimit === 0
    ? effect
    : `${effect} · ${tsales('sales.categories.bonDaysShort', { days: row.bonDays })}`;
}

/** The category being edited. `id` null for one being added. */
export interface CategoryDraft {
  readonly id: string | null;
  readonly isUmum: boolean;
  readonly name: string;
  /** The bon limit as typed, digits only; empty is Rp 0. */
  readonly bonDigits: string;
  /** Days a sale's bon may stay unpaid, digits only. */
  readonly daysDigits: string;
}

export interface CategoryProblems {
  readonly name: string | null;
  readonly bon: string | null;
  readonly days: string | null;
}

export interface PriceCategoryEdit {
  readonly runner: ActionRunner;
  readonly draft: CategoryDraft;
  /** What is wrong once a save was tried; null when nothing is. */
  readonly problems: CategoryProblems | null;
  readonly dirty: boolean;
  /** Umum stays; every other saved category can be removed. */
  readonly canRemove: boolean;
  readonly setName: (name: string) => void;
  readonly setBon: (digits: string) => void;
  readonly setDays: (digits: string) => void;
  /** Saves the list with this category changed or added; `onDone` gets the notice. */
  readonly save: (onDone: (notice: string) => void, onUnchanged?: () => void) => void;
  /** Saves the list without this category; its customers go back to Umum. */
  readonly remove: (onDone: (notice: string) => void) => void;
}

/** Whether another category may be added. */
export function canAddCategory(saved: readonly PriceCategoryRow[]): boolean {
  return saved.length < MAX_PRICE_CATEGORIES;
}

function draftOf(row: PriceCategoryRow | null): CategoryDraft {
  return row === null
    ? {
        id: null,
        isUmum: false,
        name: '',
        bonDigits: '',
        daysDigits: String(DEFAULT_BON_DAYS),
      }
    : {
        id: row.id,
        isUmum: row.isUmum,
        name: categoryName(row),
        bonDigits: String(row.bonLimit),
        daysDigits: String(row.bonDays),
      };
}

/** The days as typed, when they are a whole number of days a bon may run; else null. */
function daysOf(digits: string): number | null {
  const days = Number(digits);
  return digits !== '' && Number.isInteger(days) && days >= 1 && days <= MAX_BON_DAYS ? days : null;
}

/**
 * The main owner's edit of one category from `saved` (null to add one). Saving sends the whole list
 * with this one changed, as the command takes it, so every other category keeps its id and its
 * customers.
 */
export function usePriceCategoryEdit(
  saved: readonly PriceCategoryRow[],
  editing: PriceCategoryRow | null,
): PriceCategoryEdit {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const start = useMemo(() => draftOf(editing), [editing]);
  const [draft, setDraft] = useState<CategoryDraft>(start);
  const [tried, setTried] = useState(false);

  const problems = useMemo((): CategoryProblems | null => {
    const typed = normalizeText(draft.name).trim();
    const name =
      typed === ''
        ? tsales('sales.categories.nameRequired')
        : saved.some(
              (row) => row.id !== draft.id && normalizeText(categoryName(row)).trim() === typed,
            )
          ? tsales('sales.categories.nameTaken')
          : null;
    const bon =
      draft.bonDigits !== '' && parseRupiah(draft.bonDigits, MAX_BON_LIMIT) === null
        ? tsales('sales.categories.bonTooHigh')
        : null;
    const days =
      daysOf(draft.daysDigits) === null ? tsales('sales.categories.bonDaysInvalid') : null;
    return name === null && bon === null && days === null ? null : { name, bon, days };
  }, [draft, saved]);

  const dirty =
    draft.name.trim() !== start.name.trim() ||
    Number(draft.bonDigits || '0') !== Number(start.bonDigits || '0') ||
    draft.daysDigits !== start.daysDigits;

  const send = (list: readonly CategoryDraft[], notice: string, onDone: (n: string) => void) => {
    const bonOf = (row: CategoryDraft): number => parseRupiah(row.bonDigits, MAX_BON_LIMIT) ?? 0;
    const [umum, ...others] = list;
    void runner
      .run(() =>
        runtime.run('setPriceCategories', {
          basis: priceCategoriesBasisOf(saved),
          umum: {
            name: umum!.name.trim(),
            bonLimit: bonOf(umum!),
            bonDays: daysOf(umum!.daysDigits) ?? DEFAULT_BON_DAYS,
          },
          others: others.map((row) => ({
            ...(row.id === null ? {} : { id: row.id }),
            name: row.name.trim(),
            bonLimit: bonOf(row),
            bonDays: daysOf(row.daysDigits) ?? DEFAULT_BON_DAYS,
          })),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(notice);
      });
  };
  const others = saved.map(draftOf);

  return {
    runner,
    draft,
    problems: tried ? problems : null,
    dirty,
    canRemove: draft.id !== null && !draft.isUmum,
    setName: (name) => setDraft((current) => ({ ...current, name })),
    setBon: (digits) =>
      setDraft((current) => ({ ...current, bonDigits: digits.replace(/\D/g, '') })),
    setDays: (digits) =>
      setDraft((current) => ({ ...current, daysDigits: digits.replace(/\D/g, '').slice(0, 3) })),
    save: (onDone, onUnchanged) => {
      setTried(true);
      if (problems !== null) return;
      if (!dirty && draft.id !== null) {
        onUnchanged?.();
        return;
      }
      const list =
        draft.id === null
          ? [...others, draft]
          : others.map((row) => (row.id === draft.id ? draft : row));
      send(list, tsales('sales.categories.saved', { name: draft.name.trim() }), onDone);
    },
    remove: (onDone) => {
      if (draft.id === null || draft.isUmum) return;
      send(
        others.filter((row) => row.id !== draft.id),
        tsales('sales.categories.removed', { name: start.name.trim() }),
        onDone,
      );
    },
  };
}
