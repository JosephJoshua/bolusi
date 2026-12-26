// Asking once about a repair price typed under Rp 1.000: "150" for 150 ribu. The first save asks
// which was meant, a second saves it. Shared by every form a price is typed or agreed on, on the
// phone and the PC; each only shows `message`. Rp 0 is a price of its own (cek dulu, gratis).
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { tn } from './i18n.js';

/** The smallest repair price nobody is asked about. */
export const SMALL_PRICE = 1_000;

export function priceSmall(amount: number | null): amount is number {
  return amount !== null && amount !== 0 && Math.abs(amount) < SMALL_PRICE;
}

export interface SmallPriceCheck {
  /** What the first save asks; null before it, and once a price changed. */
  readonly message: string | null;
  /** Whether the prices may be saved now: none that small, or asked about already. */
  readonly passes: () => boolean;
}

export function useSmallPriceCheck(prices: readonly (number | null)[]): SmallPriceCheck {
  const small = prices.filter(priceSmall).map(Math.abs);
  const key = small.join(',');
  // The prices asked about, as they stood: a change to any asks again.
  const [asked, setAsked] = useState<string | null>(null);
  const [first] = small;
  return {
    message:
      first === undefined || asked !== key
        ? null
        : tn('repair.price.smallAsk', {
            amount: formatMoney(first),
            thousands: formatMoney(first * 1_000),
          }),
    passes: () => {
      if (first === undefined || asked === key) return true;
      setAsked(key);
      return false;
    },
  };
}
