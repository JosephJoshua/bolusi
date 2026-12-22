// The repair price list's plain rules, platform-free so the PC's sheet and the server's tests read
// them too: who may change what, how a row reads, and when two rows price one phone twice.
import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import { priceModelLabel, type PriceModel, type PriceRow } from './prices.queries.js';
import { sameModelAnySpelling } from './device-models.js';

export interface PriceAbilities {
  /** Change the business's list (the main owner). */
  readonly edit: boolean;
  /** Set this store's own prices (store owners). */
  readonly store: boolean;
}

export function priceAbilities(hasPermission: (id: string) => boolean): PriceAbilities {
  return {
    edit: hasPermission(REPAIR_PERMISSION.managePrices),
    store: hasPermission(REPAIR_PERMISSION.setStorePrices),
  };
}

export interface PriceType {
  readonly id: string;
  readonly label: string;
}

/** A row's repair type by name, the id itself for a type taken off the list. */
export function priceTypeLabel(types: readonly PriceType[] | null, id: string): string {
  return types?.find((type) => type.id === id)?.label ?? id;
}

/** A row's part grade by name, the id itself for a grade taken off the list; null for none. */
export function priceGradeLabel(
  grades: readonly PriceType[] | null,
  id: string | null,
): string | null {
  return id === null ? null : (grades?.find((grade) => grade.id === id)?.label ?? id);
}

/** The header over a grade's prices; for the row of any grade, just the price where it is alone. */
export function priceGradeHeader(
  grades: readonly PriceType[],
  grade: string | null,
  only: boolean,
): string {
  if (grade !== null) return priceGradeLabel(grades, grade) ?? grade;
  return only ? tn('repair.prices.amount') : tn('repair.prices.noGrade');
}

/** "Ganti layar (KW)", as a servisan names a repair with its grade; the type alone without one. */
export function priceTitle(typeLabel: string, gradeLabel: string | null): string {
  return gradeLabel === null
    ? typeLabel
    : tn('repair.repairType.withGrade', { name: typeLabel, grade: gradeLabel });
}

/** "Samsung Galaxy A12, Galaxy M12, Oppo A16": every phone, its brand once per run. */
export function priceModelsText(models: readonly PriceModel[]): string {
  // In order, brand by brand and A04 before A12 before A115, so a phone is found by reading along.
  // A brand is said once for its run of phones, and so is a series word the run shares:
  // "Samsung Galaxy A04, A04s, A04e, Oppo A16".
  return [...models]
    .sort(
      (a, b) =>
        // A phone typed without a brand goes last.
        Number(a.brand === '') - Number(b.brand === '') ||
        a.brand.localeCompare(b.brand, 'id', { sensitivity: 'base' }) ||
        a.model.localeCompare(b.model, 'id', { numeric: true, sensitivity: 'base' }),
    )
    .map((model, i, sorted) => {
      const before = sorted[i - 1];
      if (i === 0 || model.brand === '' || before?.brand !== model.brand) {
        return priceModelLabel(model);
      }
      const [series, ...rest] = model.model.split(' ');
      return rest.length > 0 && before.model.split(' ')[0] === series
        ? rest.join(' ')
        : model.model;
    })
    .join(', ');
}

/**
 * The phones of `models` another row already prices for the same type and grade: a phone with two
 * prices for one repair would leave the counter guessing which to quote.
 */
export function repeatedModels(
  draft: {
    readonly repairType: string;
    readonly grade: string | null;
    readonly models: readonly PriceModel[];
  },
  others: readonly PriceRow[],
  exceptId: string | null,
): PriceModel[] {
  // Any spelling of one phone ("Samsung A12", "Samsung Galaxy A12"), as the intake finds a row by.
  const taken = others
    .filter(
      (row) =>
        row.id !== exceptId && row.repairType === draft.repairType && row.grade === draft.grade,
    )
    .flatMap((row) => row.models);
  return draft.models.filter((m) => taken.some((t) => sameModelAnySpelling(m, t)));
}
