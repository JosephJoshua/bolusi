// The `sales` module manifest: selling goods over the counter (product-scope.md, "POS: selling
// goods"). This part holds the price categories and each customer's category and bon limit.
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  salesCustomerBonLimitsTable,
  salesCustomerCategoriesTable,
  salesPriceCategoriesTable,
} from './applier.js';
import {
  setCustomerBonLimitHandler,
  setCustomerBonLimitInput,
  setCustomerCategoryHandler,
  setCustomerCategoryInput,
  setPriceCategoriesHandler,
  setPriceCategoriesInput,
} from './commands.js';
import { SALES_MODULE_ID, SALES_PERMISSION, SALES_TABLE } from './constants.js';
import { SALES_OPERATIONS } from './operations.js';
import { customerTermsQuery, priceCategoriesQuery } from './queries.js';
import { SALES_REFUSALS } from './rules.js';
import type { SalesDatabase } from './schema.js';

export const SALES_PERMISSIONS = {
  [SALES_PERMISSION.read]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can see the price categories and which category each customer buys at.',
  },
  [SALES_PERMISSION.manageCategories]: {
    scope: 'tenant',
    isDangerous: true,
    decision: true,
    description: 'Can set the price categories and their default bon limits.',
  },
  [SALES_PERMISSION.setCustomerCategory]: {
    scope: 'store',
    // A cheaper category is a standing discount for that customer.
    isDangerous: true,
    decision: true,
    description: 'Can put a customer in a price category such as Reseller or Grosir.',
  },
  [SALES_PERMISSION.setBonLimit]: {
    scope: 'store',
    isDangerous: true,
    decision: true,
    description: 'Can give a customer their own bon limit.',
  },
} as const;

const P = SALES_PERMISSION;

export const salesModuleManifest = {
  id: SALES_MODULE_ID,

  operations: SALES_OPERATIONS,
  refusals: SALES_REFUSALS.reasons,

  // DDL lives in the client and server migrations, as for pay.
  projections: {
    tables: {
      [SALES_TABLE.priceCategories]: salesPriceCategoriesTable,
      [SALES_TABLE.customerCategories]: salesCustomerCategoriesTable,
      [SALES_TABLE.customerBonLimits]: salesCustomerBonLimitsTable,
    },
  },

  permissions: SALES_PERMISSIONS,

  commands: {
    setPriceCategories: {
      permission: P.manageCategories,
      input: setPriceCategoriesInput,
      handler: setPriceCategoriesHandler,
    },
    setCustomerCategory: {
      permission: P.setCustomerCategory,
      input: setCustomerCategoryInput,
      handler: setCustomerCategoryHandler,
    },
    setCustomerBonLimit: {
      permission: P.setBonLimit,
      input: setCustomerBonLimitInput,
      handler: setCustomerBonLimitHandler,
    },
  },

  queries: {
    priceCategories: priceCategoriesQuery,
    customerTerms: customerTermsQuery,
  },
} as const satisfies ModuleManifest<SalesDatabase>;

export type SalesModuleManifest = typeof salesModuleManifest;
export type SalesModule = ModuleDefinition<SalesDatabase, SalesModuleManifest>;

export const salesModule: SalesModule = defineModule<SalesDatabase, SalesModuleManifest>(
  salesModuleManifest,
);
