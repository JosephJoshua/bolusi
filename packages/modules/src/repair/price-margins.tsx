// The margin check for the screens, the same on the phone and the PC: the owner's minimum margin
// and its form, how a row under it reads in Perlu dicek, and the two answers to it: take the price
// that keeps the margin, or keep the price as it is. Each app only draws them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';

import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import { MAX_PRICE_MARGIN } from './operations.js';
import type { PriceMarginRow } from './price-margins.queries.js';
import { priceGradeLabel, priceModelsText, priceTitle, priceTypeLabel } from './price-terms.js';
import type { PriceType } from './price-terms.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

export type { PriceMarginRow };
export { PRICE_PART_DAYS } from './price-margins.queries.js';

/** Whether this person sets the margin and answers its flags: changes the list and sees costs. */
export function checksMargins(may: (permissionId: string) => boolean): boolean {
  return may(REPAIR_PERMISSION.managePrices) && may(INVENTORY_PERMISSION.readCost);
}

/** The rows under the owner's minimum margin, null for whoever does not check them. */
export async function readPriceMargins(
  rt: RepairRuntime,
  now: number,
  days: number,
): Promise<readonly PriceMarginRow[] | null> {
  if (!checksMargins(rt.hasPermission)) return null;
  return (await rt.query('priceMargins', { since: now - days * 86_400_000 })).rows;
}

/** The owner's minimum margin: undefined while read, null when none is set. */
export function usePriceMargin(reload = 0): number | null | undefined {
  const runtime = useRepairRuntime();
  const may = checksMargins(runtime.hasPermission);
  const query = useRepairQuery(
    async (rt) => (may ? (await rt.query('priceMargin', {})).rows[0]!.percent : null),
    `priceMargin:${String(may)}:${String(reload)}`,
  );
  return may && query.status === 'ready' ? query.data : undefined;
}

/** "Ganti layar (Original)", the row's repair as the list names it. */
export function marginTitle(
  row: PriceMarginRow,
  types: readonly PriceType[] | null,
  grades: readonly PriceType[] | null,
): string {
  return priceTitle(
    priceTypeLabel(types, row.row.repairType),
    priceGradeLabel(grades, row.row.grade),
  );
}

/** "Samsung Galaxy A14": the row's phones. */
export function marginPhones(row: PriceMarginRow): string {
  return priceModelsText(row.row.models);
}

/** "LCD Galaxy A14 kini Rp 500.000 · margin 23%": why the row is here. */
export function marginDetail(row: PriceMarginRow): string {
  return tn('repair.prices.margin.detail', {
    part: row.partName,
    cost: formatMoney(row.cost),
    margin: row.margin,
    minimum: row.minimum,
  });
}

export interface MarginAnswers {
  readonly runner: ActionRunner;
  /** Saves the suggested price: the store's own when the row has one, else the list's. */
  readonly apply: (row: PriceMarginRow) => void;
  /** Keeps the price as it is at this cost: asked again only when the part costs more. */
  readonly keep: (row: PriceMarginRow) => void;
  readonly notice: string | null;
  readonly clearNotice: () => void;
}

export function useMarginAnswers(onDone?: () => void): MarginAnswers {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { note: notice, say: setNotice } = useDoneNote();
  const done = (message: string) => (result: unknown) => {
    if (result === undefined) return;
    setNotice(message);
    onDone?.();
  };
  return {
    runner,
    apply: (row) => {
      const amount = formatMoney(row.suggested);
      void runner
        .run(() =>
          row.row.storeAmount !== null
            ? runtime.run('setStorePrices', {
                prices: [{ priceId: row.id, amount: row.suggested }],
              })
            : runtime.run('savePrices', {
                rows: [
                  {
                    priceId: row.id,
                    repairType: row.row.repairType,
                    models: [...row.row.models],
                    grade: row.row.grade,
                    amount: row.suggested,
                  },
                ],
              }),
        )
        .then(done(tn('repair.prices.margin.applied', { amount })));
    },
    keep: (row) => {
      void runner
        .run(() => runtime.run('keepPriceCost', { priceId: row.id, cost: row.cost }))
        .then(done(tn('repair.prices.margin.kept')));
    },
    notice,
    clearNotice: () => setNotice(null),
  };
}

export interface PriceMarginForm {
  readonly runner: ActionRunner;
  /** As typed: digits only, at most two. Empty checks no margin. */
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** The typed margin when valid: 1 to `MAX_PRICE_MARGIN`, or null for none. */
  readonly percent: number | null | undefined;
  readonly dirty: boolean;
  readonly save: (onSaved?: () => void) => void;
  readonly notice: string | null;
  readonly clearNotice: () => void;
}

/** undefined when the text is not a margin one may set. */
export function parseMargin(text: string): number | null | undefined {
  if (text === '') return null;
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= MAX_PRICE_MARGIN ? value : undefined;
}

export function usePriceMarginForm(saved: number | null): PriceMarginForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState(saved);
  const [text, setText] = useState(saved === null ? '' : String(saved));
  const { note: notice, say: setNotice } = useDoneNote();
  const percent = parseMargin(text);
  return {
    runner,
    text,
    setText: (typed) => {
      setNotice(null);
      setText(typed.replace(/\D/g, '').slice(0, 2));
    },
    percent,
    dirty: percent !== baseline,
    save: (onSaved) => {
      if (runner.busy || percent === undefined) return;
      if (percent === baseline) {
        onSaved?.();
        return;
      }
      void runner
        .run(() => runtime.run('setPriceMargin', { percent }))
        .then((result) => {
          if (result === undefined) return;
          setBaseline(percent);
          setNotice(tn('repair.prices.margin.saved'));
          onSaved?.();
        });
    },
    notice,
    clearNotice: () => setNotice(null),
  };
}
