// The `inventory` commands: the only write path. Handlers compose op drafts; whether each may be
// recorded is its type's rule (rules.ts), run on the device before saving and on the server on push.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zMediaRef, type MediaRef } from '@bolusi/schemas';

import {
  cleanTags,
  cleanValues,
  formatItemName,
  optionName,
  productJoiner,
  MAX_FIELD_VALUE,
  stockedField,
  zCategoryShape,
  type CategoryField,
  type FieldValues,
} from './categories.js';
import {
  INVENTORY_CATEGORY_ENTITY,
  INVENTORY_COST_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_MINIMUM_ENTITY,
  MAX_ITEM_TAGS,
  MAX_MINIMUM,
  MAX_COUNTED_QTY,
  MAX_MOVEMENT_QTY,
  MAX_ITEMS_PER_ADD,
  MAX_PART_FITS,
  MAX_UNIT_COST,
  PART_USE_KINDS,
  countNeedsReason,
  type StockSourceKind,
  type VoidableSourceKind,
  RUSAK_CAUSES,
  SHOP_WORK_USE_KIND,
  type RusakCause,
} from './constants.js';
import type { AnyPartUse } from './part-use.js';
import { shopWorkUse } from './shop-work.js';

import { MAX_BARCODE, MAX_NOTE, MAX_PART_CODE, MAX_PART_NAME, zPartFit } from './operations.js';
import { costOfPieces } from './cost.js';
import { compactModel } from '../shared/model-key.js';
import {
  getItemQuery,
  itemDetails,
  itemsInCategoryQuery,
  listCategoriesQuery,
  type CategoryRow,
  type ItemDetailRow,
  receivedStockQuery,
  itemCostQuery,
  productOptionsQuery,
} from './queries.js';
import { canonicalJson } from '../shared/canonical-json.js';
import { zOptionalText } from '../shared/optional-text.js';
import {
  MAX_PRICES_PER_SAVE,
  SALES_OP,
  SALES_PRICES_ENTITY,
  SALES_STORE_PRICES_ENTITY,
} from '../sales/constants.js';
import { zSellPrice } from '../sales/operations.js';
import { priceOps } from '../sales/commands.js';
import { underUmum } from '../sales/pricing.js';
import { itemPricesQuery } from '../sales/queries.js';

/** A change a command is about to record, as `ctx.op` makes it. */
export type OpDraft = ReturnType<CommandContext['op']>;

const zPartDetails = z
  .object({
    /** Ignored when `nameAuto`: the category's format names it. */
    name: z.string().trim().max(MAX_PART_NAME).default(''),
    nameAuto: z.boolean().default(false),
    code: zOptionalText(MAX_PART_CODE),
    barcode: zOptionalText(MAX_BARCODE),
    categoryId: z.string().min(1).nullable().default(null),
    /** The product this item is an option of; absent on an edit keeps what it is. */
    productId: z.string().min(1).nullable().optional(),
    values: z.record(z.string(), z.array(z.string())).default({}),
    tags: z.array(z.string()).default([]),
    // The same model picked twice is listed once.
    fits: z
      .array(zPartFit)
      .max(MAX_PART_FITS)
      .default([])
      .transform((fits) =>
        fits.filter(
          (fit, i) =>
            fits.findIndex(
              (other) =>
                compactModel(other.brand, other.model) === compactModel(fit.brand, fit.model),
            ) === i,
        ),
      ),
  })
  .strict();

type PartDetailsInput = z.output<typeof zPartDetails>;

async function loadCategory(ctx: CommandContext, categoryId: string): Promise<CategoryRow> {
  const category = (await ctx.query(listCategoriesQuery, { includeArchived: true })).rows.find(
    (row) => row.id === categoryId,
  );
  if (category === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: INVENTORY_CATEGORY_ENTITY,
      entityId: categoryId,
    });
  }
  return category;
}

/**
 * What an item's op says: values kept to its category's fields, tags once each, and the name
 * filled in from the category's format when it is not typed.
 */
async function itemPayload(
  ctx: CommandContext,
  input: PartDetailsInput,
  load: (categoryId: string) => Promise<CategoryRow> = (id) => loadCategory(ctx, id),
) {
  const category = input.categoryId === null ? null : await load(input.categoryId);
  const values: FieldValues = category === null ? {} : cleanValues(category.fields, input.values);
  const tags = cleanTags(input.tags);
  if (tags.length > MAX_ITEM_TAGS) {
    throw new DomainError('VALIDATION_FAILED', { field: 'tags', issue: 'too many' });
  }
  const nameAuto = input.nameAuto && category !== null;
  const name = nameAuto ? formatItemName(category, values, input.fits) : input.name;
  if (name === '') throw new DomainError('VALIDATION_FAILED', { field: 'name', issue: 'empty' });
  return {
    name: name.slice(0, MAX_PART_NAME),
    nameAuto,
    code: input.code,
    barcode: input.barcode,
    categoryId: input.categoryId,
    values,
    tags,
    fits: input.fits,
    productId: input.productId ?? null,
  };
}

async function loadPart(ctx: CommandContext, itemId: string): Promise<ItemDetailRow> {
  const part = (await ctx.query(getItemQuery, { itemId })).rows[0];
  if (part === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: INVENTORY_ITEM_ENTITY,
      entityId: itemId,
    });
  }
  return part;
}

