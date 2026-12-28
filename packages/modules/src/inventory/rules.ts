// The `inventory` op rules, run by the device before saving and by the server before accepting a
// push (core module/op-rules.ts). Every read is constrained to the op's tenant, and movements to the
// op's store, so an op naming another business's part or another store's stock finds nothing.
//
// Stock is allowed to go below zero (owner decision, 2026-10-28): two phones taking the last part
// offline must not block a repair. The owner sees it flagged instead.
import { DomainError, isUnheard, type OpRule, type OperationUnit } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import {
  categoryProblem,
  losesStockedField,
  parseFields,
  stockedField,
  valueKey,
  type CategoryField,
  type CategoryShape,
  type FieldValues,
} from './categories.js';
import {
  countFarAbove,
  countNeedsReason,
  type OutsideStockSinkKind,
  INVENTORY_CATEGORY_ENTITY,
  FROZEN_SEND_KINDS,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  placeQty,
  INTO_RUSAK_KINDS,
  type RecordedWithStockSourceKind,
  RESTOCK_SOURCE_KINDS,
  RUSAK_SOURCE_KINDS,
  type PartUseKind,
  STOCK_OWNERSHIP,
  type StockPlace,
  type StockSinkKind,
  type StockSourceKind,
  VOIDABLE_SOURCE_KINDS,
  type VoidableSourceKind,
} from './constants.js';
import type { PartUseTargets } from './part-use.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import type { InventoryDatabase } from './schema.js';
import type {
  AllStockSourceTargets,
  StockSinkTargets,
  StockSourceTarget,
  StockSourceTargets,
} from './stock-source.js';
import { systemStockCost } from './system-cost.js';
import { costOfPieces } from './cost.js';
import { STOCK_SINKS, TRANSFER_STOCK_SOURCES } from './transfers/sources.js';
import { fittingPartIds } from './fitting-parts.js';
import { ownershipRefusal, type OwnershipMove } from './ownership-machine.js';

type Rule = OpRule<InventoryDatabase>;
type Db = Parameters<Rule>[1]['db'];

export { INVENTORY_REFUSALS };
const { refuse } = INVENTORY_REFUSALS;

interface UsePayload {
  readonly itemId: string;
  readonly qty: number;
  readonly use: {
    readonly kind: keyof PartUseTargets;
    readonly id: string;
    readonly label: string;
  };
}

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

async function findPart(db: Db, op: SignedOperation, itemId: string) {
  return db
    .selectFrom('inventoryItems')
    .select(['id', 'archived', 'updatedAt', 'categoryId'])
    .where('id', '=', itemId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
}

async function requirePart(db: Db, op: SignedOperation, itemId: string) {
  const part = await findPart(db, op, itemId);
  if (part === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
    });
  }
  return part;
}

/** Whether a category is Jasa; no category keeps stock. */
async function isServiceCategory(db: Db, tenantId: string, categoryId: string | null) {
  if (categoryId === null) return false;
  const row = await db
    .selectFrom('inventoryCategories')
    .select('service')
    .where('id', '=', categoryId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  return Number(row?.service ?? 0) === 1;
}

/** An item stock moves for: on the list, and not Jasa, which is sold with no stock. */
export async function requireStocked(db: Db, op: SignedOperation, itemId: string) {
  const part = await requirePart(db, op, itemId);
  if (await isServiceCategory(db, op.tenantId, part.categoryId)) {
    throw refuse('serviceNoStock', {
      code: 'VALIDATION_FAILED',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
    });
  }
  return part;
}

/**
 * Bought goods and Titip jual never mix (constants.ts `STOCK_OWNERSHIP`): what a source brings in
 * or a sink takes out is an item of its kind, the business's `own` or a supplier's `consigned`.
 */
export async function requireOwnership(
  db: Db,
  op: SignedOperation,
  itemId: string,
  step: Exclude<OwnershipMove['step'], 'setPayout' | 'switch'> | null,
): Promise<void> {
  if (step === null) return;
  const item = await db
    .selectFrom('inventoryItems')
    .select('consignmentSupplierId')
    .where('id', '=', itemId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  const refusal = ownershipRefusal(item?.consignmentSupplierId ?? null, { step });
  if (refusal === null) return;
  throw refuse(refusal, {
    code: 'VALIDATION_FAILED',
    details: { entityType: INVENTORY_ITEM_ENTITY, entityId: itemId },
  });
}

/** Movement ids are fresh per op; a second op reusing one is a replay or a forgery. */
async function requireFreshMovement(db: Db, op: SignedOperation): Promise<void> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (row !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'movementId', issue: 'already exists' },
    });
  }
}

/** How many of a part are still out on one use in this store: taken minus put back. */
export async function outOnUse(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  itemId: string,
  use: { readonly kind: PartUseKind; readonly id: string },
): Promise<number> {
  const row = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<number | string | null>('qty').as('net'))
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('itemId', '=', itemId)
    .where('useKind', '=', use.kind)
    .where('useId', '=', use.id)
    .executeTakeFirst();
  // Takes are negative, so what is out is the negated sum.
  return -Number(row?.net ?? 0);
}

/**
 * What this store held of a part in one place just before a moment: the latest count of that place
 * before it, plus every movement in or out after that count and before the moment. Ordered by when
 * each happened on the phone, then by id, as queries.ts `stockByPart` reads stock, so a rule judges
 * the shelf as it was when the change was made, whatever synced since. `before.id` is left out, so a
 * check run after its own movement was folded reads the same figure.
 */
export async function onHandBefore(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  itemId: string,
  place: StockPlace,
  before: { readonly at: number; readonly id: string },
): Promise<number> {
  return (await heldAround(db, op, itemId, place, before)).before;
}

/**
 * What `onHandBefore` reads, and the least the place held from that moment until it was next
 * counted: what a movement recorded there since, on another device or by a clock set back, left.
 */
async function heldAround(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  itemId: string,
  place: StockPlace,
  moment: { readonly at: number; readonly id: string },
): Promise<{ readonly before: number; readonly leastSince: number }> {
  const rows = await db
    .selectFrom('inventoryMovements')
    .select(['id', 'kind', 'qty', 'place', 'fromPlace', 'counted', 'at'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('itemId', '=', itemId)
    .where('id', '<>', moment.id)
    .execute();
  const ordered = rows
    .map((row) => ({ ...row, at: Number(row.at), qty: Number(row.qty) }))
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at - b.at));
  let onHand = 0;
  let before: number | null = null;
  let least = 0;
  for (const row of ordered) {
    if (before === null && (row.at > moment.at || (row.at === moment.at && row.id > moment.id))) {
      before = onHand;
      least = onHand;
    }
    if (row.kind === 'counted') {
      if (row.place !== place) continue;
      // A count says what is there, whatever moved before it.
      if (before !== null) break;
      onHand = Number(row.counted ?? onHand + row.qty);
    } else {
      onHand += placeQty({ qty: row.qty, place: row.place, fromPlace: row.fromPlace }, place);
      if (before !== null) least = Math.min(least, onHand);
    }
  }
  return before === null ? { before: onHand, leastSince: onHand } : { before, leastSince: least };
}

