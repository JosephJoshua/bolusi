// How harga kirim reads on the phone and the PC (shipping-price.ts): on which Kiriman it shows, how a
// part's price and its source read, and whether it can still be set.
import { formatMoney } from '@bolusi/i18n';

import { shippingPrice } from '../constants.js';
import { ti } from '../i18n.js';
import type { TransferDetailRow } from './queries.js';
import type { ShippingPriceRow } from './shipping-price-queries.js';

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