function sameFits(
  a: readonly { brand: string; model: string }[],
  b: readonly { brand: string; model: string }[],
): boolean {
  return (
    a.length === b.length &&
    a.every((fit, i) => fit.brand === b[i]!.brand && fit.model === b[i]!.model)
  );
}

function nothingChanged(field: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue: 'nothing changed' });
}

// ── the parts list ───────────────────────────────────────────────────────────────────────────

export const addItemInput = zPartDetails;

export async function addItemHandler(
  input: z.output<typeof addItemInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemId: string }>> {
  const itemId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.itemAdded,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: itemId,
        payload: await itemPayload(ctx, input),
      }),
    ],
    result: { itemId },
  };
}

/** What a new item sells for, by price category. */
const zNewPrices = z
  .array(z.object({ categoryId: z.string().min(1), price: zSellPrice }).strict())
  .max(MAX_PRICES_PER_SAVE)
  .default([]);
/** The list new prices go on: the business's, or this store's own. */
const zPriceList = z.enum(['list', 'store']).default('list');

export const addItemsInput = z
  .object({
    items: z
      .array(
        zPartDetails
          .extend({
            counted: z.number().int().min(0).max(MAX_COUNTED_QTY).default(0),
            unitCost: z.number().int().min(0).max(MAX_UNIT_COST).nullable().default(null),
            prices: zNewPrices,
          })
          .strict()
          .refine((item) => item.unitCost === null || item.counted > 0, {
            message: 'a cost needs counted stock',
          }),
      )
      .min(1)
      .max(MAX_ITEMS_PER_ADD),
    priceList: zPriceList,
  })
  .strict();

/** What a product charges in one price category, on the list being filled in. */
export interface ChargedPrice {
  readonly categoryId: string;
  readonly isUmum: boolean;
  /** Its set price; null while the category follows Umum's. */
  readonly price: number | null;
  /** The percent under Umum's price it then buys at. */
  readonly percent: number | null;
}

/**
 * The prices to save for items just added. The first priced option of a new product sets the
 * product's prices; every other option keeps as its own what differs from what it would pay, so an
 * option never changes the price of those beside it. `charged` is what a product that already had
 * options charges: in a store, what it pays there however that is set; null for a new product.
 */
export function pricesOfAdded(
  added: readonly {
    readonly itemId: string;
    readonly productId: string | null;
    readonly prices: readonly { readonly categoryId: string; readonly price: number }[];
  }[],
  charged: (productId: string) => readonly ChargedPrice[] | null,
): { itemId: string; categoryId: string; price: number }[] {
  const started = new Map<string, readonly ChargedPrice[]>();
  return added.flatMap(({ itemId, productId, prices }) => {
    if (productId === null) return prices.map((price) => ({ itemId, ...price }));
    if (prices.length === 0) return [];
    const product = started.get(productId) ?? charged(productId);
    if (product === null) {
      started.set(
        productId,
        prices.map((price) => ({ ...price, isUmum: false, percent: null })),
      );
      return prices.map((price) => ({ itemId: productId, ...price }));
    }
    const of = (categoryId: string): ChargedPrice | undefined =>
      product.find((one) => one.categoryId === categoryId);
    const productUmum = product.find((one) => one.isUmum);
    const umum =
      prices.find((one) => one.categoryId === productUmum?.categoryId)?.price ??
      productUmum?.price ??
      null;
    return prices.flatMap(({ categoryId, price }) => {
      const set = of(categoryId);
      const paid =
        set?.price ??
        // Unset, it follows the option's own Umum price, less the rule where that is known.
        (umum === null || set === undefined || set.isUmum
          ? null
          : set.percent === null
            ? umum
            : underUmum(umum, set.percent));
      return paid === price ? [] : [{ itemId, categoryId, price }];
    });
  });
}

/**
 * Add a run of items at once, as the PC's table does, each with how many are on the shelf, what a
 * piece of those cost ("Modal awal") and what each price category pays, on the business's list or in
 * this store (`priceList`). All or none: one save never leaves half a sheet behind, and an item
 * never lands without its count. Each op keeps its own permission, as in `importItems`. A
 * count needs `inventory.count` like any count, which the runtime checks per op. In a category with a
 * stocked field, items that differ only in its value are one product's options, joining the product
 * the list already has by that name (`productJoiner`).
 */
