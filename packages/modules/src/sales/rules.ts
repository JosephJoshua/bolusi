// The `sales` rules, run on the device before saving and on the server before accepting a push
// (product-scope.md, "POS: selling goods").
//
// - The category list is the business's, saved whole: names are distinct, and a category is listed
//   once. Umum always leads it.
// - A customer's category and bon limit are set only for a customer of this store.
// - Reseller, Grosir and any bon need the customer's phone number, so the store can reach whoever
//   buys cheaper or owes it money.
// - Only a category still on the list can be given; Umum is given as null.
import type { SignedOperation } from '@bolusi/schemas';
import { defineRefusals, normalizeText, type OpRule } from '@bolusi/core';

import type { PriceCategoriesSetPayload } from './operations.js';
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
