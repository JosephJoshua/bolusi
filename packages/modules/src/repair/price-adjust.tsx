// "Ubah harga" saved at once: every price the search and repair type show, raised, lowered or set
// together, with Batalkan putting each old price back. Whoever may change the list changes the
// list's prices (on the phone; the PC does it on its sheet); a store owner changes what their store
// charges, starting from what it charges now. Each row is saved as the single-row forms save it.
import { useMemo } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';

import { tn } from './i18n.js';
import { adjustPrices, type PriceAdjust } from './price-bulk.js';
import { MAX_STORE_PRICES } from './operations.js';
import { priceAbilities } from './price-terms.js';
import { MAX_PRICES_PER_SAVE } from './prices.commands.js';
import { MAX_PRICE_PAGE, type PriceRow } from './prices.queries.js';
import { useRepairRuntime } from './runtime.js';

export interface PriceAdjustFilter {
  readonly text: string;
  readonly repairType: string | null;
}

export interface PriceAdjuster {
  readonly runner: ActionRunner;
  /** Whose prices change: the list's, or this store's own. */
  readonly target: 'list' | 'store';
  /** Resolves how many prices could not change (would go to nothing), undefined when refused. */
  readonly apply: (filter: PriceAdjustFilter, adjust: PriceAdjust) => Promise<number | undefined>;
}

export function usePriceAdjust(): PriceAdjuster {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const can = useMemo(() => priceAbilities(runtime.hasPermission), [runtime]);
  const target = can.edit ? 'list' : 'store';

  /** This store's prices for rows; null charges the list's price again. */
  const saveStore = async (prices: ReadonlyMap<string, number | null>) => {
    const list = [...prices];
    for (let at = 0; at < list.length; at += MAX_STORE_PRICES) {
      await runtime.run('setStorePrices', {
        prices: list
          .slice(at, at + MAX_STORE_PRICES)
          .map(([priceId, amount]) => ({ priceId, amount })),
      });
    }
  };

  const saveAmounts = async (rows: readonly PriceRow[], amounts: ReadonlyMap<string, number>) => {
    const list = rows.filter((row) => amounts.has(row.id));
    for (let at = 0; at < list.length; at += MAX_PRICES_PER_SAVE) {
      await runtime.run('savePrices', {
        rows: list.slice(at, at + MAX_PRICES_PER_SAVE).map((row) => ({
          priceId: row.id,
          repairType: row.repairType,
          models: row.models.map(({ brand, model }) => ({ brand, model })),
          grade: row.grade,
          amount: amounts.get(row.id)!,
        })),
      });
    }
  };

  const apply = async (
    filter: PriceAdjustFilter,
    adjust: PriceAdjust,
  ): Promise<number | undefined> =>
    runner.run(async () => {
      const rows = (
        await runtime.query('priceList', {
          text: filter.text,
          repairType: filter.repairType,
          ...(target === 'store' ? { storeOnly: true } : {}),
          limit: MAX_PRICE_PAGE,
        })
      ).rows;
      const outcome = adjustPrices(
        rows.map((row): [string, number] => [
          row.id,
          target === 'list' ? row.listAmount : row.amount,
        ]),
        adjust,
      );
      if (outcome.changed.size === 0) return outcome.outOfRange;
      const changedIds = [...outcome.changed.keys()];
      const byId = new Map(rows.map((row) => [row.id, row]));
      if (target === 'list') {
        await saveAmounts(rows, outcome.changed);
      } else {
        // A store price back at the list's is no store price of its own.
        await saveStore(
          new Map(
            [...outcome.changed].map(([id, amount]) => [
              id,
              amount === byId.get(id)?.listAmount ? null : amount,
            ]),
          ),
        );
      }
      say(
        tn('repair.prices.adjust.saved', { count: outcome.changed.size }),
        () =>
          target === 'list'
            ? saveAmounts(rows, new Map(changedIds.map((id) => [id, byId.get(id)!.listAmount])))
            : saveStore(new Map(changedIds.map((id) => [id, byId.get(id)!.storeAmount]))),
        changedIds,
      );
      return outcome.outOfRange;
    });

  return { runner, target, apply };
}