/**
 * Whether a single count writes parts off: it finds fewer than the counting device showed, or fewer
 * than this store held at that moment by the records here. The second catches a count a stale or
 * modified phone sent with a low `expected`; the server flags it for the owner either way
 * (`inventory:stock_lowered`) and never refuses it, since the shelf is what it is.
 */
export async function countLowersStock(db: Db, op: SignedOperation): Promise<boolean> {
  const payload = payloadOf<{ itemId: string; counted: number; expected: number }>(op);
  if (countNeedsReason(payload.counted, payload.expected)) return true;
  const held = await onHandBefore(db, op, payload.itemId, 'stock', {
    at: op.timestamp,
    id: op.entityId,
  });
  return countNeedsReason(payload.counted, held);
}

/**
 * Whether a single count finds far more than the store held of a part it already had, which reads as
 * a slip (`inventory:odd_count`). A first count is how stock is entered, whatever its number.
 */
export async function countOddlyHigh(db: Db, op: SignedOperation): Promise<boolean> {
  const { itemId, counted } = payloadOf<{ itemId: string; counted: number }>(op);
  const held = await onHandBefore(db, op, itemId, 'stock', { at: op.timestamp, id: op.entityId });
  return held > 0 && countFarAbove(counted, held);
}

/**
 * Parts moved out of a place never number more than it held when they were moved: out of Rusak no
 * more than Rusak held, into Rusak no more than the stock held. Rusak has no sales to run it below
 * zero, so what left it since counts too: one broken part never goes out on two devices, or twice by
 * a clock set back.
 */
export async function requireHeld(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  place: StockPlace,
  move: { readonly itemId: string; readonly qty: number; readonly at: number; readonly id: string },
): Promise<void> {
  const { before, leastSince } = await heldAround(db, op, move.itemId, place, move);
  const held = place === 'rusak' ? Math.min(before, leastSince) : before;
  if (move.qty > held) {
    throw refuse(place === 'rusak' ? 'moreThanInRusak' : 'moreThanInStock', {
      code: 'VALIDATION_FAILED',
      details: { field: 'qty', issue: `only ${String(held)} in ${place}` },
    });
  }
}

/** Parts out of Rusak never number more than Rusak held when they were moved. */
export async function requireInRusak(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  move: { readonly itemId: string; readonly qty: number; readonly at: number; readonly id: string },
): Promise<void> {
  await requireHeld(db, op, 'rusak', move);
}

/** An item names a category of this business, if any. An archived one still counts. */
async function requireCategoryOf(db: Db, op: SignedOperation): Promise<void> {
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  if (categoryId === null) return;
  const row = await db
    .selectFrom('inventoryCategories')
    .select('id')
    .where('id', '=', categoryId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (row === undefined) {
    throw refuse('categoryNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_CATEGORY_ENTITY, entityId: categoryId },
    });
  }
}

/**
 * An option of a product: its category has a stocked field and the option names one value of it,
 * no other option of the product holds that value, and their categories tell options apart by the
 * same field ("Warna"). They move to another category one by one (`moveOptions`), and one added
 * offline in the old category still belongs, so a product may stand in two such categories. A
 * product id is never an item's own id, so a sell price set on the product never lands on one option.
 */
export function checkOption(
  item: { readonly values: FieldValues },
  product: {
    /** The fields of the item's category; null when it has none. */
    readonly fields: readonly CategoryField[] | null;
    readonly idIsAnItem: boolean;
    /** Its other options on the list, each with its category's fields. */
    readonly others: readonly {
      readonly fields: readonly CategoryField[] | null;
      readonly values: FieldValues;
    }[];
  },
): void {
  const invalid = (issue: string) =>
    refuse('optionInvalid', { code: 'VALIDATION_FAILED', details: { field: 'productId', issue } });
  const field = product.fields === null ? null : stockedField({ fields: product.fields });
  if (field === null) throw invalid('category has no stocked field');
  const value = item.values[field.id] ?? [];
  if (value.length !== 1) throw invalid('one option value');
  if (product.idIsAnItem) throw invalid('product id is an item');
  for (const other of product.others) {
    const theirs = other.fields === null ? null : stockedField({ fields: other.fields });
    if (theirs === null || valueKey(theirs.label) !== valueKey(field.label)) {
      throw invalid('options told apart by one field');
    }
    const held = other.values[theirs.id] ?? [];
    if (held.some((v) => valueKey(v) === valueKey(value[0]!))) {
      throw refuse('optionTaken', {
        code: 'VALIDATION_FAILED',
        details: { field: 'values', issue: 'option taken' },
      });
    }
  }
}

async function requireSoundOption(db: Db, op: SignedOperation): Promise<void> {
  const { productId, categoryId, values } = payloadOf<{
    productId?: string | null;
    categoryId: string | null;
    values: FieldValues;
  }>(op);
  if (productId === undefined || productId === null) return;
  const fieldsOf = (fields: string | null | undefined) =>
    fields == null ? null : (JSON.parse(fields) as CategoryField[]);
  const category = await db
    .selectFrom('inventoryCategories')
    .select('fields')
    .where('id', '=', categoryId ?? '')
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  const clash = await db
    .selectFrom('inventoryItems')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', productId)
    .executeTakeFirst();
  const others = await db
    .selectFrom('inventoryItems as i')
    .leftJoin('inventoryCategories as c', 'c.id', 'i.categoryId')
    .select(['c.fields', 'i.fieldValues'])
    .where('i.tenantId', '=', op.tenantId)
    .where('i.productId', '=', productId)
    .where('i.id', '!=', op.entityId)
    .where('i.archived', '=', 0)
    .execute();
  checkOption(
    { values },
    {
      fields: fieldsOf(category?.fields),
      idIsAnItem: clash !== undefined,
      others: others.map((other) => ({
        fields: fieldsOf(other.fields),
        values: JSON.parse(other.fieldValues) as FieldValues,
      })),
    },
  );
}

export const itemAddedRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('inventoryItems')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'itemId', issue: 'already exists' },
    });
  }
  await requireCategoryOf(db, op);
  await requireSoundOption(db, op);
};