export async function addItemsHandler(
  input: z.output<typeof addItemsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemIds: readonly string[] }>> {
  const categories = new Map<string, Promise<CategoryRow>>();
  const load = (categoryId: string): Promise<CategoryRow> => {
    let category = categories.get(categoryId);
    if (category === undefined) {
      category = loadCategory(ctx, categoryId);
      categories.set(categoryId, category);
    }
    return category;
  };
  const ops: OpDraft[] = [];
  const itemIds: string[] = [];
  const joiners = new Map<string, Promise<ReturnType<typeof productJoiner>>>();
  const productFor = async (details: PartDetailsInput): Promise<string | null> => {
    if (details.categoryId === null) return null;
    const category = await load(details.categoryId);
    if (stockedField(category) === null) return null;
    let join = joiners.get(category.id);
    if (join === undefined) {
      join = ctx
        .query(itemsInCategoryQuery, { categoryId: category.id })
        .then(({ rows }) => productJoiner(category, rows, () => ctx.newId()));
      joiners.set(category.id, join);
    }
    return (await join)(details, details.fits);
  };
  const added: Parameters<typeof pricesOfAdded>[0][number][] = [];
  for (const { counted, unitCost, prices, ...details } of input.items) {
    const itemId = ctx.newId();
    const productId = details.productId ?? (await productFor(details));
    itemIds.push(itemId);
    added.push({ itemId, productId, prices });
    ops.push(
      ctx.op({
        type: INVENTORY_OP.itemAdded,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: itemId,
        payload: await itemPayload(ctx, { ...details, productId }, load),
      }),
    );
    if (counted > 0) {
      // A new item has nothing recorded yet, so its count is what was on the shelf.
      const movementId = ctx.newId();
      ops.push(
        ctx.op({
          type: INVENTORY_OP.stockCounted,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: movementId,
          payload: { itemId, counted, expected: 0, note: null },
        }),
      );
      if (unitCost !== null) {
        ops.push(
          ctx.op({
            type: INVENTORY_OP.openingCostSet,
            entityType: INVENTORY_COST_ENTITY,
            entityId: movementId,
            payload: { itemId, unitCost },
          }),
        );
      }
    }
  }
  ops.push(...(await addedPriceOps(ctx, added, input.priceList)));
  return { ops, result: { itemIds } };
}

async function addedPriceOps(
  ctx: CommandContext,
  added: Parameters<typeof pricesOfAdded>[0],
  priceList: 'list' | 'store',
): Promise<OpDraft[]> {
  const products = [
    ...new Set(
      added.flatMap((one) =>
        one.productId === null || one.prices.length === 0 ? [] : [one.productId],
      ),
    ),
  ];
  const charged = new Map<string, readonly ChargedPrice[]>();
  if (products.length > 0) {
    const before = (await ctx.query(productOptionsQuery, { productIds: products })).rows;
    const existing = [...new Set(before.map((option) => option.productId!))];
    if (existing.length > 0) {
      for (const row of (await ctx.query(itemPricesQuery, { itemIds: existing })).rows) {
        charged.set(
          row.itemId,
          row.prices.map((price) => ({
            categoryId: price.categoryId,
            isUmum: price.categoryId === ctx.tenantId,
            price: priceList === 'list' ? price.listPrice : (price.storePrice ?? price.listPrice),
            percent: price.rulePercent,
          })),
        );
      }
    }
  }
  const prices = pricesOfAdded(added, (productId) => charged.get(productId) ?? null);
  return priceOps(ctx, prices, priceList);
}

export const addOptionsInput = zPartDetails
  .omit({ productId: true })
  .extend({
    /** An item whose product the new options join ("Tambah pilihan"); null starts a new product. */
    joinItemId: z.string().min(1).nullable().default(null),
    /** One per value of the category's stocked field, each with how many are on the shelf. */
    options: z
      .array(
        z
          .object({
            value: z.string().trim().min(1).max(MAX_FIELD_VALUE),
            counted: z.number().int().min(0).max(MAX_COUNTED_QTY).default(0),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ITEMS_PER_ADD),
    /** What every option of a new product sells for; one that joins a product pays what it does. */
    prices: zNewPrices,
    priceList: zPriceList,
  })
  .strict()
  .refine((input) => input.joinItemId === null || input.prices.length === 0, {
    message: 'a joined option pays what its product does',
  });

/**
 * Add a product's options at once: one item per value of the category's stocked field, sharing a
 * product id, each with its own count. Joining an item that is not an option yet makes it the
 * product's first. The rules check each option as it lands (rules.ts requireSoundOption): the
 * category's stocked field, one value each, never one another option holds, one shared category.
 */
export async function addOptionsHandler(
  input: z.output<typeof addOptionsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemIds: readonly string[]; productId: string }>> {
  const { joinItemId, options, prices, priceList, ...details } = input;
  const category = details.categoryId === null ? null : await loadCategory(ctx, details.categoryId);
  // Without a stocked field each option lands as its category says, and the rule refuses it.
  const field = category === null ? null : stockedField(category);
  const ops: OpDraft[] = [];
  let productId = ctx.newId();
  if (joinItemId !== null) {
    const joined = await loadPart(ctx, joinItemId);
    if (joined.productId !== null) productId = joined.productId;
    else {
      ops.push(
        ctx.op({
          type: INVENTORY_OP.itemEdited,
          entityType: INVENTORY_ITEM_ENTITY,
          entityId: joined.id,
          payload: {
            ...(await itemPayload(ctx, { ...itemDetails(joined), productId })),
            archived: joined.archived,
          },
        }),
      );
    }
  }
  const itemIds: string[] = [];
  for (const { value, counted } of options) {
    const itemId = ctx.newId();
    itemIds.push(itemId);
    ops.push(
      ctx.op({
        type: INVENTORY_OP.itemAdded,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: itemId,
        payload: await itemPayload(ctx, {
          ...details,
          // A typed name is the product's: each option is told apart by its value after it.
          name: details.nameAuto ? details.name : optionName(details.name, value),
          values: field === null ? details.values : { ...details.values, [field.id]: [value] },
          productId,
        }),
      }),
    );
    if (counted > 0) {
      ops.push(
        ctx.op({
          type: INVENTORY_OP.stockCounted,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: ctx.newId(),
          payload: { itemId, counted, expected: 0, note: null },
        }),
      );
    }
  }
  ops.push(
    ...priceOps(
      ctx,
      prices.map((price) => ({ itemId: productId, ...price })),
      priceList,
    ),
  );
  return { ops, result: { itemIds, productId } };
}

export const editItemInput = zPartDetails
  .extend({ itemId: z.string().min(1), archived: z.boolean() })
  .strict();

/** Whether two items' field values are the same, whatever order their keys came in. */
export function sameValues(a: FieldValues, b: FieldValues): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

export async function editItemHandler(
  input: z.output<typeof editItemInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemId: string }>> {
  const part = await loadPart(ctx, input.itemId);
  const payload = await itemPayload(ctx, {
    ...input,
    productId: input.productId === undefined ? part.productId : input.productId,
  });
  if (
    part.name === payload.name &&
    part.nameAuto === payload.nameAuto &&
    part.code === payload.code &&
    part.barcode === payload.barcode &&
    part.categoryId === payload.categoryId &&
    part.productId === payload.productId &&
    sameValues(part.values, payload.values) &&
    sameValues({ tags: part.tags }, { tags: payload.tags }) &&
    sameFits(part.models, payload.fits) &&
    part.archived === input.archived
  ) {
    throw nothingChanged('name');
  }
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.itemEdited,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: part.id,
        payload: { ...payload, archived: input.archived },
      }),
    ],
    result: { itemId: part.id },
  };
}

