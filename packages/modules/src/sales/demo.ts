// The sales module in memory, for the preview and the screen harnesses: the business's price
// categories as a shop might set them. Commands change what the screens read; the rules that refuse
// a change are the real module's job and are tested there.
import { DomainError } from '@bolusi/core';

import { SALES_PERMISSION } from './constants.js';
import type { PriceCategoryRow } from './queries.js';

type Input = Readonly<Record<string, unknown>>;

export interface DemoSalesDeps {
  /** The business, whose id Umum carries. */
  readonly tenantId: string;
  readonly hasPermission: (id: string) => boolean;
  readonly notify: () => void;
}

interface DraftRow {
  readonly id?: string;
  readonly name: string;
  readonly bonLimit: number;
}

export function demoSalesPort(deps: DemoSalesDeps): {
  query: (name: string, input: Input) => Promise<{ rows: readonly unknown[]; nextCursor: null }>;
  run: (name: string, input: Input) => Promise<unknown>;
} {
  let categories: PriceCategoryRow[] = [
    { id: deps.tenantId, name: 'Umum', isUmum: true, bonLimit: 0 },
    { id: 'c-reseller', name: 'Reseller', isUmum: false, bonLimit: 2_000_000 },
    { id: 'c-grosir', name: 'Grosir', isUmum: false, bonLimit: 5_000_000 },
  ];
  let minted = 0;
  return {
    query: (name) => {
      if (name === 'priceCategories')
        return Promise.resolve({ rows: categories, nextCursor: null });
      return Promise.resolve({ rows: [], nextCursor: null });
    },
    run: (name, input) => {
      if (name !== 'setPriceCategories') {
        return Promise.reject(new DomainError('VALIDATION_FAILED'));
      }
      if (!deps.hasPermission(SALES_PERMISSION.manageCategories)) {
        return Promise.reject(new DomainError('PERMISSION_DENIED'));
      }
      const umum = input['umum'] as DraftRow;
      const others = input['others'] as readonly DraftRow[];
      const ids = others.map((row) => row.id ?? `c-new-${String(++minted)}`);
      categories = [
        { id: deps.tenantId, name: umum.name, isUmum: true, bonLimit: umum.bonLimit },
        ...others.map((row, i) => ({
          id: ids[i]!,
          name: row.name,
          isUmum: false,
          bonLimit: row.bonLimit,
        })),
      ];
      deps.notify();
      return Promise.resolve({ categoryIds: ids });
    },
  };
}
