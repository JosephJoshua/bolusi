// "Pembulatan tunai" in Pengaturan, the same on the phone and the PC: the step this store rounds a
// sale paid all in cash to. Store owners set it, beside what the store charges apart from the list.
// Each app only draws it.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { CASH_ROUNDING_STEPS, SALES_PERMISSION, type CashRoundingStep } from './constants.js';
import { tsales } from './i18n.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** Whether this person sets this store's rounding (store owners). */
export function managesCashRounding(runtime: Pick<SalesRuntime, 'hasPermission'>): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setStorePrices);
}

/** A step as the choice names it: "Tanpa pembulatan" or "Rp 100". */
export function cashRoundingLabel(step: CashRoundingStep): string {
  return step === 0 ? tsales('sales.rounding.none') : formatMoney(step);
}

/** The choices, as option values. */
export const CASH_ROUNDING_CHOICES: readonly {
  readonly value: `${CashRoundingStep}`;
  readonly label: () => string;
}[] = CASH_ROUNDING_STEPS.map((step) => ({
  value: `${step}` as const,
  label: () => cashRoundingLabel(step),
}));

export interface CashRoundingSettings {
  readonly query: QueryState<CashRoundingStep>;
  /** The step picked, saved or not. */
  readonly step: CashRoundingStep;
  readonly pick: (value: string) => void;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  /** Drops the step picked, back to what is saved. */
  readonly discard: () => void;
  /** Saves the step; `onDone` with the note to show. */
  readonly save: (onDone?: (notice: string) => void) => void;
}

export function useCashRoundingSettings(retry = 0): CashRoundingSettings {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const query = useSalesQuery(
    async (rt) => ((await rt.query('cashRounding', {})).rows[0]?.step ?? 0) as CashRoundingStep,
    `cashRounding:${retry}`,
  );
  const [picked, setPicked] = useState<CashRoundingStep | null>(null);
  const saved = query.status === 'ready' ? query.data : null;
  const step = picked ?? saved ?? 0;
  const dirty = picked !== null && picked !== saved;
  return {
    query,
    step,
    pick: (value) => {
      const found = CASH_ROUNDING_STEPS.find((one) => `${one}` === value);
      if (found !== undefined) setPicked(found);
    },
    dirty,
    runner,
    discard: () => setPicked(null),
    save: (onDone) => {
      if (!dirty) {
        onDone?.(tsales('sales.rounding.saved'));
        return;
      }
      void runner.run(async () => {
        await runtime.run('setCashRounding', { step });
        setPicked(null);
        onDone?.(tsales('sales.rounding.saved'));
      });
    },
  };
}
