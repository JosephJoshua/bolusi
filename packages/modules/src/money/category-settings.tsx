// The business's categories of store costs and other money in, the same on the phone and the PC:
// reading the lists, what a move form offers, and the owner's add or edit form. Each app only
// draws them.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { nameKey, type MoneyCategory } from './categories.js';
import type { CategoryKind } from './constants.js';
import { tm } from './i18n.js';
import { BUILT_IN_CATEGORY_LISTS, builtInCategoryName, categoryName } from './kas.js';
import type { MoneyCategoryLists } from './queries.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

/** The business's lists, kept live; the built-ins until the first read lands. */
export function useMoneyCategories(): MoneyCategoryLists {
  const lists = useMoneyQuery(
    async (rt) => (await rt.query('moneyCategories', {})).rows[0] ?? BUILT_IN_CATEGORY_LISTS,
    'categories',
  );
  return lists.status === 'ready' ? lists.data : BUILT_IN_CATEGORY_LISTS;
}

/** One choice on a move form: a category, or "Lainnya" (`id` null). */
export interface CategoryChoice {
  readonly id: string | null;
  readonly name: string;
}

/** What a move of this kind offers: the categories switched on, then "Lainnya". */
export function categoryChoices(
  kind: CategoryKind,
  lists: MoneyCategoryLists,
): readonly CategoryChoice[] {
  return [
    ...lists[kind]
      .filter((item) => item.active)
      .map((item) => ({ id: item.id, name: categoryName(kind, item) })),
    { id: null, name: tm('money.category.other') },
  ];
}

/** A row on the owner's list. */
export interface CategoryRow {
  readonly item: MoneyCategory;
  readonly name: string;
}

export function categoryRows(kind: CategoryKind, lists: MoneyCategoryLists): CategoryRow[] {
  return lists[kind].map((item) => ({ item, name: categoryName(kind, item) }));
}

export interface CategoryForm {
  /** The form's title, naming the list it adds to or edits in. */
  readonly title: string;
  readonly runner: ActionRunner;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly active: boolean;
  readonly setActive: (active: boolean) => void;
  readonly dirty: boolean;
  /** A save was tried, so what is wrong shows. */
  readonly tried: boolean;
  /** Why the name cannot be saved, once tried; null when it can. */
  readonly nameError: string | null;
  /** Saves it; `onDone` gets the notice to show. Nothing changed on an edit just closes it. */
  readonly save: (onDone: (notice: string) => void, onUnchanged: () => void) => void;
}

const FORM_TITLE = {
  expense: { add: 'money.categories.addExpense', edit: 'money.categories.editExpense' },
  income: { add: 'money.categories.addIncome', edit: 'money.categories.editIncome' },
} as const satisfies Record<CategoryKind, Record<'add' | 'edit', string>>;

/** The add or edit form for one category of `kind`; `item` absent to add one. */
export function useCategoryForm(
  kind: CategoryKind,
  item: MoneyCategory | undefined,
  lists: MoneyCategoryLists,
): CategoryForm {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const startName = item === undefined ? '' : categoryName(kind, item);
  const [name, setName] = useState(startName);
  const [active, setActive] = useState(item?.active ?? true);
  const [tried, setTried] = useState(false);
  const typed = name.trim();
  const dirty = item === undefined ? typed !== '' : typed !== startName || active !== item.active;
  // Two categories of one list under one name, or one named as "Lainnya", read as one choice.
  const taken =
    nameKey(typed) === nameKey(tm('money.category.other')) ||
    lists[kind].some(
      (other) => other.id !== item?.id && nameKey(categoryName(kind, other)) === nameKey(typed),
    );
  const problem =
    typed === ''
      ? tm('money.methods.nameRequired')
      : taken
        ? tm('money.categories.nameTaken')
        : null;

  const save = (onDone: (notice: string) => void, onUnchanged: () => void): void => {
    setTried(true);
    if (problem !== null) return;
    if (item !== undefined && !dirty) {
      onUnchanged();
      return;
    }
    // A built-in left under its app name keeps reading in either language.
    const keepsAppName = item !== undefined && builtInCategoryName(kind, item.id) === typed;
    void runner
      .run(() =>
        runtime.run('saveCategory', {
          kind,
          ...(item === undefined ? {} : { category: item.id }),
          name: keepsAppName ? null : typed,
          active,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(tm('money.methods.saved', { name: typed }));
      });
  };

  return {
    title: tm(FORM_TITLE[kind][item === undefined ? 'add' : 'edit']),
    runner,
    name,
    setName,
    active,
    setActive,
    dirty,
    tried,
    nameError: tried ? problem : null,
    save,
  };
}
