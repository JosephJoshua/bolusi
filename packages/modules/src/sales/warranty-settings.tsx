// "Garansi" in Pengaturan, the same on the phone and the PC: each item category's warranty in days,
// counted from the sale. The main owner keeps it with the price list; everyone who sells reads it.
// Each app only draws it.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { MAX_WARRANTY_DAYS, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import type { WarrantyRow } from './queries.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** Whether this person sets the warranties (the main owner, with the price list). */
export function managesWarranties(runtime: Pick<SalesRuntime, 'hasPermission'>): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setPrices);
}

/** A category's warranty as a list shows it. */
export function warrantyText(days: number): string {
  return days === 0 ? tsales('sales.warranty.none') : tsales('sales.warranty.daysValue', { days });
}

export interface WarrantyField {
  readonly categoryId: string;
  readonly name: string;
  /** What is typed: digits, or empty for none. */
  readonly text: string;
  readonly error: string | null;
}

export interface WarrantySettings {
  readonly query: QueryState<readonly WarrantyRow[]>;
  readonly fields: readonly WarrantyField[];
  readonly setText: (categoryId: string, text: string) => void;
  readonly dirty: boolean;
  readonly blocked: boolean;
  readonly runner: ActionRunner;
  /** Drops the days typed, back to what is saved. */
  readonly discard: () => void;
  /** Saves what changed; `onDone` with the note to show. */
  readonly save: (onDone?: (notice: string) => void) => void;
}

const daysOf = (text: string): number => (text.trim() === '' ? 0 : Number(text));

export function useWarrantySettings(retry = 0): WarrantySettings {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const query = useSalesQuery(
    async (rt) => (await rt.query('warranties', {})).rows,
    `warranties:${retry}`,
  );
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const rows = query.status === 'ready' ? query.data : [];
  const fields = rows.map((row): WarrantyField => {
    const text = typed.get(row.categoryId) ?? (row.days === 0 ? '' : String(row.days));
    const days = daysOf(text);
    return {
      categoryId: row.categoryId,
      name: row.name,
      text,
      error:
        days > MAX_WARRANTY_DAYS
          ? tsales('sales.warranty.tooLong', { max: MAX_WARRANTY_DAYS })
          : null,
    };
  });
  const changed = fields.filter(
    (field) => daysOf(field.text) !== rows.find((row) => row.categoryId === field.categoryId)?.days,
  );
  const blocked = fields.some((field) => field.error !== null);
  return {
    query,
    fields,
    setText: (categoryId, text) => {
      const digits = text.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4);
      setTyped((current) => new Map(current).set(categoryId, digits));
    },
    dirty: changed.length > 0,
    blocked,
    runner,
    discard: () => setTyped(new Map()),
    save: (onDone) => {
      if (blocked) return;
      if (changed.length === 0) {
        onDone?.(tsales('sales.warranty.saved'));
        return;
      }
      void runner.run(async () => {
        await runtime.run('setWarranties', {
          warranties: changed.map((field) => {
            const days = daysOf(field.text);
            return { categoryId: field.categoryId, days: days === 0 ? null : days };
          }),
        });
        setTyped(new Map());
        onDone?.(tsales('sales.warranty.saved'));
      });
    },
  };
}
