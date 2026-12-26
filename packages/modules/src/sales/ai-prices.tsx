// Sell prices Tanya AI filled in, saved from the chat by the price forms' own commands. An option
// of a product is priced with the rest of its product unless the business prices it apart.
import type { SalesPricesDraft } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import type { DraftStanding } from '../screen-kit/draft.js';
import { useActionRunner } from '../screen-kit/index.js';
import {
  priceChangeState,
  type PriceChangeCardProps,
  type PriceStep,
} from '../screen-kit/price-change.js';

import { tsales } from './i18n.js';
import { costWarning } from './cost-warning.js';
import { priceEditors } from './item-prices.js';
import { priceKey } from './pricing.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';

export type DraftedSalesPrices = Pick<SalesPricesDraft, 'of' | 'rows' | 'apart'> & DraftStanding;
type Row = SalesPricesDraft['rows'][number];

/** What the price is kept under: the product for all its options, else the item. */
const pricedAs = (row: Row): string => row.productId ?? row.itemId;
const keyOf = (row: Row): string => priceKey(pricedAs(row), row.categoryId);

/** The card's side of it; null for a person who may not change these prices. */
export function useSalesPricesCard(draft: DraftedSalesPrices): PriceChangeCardProps | null {
  const runtime = useSalesRuntime();
  const inventory = useInventoryRuntime();
  const runner = useActionRunner();
  const ids = [...new Set(draft.rows.map(pricedAs))];
  const seesCost = inventory.hasPermission(INVENTORY_PERMISSION.readCost);
  const read = useSalesQuery(
    async (rt) => {
      const [prices, costs] = await Promise.all([
        rt.query('itemPrices', { itemIds: ids }),
        Promise.all(
          draft.rows.map(async ({ itemId }) =>
            seesCost
              ? ([
                  itemId,
                  (await inventory.query('itemCost', { itemId })).rows[0]?.average ?? null,
                ] as const)
              : ([itemId, null] as const),
          ),
        ),
      ]);
      return {
        prices: new Map(
          prices.rows.flatMap((item) =>
            item.prices.map((price) => [priceKey(item.itemId, price.categoryId), price] as const),
          ),
        ),
        costs: new Map(costs),
      };
    },
    `aiPrices:${ids.join(',')}:${String(seesCost)}`,
  );
  const mine = priceEditors(runtime).includes(draft.of === 'business' ? 'list' : 'store');
  if (!mine) return null;
  const now = read.status === 'ready' ? read.data : null;
  const steps = draft.rows.map((row): PriceStep => ({
    key: keyOf(row),
    title:
      row.productId === null ? row.name : tsales('sales.prices.allOptions', { name: row.name }),
    detail: row.categoryName,
    beforeRp: row.beforeRp,
    afterRp: row.afterRp,
  }));
  const state =
    read.status === 'loading'
      ? ({ kind: 'reading' } as const)
      : priceChangeState(
          draft,
          steps,
          now === null
            ? null
            : new Map(
                draft.rows.map((row) => {
                  const price = now.prices.get(keyOf(row));
                  const listed = price?.listPrice ?? null;
                  return [
                    keyOf(row),
                    draft.of === 'business' ? listed : (price?.storePrice ?? listed),
                  ];
                }),
              ),
        );
  const warnings = draft.rows.flatMap((row) => {
    const said = costWarning(row.afterRp, now?.costs.get(row.itemId) ?? null);
    return said === null ? [] : [draft.rows.length === 1 ? said : `${row.name}. ${said}`];
  });
  const save = (): void => {
    if (state.kind !== 'open') return;
    const rows = draft.rows.filter((row) => state.waiting.has(keyOf(row)));
    void runner.run(async () => {
      if (draft.of === 'store') {
        await runtime.run('setStorePrices', {
          prices: rows.map((row) => ({
            itemId: pricedAs(row),
            categoryId: row.categoryId,
            // A store price back at the list's is no store price of its own.
            price: now?.prices.get(keyOf(row))?.listPrice === row.afterRp ? null : row.afterRp,
          })),
        });
        return;
      }
      for (const itemId of new Set(rows.map(pricedAs))) {
        await runtime.run('setPrices', {
          itemId,
          prices: rows
            .filter((row) => pricedAs(row) === itemId)
            .map((row) => ({ categoryId: row.categoryId, price: row.afterRp })),
        });
      }
    });
  };
  return { draft, name: tsales('sales.prices.aiName'), steps, state, warnings, runner, save };
}