export const itemEditedRule: Rule = async (op, { db }) => {
  const part = await requirePart(db, op, op.entityId);
  await requireCategoryOf(db, op);
  // Stock never turns into a service or back: its pieces would drop out of every count.
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  if (
    (await isServiceCategory(db, op.tenantId, part.categoryId)) !==
    (await isServiceCategory(db, op.tenantId, categoryId))
  ) {
    throw refuse('serviceKindFixed', {
      code: 'VALIDATION_FAILED',
      details: { field: 'categoryId', entityId: op.entityId },
    });
  }
  // Taking an option off the list frees its value for another; an archived option is not checked.
  if (!payloadOf<{ archived: boolean }>(op).archived) await requireSoundOption(db, op);
};

/** The payload's shape is checked by its schema; what fields and format must agree on, here. */
function requireSoundCategory(op: SignedOperation): void {
  const problem = categoryProblem(payloadOf<CategoryShape>(op));
  if (problem !== null) {
    throw refuse('categoryInvalid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'fields', issue: problem },
    });
  }
}

export const categoryAddedRule: Rule = async (op, { db }) => {
  const taken = await db
    .selectFrom('inventoryCategories')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'categoryId', issue: 'already exists' },
    });
  }
  requireSoundCategory(op);
  const { service, isPart } = payloadOf<{ service?: boolean; isPart: boolean }>(op);
  if (service === true && isPart) throw servicePart();
};

/** A Jasa category holds no spareparts: a servisan takes its parts from stock. */
function servicePart() {
  return refuse('servicePart', {
    code: 'VALIDATION_FAILED',
    details: { field: 'isPart', issue: 'a Jasa category keeps no stock' },
  });
}

export const categoryEditedRule: Rule = async (op, { db }) => {
  const row = await db
    .selectFrom('inventoryCategories')
    .select(['id', 'service', 'fields'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (row === undefined) {
    throw refuse('categoryNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_CATEGORY_ENTITY, entityId: op.entityId },
    });
  }
  requireSoundCategory(op);
  if (Number(row.service) === 1 && payloadOf<{ isPart: boolean }>(op).isPart) throw servicePart();
  // Options are told apart by the stocked field: it stays while the list has some.
  if (losesStockedField(parseFields(row.fields), payloadOf<CategoryShape>(op).fields)) {
    const option = await db
      .selectFrom('inventoryItems')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('categoryId', '=', op.entityId)
      .where('productId', 'is not', null)
      .where('archived', '=', 0)
      .limit(1)
      .executeTakeFirst();
    if (option !== undefined) {
      throw refuse('categoryHasOptions', {
        code: 'VALIDATION_FAILED',
        details: { field: 'fields', issue: 'options are told apart by the stocked field' },
      });
    }
  }
};

export const stockCountedRule: Rule = async (op, { db }) => {
  await requireFreshMovement(db, op);
  const payload = payloadOf<{
    itemId: string;
    counted: number;
    expected: number;
    note: string | null;
  }>(op);
  await requireStocked(db, op, payload.itemId);
  // Lowering stock writes parts off: whoever does it says why, as a lost transfer line does.
  if (countNeedsReason(payload.counted, payload.expected) && (payload.note ?? '').trim() === '') {
    throw refuse('reasonRequired', {
      code: 'VALIDATION_FAILED',
      details: { field: 'note', issue: 'required to lower stock' },
    });
  }
};

/** A minimum is for a part of this business (a store op: the store is the op's own). */
export const minimumSetRule: Rule = async (op, { db }) => {
  await requireStocked(db, op, op.entityId);
};

/** A part of this business moving between its stock and Rusak, in a fresh movement. */
async function requireMove(db: Db, op: SignedOperation): Promise<{ itemId: string; qty: number }> {
  await requireFreshMovement(db, op);
  const payload = payloadOf<{ itemId: string; qty: number }>(op);
  // An archived part can still be set aside or brought back: it is still on the shelf.
  await requireStocked(db, op, payload.itemId);
  return payload;
}

/** Parts set aside into Rusak: no more than the stock held when they were moved. */
export const stockMovedRule: Rule = async (op, { db }) => {
  const payload = await requireMove(db, op);
  await requireHeld(db, op, 'stock', { ...payload, at: op.timestamp, id: op.entityId });
};

/** Parts brought back out of Rusak: no more than Rusak held. */
export const movedFromRusakRule: Rule = async (op, { db }) => {
  const payload = await requireMove(db, op);
  await requireInRusak(db, op, { ...payload, at: op.timestamp, id: op.entityId });
};

async function checkUse(
  targets: PartUseTargets,
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  action: 'take' | 'putBack',
): Promise<UsePayload> {
  const payload = payloadOf<UsePayload>(op);
  const { label } = await targets[payload.use.kind].check({
    op,
    useId: payload.use.id,
    action,
    db: ctx.db,
    holdsPermission: (userId, permissionId, options) =>
      ctx.holdsPermission(userId, permissionId, options),
    deviceSyncedAt: ctx.deviceSyncedAt ?? null,
    unheardFrom: async (types, ids) => (await ctx.unheardFrom?.(types, ids)) ?? null,
    ...(ctx.pulled === undefined
      ? {}
      : { pulled: (ids: readonly string[], types?: readonly string[]) => ctx.pulled!(ids, types) }),
  });
  // The label is only for display, but it is signed: it must say what the use really is.
  if (label !== payload.use.label) {
    throw refuse('wrongUse', {
      code: 'VALIDATION_FAILED',
      details: { field: 'use.label', issue: `expected ${label}` },
    });
  }
  return payload;
}

/**
 * Whether an item had left the list when the op was made, and its device knew. One sold, used or
 * sent before that (by phone time), or by a device that had not heard, left the shelf all the same:
 * refusing it would only leave the stock wrong and lose the money taken for it.
 */
export async function takenOffList(
  ctx: Pick<Parameters<Rule>[1], 'unheard'>,
  op: SignedOperation,
  item: {
    readonly id: string;
    readonly archived: number | boolean;
    readonly updatedAt: number | string | bigint;
  },
): Promise<boolean> {
  if (Number(item.archived) !== 1 || Number(item.updatedAt) > op.timestamp) return false;
  return !(await isUnheard(ctx, [item.id]));
}

export function itemTakenRule(targets: PartUseTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<UsePayload>(op);
    const part = await requireStocked(ctx.db, op, payload.itemId);
    if (await takenOffList(ctx, op, { ...part, id: payload.itemId })) {
      throw refuse('itemArchived', { details: { entityId: payload.itemId } });
    }
    await checkUse(targets, op, ctx, 'take');
  };
}