export const moveOptionsInput = z
  .object({
    categoryId: z.string().min(1),
    /** Each option with all its details in that category. */
    options: z
      .array(
        zPartDetails
          .omit({ categoryId: true, productId: true })
          .extend({ itemId: z.string().min(1), archived: z.boolean() })
          .strict(),
      )
      .min(1)
      .max(MAX_ITEMS_PER_ADD),
  })
  .strict();

/**
 * Move a product's options to another category together, so they stay one product and keep its
 * prices. Each keeps its product as it goes, so one the server refuses is only left where it was.
 */
export async function moveOptionsHandler(
  input: z.output<typeof moveOptionsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemIds: readonly string[] }>> {
  const parts = await Promise.all(input.options.map(({ itemId }) => loadPart(ctx, itemId)));
  const productId = parts[0]!.productId;
  if (productId === null || parts.some((part) => part.productId !== productId)) {
    throw new DomainError('VALIDATION_FAILED', { field: 'options', issue: 'not one product' });
  }
  const category = await loadCategory(ctx, input.categoryId);
  const edited = async (itemId: string, details: PartDetailsInput, archived: boolean) =>
    ctx.op({
      type: INVENTORY_OP.itemEdited,
      entityType: INVENTORY_ITEM_ENTITY,
      entityId: itemId,
      payload: {
        ...(await itemPayload(ctx, details, (id) =>
          id === category.id ? Promise.resolve(category) : loadCategory(ctx, id),
        )),
        archived,
      },
    });
  const ops: OpDraft[] = [];
  for (const { itemId, archived, ...details } of input.options) {
    ops.push(await edited(itemId, { ...details, categoryId: category.id, productId }, archived));
  }
  return { ops, result: { itemIds: parts.map((part) => part.id) } };
}

// ── categories ─────────────────────────────────────────────────────────────────────────────────

const categoryInput = zCategoryShape.extend({ isPart: z.boolean() }).strict();

/** `service` makes a Jasa category; one is never a sparepart category (the rule refuses it). */
export const addCategoryInput = categoryInput
  .extend({ service: z.boolean().default(false) })
  .strict();

export function addCategoryHandler(
  input: z.output<typeof addCategoryInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ categoryId: string }> {
  const categoryId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.categoryAdded,
        entityType: INVENTORY_CATEGORY_ENTITY,
        entityId: categoryId,
        payload: input,
      }),
    ],
    result: { categoryId },
  };
}

/** Whether a category is Jasa is fixed when it is made, so an edit does not carry it. */
export const editCategoryInput = categoryInput
  .extend({ categoryId: z.string().min(1), archived: z.boolean() })
  .strict();

/**
 * Change a category. Its items named by its format are renamed to match, in the same save, so the
 * list reads one way; names someone typed stay as they are.
 */
export async function editCategoryHandler(
  input: z.output<typeof editCategoryInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ categoryId: string; renamed: number }>> {
  const { categoryId, archived, ...shape } = input;
  const current = await loadCategory(ctx, categoryId);
  if (
    current.name === shape.name &&
    current.isPart === shape.isPart &&
    current.nameFormat === shape.nameFormat &&
    // As stored, a field's keys are in canonical order.
    canonicalJson(current.fields) === canonicalJson(shape.fields) &&
    current.archived === archived
  ) {
    throw nothingChanged('name');
  }
  const ops = [
    ctx.op({
      type: INVENTORY_OP.categoryEdited,
      entityType: INVENTORY_CATEGORY_ENTITY,
      entityId: categoryId,
      payload: { ...shape, archived },
    }),
  ];
  const fields: readonly CategoryField[] = shape.fields;
  for (const item of (await ctx.query(itemsInCategoryQuery, { categoryId })).rows) {
    if (!item.nameAuto) continue;
    const values = cleanValues(fields, item.values);
    const name = formatItemName({ fields, nameFormat: shape.nameFormat }, values, item.models);
    if (name === '' || (name === item.name && sameValues(values, item.values))) continue;
    ops.push(
      ctx.op({
        type: INVENTORY_OP.itemEdited,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: item.id,
        payload: {
          name: name.slice(0, MAX_PART_NAME),
          nameAuto: true,
          code: item.code,
          barcode: item.barcode,
          categoryId,
          values,
          tags: item.tags,
          fits: item.models,
          archived: item.archived,
          productId: item.productId,
        },
      }),
    );
  }
  return { ops, result: { categoryId, renamed: ops.length - 1 } };
}

