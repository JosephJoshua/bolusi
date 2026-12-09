// Harga kirim on the phone and the PC (shipping-price.ts): who sees it, how a line reads, the form
// that sets a line's price, and the form for every category's markup. The screens only draw them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../../screen-kit/index.js';
import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import {
  INVENTORY_PERMISSION,
  MAX_MARKUP_PERCENT,
  MAX_UNIT_COST,
  shippingPrice,
} from '../constants.js';
import { ti } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import type { TransferDetailRow } from './queries.js';
import type { MarkupRow, ShippingPriceRow } from './shipping-price-queries.js';
import { useAtGudang } from './stores.js';

/** What this person may do with harga kirim here: see it, and set it. */
export function useShippingPriceAccess(): { readonly sees: boolean; readonly sets: boolean } {
  const runtime = useInventoryRuntime();
  const atGudang = useAtGudang();
  const sees = atGudang && runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  return { sees, sets: sees && runtime.hasPermission(INVENTORY_PERMISSION.setShippingPrice) };
}

/** A Kiriman this Gudang sent, shown with its harga kirim to whoever sees it. */
export function showsShippingPrices(
  transfer: Pick<TransferDetailRow, 'direction'>,
  access: { readonly sees: boolean },
): boolean {
  return access.sees && transfer.direction === 'out';
}

/** The markup's price for a line: the average when sent plus the category's markup; null without an average. */
export function markupPriceOf(row: ShippingPriceRow): number | null {
  return row.average === null ? null : shippingPrice(row.average, row.percent ?? 0);
}

/** A line's price in one line, and where it comes from in a quieter one. */
export function shippingPriceLines(row: ShippingPriceRow): {
  readonly value: string;
  readonly source: string;
} {
  const value =
    row.price === null
      ? ti('inventory.shippingPrice.none')
      : ti('inventory.shippingPrice.perPiece', { price: formatMoney(row.price) });
  const markup = markupPriceOf(row);
  const source =
    row.setPrice !== null
      ? markup === null
        ? ti('inventory.shippingPrice.setNoAverage')
        : ti('inventory.shippingPrice.set', { price: formatMoney(markup) })
      : row.average === null
        ? ti('inventory.shippingPrice.noAverage')
        : row.percent === null
          ? ti('inventory.shippingPrice.fromAverage', { average: formatMoney(row.average) })
          : ti('inventory.shippingPrice.fromMarkup', {
              average: formatMoney(row.average),
              percent: row.percent,
            });
  return {
    value,
    source: row.arrived ? `${source} · ${ti('inventory.shippingPrice.arrived')}` : source,
  };
}

/** Each part of a Kiriman at harga kirim, beside its line, and what the store pays for all of it. */
export interface LinePrices {
  /** This person sees harga kirim on this Kiriman. */
  readonly shows: boolean;
  readonly query: QueryState<readonly ShippingPriceRow[]>;
  readonly of: (itemId: string) => ShippingPriceRow | undefined;
  /** Every line's price times what was sent; null while a line has no price. */
  readonly total: number | null;
}

/**
 * Harga kirim of a Gudang's outgoing Kiriman, for whoever sees it (nothing is read otherwise). Read
 * apart from the Kiriman, so on a device holding no costs only the prices need internet.
 */
export function useLinePrices(
  transfer: Pick<TransferDetailRow, 'id' | 'direction'> | undefined,
  access: { readonly sees: boolean },
  reloadNonce: number,
): LinePrices {
  const shows = transfer !== undefined && showsShippingPrices(transfer, access);
  const transferId = transfer?.id ?? '';
  const query = useInventoryQuery(
    async (rt) => (shows ? (await rt.query('shippingPrices', { transferId })).rows : []),
    `shippingPrices:${transferId}:${String(shows)}:${String(reloadNonce)}`,
  );
  const rows = query.status === 'ready' ? query.data : [];
  const total =
    rows.length === 0 || rows.some((row) => row.price === null)
      ? null
      : rows.reduce((sum, row) => sum + (row.price ?? 0) * row.qty, 0);
  return {
    shows,
    query,
    of: (itemId) => rows.find((row) => row.itemId === itemId),
    total,
  };
}

/**
 * The line can still take a price: none of it has arrived, or it arrived with no price, and this
 * person sets prices.
 */
export function canPriceLine(
  row: ShippingPriceRow,
  transfer: Pick<TransferDetailRow, 'stage'>,
  access: { readonly sets: boolean },
): boolean {
  return access.sets && (!row.arrived || row.price === null) && transfer.stage !== 'cancelled';
}

export interface LinePriceForm {
  readonly runner: ActionRunner;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** A save was tried with no amount. */
  readonly missing: boolean;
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
  const [missing, setMissing] = useState(false);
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
      setDigits(next.replace(/\D/g, ''));
      setMissing(false);
    },
    missing,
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
        setMissing(true);
        return;
      }
      send(unitPrice);
    },
    useMarkup: () => send(null),
  };
}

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
  /** Why a category's markup cannot be saved, once a save was tried. */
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
      if (!/^\d{0,3}$/.test(text)) return;
      setTyped((now) => ({ ...now, [categoryId]: text }));
    },
    errorOf: (categoryId) =>
      attempted && parseMarkup(textOf(categoryId)) === undefined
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
