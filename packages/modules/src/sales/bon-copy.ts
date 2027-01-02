// The lines about a customer's bon, the same on the phone and the PC.
import { formatMoney, joinFactsWhole } from '@bolusi/i18n';

import { tsales } from './i18n.js';

/** "Masih bisa bon Rp 1.500.000": the one figure the counter acts on, under the cart's bon switch. */
export function bonTermsLine(bon: {
  readonly limit: number;
  readonly room: number | null;
}): string {
  return tsales('sales.bon.room', { amount: formatMoney(bon.room ?? bon.limit) });
}

/**
 * What whoever approves more bon weighs: "Batas bon Rp 2.000.000", and once something is owed
 * "· Belum lunas Rp 500.000 · Masih bisa bon Rp 1.500.000".
 */
export function bonStandingLine(bon: { readonly limit: number; readonly owed: number }): string {
  // Each fact kept whole, so a narrow line wraps between them, never inside an amount.
  return joinFactsWhole([
    tsales('sales.bon.limit', { amount: formatMoney(bon.limit) }),
    ...(bon.owed > 0
      ? [
          tsales('sales.bon.owed', { amount: formatMoney(bon.owed) }),
          tsales('sales.bon.room', { amount: formatMoney(Math.max(0, bon.limit - bon.owed)) }),
        ]
      : []),
  ]);
}
