// Asking once about a repair price typed under Rp 1.000: "150" for 150 ribu. The first save asks
// which was meant. An intake says so beside its one save button, and a second press saves; a form
// whose save is the customer's answer swaps its buttons for the question's own (`question`), so
// "Belum" never reads as an answer about the amount. Shared by the phone and the PC, which only
// draw it. Rp 0 is a price of its own (cek dulu, gratis).
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { tn } from './i18n.js';

/** The smallest repair price nobody is asked about. */
export const SMALL_PRICE = 1_000;

export function priceSmall(amount: number | null): amount is number {
  return amount !== null && amount !== 0 && Math.abs(amount) < SMALL_PRICE;
}

/** The question with two answers of its own: "Yakin Rp 150, bukan Rp 150.000?". */
export interface SmallPriceQuestion {
  readonly text: string;
  /** "Ya, Rp 150": saves it, with the answer the first save held. */
  readonly keepLabel: string;
  readonly keep: () => void;
  /** Back to the form as it was, to put the price right. */
  readonly back: () => void;
}

export interface SmallPriceCheck<Held> {
  /** What the first save asks beside a single save button; null before it, and once a price changed. */
  readonly message: string | null;
  /** The same with its own answers; `save` gets what the first save was pressed with. */
  readonly question: (save: (held: Held) => void) => SmallPriceQuestion | null;
  /** Whether the prices may be saved now: none that small, or asked about already. */
  readonly passes: (held: Held) => boolean;
}

export function useSmallPriceCheck<Held = void>(
  prices: readonly (number | null)[],
): SmallPriceCheck<Held> {
  const small = prices.filter(priceSmall).map(Math.abs);
  const key = small.join(',');
  // The prices asked about, as they stood: a change to any asks again.
  const [asked, setAsked] = useState<{ readonly key: string; readonly held: Held } | null>(null);
  const [first] = small;
  const open = first !== undefined && asked?.key === key ? { first, held: asked.held } : null;
  const amounts = (amount: number) => ({
    amount: formatMoney(amount),
    thousands: formatMoney(amount * 1_000),
  });
  return {
    message: open === null ? null : tn('repair.price.smallAsk', amounts(open.first)),
    question: (save) =>
      open === null
        ? null
        : {
            text: tn('repair.price.smallSure', amounts(open.first)),
            keepLabel: tn('repair.price.smallKeep', { amount: formatMoney(open.first) }),
            keep: () => save(open.held),
            back: () => setAsked(null),
          },
    passes: (held) => {
      if (first === undefined || asked?.key === key) return true;
      setAsked({ key, held });
      return false;
    },
  };
}