// ── counts ─────────────────────────────────────────────────────────────────────────────────────

export const countStockInput = z
  .object({
    counts: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            counted: z.number().int().min(0).max(MAX_COUNTED_QTY),
          })
          .strict(),
      )
      .min(1)
      .max(500),
    note: zOptionalText(MAX_NOTE),
  })
  .strict();

/**
 * Record what was counted on the shelf, one movement per part. Each carries what this device
 * showed, so the stock becomes the count here and a take another phone has not synced yet still
 * comes off once it does. A count that matches is recorded too: it is the proof someone looked.
 */
export async function countStockHandler(
  input: z.output<typeof countStockInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ movementIds: readonly string[] }>> {
  const ops = [];
  const movementIds: string[] = [];
  const seen = new Set<string>();
  for (const count of input.counts) {
    if (seen.has(count.itemId)) {
      throw new DomainError('VALIDATION_FAILED', { field: 'counts', issue: 'a part twice' });
    }
    seen.add(count.itemId);
    const part = await loadPart(ctx, count.itemId);
    if (countNeedsReason(count.counted, part.onHand) && input.note === null) {
      throw new DomainError('VALIDATION_FAILED', {
        field: 'note',
        issue: 'required to lower stock',
      });
    }
    const movementId = ctx.newId();
    movementIds.push(movementId);
    ops.push(
      ctx.op({
        type: INVENTORY_OP.stockCounted,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: movementId,
        payload: {
          itemId: part.id,
          counted: count.counted,
          expected: part.onHand,
          note: input.note,
        },
      }),
    );
  }
  return { ops, result: { movementIds } };
}

export const setMinimumInput = z
  .object({
    itemId: z.string().min(1),
    minimum: z.number().int().min(0).max(MAX_MINIMUM).nullable(),
  })
  .strict();

/**
 * Set this store's minimum stock of a part, below which it runs low; null goes back to the
 * suggested one (about a week of the last 30 days' use).
 */
export async function setMinimumHandler(
  input: z.output<typeof setMinimumInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemId: string; minimum: number | null }>> {
  if (ctx.storeId === null) {
    throw new DomainError('VALIDATION_FAILED', {
      field: 'itemId',
      issue: 'this device has no store',
    });
  }
  const part = await loadPart(ctx, input.itemId);
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.minimumSet,
        entityType: INVENTORY_MINIMUM_ENTITY,
        entityId: part.id,
        payload: { minimum: input.minimum },
      }),
    ],
    result: { itemId: part.id, minimum: input.minimum },
  };
}

// ── parts used ─────────────────────────────────────────────────────────────────────────────────

export const usePartInput = z
  .object({
    itemId: z.string().min(1),
    qty: z.number().int().min(1).max(MAX_MOVEMENT_QTY),
    use: z
      .object({
        // A take for work names itself (takeForWork below).
        kind: z.enum(PART_USE_KINDS).exclude([SHOP_WORK_USE_KIND]),
        id: z.string().min(1),
        /** How the use reads in lists (the servisan number); the rule checks it. */
        label: z.string().min(1).max(60),
      })
      .strict(),
  })
  .strict();

/**
 * A put-back says whether the part came back damaged: it then goes to Rusak, not stock, with what
 * was wrong with it, a note or a photo (rules.ts `requireRusakProof`).
 */
export const putBackPartInput = usePartInput
  .extend({
    rusak: z.boolean().default(false),
    note: zOptionalText(MAX_NOTE),
    photo: zMediaRef.nullable().default(null),
    /** Why a damaged part broke; asked with `rusak`, left out otherwise. */
    cause: z.enum(RUSAK_CAUSES).nullable().default(null),
  })
  .strict()
  .refine((input) => !input.rusak || input.cause !== null, {
    message: 'a damaged part says why it broke',
    path: ['cause'],
  });

function useOp(
  ctx: CommandContext,
  type: string,
  input: { readonly itemId: string; readonly qty: number; readonly use: AnyPartUse },
  rusak: {
    readonly note: string | null;
    readonly photo: MediaRef | null;
    readonly cause: RusakCause | null;
  } | null = null,
) {
  const movementId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: movementId,
        payload: {
          itemId: input.itemId,
          qty: input.qty,
          use: input.use,
          ...(rusak === null
            ? {}
            : {
                rusak: true,
                ...(rusak.note === null ? {} : { note: rusak.note }),
                ...(rusak.photo === null ? {} : { photo: rusak.photo }),
                ...(rusak.cause === null ? {} : { cause: rusak.cause }),
              }),
        },
      }),
    ],
    result: { movementId },
  };
}

