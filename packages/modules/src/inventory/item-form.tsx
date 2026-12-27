// Adding an item to the business's list, or editing one, on the phone and the PC: pick its
// category and fill in the category's fields; the name builds itself from them by the category's
// format, so a long list entered by many people reads one way (owner decision, 2026-10-28). A name
// can still be typed for an odd item, and an item can go without a category. Adding asks how many
// are on the shelf now and, of whoever sets prices, what it sells for; and "Tambah lagi" keeps the category, fields and phones for the next item.
// In a category with a stocked field ("stok per pilihan") adding picks several of its values at once:
// each becomes an option of one product with its own count. "Tambah pilihan" adds more to a product.
import { amountDigits } from '@bolusi/i18n';
import { useState } from 'react';

import { priceEditors, priceOf, priceProblem } from '../sales/item-prices.js';
import { useOptionalSalesRuntime } from '../sales/runtime.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import {
  formatItemName,
  formatNamesItem,
  formatNamesProducts,
  optionName,
  stockedField,
  valueKey,
  withoutValue,
  type CategoryField,
  type FieldValues,
} from './categories.js';
import { INVENTORY_PERMISSION, TAG_FACET } from './constants.js';
import { ti } from './i18n.js';
import type {
  CategoryRow,
  FacetValueRow,
  ItemDetailRow,
  ItemFitRow,
  ItemRow,
  OptionRow,
  SameItemRow,
} from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

export interface ItemDraft {
  readonly categoryId: string | null;
  readonly values: FieldValues;
  readonly fits: readonly ItemFitRow[];
  /** True while the name is the category's format filled in. */
  readonly nameAuto: boolean;
  /** The typed name; unused while `nameAuto`. */
  readonly name: string;
  readonly code: string;
  readonly barcode: string;
  readonly tags: readonly string[];
}

function draftOf(part: ItemDetailRow | undefined, categoryId: string | null): ItemDraft {
  return {
    categoryId: part?.categoryId ?? categoryId,
    values: part?.values ?? {},
    fits: part?.models ?? [],
    nameAuto: part?.nameAuto ?? true,
    name: part?.name ?? '',
    code: part?.code ?? '',
    barcode: part?.barcode ?? '',
    tags: part?.tags ?? [],
  };
}

/** The values without one field's. */
const withoutField = (values: FieldValues, fieldId: string | undefined): FieldValues =>
  Object.fromEntries(Object.entries(values).filter(([id]) => id !== fieldId));

/** How many values of its category's stocked field are picked: options to add at once. */
function pickedOptions(categories: readonly CategoryRow[], draft: ItemDraft): number {
  const category = categories.find((one) => one.id === draft.categoryId);
  const field = category === undefined ? null : stockedField(category);
  return field === null ? 0 : (draft.values[field.id] ?? []).length;
}

/** A new option, as the form names it, with how many are on the shelf. */
export interface OptionDraft {
  readonly value: string;
  readonly name: string;
  readonly stock: number;
}

