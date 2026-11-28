// The phone's "Ubah harga": every price of the list the search and repair type show, raised,
// lowered or set at once, saved straight to the list (the PC does it on its sheet instead), with
// Batalkan putting each old price back. Each row is saved as the single-row form saves it.
import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';

import { tn } from './i18n.js';
import { adjustPrices, type PriceAdjust } from './price-bulk.js';
import { MAX_PRICES_PER_SAVE } from './prices.commands.js';
import { MAX_PRICE_PAGE, type PriceRow } from './prices.queries.js';
import { useRepairRuntime } from './runtime.js';

export interface PriceAdjustFilter {
  readonly text: string;
  readonly repairType: string | null;
}

export interface PriceAdjuster {
  readonly runner: ActionRunner;
  /** Resolves how many prices could not change (would go to nothing), undefined when refused. */
  readonly apply: (filter: PriceAdjustFilter, adjust: PriceAdjust) => Promise<number | undefined>;
}

export function usePriceAdjust(): PriceAdjuster {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();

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
          limit: MAX_PRICE_PAGE,
        })
      ).rows;
      const outcome = adjustPrices(
        rows.map((row): [string, number] => [row.id, row.listAmount]),
        adjust,
      );
      if (outcome.changed.size === 0) return outcome.outOfRange;
      await saveAmounts(rows, outcome.changed);
      const before = new Map(rows.map((row) => [row.id, row.listAmount]));
      say(tn('repair.prices.adjust.saved', { count: outcome.changed.size }), () =>
        saveAmounts(rows, new Map([...outcome.changed.keys()].map((id) => [id, before.get(id)!]))),
      );
      return outcome.outOfRange;
    });

  return { runner, apply };
}