interface RusakProof {
  readonly rusak?: true;
  readonly note?: string;
  readonly photo?: unknown;
}

/**
 * A part put back damaged says what was wrong with it: a note or a photo, for the owner to check in
 * Perlu dicek (owner decision 2026-12-09). A Manajer's `stock_damaged` always carries its note.
 */
export function requireRusakProof(payload: RusakProof): void {
  if (payload.rusak !== true || payload.note !== undefined || payload.photo !== undefined) return;
  throw refuse('rusakNeedsProof', {
    code: 'VALIDATION_FAILED',
    details: { field: 'note', issue: 'a damaged part needs a note or a photo' },
  });
}

export function itemPutBackRule(targets: PartUseTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    requireRusakProof(payloadOf<RusakProof>(op));
    const payload = payloadOf<UsePayload>(op);
    // An archived part can still come back: it was taken before it left the list.
    await requireStocked(ctx.db, op, payload.itemId);
    await checkUse(targets, op, ctx, 'putBack');
    // Only what this use took can go back, so a put-back never invents stock.
    const out = await outOnUse(ctx.db, op, payload.itemId, payload.use);
    if (payload.qty > out) {
      throw refuse('moreThanTaken', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: `only ${String(out)} taken` },
      });
    }
  };
}

interface ReceivedPayload {
  readonly itemId: string;
  readonly qty: number;
  readonly source: {
    readonly kind: keyof AllStockSourceTargets;
    readonly id: string;
    readonly label: string;
  };
  readonly place?: 'rusak';
}

/**
 * Parts come into stock only as their source says: the receipt lists this part in this quantity,
 * and it comes in once. An archived part can still arrive (it was on the order).
 */
export function stockReceivedRule(sources: AllStockSourceTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<ReceivedPayload>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    await requireOwnership(ctx.db, op, payload.itemId, STOCK_OWNERSHIP[payload.source.kind]);
    // Broken parts come into Rusak only from the sources that can bring them, each of which checks
    // the place itself.
    if (payload.place === 'rusak' && !RUSAK_SOURCE_KINDS.includes(payload.source.kind)) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'place', issue: 'nothing broken comes from it' },
      });
    }
    const { label, fits } = await sources[payload.source.kind].check({
      op,
      bySystem: ctx.bySystem === true,
      sourceId: payload.source.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.source.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'source.label', issue: `expected ${label}` },
      });
    }
    if (
      fits !== undefined &&
      !(await fittingPartIds(ctx.db, op.tenantId, fits)).includes(payload.itemId)
    ) {
      throw refuse('partNotForPhone', {
        code: 'VALIDATION_FAILED',
        details: { field: 'itemId', issue: `not listed for ${fits.brand} ${fits.model}` },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.source.id)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'received')
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'source.id', issue: 'already in stock' },
      });
    }
  };
}

/**
 * A price goes on stock that arrived in this store, for the part that arrived. Prices stay with
 * whoever buys (owner decision 2026-12-01): a buyer who received it may price it once, at receiving
 * or later; anyone else, or a second price (a fix), needs to see costs, so nobody overwrites a price
 * they cannot read. Someone who only counts deliveries in (a Kasir) prices nothing.
 */
export function stockCostedRule(sources: StockSourceTargets): Rule {
  return async (op, ctx) => {
    const payload = payloadOf<{
      readonly itemId: string;
      readonly unitCost: number;
      readonly totalCost?: number | null;
    }>(op);
    const movement = await ctx.db
      .selectFrom('inventoryMovements')
      .select(['kind', 'itemId', 'userId', 'useKind', 'useId', 'qty'])
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .executeTakeFirst();
    // A Kiriman's or a return's parts leaving are priced only by the server, frozen when they left.
    const frozenSend =
      movement?.kind === 'sent' &&
      FROZEN_SEND_KINDS.includes(movement.useKind ?? '') &&
      ctx.bySystem === true;
    if (
      movement === undefined ||
      (movement.kind !== 'received' && !frozenSend) ||
      movement.itemId !== payload.itemId
    ) {
      throw refuse('notReceived', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: INVENTORY_MOVEMENT_ENTITY, entityId: op.entityId },
      });
    }
    // Titip jual has no buy price: a piece costs its payout once it is gone.
    await requireOwnership(ctx.db, op, payload.itemId, 'buy');
    // What all its pieces cost, when given, is what its price a piece rounds from, and only when that
    // price times the pieces is not it.
    const totalCost = payload.totalCost ?? null;
    if (totalCost !== null) {
      const pieces = costOfPieces(totalCost, Number(movement.qty));
      if (pieces.unitCost !== payload.unitCost || pieces.totalCost !== totalCost) {
        throw refuse('costNotPieces', {
          code: 'VALIDATION_FAILED',
          details: { field: 'totalCost', issue: 'not what its price a piece rounds from' },
        });
      }
    }
    // The store's own parts coming back, or a supplier's replacement, come in at the average: a
    // typed price would move the average and the worth of every part on the shelf (cost.ts
    // `restocks`). Only the server prices them, at what their source says (a return's parts at what
    // they left at).
    if (
      RESTOCK_SOURCE_KINDS.includes(movement.useKind as StockSourceKind) &&
      ctx.bySystem !== true
    ) {
      throw refuse('costAtAverage', {
        code: 'VALIDATION_FAILED',
        details: { field: 'unitCost', issue: 'comes in at the average' },
      });
    }
    // The server pricing it itself: only at what the source's own records say (a delivery at its
    // bill's price, over a price typed at receiving), never one its source does not give.
    if (ctx.bySystem === true) {
      const expected = await systemStockCost(
        ctx.db,
        { ...sources, ...TRANSFER_STOCK_SOURCES },
        { tenantId: op.tenantId, storeId: op.storeId ?? '' },
        op.entityId,
      );
      if (
        expected?.itemId !== payload.itemId ||
        expected.unitCost !== payload.unitCost ||
        expected.totalCost !== totalCost
      ) {
        throw refuse('costNotYours', {
          code: 'PERMISSION_DENIED',
          details: { permissionId: INVENTORY_PERMISSION.readCost, issue: 'not as its source says' },
        });
      }
      return;
    }
    // A Kiriman arrival the server priced from its sender (the sender's average, or a Gudang's harga
    // kirim, which is what the store owes the Gudang) keeps that price: only a price this person
    // gave it themselves, on an arrival the sender had no cost for, may be fixed. A Gudang's arrival
    // is never the receiving store's to price: its harga kirim is what the store owes it.
    if (movement.useKind === 'transfer_arrival') {
      const sender = await ctx.db
        .selectFrom('inventoryTransferArrivals as a')
        .innerJoin('inventoryTransfers as t', (join) =>
          join.onRef('t.id', '=', 'a.transferId').onRef('t.tenantId', '=', 'a.tenantId'),
        )
        .select('t.storeId')
        .where('a.id', '=', movement.useId ?? '')
        .where('a.tenantId', '=', op.tenantId)
        .executeTakeFirst();
      const senderKind = sender === undefined ? null : await ctx.storeKind(sender.storeId);
      if (senderKind !== null && senderKind !== 'store') {
        throw refuse('costFromSender', {
          code: 'VALIDATION_FAILED',
          details: { field: 'unitCost', issue: 'priced by the sending Gudang' },
        });
      }
      const given = await ctx.db
        .selectFrom('inventoryCosts')
        .select('userId')
        .where('movementId', '=', op.entityId)
        .where('tenantId', '=', op.tenantId)
        .executeTakeFirst();
      if (given !== undefined && given.userId !== op.userId) {
        throw refuse('costFromSender', {
          code: 'VALIDATION_FAILED',
          details: { field: 'unitCost', issue: 'priced from the sending store' },
        });
      }
    }
    if (await ctx.holdsPermission(op.userId, INVENTORY_PERMISSION.readCost)) return;
    // Who buys from this source; none for inventory's own (a transfer's arrival).
    const source: StockSourceTarget | undefined = (
      sources as Readonly<Partial<Record<string, StockSourceTarget>>>
    )[movement.useKind ?? ''];
    const buy = source?.pricedBy;
    const buys = buy !== undefined && (await ctx.holdsPermission(op.userId, buy));
    // Judged where costs are held (the server, an owner's phone); a store device has none to find.
    const priced = await ctx.db
      .selectFrom('inventoryCosts')
      .select('movementId')
      .where('movementId', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirst();
    if (!buys || movement.userId !== op.userId || priced !== undefined) {
      throw refuse('costNotYours', {
        code: 'PERMISSION_DENIED',
        details: {
          permissionId: INVENTORY_PERMISSION.readCost,
          issue: 'priced by its buyer, once',
        },
      });
    }
  };
}