export interface ItemForm {
  readonly adding: boolean;
  /** Adding options to the product of this item ("Tambah pilihan"); null otherwise. */
  readonly optionOf: ItemDetailRow | null;
  /** The category can't change: the item is an option, or options are being added to one. */
  readonly categoryLocked: boolean;
  /**
   * While adding in a category with a stocked field: that field, picked as several values, each a
   * new option. Null otherwise, and while editing (an option holds one value of it).
   */
  readonly optionField: CategoryField | null;
  /** The stocked field's values to pick from: none the product's options already hold. */
  readonly optionChoices: readonly string[];
  /** The options about to be added, in the order picked. */
  readonly options: readonly OptionDraft[];
  readonly setOptionStock: (value: string, stock: number) => void;
  readonly draft: ItemDraft;
  readonly set: (patch: Partial<ItemDraft>) => void;
  /** How many are on the shelf, for a new item (counting needs `inventory.count`). */
  readonly stock: number;
  readonly setStock: (stock: number) => void;
  readonly canCount: boolean;
  /**
   * What the new item sells for (Umum's price), asked of whoever sets prices, so it does not reach
   * Jual without one; null when it is not asked.
   */
  readonly price: {
    /** As typed, digits only; empty: no price yet. */
    readonly digits: string;
    readonly set: (digits: string) => void;
    /** Why the typed amount is no price; it is never saved. */
    readonly problem: string | null;
  } | null;
  /** Something changed since the form (re)started. */
  readonly dirty: boolean;
  /** Saving was tried, so a missing name says so. */
  readonly tried: boolean;
  /** The categories to choose from: active ones, and the item's own even when archived. */
  readonly categories: readonly CategoryRow[];
  readonly category: CategoryRow | null;
  readonly fields: readonly CategoryField[];
  /** The item can list the phones it fits: it has no category, or its category has a phones field. */
  readonly hasPhones: boolean;
  /** The name is built from the fields. */
  readonly autoName: boolean;
  readonly builtName: string;
  readonly name: string;
  readonly nameMissing: boolean;
  /** Adding options, and none is picked yet. */
  readonly optionsMissing: boolean;
  /** The category's format can name the item, so typing its name is a choice. */
  readonly canAutoName: boolean;
  /** An item of this name is on the list already: its stock would then stand in two places. */
  readonly nameNote: string | null;
  /** A save waits for a yes to a second item of that name: the next one goes on. */
  readonly asksName: boolean;
  /**
   * The barcode is already another item's (not an option of the same product): a scan at Jual then
   * lists both instead of adding one. A note, not a refusal: some goods share a factory code.
   */
  readonly barcodeNote: string | null;
  /** Values in use for a field (or the tags), most used first. */
  readonly usedValues: (facet: string) => string[];
  readonly pickCategory: (categoryId: string | null) => void;
  /** Start typing the name, from what the format built. */
  readonly editName: () => void;
  readonly runner: ActionRunner;
  /**
   * Save; with `another`, stay on a fresh form that keeps the category, fields and phones, and
   * resolve the saved name for the notice. Resolves undefined when it was refused or incomplete.
   */
  readonly save: (
    another: boolean,
  ) => Promise<{ readonly itemId: string; readonly name: string } | undefined>;
}

/** Eight or more digits, as a scanner reads a factory barcode: a code, never an item's name. */
const SCANNED_CODE = /^\d{8,}$/;

/** Shorter codes are still being typed, or a store's own short codes: not checked against others. */
const MIN_CHECKED_BARCODE = 4;

