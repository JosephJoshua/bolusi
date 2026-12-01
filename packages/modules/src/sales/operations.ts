// The `sales` op types. The category list is tenant-wide and the business owner's; a customer's
// category and bon limit are the store's, since customers are each store's own. Everything is read
// with `sales.read`, held by everyone who sells, because the counter prices from it.
import { z } from 'zod';

import type { OperationDeclaration } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import {
  customerBonLimitSetApplier,
  customerCategorySetApplier,
  priceCategoriesSetApplier,
} from './applier.js';
import {
  MAX_BON_LIMIT,
  MAX_CATEGORY_NAME,
  MAX_PRICE_CATEGORIES,
  SALES_CUSTOMER_ENTITY,
  SALES_OP,
  SALES_PERMISSION,
  SALES_PRICE_CATEGORIES_ENTITY,
} from './constants.js';
import {
  customerBonLimitSetRule,
  customerCategorySetRule,
  priceCategoriesSetRule,
} from './rules.js';
import type { SalesDatabase } from './schema.js';

export const zBonLimit = z.number().int().min(0).max(MAX_BON_LIMIT);
export const zCategoryName = z.string().trim().min(1).max(MAX_CATEGORY_NAME);

const zCategoryTerms = z.object({ name: zCategoryName, bonLimit: zBonLimit }).strict();

/**
 * The whole list: Umum, then the others in order. A category left out is archived and its
 * customers buy at Umum again.
 */
export const priceCategoriesSetPayload = z
  .object({
    umum: zCategoryTerms,
    others: z.array(zCategoryTerms.extend({ id: zUuid }).strict()).max(MAX_PRICE_CATEGORIES - 1),
  })
  .strict();
export type PriceCategoriesSetPayload = z.infer<typeof priceCategoriesSetPayload>;

/** Null puts the customer back at Umum. */
export const customerCategorySetPayload = z.object({ categoryId: zUuid.nullable() }).strict();

/** Null gives the customer their category's limit again. */
export const customerBonLimitSetPayload = z.object({ bonLimit: zBonLimit.nullable() }).strict();

const P = SALES_PERMISSION;

export const SALES_OPERATIONS: Readonly<Record<string, OperationDeclaration<SalesDatabase>>> = {
  [SALES_OP.priceCategoriesSet]: {
    schemaVersion: 1,
    payload: priceCategoriesSetPayload,
    scope: 'tenant',
    reversal: 'Superseded by the next sales.price_categories_set.',
    apply: priceCategoriesSetApplier,
    rule: priceCategoriesSetRule,
    permission: P.manageCategories,
    read: P.read,
    entityType: SALES_PRICE_CATEGORIES_ENTITY,
  },
  [SALES_OP.customerCategorySet]: {
    schemaVersion: 1,
    payload: customerCategorySetPayload,
    reversal: 'Superseded by the next sales.customer_category_set.',
    apply: customerCategorySetApplier,
    rule: customerCategorySetRule,
    permission: P.setCustomerCategory,
    read: P.read,
    entityType: SALES_CUSTOMER_ENTITY,
  },
  [SALES_OP.customerBonLimitSet]: {
    schemaVersion: 1,
    payload: customerBonLimitSetPayload,
    reversal: 'Superseded by the next sales.customer_bon_limit_set.',
    apply: customerBonLimitSetApplier,
    rule: customerBonLimitSetRule,
    permission: P.setBonLimit,
    read: P.read,
    entityType: SALES_CUSTOMER_ENTITY,
  },
};
