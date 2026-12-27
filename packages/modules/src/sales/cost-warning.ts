// The one warning on a sell price under what the item costs, wherever a price is typed or shown.
import { formatMoney } from '@bolusi/i18n';

import { tsales } from './i18n.js';

/**
 * Said when a price is under what the item costs this store on average (owner decision 2026-12-01:
 * warn, still allow). `cost` is null for people who may not see buy prices, so they never see it.
 */
export function costWarning(price: number | null, cost: number | null): string | null {
  if (price === null || cost === null || price >= cost) return null;
  return tsales('sales.prices.belowCost', { cost: formatMoney(cost) });
}
