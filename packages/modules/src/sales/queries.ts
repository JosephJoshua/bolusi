// The `sales` queries, scoped to the runtime-minted tenant and store.
//
// - `priceCategories`: the category list, Umum first. Before an owner saves one, the list is Umum
//   alone at no bon limit, named by the screen in the person's language (`name` null).
// - `customerTerms`: what each asked-for customer of this store buys at: their category (Umum when
//   none, or when theirs was taken off the list) and the bon limit in force.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { SALES_PERMISSION } from './constants.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

export interface PriceCategoryRow {
  readonly id: string;
  /** Null only for Umum before the list was first saved: the screen names it. */
  readonly name: string | null;
  readonly isUmum: boolean;
  readonly bonLimit: number;
}

async function listCategories(qctx: Qctx): Promise<PriceCategoryRow[]> {
  const rows = await qctx.db
    .selectFrom('salesPriceCategories')
    .select(['id', 'name', 'bonLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('position')
    .execute();
  const listed = rows.map((row) => ({
    id: row.id,
    name: row.name,
    isUmum: row.id === qctx.tenantId,
    bonLimit: Number(row.bonLimit),
  }));
  if (listed.some((row) => row.isUmum)) return listed;
  return [{ id: qctx.tenantId, name: null, isUmum: true, bonLimit: 0 }, ...listed];
}

export const priceCategoriesInput = z.object({}).strict();

export const priceCategoriesQuery = {
  name: 'priceCategories',
  permission: SALES_PERMISSION.read,
  input: priceCategoriesInput,
  handler: async (
    _input: z.output<typeof priceCategoriesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PriceCategoryRow>> => ({
    rows: await listCategories(qctx),
    nextCursor: null,
  }),
} as const;

export interface CustomerTermsRow {
  readonly customerId: string;
  /** The category they buy at; Umum's is the business's id. */
  readonly categoryId: string;
  /** Their own bon limit, or null when their category's applies. */
  readonly ownBonLimit: number | null;
  /** The limit in force: their own, else their category's. */
  readonly bonLimit: number;
}

export const customerTermsInput = z.object({ customerIds: z.array(zUuid).max(500) }).strict();

async function customerTermsHandler(
  input: z.output<typeof customerTermsInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerTermsRow>> {
  if (input.customerIds.length === 0) return { rows: [], nextCursor: null };
  const storeId = qctx.storeId ?? '';
  const categories = new Map((await listCategories(qctx)).map((row) => [row.id, row]));
  const umum = categories.get(qctx.tenantId)!;
  // History in order: the last change per customer stands.
  const categoryOf = new Map<string, string | null>();
  for (const row of await qctx.db
    .selectFrom('salesCustomerCategories')
    .select(['customerId', 'categoryId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', input.customerIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute()) {
    categoryOf.set(row.customerId, row.categoryId);
  }
  const limitOf = new Map<string, number | null>();
  for (const row of await qctx.db
    .selectFrom('salesCustomerBonLimits')
    .select(['customerId', 'bonLimit'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', input.customerIds)
    .orderBy('setAt')
    .orderBy('id')
    .execute()) {
    limitOf.set(row.customerId, row.bonLimit === null ? null : Number(row.bonLimit));
  }
  const rows = input.customerIds.map((customerId) => {
    // A category taken off the list since puts its customers back at Umum.
    const category = categories.get(categoryOf.get(customerId) ?? '') ?? umum;
    const ownBonLimit = limitOf.get(customerId) ?? null;
    return {
      customerId,
      categoryId: category.id,
      ownBonLimit,
      bonLimit: ownBonLimit ?? category.bonLimit,
    };
  });
  return { rows, nextCursor: null };
}

export const customerTermsQuery = {
  name: 'customerTerms',
  permission: SALES_PERMISSION.read,
  input: customerTermsInput,
  handler: customerTermsHandler,
} as const;