export function useItemForm({
  part,
  optionOf = null,
  categoryId: startCategory = null,
  name: startName = '',
  arriving = false,
  pricedNext = false,
}: {
  /** The item being edited; absent to add one. */
  readonly part?: ItemDetailRow | undefined;
  /** Add options to this item's product: its category, fields and phones carry over. */
  readonly optionOf?: ItemDetailRow | null | undefined;
  /** For a new item: the category the list was showing, so it starts there. */
  readonly categoryId?: string | null | undefined;
  /** For a new item: the name searched for and not found, typed in already (a scanned code fills the barcode). */
  readonly name?: string | undefined;
  /** Added while it is being received: the delivery counts it in, so its stock is not asked too. */
  readonly arriving?: boolean | undefined;
  /** Its prices are the next step (Jual), so none is asked here. */
  readonly pricedNext?: boolean | undefined;
}): ItemForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const adding = part === undefined;
  const canCount = adding && !arriving && runtime.hasPermission(INVENTORY_PERMISSION.count);
  const [draft, setDraft] = useState<ItemDraft>(() => {
    if (optionOf === null) {
      const start = draftOf(part, startCategory);
      const searched = startName.trim();
      if (part === undefined && SCANNED_CODE.test(searched)) return { ...start, barcode: searched };
      return part === undefined && searched !== ''
        ? { ...start, name: searched, nameAuto: false }
        : start;
    }
    const field = optionOf.category === null ? null : stockedField(optionOf.category);
    const values = withoutField(optionOf.values, field?.id);
    // A product whose options have typed names (an import's) goes on under its own name.
    const own = field === null ? undefined : optionOf.values[field.id]?.[0];
    return {
      ...draftOf(optionOf, null),
      values,
      name: withoutValue(optionOf.name, own ?? ''),
      code: '',
      barcode: '',
    };
  });
  // What the form was when it (re)started, so what "Tambah lagi" keeps is nothing to discard.
  const [base, setBase] = useState<ItemDraft>(draft);
  const [stock, setStock] = useState(0);
  const [optionStock, setOptionStocks] = useState<Readonly<Record<string, number>>>({});
  const [price, setPrice] = useState('');
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<ItemDraft>): void =>
    setDraft((current) => ({ ...current, ...patch }));

  // The main owner prices the business's list, a store owner this store. An option joining a product
  // sells at the product's price.
  const sales = useOptionalSalesRuntime();
  const priceList =
    adding && optionOf === null && !pricedNext && sales !== null
      ? (priceEditors(sales)[0] ?? null)
      : null;
  const umum = useInventoryQuery<string | null>(
    async () =>
      priceList === null || sales === null
        ? null
        : ((await sales.query('priceCategories', {})).rows.find((row) => row.isUmum)?.id ?? null),
    `itemFormUmum:${String(priceList)}`,
  );
  const umumId = umum.status === 'ready' ? umum.data : null;
  const wrongPrice = umumId === null ? null : priceProblem(price);
  const amount = priceOf(price);
  const prices =
    priceList === null || umumId === null || amount === null
      ? {}
      : { prices: [{ categoryId: umumId, price: amount }], priceList };

  // An archived category stays listed only for an item already in it.
  const categoryList = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', { includeArchived: true })).rows,
    'itemFormCategories',
  );
  // Field ids belong to their category, so its fields offer what its own items hold; tags are the
  // whole list's. Read apart from the categories so picking one never blanks the form.
  const facetList = useInventoryQuery<readonly FacetValueRow[]>(
    async (rt) => [
      ...(draft.categoryId === null
        ? []
        : (await rt.query('facetValues', { categoryId: draft.categoryId })).rows.filter(
            (row) => row.facet !== TAG_FACET,
          )),
      ...(await rt.query('facetValues', {})).rows.filter((row) => row.facet === TAG_FACET),
    ],
    `itemFormFacets:${draft.categoryId ?? ''}`,
  );
  // The product's options, so a value one already holds is not offered again.
  const siblings = useInventoryQuery<readonly OptionRow[]>(
    async (rt) =>
      optionOf?.productId == null
        ? []
        : (await rt.query('productOptions', { productIds: [optionOf.productId] })).rows,
    `itemFormOptions:${optionOf?.productId ?? ''}`,
  );
  // Another item with this barcode, read as a scan at Jual would find it.
  const barcode = draft.barcode.trim();
  const sameProduct = part?.productId ?? optionOf?.productId ?? null;
  const ownIds = [part?.id, optionOf?.id].filter((id) => id !== undefined);
  const barcodeUsers = useInventoryQuery<readonly ItemRow[]>(
    async (rt) =>
      barcode.length < MIN_CHECKED_BARCODE
        ? []
        : ((await rt.query('findByCode', { code: barcode })).rows as readonly ItemRow[]).filter(
            (row) =>
              !row.archived &&
              !ownIds.includes(row.id) &&
              (sameProduct === null || row.productId !== sameProduct),
          ),
    `itemFormBarcode:${barcode}`,
  );
  const others = barcodeUsers.status === 'ready' ? barcodeUsers.data : [];
  const sharedByOptions =
    barcode.length >= MIN_CHECKED_BARCODE &&
    optionOf === null &&
    draft.categoryId !== null &&
    pickedOptions(categoryList.status === 'ready' ? categoryList.data : [], draft) > 1;
  const barcodeNote =
    others.length === 0
      ? sharedByOptions
        ? ti('inventory.form.barcodeShared')
        : null
      : others.length === 1
        ? ti('inventory.form.barcodeUsed', { name: others[0]!.name })
        : ti('inventory.form.barcodeUsedMany', {
            name: others[0]!.name,
            count: String(others.length - 1),
          });
  const loadedCategories = categoryList.status === 'ready' ? categoryList.data : [];
  const facets = facetList.status === 'ready' ? facetList.data : [];
  const categories = loadedCategories.filter(
    (category) => !category.archived || category.id === draft.categoryId,
  );
  const category = categories.find((c) => c.id === draft.categoryId) ?? null;
  const fields = category?.fields ?? [];
  const hasPhones = category === null || fields.some((field) => field.kind === 'phones');
  const canAutoName = category !== null && formatNamesProducts(category);
  const autoName = canAutoName && draft.nameAuto;
  const optionField = adding && category !== null ? stockedField(category) : null;
  const optionValues = optionField === null ? [] : (draft.values[optionField.id] ?? []);
  const options: OptionDraft[] =
    optionField === null || category === null
      ? []
      : optionValues.map((value) => ({
          value,
          name: autoName
            ? formatItemName(category, { ...draft.values, [optionField.id]: [value] }, draft.fits)
            : optionName(draft.name.trim(), value),
          stock: optionStock[value] ?? 0,
        }));
  const holders: readonly { readonly archived: boolean; readonly values: FieldValues }[] =
    optionOf === null
      ? []
      : optionOf.productId === null
        ? [optionOf]
        : siblings.status === 'ready'
          ? siblings.data
          : [];
  const taken = new Set(
    optionField === null
      ? []
      : holders
          .filter((holder) => !holder.archived)
          .flatMap((holder) => holder.values[optionField.id] ?? [])
          .map(valueKey),
  );
  // What the format says without the options' own value; nothing while no field it names is filled,
  // or every such item would be called by its category alone.
  const told = withoutField(draft.values, optionField?.id);
  const builtName =
    category !== null && formatNamesItem(category, told, draft.fits)
      ? formatItemName(category, told, draft.fits)
      : '';
  const name = autoName ? builtName : draft.name.trim();
  const nameMissing = name === '';
  const optionsMissing = optionField !== null && options.length === 0;

  const newNames = nameMissing ? [] : optionField === null ? [name] : options.map((o) => o.name);
  const nameUsers = useInventoryQuery<readonly SameItemRow[]>(
    async (rt) =>
      newNames.length === 0
        ? []
        : (await rt.query('sameItems', { names: newNames, barcodes: [] })).rows,
    `itemFormNames:${newNames.map(valueKey).join('\u0000')}`,
  );
  const sameName = (nameUsers.status === 'ready' ? nameUsers.data : []).find(
    (row) => row.id !== part?.id,
  );

  // Asked once for a name: the same one saved again is meant.
  const nameKeys = newNames.map(valueKey).join('\u0000');
  const [askedNames, setAskedNames] = useState<string | null>(null);
  const keepsName = part !== undefined && valueKey(part.name) === valueKey(name);
  const nameTaken = async (): Promise<boolean> => {
    const users = await runtime
      .query('sameItems', { names: newNames, barcodes: [] })
      .then((page) => page.rows)
      .catch(() => []);
    return users.some((row) => row.id !== part?.id);
  };

  const save: ItemForm['save'] = async (another) => {
    setTried(true);
    if (nameMissing || optionsMissing || wrongPrice !== null) return undefined;
    if (!keepsName && askedNames !== nameKeys && (await nameTaken())) {
      setAskedNames(nameKeys);
      return undefined;
    }
    const details = {
      name: autoName ? '' : draft.name,
      nameAuto: autoName,
      code: draft.code === '' ? null : draft.code,
      barcode: draft.barcode === '' ? null : draft.barcode,
      categoryId: draft.categoryId,
      values: Object.fromEntries(Object.entries(draft.values).map(([id, v]) => [id, [...v]])),
      tags: [...draft.tags],
      fits: hasPhones ? [...draft.fits] : [],
    };
    if (optionField !== null) {
      const values = withoutField(details.values, optionField.id);
      const added = await runner.run(
        async () =>
          (
            await runtime.run('addOptions', {
              ...details,
              values: Object.fromEntries(Object.entries(values).map(([id, v]) => [id, [...v]])),
              joinItemId: optionOf?.id ?? null,
              options: options.map((option) => ({ value: option.value, counted: option.stock })),
              ...prices,
            })
          ).itemIds,
      );
      if (added === undefined) return undefined;
      const names = options.map((option) => option.name).join(', ');
      if (another) {
        const next: ItemDraft = { ...draft, values, name: '', code: '', barcode: '' };
        setDraft(next);
        setBase(next);
        setOptionStocks({});
        setPrice('');
        setTried(false);
        setAskedNames(null);
      }
      return { itemId: added[0]!, name: names };
    }
    const result = await runner.run(async () => {
      if (part !== undefined) {
        await runtime.run('editItem', { itemId: part.id, archived: part.archived, ...details });
        return { itemId: part.id };
      }
      // The item, its count and its price are one save: none stands without the others.
      const { prices: sells = [], priceList: on } = prices;
      const { itemIds } = await runtime.run('addItems', {
        items: [{ ...details, counted: canCount ? stock : 0, prices: sells }],
        ...(on === undefined ? {} : { priceList: on }),
      });
      return { itemId: itemIds[0]! };
    });
    if (result === undefined) return undefined;
    if (another) {
      // Items often come in a run (one phone's LCD, battery, connector; one LCD in three
      // qualities): the category, fields and phones stay, and the next one changes what differs.
      const next: ItemDraft = { ...draft, name: '', code: '', barcode: '' };
      setDraft(next);
      setBase(next);
      setStock(0);
      setPrice('');
      setTried(false);
      setAskedNames(null);
    }
    return { itemId: result.itemId, name };
  };

  return {
    adding,
    optionOf,
    categoryLocked: optionOf !== null || part?.productId != null,
    optionField,
    optionChoices:
      optionField === null
        ? []
        : [
            ...optionField.options,
            ...facets.filter((row) => row.facet === optionField.id).map((row) => row.value),
          ].filter((value) => !taken.has(valueKey(value))),
    options,
    setOptionStock: (value, n) => setOptionStocks((current) => ({ ...current, [value]: n })),
    draft,
    set,
    stock,
    setStock,
    canCount,
    price:
      umumId === null
        ? null
        : {
            digits: price,
            set: (typed) => setPrice(amountDigits(typed)),
            problem: wrongPrice,
          },
    dirty:
      JSON.stringify(draft) !== JSON.stringify(base) ||
      stock !== 0 ||
      price !== '' ||
      Object.values(optionStock).some((n) => n !== 0),
    tried,
    categories,
    category,
    fields,
    hasPhones,
    autoName,
    builtName,
    name,
    nameMissing,
    optionsMissing,
    canAutoName,
    nameNote:
      sameName === undefined ? null : ti('inventory.form.nameUsed', { name: sameName.name }),
    asksName: askedNames === nameKeys && sameName !== undefined,
    barcodeNote,
    usedValues: (facet) => facets.filter((row) => row.facet === facet).map((row) => row.value),
    // Values of the old category's fields go; a typed name stays typed, also one typed before any
    // category was picked (the name field is then the typed name, whatever `nameAuto` says).
    pickCategory: (id) =>
      set({
        categoryId: id,
        values: {},
        nameAuto: draft.name.trim() === '' || (draft.nameAuto && draft.categoryId !== null),
      }),
    editName: () => set({ nameAuto: false, name: builtName }),
    runner,
    save,
  };
}