/**
 * Modal awal: a price on a count's movement, for stock that was counted rather than bought
 * (a new item with shelf stock, a correction). First set only while the part has no cost in this
 * store, so it starts the average; once set, a mistyped one is corrected on the same count, whatever
 * was bought since, until pieces went to another store or back to a supplier: those left at a cost
 * frozen from it (`FROZEN_SEND_KINDS`), which a new price would no longer match. The permission is reading costs (owners by default), checked as
 * the type's own.
 */
export const openingCostSetRule: Rule = async (op, { db }) => {
  const payload = payloadOf<{ readonly itemId: string }>(op);
  await requireOwnership(db, op, payload.itemId, 'buy');
  const movement = await db
    .selectFrom('inventoryMovements')
    .select(['kind', 'itemId', 'counted', 'place', 'at'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (
    movement === undefined ||
    movement.kind !== 'counted' ||
    movement.place !== 'stock' ||
    Number(movement.counted ?? 0) <= 0 ||
    movement.itemId !== payload.itemId
  ) {
    throw refuse('notCounted', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_MOVEMENT_ENTITY, entityId: op.entityId },
    });
  }
  const already = await db
    .selectFrom('inventoryCosts')
    .select('movementId')
    .where('tenantId', '=', op.tenantId)
    .where('movementId', '=', op.entityId)
    .executeTakeFirst();
  if (already !== undefined) {
    const sentOn = await db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'sent')
      .where('useKind', 'in', [...FROZEN_SEND_KINDS])
      .where('at', '>=', movement.at)
      .executeTakeFirst();
    if (sentOn !== undefined) {
      throw refuse('openingCostSentOn', {
        code: 'VALIDATION_FAILED',
        details: { field: 'unitCost', issue: 'pieces left at a cost frozen from it' },
      });
    }
    return;
  }
  // A price on a receipt an owner voided is no longer what the stock cost (cost.ts foldCost), and a
  // part out of a dead phone never said what the others did.
  const priced = await db
    .selectFrom('inventoryCosts as c')
    .leftJoin('inventoryMovements as m', (join) =>
      join.onRef('m.id', '=', 'c.movementId').onRef('m.tenantId', '=', 'c.tenantId'),
    )
    .select('c.movementId')
    .where('c.tenantId', '=', op.tenantId)
    .where('c.storeId', '=', op.storeId ?? '')
    .where('c.itemId', '=', payload.itemId)
    .where((eb) => eb.or([eb('m.useKind', 'is', null), eb('m.useKind', '!=', 'donor_phone')]))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('inventoryMovements as r')
            .select('r.id')
            .whereRef('r.tenantId', '=', 'c.tenantId')
            .whereRef('r.useId', '=', 'm.useId')
            .whereRef('r.itemId', '=', 'c.itemId')
            .where('r.kind', '=', 'reversed'),
        ),
      ),
    )
    .executeTakeFirst();
  if (priced !== undefined) {
    throw refuse('openingCostTaken', {
      code: 'VALIDATION_FAILED',
      details: { field: 'unitCost', issue: 'the part already has a cost here' },
    });
  }
};

/** Pieces of one part at one of the store's places: its usable stock unless it says Rusak. */
interface PlacedPieces {
  readonly itemId: string;
  readonly qty: number;
  readonly place?: StockPlace;
}

/**
 * How far counts since a record's parts came in lowered their place, net: a part counted down and
 * found again counts nothing. An open stok opname's count is judged as its approval would apply it.
 */
