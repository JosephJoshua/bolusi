// A product's options on an item's page, on the phone and the PC: every option of the item's
// product with this store's stock, and whether another may be added ("Tambah pilihan"). An item in
// a category with a stocked field that is no option yet lists itself, ready to gain a first sibling.
import type { QueryState } from '../screen-kit/index.js';

import { formatItemName, stockedField, type CategoryField } from './categories.js';
import { INVENTORY_PERMISSION } from './constants.js';
import type { ItemDetailRow, OptionRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

export interface ProductOptions {
  /** The category's stocked field: what tells the options apart. */
  readonly field: CategoryField;
  /** The options to list: live ones, and this item even when archived. */
  readonly query: QueryState<readonly OptionRow[]>;
  /** The person may add options and this item holds one value of the field. */
  readonly canAdd: boolean;
}

/** An option's value of the stocked field, its short name beside the product's. */
export const optionLabel = (option: OptionRow, field: CategoryField): string =>
  option.values[field.id]?.[0] ?? option.name;

/** The item's product's options, or null when its category stocks nothing per option. */
export function useProductOptions(part: ItemDetailRow): ProductOptions | null {
  const runtime = useInventoryRuntime();
  const field = part.category === null ? null : stockedField(part.category);
  const query = useInventoryQuery<readonly OptionRow[]>(
    async (rt) =>
      part.productId === null
        ? [{ ...part, values: part.values }]
        : (await rt.query('productOptions', { productIds: [part.productId] })).rows.filter(
            (option) => !option.archived || option.id === part.id,
          ),
    `productOptions:${part.id}:${part.productId ?? ''}`,
  );
  if (field === null) return null;
  return {
    field,
    query,
    canAdd:
      runtime.hasPermission(INVENTORY_PERMISSION.manageItems) &&
      !part.archived &&
      (part.values[field.id] ?? []).length === 1,
  };
}

/** The item's value of its category's stocked field (Hitam), or null when it stocks none. */
export function optionValue(part: ItemDetailRow): string | null {
  const field = part.category === null ? null : stockedField(part.category);
  return field === null ? null : (part.values[field.id]?.[0] ?? null);
}

/** The name the item's product goes by: the item's own without its option's value. */
export function productName(part: ItemDetailRow): string {
  const field = part.category === null ? null : stockedField(part.category);
  if (part.category === null || field === null || !part.nameAuto) return part.name;
  const values = Object.fromEntries(Object.entries(part.values).filter(([id]) => id !== field.id));
  return formatItemName(part.category, values, part.models) || part.name;
}
