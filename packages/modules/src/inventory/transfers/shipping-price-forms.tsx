// Harga kirim on the phone and the PC (shipping-price.ts): who sees it, how a line reads, the form
// that sets a line's price, and the form for every category's markup. The screens only draw them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../../screen-kit/index.js';
import {
  acceptsRupiahText,
  groupedRupiah,
  parseRupiah,
  rupiahDigits,
} from '../../shared/rupiah.js';
import { INVENTORY_PERMISSION, MAX_MARKUP_PERCENT, MAX_UNIT_COST } from '../constants.js';
import { ti } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import type { MarkupRow, ShippingPriceRow } from './shipping-price-queries.js';
import { markupPriceOf } from './shipping-price-view.js';
import { useAtGudang } from './stores.js';

/** What this person may do with harga kirim here: see it, and set it. */
export function useShippingPriceAccess(): { readonly sees: boolean; readonly sets: boolean } {
  const runtime = useInventoryRuntime();
  const atGudang = useAtGudang();
  const sees = atGudang && runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  return { sees, sets: sees && runtime.hasPermission(INVENTORY_PERMISSION.setShippingPrice) };
}

export interface LinePriceForm {
  readonly runner: ActionRunner;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** Why the price was not saved: no amount, or a Rp 0 to confirm by saving again. */
  readonly error: string | undefined;
  /** The markup's price, offered to go back to while an owner's price is set; else null. */
  readonly markupPrice: number | null;
  /** Under the field: the markup's price to compare against, and that arrival locks it. */
  readonly hint: string;
  readonly save: () => void;
  readonly useMarkup: () => void;
}

/** An owner's price for one line, or back to the markup's. `onDone` runs after a save. */
export function useLinePriceForm(
  transferId: string,
  row: ShippingPriceRow,
  onDone: () => void,
): LinePriceForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [digits, setDigits] = useState(row.price === null ? '' : String(row.price));
  const [error, setError] = useState<'empty' | 'free' | null>(null);
  const send = (unitPrice: number | null): void => {
    void runner
      .run(() => runtime.run('priceTransferLine', { transferId, itemId: row.itemId, unitPrice }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    text: groupedRupiah(digits),
    setText: (next) => {
      if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
      setDigits(rupiahDigits(next));
      setError(null);
    },
    error: error === null ? undefined : ti(`inventory.shippingPrice.${error}`),
    markupPrice: row.setPrice === null ? null : markupPriceOf(row),
    hint: row.arrived
      ? ti('inventory.shippingPrice.hintArrived')
      : markupPriceOf(row) === null
        ? ti('inventory.shippingPrice.hint')
        : ti('inventory.shippingPrice.hintMarkup', {
            price: formatMoney(markupPriceOf(row) ?? 0),
          }),
    save: () => {
      const unitPrice = parseRupiah(digits, MAX_UNIT_COST);
      if (unitPrice === null) {
        setError('empty');
        return;
      }
      // An arrived part's price stays for good once saved: free is asked about before it is.
      if (unitPrice === 0 && row.arrived && error !== 'free') {
        setError('free');
        return;
      }
      send(unitPrice);
    },
    useMarkup: () => send(null),
  };
}

/**
 * What a markup's field keeps as typed. A fraction is kept, so "12,5" is refused as it reads
 * (`parseMarkup`); dropping its comma would save 125.
 */
export const acceptsMarkupText = (text: string): boolean => /^\d{0,3}(?:[.,]\d{0,2})?$/.test(text);

/** Typed digits as a markup; null when empty, undefined when out of range. */
export function parseMarkup(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  if (!/^\d+$/.test(text.trim())) return undefined;
  const value = Number(text.trim());
  return value <= MAX_MARKUP_PERCENT ? value : undefined;
}

export interface MarkupsForm {
  readonly runner: ActionRunner;
  readonly query: QueryState<readonly MarkupRow[]>;
  readonly reload: () => void;
  readonly textOf: (categoryId: string) => string;
  readonly setText: (categoryId: string, text: string) => void;
  /** Why a category's markup cannot be saved: a fraction at once, the rest when a save is tried. */
  readonly errorOf: (categoryId: string) => string | undefined;
  readonly dirty: boolean;
  readonly save: () => void;
}

/** Every category's markup at this Gudang, typed in one form and saved together. */
export function useMarkupsForm(onDone: () => void): MarkupsForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('markups', {})).rows,
    `markups:${String(reloadNonce)}`,
  );
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [attempted, setAttempted] = useState(false);
  const saved = query.status === 'ready' ? query.data : [];
  const savedText = (row: MarkupRow): string => (row.percent === null ? '' : String(row.percent));
  const textOf = (categoryId: string): string => {
    const row = saved.find((candidate) => candidate.categoryId === categoryId);
    return typed[categoryId] ?? (row === undefined ? '' : savedText(row));
  };
  const changed = saved.filter(
    (row) => typed[row.categoryId] !== undefined && typed[row.categoryId] !== savedText(row),
  );
  return {
    runner,
    query,
    reload: () => setReloadNonce((n) => n + 1),
    textOf,
    setText: (categoryId, text) => {
      if (!acceptsMarkupText(text)) return;
      setTyped((now) => ({ ...now, [categoryId]: text }));
    },
    errorOf: (categoryId) =>
      (attempted || /[.,]/.test(textOf(categoryId))) &&
      parseMarkup(textOf(categoryId)) === undefined
        ? ti('inventory.markup.bad', { max: MAX_MARKUP_PERCENT })
        : undefined,
    dirty: changed.length > 0,
    save: () => {
      setAttempted(true);
      if (changed.some((row) => parseMarkup(textOf(row.categoryId)) === undefined)) return;
      void runner
        .run(async () => {
          for (const row of changed) {
            await runtime.run('setMarkup', {
              categoryId: row.categoryId,
              percent: parseMarkup(textOf(row.categoryId)) ?? null,
            });
          }
          return true;
        })
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