async function countedDownSince(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  sourceId: string,
  itemId: string,
  place: StockPlace,
  until: { readonly at: number; readonly id: string },
): Promise<number> {
  const storeId = op.storeId ?? '';
  const rows = await db
    .selectFrom('inventoryMovements')
    .select(['id', 'kind', 'qty', 'place', 'fromPlace', 'counted', 'at', 'useId'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeId)
    .where('itemId', '=', itemId)
    .execute();
  const after = (
    a: { readonly at: number; readonly id: string | null },
    b: { readonly at: number; readonly id: string | null },
  ): boolean => a.at > b.at || (a.at === b.at && (a.id ?? '') > (b.id ?? ''));
  const ordered = rows
    .map((row) => ({ ...row, at: Number(row.at), qty: Number(row.qty) }))
    .sort((a, b) => (after(a, b) ? 1 : -1));
  const came = ordered.find((row) => row.useId === sourceId && row.kind !== 'reversed');
  if (came === undefined) return 0;
  const counts = await db
    .selectFrom('inventoryOpnameCounts as c')
    .innerJoin('inventoryOpnames as o', 'o.id', 'c.opnameId')
    .select(['c.id', 'c.counted', 'c.countedAt', 'c.at'])
    .where('c.tenantId', '=', op.tenantId)
    .where('c.storeId', '=', storeId)
    .where('c.itemId', '=', itemId)
    .where('c.place', '=', place)
    .where('o.stage', 'in', ['counting', 'submitted'])
    .execute();
  // A part counted again in the same opname stands at its latest count.
  const latest = counts
    .map((row) => ({ ...row, at: Number(row.at) }))
    .sort((a, b) => (after(a, b) ? -1 : 1))[0];
  if (latest !== undefined) {
    ordered.push({
      id: latest.id,
      kind: 'counted',
      qty: 0,
      place,
      fromPlace: null,
      counted: Number(latest.counted),
      at: Number(latest.countedAt),
      useId: null,
    });
    ordered.sort((a, b) => (after(a, b) ? 1 : -1));
  }
  let onHand = 0;
  let net = 0;
  for (const row of ordered) {
    if (row.kind === 'counted') {
      if (row.place === place) {
        const now = Number(row.counted ?? onHand + row.qty);
        if (after(row, came) && !after(row, until)) net += now - onHand;
        onHand = now;
      }
    } else {
      onHand += placeQty({ qty: row.qty, place: row.place, fromPlace: row.fromPlace }, place);
    }
  }
  return Math.max(0, -net);
}

/**
 * The parts a record brought in can leave stock again only while they are all still there: the
 * store held at least as many when it was taken back, and holds as many now (a take synced since
 * counts too). Once some were taken or sent on, reversing would leave stock below zero; and once a
 * count since found fewer than the app said, the missing pieces already left with that count, so
 * reversing would take them off twice.
 */
export async function requireReversible(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId' | 'timestamp' | 'entityId'>,
  /** The record that brought them in, which its movements are filed under. */
  sourceId: string,
  lines: readonly PlacedPieces[],
): Promise<void> {
  for (const line of lines) {
    const place = line.place ?? 'stock';
    const down = await countedDownSince(db, op, sourceId, line.itemId, place, {
      at: op.timestamp,
      id: op.entityId,
    });
    if (down > 0) {
      throw refuse('stockMovedOn', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `${line.itemId}: counted down by ${String(down)}` },
      });
    }
    const then = await onHandBefore(db, op, line.itemId, place, {
      at: op.timestamp,
      id: op.entityId,
    });
    const now = await onHandBefore(db, op, line.itemId, place, {
      at: Number.MAX_SAFE_INTEGER,
      id: op.entityId,
    });
    if (Math.min(then, now) < line.qty) {
      throw refuse('stockMovedOn', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `${line.itemId}: only ${String(Math.min(then, now))}` },
      });
    }
  }
}

/** Comes before every id, and is one: the server's id columns take nothing but uuids. */
const NO_ENTITY = '00000000-0000-0000-0000-000000000000';

/**
 * Whether a receipt's parts could all leave this store's stock now (`requireReversible`): what a
 * screen offers to void.
 */
export async function isReversible(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string; readonly sourceId: string },
  lines: readonly PlacedPieces[],
): Promise<boolean> {
  try {
    await requireReversible(
      db,
      { ...scope, timestamp: Number.MAX_SAFE_INTEGER, entityId: NO_ENTITY },
      scope.sourceId,
      lines,
    );
    return true;
  } catch (error) {
    if (error instanceof DomainError) return false;
    throw error;
  }
}

/**
 * A receipt's parts leave stock once, as they came, on the way to voiding it: the same part and
 * quantity the receipt brought into this store, from the place it brought them to, while the
 * receipt still stands and all its parts are still there. They come before the void, which then requires them (`requireReversed`), so a
 * receipt never ends voided with its parts still counted in stock.
 */
export function receiptReversedRule(sources: AllStockSourceTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly place?: 'rusak';
      readonly source: {
        readonly kind: VoidableSourceKind;
        readonly id: string;
        readonly label: string;
      };
    }>(op);
    const came = await ctx.db
      .selectFrom('inventoryMovements')
      .select(['qty', 'useLabel', 'place'])
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('useId', '=', payload.source.id)
      .where('useKind', '=', payload.source.kind)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'received')
      .executeTakeFirst();
    if (came === undefined || !VOIDABLE_SOURCE_KINDS.includes(payload.source.kind)) {
      throw refuse('notReceived', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: INVENTORY_MOVEMENT_ENTITY, entityId: payload.source.id },
      });
    }
    if (
      Number(came.qty) !== payload.qty ||
      came.useLabel !== payload.source.label ||
      came.place !== (payload.place ?? 'stock')
    ) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: 'not as it came in' },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.source.id)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'reversed')
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'source.id', issue: 'already taken back out' },
      });
    }
    const voidedBy = await sources[payload.source.kind].voidedBy?.({
      db: ctx.db,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      sourceId: payload.source.id,
    });
    if (voidedBy !== null && voidedBy !== undefined) {
      throw refuse('alreadyVoided', {
        code: 'VALIDATION_FAILED',
        details: { field: 'source.id', issue: 'already voided' },
      });
    }
    await sources[payload.source.kind].checkVoid?.({
      db: ctx.db,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      sourceId: payload.source.id,
      itemId: payload.itemId,
      qty: payload.qty,
    });
    await requireReversible(ctx.db, op, payload.source.id, [payload]);
  };
}

/**
 * A receipt is voided only after its parts left stock: every line taken back out by the person
 * voiding it, as it came (`receiptReversedRule`). A device that sent the void alone is refused.
 */
