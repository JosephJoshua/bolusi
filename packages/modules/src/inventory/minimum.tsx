// A part's minimum stock in this store, on the phone and the PC: what it is and where it comes from
// (the owner's number, or about a week of the last 30 days' use), and the form that changes it or
// puts it back on the suggestion. The screens only draw them.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { minimumUsedSince, parseMinimum } from './constants.js';
import { ti } from './i18n.js';
import type { ItemMinimumRow, ItemRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

/** This store's minimum of the part, counted from the last 30 days on this device's clock. */
export function useItemMinimum(itemId: string): QueryState<ItemMinimumRow> {
  const usedSince = minimumUsedSince(useInventoryRuntime().now?.() ?? Date.now());
  // The window moves by the hour, so an open page is not re-read on every render.
  const hour = Math.floor(usedSince / 3_600_000);
  return useInventoryQuery(
    async (rt) => {
      const row = (await rt.query('itemMinimum', { itemId, usedSince })).rows[0];
      return row ?? { used: 0, suggested: 0, set: null, minimum: 0, onTheWay: 0 };
    },
    `minimum:${itemId}:${String(hour)}`,
  );
}

/** The part's warning chip: none, "Stok habis" at zero, or "Hampir habis" above it. */
export function lowLabel(part: Pick<ItemRow, 'onHand'>, minimum: ItemMinimumRow): string | null {
  if (!runsLow(part, minimum)) return null;
  return part.onHand === 0 ? ti('inventory.filter.outOfStock') : ti('inventory.list.low');
}

/** The part runs low: some minimum counts, and the store has less than it, counting what is coming. */
export function runsLow(part: Pick<ItemRow, 'onHand'>, minimum: ItemMinimumRow): boolean {
  return minimum.minimum > 0 && part.onHand + minimum.onTheWay < minimum.minimum;
}

/** The minimum in a line, and where it comes from in a quieter one. */
export function minimumLines(minimum: ItemMinimumRow): {
  readonly value: string;
  readonly source: string;
} {
  const value =
    minimum.minimum > 0
      ? ti('inventory.minimum.value', { count: minimum.minimum })
      : minimum.set !== null
        ? ti('inventory.minimum.off')
        : ti('inventory.minimum.none');
  const source =
    minimum.set !== null
      ? ti('inventory.minimum.changed', { count: minimum.suggested })
      : minimum.used > 0
        ? ti('inventory.minimum.suggestedFrom', { used: minimum.used })
        : ti('inventory.minimum.unused');
  return { value, source };
}

export interface MinimumForm {
  readonly runner: ActionRunner;
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** Why the number cannot be saved, once a save was tried. */
  readonly error: string | undefined;
  /** The owner's own number is set, so going back to the suggestion is offered. */
  readonly offersSuggestion: boolean;
  readonly suggested: number;
  readonly save: () => void;
  readonly useSuggestion: () => void;
}

/** Changing the minimum: a number, or back to the suggestion. `onDone` runs after a save. */
export function useMinimumForm(
  itemId: string,
  minimum: ItemMinimumRow,
  onDone: () => void,
): MinimumForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [text, setText] = useState(String(minimum.minimum));
  const [attempted, setAttempted] = useState(false);
  const parsed = parseMinimum(text);

  const send = (value: number | null): void => {
    void runner
      .run(() => runtime.run('setMinimum', { itemId, minimum: value }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  return {
    runner,
    text,
    setText: (typed) => setText(typed.replace(/\D/g, '').slice(0, 4)),
    error: attempted && parsed === null ? ti('inventory.minimum.bad') : undefined,
    offersSuggestion: minimum.set !== null,
    suggested: minimum.suggested,
    save: () => {
      if (runner.busy) return;
      if (parsed === null) {
        setAttempted(true);
        return;
      }
      // The same number as now changes nothing.
      if (parsed === minimum.minimum && minimum.set !== null) {
        onDone();
        return;
      }
      send(parsed);
    },
    useSuggestion: () => {
      if (!runner.busy) send(null);
    },
  };
}
