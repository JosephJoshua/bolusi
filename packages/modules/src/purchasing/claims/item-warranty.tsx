// A part's own supplier warranty days ("Garansi supplier" on the part's page), which win over its
// supplier's: read and set by whoever buys. The part pages of Barang draw these; whether the days
// may be set is the op's rule, on the device and the server.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../../screen-kit/index.js';
import { warrantyDaysOf, warrantyText } from '../actions.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import {
  useOptionalPurchasingRuntime,
  usePurchasingQuery,
  usePurchasingRuntime,
} from '../runtime.js';
import { MAX_WARRANTY_DAYS } from './claimable.js';

/** Whether this person sees and sets a part's own days: whoever buys, where Belanja is wired. */
export function useSetsItemWarranty(): boolean {
  return useOptionalPurchasingRuntime()?.hasPermission(PURCHASING_PERMISSION.buy) ?? false;
}

/** The part's own days; null while it follows its supplier's. */
export function useItemWarranty(itemId: string): QueryState<number | null> {
  return usePurchasingQuery(
    async (rt) => (await rt.query('itemWarranty', { itemId })).rows[0]?.days ?? null,
    `itemWarranty:${itemId}`,
  );
}

export interface ItemWarrantyForm {
  readonly runner: ActionRunner;
  /** The days typed, digits only; empty follows the supplier. */
  readonly text: string;
  readonly setText: (text: string) => void;
  /** More days than a warranty can run. */
  readonly invalid: boolean;
  readonly save: () => void;
}

export const ITEM_WARRANTY_MAX = MAX_WARRANTY_DAYS;

export function useItemWarrantyForm(
  itemId: string,
  days: number | null,
  onDone: () => void,
): ItemWarrantyForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [text, setText] = useState(warrantyText(days));
  const typed = warrantyDaysOf(text);
  const invalid = typed !== null && typed > MAX_WARRANTY_DAYS;
  return {
    runner,
    text,
    setText: (next) => setText(next.replace(/\D/g, '').slice(0, 4)),
    invalid,
    save: () => {
      if (runner.busy || invalid) return;
      // The same days as now change nothing.
      if (typed === days) {
        onDone();
        return;
      }
      void runner
        .run(() => runtime.run('setItemWarranty', { itemId, days: typed }))
        .then((done) => {
          if (done !== undefined) onDone();
        });
    },
  };
}