export async function requireReversed(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId' | 'userId' | 'entityId'>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): Promise<void> {
  const reversed = await db
    .selectFrom('inventoryMovements')
    .select(['itemId', 'qty', 'userId'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('useId', '=', op.entityId)
    .where('kind', '=', 'reversed')
    .execute();
  const out = new Map<string, number>();
  for (const row of reversed) {
    if (row.userId === op.userId) {
      out.set(row.itemId, (out.get(row.itemId) ?? 0) - Number(row.qty));
    }
  }
  const came = new Map<string, number>();
  for (const line of lines) came.set(line.itemId, (came.get(line.itemId) ?? 0) + line.qty);
  for (const [itemId, qty] of came) {
    if (out.get(itemId) !== qty) {
      throw refuse('notReversed', {
        code: 'VALIDATION_FAILED',
        details: {
          field: 'lines',
          issue: `${itemId}: ${String(out.get(itemId) ?? 0)} of ${String(qty)} taken out`,
        },
      });
    }
  }
}

/**
 * A record that brings parts into stock stands only with every one of its lines there: a movement
 * filed under it (`source`) for each part, in the line's quantity. Its unit's close asks this once
 * the whole unit was folded (core op-units.ts `whole`), so a delivery, an arrival or a cancelled
 * Kiriman never stands without its stock.
 */
export async function requireInStock(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  source: { readonly kind: StockSourceKind; readonly id: string },
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): Promise<void> {
  const came = await db
    .selectFrom('inventoryMovements')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('useKind', '=', source.kind)
    .where('useId', '=', source.id)
    .where('kind', '=', 'received')
    .execute();
  const inStock = new Map<string, number>();
  for (const row of came) {
    inStock.set(row.itemId, (inStock.get(row.itemId) ?? 0) + Number(row.qty));
  }
  const listed = new Map<string, number>();
  for (const line of lines) listed.set(line.itemId, (listed.get(line.itemId) ?? 0) + line.qty);
  for (const itemId of new Set([...listed.keys(), ...inStock.keys()])) {
    if ((inStock.get(itemId) ?? 0) !== (listed.get(itemId) ?? 0)) {
      throw refuse('notInStock', {
        code: 'VALIDATION_FAILED',
        details: {
          field: 'lines',
          issue: `${itemId}: ${String(inStock.get(itemId) ?? 0)} of ${String(listed.get(itemId) ?? 0)} in stock`,
        },
      });
    }
  }
}

/**
 * The unit of a record that brings parts into stock (`RECORDED_WITH_STOCK_SOURCE_KINDS`): it closes
 * the movements filed under it, and stands only with each of its lines among them. A `kind` read as
 * null brings nothing in, and the record stands on its own.
 */
export function inStockUnit(
  /** The source its movements are filed under; from the op where its answer decides. */
  kind:
    | RecordedWithStockSourceKind
    | ((op: Pick<SignedOperation, 'payload'>) => RecordedWithStockSourceKind | null),
  linesOf: (
    op: SignedOperation,
    db: Db,
  ) => Promise<readonly { readonly itemId: string; readonly qty: number }[]>,
): OperationUnit {
  const kindOf = typeof kind === 'function' ? kind : () => kind;
  return {
    role: 'close',
    key: (op) => (kindOf(op as SignedOperation) === null ? null : op.entityId),
    async whole(op, db) {
      const from = kindOf(op);
      if (from === null) return;
      await requireInStock(
        db as Db,
        op,
        { kind: from, id: op.entityId },
        await linesOf(op, db as Db),
      );
    },
  };
}

/** The lines a record lists in its own payload (a delivery, an arrival). */
export function payloadLines(
  op: SignedOperation,
): Promise<readonly { readonly itemId: string; readonly qty: number }[]> {
  return Promise.resolve(
    payloadOf<{ lines: readonly { readonly itemId: string; readonly qty: number }[] }>(op).lines,
  );
}

/** Why a delivery or arrival is voided: required, as the person voiding it writes it. */
export function requireVoidReason(op: SignedOperation): void {
  const { reason } = payloadOf<{ readonly reason: string | null }>(op);
  if ((reason ?? '').trim() === '') {
    throw refuse('reasonRequired', {
      code: 'VALIDATION_FAILED',
      details: { field: 'reason', issue: 'required to void' },
    });
  }
}

interface SentPayload {
  readonly itemId: string;
  readonly qty: number;
  readonly sink: { readonly kind: StockSinkKind; readonly id: string; readonly label: string };
  readonly place?: 'rusak';
}

/**
 * Parts leave stock only as their transfer (or settlement) says: this part, in this quantity, by
 * the same person, once. An archived part can still be sent: it was on the transfer.
 */
export const stockSentRule: Rule = async (op, ctx) => {
  await requireFreshMovement(ctx.db, op);
  const payload = payloadOf<SentPayload>(op);
  await requireStocked(ctx.db, op, payload.itemId);
  const { label } = await STOCK_SINKS[payload.sink.kind].check({
    op,
    sourceId: payload.sink.id,
    itemId: payload.itemId,
    qty: payload.qty,
    db: ctx.db,
  });
  if (label !== payload.sink.label) {
    throw refuse('wrongSource', {
      code: 'VALIDATION_FAILED',
      details: { field: 'sink.label', issue: `expected ${label}` },
    });
  }
  const already = await ctx.db
    .selectFrom('inventoryMovements')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('useId', '=', payload.sink.id)
    .where('itemId', '=', payload.itemId)
    .where('kind', '=', 'sent')
    .executeTakeFirst();
  if (already !== undefined) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'sink.id', issue: 'already sent' },
    });
  }
  // What a store sends back broken lowers what it owes the Gudang: never more than its Rusak held.
  // Pieces an owner settles as arrived after all are at the Gudang whatever Rusak holds now: as with
  // stock, it goes below zero until a count.
  if (payload.place === 'rusak' && payload.sink.kind === 'transfer') {
    await requireHeld(ctx.db, op, 'rusak', { ...payload, at: op.timestamp, id: op.entityId });
  }
};

/**
 * Pieces leave stock for a sale only as the sale says: this item, in this quantity, once. The sales
 * module checks its own record (a sink wired at the composition root). Selling past the stock this
 * store shows is allowed (the count can be wrong); stock below zero goes to Perlu dicek.
 */
/**
 * Pieces back from a cancelled sale: the sale says it is cancelled and sold them, and no more come
 * back than left for it (each item once per sale, so a second take-back finds nothing left).
 */
export function itemSaleReversedRule(sinks: StockSinkTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly sink: { readonly kind: 'sale'; readonly id: string; readonly label: string };
    }>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    const sink = sinks[payload.sink.kind];
    if (sink.checkBack === undefined) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.kind', issue: 'nothing comes back from it' },
      });
    }
    const { label } = await sink.checkBack({
      op,
      sourceId: payload.sink.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.sink.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.label', issue: `expected ${label}` },
      });
    }
    const left = await ctx.db
      .selectFrom('inventoryMovements')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('qty'), eb.lit(0)).as('net'))
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.sink.id)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'sold')
      .executeTakeFirstOrThrow();
    // Sold pieces are negative; each one back adds one, up to none left out.
    if (Number(left.net) + payload.qty > 0) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: `at most ${String(-Number(left.net))}` },
      });
    }
  };
}

/** A warranty swap: as its claim says, under it, once. */
export function itemWarrantySwappedRule(sinks: StockSinkTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly sink: { readonly kind: 'warranty'; readonly id: string; readonly label: string };
    }>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    const { label } = await sinks[payload.sink.kind].check({
      op,
      sourceId: payload.sink.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.sink.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.label', issue: `expected ${label}` },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.sink.id)
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.id', issue: 'already swapped' },
      });
    }
  };
}

