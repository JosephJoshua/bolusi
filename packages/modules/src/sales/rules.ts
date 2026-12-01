// The `sales` rules, run on the device before saving and on the server before accepting a push
// (product-scope.md, "POS: selling goods").
//
// - The category list is the business's, saved whole: names are distinct, and a category is listed
//   once. Umum always leads it.
// - A customer's category and bon limit are set only for a customer of this store.
// - Reseller, Grosir and any bon need the customer's phone number, so the store can reach whoever
//   buys cheaper or owes it money.
// - Only a category still on the list can be given; Umum is given as null.
// - Sell prices are set for items on the business's list, and only for categories on the
//   category list (Umum by the business's id). A store's own prices are only its own.
import type { SignedOperation } from '@bolusi/schemas';
import { defineRefusals, normalizeText, type OpRule } from '@bolusi/core';

import type {
  PriceCategoriesSetPayload,
  PricesSetPayload,
  StorePricesSetPayload,
} from './operations.js';
import type { SalesDatabase } from './schema.js';

type Rule = OpRule<SalesDatabase>;
type Db = Parameters<Rule>[1]['db'];

/** Every reason a sales change is refused, each with copy at `sales.refusal.<reason>`. */
export const SALES_REFUSALS = defineRefusals('sales', [
  'otherBusiness',
  'sameName',
  'listedTwice',
  'customerNotFound',
  'categoryNotFound',
  'needsPhone',
  'itemNotFound',
  'otherStore',
] as const);
const { refuse } = SALES_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

export const priceCategoriesSetRule: Rule = async (op) => {
  if (op.entityId !== op.tenantId) {
    throw refuse('otherBusiness', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this business' },
    });
  }
  const { umum, others } = payloadOf<PriceCategoriesSetPayload>(op);
  const ids = others.map((category) => category.id);
  if (new Set(ids).size !== ids.length || ids.includes(op.tenantId)) {
    throw refuse('listedTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'others', issue: 'a category is listed twice' },
    });
  }
  const names = [umum, ...others].map((category) => normalizeText(category.name));
  if (new Set(names).size !== names.length) {
    throw refuse('sameName', {
      code: 'VALIDATION_FAILED',
      details: { field: 'others', issue: 'two categories share a name' },
    });
  }
};

interface StoreCustomer {
  readonly id: string;
  readonly phone: string | null;
}

async function requireCustomer(db: Db, op: SignedOperation): Promise<StoreCustomer> {
  const customer = await db
    .selectFrom('repairCustomers')
    .select(['id', 'phone'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (customer !== undefined) return customer;
  throw refuse('customerNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { field: 'entityId', issue: 'not a customer of this store' },
  });
}

function requirePhone(customer: StoreCustomer, field: string): void {
  if (customer.phone !== null && customer.phone.trim() !== '') return;
  throw refuse('needsPhone', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'the customer has no phone number' },
  });
}

export const customerCategorySetRule: Rule = async (op, { db }) => {
  const customer = await requireCustomer(db, op);
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  if (categoryId === null) return;
  const category = await db
    .selectFrom('salesPriceCategories')
    .select('id')
    .where('id', '=', categoryId)
    .where('tenantId', '=', op.tenantId)
    .where('archived', '=', 0)
    .executeTakeFirst();
  // Umum is given as null, never by its id.
  if (category === undefined || categoryId === op.tenantId) {
    throw refuse('categoryNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'categoryId', issue: 'not on the category list' },
    });
  }
  requirePhone(customer, 'categoryId');
};

export const customerBonLimitSetRule: Rule = async (op, { db }) => {
  const customer = await requireCustomer(db, op);
  const { bonLimit } = payloadOf<{ bonLimit: number | null }>(op);
  if (bonLimit !== null && bonLimit > 0) requirePhone(customer, 'bonLimit');
};

interface PriceRow {
  readonly categoryId: string;
  readonly price: number | null;
}

/**
 * Every category priced is on the list; Umum is the business's id and always is. Clearing a price
 * only needs the category to have existed, so a price left on one taken off the list can go.
 */
async function requireCategories(
  db: Db,
  op: SignedOperation,
  rows: readonly PriceRow[],
): Promise<void> {
  const ids = (setting: boolean): string[] => [
    ...new Set(
      rows
        .filter((row) => (row.price !== null) === setting)
        .map((row) => row.categoryId)
        .filter((id) => id !== op.tenantId),
    ),
  ];
  for (const setting of [true, false]) {
    const asked = ids(setting);
    if (asked.length === 0) continue;
    let query = db
      .selectFrom('salesPriceCategories')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('id', 'in', asked);
    if (setting) query = query.where('archived', '=', 0);
    if ((await query.execute()).length === asked.length) continue;
    throw refuse('categoryNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'prices', issue: 'a category is not on the list' },
    });
  }
}

/**
 * Every item priced is on the business's list and still sold. Clearing a price only needs the item
 * to exist, so an item taken off the list can lose its prices.
 */
async function requireItems(
  db: Db,
  op: SignedOperation,
  rows: readonly { readonly itemId: string; readonly price: number | null }[],
): Promise<void> {
  for (const setting of [true, false]) {
    const asked = [
      ...new Set(rows.filter((row) => (row.price !== null) === setting).map((row) => row.itemId)),
    ];
    if (asked.length === 0) continue;
    // A price belongs to an item, or to a product whose options share it (an option may override).
    let query = db
      .selectFrom('inventoryItems')
      .select(['id', 'productId'])
      .where('tenantId', '=', op.tenantId)
      .where((eb) => eb.or([eb('id', 'in', asked), eb('productId', 'in', asked)]));
    if (setting) query = query.where('archived', '=', 0);
    const found = new Set<string>();
    for (const row of await query.execute()) {
      found.add(row.id);
      if (row.productId !== null) found.add(row.productId);
    }
    if (asked.every((id) => found.has(id))) continue;
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { field: 'prices', issue: 'an item is not on the list' },
    });
  }
}

export const pricesSetRule: Rule = async (op, { db }) => {
  const { prices } = payloadOf<PricesSetPayload>(op);
  await requireItems(
    db,
    op,
    prices.map((row) => ({ itemId: op.entityId, price: row.price })),
  );
  await requireCategories(db, op, prices);
};

export const storePricesSetRule: Rule = async (op, { db }) => {
  if (op.entityId !== op.storeId) {
    throw refuse('otherStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this store' },
    });
  }
  const { prices } = payloadOf<StorePricesSetPayload>(op);
  await requireItems(db, op, prices);
  await requireCategories(db, op, prices);
};
