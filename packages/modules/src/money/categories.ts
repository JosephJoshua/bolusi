// The categories a store cost ("Biaya toko") or other money coming in ("Uang masuk lain") is filed
// under (product-scope.md, "Kas as the shared money ledger"). The business keeps one list of each,
// which the main owner edits. A category is switched off rather than removed, so every past record
// keeps its name. A record with no category reads as "Lainnya".
//
// Platform-free and pure, so the rule, the query and both apps' forms share every check.
import { z } from 'zod';

import { MAX_CATEGORIES, MAX_CATEGORY_NAME, type CategoryKind } from './constants.js';

/** A category's id: a built-in's name, or one a command minted. */
export const zCategoryId = z.string().regex(/^[a-z0-9-]{1,40}$/);

/**
 * One category. `name` is what the owner typed, or null for a built-in still under its app name,
 * which then reads in either language.
 */
export interface MoneyCategory {
  readonly id: string;
  readonly name: string | null;
  readonly active: boolean;
}

export const zCategoryItems = z
  .array(
    z
      .object({
        id: zCategoryId,
        name: z.string().trim().min(1).max(MAX_CATEGORY_NAME).nullable(),
        active: z.boolean(),
      })
      .strict(),
  )
  .max(MAX_CATEGORIES);

/**
 * Supplies bought for repair work with the store's money (glue, a screwdriver): a repair cost
 * ("Lem dan alat servis" in Laba rugi), recorded with the technician who took the cash. Always on
 * the list, also beside one saved before it existed.
 */
export const REPAIR_SUPPLIES_CATEGORY = 'repair-supplies';

/** Whether a move is supplies bought for repair work, which name the technician who took the cash. */
export const takesForRepairs = (kind: string, category: string | null | undefined): boolean =>
  kind === 'expense' && category === REPAIR_SUPPLIES_CATEGORY;

/** What a business starts with: the costs and income a phone-repair counter sees most. */
export const BUILT_IN_CATEGORIES: Readonly<Record<CategoryKind, readonly string[]>> = {
  expense: [
    'rent',
    'utilities',
    'internet',
    'meals',
    'transport',
    REPAIR_SUPPLIES_CATEGORY,
    'supplies',
    'upkeep',
    'fees',
    'bank',
  ],
  income: ['scrap', 'cashback', 'interest'],
};

/**
 * The cost of paying BPJS and PPh 21 over: joins the list when either is turned on (pay
 * commands.ts), and is on it while either is (`savedCategories`), so a business without them never
 * sees it. Pembukuan reads it as settling what was
 * held back of pay.
 */
export const STAFF_DUES_CATEGORY = 'bpjs';

/**
 * Built-ins an app from before them does not know: a list it saves over the untouched built-ins
 * comes without them, and loses no name anyone gave.
 */
const ADDED_LATER: readonly string[] = [
  'rent',
  'bank',
  'interest',
  STAFF_DUES_CATEGORY,
  REPAIR_SUPPLIES_CATEGORY,
];

export function isBuiltIn(kind: CategoryKind, id: string): boolean {
  return (
    BUILT_IN_CATEGORIES[kind].includes(id) || (kind === 'expense' && id === STAFF_DUES_CATEGORY)
  );
}

/** The list as saved, or the built-ins while the owner has saved none. */
export function categoryList(
  kind: CategoryKind,
  saved: readonly MoneyCategory[] | null,
): readonly MoneyCategory[] {
  if (saved === null) {
    return BUILT_IN_CATEGORIES[kind].map((id) => ({ id, name: null, active: true }));
  }
  return kind === 'income' || saved.some((item) => item.id === REPAIR_SUPPLIES_CATEGORY)
    ? saved
    : [...saved, { id: REPAIR_SUPPLIES_CATEGORY, name: null, active: true }];
}

/** Why a list cannot be saved. */
export type CategoryListProblem =
  'duplicateId' | 'duplicateName' | 'unnamed' | 'dropped' | 'tooMany';

/**
 * The checks a saved list must pass, against the list it replaces: ids and typed names are unique,
 * only a built-in goes without a typed name, and nothing on the list before is dropped (a past
 * record would lose its name). A built-in's app name reads differently in each language, so the
 * forms, not this check, keep a typed name off it.
 */
export function categoryListProblems(
  kind: CategoryKind,
  items: readonly MoneyCategory[],
  before: readonly MoneyCategory[],
): CategoryListProblem[] {
  const problems = new Set<CategoryListProblem>();
  if (items.length > MAX_CATEGORIES) problems.add('tooMany');
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) problems.add('duplicateId');
    ids.add(item.id);
    if (item.name === null) {
      if (!isBuiltIn(kind, item.id)) problems.add('unnamed');
      continue;
    }
    const name = nameKey(item.name);
    if (names.has(name)) problems.add('duplicateName');
    names.add(name);
  }
  const dropped = before.filter((item) => !ids.has(item.id));
  if (dropped.some((item) => item.name !== null || !ADDED_LATER.includes(item.id))) {
    problems.add('dropped');
  }
  return [...problems];
}

/** How two names are compared: case and spacing aside. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}