/** Take a part off the shelf for a use. Stock may go below zero; the owner sees it flagged. */
export function takePartHandler(
  input: z.output<typeof usePartInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  return useOp(ctx, INVENTORY_OP.itemTaken, input);
}

/**
 * Put a part back off a use: on the shelf, or into Rusak when it came back damaged. Only what the
 * use took can go back.
 */
export function putBackPartHandler(
  input: z.output<typeof putBackPartInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  return useOp(
    ctx,
    INVENTORY_OP.itemPutBack,
    input,
    input.rusak ? { note: input.note, photo: input.photo, cause: input.cause } : null,
  );
}

// ── taken for work ─────────────────────────────────────────────────────────────────────────────

const zTakenQty = z.number().int().min(1).max(MAX_MOVEMENT_QTY);

export const takeForWorkInput = z.object({ itemId: z.string().min(1), qty: zTakenQty }).strict();

/** Take anything in stock for work that belongs to no one servisan (shop-work.ts). */
export function takeForWorkHandler(
  input: z.output<typeof takeForWorkInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  const movementId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.itemTaken,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: movementId,
        payload: { ...input, use: shopWorkUse(movementId) },
      }),
    ],
    result: { movementId },
  };
}

export const putBackFromWorkInput = z
  .object({
    itemId: z.string().min(1),
    /** The take it came off. */
    takeId: z.string().min(1),
    qty: zTakenQty,
  })
  .strict();

/** Put back what was not used after all, on the shelf. */
export function putBackFromWorkHandler(
  input: z.output<typeof putBackFromWorkInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  const { itemId, qty, takeId } = input;
  return useOp(ctx, INVENTORY_OP.itemPutBack, { itemId, qty, use: shopWorkUse(takeId) });
}

// ── parts out of a dead phone ───────────────────────────────────────────────────────────────────

export const takeFromPhoneInput = z
  .object({
    itemId: z.string().min(1),
    /** The servisan whose phone the shop may keep, and its number; the rule checks both. */
    phone: z.object({ id: z.string().min(1), label: z.string().min(1).max(60) }).strict(),
  })
  .strict();

/** One part out of a dead phone into stock. The server prices it: it cost the shop nothing. */
export function takeFromPhoneHandler(
  input: z.output<typeof takeFromPhoneInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  const op = stockReceivedOp(ctx, {
    itemId: input.itemId,
    qty: 1,
    source: { kind: 'donor_phone', ...input.phone },
  });
  return { ops: [op], result: { movementId: op.entityId } };
}

// ── Rusak ──────────────────────────────────────────────────────────────────────────────────────

export const moveRusakInput = z
  .object({
    itemId: z.string().min(1),
    qty: z.number().int().min(1).max(MAX_MOVEMENT_QTY),
    /** Why: what is wrong with the parts, or why they are usable after all. */
    note: z.string().trim().min(1).max(MAX_NOTE),
  })
  .strict();

/** Setting parts aside also says whose fault the damage is. */
export const moveToRusakInput = moveRusakInput.extend({ cause: z.enum(RUSAK_CAUSES) }).strict();

export const changeRusakCauseInput = z
  .object({ movementId: z.string().min(1), cause: z.enum(RUSAK_CAUSES) })
  .strict();

/** An owner's word on why a move into Rusak broke (rules.ts `rusakCauseChangedRule`). */
export function changeRusakCauseHandler(
  input: z.output<typeof changeRusakCauseInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ movementId: string }> {
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.rusakCauseChanged,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: input.movementId,
        payload: { cause: input.cause },
      }),
    ],
    result: { movementId: input.movementId },
  };
}

function moveOp(
  ctx: CommandContext,
  type: string,
  input: z.output<typeof moveRusakInput> & { readonly cause?: RusakCause },
) {
  const movementId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: movementId,
        payload: {
          itemId: input.itemId,
          qty: input.qty,
          note: input.note,
          ...(input.cause === undefined ? {} : { cause: input.cause }),
        },
      }),
    ],
    result: { movementId },
  };
}

/** Set damaged parts aside from the store's stock into Rusak. */
export async function moveToRusakHandler(
  input: z.output<typeof moveToRusakInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ movementId: string }>> {
  await loadPart(ctx, input.itemId);
  return moveOp(ctx, INVENTORY_OP.movedToRusak, input);
}

/** Bring parts out of Rusak back into the store's stock (owners). */
export async function moveFromRusakHandler(
  input: z.output<typeof moveRusakInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ movementId: string }>> {
  // No more than Rusak holds: the op's rule (rules.ts movedFromRusakRule) refuses it here and on
  // the server alike.
  await loadPart(ctx, input.itemId);
  return moveOp(ctx, INVENTORY_OP.movedFromRusak, input);
}

// ── parts received ─────────────────────────────────────────────────────────────────────────────

/**
 * Parts that arrived, as the module that brought them adds them next to its own record (a receipt
 * from a supplier). The receive rule asks that module whether its record really lists them.
 */
export function stockReceivedOp(
  ctx: CommandContext,
  received: {
    readonly itemId: string;
    readonly qty: number;
    readonly source: {
      readonly kind: StockSourceKind;
      readonly id: string;
      readonly label: string;
    };
    /** Rusak, only for broken parts (constants.ts `RUSAK_SOURCE_KINDS`). */
    readonly place?: 'rusak';
  },
): OpDraft {
  return ctx.op({
    type: INVENTORY_OP.stockReceived,
    entityType: INVENTORY_MOVEMENT_ENTITY,
    entityId: ctx.newId(),
    payload: {
      itemId: received.itemId,
      qty: received.qty,
      source: received.source,
      ...(received.place === undefined ? {} : { place: received.place }),
    },
  });
}

