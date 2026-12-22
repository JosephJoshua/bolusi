// Prices of the servisan price list Tanya AI filled in, saved from the chat by the list's own
// commands: the business's prices by its owner, a store's own by its owner.
import type { RepairPricesDraft } from '@bolusi/schemas';

import type { DraftStanding } from '../screen-kit/draft.js';
import { useActionRunner } from '../screen-kit/index.js';
import {
  priceChangeState,
  type PriceChangeCardProps,
  type PriceStep,
} from '../screen-kit/price-change.js';

import { sameModelAnySpelling } from './device-models.js';
import { tn } from './i18n.js';
import { priceAbilities, priceModelsText } from './price-terms.js';
import { MAX_PRICE_PAGE, type PriceRow } from './prices.queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

export type DraftedRepairPrices = Pick<RepairPricesDraft, 'of' | 'rows' | 'apart'> & DraftStanding;
type Row = RepairPricesDraft['rows'][number];

const keyOf = (row: Row): string =>
  row.priceId ?? [row.typeId, row.gradeId ?? '', priceModelsText(row.models)].join(':');

/**
 * The list's row a drafted price is about: its own, as long as it still prices the same repair of
 * the same phones, or for a new one the row that came since.
 */
const listedAs = (row: Row, list: readonly PriceRow[]): PriceRow | undefined =>
  list.find((one) =>
    row.priceId === null
      ? one.repairType === row.typeId &&
        one.grade === row.gradeId &&
        one.models.some((model) => row.models.some((asked) => sameModelAnySpelling(model, asked)))
      : one.id === row.priceId &&
        one.repairType === row.typeId &&
        one.grade === row.gradeId &&
        priceModelsText(one.models) === priceModelsText(row.models),
  );

/** The card's side of it; null for a person who may not change these prices. */
export function useRepairPricesCard(draft: DraftedRepairPrices): PriceChangeCardProps | null {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const can = priceAbilities(runtime.hasPermission);
  const read = useRepairQuery(
    async (rt) => (await rt.query('priceList', { limit: MAX_PRICE_PAGE })).rows,
    'aiPrices',
  );
  if (draft.of === 'business' ? !can.edit : !can.store) return null;
  const list = read.status === 'ready' ? read.data : [];
  const listed = new Map(draft.rows.map((row) => [keyOf(row), listedAs(row, list)] as const));
  const steps = draft.rows.map((row): PriceStep => ({
    key: keyOf(row),
    title: row.name,
    detail: priceModelsText(row.models),
    beforeRp: row.beforeRp,
    afterRp: row.afterRp,
  }));
  const state =
    read.status === 'loading'
      ? ({ kind: 'reading' } as const)
      : priceChangeState(
          draft,
          steps,
          read.status === 'ready'
            ? new Map(
                [...listed].map(([key, row]) => [
                  key,
                  (draft.of === 'business' ? row?.listAmount : row?.amount) ?? null,
                ]),
              )
            : null,
        );
  const save = (): void => {
    if (state.kind !== 'open') return;
    const rows = draft.rows.filter((row) => state.waiting.has(keyOf(row)));
    void runner.run<unknown>(() =>
      draft.of === 'business'
        ? runtime.run('savePrices', {
            rows: rows.map((row) => {
              const current = listed.get(keyOf(row));
              return {
                ...(current === undefined ? {} : { priceId: current.id }),
                repairType: row.typeId,
                models: (current?.models ?? row.models).map(({ brand, model }) => ({
                  brand,
                  model,
                })),
                grade: row.gradeId,
                amount: row.afterRp,
              };
            }),
          })
        : runtime.run('setStorePrices', {
            prices: rows.flatMap((row) => {
              const current = listed.get(keyOf(row));
              // A store price back at the list's is no store price of its own.
              return current === undefined
                ? []
                : [
                    {
                      priceId: current.id,
                      amount: row.afterRp === current.listAmount ? null : row.afterRp,
                    },
                  ];
            }),
          }),
    );
  };
  return { draft, name: tn('repair.prices.aiName'), steps, state, runner, save };
}