export function itemSoldRule(sinks: StockSinkTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly sink: { readonly kind: 'sale'; readonly id: string; readonly label: string };
    }>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    const { label } = await sinks[payload.sink.kind].check({
      op,
      sourceId: payload.sink.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.sink.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.label', issue: `expected ${label}` },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.sink.id)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'sold')
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.id', issue: 'already sold' },
      });
    }
  };
}

/**
 * Parts go back to a supplier only as their return says: this part, from this place, in this
 * quantity, by the same person, once. The module that keeps returns (purchasing) checks the record.
 * Out of Rusak, never more than Rusak held then.
 */
export function stockReturnedRule(sinks: StockSinkTargets): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly place: StockPlace;
      readonly sink: {
        readonly kind: OutsideStockSinkKind;
        readonly id: string;
        readonly label: string;
      };
    }>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    await requireOwnership(ctx.db, op, payload.itemId, STOCK_OWNERSHIP[payload.sink.kind]);
    const { label } = await sinks[payload.sink.kind].check({
      op,
      sourceId: payload.sink.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.sink.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.label', issue: `expected ${label}` },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.sink.id)
      .where('itemId', '=', payload.itemId)
      .where('kind', '=', 'sent')
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.id', issue: 'already sent' },
      });
    }
    if (payload.place === 'rusak') {
      await requireInRusak(ctx.db, op, { ...payload, at: op.timestamp, id: op.entityId });
    }
  };
}

/**
 * Only a move into Rusak of this store has a cause to change: parts set aside, put back damaged,
 * come back faulty from a sale, or broken on a Kiriman from another store. Parts a supplier refused,
 * or a count of Rusak, have none.
 */
export const rusakCauseChangedRule: Rule = async (op, { db }) => {
  const movement = await db
    .selectFrom('inventoryMovements')
    .select(['kind', 'place', 'qty', 'useKind'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (
    movement === undefined ||
    movement.place !== 'rusak' ||
    Number(movement.qty) <= 0 ||
    !(
      (INTO_RUSAK_KINDS as readonly string[]).includes(movement.kind) ||
      (movement.kind === 'received' && movement.useKind === 'transfer_arrival')
    )
  ) {
    throw refuse('notIntoRusak', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_MOVEMENT_ENTITY, entityId: op.entityId },
    });
  }
};

/**
 * Titip jual pieces go back to their supplier only as the visit says (the module that keeps it,
 * purchasing, checks the record): this item, from this place, in this quantity, by the same person,
 * once. Never more than the place held then: nothing is owed for a piece taken back, so one that
 * is not there cannot leave this way.
 */
export function stockTakenBackRule(sinks: Pick<StockSinkTargets, 'consignment_return'>): Rule {
  return async (op, ctx) => {
    await requireFreshMovement(ctx.db, op);
    const payload = payloadOf<{
      readonly itemId: string;
      readonly qty: number;
      readonly place: StockPlace;
      readonly sink: {
        readonly kind: 'consignment_return';
        readonly id: string;
        readonly label: string;
      };
    }>(op);
    await requireStocked(ctx.db, op, payload.itemId);
    await requireOwnership(ctx.db, op, payload.itemId, STOCK_OWNERSHIP[payload.sink.kind]);
    const { label } = await sinks[payload.sink.kind].check({
      op,
      sourceId: payload.sink.id,
      itemId: payload.itemId,
      qty: payload.qty,
      db: ctx.db,
      holdsPermission: (userId, permissionId, options) =>
        ctx.holdsPermission(userId, permissionId, options),
    });
    if (label !== payload.sink.label) {
      throw refuse('wrongSource', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.label', issue: `expected ${label}` },
      });
    }
    const already = await ctx.db
      .selectFrom('inventoryMovements')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('useId', '=', payload.sink.id)
      .where('itemId', '=', payload.itemId)
      .where('place', '=', payload.place)
      .where('kind', '=', 'sent')
      .executeTakeFirst();
    if (already !== undefined) {
      throw refuse('alreadyRecorded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'sink.id', issue: 'already taken back' },
      });
    }
    await requireHeld(ctx.db, op, payload.place, { ...payload, at: op.timestamp, id: op.entityId });
  };
}

/**
 * A record that takes parts out of stock stands only with every one of its lines gone: a `sent`
 * movement filed under it (`sink`) for each part and place, in the line's quantity. Its unit's
 * close asks this once the whole unit was folded, as `requireInStock` does for what comes in.
 */
export async function requireOutOfStock(
  db: Db,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  sink: { readonly kind: OutsideStockSinkKind; readonly id: string },
  lines: readonly { readonly itemId: string; readonly qty: number; readonly place: StockPlace }[],
): Promise<void> {
  const left = await db
    .selectFrom('inventoryMovements')
    .select(['itemId', 'qty', 'place'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('useKind', '=', sink.kind)
    .where('useId', '=', sink.id)
    .where('kind', '=', 'sent')
    .execute();
  const gone = new Map<string, number>();
  for (const row of left) {
    const key = `${row.itemId}:${row.place}`;
    gone.set(key, (gone.get(key) ?? 0) - Number(row.qty));
  }
  const listed = new Map<string, number>();
  for (const line of lines) {
    const key = `${line.itemId}:${line.place}`;
    listed.set(key, (listed.get(key) ?? 0) + line.qty);
  }
  for (const key of new Set([...listed.keys(), ...gone.keys()])) {
    if ((gone.get(key) ?? 0) !== (listed.get(key) ?? 0)) {
      throw refuse('notInStock', {
        code: 'VALIDATION_FAILED',
        details: {
          field: 'lines',
          issue: `${key}: ${String(gone.get(key) ?? 0)} of ${String(listed.get(key) ?? 0)} out of stock`,
        },
      });
    }
  }
}

/**
 * Whether a change puts parts into Rusak by hand: a Manajer setting damaged parts aside, or a
 * technician putting a part back damaged. Each is flagged for the owner ("Masuk Rusak").
 */
export function movesIntoRusak(op: Pick<SignedOperation, 'type' | 'payload'>): boolean {
  if (op.type === INVENTORY_OP.movedToRusak) return true;
  // A sold piece that came back faulty (a return, a warranty swap) lands in Rusak too.
  if (op.type === INVENTORY_OP.itemWarrantySwapped) return true;
  if (op.type === INVENTORY_OP.itemSaleReversed || op.type === INVENTORY_OP.itemExchanged) {
    return (op.payload as { readonly damaged?: boolean }).damaged === true;
  }
  return op.type === INVENTORY_OP.itemPutBack && (op.payload as RusakProof).rusak === true;
}