/** Titip jual pieces their supplier took back, as purchasing adds them next to its visit. */
export function stockTakenBackOp(
  ctx: CommandContext,
  taken: {
    readonly itemId: string;
    readonly qty: number;
    readonly place: 'stock' | 'rusak';
    readonly sink: {
      readonly kind: 'consignment_return';
      readonly id: string;
      readonly label: string;
    };
  },
): OpDraft {
  return ctx.op({
    type: INVENTORY_OP.stockTakenBack,
    entityType: INVENTORY_MOVEMENT_ENTITY,
    entityId: ctx.newId(),
    payload: taken,
  });
}

/** A voided receipt's parts back out of stock: one part, as it came in, filed under the receipt. */
export function receiptReversedOp(
  ctx: CommandContext,
  reversed: {
    readonly itemId: string;
    readonly qty: number;
    /** Where they came into, when that is Rusak. */
    readonly place?: 'rusak';
    readonly source: {
      readonly kind: VoidableSourceKind;
      readonly id: string;
      readonly label: string;
    };
  },
): OpDraft {
  return ctx.op({
    type: INVENTORY_OP.receiptReversed,
    entityType: INVENTORY_MOVEMENT_ENTITY,
    entityId: ctx.newId(),
    payload: reversed,
  });
}

/**
 * What a received movement cost, as the receiving module adds it beside it: a price a piece, or
 * what all its pieces cost (a bill's share), whose price a piece is that rounded half up.
 */
export function stockCostedOp(
  ctx: CommandContext,
  costed: { readonly movementId: string; readonly itemId: string } & (
    { readonly unitCost: number } | { readonly qty: number; readonly totalCost: number }
  ),
): OpDraft {
  const { unitCost, totalCost } =
    'unitCost' in costed
      ? { unitCost: costed.unitCost, totalCost: null }
      : costOfPieces(costed.totalCost, costed.qty);
  return ctx.op({
    type: INVENTORY_OP.stockCosted,
    entityType: INVENTORY_COST_ENTITY,
    entityId: costed.movementId,
    payload: { itemId: costed.itemId, unitCost, totalCost },
  });
}

export const setOpeningCostInput = z
  .object({
    itemId: z.string().min(1),
    unitCost: z.number().int().min(0).max(MAX_UNIT_COST),
  })
  .strict();

/**
 * Modal awal: what counted stock with no cost yet cost a piece, set on the part's first count
 * that found stock, so the average starts there and the parts taken since carry it. Set again, it
 * corrects the one typed before, on the same count.
 */
export async function setOpeningCostHandler(
  input: z.output<typeof setOpeningCostInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ movementId: string }>> {
  const cost = (await ctx.query(itemCostQuery, { itemId: input.itemId })).rows[0];
  const movementId = cost?.openingFrom ?? cost?.opening?.movementId ?? null;
  if (movementId === null) {
    throw new DomainError('VALIDATION_FAILED', {
      field: 'itemId',
      issue: 'no counted stock without a cost',
    });
  }
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.openingCostSet,
        entityType: INVENTORY_COST_ENTITY,
        entityId: movementId,
        payload: { itemId: input.itemId, unitCost: input.unitCost },
      }),
    ],
    result: { movementId },
  };
}

export const priceStockInput = z
  .object({
    movementId: z.string().min(1),
    unitCost: z.number().int().min(0).max(MAX_UNIT_COST),
  })
  .strict();

/** Fill in, or fix, what a piece of stock that arrived cost to buy. */
export async function priceStockHandler(
  input: z.output<typeof priceStockInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ movementId: string }>> {
  const movement = (await ctx.query(receivedStockQuery, { movementId: input.movementId })).rows[0];
  if (movement === undefined) {
    throw new DomainError('VALIDATION_FAILED', { field: 'movementId', issue: 'not received here' });
  }
  return {
    ops: [stockCostedOp(ctx, { ...input, itemId: movement.itemId })],
    result: { movementId: input.movementId },
  };
}

// ── importing an Olsera product list ─────────────────────────────────────────────────────────────

/** Products one import save carries: a run of the preview's lines, small enough for one push. */
export const MAX_IMPORT_LINES = 40;
/** Items one import save carries in all (store prices share one op of MAX_PRICES_PER_SAVE). */
export const MAX_IMPORT_UNITS_PER_SAVE = 100;

const zImportUnit = z
  .object({
    /** The item Barang already has; null adds a new one. */
    itemId: z.string().min(1).nullable(),
    name: z.string().trim().min(1).max(MAX_PART_NAME),
    code: zOptionalText(MAX_PART_CODE),
    barcode: zOptionalText(MAX_BARCODE),
    /** The option's value in the category's stocked field, for a line of options. */
    label: z.string().trim().min(1).max(MAX_FIELD_VALUE).nullable(),
    counted: z.number().int().min(0).max(MAX_COUNTED_QTY),
    unitCost: z.number().int().min(0).max(MAX_UNIT_COST).nullable(),
    listPrice: zSellPrice.nullable(),
    storePrice: zSellPrice.nullable(),
  })
  .strict();

export const importItemsInput = z
  .object({
    lines: z
      .array(
        z
          .object({
            categoryId: z.string().min(1).nullable(),
            asOptions: z.boolean(),
            joinProductId: z.string().min(1).nullable(),
            productPrice: zSellPrice.nullable(),
            units: z.array(zImportUnit).min(1).max(MAX_IMPORT_UNITS_PER_SAVE),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_IMPORT_LINES)
      .refine(
        (lines) => lines.reduce((n, line) => n + line.units.length, 0) <= MAX_IMPORT_UNITS_PER_SAVE,
        {
          message: 'too many items in one save',
        },
      ),
  })
  .strict();
export type ImportItemsInput = z.input<typeof importItemsInput>;

/**
 * Import a run of an Olsera product list as the preview showed it (olsera-plan.ts): new items (a
 * line of variants as one product's options), and what this store has of each, counted in at its
 * cost, with its Umum price. All or none, like `addItems`. Each op keeps its own permission, so a
 * cost needs `inventory.read_cost` and a price the sales permissions, on the device and the server.
 */
export async function importItemsHandler(
  input: z.output<typeof importItemsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ itemIds: readonly string[] }>> {
  const categories = new Map<string, Promise<CategoryRow>>();
  const load = (categoryId: string): Promise<CategoryRow> => {
    let category = categories.get(categoryId);
    if (category === undefined) {
      category = loadCategory(ctx, categoryId);
      categories.set(categoryId, category);
    }
    return category;
  };
  const ops: OpDraft[] = [];
  const itemIds: string[] = [];
  const storePrices: { itemId: string; categoryId: string; price: number }[] = [];
  const umum = ctx.tenantId;
  const listPrice = (itemId: string, price: number): OpDraft =>
    ctx.op({
      type: SALES_OP.pricesSet,
      entityType: SALES_PRICES_ENTITY,
      entityId: itemId,
      payload: { prices: [{ categoryId: umum, price }] },
    });

  for (const line of input.lines) {
    let categoryId = line.categoryId;
    let productId: string | null = null;
    let field: CategoryField | null = null;
    if (line.asOptions) {
      if (line.joinProductId !== null) {
        // New options join the product where its options already are.
        const option = (await ctx.query(productOptionsQuery, { productIds: [line.joinProductId] }))
          .rows[0];
        if (option === undefined) {
          throw new DomainError('ENTITY_NOT_FOUND', {
            entityType: INVENTORY_ITEM_ENTITY,
            entityId: line.joinProductId,
          });
        }
        categoryId = option.categoryId;
        productId = line.joinProductId;
      } else {
        productId = ctx.newId();
      }
      field = categoryId === null ? null : stockedField(await load(categoryId));
      if (field === null) {
        throw new DomainError('VALIDATION_FAILED', {
          field: 'asOptions',
          issue: 'the category keeps no options',
        });
      }
    }
    // A Jasa category keeps no stock: its items come in with their prices only.
    const service = categoryId !== null && (await load(categoryId)).service;
    for (const unit of line.units) {
      let itemId = unit.itemId;
      if (itemId === null) {
        itemId = ctx.newId();
        const values = field !== null && unit.label !== null ? { [field.id]: [unit.label] } : {};
        ops.push(
          ctx.op({
            type: INVENTORY_OP.itemAdded,
            entityType: INVENTORY_ITEM_ENTITY,
            entityId: itemId,
            payload: await itemPayload(
              ctx,
              {
                name: unit.name,
                nameAuto: false,
                code: unit.code,
                barcode: unit.barcode,
                categoryId,
                productId,
                values,
                tags: [],
                fits: [],
              },
              load,
            ),
          }),
        );
      }
      itemIds.push(itemId);
      if (unit.counted > 0 && !service) {
        // Only a store that never held the item takes the file's stock, so it starts from 0.
        const movementId = ctx.newId();
        ops.push(
          ctx.op({
            type: INVENTORY_OP.stockCounted,
            entityType: INVENTORY_MOVEMENT_ENTITY,
            entityId: movementId,
            payload: { itemId, counted: unit.counted, expected: 0, note: null },
          }),
        );
        if (unit.unitCost !== null) {
          ops.push(
            ctx.op({
              type: INVENTORY_OP.openingCostSet,
              entityType: INVENTORY_COST_ENTITY,
              entityId: movementId,
              payload: { itemId, unitCost: unit.unitCost },
            }),
          );
        }
      }
      if (unit.listPrice !== null) ops.push(listPrice(itemId, unit.listPrice));
      if (unit.storePrice !== null) {
        storePrices.push({ itemId, categoryId: umum, price: unit.storePrice });
      }
    }
    if (productId !== null && line.productPrice !== null) {
      ops.push(listPrice(productId, line.productPrice));
    }
  }
  if (storePrices.length > 0) {
    if (ctx.storeId === null) {
      throw new DomainError('VALIDATION_FAILED', { field: 'storePrice', issue: 'no store' });
    }
    ops.push(
      ctx.op({
        type: SALES_OP.storePricesSet,
        entityType: SALES_STORE_PRICES_ENTITY,
        entityId: ctx.storeId,
        payload: { prices: storePrices },
      }),
    );
  }
  return { ops, result: { itemIds } };
}
